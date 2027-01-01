// [feature:officeribbon]
// Reiter der Tabelle: Jeder Befehl aus TableRibbon.tsx hat seinen Platz im gemeinsamen Menüband
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { createElement as h, Fragment } from 'react'
import ts from 'typescript'
import { commandLook } from '../src/office/ribbon/commands.ts'
import { sections } from '../src/office/ribbon/commandsIn.ts'
import { cmdsOf, CONTEXT, LAYOUT } from '../src/office/ribbon/layout.ts'
import { COMPONENTS, KEYS, PLACES, TABLE_PARTS, TOGGLES, TWICE } from '../src/office/sheetPlaces.ts'

const office = join(import.meta.dirname, '../src/office'), read = (f: string) => readFileSync(join(office, f), 'utf8')
const places = new Set(Object.values(LAYOUT.sheet).flatMap(x => x.flatMap(cmdsOf)))
const parse = (text: string, name = 'x.tsx') => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const each = (n: ts.Node, f: (n: ts.Node) => boolean | void) => { if (f(n) !== false) ts.forEachChild(n, c => each(c, f)) }

/** Kurzformen aus TableRibbon.tsx, die einen Befehl zeichnen; das erste Wort ist seine Beschriftung */
const MAKERS = ['btn', 'plainBtn', 'big', 'pick', 'color', 'menuBig']
/** Elemente, die selbst kein Befehl sind */
const FRAMES = ['Fragment', 'RibbonDivider', 'Menu', 'MenuTrigger', 'FunctionPicker']
/** Befehle der bisherigen Reiter: Beschriftungen, eigene Bausteine und was sich nicht zuordnen lässt */
function commandsOfSource(text: string) {
  const file = parse(text), vars = new Map<string, ts.Expression>(), labels: string[] = [], own: string[] = [], unclear: string[] = []
  each(file, n => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) vars.set(n.name.text, n.initializer) })
  const said = (n?: ts.Node): string[] => !n ? [] : ts.isConditionalExpression(n) ? [...said(n.whenTrue), ...said(n.whenFalse)] : ts.isCallExpression(n) && n.expression.getText() === 't' && ts.isStringLiteralLike(n.arguments[0]) ? [n.arguments[0].text] : []
  const add = (from: ts.Node, label?: ts.Node) => { const got = said(label); if (got.length) labels.push(...got); else unclear.push(from.getText().slice(0, 60)) }
  const walk = (from: ts.Node) => each(from, n => {
    if (ts.isCallExpression(n)) {
      const name = n.expression.getText()
      if (MAKERS.includes(name)) { add(n, name === 'color' ? n.arguments[1] : n.arguments[0]); return false }
      if (vars.has(name) && !n.arguments.length) { walk(vars.get(name)!); return false }
    }
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'MenuPopover') return false
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const name = n.tagName.getText(), label = n.attributes.properties.find(a => ts.isJsxAttribute(a) && a.name.getText() === 'label') as ts.JsxAttribute | undefined
      if (name === 'RibbonButton') add(n, label?.initializer && ts.isJsxExpression(label.initializer) ? label.initializer.expression : undefined)
      else if (!FRAMES.includes(name)) own.push(name)
      return false
    }
  })
  for (const x of ['start', 'insert', 'data', 'view']) if (vars.has(x)) walk(vars.get(x)!)
  return { labels, own, unclear }
}

describe('Befehle der Tabelle', () => {
  const src = read('TableRibbon.tsx'), got = commandsOfSource(src)
  it('jeder hat einen Platz: neue in PLACES (sheetPlaces.ts) eintragen, wenn nötig mit einem Eintrag in LAYOUT.sheet', () => {
    assert.deepEqual(got.unclear, [])
    assert.deepEqual(got.labels.filter(x => !PLACES[x]), []); assert.deepEqual(got.own.filter(x => !COMPONENTS[x]), [])
    assert.ok(got.labels.length > 55, String(got.labels.length))
  })
  it('nur was in TWICE steht, gibt es in zwei Reitern: Ein zweiter Befehl am selben Platz ginge verloren', () => {
    const ids = got.labels.map(x => PLACES[x]); assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), TWICE)
  })
  it('jeder Platz steht in einem Reiter der Tabelle', () => assert.deepEqual([...Object.values(PLACES), ...Object.values(COMPONENTS), ...TABLE_PARTS, ...TOGGLES, ...Object.keys(KEYS), 'link', 'zoomOut', 'zoomIn', 'rest'].filter(x => !places.has(x)), []))
  it('jeder Platz der Tabelle bekommt einen Befehl', () => {
    const set = new Set([...got.labels.map(x => PLACES[x]), ...got.own.map(x => COMPONENTS[x]), ...TABLE_PARTS, ...[...read('sheetRibbon.tsx').matchAll(/cmds\.(\w+) = /g)].map(x => x[1]), 'chartEdit', 'chartOff', 'smartEdit', 'smartOff'])
    // Hoch- und tiefgestellt kennt eine Zelle erst mit „Zellen formatieren“
    let free = ['sup', 'sub']
    free = [] // [feature:cellformat]
    assert.deepEqual([...places].filter(x => !set.has(x)), free)
  })
  it('ein neuer Befehl ohne Platz fällt auf, auch in einer Bedingung, einer Reihe oder als eigenes Element', () => {
    const x = (body: string) => commandsOfSource(`const start = () => <>${body}</>`)
    assert.deepEqual(x(`{stack(<>{btn(t('A'), I, () => go(t('B')))}</>, <>{on && big(ok ? t('C') : t('D'), I)}</>)}`).labels, ['A', 'C', 'D'])
    assert.deepEqual(x(`<Menu><MenuTrigger>{plainBtn(t('E'), I)}</MenuTrigger><MenuPopover><MenuItem>{t('F')}</MenuItem></MenuPopover></Menu>`), { labels: ['E'], own: [], unclear: [] })
    assert.deepEqual(x('<Neues g={g} />').own, ['Neues']); assert.deepEqual(x('{big(name, I)}').unclear, ['big(name, I)'])
  })
  it('alle vier bisherigen Reiter gehen in das gemeinsame Menüband', () => assert.match(src, /if \(bar\) return <SheetRibbon g=\{g\} groups=\{\[start\(\), insert\(\), data\(\), view\(\)\]\}/))
})

