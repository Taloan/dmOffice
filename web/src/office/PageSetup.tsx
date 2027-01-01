// [feature:officeprint]
// Seite einrichten sowie Kopf- und Fußzeile der Tabelle, je Blatt. Änderungen gelten erst nach „OK“ und gehen als ein Schritt „print“ ins Blatt (printPlan.ts).
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, makeStyles, Tab, TabList, Text, Textarea, tokens } from '@fluentui/react-components'
import { useMemo, useRef, useState } from 'react'
import { lang, t } from '../i18n'
import { FieldGroup } from '../shell/FieldGroup'
import { PaperFields, ShowFields } from './PrintFields'
import { bandsFor, chosen, cmText, type Edge, EDGES, HF_MAX, type HfLine, hfTooLong, MARGIN_SETS, type Margins, marginsFit, marginsOf, type Over, printChange, readCm, setupOf, type Zone, ZONES, zonesOf, zoneText } from './printPlan.ts'
import type { Op, Sheet } from './table.ts'

export type SetupKind = 'page' | 'bands'
/** Meldung, die das Menüband an den Editor schickt; detail: welcher Dialog */
export const SETUP_EVENT = 'dm-table-setup'
export const openSetup = (kind: SetupKind) => { window.dispatchEvent(new CustomEvent<SetupKind>(SETUP_EVENT, { detail: kind })) }

const useStyles = makeStyles({
  surface: { maxWidth: '680px', width: 'calc(100vw - 24px)' },
  cols: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 28px', alignItems: 'start', '@media (max-width: 640px)': { gridTemplateColumns: '1fr' } },
  pane: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 },
  edges: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', '& .fui-Input': { minWidth: 0, width: '100%' }, '& input': { minWidth: 0 } },
  row: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  checks: { display: 'flex', flexDirection: 'column' },
  zones: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', '& .fui-Textarea': { minWidth: 0, width: '100%' }, '& textarea': { minWidth: 0 }, '@media (max-width: 640px)': { gridTemplateColumns: '1fr' } },
  preview: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', padding: '6px 10px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, fontSize: '12px', color: tokens.colorNeutralForeground2, backgroundColor: tokens.colorNeutralBackground3, minHeight: '28px', alignItems: 'center', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
})
interface Props { sheet: Sheet; /** Dateiname für die Vorschau */ file: string; onOk: (ops: Op[]) => void; onClose: () => void }
const opsOf = (sheet: Sheet, over: Over): Op[] => { const c = printChange(sheet.print, over, t('Seite')); return Object.keys(c).length ? [{ t: 'print', s: sheet.id, c }] : [] }

export function SetupDialog({ kind, ...x }: Props & { kind: SetupKind }) { return kind === 'page' ? <SheetPageDialog {...x} /> : <SheetBandDialog {...x} /> }

