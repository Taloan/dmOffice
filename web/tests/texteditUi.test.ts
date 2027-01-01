// Texteditor mit Oberfläche: Rückfrage, bevor falsch gelesene Umlaute festgeschrieben werden, und was nach einem Konflikt und einem
// abgelehnten Speichern in der Datei steht. Der Server ist nachgestellt, alles andere ist der echte Editor.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { build } from 'rolldown'
import { realWorker } from './texteditWorker.ts'

const w = new JSDOM('<!doctype html><html lang="de"><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' }).window as any
for (const k of Object.getOwnPropertyNames(w)) if (!(k in globalThis)) (globalThis as any)[k] = w[k]
for (const k of ['Event', 'CustomEvent', 'EventTarget', 'navigator']) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true })
class Watch { observe() { } unobserve() { } disconnect() { } takeRecords() { return [] } }
const own = { ResizeObserver: Watch, IntersectionObserver: Watch, matchMedia: () => ({ matches: false, addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } }), requestAnimationFrame: () => 0, cancelAnimationFrame() { } }
Object.assign(globalThis, own, { window: w, document: w.document, IS_REACT_ACT_ENVIRONMENT: true, Worker: function (_: URL, o: { name: string }) { return realWorker(o.name === 'dmoffice-find' ? 'findWorker.ts' : 'checkWorker.ts') } })
Object.assign(w, own)
Object.defineProperty(w.navigator, 'language', { value: 'de-DE', configurable: true })
w.Range.prototype.getClientRects = () => []

/** Der Server: eine Datei mit ihrem Stand */
const srv = { data: new Uint8Array(), etag: 1, refuse: 0, notes: [] as string[], copies: [] as { name: string; text: string }[] }
const json = (x: object, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  if (url.startsWith('/api/files/info')) return json({ item: { etag: '"' + srv.etag + '"', size: srv.data.length } })
  if (url.startsWith('/api/files/download')) return new Response(srv.data)
  if (url.startsWith('/api/files/text')) {
    if (srv.refuse) return json({ error: 'Die Datei ist in einem anderen Programm geöffnet oder schreibgeschützt.', code: 'locked' }, srv.refuse)
    if (new Headers(init.headers).get('If-Match') !== '"' + srv.etag + '"') return json({ error: 'Die Datei wurde inzwischen geändert.', conflict: true }, 409)
    srv.data = new Uint8Array(await (init.body as Blob).arrayBuffer()); srv.etag++
    return json({ etag: '"' + srv.etag + '"' })
  }
  if (url.startsWith('/api/files/upload')) { const f = (init.body as FormData).get('file') as File; srv.copies.push({ name: f.name, text: await f.text() }); return json({ files: [{ path: f.name }] }) }
  return json({})
}) as typeof fetch

const dir = mkdtempSync(join(tmpdir(), 'textedit-ui-')), file = join(dir, 'ui.mjs')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
(globalThis as any).texteditNotes = srv.notes
await build({
  input: join(import.meta.dirname, 'texteditEntry.tsx'), platform: 'browser', logLevel: 'silent', output: { file, format: 'esm', codeSplitting: false },
  transform: { define: { 'process.env.NODE_ENV': '"development"' } },
  // Der Rahmen der Anwendung gehört nicht dazu: Von ihm braucht der Editor nur die Meldungen
  plugins: [{ name: 'rahmen', resolveId: (id: string) => id === '../App' || id === '../appContext' ? 'rahmen' : null, load: (id: string) => id === 'rahmen' ? 'export const useApp = () => ({ notify: (a, b) => globalThis.texteditNotes.push(b ? a + ": " + b : a) })' : null }],
})
const ui = await import(pathToFileURL(file).href)

