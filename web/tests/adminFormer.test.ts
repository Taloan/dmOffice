// Frühere Seiten der Verwaltung (gemerkt im Browser oder als Verweis) führen auch ohne die Verwaltung der Plugins auf eine vorhandene Seite
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const lines = readFileSync(new URL('../src/admin/AdminView.tsx', import.meta.url), 'utf8').split('\n')
/** Kennungen der Blöcke, in denen die Zeile steht */
const within = (at: number) => {
  const open: string[] = []
  for (const l of lines.slice(0, at)) {
    const m = l.match(/^\s*(?:\/\/|\{\/\*) \[(\/?)feature:([a-z0-9]+)\](?: \*\/\})?\s*$/)
    if (m?.[1]) open.splice(open.lastIndexOf(m[2]), 1)
    else if (m) open.push(m[2])
  }
  return open
}

test('Die Zuordnung früherer Seiten gehört zur Verwaltung der Apps und Module, nicht zu der der Plugins', () => {
  for (const code of ['const toApp = ', 'const former = toApp(', "return [(f?.[1] ?? subs.ext) === 'plugins'"]) {
    const at = lines.findIndex(l => l.includes(code) && !/^\s*\/\//.test(l))
    assert.ok(at > 0, code)
    assert.deepEqual(within(at).filter(x => !['adminclean', 'adminapps', 'modgroups'].includes(x)), [], code)
  }
})

test('Gibt es das Ziel nicht, öffnet sich eine vorhandene Seite', () => {
  assert.ok(lines.some(l => l.includes('former && known(former[0]) ? former :')))
})
