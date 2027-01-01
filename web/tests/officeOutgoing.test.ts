import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// Server und Rückfragen durch einfache Gegenstücke ersetzen
const world = (globalThis as any).outgoingWorld = { text: '', files: null as Record<string, string> | null, people: [] as string[] }
const fake: Record<string, string> = {
  '../../api': 'export const featureOn = () => true; export const api = { post: async () => ({ paths: Object.keys(outgoingWorld.files ?? { "Ordner/a.dmdoc": 1 }), missing: [], people: outgoingWorld.people, viewers: false }), get: async () => ({}), blob: async url => new Blob([outgoingWorld.files?.[url.split("?")[1]] ?? outgoingWorld.text]) }, q = x => x.path',
  '../../i18n': 'export const lang = "de", t = (s, x = {}) => s.replace(/\\{(\\w+)\\}/g, (_, k) => x[k])',
  '../../shell/context': 'export const askChoice = async () => null',
}
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL?.endsWith('/doc/outgoing.ts')) {
      if (fake[spec]) return { url: 'data:text/javascript,' + encodeURIComponent(fake[spec]), shortCircuit: true }
      if (/^\.\/\w+$/.test(spec)) return next(spec + '.ts', ctx)
    }
    return next(spec, ctx)
  },
})
const { findInternal, internalAttachments, outgoing, outgoingFiles, placedNote } = await import('../src/office/doc/outgoing.ts')
const newer = (priv: number[]) => JSON.stringify({ format: 'dmdoc', version: 1, doc: { type: 'doc', attrs: { neu: 1 }, content: [{ type: 'calc', attrs: { id: 'calc1', table: { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's1', name: 'T', cells: { A1: { v: 1 } } }] }, priv, rows: 2, cols: 2, lines: 'all' } }] }, files: {} })
const known = () => newer([1]).replace('"attrs":{"neu":1},', '')
const file = (text: string) => new File([text], 'a.dmdoc')

test('Dokument aus einer neueren Version mit internen Spalten geht nicht ungefragt hinaus', async () => {
  const why = /„a\.dmdoc“ enthält interne Spalten und stammt aus einer neueren Version/
  await assert.rejects(outgoingFiles([file(newer([1]))]), why)
  world.text = newer([1])
  await assert.rejects(outgoing(['Ordner']), why)
  assert.equal(await internalAttachments([{ index: 0, name: 'a.dmdoc', size: 10 }], () => ''), '„a.dmdoc“')
})

test('Neben einem Dokument aus einer neueren Version behalten die übrigen ihren Hinweis', async () => {
  world.files = { 'Ordner/alt.dmdoc': known(), 'Ordner/neu.dmdoc': newer([1]) }; world.people = ['Anna']
  try {
    const x = await findInternal(['Ordner'])
    assert.deepEqual([x.found.map(f => f.path), x.ahead], [['Ordner/alt.dmdoc'], ['Ordner/neu.dmdoc']])
    assert.equal(await placedNote(['Ordner']), 'In „alt.dmdoc“, „neu.dmdoc“ gibt es interne Spalten. Im geteilten Ordner sind sie auch sichtbar für: Anna.')
    await assert.rejects(outgoing(['Ordner']), /„neu\.dmdoc“ enthält interne Spalten/)
  } finally { world.files = null; world.people = [] }
})

test('Ohne interne Spalten bleibt ein Dokument aus einer neueren Version unverändert', async () => {
  const f = file(newer([]))
  assert.deepEqual(await outgoingFiles([f]), [f])
  world.text = newer([])
  assert.equal(await internalAttachments([{ index: 0, name: 'a.dmdoc', size: 10 }], () => ''), '')
})
