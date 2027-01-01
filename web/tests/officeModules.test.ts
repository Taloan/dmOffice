// [feature:officeribbon]
// Die Office-Editoren nebeneinander, so wie sie gezeichnet sind: Gleiche Befehle stehen im selben Reiter, in derselben Gruppe und
// Folge und haben denselben Namen, dasselbe Symbol und dieselbe Farbe
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { build } from 'rolldown'
import { COMMANDS } from '../src/office/ribbon/commands.ts'
import { cmdsOf, groupsOf, LAYOUT, type Mod, MODS, type TabId, tabLabel } from '../src/office/ribbon/layout.ts'

/** Die Module, die es in dieser Version gibt; layout.ts kennt immer alle drei */
const HERE = MODS.filter(m => m !== 'slides')

let phone = false
const w = new JSDOM('<!doctype html><html lang="de"><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' }).window as any
for (const k of Object.getOwnPropertyNames(w)) if (!(k in globalThis)) (globalThis as any)[k] = w[k]
for (const k of ['Event', 'CustomEvent', 'EventTarget', 'navigator', 'AbortController', 'AbortSignal']) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true })
class Watch { observe() { } unobserve() { } disconnect() { } takeRecords() { return [] } }
const own = { ResizeObserver: Watch, IntersectionObserver: Watch, ClipboardItem: class { }, matchMedia: (q: string) => ({ matches: phone && q.includes('max-width: 767px'), addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } }) }
Object.assign(globalThis, own, { window: w, document: w.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.assign(w, own)
for (const k of ['addEventListener', 'removeEventListener', 'dispatchEvent']) (globalThis as any)[k] = w[k].bind(w)
Object.defineProperty(w.navigator, 'language', { value: 'de-DE', configurable: true })
// Ohne Layout: ein breites Fenster, in dem jede Gruppe Platz hat
for (const [k, v] of [['clientWidth', 1600], ['clientHeight', 800]] as const) Object.defineProperty(w.HTMLElement.prototype, k, { get: () => v, configurable: true })
const none = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 })
w.Element.prototype.scrollIntoView = () => { }; w.Element.prototype.scrollTo = () => { }
w.Range.prototype.getClientRects = () => [none()]; w.Range.prototype.getBoundingClientRect = none; w.Element.prototype.getClientRects = () => [none()]
w.document.elementFromPoint = () => null
w.HTMLCanvasElement.prototype.getContext = () => new Proxy({ measureText: (x: string) => ({ width: x.length * 7 }) } as any, { get: (o, k) => o[k] ?? (() => { }), set: () => true })

