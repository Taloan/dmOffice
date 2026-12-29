// [feature:navaccordion]
// Seitenleiste der Dateien: „Nur einen Bereich gleichzeitig aufklappen“ (src/files/navFold.ts)
import test from 'node:test'
import assert from 'node:assert/strict'
import { onlyArea } from '../src/files/navFold.ts'

const keys = ['files', 'tresor', 'ext:1']
const open = (v: Record<string, boolean>, k: string, keep: string | null) => onlyArea(v, keys, k, keep, x => v[x] ?? x !== keep)

test('Zugeklappte Ablage bleibt zu, wenn der Tresor aufgeklappt wird', () => {
  assert.deepEqual(open({ files: true, tresor: true, 'ext:1': true }, 'tresor', 'files'), { files: true, tresor: false, 'ext:1': true })
})
test('Offene Ablage mit dem aktuellen Ordner bleibt offen, andere Bereiche klappen zu', () => {
  assert.deepEqual(open({ files: false, tresor: true, 'ext:1': false }, 'tresor', 'files'), { files: false, tresor: false, 'ext:1': true })
  assert.deepEqual(open({}, 'tresor', 'files'), { files: false, tresor: false, 'ext:1': true })
})
test('Beim Wechsel in einen anderen Bereich bleibt nur dieser offen', () => {
  assert.deepEqual(open({ files: false, tresor: true }, 'tresor', null), { files: true, tresor: false, 'ext:1': true })
})
// [/feature:navaccordion]
