/** Provider filtering owned by one client plugin generation. */
import { symbols } from '@deepseek-ai/cordis'
import type { ModelDirectory, ModelDirectoryResolver } from '@deepseek-ai/dsh-client-ui-model-selection/client'

interface DirectoryPolicy {
  refresh: () => void
  dispose: () => void
}

function observeDirectory(directory: ModelDirectory, hiddenProviders: () => ReadonlySet<string>): DirectoryPolicy {
  const { store } = directory
  let { groups, failures } = store.getSnapshot()
  let visibleGroups = groups
  let visibleFailures = failures

  const refresh = (): void => {
    const snapshot = store.getSnapshot()
    if (snapshot.groups !== visibleGroups) groups = snapshot.groups
    if (snapshot.failures !== visibleFailures) failures = snapshot.failures
    const hidden = hiddenProviders()
    const nextGroups = groups.filter(group => !hidden.has(group.id))
    const nextFailures = failures.filter(failure => !hidden.has(failure.id))
    visibleGroups = nextGroups.length === groups.length ? groups : nextGroups
    visibleFailures = nextFailures.length === failures.length ? failures : nextFailures
    if (snapshot.groups !== visibleGroups || snapshot.failures !== visibleFailures) {
      store.set({ ...snapshot, groups: visibleGroups, failures: visibleFailures })
    }
  }
  const unsubscribe = store.subscribe(() => {
    const snapshot = store.getSnapshot()
    if (snapshot.groups !== visibleGroups || snapshot.failures !== visibleFailures) refresh()
  })
  refresh()
  return {
    refresh,
    dispose: () => {
      unsubscribe()
      const snapshot = store.getSnapshot()
      if (snapshot.groups !== groups || snapshot.failures !== failures) {
        store.set({ ...snapshot, groups, failures })
      }
    },
  }
}

/**
 * Keep the selector's observable model directory filtered and restore complete catalogs on disposal.
 * @param resolver - Traceable model-directory service.
 * @param hiddenProviders - Current visibility policy.
 * @param subscribe - Observe changes to the durable policy.
 * @returns Disposer for this generation's resolver wrapper and subscriptions.
 */
export function installDirectoryVisibilityPolicy(
  resolver: ModelDirectoryResolver,
  hiddenProviders: () => ReadonlySet<string>,
  subscribe: (refresh: () => void) => () => void,
): () => void {
  const target = (resolver as ModelDirectoryResolver & { [symbols.original]?: ModelDirectoryResolver })[symbols.original] ?? resolver
  const descriptor = Object.getOwnPropertyDescriptor(target, 'directoryFor')
  const original = target.directoryFor
  const patched = new WeakMap<ModelDirectory, DirectoryPolicy>()
  const directories = new Set<WeakRef<ModelDirectory>>()
  const collected = new FinalizationRegistry<WeakRef<ModelDirectory>>(ref => directories.delete(ref))

  function directoryFor(this: ModelDirectoryResolver, sessionId: Parameters<ModelDirectoryResolver['directoryFor']>[0]): ModelDirectory {
    const directory = original.call(this, sessionId)
    if (patched.has(directory)) return directory
    patched.set(directory, observeDirectory(directory, hiddenProviders))
    const ref = new WeakRef(directory)
    directories.add(ref)
    collected.register(directory, ref, ref)
    return directory
  }

  target.directoryFor = directoryFor
  const unsubscribe = subscribe(() => {
    for (const ref of directories) {
      const directory = ref.deref()
      if (directory !== undefined) patched.get(directory)?.refresh()
    }
  })
  return () => {
    unsubscribe()
    if (target.directoryFor === directoryFor) {
      if (descriptor === undefined) Reflect.deleteProperty(target, 'directoryFor')
      else Object.defineProperty(target, 'directoryFor', descriptor)
    }
    for (const ref of directories) {
      collected.unregister(ref)
      const directory = ref.deref()
      if (directory !== undefined) patched.get(directory)?.dispose()
    }
    directories.clear()
  }
}
