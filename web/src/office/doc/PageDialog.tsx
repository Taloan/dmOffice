// Seite einrichten sowie Kopf- und Fußzeile: Reiter „Seite“, „Kopfzeile“, „Fußzeile“. Änderungen gelten erst nach „OK“.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, makeStyles, Option, Radio, RadioGroup, Tab, TabList, Text, tokens } from '@fluentui/react-components'
import { useRef, useState } from 'react'
import { featureOn } from '../../api'
import { t } from '../../i18n'
import { type Band, bandText, emptyBand, geometry, MARGIN, MAX_BAND, okPage, type Paper, PAPER_NAMES, type PageSetup, tidyBand, tidyPage } from './setup.ts'

const useStyles = makeStyles({
  surface: { maxWidth: '520px', width: 'calc(100vw - 24px)' },
  pane: { display: 'flex', flexDirection: 'column', gap: '12px', paddingTop: '12px', minHeight: '250px' },
  margins: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' },
  row: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  preview: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', padding: '6px 10px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, fontSize: '12px', color: tokens.colorNeutralForeground2, backgroundColor: tokens.colorNeutralBackground3, minHeight: '28px', alignItems: 'center' },
})

const PAPER_LABEL: Record<Paper, string> = {
  a4: 'A4 (210 × 297 mm)', a5: 'A5 (148 × 210 mm)', letter: 'Letter (216 × 279 mm)' }
export type PageChange = { page: PageSetup | null; head: Band | null; foot: Band | null }
type Tab_ = 'page' | 'head' | 'foot'

export function PageDialog({ page, head, foot, onOk, onClose }: PageChange & { onOk: (x: PageChange, was: PageChange) => void; onClose: () => void }) {
  const s = useStyles(), showPage = featureOn('docpage'), showBands = featureOn('dochead')
  const [was] = useState<PageChange>({ page, head, foot })
  const [tab, setTab] = useState<Tab_>(showPage ? 'page' : 'head')
  const [cur, setCur] = useState<PageSetup>(page ?? { size: 'a4', land: false, m: [25, 25, 25, 25] })
  const [h, setH] = useState<Band>(head ?? { l: '', c: '', r: '' }), [f, setF] = useState<Band>(foot ?? { l: '', c: '', r: '' })
  const last = useRef<'l' | 'c' | 'r'>('c')
  const [margins, setMargins] = useState(cur.m.map(String))
  const next: PageSetup = { ...cur, m: margins.map(x => Math.round(parseFloat(x.replace(',', '.')) * 10) / 10) as PageSetup['m'] }
  const valid = margins.every(x => /^\d{1,2}([.,]\d)?$/.test(x.trim())) && okPage(next)
  const band = (b: Band, set: (b: Band) => void) => <div className={s.pane}>
    {([['l', t('doc|Links')], ['c', t('doc|Mitte')], ['r', t('doc|Rechts')]] as const).map(([k, label]) =>
      <Field key={k} label={label}><Input value={b[k]} maxLength={MAX_BAND} onFocus={() => { last.current = k }} onChange={(_, d) => set({ ...b, [k]: d.value })} /></Field>)}
    <div className={s.row}>
      <Button size="small" onClick={() => set({ ...b, [last.current]: b[last.current] + '{page}' })}>{t('Seitenzahl einfügen')}</Button>
      <Button size="small" onClick={() => set({ ...b, [last.current]: b[last.current] + '{pages}' })}>{t('Anzahl der Seiten einfügen')}</Button>
      <Button size="small" appearance="subtle" disabled={emptyBand(b)} onClick={() => set({ l: '', c: '', r: '' })}>{t('Zeile leeren')}</Button>
    </div>
    <Field label={t('Vorschau auf Seite 2 von 5')}><div className={s.preview}><span>{bandText(b.l, 2, 5)}</span><span style={{ textAlign: 'center' }}>{bandText(b.c, 2, 5)}</span><span style={{ textAlign: 'right' }}>{bandText(b.r, 2, 5)}</span></div></Field>
  </div>
  const geo = geometry(valid ? next : null)
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface className={s.surface}><DialogBody>
    <DialogTitle>{showPage ? t('Seite einrichten') : t('Kopf- und Fußzeile')}</DialogTitle>
    <DialogContent>
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as Tab_)} size="small">
        {showPage && <Tab value="page">{t('Seite')}</Tab>}
        {showBands && <Tab value="head">{t('Kopfzeile')}</Tab>}
        {showBands && <Tab value="foot">{t('Fußzeile')}</Tab>}
      </TabList>
      {tab === 'page' && <div className={s.pane}>
        <Field label={t('Papierformat')}>
          <Dropdown value={PAPER_LABEL[cur.size]} selectedOptions={[cur.size]} onOptionSelect={(_, d) => setCur({ ...cur, size: d.optionValue as Paper })}>
            {PAPER_NAMES.map(n => <Option key={n} value={n}>{PAPER_LABEL[n]}</Option>)}
          </Dropdown>
        </Field>
        <Field label={t('Seitenausrichtung')}>
          <RadioGroup layout="horizontal" value={cur.land ? 'land' : 'port'} onChange={(_, d) => setCur({ ...cur, land: d.value === 'land' })}>
            <Radio value="port" label={t('Hochformat')} /><Radio value="land" label={t('Querformat')} />
          </RadioGroup>
        </Field>
        <div className={s.margins}>
          {([t('Rand oben (mm)'), t('Rand rechts (mm)'), t('Rand unten (mm)'), t('Rand links (mm)')]).map((label, i) =>
            <Field key={i} label={label} validationMessage={!valid && i === 0 ? t('Möglich sind Ränder von {min} bis {max} mm, bei denen noch Platz für den Text bleibt.', { min: MARGIN.min, max: MARGIN.max }) : undefined}>
              <Input inputMode="decimal" value={margins[i]} onChange={(_, d) => setMargins(margins.map((x, k) => k === i ? d.value : x))} />
            </Field>)}
        </div>
        {valid && <Text size={200}>{t('Textbreite {w} mm', { w: Math.round(geo.textW / 96 * 25.4) })}</Text>}
        <div className={s.row}><Button size="small" appearance="subtle" onClick={() => setMargins(['25', '25', '25', '25'])}>{t('Ränder auf 25 mm')}</Button></div>
      </div>}
      {tab === 'head' && band(h, setH)}
      {tab === 'foot' && band(f, setF)}
    </DialogContent>
    <DialogActions fluid>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" disabled={!valid} onClick={() => onOk({ page: showPage ? tidyPage(next) : page, head: showBands ? tidyBand(h) : head, foot: showBands ? tidyBand(f) : foot }, was)}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
