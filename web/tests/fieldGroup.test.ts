import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

// Ein Field gibt seine Kennung an jedes Bedienelement darin weiter. Mehrere Kästchen oder Schalter in einem Field hätten alle
// dieselbe: Ein Klick auf die Beschriftung des dritten schaltet dann das erste um. Solche Gruppen gehören in FieldGroup
// (role=group, jedes Kästchen mit eigener Kennung). Geprüft wird der ganze Quelltext, auch durch Komponenten derselben Datei hindurch.
const SRC = join(import.meta.dirname, '../src')
const TOGGLE = new Set(['Checkbox', 'Switch'])
const OTHER = new Set(['Input', 'Textarea', 'Dropdown', 'Combobox', 'Select', 'SearchBox', 'SpinButton', 'Slider', 'RadioGroup'])

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.tsx'))
  .map(f => ({ f, s: ts.createSourceFile(f, readFileSync(join(SRC, f), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) }))
const each = (n: ts.Node, g: (n: ts.Node) => void) => { g(n); ts.forEachChild(n, c => each(c, g)) }
const tag = (n: ts.Node) => ts.isJsxSelfClosingElement(n) ? n.tagName.getText() : ts.isJsxElement(n) ? n.openingElement.tagName.getText() : null

type Def = { f: string; n: ts.Node }
const defs = new Map<string, Def[]>()
const define = (name: string, d: Def) => defs.set(name, [...(defs.get(name) ?? []), d])

function shared(sources: typeof files): string[] {
  defs.clear()
  for (const { f, s } of sources) each(s, n => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) define(n.name.text, { f, n: n.body })
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isArrowFunction(n.initializer)) define(n.name.text, { f, n: n.initializer.body })
  })
  const found: string[] = []
  for (const { f, s } of sources) each(s, n => {
    if (!ts.isJsxElement(n) || tag(n) !== 'Field') return
    const out: { name: string; loop: boolean }[] = []
    const seen = new Set<ts.Node>()
    const walk = (x: ts.Node, file: string, depth: number, loop: boolean) => {
      const use = (name: string, call: boolean) => {
        const l = defs.get(name)
        const d = l?.find(y => y.f === file) ?? (!call && l?.length === 1 ? l[0] : undefined)
        if (d && !seen.has(d.n) && depth < 4) { seen.add(d.n); walk(d.n, d.f, depth + 1, loop) }
      }
      const name = tag(x)
      if (name === 'Field' || name === 'FieldGroup') return
      if (name && (TOGGLE.has(name) || OTHER.has(name))) out.push({ name, loop })
      else if (name && /^[A-Z]/.test(name)) use(name, false)
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression)) use(x.expression.text, true)
      const map = ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === 'map'
      ts.forEachChild(x, c => walk(c, file, depth, loop || map))
    }
    for (const c of n.children) walk(c, f, 0, false)
    if (out.some(x => TOGGLE.has(x.name)) && (out.length > 1 || out[0].loop))
      found.push(`${f}:${s.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${out.map(x => x.name + (x.loop ? ' (mehrfach)' : '')).join(', ')}`)
  })
  return found
}

test('Mehrere Kästchen in einem Field stehen in einer FieldGroup', () => {
  assert.ok(files.length > 100)
  assert.deepEqual(shared(files), [])
})

test('Die Prüfung erkennt das Muster, auch über eine eigene Komponente', () => {
  const src = (code: string) => [{ f: 'x.tsx', s: ts.createSourceFile('x.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) }]
  assert.equal(shared(src('const a = <Field label="A">{l.map(x => <Checkbox key={x} label={x} />)}</Field>')).length, 1)
  assert.equal(shared(src('function L() { return <div><Switch /><Input /></div> }\nconst a = <Field label="A"><L /></Field>')).length, 1)
  assert.equal(shared(src('const a = <Field label="A"><FieldGroup>{l.map(x => <Checkbox key={x} label={x} />)}</FieldGroup></Field>')).length, 0)
  assert.equal(shared(src('const a = <Field label="A"><Checkbox label="b" /></Field>')).length, 0)
})
