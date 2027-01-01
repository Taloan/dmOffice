// Nach einem Klick auf eine freie Fläche der Tabelle gelten ihre Tastenkürzel weiter
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it } from 'node:test'
import { JSDOM } from 'jsdom'
import { focusBack } from '../src/office/focusBack.ts'

const { window: win } = new JSDOM('<div data-table-editor tabindex="-1"><div id="foot"><button>Blatt</button><span>Meldung</span></div></div>')
Object.assign(globalThis, { document: win.document })
const root = win.document.querySelector<HTMLElement>('[data-table-editor]')!, foot = win.document.getElementById('foot')!
const back = () => { let n = 0; focusBack(foot, () => { n++ }); return n }

it('liegt der Fokus auf dem Editor selbst, geht er ins Raster', () => {
  root.focus(); assert.equal(back(), 1)
})
it('ein Knopf oder Feld behält ihn', () => {
  foot.querySelector('button')!.focus(); assert.equal(back(), 0)
})
it('markierter Text der Meldung bleibt markiert', () => {
  root.focus(); const r = win.document.createRange(); r.selectNodeContents(foot.querySelector('span')!); win.getSelection()!.removeAllRanges(); win.getSelection()!.addRange(r)
  assert.equal(back(), 0)
  win.getSelection()!.removeAllRanges(); assert.equal(back(), 1)
})
it('der Rahmen des Editors nimmt den Fokus an und fängt die Tasten ab; Kopf- und Statuszeile geben ihn zurück', () => {
  const src = readFileSync(new URL('../src/office/TableEditor.tsx', import.meta.url), 'utf8')
  assert.match(src, /<div className=\{s\.root\} data-table-editor="" tabIndex=\{-1\}[^\n]* onKeyDown=\{onKey\}/)
  for (const x of ['top', 'foot']) assert.match(src, new RegExp(`<div className=\\{s\\.${x}\\} onClick=\\{e => focusBack\\(e\\.currentTarget, focusGrid\\)\\}>`))
})
