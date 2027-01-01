// [feature:officeribbon]
// Reiter des Dokuments: Jeder Befehl aus DmDocEditor.tsx hat seinen Platz im gemeinsamen Menüband
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { createElement as h, Fragment, type ReactElement } from 'react'
import ts from 'typescript'
import { APART, commandsIn, ELEMENTS, ELSEWHERE, intoComment, KEYS, type Note, PLACES, shownIn, WHOLE, zoomSteps } from '../src/office/doc/docPlaces.ts'
import { commandLook } from '../src/office/ribbon/commands.ts'
import { cmdsOf, LAYOUT } from '../src/office/ribbon/layout.ts'

const EDITOR = join(import.meta.dirname, '../src/office/doc/DmDocEditor.tsx')
const places = new Set(Object.values(LAYOUT.doc).flatMap(x => x.flatMap(cmdsOf)))
const parse = (text: string, name = 'x.tsx') => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

/** Bausteine aus parts.tsx und die Kurzformen des Editors, die einen Befehl zeichnen */
const MAKERS = ['btn', 'plainBtn', 'button', 'big', 'pick', 'color', 'bigMenu']
/** Elemente, die selbst kein Befehl sind: Inhalt von Menüs und Klammern */
const FRAMES = ['Fragment', 'MenuItem', 'MenuDivider', 'OnlyDm', 'span']
/** Die Beschriftungen aller Befehle in `groups` und was sich nicht zuordnen lässt */
function commandsOfSource(text: string): { labels: string[]; whole: string[]; own: string[]; unclear: string[] } {
  const file = parse(text), vars = new Map<string, ts.Expression[]>(), labels: string[] = [], whole: string[] = [], own: string[] = [], unclear: string[] = []
  const each = (n: ts.Node, f: (n: ts.Node) => boolean | void) => { if (f(n) !== false) ts.forEachChild(n, c => each(c, f)) }
  const keep = (name: string, x: ts.Expression) => { vars.set(name, [...vars.get(name) ?? [], x]) }
  // Auch was einer Variablen später zugewiesen wird, etwa listButtons
  each(file, n => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) keep(n.name.text, n.initializer)
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) keep(n.left.text, n.right)
  })
  /** Texte aus t('…'), auch in a ? t('…') : t('…') */
  const said = (n: ts.Node): string[] => ts.isParenthesizedExpression(n) ? said(n.expression) : ts.isConditionalExpression(n) ? [...said(n.whenTrue), ...said(n.whenFalse)]
    : ts.isCallExpression(n) && n.expression.getText() === 't' && ts.isStringLiteralLike(n.arguments[0]) ? [n.arguments[0].text] : []
  const seen = new Set<string>()
  const read = (from: ts.Node) => each(from, n => {
    if (ts.isJsxAttributes(n) && ['MenuItem', 'span'].includes((n.parent as ts.JsxOpeningElement).tagName.getText())) return false
    if (ts.isCallExpression(n)) {
      const name = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : n.expression.getText()
      if (MAKERS.includes(name)) {
        const got = n.arguments.slice(0, 2).map(said).find(x => x.length)
        if (got) labels.push(...got); else unclear.push(n.getText().slice(0, 60))
        return false
      }
    }
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const name = n.tagName.getText(), label = n.attributes.properties.find(a => ts.isJsxAttribute(a) && a.name.getText() === 'label') as ts.JsxAttribute | undefined
      if (label?.initializer && ts.isJsxExpression(label.initializer)) { const got = said(label.initializer.expression!); if (got.length) labels.push(...got); else unclear.push(name); return false }
      if (ELEMENTS[name]) { own.push(name); return false }
      if (!FRAMES.includes(name)) unclear.push(name)
    }
    // Eine Variable des Editors, etwa listButtons
    if (ts.isIdentifier(n) && vars.has(n.text) && !seen.has(n.text) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
      seen.add(n.text)
      for (const x of vars.get(n.text)!) if (ts.isBinaryExpression(x) && /^\s*(<|btn|big|plainBtn)/.test(x.right.getText()) || ts.isJsxFragment(x) || ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x)) read(x)
    }
  })
  let list: ts.Expression = vars.get('groups')![0]
  while (!ts.isObjectLiteralExpression(list)) list = ts.isBinaryExpression(list) ? list.right : (list as ts.ParenthesizedExpression).expression
  for (const g of list.properties) { const key = g.name!.getText(); if (WHOLE[key]) whole.push(key); else if (!APART.includes(key)) read((g as ts.PropertyAssignment).initializer) }
  return { labels: [...new Set(labels)], whole, own: [...new Set(own)], unclear }
}

