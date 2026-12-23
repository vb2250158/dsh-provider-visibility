import assert from 'node:assert/strict'
import test from 'node:test'
import { Context, Service } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { installDirectoryVisibilityPolicy } from '../src/client/directory-policy.ts'

test('real Cordis callers survive policy unload and a second plugin generation', async () => {
  const root = new Context()
  const originalState = { groups: [{ id: 'visible' }, { id: 'hidden' }], failures: [], status: 'ready' }
  const store = createSnapshotStore(structuredClone(originalState))
  const directory = { store, async load() { store.set(structuredClone(originalState)); return store.getSnapshot() } }
  let caller
  class Resolver extends Service {
    constructor(ctx) { super(ctx, 'modelDirectories') }
    directoryFor() { caller = this.ctx.fiber; return directory }
  }
  try {
    await root.plugin(Resolver)
    let consumer
    await root.plugin({ inject: ['modelDirectories'], apply(ctx) { consumer = ctx } })
    const target = root.get('modelDirectories')
    const original = Object.getPrototypeOf(target).directoryFor
    const load = directory.load
    for (const hidden of ['hidden', 'visible']) {
      const fiber = await root.plugin({
        inject: ['modelDirectories'],
        apply(ctx) { ctx.effect(() => installDirectoryVisibilityPolicy(ctx.modelDirectories, () => new Set([hidden]), () => () => {})) },
      })
      const resolved = consumer.modelDirectories.directoryFor('fixture')
      assert.equal(caller, consumer.fiber, 'resolver must run in its current caller, not the policy plugin')
      assert.deepEqual((await resolved.load()).groups.map(x => x.id), ['visible', 'hidden'].filter(x => x !== hidden))
      await fiber.dispose()
      assert.equal(Object.hasOwn(target, 'directoryFor'), false)
      assert.equal(Object.getPrototypeOf(target).directoryFor, original)
      assert.equal(directory.load, load)
      assert.deepEqual(store.getSnapshot().groups, originalState.groups)
      assert.equal(consumer.modelDirectories.directoryFor('fixture'), directory)
      assert.equal(caller, consumer.fiber)
    }
  } finally { await root.fiber.dispose() }
})

test('a load finishing after disposal leaves its complete catalog intact', async () => {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const store = createSnapshotStore({ groups: [], failures: [] })
  const directory = { store, async load() { store.set(await pending); return store.getSnapshot() } }
  const resolver = { directoryFor: () => directory }
  const dispose = installDirectoryVisibilityPolicy(resolver, () => new Set(['hidden']), () => () => {})
  const result = resolver.directoryFor('fixture').load()
  dispose()
  const catalog = { groups: [{ id: 'hidden' }], failures: [] }
  finish(catalog)
  assert.equal(await result, catalog)
})

test('catalog refresh and visibility edits filter open selectors and restore the latest catalog on disposal', () => {
  const store = createSnapshotStore({ groups: [{ id: 'hidden' }, { id: 'public' }], failures: [], pending: null })
  const directory = { store }
  let hidden = new Set(['hidden'])
  let refreshPolicy
  const resolver = { directoryFor: () => directory }
  const dispose = installDirectoryVisibilityPolicy(resolver, () => hidden, refresh => {
    refreshPolicy = refresh
    return () => { refreshPolicy = undefined }
  })
  resolver.directoryFor('fixture')
  assert.deepEqual(store.getSnapshot().groups, [{ id: 'public' }])

  const updated = { groups: [{ id: 'public' }, { id: 'hidden' }], failures: [{ id: 'hidden' }], pending: 'selection' }
  store.set(updated)
  assert.deepEqual(store.getSnapshot(), { groups: [{ id: 'public' }], failures: [], pending: 'selection' })

  hidden = new Set(['public'])
  refreshPolicy()
  assert.deepEqual(store.getSnapshot(), { groups: [{ id: 'hidden' }], failures: [{ id: 'hidden' }], pending: 'selection' })

  dispose()
  assert.deepEqual(store.getSnapshot(), updated)
  assert.equal(refreshPolicy, undefined)
})
