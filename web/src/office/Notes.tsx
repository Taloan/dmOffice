// Was sich beim Umwandeln in eine Tabelle oder eine Excel-Datei geändert hat. Eigenes Fenster, über die Kopfzeile jederzeit wieder zu öffnen.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { lang, t } from '../i18n'
import { sourceText } from './formula.ts'
import { type Note, noteText, whyText } from './xlsx/notes.ts'

const useStyles = makeStyles({
  list: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '14px', maxHeight: '52vh', overflowY: 'auto' },
  item: { display: 'flex', gap: '12px', padding: '10px 12px', borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground3 },
  count: { flexShrink: 0, minWidth: '30px', height: '24px', padding: '0 6px', boxSizing: 'border-box', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: 600, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1 },
  cells: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px', marginTop: '6px' },
  reason: { marginTop: '10px' },
  why: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '8px', overflowWrap: 'anywhere' },
  formula: { marginTop: '6px', fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', lineHeight: '18px', color: tokens.colorNeutralForeground2, overflowWrap: 'anywhere', maxHeight: '54px', overflowY: 'auto', userSelect: 'text' },
  cell: { minWidth: 0, fontWeight: 400, padding: '1px 8px' },
})
export interface NoteList { title: string; intro: string; notes: Note[] }

const count = (n: number) => n.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB')
/** Gleiche Meldung mit verschiedenen Gründen gehört zusammen */
const groups = (l: Note[]): Note[][] => l.reduce<Note[][]>((out, n) => { const last = out[out.length - 1]; if (last?.[0].k === n.k) last.push(n); else out.push([n]); return out }, [])

/** Liste der Abweichungen (Anzahl, Text, Fundstellen, Formel); auch im Dialog „Umwandeln“, dort ohne Sprung zur Zelle. */
export function SheetNoteItems({ notes, onCell, onClose }: { notes: Note[]; onCell?: (place: string) => (() => void) | null; onClose?: () => void }) {
  const s = useStyles()
  return (
    <div className={s.list}>{groups(notes).map(g => <div key={g[0].k} className={s.item}>
              <span className={s.count}>{count(g.reduce((n, x) => n + x.n, 0))}</span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <Text>{noteText(g[0], lang)}</Text>
                {g.map((n, i) => <div key={i} className={n.why && s.reason}>
                  {n.why && <div className={s.why}><Text weight="semibold">{whyText(n.why, lang)}</Text>{g.length > 1 && <Text size={200}>{count(n.n)} ×</Text>}</div>}
                  {n.cells.length > 0 && <div className={s.cells}>
                    {n.cells.map((c, i) => { const go = onCell?.(c) ?? null, f = n.f?.[i] ? sourceText(n.f[i], lang) : undefined; return go ? <Button key={c} size="small" className={s.cell} title={f} onClick={() => { onClose?.(); go() }}>{c}</Button> : <Text key={c} size={200} className={s.cell} title={f}>{c}</Text> })}
                    {n.n > n.cells.length && <Text size={200}>{t('und weitere')}</Text>}
                  </div>}
                  {n.f?.[0] && <div className={s.formula}>{sourceText(n.f[0], lang)}</div>}
                </div>)}
              </div>
            </div>)}</div>
  )
}

export function NotesDialog({ list, onClose, onCell }: { list: NoteList | null; onClose: () => void; /** Fundstelle „Blatt!A1“ zeigen; false, wenn es sie nicht gibt */ onCell: (place: string) => (() => void) | null }) {
  return (
    <Dialog open={!!list} onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={dialogWidth(600)}>
        {list && <DialogBody>
          <DialogTitle>{list.title}</DialogTitle>
          <DialogContent>
            <Text>{list.intro}</Text>
            <SheetNoteItems notes={list.notes} onCell={onCell} onClose={onClose} />
          </DialogContent>
          <DialogActions><Button appearance="primary" onClick={onClose}>{t('Schließen')}</Button></DialogActions>
        </DialogBody>}
      </DialogSurface>
    </Dialog>
  )
}
