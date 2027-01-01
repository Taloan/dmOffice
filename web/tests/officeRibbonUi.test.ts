// [feature:officeribbon]
// Menüband der Office-Editoren außerhalb des Browsers: Wer im Text schreibt, schreibt nach Menüs und Klappen dort weiter
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { build } from 'rolldown'

let phone = false
const w = new JSDOM('<!doctype html><html lang="de"><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' }).window as any
for (const k of Object.getOwnPropertyNames(w)) if (!(k in globalThis)) (globalThis as any)[k] = w[k]
for (const k of ['Event', 'CustomEvent', 'EventTarget', 'navigator', 'AbortController', 'AbortSignal']) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true })
class Watch { observe() { } unobserve() { } disconnect() { } takeRecords() { return [] } }
const own = { ResizeObserver: Watch, IntersectionObserver: Watch, matchMedia: (q: string) => ({ matches: phone && q.includes('max-width: 767px'), addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } }) }
Object.assign(globalThis, own, { window: w, document: w.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.assign(w, own)
Object.defineProperty(w.navigator, 'language', { value: 'de-DE', configurable: true })
Object.defineProperty(w.HTMLElement.prototype, 'isContentEditable', { get() { return !!this.closest('[contenteditable=true]') }, configurable: true })
// Ohne Layout: ein schmales Fenster, in dem jede Gruppe offen 400 und als Knopf 84 Pixel braucht
Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', { get: () => 800, configurable: true })
Object.defineProperty(w.HTMLElement.prototype, 'offsetWidth', { get() { return this.dataset.shut ? 84 : 400 }, configurable: true })

const dir = mkdtempSync(join(tmpdir(), 'office-ribbon-')), file = join(dir, 'ui.mjs')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
await build({
  input: join(import.meta.dirname, 'officeRibbonEntry.tsx'), platform: 'browser', logLevel: 'silent', output: { file, format: 'esm', codeSplitting: false },
  transform: { define: { 'process.env.NODE_ENV': '"development"' } },
})
const ui = await import(pathToFileURL(file).href)

async function start(t: TestContext, onPhone: boolean) {
  phone = onPhone
  const host = document.body.appendChild(document.createElement('div')), x = await ui.openRibbon(host)
  t.after(async () => { await x.end(); host.remove() })
  const text = x.text() as HTMLElement
  await ui.act(async () => text.focus())
  return { text, host }
}
const named = (name: string) => [...document.querySelectorAll<HTMLElement>('button, [role=menuitem]')].filter(b => [b.getAttribute('aria-label'), b.textContent?.trim()].includes(name)).at(-1)
/** Klick wie im Browser: Das Drücken setzt den Fokus, wenn der Knopf es nicht verhindert. keys: mit der Eingabetaste ausgelöst */
async function click(name: string, keys = false) {
  const b = named(name)
  assert.ok(b, name)
  if (keys) await ui.act(async () => b.focus())
  else if (await ui.act(async () => b.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true })))) await ui.act(async () => b.focus())
  await ui.act(async () => { b.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, detail: keys ? 0 : 1 })) })
  await rest()
  // Ein Menü setzt den Fokus auf seinen ersten Eintrag; ohne Layout findet es ihn nicht
  await ui.act(async () => document.querySelector<HTMLElement>('[role=menu] [role=menuitem]')?.focus())
}
const rest = () => ui.act(async () => { await new Promise(r => setTimeout(r, 30)) })
const esc = async () => { await ui.act(async () => { document.activeElement!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) }); await rest() }
const at = () => document.activeElement?.getAttribute('aria-label') ?? (document.activeElement as HTMLElement | null)?.textContent