const rest = (ms = 30) => ui.act(async () => { await new Promise(r => setTimeout(r, ms)) })
const until = async (ok: () => unknown, what: string) => { for (const end = Date.now() + 8000; !ok(); await rest()) if (Date.now() > end) assert.fail('Zeit abgelaufen: ' + what + ' · ' + document.body.textContent) }
const named = (name: string) => [...document.querySelectorAll<HTMLElement>('button, [role=menuitem]')].filter(b => [b.getAttribute('aria-label'), b.textContent?.trim()].includes(name))
const click = async (name: string, nth = 0) => { const b = named(name).at(nth); assert.ok(b, name); await ui.act(async () => b.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }))); await rest() }
const says = (text: string) => document.body.textContent!.includes(text)
const str = (x = srv.data) => new TextDecoder().decode(x), bytes = (x: string) => new TextEncoder().encode(x)

async function open(t: TestContext, data: Uint8Array, name = 'notiz.txt', textEdit?: object) {
  Object.assign(srv, { data, etag: 1, refuse: 0, copies: [] }); srv.notes.length = 0
  const host = document.body.appendChild(document.createElement('div')), x = await ui.openEditor(host, name, true, textEdit)
  t.after(async () => { await x.end(); host.remove() })
  await until(() => host.querySelector('.cm-content') && named('Kodierung').length, 'geladen')
  const text = () => [...host.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n')
  const { EditorView } = ui
  const type = async (s: string) => { const v = EditorView.findFromDOM(host.querySelector('.cm-editor')!); await ui.act(async () => v.dispatch({ changes: { from: 0, insert: s } })); await rest() }
  const save = async () => { await ui.act(async () => { document.querySelector('[data-textedit]')!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })) }); await rest(60) }
  return { text, type, save, seen: x.seen, show: x.show }
}
/** Eintrag im Menü Kodierung: oben „Speichern als“ (0), unten „Neu lesen als“ (1) */
const encoding = async (name: string, part: 0 | 1) => { await click('Kodierung'); await click(name, part) }

test('UTF-8 als Windows-1252 gelesen: Vor dem Speichern in Unicode wird gefragt; abgelehnt bleibt jedes Byte', async t => {
  const e = await open(t, bytes('Grüße\n'))
  await encoding('Windows-1252', 1); await until(() => e.text().startsWith('GrÃ¼'), 'neu gelesen')
  await encoding('UTF-8', 0); assert.ok(says('je zwei falsche Zeichen')); await click('Abbrechen')
  assert.equal(named('Kodierung')[0].textContent, 'Windows-1252'); await e.save(); assert.equal(str(), 'Grüße\n')
  // Der zweite Weg: Ein Zeichen passt nicht in Windows-1252, der Dialog bietet UTF-8 an
  await e.type('→'); await e.save(); assert.ok(says('lässt sich in Windows-1252 nicht speichern'))
  await click('Als UTF-8 speichern'); assert.ok(says('je zwei falsche Zeichen')); await click('Abbrechen'); await rest(60)
  assert.equal(str(), 'Grüße\n')
  await e.save(); await click('Als UTF-8 speichern'); await click('Trotzdem ändern'); await until(() => str() === '→GrÃ¼ÃŸe\n', 'auf Wunsch gespeichert')
  // Jetzt ist es entschieden: keine zweite Frage
  await encoding('UTF-16 LE', 0); assert.ok(!says('je zwei falsche Zeichen')); assert.equal(named('Kodierung')[0].textContent, 'UTF-16 LE')
})

test('Echtes Windows-1252 wird ohne Rückfrage in UTF-8 gespeichert', async t => {
  const e = await open(t, Uint8Array.of(0x47, 0x72, 0xFC, 0xDF, 0x65))
  await encoding('UTF-8', 0); assert.ok(!says('je zwei falsche Zeichen')); await e.save(); assert.equal(str(), 'Grüße')
})