function SheetPageDialog({ sheet, onOk, onClose }: Props) {
  const s = useStyles(), base = useMemo(() => setupOf(sheet.print), [sheet.print]), now = useMemo(() => marginsOf(sheet.print), [sheet.print])
  const [over, setOver] = useState<Over>({}), [bad, setBad] = useState(false), [typed, setTyped] = useState<Partial<Record<Edge, string>>>({})
  const shown = (k: Edge) => typed[k] ?? cmText(now[k], lang), read = Object.fromEntries(EDGES.map(k => [k, readCm(shown(k), now[k])])) as Record<Edge, number | null>
  const numbers = EDGES.every(k => read[k] !== null), touched = EDGES.some(k => typed[k] !== undefined) || over.paper !== undefined || over.land !== undefined
  // Passen schon die Ränder der Datei nicht aufs Papier, lässt sich das Übrige trotzdem ändern
  const fits = numbers && (!touched || marginsFit(read as Margins, over.paper ?? base.paper, over.land ?? base.land)), ok = fits && !bad
  const done = () => { if (ok) onOk(opsOf(sheet, { ...over, margins: Object.fromEntries(EDGES.filter(k => typed[k] !== undefined).map(k => [k, read[k]!])) })) }
  const label: Record<Edge, string> = { top: t('Rand oben (cm)'), bottom: t('Rand unten (cm)'), left: t('Rand links (cm)'), right: t('Rand rechts (cm)'), header: t('Kopfzeile von oben (cm)'), footer: t('Fußzeile von unten (cm)') }
  const sets: [string, Margins][] = [[t('Normal'), MARGIN_SETS.normal], [t('Schmal'), MARGIN_SETS.narrow], [t('Breit'), MARGIN_SETS.wide]]
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface className={s.surface}><DialogBody>
    <DialogTitle>{t('Seite einrichten')}</DialogTitle>
    <DialogContent>
      <div className={s.cols}>
        <div className={s.pane}>
          <PaperFields base={base} over={over} onChange={setOver} onBad={setBad} />
          <Field label={t('Mitdrucken')}><FieldGroup className={s.checks}><ShowFields base={base} over={over} onChange={setOver} /></FieldGroup></Field>
        </div>
        <div className={s.pane}>
          <Field label={t('Ränder')} validationMessage={numbers ? fits ? undefined : t('Die Ränder passen nicht auf das Papier. Für den Inhalt muss in jeder Richtung mindestens 1 cm bleiben.') : t('Ränder in Zentimetern angeben, zum Beispiel {x}.', { x: cmText(MARGIN_SETS.normal.top, lang) })}>
            <FieldGroup className={s.pane}>
              <div className={s.row}>{sets.map(([name, m]) => <Button key={name} size="small" aria-pressed={EDGES.every(k => shown(k) === cmText(m[k], lang))} appearance={EDGES.every(k => shown(k) === cmText(m[k], lang)) ? 'primary' : 'secondary'}
                onClick={() => setTyped(Object.fromEntries(EDGES.filter(k => cmText(m[k], lang) !== cmText(now[k], lang)).map(k => [k, cmText(m[k], lang)])))}>{name}</Button>)}</div>
              <div className={s.edges} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done() } }}>
                {EDGES.map(k => <Field key={k} label={label[k]} validationState={read[k] === null ? 'error' : 'none'}><Input inputMode="decimal" value={shown(k)} onChange={(_, d) => setTyped({ ...typed, [k]: d.value })} /></Field>)}
              </div>
            </FieldGroup>
          </Field>
          <Field label={t('Auf der Seite zentrieren')}>
            <FieldGroup className={s.checks}>
              <Checkbox checked={over.centerH ?? base.centerH} onChange={(_, d) => setOver({ ...over, centerH: !!d.checked })} label={t('Waagerecht')} />
              <Checkbox checked={over.centerV ?? base.centerV} onChange={(_, d) => setOver({ ...over, centerV: !!d.checked })} label={t('Senkrecht')} />
            </FieldGroup>
          </Field>
        </div>
      </div>
    </DialogContent>
    <DialogActions fluid>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" disabled={!ok} onClick={done}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}

type Slot = 'odd' | 'even' | 'first'
type Side = 'Header' | 'Footer'
/** Seite, für die die Vorschau zeichnet */
const SAMPLE: Record<Slot, number> = { first: 1, even: 2, odd: 3 }