it('Tabellenentwurf: so viele Abschnitte wie Plätze', () => {
  const Rule = () => null, parts = sections(h(Fragment, null, 'a', h(Rule), 'b', 'c', h(Rule), 'd'), x => x.type === Rule)
  assert.deepEqual(parts, [['a'], ['b', 'c'], ['d']])
  const src = read('TableTools.tsx'), at = src.indexOf('export function TableTab('), end = src.indexOf('\n}\n', at)
  assert.equal(src.slice(at, end).split('<RibbonDivider />').length, TABLE_PARTS.length)
})
it('Reiter zur Auswahl: Tabelle, Bild, Diagramm und SmartArt', () => assert.deepEqual([...CONTEXT.sheet], ['table', 'picture', 'chart', 'smartart']))
it('auch auf Englisch gehört jede Beschriftung zu genau einem Platz', () => {
  const dir = join(import.meta.dirname, '../src/i18n/en'), en = new Map<string, string>()
  // Reihenfolge wie in index.ts: der spätere Eintrag gilt
  const order = [...readFileSync(join(dir, 'index.ts'), 'utf8').matchAll(/from '\.\/(\w+)'/g)].map(x => x[1] + '.ts')
  for (const f of order.filter(x => readdirSync(dir).includes(x))) each(parse(readFileSync(join(dir, f), 'utf8'), f), n => { if (ts.isPropertyAssignment(n) && ts.isStringLiteralLike(n.initializer) && (ts.isStringLiteralLike(n.name) || ts.isIdentifier(n.name))) en.set(n.name.text, n.initializer.text) })
  const by = new Map<string, string[]>()
  for (const [k, id] of Object.entries(PLACES)) { const label = en.get(k) ?? en.get(k.replace(/^\w+\|/, '')) ?? k; by.set(label, [...by.get(label) ?? [], id]) }
  assert.deepEqual([...by].filter(x => x[1].length > 1), [])
})
it('gemeinsame Befehle heißen in der Tabelle wie in commands.ts', () => {
  const bare = (x: string) => x.replace(/^\w+\|/, '')
  // Im Reiter „Überprüfen“ heißt die Liste kurz „Kommentare“
  assert.deepEqual(Object.entries(PLACES).filter(([k, id]) => commandLook(id) && bare(commandLook(id)!.label) !== bare(k)), [['Alle Kommentare', 'comments']])
})
it('mit Schreibrecht stehen „Drucken“ und alle Formate unter „Speichern als“', () => {
  const src = read('TableEditor.tsx')
  assert.match(src, /onPrint=\{bar && featureOn\('officeprint'\) \? startPrint : undefined\}/) // [feature:officeprint]
  assert.match(src, /\['xlsx', 'ods', 'csv'\]/)
})
it('wenig Platz: Wird eine Leiste mit Vorlagen zum Knopf, bricht ihr Name nicht im Wort um', () => {
  const dir = join(import.meta.dirname, '../src/office'), files = (readdirSync(dir, { recursive: true }) as string[]).filter(x => x.endsWith('.tsx'))
  // Der Knopf ist 84 Pixel breit: Ein Wort mit mehr als zwölf Buchstaben braucht einen kurzen Namen; eine Leiste, die immer Kacheln zeigt (least), wird nie zum Knopf
  const long = files.flatMap(f => readFileSync(join(dir, f), 'utf8').split('\n').filter(x => !/^\s*(\/\/|\{\/\*)/.test(x)).flatMap(x => [...x.matchAll(/<Strip title=\{t\('(?:\w+\|)?([^']+)'\)\}([^\n]*)/g)])
    .filter(m => m[1].split(/[\s-]/).some(w => w.length > 12) && !/ short=\{/.test(m[2]) && !/ least=\{[1-9]/.test(m[2])).map(m => `${f}: ${m[1]}`))
  assert.deepEqual(long, [])
  assert.match(readFileSync(join(dir, 'TableTools.tsx'), 'utf8'), /<Strip title=\{t\('Tabellenvorlagen'\)\} short=\{part === undefined \? undefined : t\('office\|Vorlagen'\)\}/)
})
// [/feature:officeribbon]