test('Konflikt: Erst bleibt der andere Stand in der Datei, „Überschreiben“ schreibt den eigenen; gesperrt heißt nicht gespeichert', async t => {
  const e = await open(t, bytes('alt'))
  await e.type('mein '); srv.data = bytes('fremd'); srv.etag = 7
  await e.save(); await until(() => says('Die Datei wurde inzwischen geändert'), 'Frage'); assert.equal(str(), 'fremd')
  await click('Überschreiben'); await until(() => str() === 'mein alt', 'überschrieben'); assert.ok(!says('Nicht gespeichert'))
  srv.refuse = 423; await e.type('noch '); await e.save()
  assert.equal(str(), 'mein alt'); assert.ok(srv.notes.some(n => n.includes('schreibgeschützt')), srv.notes.join()); assert.ok(named('Jetzt speichern').length)
  srv.refuse = 0; await click('Jetzt speichern'); await until(() => str() === 'noch mein alt', 'gespeichert')
})

test('Schreibrecht während des Bearbeitens entzogen: „Zurück“ fragt, der Text lässt sich als Kopie sichern', async t => {
  const e = await open(t, bytes('alt'))
  await e.type('mein '); srv.refuse = 403; await e.show(false)
  assert.ok(says('Du darfst diese Datei nicht mehr ändern'))
  await e.type('') // der Editor nimmt nichts mehr an, zeigt den Text aber weiter
  assert.equal(document.querySelector('.cm-content')!.getAttribute('contenteditable'), 'false')
  await click('Zurück'); assert.equal(e.seen.closed, false); assert.ok(says('Dein Text steht noch hier')); assert.equal(e.text(), 'mein alt')
  await click('Abbrechen'); assert.equal(e.seen.closed, false)
  // Recht wieder da: weiter wie vorher
  await e.show(true); assert.equal(document.querySelector('.cm-content')!.getAttribute('contenteditable'), 'true'); await e.show(false)
  await click('Zurück'); await click('Als Kopie speichern', -1); await until(() => e.seen.closed, 'geschlossen')
  assert.deepEqual(srv.copies, [{ name: 'notiz (Kopie).txt', text: 'mein alt' }]); assert.equal(str(), 'alt')
})

for (const [status, text] of [[403, 'nicht mehr ändern'], [404, 'gibt es nicht mehr']] as const) test('Speichern mit ' + status + ' abgelehnt: Es wird eine Kopie angeboten', async t => {
  const e = await open(t, bytes('alt'))
  await e.type('mein '); srv.refuse = status; await e.save(); await until(() => says(text), 'Frage')
  assert.deepEqual([e.seen.closed, srv.notes], [false, []])
  await click('Als Kopie speichern'); await until(() => e.seen.closed, 'geschlossen'); assert.equal(srv.copies[0].text, 'mein alt')
})

test('Schreibrecht entzogen, aber nichts geändert: „Zurück“ schließt ohne Frage', async t => {
  const e = await open(t, bytes('alt')); await e.show(false); assert.ok(!says('Du darfst diese Datei')); await click('Zurück'); assert.equal(e.seen.closed, true)
})

test('Statuszeile: Einzahl und Mehrzahl', async t => {
  const e = await open(t, bytes(''))
  assert.ok(says('0 Zeichen, 1 Zeile') && !says('1 Zeilen'), document.body.textContent!)
  await e.type('a'); assert.ok(says('1 Zeichen, 1 Zeile') && !says('1 Zeilen'))
  await e.type('b\n'); assert.ok(says('3 Zeichen, 2 Zeilen'))
})

test('Formatprüfung: Bis zum ersten Ergebnis steht nichts da; „Format nicht geprüft“ nur, wenn die Prüfung kein Ergebnis hatte', async t => {
  let early = false
  const watch = new w.MutationObserver(() => { early ||= says('Format nicht geprüft') })
  watch.observe(document.body, { childList: true, subtree: true, characterData: true })
  await open(t, bytes('{"a": 1}'), 'a.json'); await until(() => says('Format in Ordnung'), 'geprüft'); watch.disconnect()
  assert.equal(early, false)
})

