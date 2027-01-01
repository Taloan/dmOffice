// Texteditor in eigener Darstellung: Seine Farben für Felder und Dialoge sind dieselben wie in global.css
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { DIALOGS, FIELDS } from '../src/textedit/depth.ts'

const css = readFileSync(join(import.meta.dirname, '../src/global.css'), 'utf8')
const varsOf = (selector: string) => {
  const from = css.indexOf('\n' + selector + ' {')
  assert.ok(from >= 0, selector)
  return Object.fromEntries([...css.slice(from, css.indexOf('}', from)).matchAll(/(--dm-[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2]]))
}

test('Dialoge: alle Werte wie in global.css, hell und dunkel', { skip: !css.includes('[feature:dialogdepth]') }, () => {
  assert.deepEqual(DIALOGS.light, varsOf('html.dm-dialogdepth .fui-DialogSurface:has(.fui-DialogTitle)'))
  assert.deepEqual(DIALOGS.dark, varsOf('html.dm-dialogdepth.dm-dark .fui-DialogSurface:has(.fui-DialogTitle)'))
})
test('Felder: Werte wie in global.css, hell und dunkel', { skip: !css.includes('[feature:boxdepth]') }, () => {
  for (const [mine, selector] of [[FIELDS.light, 'html.dm-boxdepth'], [FIELDS.dark, 'html.dm-boxdepth.dm-dark']] as const) {
    const all = varsOf(selector)
    assert.deepEqual(mine, Object.fromEntries(Object.keys(mine).map(k => [k, all[k]])))
  }
})
