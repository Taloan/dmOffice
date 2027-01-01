// „Inhalte einfügen“ im Dokument: Der Inhalt der Zwischenablage wird vorbereitet und geht dann den gewöhnlichen Weg des Einfügens, samt aller Prüfungen dort.
import { calcId, boxHtml, readBox } from './calc.ts'
import { keyOf } from '../formula.ts'
import { apply, type Op, type Sheet, type Table } from '../table.ts'
import { pasteOps } from '../grid.ts'
import { turnClip } from '../pasteSpecial.ts'

/** So viele Spalten kann eine Tabelle in Word haben */
export const MAX_TURNED = 63
const SIDE: Record<string, string> = { top: 'left', left: 'top', bottom: 'right', right: 'bottom' }, EDGE: Record<string, string> = { bt: 'bl', bl: 'bt', bb: 'br', br: 'bb', bh: 'bv', bv: 'bh' }
const turnCss = (v: string) => v.replace(/border-(top|left|bottom|right)/gi, (_, s: string) => 'border-' + SIDE[s.toLowerCase()]).replace(/(^|;)\s*(?:min-|max-)?(?:width|height)\s*:[^;]*/gi, '$1')
/** Eigene Angaben eines Dokuments: Linien wechseln die Seite, Breiten gelten nicht mehr, Kopfzeile und erste Spalte der Vorlage tauschen */
function turnData(el: HTMLElement) {
  if (!el.dataset.tf) return
  try {
    const x = Object.entries(JSON.parse(el.dataset.tf) as Record<string, unknown>).filter(([k]) => k !== 'w' && k !== 'g').map(([k, v]) => [EDGE[k] ?? k, k === 'k' ? (Number(v) & 0x60) << 2 | (Number(v) & 0x180) >> 2 | (Number(v) & 0x200) << 1 | (Number(v) & 0x400) >> 1 : v])
    el.dataset.tf = JSON.stringify(Object.fromEntries(x))
  } catch { delete el.dataset.tf }
}

/** Gewöhnliche Tabelle; false: Sie hätte danach zu viele Spalten */
function turnPlain(table: HTMLTableElement): boolean {
  const rows = [...table.rows], doc = table.ownerDocument, all = rows.flatMap(r => [...r.cells])
  if (rows.length > MAX_TURNED) return false
  const taken = rows.map(() => new Set<number>()), spots: { row: number; col: number; el: HTMLTableCellElement }[] = []
  rows.forEach((r, i) => {
    let c = 0
    for (const el of [...r.cells]) {
      while (taken[i].has(c)) c++
      const w = Math.max(1, el.colSpan), h = Math.max(1, Math.min(rows.length - i, el.rowSpan || rows.length - i))
      for (let y = i; y < i + h; y++) for (let x = c; x < c + w; x++) taken[y].add(x)
      spots.push({ row: i, col: c, el })
      el.colSpan = h; el.rowSpan = w
      if (h === 1) el.removeAttribute('colspan')
      if (w === 1) el.removeAttribute('rowspan')
      c += w
    }
  })
  const body = doc.createElement('tbody'), lines = new Map<number, HTMLTableRowElement>(), last = Math.max(0, ...spots.map(s => s.col))
  for (let i = 0; i <= last; i++) { const tr = doc.createElement('tr'); lines.set(i, tr); body.append(tr) }
  spots.sort((a, b) => a.col - b.col || a.row - b.row)
  // Je Zelle eine Angabe, der Reihe nach
  try { const x = JSON.parse(table.dataset.dmtable ?? 'null'); if (Array.isArray(x?.cells)) table.dataset.dmtable = JSON.stringify({ ...x, cells: spots.map(s => x.cells[all.indexOf(s.el)]) }) } catch { delete table.dataset.dmtable }
  for (const { col, el } of spots) {
    for (const a of ['width', 'height', 'data-colwidth']) el.removeAttribute(a)
    if (el.getAttribute('style')) el.setAttribute('style', turnCss(el.getAttribute('style')!))
    turnData(el); lines.get(col)!.append(el)
  }
  for (const x of [...table.children]) if (x.tagName !== 'CAPTION') x.remove()
  table.append(body); table.removeAttribute('width')
  if (table.getAttribute('style')) table.setAttribute('style', turnCss(table.getAttribute('style')!))
  turnData(table)
  return true
}
/** Rechnende Tabelle: Formeln folgen ihren Zellen; false: getauscht zu groß */
function turnCalc(el: HTMLElement): boolean {
  const clip = readBox(el.outerHTML, false)
  if (!clip) return false
  const x = turnClip(clip), h = x.cells.length, w = x.cells[0].length, empty: Sheet = { id: 'kopie', name: 'Kopie', cells: {} } as Sheet, t: Table = { format: 'dmtable', version: 1, sheets: [empty] } as Table
  const merge: Op[] = x.merges?.length ? [{ t: 'merge', s: empty.id, c: Object.fromEntries(x.merges.map(m => [keyOf(m.r1, m.c1), [m.r2 - m.r1 + 1, m.c2 - m.c1 + 1] as [number, number]])) }] : []
  const done = [...pasteOps(t, empty, { r1: 0, c1: 0, r2: 0, c2: 0 }, x).ops, ...merge].reduce(apply, t), html = boxHtml(done, empty.id, [], { r1: 0, c1: 0, r2: h - 1, c2: w - 1 })
  if (!html) return false
  const box = el.ownerDocument.createElement('div'); box.innerHTML = html
  const now = box.querySelector('table')
  if (!now?.dataset.calc) return false
  // Rahmen wie vorher: boxHtml lässt die Linien der ganzen Tabelle weg
  try { now.dataset.calc = JSON.stringify({ ...JSON.parse(now.dataset.calc), id: calcId(), lines: JSON.parse(el.dataset.calc!).lines }) } catch { return false }
  el.replaceWith(now)
  return true
}

export type Prepared = { html: string } | { no: 'none' | 'big' }
/** values: rechnende Tabellen und eingesetzte Werte kommen ohne Formeln. swap: jede Tabelle getauscht. none: keine Tabelle dabei, big: getauscht zu breit */
export function prepareHtml(html: string, values: boolean, swap: boolean): Prepared {
  const doc = new DOMParser().parseFromString(html, 'text/html'), calcs = () => [...doc.querySelectorAll<HTMLElement>('table[data-calc]')]
  if (values) {
    for (const x of calcs()) for (const a of ['data-calc', 'data-keep', 'data-extra']) x.removeAttribute(a)
    doc.querySelectorAll('span[data-value]').forEach(x => x.replaceWith(...x.childNodes))
  }
  if (swap) {
    const outer = [...doc.querySelectorAll('table')].filter(x => !x.parentElement?.closest('table'))
    if (!outer.length) return { no: 'none' }
    for (const x of outer) if (!(x.dataset.calc ? turnCalc(x) : turnPlain(x))) return { no: 'big' }
  }
  return { html: doc.documentElement.outerHTML }
}
