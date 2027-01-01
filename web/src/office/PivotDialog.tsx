// [feature:tablepivot]
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, makeStyles, Option } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { useMemo, useState } from 'react'
import { t } from '../i18n'
import { keyOf, type Lang, parseKey, type Value } from './formula.ts'
import { boxName, type Box } from './grid.ts'
import { countDistinct, PIVOT_FNS, type PivotFn, type PivotPlan, pivotGuess, pivotHeaders, type PivotWords } from './pivot.ts'
import type { NumberFormat, Sheet } from './table.ts'

const useStyles = makeStyles({
  form: { display: 'grid', gap: '12px' },
  pair: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', '@media (max-width: 480px)': { gridTemplateColumns: '1fr' } },
})

/** Beschriftungen auf dem Ergebnisblatt in der Sprache der Tabelle, wie Excel sie schreibt */
const WORDS: Record<Lang, { fn: Record<PivotFn, string>; total: string }> = {
  de: { fn: { SUM: 'Summe von {f}', COUNT: 'Anzahl von {f}', AVERAGE: 'Mittelwert von {f}', MIN: 'Minimum von {f}', MAX: 'Maximum von {f}' }, total: 'Gesamtergebnis' },
  en: { fn: { SUM: 'Sum of {f}', COUNT: 'Count of {f}', AVERAGE: 'Average of {f}', MIN: 'Min of {f}', MAX: 'Max of {f}' }, total: 'Grand Total' },
}
const fnName = (f: PivotFn) => ({ SUM: t('table|Summe'), COUNT: t('Anzahl'), AVERAGE: t('Mittelwert'), MIN: t('Minimum'), MAX: t('Maximum') })[f]

const RANGE = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})\s*:\s*\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/
function readRange(s: string): Box | null {
  const m = RANGE.exec(s.trim())
  if (!m) return null
  const a = parseKey(m[1].toUpperCase() + m[2]), b = parseKey(m[3].toUpperCase() + m[4])
  return { r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) }
}

export interface PivotResult { plan: PivotPlan; words: PivotWords; nf?: NumberFormat; sizes: { rows: number; cols: number } }

/** Pivot anlegen: Liste, Zeilen, optional Spalten, Werte und Berechnung wählen. Das Ergebnis kommt auf ein neues Blatt. */
export function PivotDialog({ sheet, vals, start, lang, onOk, onClose }: { sheet: Sheet; vals: Map<string, Value> | undefined; start: Box | null; lang: Lang; onOk: (r: PivotResult) => void; onClose: () => void }) {
  const s = useStyles()
  const [text, setText] = useState(start ? boxName(start) : '')
  const box = readRange(text), ok = !!box && box.r2 > box.r1
  const heads = useMemo(() => box ? pivotHeaders(vals, box, c => t('Spalte {col}', { col: c })) : [], [vals, box?.r1, box?.r2, box?.c1, box?.c2]) // eslint-disable-line react-hooks/exhaustive-deps
  const guess = useMemo(() => box ? pivotGuess(vals, box) : null, [heads]) // eslint-disable-line react-hooks/exhaustive-deps
  const [pick, setPick] = useState<{ row?: number; col?: number | null; val?: number; fn: PivotFn }>({ fn: 'SUM' })
  const inBox = (c: number | null | undefined) => c != null && !!box && c >= box.c1 && c <= box.c2
  const row = inBox(pick.row) ? pick.row! : guess?.row, val = inBox(pick.val) ? pick.val! : guess?.val, col = inBox(pick.col) ? pick.col! : undefined
  const nameOf = (c: number | undefined) => heads.find(h => h.col === c)?.name ?? ''
  const bad = !!text.trim() && !ok
  const go = () => {
    if (!box || !ok || row === undefined || val === undefined) return
    const w = WORDS[lang], nf = sheet.cells[keyOf(box.r1 + 1, val)]?.s?.nf
    onOk({
      plan: { sheet: sheet.name, box, row, ...(col !== undefined ? { col } : {}), val, fn: pick.fn },
      words: { title: w.fn[pick.fn].replace('{f}', nameOf(val)), total: w.total, rowName: nameOf(row) },
      ...(nf ? { nf } : {}),
      sizes: { rows: countDistinct(vals, box, row), cols: col !== undefined ? countDistinct(vals, box, col) : 0 },
    })
  }
  const field = (label: string, v: number | undefined, set: (c: number | null) => void, none?: string) =>
    <Field label={label}><Dropdown style={{ minWidth: 0 }} disabled={!ok} value={v === undefined ? none ?? '' : nameOf(v)} selectedOptions={[v === undefined ? '' : String(v)]} onOptionSelect={(_, x) => set(x.optionValue ? Number(x.optionValue) : null)}>
      {none !== undefined && <Option value="">{none}</Option>}
      {heads.map(h => <Option key={h.col} value={String(h.col)} text={h.name}>{h.name}</Option>)}
    </Dropdown></Field>
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface style={dialogWidth(520)}><DialogBody>
    <DialogTitle>{t('PivotTable einfügen')}</DialogTitle>
    <DialogContent><div className={s.form}>
      <Field label={t('Datenbereich mit Überschriften')} validationState={bad ? 'error' : 'none'} validationMessage={bad ? t('Gebraucht wird ein Bereich wie A1:D50 mit einer Überschriftenzeile und mindestens einer Zeile darunter.') : undefined}>
        <Input autoFocus value={text} onChange={(_, d) => setText(d.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go() } }} placeholder="A1:D50" />
      </Field>
      <div className={s.pair}>
        {field(t('Zeilen'), row, c => setPick(p => ({ ...p, row: c ?? undefined })))}
        {field(t('Spalten'), col, c => setPick(p => ({ ...p, col: c })), t('(keine)'))}
      </div>
      <div className={s.pair}>
        {field(t('Werte'), val, c => setPick(p => ({ ...p, val: c ?? undefined })))}
        <Field label={t('Berechnung')}><Dropdown style={{ minWidth: 0 }} disabled={!ok} value={fnName(pick.fn)} selectedOptions={[pick.fn]} onOptionSelect={(_, x) => setPick(p => ({ ...p, fn: x.optionValue as PivotFn }))}>
          {PIVOT_FNS.map(f => <Option key={f} value={f}>{fnName(f)}</Option>)}
        </Dropdown></Field>
      </div>
    </div></DialogContent>
    <DialogActions fluid>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" disabled={!ok || row === undefined || val === undefined} onClick={go}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
// [/feature:tablepivot]
