import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('the redirect notice source extends the public message source union', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'redirect-source-consumer-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const text = await readFile(join(root, 'src/redirect-history.ts'), 'utf8')
  const source = ts.createSourceFile('redirect-history.ts', text, ts.ScriptTarget.ESNext, true)
  const augmentation = source.statements.find(node => ts.isModuleDeclaration(node)
    && ts.isStringLiteral(node.name) && node.name.text === '@deepseek-ai/dsh-llm/types')
  assert.ok(augmentation, 'redirect history must augment the public LLM type entry')
  const declarationPath = join(root, 'lib/types/redirect-history.d.ts')
  const declaration = ts.createSourceFile('redirect-history.d.ts', await readFile(declarationPath, 'utf8'), ts.ScriptTarget.ESNext, true)
  const emitted = declaration.statements.find(node => ts.isModuleDeclaration(node)
    && ts.isStringLiteral(node.name) && node.name.text === '@deepseek-ai/dsh-llm/types')
  assert.ok(emitted, 'the distributed declaration must include the public LLM augmentation')
  const printer = ts.createPrinter({ removeComments: true })
  assert.equal(printer.printNode(ts.EmitHint.Unspecified, emitted, declaration),
    printer.printNode(ts.EmitHint.Unspecified, augmentation, source))
  await writeFile(join(directory, 'message.d.ts'), `
    export interface MessageSourceMap { user: { kind: 'user' } }
    export type MessageSource = MessageSourceMap[keyof MessageSourceMap]
  `)
  await writeFile(join(directory, 'types.d.ts'), `export type { MessageSourceMap, MessageSource } from './message.js'\n`)
  const file = join(directory, 'consumer.mts')
  await writeFile(file, `
    import 'redirect-source'
    import type { MessageSource } from '@deepseek-ai/dsh-llm/types'
    const source: MessageSource = { kind: 'plugin:dsh-provider-visibility', form: 'notice', summary: 'Redirect' }
    // @ts-expect-error unrelated sources are not registered
    const unknown: MessageSource = { kind: 'plugin:unknown' }
    void [source, unknown]
  `)
  const options = { noEmit: true, strict: true, skipLibCheck: true,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    paths: { 'redirect-source': [declarationPath], '@deepseek-ai/dsh-llm/types': [join(directory, 'types.d.ts')] } }
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([file], options))
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: value => value, getCurrentDirectory: () => directory, getNewLine: () => '\n',
  }))
})
