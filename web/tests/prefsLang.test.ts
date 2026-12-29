// Ohne gewählte Sprache kennt sie nur der Browser: Beim Laden der Einstellungen geht sie an den Server mit, sonst schreiben Pukki und die
// Sicherheitshinweise deutsch.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

test('Die Sprache der Oberfläche geht beim Laden der Einstellungen mit', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/prefs.ts'), 'utf8')
  const loads = [...source.matchAll(/api\.get<UiPrefs>\(([^)]*)\)/g)].map(m => m[1])
  assert.deepEqual(loads, ["'/api/settings/ui?lang=' + document.documentElement.lang"])
})
