// [feature:notetables]
// Tabellen im Notizeditor der Weboberfläche: dasselbe HTML wie die Haftnotiz (windows/sanctum/Sanctum.Notes/Services/HtmlFormat.cs,
// TableTools.cs): table > colgroup > col[data-width], tbody > tr > td > p. Spaltennummer = Nummer der Zelle in ihrer Zeile.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Text, tokens } from '@fluentui/react-components'
import { useState } from 'react'
import { t } from '../i18n'

const CELL_STYLE = 'padding:4px 6px 4px 6px;border-width:0px 1px 1px 0px;border-color:#80808055'
const HEAD_STYLE = 'font-weight:700;background-color:#80808022'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Node[]) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  kids.forEach(k => e.appendChild(k))
  return e
}
/** Leerer Absatz, in dem die Schreibmarke stehen kann (beim Speichern fällt das <br> wieder weg). */
export const emptyPara = () => el('p', {}, document.createElement('br'))
const newCell = () => el('td', { style: CELL_STYLE }, emptyPara())

export function buildTable(rows: number, cols: number, header: boolean): HTMLTableElement {
  const body = el('tbody')
  for (let r = 0; r < rows; r++) {
    const tr = el('tr', header && r === 0 ? { style: HEAD_STYLE } : {})
    for (let c = 0; c < cols; c++) tr.appendChild(newCell())
    body.appendChild(tr)
  }
  const group = el('colgroup')
  // Neue Tabellen mit gleich breiten Spalten über die ganze Breite
  for (let c = 0; c < cols; c++) group.appendChild(el('col', { 'data-width': '1*' }))
  return el('table', { 'data-cellspacing': '0', style: 'margin:4px 0px 8px 0px' }, group, body)
}

/** Leere Zellen aus der Haftnotiz bekommen ein <br>, damit man hineinklicken kann. */
export function prepTable(table: HTMLElement) {
  table.querySelectorAll('td, th').forEach(cell => {
    if (cell.textContent || cell.querySelector('img,br')) return
    const ps = cell.querySelectorAll(':scope > p')
    if (!ps.length) cell.appendChild(emptyPara())
    else ps.forEach(p => { if (!p.firstChild) p.appendChild(document.createElement('br')) })
  })
}
/** Beim Speichern wieder weg: ein Absatz nur mit <br> in einer Zelle ist ein leerer Absatz. */
export function unprepTable(root: ParentNode) {
  root.querySelectorAll('td > p, th > p').forEach(p => { if (p.childNodes.length === 1 && p.firstChild!.nodeName === 'BR') p.removeChild(p.firstChild!) })
}

export const cellOf = (root: HTMLElement, node: Node | null): HTMLTableCellElement | null => {
  const c = (node && (node.nodeType === 1 ? node as Element : node.parentElement))?.closest('td, th') as HTMLTableCellElement | null
  if (!c || !root.contains(c)) return null
  const table = c.closest('table')
  // Nur Tabellen der obersten Ebene, die sich bearbeiten lassen
  if (!table || table.parentElement !== root || table.closest('[contenteditable="false"]')) return null
  return c
}
const tableOf = (cell: HTMLTableCellElement) => cell.closest('table')!
const colsOf = (table: HTMLTableElement): HTMLElement[] => Array.from(table.querySelectorAll(':scope > colgroup > col, :scope > col'))
const ensureCols = (table: HTMLTableElement) => {
  let group = table.querySelector(':scope > colgroup')
  if (!group) { group = el('colgroup'); table.insertBefore(group, table.firstChild) }
  const have = colsOf(table).length
  const n = Math.max(0, ...Array.from(table.rows).map(r => r.cells.length))
  for (let i = have; i < n; i++) group.appendChild(el('col', { 'data-width': 'auto' }))
  return colsOf(table)
}
const emptyGone = (root: HTMLElement) => { if (!root.firstElementChild) root.appendChild(emptyPara()) }

