import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// Windows unterscheidet Groß- und Kleinschreibung in Dateinamen nicht: checks.ts neben Checks.tsx bricht dort den Bau.
test('Quelldateien eines Ordners unterscheiden sich nicht nur in Schreibweise oder Endung', () => {
  const root = join(import.meta.dirname, '../src')
  const seen = new Map<string, string>()
  const clashes: string[] = []
  for (const f of readdirSync(root, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(f)) continue
    const key = f.replace(/(\.d)?\.tsx?$/, '').toLowerCase()
    const other = seen.get(key)
    if (other) clashes.push(`${other} / ${f}`)
    seen.set(key, f)
  }
  assert.ok(seen.size > 100)
  assert.deepEqual(clashes, [])
})
