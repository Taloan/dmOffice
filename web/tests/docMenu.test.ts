// Rechtsklickmenü und Suchleiste des Dokuments
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'rolldown'
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'

const w = new JSDOM('<!doctype html><html lang="de"><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' }).window as any
for (const k of Object.getOwnPropertyNames(w)) if (!(k in globalThis)) (globalThis as any)[k] = w[k]
for (const k of ['Event', 'CustomEvent', 'EventTarget', 'navigator', 'AbortController', 'AbortSignal']) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true })
class Watch { observe() { } unobserve() { } disconnect() { } takeRecords() { return [] } }
const own = { ResizeObserver: Watch, IntersectionObserver: Watch, matchMedia: () => ({ matches: false, addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } }) }
Object.assign(globalThis, own, { window: w, document: w.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.assign(w, own)
Object.defineProperty(w.navigator, 'language', { value: 'de-DE', configurable: true })
const rect = () => ({ x: 0, y: 0, left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 })
w.Range.prototype.getClientRects = () => [rect()]; w.Range.prototype.getBoundingClientRect = rect; w.Element.prototype.scrollIntoView = () => { }; w.document.elementFromPoint = () => null

const { schema } = await import('../src/office/doc/schema.ts'), { inText, openedBy, pickAt } = await import('../src/office/doc/menuAt.ts'), { plainClick, spellStart } = await import('../src/office/doc/spellStart.ts')
const dir = mkdtempSync(join(tmpdir(), 'doc-menu-')), file = join(dir, 'ui.mjs')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
await build({
  input: join(import.meta.dirname, 'docMenuEntry.tsx'), platform: 'browser', logLevel: 'silent', output: { file, format: 'esm', codeSplitting: false },
  plugins: [{ name: 'leer', load: id => /\.(css|png|svg|gif|webp|jpe?g|woff2?|wasm)$|\?(url|raw|worker|inline)/.test(id) ? { code: 'export default ""', moduleType: 'js' } : null }],
  transform: { define: { 'process.env.NODE_ENV': '"development"' } },
})
const ui = await import(pathToFileURL(file).href)
const T = (text: string, ...marks: object[]) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) }), P = (...content: object[]) => ({ type: 'paragraph', content }), cell = (x: string) => ({ type: 'table_cell', content: [P(T(x))] })
// Absatz 1: 1–14, dann die Tabelle
const DOC = { type: 'doc', content: [P(T('Ein Haus, '), T('Link', { type: 'link', attrs: { href: 'https://example.org/' } })), { type: 'table', content: [{ type: 'table_row', content: [cell('A1'), cell('B1')] }] }, P({ type: 'image', attrs: { file: 'bild1', alt: '', width: 25 } }), P(T('Haus und Haus'))] }
const doc = schema.nodeFromJSON(DOC), find = (name: string) => { let at = -1; doc.descendants((n, p) => { if (at < 0 && (n.type.name === name || n.isText && n.text === name)) at = p }); return at }
const $$ = (q: string) => [...document.querySelectorAll<HTMLElement>(q)]
const items = () => $$('[role=menu] [role^=menuitem], [role=menu] [role=separator], [role=menu] [aria-hidden=true].fui-MenuDivider').map(e => e.getAttribute('role')?.startsWith('menuitem') ? (e.querySelector('.fui-MenuItem__content')?.textContent ?? e.textContent) + (e.getAttribute('aria-disabled') === 'true' ? ' (aus)' : '') : '|')
const names = () => items().filter(x => x !== '|')