export function insertRow(cell: HTMLTableCellElement, below: boolean) {
  const row = cell.parentElement as HTMLTableRowElement
  const tr = el('tr')
  for (let c = 0; c < Math.max(1, row.cells.length); c++) tr.appendChild(newCell())
  row.parentElement!.insertBefore(tr, below ? row.nextSibling : row)
}
export function deleteRow(root: HTMLElement, cell: HTMLTableCellElement) {
  const row = cell.parentElement as HTMLTableRowElement
  const group = row.parentElement!
  row.remove()
  if (!group.querySelector('tr')) deleteTable(root, cell.closest('table')!)
}
export function insertColumn(cell: HTMLTableCellElement, right: boolean) {
  const table = tableOf(cell)
  const cols = ensureCols(table)
  const at = Math.max(0, Math.min(right ? cell.cellIndex + 1 : cell.cellIndex, cols.length))
  // Neue Spalte wie ihre Nachbarin: bei gleich breiten Spalten wieder ein Anteil
  const like = cols[Math.min(cell.cellIndex, cols.length - 1)]?.getAttribute('data-width') ?? 'auto'
  cols[0]?.parentElement!.insertBefore(el('col', { 'data-width': /\*$/.test(like) ? like : 'auto' }), cols[at] ?? null)
  Array.from(table.rows).forEach(r => r.insertBefore(newCell(), r.cells[at] ?? null))
}
export function deleteColumn(root: HTMLElement, cell: HTMLTableCellElement) {
  const table = tableOf(cell)
  if (cell.parentElement!.children.length <= 1) { deleteTable(root, table); return }
  const at = cell.cellIndex
  const cols = ensureCols(table)
  Array.from(table.rows).forEach(r => r.cells[at]?.remove())
  cols[at]?.remove()
}
export function deleteTable(root: HTMLElement, table: HTMLElement) { table.remove(); emptyGone(root) }

const setWidth = (col: HTMLElement, w: string) => {
  col.setAttribute('data-width', w)
  if (/^[0-9.]+$/.test(w)) col.setAttribute('style', `width:${w}px`); else col.removeAttribute('style')
}
export function autoWidth(table: HTMLTableElement) { ensureCols(table).forEach(c => setWidth(c, 'auto')) }
export function evenWidth(table: HTMLTableElement) { ensureCols(table).forEach(c => setWidth(c, '1*')) }
/** Breite der Spalten, wie sie gerade dargestellt werden (nach der Zelle in der breitesten Zeile). */
export function measureColumns(table: HTMLTableElement): number[] {
  const rows = Array.from(table.rows)
  const widest = rows.reduce<HTMLTableRowElement | null>((a, r) => (!a || r.cells.length > a.cells.length ? r : a), null)
  return widest ? Array.from(widest.cells).map(c => Math.round(c.getBoundingClientRect().width)) : []
}
/** Feste Breite: vorher alle Spalten auf ihre jetzige Breite festlegen, sonst springt das Gefüge (wie in der Haftnotiz). */
export function setColumnWidth(table: HTMLTableElement, index: number, px: number) {
  const cols = ensureCols(table)
  const measured = measureColumns(table)
  cols.forEach((c, i) => { if (!/^[0-9.]+$/.test(c.getAttribute('data-width') ?? '') && i < measured.length) setWidth(c, String(Math.max(24, measured[i]))) })
  if (cols[index]) setWidth(cols[index], String(Math.max(24, px)))
}

/** Schreibmarke an den Anfang einer Zelle. */
export function caretIn(cell: Element) {
  const target = cell.querySelector('p') ?? cell
  const r = document.createRange()
  r.setStart(target, 0); r.collapse(true)
  const sel = window.getSelection()
  sel?.removeAllRanges(); sel?.addRange(r)
}

