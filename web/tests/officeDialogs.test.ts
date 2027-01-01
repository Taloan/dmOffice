// Dialoge der Office-Editoren: Reihenfolge der Knöpfe und Hinweise
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'rolldown'

const w = new JSDOM('<!doctype html><html lang="de"><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' }).window as any
for (const k of Object.getOwnPropertyNames(w)) if (!(k in globalThis)) (globalThis as any)[k] = w[k]
for (const k of ['Event', 'CustomEvent', 'EventTarget', 'navigator', 'AbortController', 'AbortSignal']) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true })
class Watch { observe() { } unobserve() { } disconnect() { } takeRecords() { return [] } }
const own = { ResizeObserver: Watch, IntersectionObserver: Watch, matchMedia: () => ({ matches: false, addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } }) }
Object.assign(globalThis, own, { window: w, document: w.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.assign(w, own)
Object.defineProperty(w.navigator, 'language', { value: 'de-DE', configurable: true })

const dir = mkdtempSync(join(tmpdir(), 'office-dialogs-')), file = join(dir, 'ui.mjs')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
await build({
  input: join(import.meta.dirname, 'officeDialogsEntry.tsx'), platform: 'browser', logLevel: 'silent', output: { file, format: 'esm', codeSplitting: false },
  plugins: [{ name: 'leer', load: id => /\.(css|png|svg|gif|webp|jpe?g|woff2?|wasm)$|\?(url|raw|worker|inline)/.test(id) ? { code: 'export default ""', moduleType: 'js' } : null }],
  transform: { define: { 'process.env.NODE_ENV': '"development"' } },
})
const ui = await import(pathToFileURL(file).href)
const $$ = (q: string) => [...document.querySelectorAll<HTMLElement>(q)]
async function open(t: TestContext, show: (host: HTMLElement) => Promise<() => Promise<void>>) {
  const host = document.body.appendChild(document.createElement('div')), end = await show(host)
  t.after(async () => { await end(); host.remove() })
}

// [feature:officepw]
test('Passwort festlegen: Abbrechen steht vorn, Übernehmen am Schluss', async t => {
  const said: unknown[] = [], names = () => $$('[role=alertdialog] button').map(b => b.textContent)
  await open(t, h => ui.openPassword(h, 'alt', (x: unknown) => said.push(x)))
  assert.deepEqual(names(), ['Abbrechen', 'Passwort entfernen', 'Übernehmen'])
  // Die Eingabetaste im Feld übernimmt, die anderen Knöpfe senden das Formular nicht ab
  assert.deepEqual($$('[role=alertdialog] button').map(b => (b as HTMLButtonElement).type), ['button', 'button', 'submit'])
})
test('Passwort festlegen ohne bestehendes Passwort: Abbrechen, Übernehmen', async t => {
  await open(t, h => ui.openPassword(h, undefined, () => { }))
  assert.deepEqual($$('[role=alertdialog] button').map(b => b.textContent), ['Abbrechen', 'Übernehmen'])
})
test('Passwort eingeben: Abbrechen steht vorn, Öffnen am Schluss und auf der Eingabetaste', async t => {
  const said: unknown[] = []
  await open(t, h => ui.openAsk(h, (x: unknown) => said.push(x)))
  const l = $$('[role=alertdialog] button') as HTMLButtonElement[]
  assert.deepEqual(l.map(b => [b.textContent, b.type, b.disabled]), [['Abbrechen', 'button', false], ['Öffnen', 'submit', true]])
  await ui.act(async () => { l[0].click() }); assert.deepEqual(said, [null])
})
// [/feature:officepw]
const press = (b: Element | undefined) => ui.act(async () => { assert.ok(b); b.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })) })
// [feature:docchart]
test('Daten des Diagramms: Das Feld sagt, was hineingehört', async t => {
  await open(t, h => ui.openFigure(h, () => { }))
  // Am Handy bleibt an beiden Seiten ein Rand
  const box = $$('[role=dialog]')[0].style; assert.equal(box.maxWidth, '520px'); assert.match(box.width, /^calc\((100vw - 24px|-24px \+ 100vw)\)$/)
  const field = $$('[role=dialog] textarea')[0] as HTMLTextAreaElement, hint = document.getElementById(field.getAttribute('aria-describedby') ?? '')
  assert.equal(field.placeholder, 'Monat;Umsatz\nJanuar;120\nFebruar;95'); assert.match(hint?.textContent ?? '', /Die erste Zeile enthält die Namen/)
})
// [/feature:docchart]
// [feature:officeribbon]
const knob = (name: string) => $$('button').find(b => b.textContent === name)!
test('Wert aus Tabelle: gesperrt sagt der Knopf, was fehlt, und tut nichts', async t => {
  const said: string[] = []
  await open(t, h => ui.openInsert(h, false, (x: string) => said.push(x)))
  const b = knob('Wert aus Tabelle') as HTMLButtonElement
  assert.equal(b.getAttribute('aria-disabled'), 'true'); assert.equal(b.disabled, false); assert.match(b.title, /zuerst eine rechnende Tabelle einfügen/)
  await press(b); assert.deepEqual(said, [])
})
test('Wert aus Tabelle mit rechnender Tabelle: wie jeder andere Knopf', async t => {
  const said: string[] = []
  await open(t, h => ui.openInsert(h, true, (x: string) => said.push(x)))
  assert.equal(knob('Wert aus Tabelle').title, 'Wert aus Tabelle'); await press(knob('Wert aus Tabelle')); assert.deepEqual(said, ['Wert'])
})
test('Bild im Dokument: Menü mit Gerät und Ablage, sobald der Editor Bilder annimmt', async t => {
  const said: string[] = []
  await open(t, h => ui.openInsert(h, false, (x: string) => said.push(x), { add: () => { }, say: () => { } }))
  await press(knob('Bild')); assert.deepEqual($$('[role=menuitem]').map(x => x.textContent), ['Vom Gerät …', 'Aus der Ablage …'])
  await press($$('[role=menuitem]')[0]); assert.deepEqual(said, ['Gerät'])
})
// [/feature:officeribbon]