test('Auswahl beim Rechtsklick: hinein bleibt sie, daneben springt die Schreibmarke, Bild und Feld werden gewählt', () => {
  const st = EditorState.create({ doc }), on = (sel: TextSelection | NodeSelection | CellSelection, pos: number, inside = -1) => pickAt(st.apply(st.tr.setSelection(sel)), { pos, inside }), word = TextSelection.create(doc, 5, 9)
  for (const pos of [5, 7, 9]) assert.equal(on(word, pos), null)
  assert.deepEqual([on(word, 2)?.from, on(word, 2)?.empty], [2, true])
  const img = find('image'), hit = on(word, img, img); assert.ok(hit instanceof NodeSelection && hit.from === img); assert.equal(on(NodeSelection.create(doc, img), img, img), null)
  const a = find('A1'), b = find('B1'), cells = CellSelection.create(doc, a - 2, b - 2); assert.equal(on(cells, b + 1), null); assert.ok(on(cells, 3)?.empty)
  // Steht die Schreibmarke schon dort, ändert sich nichts
  assert.equal(on(TextSelection.create(doc, 3), 3), null)
})
test('Wer öffnet: Maus, Tastatur oder Finger', () => {
  assert.equal(openedBy({ button: 2 }, { button: 2, type: 'mouse' }), 'mouse'); assert.equal(openedBy({ button: 2, pointerType: 'mouse' }, null), 'mouse')
  assert.equal(openedBy({ button: 0 }, null), 'keys'); assert.equal(openedBy({ button: 0, pointerType: '' }, { button: 0, type: 'mouse' }), 'keys')
  assert.equal(openedBy({ button: 0, pointerType: 'touch' }, null), 'finger'); assert.equal(openedBy({ button: 0 }, { button: 0, type: 'touch' }), 'finger')
})
test('Eigene Menüs bleiben: rechnende Tabelle, Form und Textfeld gehören nicht zum Text', () => {
  const root = document.createElement('div'); root.innerHTML = '<p>a</p><div class="dm-calcbox"><i></i></div><div class="dm-shape"><b></b></div>'
  assert.equal(inText(root, root.querySelector('p')!), true); assert.equal(inText(root, root.querySelector('i')!), false); assert.equal(inText(root, root.querySelector('b')!), false); assert.equal(inText(root, document.body), false)
})

async function page(t: TestContext, write = true, doc: object = DOC) { const p = await ui.openPage(doc, write); t.after(p.end); return p }
const select = (p: any, from: number, to = from) => ui.act(async () => { const v = p.tools().view; v.dispatch(v.state.tr.setSelection(ui.TextSelection.create(v.state.doc, from, to))) })
const event = async (p: any, o: object = {}, el = p.tools().view.dom.querySelector('p')) => { const e = new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5, ...o }); await ui.act(async () => { el.dispatchEvent(e) }); return e.defaultPrevented }
const pick = (name: string) => ui.act(async () => { const e = $$('[role=menu] [role^=menuitem]').find(x => x.textContent!.startsWith(name)); assert.ok(e, name); e.click() })

