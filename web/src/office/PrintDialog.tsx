// [feature:officeprint]
// Tabelle drucken: Auswahl (Blatt, alle Blätter, markierter Bereich), Papier, Ausrichtung, Maßstab und Druckvorschau mit den Seitenumbrüchen.
// Die Einrichtung des Blatts (auch Druckbereich, Drucktitel, Umbrüche, Kopf- und Fußzeilen aus einer Excel-Datei) gilt, solange hier nichts anderes gewählt ist. Was gewählt wurde, steht nach dem Drucken im Blatt.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Radio, RadioGroup, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components'
import { Print24Regular } from '@fluentui/react-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { featureOn } from '../api'
import { lang, t } from '../i18n'
import { printHtml } from '../print'
import { RibbonButton } from '../shell/Ribbon'
import { condView } from './conds.ts'
import { Glyph } from './CondsUi'
import type { Box } from './formula.ts'
import type { Pic } from './images.ts'
import { PaperFields, ShowFields } from './PrintFields'
import { chosen, hasPageNo, type Over, printChange, setupOf } from './printPlan.ts'
import { buildPages, type Job, printDocument, type SheetJob, usedArea } from './printRender.ts'
import { tableView } from './tableLook.ts' // [feature:tableformat]
import { hiddenRows } from './rows.ts'
import type { Op, Sheet, Table, Values } from './table.ts'

type Face = (p: Pic, j: SheetJob) => JSX.Element | null
// [feature:tablecharts]
const chartFace = async (): Promise<Face | null> => { if (!featureOn('tablecharts')) return null; const { ChartFace } = await import('./ChartView'); return (p, j) => p.ch ? <ChartFace chart={p.ch} sheet={j.sheet} vals={j.vals} w={p.w} h={p.h} /> : null }
// [feature:tablecharts:else]
// const chartFace = async (): Promise<Face | null> => null
// [/feature:tablecharts]
// [feature:tablesmartart]
const smartFace = async (): Promise<Face | null> => { if (!featureOn('tablesmartart')) return null; const { SmartArtView } = await import('./SmartArtView'); return p => p.sa ? <SmartArtView sa={p.sa} w={p.w} h={p.h} /> : null }
// [feature:tablesmartart:else]
// const smartFace = async (): Promise<Face | null> => null
// [/feature:tablesmartart]

/** Symbol der bedingten Formatierung als SVG */
export const condGlyph = (set: string, i: number) => renderToStaticMarkup(<Glyph set={set} i={i} />)
/** Meldung, die das Menüband an den Editor schickt */
export const PRINT_EVENT = 'dm-table-print'
export function PrintRibbonButton() {
  return <RibbonButton icon={<Print24Regular />} label={t('Drucken')} onMouseDown={(e: { preventDefault: () => void }) => e.preventDefault()} onClick={() => window.dispatchEvent(new Event(PRINT_EVENT))} />
}

const useStyles = makeStyles({
  surface: { maxWidth: '1040px', width: 'calc(100vw - 24px)' },
  body: { display: 'flex', gap: '16px', alignItems: 'stretch', height: 'min(560px, calc(100vh - 220px))', '@media (max-width: 760px)': { flexDirection: 'column', height: 'auto' } },
  opts: { display: 'flex', flexDirection: 'column', gap: '10px', width: '260px', flexShrink: 0, overflowY: 'auto', paddingRight: '4px', '@media (max-width: 760px)': { width: 'auto' } },
  view: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '6px', '@media (max-width: 760px)': { height: '360px' } },
  frame: { flex: 1, minHeight: 0, width: '100%', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: '#8a8886' },
  center: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: tokens.colorNeutralForeground2 },
})

type Scope = 'sheet' | 'all' | 'box'
const MAX_SHOWN = 40

