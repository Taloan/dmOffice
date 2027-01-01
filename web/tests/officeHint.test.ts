import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { argIndex, callAt, englishName, findFunctions } from '../src/office/callHint.ts'

describe('Hinweis beim Schreiben einer Formel', () => {
  const de = (s: string) => { const at = s.indexOf('|'); return callAt(s.replace('|', ''), at, 'de') }
  it('Funktion und Argument an der Schreibmarke', () => {
    assert.deepEqual(de('=SUMME(|'), { fn: 'SUM', arg: 0 })
    assert.deepEqual(de('=WENN(A1>1;SUMME(B1;B2|);3)'), { fn: 'SUM', arg: 1 })
    assert.deepEqual(de('=WENN(A1>1;SUMME(B1;B2);|3)'), { fn: 'IF', arg: 2 })
    assert.equal(de('=SUMME(A1)|'), null)
    assert.equal(de('Text (|'), null)
  })
  it('Trennzeichen in Texten, Blattnamen und Klammern zählen nicht', () => {
    assert.deepEqual(de('=WENN("a;b(";|'), { fn: 'IF', arg: 1 })
    assert.deepEqual(de("=SUMME('Blatt;1'!A1;|"), { fn: 'SUM', arg: 1 })
    assert.deepEqual(de('=RUNDEN((1+2|);2)'), { fn: 'ROUND', arg: 0 })
    assert.deepEqual(callAt('=IF(A1,', 7, 'en'), { fn: 'IF', arg: 1 })
  })
  it('weitere Argumente gehören zu „…“', () => { assert.equal(argIndex(['a', '[b]', '…'], 7), 2); assert.equal(argIndex(['a'], 1), -1) })
  it('suchen: Name zuerst, dann englischer Name und Erklärung', () => {
    assert.equal(englishName('sverweis', 'de'), 'VLOOKUP')
    assert.equal(findFunctions('summe', 'de')[0], 'SUM')
    assert.ok(findFunctions('vlookup', 'de').includes('VLOOKUP'))
    assert.ok(findFunctions('heutige', 'de').includes('TODAY'))
    assert.deepEqual(findFunctions('xyzq', 'de'), [])
  })
})