test('Menü im Text: Reihenfolge, Gesperrtes grau, Hinweis auf die Rechtschreibvorschläge', async t => {
  const p = await page(t); await select(p, 3); assert.equal(await event(p), true)
  assert.deepEqual(names().filter(x => x !== 'Inhalte einfügen …' && !x.startsWith('Kommentar')), ['Ausschneiden (aus)', 'Kopieren (aus)', 'Einfügen', 'Link einfügen …'])
  assert.match($$('[role=menu]')[0].textContent!, /Rechtschreibvorschläge: Umschalt\+Rechtsklick$/)
  await pick('Link einfügen'); assert.deepEqual(p.log, [['focus'], ['link']], 'der Dialog behält den Fokus'); assert.equal($$('[role=menu]').length, 0)
  await select(p, 5, 9); await event(p); assert.deepEqual(names().slice(0, 3), ['Ausschneiden', 'Kopieren', 'Einfügen']); await pick('Kopieren'); assert.deepEqual(p.log.slice(2), [['focus'], ['copy']])
})
// Eine Tabelle, in deren zweiter Zelle eine weitere steht
const NEST = { type: 'doc', content: [P(T('Davor')), { type: 'table', content: [{ type: 'table_row', content: [cell('Außen 1')] }, { type: 'table_row', content: [{ type: 'table_cell', content: [P(T('Außen 2')), { type: 'table', content: [{ type: 'table_row', content: [cell('Innen 1')] }, { type: 'table_row', content: [cell('Innen 2')] }] }] }] }] }, P({ type: 'image', attrs: { file: 'bild1', alt: '', width: 25 } }), P({ type: 'image', attrs: { file: 'bild2', alt: '', width: 25 } })] }
const isOpen = () => $$('[role=menu]').length > 0
/** Änderung eines anderen: Die eigene Auswahl rückt nur mit */
const other = (p: any, make: (tr: any, at: (text: string) => number) => void) => ui.act(async () => { const v = p.tools().view, tr = v.state.tr; make(tr, x => { let at = -1; v.state.doc.descendants((n: any, q: number) => { if (at < 0 && (n.isText && n.text === x || n.attrs.file === x)) at = q }); return at }); v.dispatch(tr) })
const textOf = (p: any) => p.tools().view.state.doc.textBetween(0, p.tools().view.state.doc.content.size, '|')
test('Offenes Menü, ein anderer löscht die Tabelle in der Zelle: Es schließt, die äußere bleibt, wie sie ist', async t => {
  const p = await page(t, true, NEST), at = (x: string) => { let r = -1; p.tools().view.state.doc.descendants((n: any, q: number) => { if (n.text === x) r = q }); return r }
  await select(p, at('Innen 1') + 2); await event(p); assert.ok(isOpen())
  const drop = $$('[role=menu] [role^=menuitem]').find(x => x.textContent === 'Zeile löschen')!
  await ui.act(async () => {
    const v = p.tools().view, $a = v.state.doc.resolve(at('Innen 1')); let d = $a.depth; while ($a.node(d).type.name !== 'table') d--
    v.dispatch(v.state.tr.delete($a.before(d), $a.after(d)))
    // Der Klick kommt noch, bevor das Menü weg ist
    drop.click()
  })
  assert.equal(isOpen(), false); assert.match(textOf(p), /Außen 1.*Außen 2/)
})
test('Offenes Menü, ein anderer schreibt davor oder in der Zelle: Der Befehl trifft weiter', async t => {
  const p = await page(t, true, NEST)
  await select(p, 0 + 1); await ui.act(async () => { const v = p.tools().view; let r = 0; v.state.doc.descendants((n: any, q: number) => { if (n.text === 'Innen 2') r = q }); v.dispatch(v.state.tr.setSelection(ui.TextSelection.create(v.state.doc, r + 3))) })
  await event(p); const was = names()
  await other(p, (tr, at) => tr.insertText('Neu ', at('Davor')).split(3)); await other(p, (tr, at) => tr.insertText('x', at('Innen 2'))); assert.ok(isOpen()); assert.deepEqual(names(), was)
  // Eine Zeile mehr darüber, die Zelle bekommt eine Farbe: Es ist noch dieselbe
  await other(p, (tr, at) => { const $a = tr.doc.resolve(at('xInnen 2')), d = $a.depth - 1; tr.setNodeMarkup($a.before(d), null, { ...$a.node(d).attrs }) }); assert.ok(isOpen())
  await pick('Zeile löschen'); assert.doesNotMatch(textOf(p), /Innen 2/); assert.match(textOf(p), /Außen 2.*Innen 1/)
})
test('Offenes Menü: Es schließt, wenn Bild, Link, Auswahl oder Zelle weg sind oder das Schreibrecht endet', async t => {
  const p = await page(t, true, NEST), image = () => ui.act(async () => { const v = p.tools().view; let r = 0; v.state.doc.descendants((n: any, q: number) => { if (n.attrs.file === 'bild1') r = q }); v.dispatch(v.state.tr.setSelection(ui.NodeSelection.create(v.state.doc, r))) })
  await image(); await event(p); assert.ok(names().includes('Bild löschen')); await other(p, (tr, at) => tr.delete(at('bild1') - 1, at('bild1') + 2)); assert.equal(isOpen(), false); assert.deepEqual(p.log, [['back']], 'die Tastatur geht an den Text'); assert.match(JSON.stringify(p.tools().view.state.doc), /bild2/)
  await select(p, 2, 4); await event(p); await other(p, tr => tr.insertText('neu', 3)); assert.equal(isOpen(), false, 'die Auswahl enthält etwas anderes')
  await select(p, 2, 4); await event(p); await ui.act(async () => p.tools().allow(false)); assert.equal(isOpen(), false); await ui.act(async () => p.tools().allow(true)); assert.equal(isOpen(), false, 'es kommt nicht wieder')
  const q = await page(t); await select(q, 12); await event(q); assert.ok(names().includes('Link öffnen')); await other(q, tr => tr.removeMark(1, 15)); assert.equal(isOpen(), false)
  await select(q, 3); await event(q); assert.ok(isOpen()); await other(q, tr => tr.insertText('mehr ', 1)); assert.ok(isOpen())
})
test('Einzige Zeile und einzige Spalte lassen sich nicht löschen, alle zusammen auch nicht', async t => {
  const p = await page(t); await select(p, find('A1') + 1); await event(p); assert.ok(names().includes('Zeile löschen (aus)')); assert.ok(names().includes('Spalte löschen'))
  const q = await page(t, true, NEST); let at = 0; q.tools().view.state.doc.descendants((n: any, x: number) => { if (n.text === 'Außen 1') at = x }); await p.end()
  await select(q, at); await event(q); assert.ok(names().includes('Zeile löschen')); assert.ok(names().includes('Spalte löschen (aus)'))
})
test('Kopieren aus dem Stand des Editors: das gewählte Bild, auch wenn der Browser etwas anderes gewählt hat', async t => {
  const p = await page(t, false); await ui.act(async () => { const v = p.tools().view; let r = 0; v.state.doc.descendants((n: any, q: number) => { if (n.type.name === 'image') r = q }); v.dispatch(v.state.tr.setSelection(ui.NodeSelection.create(v.state.doc, r))) })
  const got: Record<string, string> = {}, was = w.document.execCommand; let seen = 0
  w.document.execCommand = (c: string) => { const e = new w.Event(c, { bubbles: true, cancelable: true }); Object.defineProperty(e, 'clipboardData', { value: { clearData() { }, setData: (k: string, x: string) => { got[k] = x } } }); w.document.body.dispatchEvent(e); if (!e.defaultPrevented) seen++; return true }
  t.after(() => { w.document.execCommand = was })
  assert.equal(ui.copyNow(p.tools().view), true); assert.match(got['text/html'], /<img/); assert.doesNotMatch(got['text/html'], /Haus/); assert.equal(seen, 0)
  await select(p, 3); assert.equal(ui.copyNow(p.tools().view), false)
})
test('Menü an einem Link, in der Tabelle und am Bild', async t => {
  const p = await page(t); await select(p, 12); await event(p); assert.deepEqual(names().slice(-3), ['Link bearbeiten …', 'Link entfernen', 'Link öffnen'])
  await pick('Link entfernen'); assert.equal(p.tools().view.state.doc.firstChild!.childCount, 1)
  await select(p, find('B1') + 1); await event(p); const l = names(), i = l.indexOf('Zeile darüber einfügen')
  assert.deepEqual(l.slice(i, i + 6), ['Zeile darüber einfügen', 'Zeile darunter einfügen', 'Spalte links einfügen', 'Spalte rechts einfügen', 'Zeile löschen (aus)', 'Spalte löschen']); assert.ok(l.includes('Tabelle löschen'))
  await pick('Zeile darunter'); assert.equal(p.tools().view.dom.querySelectorAll('tr').length, 2)
  await ui.act(async () => { const v = p.tools().view; let at = 0; v.state.doc.descendants((n: any, x: number) => { if (n.type.name === 'image') at = x }); v.dispatch(v.state.tr.setSelection(ui.NodeSelection.create(v.state.doc, at))) })
  await event(p); assert.ok(names().includes('Bildbeschreibung')); assert.ok(names().includes('Link einfügen … (aus)')); await pick('Bild löschen'); assert.doesNotMatch(JSON.stringify(p.tools().view.state.doc), /bild1/)
})
test('Nur ansehen: Kopieren und Link öffnen, nichts zum Ändern', async t => {
  const p = await page(t, false); await select(p, 11, 13); await event(p)
  assert.deepEqual(names(), ['Kopieren', 'Link öffnen']); assert.doesNotMatch($$('[role=menu]')[0].textContent!, /Rechtschreib/)
})
test('Umschalt+Rechtsklick und langes Drücken lassen das Menü des Browsers; Umschalt+F10 öffnet das eigene', async t => {
  const p = await page(t), down = (el: Element, type: string, o: object) => ui.act(async () => { const e = new w.MouseEvent(type, { bubbles: true, cancelable: true, ...o }); if ('pointerType' in o) Object.defineProperty(e, 'pointerType', { value: (o as any).pointerType }); el.dispatchEvent(e) })
  assert.equal(await event(p, { shiftKey: true }), false); assert.equal($$('[role=menu]').length, 0)
  const el = p.tools().view.dom.querySelector('p')!
  await down(el, 'pointerdown', { button: 0, pointerType: 'touch' }); assert.equal(await event(p, { button: 0 }), false); assert.equal($$('[role=menu]').length, 0)
  await ui.act(async () => { el.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })) })
  assert.equal(await event(p, { button: 0, shiftKey: true }), true); assert.equal($$('[role=menu]').length, 1)
})
test('Erster Klick in den Text geht an den Browser, damit seine Rechtschreibprüfung beginnt; alles andere und jeder weitere an den Editor', () => {
  const dom = document.body.appendChild(document.createElement('div')); dom.innerHTML = '<p>Text <a>x</a></p><table><tbody><tr><td><p>y</p></td></tr></tbody></table>'
  let blurred = 0; dom.blur = () => { blurred++ }
  const st = EditorState.create({ doc }), view = { dom, editable: true, composing: false, state: st, posAtCoords: () => ({ pos: 3, inside: 0 }), hasFocus: () => true } as any
  const at = (q: string, o: object = {}) => ({ button: 0, detail: 1, timeStamp: 0, target: dom.querySelector(q), clientX: 0, clientY: 0, ...o }) as any
  assert.equal(plainClick(view, at('p')), true); for (const [q, o] of [['a', {}], ['td p', {}], ['p', { button: 2 }], ['p', { shiftKey: true }], ['p', { detail: 2 }]] as const) assert.equal(plainClick(view, at(q, o)), false, q + JSON.stringify(o))
  assert.equal(plainClick({ ...view, editable: false }, at('p')), false); assert.equal(plainClick({ ...view, state: st.apply(st.tr.setSelection(TextSelection.create(doc, 2, 5))) }, at('p')), false)
  const go = (spellStart().props.handleDOMEvents as any).mousedown
  assert.equal(go(view, at('a')), false); assert.equal(go(view, at('p', { timeStamp: 1000 })), true); assert.equal(blurred, 1)
  assert.equal(go(view, at('p', { timeStamp: 1200, detail: 2 })), true, 'der Doppelklick gehört dazu'); assert.equal(go(view, at('p', { timeStamp: 3000 })), false); assert.equal(go(view, at('p', { timeStamp: 3100, detail: 2 })), false); assert.equal(blurred, 1); dom.remove()
})
test('Suchleiste: suchen, einzeln und alle ersetzen, Trefferzahl, Rückgängig in einem Schritt; ohne Schreibrecht kein Ersetzen', async t => {
  const p = await page(t), text = () => p.tools().view.state.doc.textContent, find = () => p.tools().find, say = () => $$('[role=search] [role=status]')[0].textContent, before = p.tools().view.state.doc
  await select(p, 5, 9); await ui.act(async () => find().open()); assert.equal(find().find.text, 'Haus', 'die Auswahl steht im Suchfeld'); assert.equal(say(), '1 von 3')
  await ui.act(async () => find().step(1)); assert.equal(say(), '2 von 3')
  await ui.act(async () => find().change({ by: 'Haushalt' })); await ui.act(async () => find().replace(false)); assert.match(text(), /Haushalt und Haus$/); assert.equal(say(), '3 von 3')
  await ui.act(async () => find().replace(true)); assert.equal(text().split('Haushalt').length, 4); assert.deepEqual(p.log.at(-1), ['say', '3 Stellen ersetzt'])
  await ui.act(async () => { const v = p.tools().view; ui.undo(v.state, v.dispatch) }); assert.equal(text().split('Haushalt').length, 2, 'alle in einem Schritt zurück'); await ui.act(async () => { const v = p.tools().view; ui.undo(v.state, v.dispatch) }); assert.ok(p.tools().view.state.doc.eq(before))
  await ui.act(async () => find().close()); assert.equal($$('[role=search]').length, 0)
  // Nach „Alle“ ohne weitere Treffer behält die Leiste die Tasten
  await ui.act(async () => find().open()); await ui.act(async () => find().change({ text: 'Haus', by: 'Hof' })); const all = $$('[role=search] button').find(b => b.textContent === 'Alle')!
  await ui.act(async () => { all.focus(); all.click() }); assert.equal(say(), 'Kein Treffer'); assert.equal(document.activeElement?.getAttribute('aria-label'), 'Suchen'); await ui.act(async () => find().close())
  // Gesperrte Knöpfe und der Rand: Die Leiste behält die Tasten
  await ui.act(async () => find().open()); const by = $$('[role=search] input')[1], leiste = $$('[role=search]')[0]; await ui.act(async () => { by.focus(); leiste.focus() }); assert.equal(document.activeElement, by)
  await ui.act(async () => { by.blur(); leiste.focus() }); assert.equal(document.activeElement?.getAttribute('aria-label'), 'Suchen')
  await ui.act(async () => { document.activeElement!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) }); assert.equal($$('[role=search]').length, 0)
  const r = await page(t, false); await ui.act(async () => r.tools().find.open()); assert.equal($$('[role=search] button').some(b => b.textContent === 'Ersetzen'), false)
})
