import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

// Jeder feste Text in t('…') braucht eine englische Übersetzung. Gilt auch im Release-Stand: Dort entfallen die Wortlisten
// nicht enthaltener Bereiche, gemeinsam benutzte Texte gehören deshalb nach src/i18n/en/shared.ts.
const SRC = join(import.meta.dirname, '../src')
/** Auf Englisch gleich */
const SAME = new Set(['WebDAV', 'SFTP', 'IMAP-Tag', 'Cc', 'Version', 'ok'])

const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
const each = (n: ts.Node, f: (n: ts.Node) => void) => { f(n); ts.forEachChild(n, c => each(c, f)) }
const texts = (n: ts.Node): string[] =>
  ts.isStringLiteralLike(n) ? [n.text] : ts.isParenthesizedExpression(n) ? texts(n.expression)
    : ts.isConditionalExpression(n) ? [...texts(n.whenTrue), ...texts(n.whenFalse)] : []

test('Englisch: jeder Text der Oberfläche ist übersetzt', () => {
  const en = new Set<string>()
  for (const f of readdirSync(join(SRC, 'i18n/en')))
    each(parse(join(SRC, 'i18n/en', f)), n => { if (ts.isPropertyAssignment(n) && (ts.isStringLiteralLike(n.name) || ts.isIdentifier(n.name))) en.add(n.name.text) })
  const missing = new Set<string>()
  for (const f of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(f) || f.startsWith(join('i18n', 'en'))) continue
    each(parse(join(SRC, f)), n => {
      if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression) || !/^t(Error)?$/.test(n.expression.text) || !n.arguments.length) return
      for (const k of texts(n.arguments[0])) {
        const plain = k.replace(/^[a-z]+\|/, '')
        if (/\p{L}{2}/u.test(plain) && !SAME.has(plain) && !en.has(k) && !en.has(plain)) missing.add(`${k}  (${f})`)
      }
    })
  }
  assert.deepEqual([...missing], [])
})

test('Englisch: Meldungen beim Verschieben und Kopieren in den Tresoren sind übersetzt', () => {
  const en = readdirSync(join(SRC, 'i18n/en')).map(f => readFileSync(join(SRC, 'i18n/en', f), 'utf8')).join('\n')
  const missing = new Set<string>()
  for (const f of ['TresorPaths.cs', 'CryptomatorPaths.cs']) {
    const file = join(SRC, '../../DmOffice.Server', f)
    if (!existsSync(file)) continue // nicht in jedem Release-Stand
    for (const [, text] of readFileSync(file, 'utf8').matchAll(/new \{ error = "([^"]+)"/g))
      if (!en.includes(`'${text}':`) && !en.includes(`"${text}":`)) missing.add(`${text}  (${f})`)
  }
  assert.deepEqual([...missing], [])
})
