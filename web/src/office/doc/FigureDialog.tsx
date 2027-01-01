// [feature:docchart]
import { useState } from 'react'
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Option, Textarea } from '@fluentui/react-components'
import { dialogWidth } from '../dialogWidth'
import type { Node } from 'prosemirror-model'
import { t } from '../../i18n'
import { type Chart } from '../charts.ts'
import { CHART_H, CHART_W, ChartDialog } from '../ChartDialog'
import type { SmartArt } from '../smartart.ts'
import { SMART_H, SMART_W, SmartArtDialog } from '../SmartArtDialog'
import { calcsOf } from './calcTools.ts'
import { type FigureAttrs, MAX_DATA, sourceOf } from './figure.ts'

const OWN = ''

/** Diagramm oder SmartArt einfügen oder ändern. Diagramm: erst die Daten (Tabelle im Dokument oder eigene Daten), dann Art und Beschriftung. */
export function FigureDialog({ kind, start, doc, onOk, onClose }: { kind: 'chart' | 'smart'; start: FigureAttrs | null; doc: Node; onOk: (a: FigureAttrs) => void; onClose: () => void }) {
  const tables = [...calcsOf(doc).keys()]
  const [table, setTable] = useState(start?.table ?? (tables[0] ?? OWN)), [data, setData] = useState(start?.data ?? ''), [step, setStep] = useState<'data' | 'chart'>(start && start.table ? 'chart' : 'data')
  if (kind === 'smart') {
    const s = (start?.def as SmartArt | undefined) ?? { k: 'process', text: '' } as SmartArt
    return <SmartArtDialog start={s} fresh={!start} size={start ? { w: start.w, h: start.h } : { w: SMART_W, h: SMART_H }} onClose={onClose}
      onOk={sa => onOk({ kind: 'smart', def: sa, table: '', data: '', w: start?.w ?? SMART_W, h: start?.h ?? SMART_H })} />
  }
  const x = sourceOf(doc, { table, data })
  if (step === 'data') {
    const label = (id: string) => `${t('figure|Tabelle')} ${tables.indexOf(id) + 1}`
    return (
      <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
        <DialogSurface style={dialogWidth(520)}>
          <DialogBody>
            <DialogTitle>{t('Daten des Diagramms')}</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Field label={t('Daten aus')}>
                <Dropdown value={table ? label(table) : t('Eigene Daten')} selectedOptions={[table]} onOptionSelect={(_, d) => setTable(d.optionValue ?? OWN)}>
                  {tables.map(id => <Option key={id} value={id}>{label(id)}</Option>)}
                  <Option value={OWN}>{t('Eigene Daten')}</Option>
                </Dropdown>
              </Field>
              {!table && <Field label={t('Daten')} hint={t('Zellen aus einer Tabelle hier einfügen oder eintippen, Spalten mit Semikolon getrennt. Die erste Zeile enthält die Namen, die erste Spalte die Beschriftungen.')}>
                <Textarea autoFocus rows={7} placeholder={t('Monat;Umsatz\nJanuar;120\nFebruar;95')} style={{ width: '100%' }} maxLength={MAX_DATA} value={data} onChange={(_, v) => setData(v.value)} />
              </Field>}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={onClose}>{t('Abbrechen')}</Button>
              <Button appearance="primary" disabled={!x || (!table && !x.src)} onClick={() => setStep('chart')}>{t('Weiter')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    )
  }
  const c0 = (start?.def as Chart | undefined) ?? { k: 'col', src: x?.src ?? '' } as Chart
  return <ChartDialog start={c0} fresh={!start} sheet={x!.sheet} vals={x!.vals} size={start ? { w: start.w, h: start.h } : { w: CHART_W, h: CHART_H }} onClose={onClose}
    onOk={c => onOk({ kind: 'chart', def: c, table, data: table ? '' : data, w: start?.w ?? CHART_W, h: start?.h ?? CHART_H })} />
}
// [/feature:docchart]