/** Der Server: gibt je Modul eine leere Datei heraus, kennt keine Verschlüsselung der Anfragen, alles andere wartet */
let may = true
const TEXT: Record<string, string> = { dmdoc: '', dmtable: JSON.stringify({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'T', cells: { A1: { v: 'Was' } } }] }) }
globalThis.fetch = w.fetch = (async (url: string) => {
  const u = new URL(String(url), 'http://localhost'), path = u.searchParams.get('path') ?? ''
  if (u.pathname === '/api/e2e/key') return new Response('', { status: 404 })
  if (!u.pathname.endsWith('/coedit/open')) return new Promise(() => { })
  return new Response(JSON.stringify({ state: 'ok', id: 1, path, write: may, session: 's', base: 0, head: 0, etag: '"1"', text: TEXT[path.split('.').at(-1)!], steps: [], known: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch

const dir = mkdtempSync(join(tmpdir(), 'office-modules-')), file = join(dir, 'ui.mjs')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
await build({
  input: join(import.meta.dirname, 'officeModulesEntry.tsx'), platform: 'browser', logLevel: 'silent', output: { file, format: 'esm', codeSplitting: false },
  // Stile und Bilder der Pakete braucht das Menüband nicht
  plugins: [{ name: 'leer', load: id => /\.(css|png|svg|gif|webp|jpe?g|woff2?|wasm)$|\?(url|raw|worker|inline)/.test(id) ? { code: 'export default ""', moduleType: 'js' } : null }],
  transform: { define: { 'process.env.NODE_ENV': '"development"' } },
})
const ui = await import(pathToFileURL(file).href)
let io: unknown

const $$ = (q: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>(q)], rest = (ms = 10) => ui.act(async () => { await new Promise(r => setTimeout(r, ms)) })
const until = async (what: string, ok: () => unknown) => { for (let i = 0; i < 400; i++) { if (ok()) return; await rest() } throw new Error(`Darauf gewartet: ${what}; ${document.body.textContent!.slice(0, 300)}`) }
const press = async (b: HTMLElement) => { await ui.act(async () => { b.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true })); b.click() }); await rest() }

interface Drawn { name: string; icon: string; tone: string }
interface Shown { group: string; cmds: Drawn[]; /** Name → Reihe und Stelle darin */ at: Map<string, string> }
const bare = (x: string) => x.replace(/^\w+\|/, ''), plain = (x: string) => x.replace(/ \([^()]+\)(?:\. .*)?$/, '')
/** Die Befehle einer Gruppe in ihrer Folge. Der Pfeil eines Farbknopfs gehört zu ihm. */
const read = (el: HTMLElement): Drawn[] => $$('button', el).map(b => {
  const svg = $$('svg', b).at(-1) as unknown as SVGElement
  // Der Farbknopf malt unter sein Symbol die zuletzt gewählte Farbe; sein Symbol ist das letzte
  return { name: plain(b.getAttribute('aria-label') ?? b.textContent!), icon: svg ? [...svg.querySelectorAll('path')].map(p => p.getAttribute('d')).join(' ') : '', tone: (b as HTMLButtonElement).disabled ? 'gesperrt' : svg?.style.color ?? '' }
}).filter(x => !x.name.includes(': '))
/** Stelle jedes Befehls in den zwei Reihen einer Gruppe */
const rowsOf = (el: HTMLElement) => new Map($$('button', el).flatMap(b => {
  const part = [...el.firstElementChild!.children].find(x => x !== b && x.contains(b)), rows = [...part?.firstElementChild?.children ?? []], r = rows.findIndex(x => x !== b && x.contains(b))
  return r < 0 ? [] : [[plain(b.getAttribute('aria-label') ?? b.textContent!), `Reihe ${r + 1}, Stelle ${[...rows[r].children].findIndex(x => x.contains(b)) + 1}`]]
}))
const tabs = () => $$('[role=tab]').filter(x => x.closest('[role=tablist]')), bar = () => $$('[role=toolbar]').filter(x => x.querySelector('[data-group], [role=group]')).at(-1)!

async function open(t: TestContext, mod: Mod, onPhone = false) {
  phone = onPhone
  const host = document.body.appendChild(document.createElement('div')), x = await ui.openModule(host, mod, io)
  let done = false
  const end = async () => { if (!done) { done = true; await x.end(); host.remove() } }
  t.after(end)
  await until('Menüband ' + mod, () => $$('[role=toolbar] [role=group]').length > 3)
  return end
}
/** Alle festen Reiter eines Moduls */
async function all(t: TestContext, mod: Mod) {
  const end = await open(t, mod), out: Partial<Record<TabId, Shown[]>> = {}, names = new Map((['start', 'insert', 'layout', 'own', 'review', 'view'] as TabId[]).map(x => [bare(tabLabel(mod, x)), x]))
  for (const name of tabs().map(x => x.textContent!)) {
    if (!names.has(name)) continue
    await press(tabs().find(x => x.textContent === name)!)
    out[names.get(name)!] = $$('[data-group]', bar()).map(g => ({ group: g.dataset.group!, cmds: read(g), at: rowsOf(g) }))
  }
  await end()
  return out
}
const labelOf = (id: string) => { const c = COMMANDS[id as keyof typeof COMMANDS] as { label: string } | undefined; return c && bare(c.label) }

let got: Record<Mod, Partial<Record<TabId, Shown[]>>>
test('alle drei Module zeichnen ihre Reiter', async t => {
  got = {} as typeof got
  for (const m of HERE) got[m] = await all(t, m)
  for (const m of HERE) assert.ok(Object.keys(got[m]).length >= 5, `${m}: ${Object.keys(got[m])}`)
})
describe('gemeinsame Befehle', () => {
  const where = (m: Mod) => new Map(Object.entries(got[m]).flatMap(([tab, groups]) => groups!.flatMap(g => g.cmds.map(c => [c.name, { ...c, at: `${tab}/${g.group}` }] as const))))
  it('stehen im selben Reiter in derselben Gruppe und sehen gleich aus', () => {
    const shared = new Set(Object.keys(COMMANDS).map(labelOf)), maps = HERE.map(where); let n = 0
    for (const [i, a] of maps.entries()) for (const [j, b] of maps.entries()) if (i < j) for (const [name, x] of a) {
      const y = b.get(name)
      if (!y || !shared.has(name)) continue
      n++
      const same = x.tone === 'gesperrt' || y.tone === 'gesperrt' ? { icon: 1, at: 1 } : { icon: 1, at: 1, tone: 1 }
      for (const k of Object.keys(same) as (keyof typeof same)[]) assert.equal(y[k as 'icon'], x[k as 'icon'], `${name}, ${k}: ${HERE[i]} und ${HERE[j]}`)
    }
    assert.ok(n > 10 * HERE.length * (HERE.length - 1), String(n))
  })
  it('fehlt einem Modul ein Befehl, rücken die übrigen nach: In Zwischenablage, Schrift und Ausrichtung bleibt keine Lücke', () => {
    let n = 0
    for (const m of HERE) for (const id of ['clip', 'font', 'align']) {
      const g = got[m].start!.find(x => x.group === id)!, rows = new Map<string, number[]>()
      for (const at of g.at.values()) { const [, row, place] = /Reihe (\d), Stelle (\d+)/.exec(at)!; rows.set(row, [...rows.get(row) ?? [], +place]); n++ }
      // Der Pfeil eines Farbknopfs steht an der Stelle seines Knopfs
      for (const [row, list] of rows) assert.deepEqual([...new Set(list)], [...new Set(list)].map((_, i) => i + 1), `${m} ${id}, Reihe ${row}`)
    }
    assert.ok(n > 15 * HERE.length, String(n))
    // „Format übertragen“ gibt es im Dokument nicht immer; ohne steht „Formatierung entfernen“ dort vorn
    const clear = got.doc.start!.find(x => x.group === 'clip')!.at.get('Formatierung entfernen'), paint = got.doc.start!.some(x => x.cmds.some(c => c.name === 'Format übertragen'))
    assert.equal(clear, `Reihe 2, Stelle ${paint ? 2 : 1}`)
    assert.equal(document.querySelectorAll('[data-free]').length, 0)
  })
  it('die Farbe ist überall verglichen, wo ein Befehl nicht gesperrt ist: Schrift und Ausrichtung sind es nirgends', () => {
    for (const m of HERE) for (const g of got[m].start!.filter(x => x.group === 'font' || x.group === 'align')) assert.deepEqual(g.cmds.filter(x => x.tone === 'gesperrt').map(x => x.name), [], m)
  })
  it('stehen in derselben Folge', () => {
    for (const [i, a] of HERE.entries()) for (const b of HERE.slice(i + 1)) for (const tab of Object.keys(got[a]) as TabId[]) {
      const list = (m: Mod) => (got[m][tab] ?? []).flatMap(x => x.cmds.map(c => c.name)), x = list(a), y = list(b)
      assert.deepEqual(y.filter(n => x.includes(n)), x.filter(n => y.includes(n)), `${tab}: ${a} und ${b}`)
    }
  })
  it('Zwischenablage, Schrift und Ausrichtung stehen vorn, Suchen am Ende', () => {
    for (const m of HERE) { const ids = got[m].start!.map(x => x.group); assert.deepEqual(ids.slice(0, 3), ['clip', 'font', 'align']); assert.deepEqual(ids.slice(-2), ['templates', 'find']) }
  })
})
test('Tabelle: Nach „Funktionen“ und Esc geht die offene Eingabe in ihrem Feld weiter', async t => {
  await open(t, 'sheet')
  const cell = $$('textarea').find(x => x.closest('[role=grid]')) as HTMLTextAreaElement
  await ui.act(async () => { cell.focus(); Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value')!.set!.call(cell, '=1+2'); cell.dispatchEvent(new w.Event('input', { bubbles: true })) }); await rest()
  await press(tabs().find(x => x.textContent === 'Einfügen')!)
  const b = $$('button', bar()).find(x => x.textContent === 'Funktionen')!, field = () => $$('input').find(x => x.getAttribute('aria-label') === 'Funktion suchen')
  await press(b); await until('Auswahl', field)
  await ui.act(async () => { field()!.focus(); field()!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
  await until('Auswahl zu', () => !field()); await rest(60)
  assert.equal(cell.value, '=1+2'); assert.ok(document.activeElement === cell, document.activeElement?.outerHTML.slice(0, 200))
})
it('kein Befehl ohne Platz: „Weitere Befehle“ steht in keinem Modul', () => {
  for (const m of HERE) assert.deepEqual(Object.values(got[m]).flatMap(x => x!.map(g => g.group)).filter(x => x === 'more'), [], m)
})
it('jeder gemeinsame Befehl, den die Aufteilung vorsieht, ist gezeichnet', () => {
  // Formen gibt es im Dokument noch nicht, Format übertragen, Zeilenabstand, Kopf- und Fußzeile (bis dahin in „Seite einrichten“) und Textfelder erst mit ihrem Schalter, Kommentare und Diagramme noch nicht in der Präsentation; hoch- und tiefgestellt kennt eine Zelle erst mit „Zellen formatieren“
  const not: Record<Mod, string[]> = { doc: ['paint', 'spacing', 'headFoot', 'shapes', 'textbox'], sheet: ['sup', 'sub'], slides: ['chart', 'smartart', 'comment', 'comments'] }
  not.sheet = [] // [feature:cellformat]
  for (const m of HERE) for (const tab of Object.keys(LAYOUT[m]) as TabId[]) {
    if (['band', 'shape', 'table', 'picture', 'chart', 'chartData', 'smartart'].includes(tab)) continue
    const names = new Set((got[m][tab] ?? []).flatMap(x => x.cmds.map(c => c.name)))
    assert.deepEqual(groupsOf(m, tab).flatMap(cmdsOf).filter(id => labelOf(id) && !names.has(labelOf(id)!)), not[m].filter(id => groupsOf(m, tab).flatMap(cmdsOf).includes(id)), `${m} ${tab}`)
  }
})
test('Dokument, Kopf- oder Fußzeile offen: Die Reiter richten sich nach ihr, die Seitenansicht bleibt an und eine Tabelle darin wird keine rechnende', async t => {
  const show = async (band: boolean) => {
    const host = document.body.appendChild(document.createElement('div')), x = await ui.openDocBar(host, band)
    t.after(() => host.remove())
    await rest()
    const names = tabs().map(x => x.textContent!), now = tabs().find(x => x.getAttribute('aria-selected') === 'true')?.textContent, at: Record<string, HTMLButtonElement[]> = {}
    for (const n of ['Ansicht', 'Tabelle']) { assert.ok(names.includes(n), names.join()); await press(tabs().find(x => x.textContent === n)!); at[n] = $$('button', bar()) as HTMLButtonElement[] }
    const out = { names, now, paged: at.Ansicht.find(b => b.textContent === 'Seitenansicht')!.disabled, toCalc: at.Tabelle.some(b => b.textContent === 'Umwandeln'), rows: at.Tabelle.some(b => b.getAttribute('aria-label') === 'Zeile darunter einfügen') }
    await x.end(); host.remove()
    return out
  }
  assert.deepEqual(await show(false), { names: ['Start', 'Ansicht', 'Tabelle'], now: 'Start', paged: false, toCalc: true, rows: true })
  assert.deepEqual(await show(true), { names: ['Start', 'Ansicht', 'Kopf- und Fußzeile', 'Tabelle'], now: 'Kopf- und Fußzeile', paged: true, toCalc: false, rows: true })
  // Der Editor gibt dem Menüband den Stand und den Fokus der offenen Kopf- oder Fußzeile, nicht die des Textes dahinter
  assert.match(readFileSync(join(import.meta.dirname, '../src/office/doc/DmDocEditor.tsx'), 'utf8'), /docRibbon\(\{ groups: shownIn\(order, groups\), p, tone, state: here \?\? state, [^\n]*focus: \(\) => target\(\)\?\.focus\(\),/)
})
it('auf dem Handy kommen die Gruppen in jedem Modul in derselben Folge', async t => {
  const order: string[][] = []
  for (const m of HERE) {
    const end = await open(t, m, true), row = $$('[role=toolbar] [role=group][aria-label]').filter(x => x.style.display === 'contents')
    order.push(row.map(x => x.getAttribute('aria-label')!).map(x => ['Schrift', 'Ausrichtung', 'Absatz', 'Suchen', 'Zwischenablage'].includes(x) ? x : 'eigene'))
    assert.deepEqual(read(row[0]).map(x => x.name).slice(0, 4), ['Fett', 'Kursiv', 'Unterstrichen', 'Durchgestrichen'], m)
    await end()
  }
  assert.deepEqual(order, [['Schrift', 'Ausrichtung', 'Absatz', 'eigene', 'Suchen', 'Zwischenablage'], ['Schrift', 'Ausrichtung', 'eigene', 'eigene', 'Suchen', 'Zwischenablage'], ['Schrift', 'Ausrichtung', 'Absatz', 'eigene', 'eigene', 'Suchen', 'Zwischenablage']].slice(0, HERE.length))
})
it('angepasste Menübänder gelten je Bereich: Die Editoren haben keinen, also blendet keine gespeicherte Anpassung dort einen Befehl aus', () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8')
  assert.match(src('shell/Ribbon.tsx'), /area && featureOn\('ribboncustom'\) \? <CustomizableRibbon area=\{area\}/) // [feature:ribboncustom]
  const files = ['ribbon/OfficeRibbon.tsx', 'doc/DmDocEditor.tsx', 'TableEditor.tsx']
  for (const f of files) assert.doesNotMatch(src('office/' + f), /RibbonArea|RibbonFrame|RibbonHeader|<Ribbon [^>]*area=/, f)
})
// [/feature:officeribbon]
