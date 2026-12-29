// Einstellungen Dateien: Rückfrage, bevor frühere Versionen wegfallen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const src = readFileSync(new URL('../src/settings/FilesSettings.tsx', import.meta.url), 'utf8')
type S = Record<string, unknown>
const body = ts.transpile(src.match(/const next = [^\n]*\n([\s\S]*?)    const trashCut/)![1], { target: ts.ScriptTarget.ES2022 })
const cuts = (settings: S, p: S, versions = 100) =>
  new Function('data', 'next', body + '; return versionsCut')({ settings, versions }, { ...settings, ...p }) as boolean
const now = { versionsMode: 'smart', versionsDays: 0, versionsMb: 0, versionsMax: 10 }

test('Eine andere Art der Aufbewahrung fragt nach, solange es frühere Versionen gibt', () => {
  assert.equal(cuts(now, { versionsMode: 'fixed' }), true)
  assert.equal(cuts({ ...now, versionsMode: 'fixed' }, { versionsMode: 'smart' }), true)
  assert.equal(cuts(now, { versionsMode: 'fixed' }, 0), false)
})

test('Kleinere Grenzen fragen nach, größere und Unverändertes nicht', () => {
  assert.equal(cuts({ ...now, versionsDays: 30 }, { versionsDays: 7 }), true)
  assert.equal(cuts({ ...now, versionsDays: 7 }, { versionsDays: 30 }), false)
  assert.equal(cuts(now, {}), false)
})