/** Tab springt zur nächsten Zelle, hinter der letzten kommt eine neue Zeile; Umschalt+Tab zurück. */
export function tabFrom(cell: HTMLTableCellElement, back: boolean) {
  const cells = Array.from(tableOf(cell).querySelectorAll('td, th')) as HTMLTableCellElement[]
  const i = cells.indexOf(cell)
  const next = cells[i + (back ? -1 : 1)]
  if (next) { caretIn(next); return false }
  if (back) return false
  insertRow(cell.closest('tr')!.lastElementChild as HTMLTableCellElement, true)
  caretIn((cell.closest('tr')!.nextElementSibling as HTMLTableRowElement).cells[0])
  return true
}

const MAX_ROWS = 8
const MAX_COLS = 10

/** Rasterauswahl wie in der Haftnotiz (TableSizeWindow). */
export function TableSizeDialog({ onPick, onClose }: { onPick: (rows: number, cols: number, header: boolean) => void; onClose: () => void }) {
  const [hover, setHover] = useState<[number, number]>([0, 0])
  const [header, setHeader] = useState(true)
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 340 }}>
        <DialogBody>
          <DialogTitle>{t('Tabelle einfügen')}</DialogTitle>
          <DialogContent>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3, display: 'block', marginBottom: 8 }} aria-live="polite">
              {hover[0] ? t('{rows} × {cols} (Zeilen × Spalten)', { rows: hover[0], cols: hover[1] }) : t('Größe wählen')}
            </Text>
            <div role="grid" aria-label={t('Größe wählen')} style={{ display: 'grid', gridTemplateColumns: `repeat(${MAX_COLS}, 20px)`, gap: 2 }} onMouseLeave={() => setHover([0, 0])}>
              {Array.from({ length: MAX_ROWS * MAX_COLS }, (_, k) => {
                const r = Math.floor(k / MAX_COLS) + 1, c = (k % MAX_COLS) + 1
                const on = r <= hover[0] && c <= hover[1]
                return <button key={k} type="button" aria-label={t('{rows} × {cols} (Zeilen × Spalten)', { rows: r, cols: c })} onMouseEnter={() => setHover([r, c])} onFocus={() => setHover([r, c])}
                  onClick={() => onPick(r, c, header)}
                  style={{ width: 20, height: 20, padding: 0, cursor: 'pointer', border: `1px solid ${on ? tokens.colorBrandStroke1 : tokens.colorNeutralStroke1}`, background: on ? tokens.colorBrandBackground2 : tokens.colorNeutralBackground1 }} />
              })}
            </div>
            <Checkbox style={{ marginTop: 12 }} checked={header} onChange={(_, d) => setHeader(!!d.checked)} label={t('Erste Zeile als Kopfzeile')} />
          </DialogContent>
          <DialogActions><Button onClick={onClose}>{t('Abbrechen')}</Button></DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

/** „Breite dieser Spalte…“ (wie in der Haftnotiz: Pixel, ab 24). */
export function ColumnWidthDialog({ index, current, onOk, onClose }: { index: number; current: number; onOk: (px: number) => void; onClose: () => void }) {
  const [text, setText] = useState(String(current))
  const width = Number(text)
  const bad = !/^\d+$/.test(text.trim()) || width < 24
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 360 }}>
        <DialogBody>
          <DialogTitle>{t('Spaltenbreite')}</DialogTitle>
          <DialogContent>
            <Field label={t('Breite der Spalte {n} in Pixeln', { n: index + 1 })} validationState={bad ? 'error' : 'none'} validationMessage={bad ? t('Bitte eine Zahl ab 24 eingeben.') : undefined}>
              <Input autoFocus inputMode="numeric" value={text} onChange={(_, d) => setText(d.value)} onKeyDown={e => { if (e.key === 'Enter' && !bad) onOk(width) }} />
            </Field>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={bad} onClick={() => onOk(width)}>{t('OK')}</Button>
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
// [/feature:notetables]