test('Formatprüfung: Startet ihr Thread nicht, steht „Format nicht geprüft“ da', async t => {
  const real = (globalThis as any).Worker
  ;(globalThis as any).Worker = function () { throw new Error('gesperrt') }
  t.after(() => { (globalThis as any).Worker = real })
  await open(t, bytes('{"a": 1}'), 'b.json'); await until(() => says('Format nicht geprüft'), 'Hinweis')
})

/** Regeln der Stylesheets, die für das Element gelten, auch die in @media */
const rulesFor = (el: Element) => { const out: string[] = []; const walk = (list: any, media = '') => { for (const r of list) { if (r.media) walk(r.cssRules, r.media.mediaText); else { let on = false; try { on = !!r.selectorText && el.matches(r.selectorText) } catch { /* kennt jsdom nicht */ } if (on) out.push(media + '|' + r.cssText) } } }; for (const s of document.styleSheets) walk(s.cssRules); return out }

for (const [look, head] of [[2, '#3c3d49'], [0, null], [1, null]] as const) test('Darstellung ' + look + ' in hellem dmOffice: Farben von Suchleiste und Dialogen', async t => {
  await open(t, bytes('alt'), 'notiz.txt', { look })
  await click('Ansicht'); await click('Einstellungen'); await until(() => document.querySelector('.fui-DialogSurface'), 'Dialog')
  const dialog = rulesFor(document.querySelector('.fui-DialogSurface')!).filter(r => r.includes('--dm-dlg-head')).join()
  assert.equal(dialog.includes(head ?? '--dm-dlg-head'), !!head, dialog)
  const frame = rulesFor(document.querySelector('[data-textedit]')!.parentElement!).filter(r => r.includes('--dm-ci:')).join()
  assert.equal(frame.includes('--dm-ci: #1c1d23'), !!head, frame)
})

test('Suchleiste auf schmalem Bildschirm: Die Zeile bricht um, das Feld nimmt die ganze Breite', async t => {
  await open(t, bytes('alt'))
  await ui.act(async () => { document.querySelector('[data-textedit]')!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true, cancelable: true })) }); await rest()
  const fields = [...document.querySelectorAll('[role=search] .fui-Input')]
  assert.equal(fields.length, 2)
  for (const f of fields) {
    assert.equal((f as HTMLElement).style.width, '')
    assert.ok(rulesFor(f).some(r => r.startsWith('(max-width: 640px)') && r.includes('width: 100%')), 'Feld')
    assert.ok(rulesFor(f.parentElement!).some(r => r.startsWith('(max-width: 640px)') && r.includes('flex-wrap: wrap')), 'Zeile')
  }
})

test('Suchleiste auf schmalem Bildschirm: Sie steht über dem Text und verdeckt keine Zeile', async t => {
  await open(t, bytes('alt'))
  await ui.act(async () => { document.querySelector('[data-textedit]')!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })) }); await rest()
  const bar = document.querySelector('[role=search]')!, small = (el: Element, rule: string) => rulesFor(el).some(r => r.startsWith('(max-width: 640px)') && r.includes(rule))
  assert.ok(small(bar, 'position: relative'), 'Leiste im Fluss'); assert.ok(small(bar, 'order: -1'), 'Leiste oben')
  assert.ok(small(document.querySelector('.cm-editor')!.parentElement!, 'position: relative'), 'Text darunter')
  assert.ok(small(bar.parentElement!, 'flex-direction: column'), 'untereinander')
})

test('Suche: Der leere Suchbereich von CodeMirror ist unsichtbar, behält aber seinen Platz, damit Treffer ins Bild rollen', async t => {
  await open(t, bytes('alt'))
  await ui.act(async () => { document.querySelector('[data-textedit]')!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })) }); await rest()
  await until(() => document.querySelector('.cm-panels'), 'Suchbereich'); const rules = rulesFor(document.querySelector('.cm-panels')!).join()
  assert.ok(rules.includes('visibility: hidden') && rules.includes('height: 0'), rules); assert.ok(!rules.includes('display: none'), rules)
})