export function PrintDialog({ table, values, sheet, box, file, onSetup, onClose }: { table: Table; values: Values; sheet: Sheet; /** Auswahl */ box: Box; file: string; /** Gewählte Einrichtung in den gedruckten Blättern speichern; fehlt ohne Schreibrecht */ onSetup?: (ops: Op[]) => void; onClose: () => void }) {
  const s = useStyles()
  const [scope, setScope] = useState<Scope>('sheet'), [over, setOver] = useState<Over>({})
  const [faces, setFaces] = useState<Face[] | null>(null)
  const frameBox = useRef<HTMLDivElement>(null), [zoom, setZoom] = useState(0.5)
  const base = useMemo(() => setupOf(sheet.print), [sheet]), [bad, setBad] = useState(false)
  useEffect(() => { let on = true; void Promise.all([chartFace(), smartFace()]).then(l => { if (on) setFaces(l.filter((x): x is Face => !!x)) }); return () => { on = false } }, [])
  // [feature:tableformat]
  const used = useMemo(() => {
    const own: SheetJob = { sheet, vals: values[sheet.id] ?? new Map(), setup: base, tab: tableView(table, sheet) }
    return usedArea(own)
  }, [table, sheet, values, base])
  // [feature:tableformat:else]
  // const used = useMemo(() => usedArea({ sheet, vals: values[sheet.id] ?? new Map(), setup: base }), [sheet, values, base])
  // [/feature:tableformat]
  const several = used !== null && (box.r2 > box.r1 || box.c2 > box.c1)
  const area: Box | null = scope === 'box' && used ? { r1: box.r1, c1: box.c1, r2: Math.min(box.r2, Math.max(used[2], box.r1)), c2: Math.min(box.c2, Math.max(used[3], box.c1)) } : null
  const hidden = useMemo(() => hiddenRows(table, values), [table, values])
  const job = useMemo((): Job => {
    const list = scope === 'all' ? table.sheets.filter(x => !x.state || x.id === sheet.id) : [sheet]
    const draw = (p: Pic, j: SheetJob) => { for (const f of faces ?? []) { const el = f(p, j); if (el) return renderToStaticMarkup(el) } return null }
    // [feature:tableformat]
    const job: Job = { table, file, now: new Date(), lang, draw, glyph: condGlyph, sheets: list.map((x): SheetJob => ({ sheet: x, vals: values[x.id] ?? new Map(), off: hidden[x.id], box: x.id === sheet.id ? area : null, setup: chosen(x.print, over, t('Seite')), cond: condView(table, values, x), tab: tableView(table, x, hidden[x.id]) })) }
    return job
    // [feature:tableformat:else]
    // return { table, file, now: new Date(), lang, draw, glyph: condGlyph, sheets: list.map((x): SheetJob => ({ sheet: x, vals: values[x.id] ?? new Map(), off: hidden[x.id], box: x.id === sheet.id ? area : null, setup: chosen(x.print, over, t('Seite')), cond: condView(table, values, x) })) }
    // [/feature:tableformat]
  }, [table, values, sheet, scope, over, faces, hidden, file, box.r1, box.c1, box.r2, box.c2]) // eslint-disable-line react-hooks/exhaustive-deps
  const built = useMemo(() => buildPages(job), [job])
  // Vorschau: so verkleinert, dass die breiteste Seite hineinpasst
  useEffect(() => {
    const el = frameBox.current
    if (!el) return
    const widest = Math.max(1, ...built.sizes.map(x => x.w))
    const fit = () => setZoom(Math.max(0.1, Math.min(1, Math.round((el.clientWidth - 40) / widest * 20) / 20)))
    fit()
    const ro = new ResizeObserver(fit); ro.observe(el)
    return () => ro.disconnect()
  }, [built.sizes.length, built.sizes[0]?.w])
  const shown = Math.min(built.count, MAX_SHOWN)
  const preview = useMemo(() => `<!doctype html><html><head><meta charset="utf-8"><style>${built.css}html{background:#8a8886}body{padding:14px 0}.pg{zoom:${zoom};margin:0 auto 14px;box-shadow:0 1px 6px rgba(0,0,0,.45)}</style></head><body>${built.pages.slice(0, MAX_SHOWN).join('')}</body></html>`, [built, zoom])

  const [busy, setBusy] = useState(false)
  /** Nur was hier geändert wurde. Mit „Alle Blätter“ gilt es für jedes gedruckte */
  const store = () => { const ops = job.sheets.flatMap((x): Op[] => { const c = printChange(x.sheet.print, over, t('Seite')); return Object.keys(c).length ? [{ t: 'print', s: x.sheet.id, c }] : [] }); if (ops.length) onSetup?.(ops) }
  const print = async () => { store(); setBusy(true); try { await printHtml(printDocument(built, file.replace(/\.[^.]+$/, ''))) } finally { setBusy(false) } onClose() }
  const pageWord = built.count === 1 ? t('1 Seite') : t('{n} Seiten', { n: built.count })
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open
  ) onClose() }}><DialogSurface className={s.surface}><DialogBody>
    <DialogTitle>{t('Drucken')}</DialogTitle>
    <DialogContent>
      <div className={s.body}>
        <div className={s.opts}>
          <Field label={t('Umfang')}>
            <RadioGroup value={scope} onChange={(_, d) => setScope(d.value as Scope)}>
              <Radio value="sheet" label={t('Aktuelles Blatt')} />
              <Radio value="all" label={t('Alle Blätter')} disabled={table.sheets.filter(x => !x.state).length < 2} />
              <Radio value="box" label={t('Markierter Bereich')} disabled={!several} />
            </RadioGroup>
          </Field>
          <PaperFields base={base} over={over} onChange={setOver} onBad={setBad} />
          <ShowFields base={base} over={over} onChange={setOver} />
          <Checkbox checked={over.pageNums ?? hasPageNo(sheet.print)} onChange={(_, d) => setOver({ ...over, pageNums: !!d.checked })} label={t('Seitenzahlen unten')} />
          <Text size={200}>{built.count ? pageWord : ''}{built.count > shown ? ' · ' + t('Die Vorschau zeigt die ersten {n} Seiten.', { n: shown }) : ''}</Text>
        </div>
        <div className={s.view} ref={frameBox}>
          {built.count ? <iframe title={t('Vorschau')} className={s.frame} sandbox="" srcDoc={preview} /> : <div className={s.center}>{faces === null ? <Spinner size="small" /> : t('Es gibt nichts zu drucken.')}</div>}
        </div>
      </div>
    </DialogContent>
    <DialogActions>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" icon={<Print24Regular />} disabled={!built.count || busy || bad} onClick={() => void print()}>{t('Drucken')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
// [/feature:officeprint]
