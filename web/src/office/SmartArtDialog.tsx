// [feature:tablesmartart]
// SmartArt einfügen oder bearbeiten: Layout, Farben und Text als Gliederung; die Vorschau zeigt das Ergebnis sofort.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, makeStyles, mergeClasses, Tab, TabList, Textarea, tokens } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { MAX_SMART_TEXT, type SmartArt, type SmartKind, SMART_KINDS, SMART_TONES, type SmartTone, toneOf } from './smartart.ts'
import { SmartArtView } from './SmartArtView'

export const SMART_NAMES: Record<SmartKind, string> = { process: 'Prozess', cycle: 'Zyklus', hierarchy: 'Hierarchie', list: 'Liste', pyramid: 'Pyramide' }
const TONE_NAMES: Record<SmartTone, string> = { blue: 'Blau', colorful: 'Farbig', shades: 'Abstufungen', green: 'Grün', outline: 'Kontur' }
const SAMPLE: Record<SmartKind, string> = { process: 'A\nB\nC', cycle: 'A\nB\nC\nD', hierarchy: 'A\n  B\n  C', list: 'A\nB\nC\nD', pyramid: 'A\nB\nC' }

const useStyles = makeStyles({
  surface: { maxWidth: '640px', width: 'calc(100vw - 24px)' },
  preview: { display: 'flex', justifyContent: 'center', padding: '8px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, marginBottom: '8px' },
  card: { backgroundColor: '#fff', boxShadow: tokens.shadow4, lineHeight: 0 },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: '6px' },
  tile: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '6px 2px', minWidth: 0, height: 'auto', fontWeight: 400, fontSize: tokens.fontSizeBase200 },
  tileOn: { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '-2px', backgroundColor: tokens.colorNeutralBackground1Selected },
  icon: { backgroundColor: '#fff', borderRadius: '2px', lineHeight: 0, boxShadow: `0 0 0 1px ${tokens.colorNeutralStroke2}`, padding: '3px' },
  swatch: { display: 'flex', gap: '2px', padding: '4px', backgroundColor: '#fff', borderRadius: '2px', boxShadow: `0 0 0 1px ${tokens.colorNeutralStroke2}` },
  dot: { width: '14px', height: '14px', borderRadius: '2px', boxSizing: 'border-box' },
  pane: { display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '10px', minHeight: '190px' },
  text: { fontFamily: tokens.fontFamilyMonospace },
})

/** Größe beim Einfügen */
export const SMART_W = 480, SMART_H = 270

export function SmartArtDialog({ start, fresh, size, onOk, onClose }: { start: SmartArt; fresh: boolean; size: { w: number; h: number }; onOk: (sa: SmartArt) => void; onClose: () => void }) {
  const s = useStyles(), [sa, setSa] = useState(start), [tab, setTab] = useState<'text' | 'layout'>('text')
  const [room, setRoom] = useState(() => Math.min(608, window.innerWidth - 72))
  useEffect(() => { const f = () => setRoom(Math.min(608, window.innerWidth - 72)); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  const scale = Math.min(1, room / size.w, 220 / size.h), tone = sa.tone ?? 'blue'
  const set = (x: { k?: SmartKind; text?: string; tone?: SmartTone }) => setSa(old => { const n: { k: SmartKind; text: string; tone?: SmartTone } = { ...old, ...x }; if (n.tone === 'blue' || !n.tone) delete n.tone; return n as SmartArt })
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface className={s.surface}><DialogBody>
    <DialogTitle>{fresh ? t('SmartArt einfügen') : t('SmartArt bearbeiten')}</DialogTitle>
    <DialogContent>
      <div className={s.preview}><div className={s.card}><SmartArtView sa={sa} w={size.w} h={size.h} scale={scale} /></div></div>
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)} size="small">
        <Tab value="text">{t('table|Text')}</Tab>
        <Tab value="layout">{t('Layout und Farben')}</Tab>
      </TabList>
      {tab === 'text' && <div className={s.pane}>
        <Field label={t('Ein Element je Zeile, eingerückte Zeilen sind Unterpunkte')}>
          <Textarea className={s.text} autoFocus={fresh} rows={7} resize="vertical" value={sa.text} maxLength={MAX_SMART_TEXT} onChange={(_, d) => set({ text: d.value })}
            onKeyDown={e => {
              // Tab rückt die Zeile ein, Umschalt+Tab aus, wie in einer Gliederung
              if (e.key !== 'Tab') return
              e.preventDefault()
              const el = e.currentTarget, v = el.value, a = el.selectionStart, b = el.selectionEnd, from = v.lastIndexOf('\n', a - 1) + 1, to = (i => i < 0 ? v.length : i)(v.indexOf('\n', b))
              const lines = v.slice(from, to).split('\n'), next = lines.map(l => e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l).join('\n')
              set({ text: v.slice(0, from) + next + v.slice(to) })
              requestAnimationFrame(() => { el.selectionStart = from; el.selectionEnd = from + next.length })
            }} />
        </Field>
      </div>}
      {tab === 'layout' && <div className={s.pane}>
        <div className={s.tiles} role="radiogroup" aria-label={t('Layout')}>
          {SMART_KINDS.map(k => <Button key={k} role="radio" aria-checked={sa.k === k} appearance="subtle" className={mergeClasses(s.tile, sa.k === k && s.tileOn)} onClick={() => set({ k })}>
            <span className={s.icon}><SmartArtView sa={{ k, text: SAMPLE[k], ...(sa.tone ? { tone: sa.tone } : {}) }} w={60} h={42} bare /></span>{t(SMART_NAMES[k])}
          </Button>)}
        </div>
        <div className={s.tiles} role="radiogroup" aria-label={t('Farben')}>
          {SMART_TONES.map(x => <Button key={x} role="radio" aria-checked={tone === x} appearance="subtle" className={mergeClasses(s.tile, tone === x && s.tileOn)} onClick={() => set({ tone: x })}>
            <span className={s.swatch}>{[0, 1, 2].map(i => { const c = toneOf(x, i, 3); return <span key={i} className={s.dot} style={{ backgroundColor: c.fill, border: `1.5px solid ${c.line}` }} /> })}</span>{t(TONE_NAMES[x])}
          </Button>)}
        </div>
      </div>}
    </DialogContent>
    <DialogActions fluid>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" onClick={() => onOk({ ...sa, text: sa.text.replace(/\s+$/, '') })}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
// [/feature:tablesmartart]