describe('Befehle aus dem Editor', () => {
  const got = commandsOfSource(readFileSync(EDITOR, 'utf8'))
  it('jeder hat einen Platz: neue in PLACES (docPlaces.ts) eintragen, wenn nötig mit einem Eintrag in LAYOUT.doc', () => {
    assert.deepEqual(got.unclear, [])
    assert.deepEqual(got.labels.filter(x => !PLACES[x] && !ELSEWHERE.includes(x)), [])
    assert.ok(got.labels.length > 40, String(got.labels.length))
  })
  it('jeder Platz steht in einem Reiter des Dokuments', () => assert.deepEqual([...Object.values(PLACES), ...Object.values(WHOLE), ...Object.values(ELEMENTS), ...Object.keys(KEYS)].filter(x => !places.has(x)), []))
  it('Kopf- und Fußzeile, Aufzählung und Nummerierung: Was der Editor als ganzen Baustein zeichnet, hat seinen Platz', () => {
    assert.deepEqual(got.own.filter(x => !ELEMENTS[x]), [])
    const src = readFileSync(join(EDITOR, '../docRibbon.tsx'), 'utf8')
    assert.match(src, /if \(cmds\.bandTools\) context\.push\('band'\)/)
  })
  it('ein neuer Befehl ohne Platz fällt auf, auch in einer Variablen, einem eigenen Element oder einer Bedingung', () => {
    const src = (x: string, more = '') => `${more}\nconst groups = now && { insert: <>${x}</> }`
    assert.deepEqual(commandsOfSource(src(`{on && big(t('Neues'), I, 'insert', () => go(t('Anderes')))}`)).labels, ['Neues'])
    assert.deepEqual(commandsOfSource(src('{extra}', `const extra = now && <>{btn(on ? t('A') : t('B'), I, c)}</>`)).labels, ['A', 'B'])
    assert.deepEqual(commandsOfSource(src('<ShapePicker onPick={go} />')).unclear, ['ShapePicker'])
    assert.deepEqual(commandsOfSource(src(`<ShapePicker label={t('Formen')} />{big(name, I)}`)), { labels: ['Formen'], whole: [], own: [], unclear: ['big(name, I)'] })
    // Eine Variable, die später einen anderen Inhalt bekommt
    assert.deepEqual(commandsOfSource(src('{extra}', `let extra = now && <>{btn(t('A'), I, c)}</>\nif (on) extra = <><Neu x={1} />{btn(t('B'), I, c)}</>`)), { labels: ['A', 'B'], whole: [], own: [], unclear: ['Neu'] })
  })
  it('„Drucken“ steht unter „Speichern als“', () => assert.match(readFileSync(EDITOR, 'utf8'), /<PrintItem onClick=\{print\}/))
})

describe('Befehle heraussuchen', () => {
  const notes = new Map<unknown, Note>(), button = (label: string) => { const el = h('button', { title: label }); notes.set(el, { label }); return el }, Box = ({ children }: { children?: ReactElement }) => children ?? null, Own = (_: { label: string }) => null
  const find = (x: Parameters<typeof commandsIn>[0]) => commandsIn(x, el => notes.get(el))
  it('durch Reihen, Klammern und Bedingungen, in ihrer Folge', () => {
    assert.deepEqual(find(h(Fragment, null, h('div', null, button('a'), false, null, h('div', null, button('b'))), h(Own, { label: 'c' }))).map(x => x.label), ['a', 'b', 'c'])
  })
  it('in einem Hinweis: Der Knopf lässt sich darin ersetzen', () => {
    const inner = button('a'), outer = h(Box, null, inner), [x] = find(outer)
    assert.equal(x.el, outer); assert.equal(x.into, outer); assert.equal(x.note, notes.get(inner))
    const [y] = find(h(Box, null, h(Own, { label: 'c' })))
    assert.equal(y.label, 'c'); assert.equal(y.into, undefined)
  })
  it('ein Element ohne Beschriftung geht nicht verloren', () => assert.deepEqual(find(h(Box)).map(x => x.label), ['']))
})