test('Handy: Nach der Wahl des Reiters steht die Schreibmarke wieder im Text', async t => {
  const { text } = await start(t, true)
  await click('Reiter: Start'); assert.equal(document.activeElement?.getAttribute('role'), 'menuitem')
  await click('Einfügen')
  assert.ok(named('Reiter: Einfügen')); assert.ok(document.activeElement === text, at() ?? '')
})
test('Handy: Mit der Tastatur geöffnet geht der Fokus auf den Knopf zurück', async t => {
  await start(t, true)
  await click('Reiter: Start', true); await click('Einfügen', true)
  assert.equal(at(), 'Reiter: Einfügen')
})
test('Menü eines Befehls: Mit der Maus aus dem Text geöffnet geht Esc zurück in den Text, mit der Tastatur auf den Knopf', async t => {
  const { text } = await start(t, true)
  await click('Zeilenabstand'); assert.equal(at(), '1,5'); await esc(); assert.ok(document.activeElement === text, at() ?? '')
  await click('Zeilenabstand', true); await esc(); assert.equal(at(), 'Zeilenabstand')
})
test('Klappe: Esc im Menü geht zu seinem Knopf, das nächste Esc in den Text', async t => {
  const { text } = await start(t, false)
  await click('Absatz'); assert.ok(document.activeElement === text, at() ?? '')
  await click('Zeilenabstand'); await esc(); assert.equal(at(), 'Zeilenabstand')
  await esc()
  assert.ok(!named('Zeilenabstand')); assert.ok(document.activeElement === text, at() ?? '')
})
test('Klappe: mit der Tastatur geöffnet geht Esc auf den Knopf der Gruppe', async t => {
  await start(t, false)
  await click('Absatz', true); await ui.act(async () => named('Zeilenabstand')!.focus())
  await esc()
  assert.ok(!named('Zeilenabstand')); assert.equal(at(), 'Absatz')
})
test('Klappe: Ein Klick in ein anderes Feld schließt sie und lässt den Fokus dort', async t => {
  const { host } = await start(t, false), other = host.querySelector('input')!
  await click('Absatz')
  await ui.act(async () => { other.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true })); other.focus(); other.dispatchEvent(new w.MouseEvent('click', { bubbles: true, detail: 1 })) }); await rest()
  assert.ok(!named('Zeilenabstand')); assert.ok(document.activeElement === other, at() ?? '')
})
/** Drücken auf eine Stelle ohne Befehl. Gesperrte Knöpfe melden im Browser kein mousedown, der Fokus geht trotzdem verloren */
async function pressIdle(el: HTMLElement) {
  await ui.act(async () => {
    el.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    if ((el.closest('button') as HTMLButtonElement | null)?.disabled || el.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true }))) (document.activeElement as HTMLElement).blur()
  })
  await rest()
}
test('Klappe: Ein Klick auf ihren Rand oder einen gesperrten Befehl nimmt den Fokus nicht aus dem Text', async t => {
  const { text } = await start(t, false)
  await click('Absatz')
  await pressIdle(document.querySelector('.fui-PopoverSurface')!); assert.ok(document.activeElement === text, 'Rand')
  await pressIdle(named('Nummerierung')!); assert.ok(document.activeElement === text, 'gesperrt')
  await esc(); assert.ok(!named('Zeilenabstand')); assert.ok(document.activeElement === text)
})
test('Klappe: Esc schließt sie auch, wenn gerade nichts den Fokus hat', async t => {
  const { text } = await start(t, false)
  await click('Absatz'); await ui.act(async () => text.blur()); await esc()
  assert.ok(!named('Zeilenabstand')); assert.ok(document.activeElement === text, at() ?? '')
})
test('Menüband: Ein Klick auf eine freie Stelle oder einen gesperrten Befehl nimmt den Fokus nicht aus dem Text', async t => {
  const { text } = await start(t, false)
  await pressIdle(document.querySelector('[data-group=font]')!); assert.ok(document.activeElement === text, 'frei')
  await pressIdle(named('Hochgestellt')!); assert.ok(document.activeElement === text, 'gesperrt')
})
test('Ein Menü, das ein Klick daneben schloss, holt den Fokus später nicht vom Knopf', async t => {
  const { text } = await start(t, true)
  await click('Zeilenabstand')
  await ui.act(async () => { document.body.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true })); text.focus(); document.body.dispatchEvent(new w.MouseEvent('click', { bubbles: true, detail: 1 })) }); await rest()
  assert.ok(!named('1,5')); assert.ok(document.activeElement === text, at() ?? '')
  // Mit Tab von einem anderen Knopf des Menübands
  await ui.act(async () => named('Aufzählung')!.focus())
  await ui.act(async () => { document.activeElement!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); named('Zeilenabstand')!.focus() })
  assert.equal(at(), 'Zeilenabstand')
})
test('Reiterwechsel: Aus dem Text bleibt die Schreibmarke dort, ein Eingabefeld des Menübands übernimmt vorher seinen Wert', async t => {
  const { text } = await start(t, false), field = () => document.querySelector<HTMLInputElement>('[aria-label=Name]')
  await click('Reiter Layout'); assert.ok(document.activeElement === text, at() ?? '')
  await ui.act(async () => { field()!.focus(); Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value')!.set!.call(field(), 'Neu'); field()!.dispatchEvent(new w.Event('input', { bubbles: true })) })
  await click('Reiter Start')
  assert.ok(!field()); assert.equal(ui.saved.name, 'Neu')
})
test('Suchen: kurz beschriftet, der Hinweis nennt den Befehl wie in der Tabelle', async t => {
  await start(t, false)
  const b = named('Suchen und ersetzen')
  assert.equal(b?.textContent?.trim(), 'Suchen'); assert.equal(b?.title, 'Suchen und ersetzen (Strg+F)')
})
// [/feature:officeribbon]