function SheetBandDialog({ sheet, file, onOk, onClose }: Props) {
  const s = useStyles(), [over, setOver] = useState<Over>({}), [picked, setSlot] = useState<Slot>('odd'), last = useRef<{ side: Side; zone: Zone; el: HTMLTextAreaElement | null }>({ side: 'Header', zone: 'C', el: null })
  const base = useMemo(() => setupOf(sheet.print), [sheet.print]), first = over.first ?? !!base.hf.differentFirst, even = over.even ?? !!base.hf.differentOddEven
  const slot: Slot = picked === 'first' && !first || picked === 'even' && !even ? 'odd' : picked, line = (side: Side) => `${slot}${side}` as HfLine
  const kept = (side: Side, z: Zone) => zoneText(zonesOf(sheet.print?.hf?.[line(side)])[z]), value = (side: Side, z: Zone) => over.hf?.[line(side)]?.[z] ?? kept(side, z).text
  const put = (side: Side, z: Zone, text: string) => setOver({ ...over, hf: { ...over.hf, [line(side)]: { ...over.hf?.[line(side)], [z]: text } } })
  const long = hfTooLong(sheet.print, over), zoneName: Record<Zone, string> = { L: t('doc|Links'), C: t('doc|Mitte'), R: t('doc|Rechts') }
  /** Feld an der Schreibmarke des zuletzt benutzten Teils einsetzen */
  const insert = (name: string) => {
    const { side, zone, el } = last.current, old = value(side, zone), a = el?.isConnected ? el.selectionStart : old.length, b = el?.isConnected ? el.selectionEnd : old.length, x = `{${name}}`
    put(side, zone, old.slice(0, a) + x + old.slice(b))
    if (el?.isConnected) window.setTimeout(() => { el.focus(); el.setSelectionRange(a + x.length, a + x.length) })
  }
  const slots: [Slot, string][] = [...(first ? [['first', t('Erste Seite')] as [Slot, string]] : []), ['odd', even ? t('Ungerade Seiten') : first ? t('Übrige Seiten') : t('Alle Seiten')], ...(even ? [['even', t('Gerade Seiten')] as [Slot, string]] : [])]
  const page = SAMPLE[slot], show = bandsFor(chosen(sheet.print, over, t('Seite')).hf, page, { pages: 5, file, sheet: sheet.name, now: new Date(), lang }, 1, page === 1)
  const fields: [string, string][] = [['page', t('Seitenzahl')], ['pages', t('Anzahl der Seiten')], ['date', t('Datum')], ['file', t('Dateiname')], ['sheet', t('Blattname')]]
  const band = (side: Side, title: string) => <Field label={title}><FieldGroup className={s.pane}>
    <div className={s.zones}>{ZONES.map(z => {
      const was = kept(side, z), same = value(side, z) === was.text
      return <Field key={z} label={zoneName[z]} hint={was.more && same ? t('Schriftangaben oder Bilder aus der Datei bleiben, solange dieser Text gleich bleibt.') : undefined}>
        <Textarea spellCheck={false} rows={2} resize="vertical" value={value(side, z)} onFocus={e => { last.current = { side, zone: z, el: e.currentTarget as HTMLTextAreaElement } }} onChange={(_, d) => put(side, z, d.value)} />
      </Field>
    })}</div>
    <div className={s.preview} aria-label={t('Vorschau')}>{(b => <><span>{b.l}</span><span style={{ textAlign: 'center' }}>{b.c}</span><span style={{ textAlign: 'right' }}>{b.r}</span></>)(side === 'Header' ? show.head : show.foot)}</div>
  </FieldGroup></Field>
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface className={s.surface}><DialogBody>
    <DialogTitle>{t('Kopf- und Fußzeile')}</DialogTitle>
    <DialogContent>
      <div className={s.pane}>
        <div className={s.row}>
          <Checkbox checked={first} onChange={(_, d) => { setOver({ ...over, first: !!d.checked }); setSlot(d.checked ? 'first' : 'odd') }} label={t('Erste Seite anders')} />
          <Checkbox checked={even} onChange={(_, d) => { setOver({ ...over, even: !!d.checked }); setSlot(d.checked ? 'even' : 'odd') }} label={t('Gerade und ungerade anders')} />
        </div>
        {slots.length > 1 && <TabList size="small" selectedValue={slot} onTabSelect={(_, d) => setSlot(d.value as Slot)}>{slots.map(([k, name]) => <Tab key={k} value={k}>{name}</Tab>)}</TabList>}
        <div className={s.row} role="group" aria-label={t('Feld einfügen')}>{fields.map(([k, name]) => <Button key={k} size="small" onMouseDown={e => e.preventDefault()} onClick={() => insert(k)}>{name}</Button>)}</div>
        {band('Header', t('Kopfzeile'))}
        {band('Footer', t('Fußzeile'))}
        {long && <Text role="alert" size={200} style={{ color: tokens.colorPaletteRedForeground1 }}>{t('Eine Zeile ist zu lang. Möglich sind höchstens {n} Zeichen für alle drei Teile zusammen.', { n: HF_MAX })}</Text>}
      </div>
    </DialogContent>
    <DialogActions fluid>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" disabled={long} onClick={() => onOk(opsOf(sheet, over))}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
// [/feature:officeprint]