it('auch auf Englisch gehört jede Beschriftung zu genau einem Platz', () => {
  const dir = join(import.meta.dirname, '../src/i18n/en'), en = new Map<string, string>()
  const each = (n: ts.Node) => { if (ts.isPropertyAssignment(n) && ts.isStringLiteralLike(n.initializer) && (ts.isStringLiteralLike(n.name) || ts.isIdentifier(n.name))) en.set(n.name.text, n.initializer.text); ts.forEachChild(n, each) }
  // Reihenfolge wie in index.ts: der spätere Eintrag gilt
  const order = [...readFileSync(join(dir, 'index.ts'), 'utf8').matchAll(/from '\.\/(\w+)'/g)].map(x => x[1] + '.ts')
  for (const f of order.filter(x => readdirSync(dir).includes(x))) each(parse(readFileSync(join(dir, f), 'utf8'), f))
  const by = new Map<string, Set<string>>()
  for (const [k, id] of Object.entries(PLACES)) { const label = en.get(k) ?? en.get(k.replace(/^\w+\|/, '')) ?? k; by.set(label, (by.get(label) ?? new Set()).add(id)) }
  assert.deepEqual([...by].filter(x => x[1].size > 1).map(([k, x]) => [k, ...x]), [])
})
it('gemeinsame Befehle heißen im Dokument wie in commands.ts', () => {
  const other = Object.entries(PLACES).filter(([k, id]) => commandLook(id) && commandLook(id)!.label.replace(/^\w+\|/, '') !== k.replace(/^\w+\|/, ''))
  // Dort heißen sie „Hervorheben“ und „Suchen und ersetzen“
  assert.deepEqual(other, [['Text hervorheben', 'marker'], ['Suchen', 'find']])
})

it('die Reiter bekommen nur die Gruppen, die das Dokument zeigt: ohne Nachverfolgung in einer Datei, die sie nicht aufnimmt', () => {
  assert.deepEqual(shownIn(['clip', 'tools'], { tools: 'b', track: 'c', clip: 'a' }), { clip: 'a', tools: 'b' })
  const src = readFileSync(EDITOR, 'utf8')
  assert.match(src, /docRibbon\(\{ groups: shownIn\(order, groups\),/)
  assert.match(src, /if \(featureOn\('doctrack'\) && fits\.review\) \(order as string\[\]\)\.splice\([^\n]*'track'\)/) // [feature:doctrack]
})


it('wenig Platz: Als Knopf heißen die Formatvorlagen kurz „Vorlagen“, der ganze Name steht im Hinweis und wird vorgelesen', () => {
  const src = (f: string) => readFileSync(join(EDITOR, '..', f), 'utf8')
  assert.match(src('../Gallery.tsx'), /label=\{short \?\? title\} \{\.\.\.short \? \{ title, 'aria-label': title \} : \{\}\}/)
  assert.match(src('docRibbon.tsx'), /<Strip title=\{t\('Formatvorlagen'\)\} short=\{t\('office\|Vorlagen'\)\}/)
})

describe('Zoom', () => {
  const near = (a: number | null, b: number | null) => a === null || b === null ? assert.equal(a, b) : assert.ok(Math.abs(a - b) < 1e-9, `${a} statt ${b}`)
  const same = (x: Parameters<typeof zoomSteps>[0], out: number | null, more: number | null, fit: number | null) => { const got = zoomSteps(x); near(got.out, out); near(got.in, more); near(got.fit, fit) }
  it('am Rechner in Schritten von 10 % zwischen 50 und 200 %, Einpassen nur in der Seitenansicht', () => {
    same({ zoom: 1, fit: 1.97, paged: true, phone: false }, 0.9, 1.1, 1.9)
    same({ zoom: 0.5, fit: 0.93, paged: true, phone: false }, null, 0.6, 0.9)
    same({ zoom: 2, fit: 1.97, paged: false, phone: false }, 1.9, null, null)
  })
  it('auf dem Handy gibt es nur Schritte, die zu sehen sind', () => {
    // Schmales Handy: Die Seite ist schon beim kleinsten Zoom so breit wie der Bildschirm
    for (const zoom of [0.5, 1, 2]) same({ zoom, fit: 0.47, paged: true, phone: true }, null, null, null)
    // Breiter: gerechnet wird ab der sichtbaren Größe
    same({ zoom: 1.6, fit: 0.86, paged: true, phone: true }, 0.76, null, null)
    same({ zoom: 0.7, fit: 0.86, paged: true, phone: true }, 0.6, 0.8, 0.9)
    // Ohne Seitenansicht wächst der Text wie am Rechner
    same({ zoom: 1, fit: 0.47, paged: false, phone: true }, 0.9, 1.1, null)
  })
})

it('„Kommentar“ öffnet die Liste und geht bei markiertem Text in ihr Eingabefeld, nicht in das einer Antwort', () => {
  const go = (disabled: boolean | null) => {
    const seen: string[] = [], field = { disabled, focus: () => seen.push('Feld') }
    intoComment(() => seen.push('Liste'), { querySelector: (q: string) => { seen.push(q); return disabled === null ? null : field } } as unknown as ParentNode)
    return seen.filter(x => x !== '[data-comments] textarea')
  }
  assert.deepEqual(go(false), ['Liste', 'Feld']); assert.deepEqual(go(true), ['Liste']); assert.deepEqual(go(null), ['Liste'])
  assert.match(readFileSync(join(EDITOR, '../docRibbon.tsx'), 'utf8'), /cmds\.comment = \{ run: \(\) => intoComment\(/)
})
// [/feature:officeribbon]
