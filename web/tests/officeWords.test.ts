// Gemeinsame Wörter, Tasten und Texte des Speicherstands in den Office-Editoren
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gridText, KEYS, lineText, PASTE_BLOCKED, RIBBON_KEYS, SAVE_NOW, SAVE_SOON, SAVED, SAVING, UNSAVED } from '../src/office/words.ts'

const read = (f: string) => readFileSync(new URL('../src/office/' + f, import.meta.url), 'utf8')
const english = readdirSync(new URL('../src/i18n/en', import.meta.url)).map(f => readFileSync(new URL('../src/i18n/en/' + f, import.meta.url), 'utf8')).join('\n')

test('Größe der neuen Tabelle: Einzahl und Mehrzahl, auch auf Englisch', () => {
  assert.deepEqual([gridText(1, 1), gridText(1, 3), gridText(4, 1), gridText(4, 3)], ['1 Zeile, 1 Spalte', '1 Zeile, {c} Spalten', '{r} Zeilen, 1 Spalte', '{r} Zeilen, {c} Spalten'])
  for (const x of [gridText(1, 1), gridText(1, 3), gridText(4, 1), gridText(4, 3), SAVED, SAVING, SAVE_SOON, UNSAVED, SAVE_NOW, PASTE_BLOCKED]) assert.ok(english.includes(`'${x}': '`), x)
})
test('Zeilenabstand immer mit Nachkommastelle', () => {
  assert.deepEqual([1, 1.15, 1.5, 2].map(x => lineText(x, 'de-DE')), ['1,0', '1,15', '1,5', '2,0']); assert.equal(lineText(1.5, 'en-GB'), '1.5')
})
test('Tasten und Speicherstand stehen in keinem Editor noch einmal anders', () => {
  assert.equal(RIBBON_KEYS.strike, KEYS.strike)
  const files = ['TableEditor.tsx']
  for (const f of files) {
    const src = read(f)
    assert.ok(!/t\('(Speichert|Wird gespeichert|Wird gleich gespeichert|Jetzt speichern)/.test(src), f)
    for (const k of Object.values(KEYS)) assert.ok(!src.includes(`keyTip('${k}')`), `${k} in ${f}`)
  }
  // [feature:officeribbon]
  for (const f of ['doc/docPlaces.ts', 'sheetPlaces.ts']) assert.match(read(f), /\.\.\.RIBBON_KEYS/, f)
  // [/feature:officeribbon]
  // Das Dokument schreibt dieselben Texte
  ;for (const x of [SAVING, SAVED, UNSAVED, PASTE_BLOCKED]) assert.ok(read('doc/DmDocEditor.tsx').includes(`t('${x}')`), x)
})
