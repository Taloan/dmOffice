// Was sich beim Umwandeln aus Word oder in eine Word-Datei geändert hat. Über „Abweichungen“ in der Kopfzeile jederzeit wieder zu öffnen.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from '../dialogWidth'
import { lang, locale, t } from '../../i18n'
import { type Note, noteNames, noteText } from '../docx/notes.ts'

const useStyles = makeStyles({
  list: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '14px', maxHeight: '52vh', overflowY: 'auto' },
  item: { display: 'flex', gap: '12px', padding: '10px 12px', borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground3 },
  count: { flexShrink: 0, minWidth: '30px', height: '24px', padding: '0 6px', boxSizing: 'border-box', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: 600, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1 },
})
export interface WordNoteList { title: string; intro: string; notes: Note[] }
export const importedNotes = (notes: Note[]): WordNoteList => ({ title: t('Abweichungen zur Ausgangsdatei'), intro: t('Die Ausgangsdatei ist unverändert. Im Dokument ist Folgendes anders:'), notes })

/** Liste der Abweichungen (Anzahl, Text, betroffene Namen); auch im Dialog „Umwandeln“. text: andere Fassung der Texte */
export function WordNoteItems({ notes, text = noteText }: { notes: Note[]; text?: typeof noteText }) {
  const s = useStyles()
  return (
    <div className={s.list}>{notes.map(n => <div key={n.k} className={s.item}>
              <span className={s.count}>{n.n.toLocaleString(locale)}</span>
              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Text block>{text(n, lang)}</Text>
                {n.names.length > 0 && <Text block size={200} style={{ marginTop: 4, color: tokens.colorNeutralForeground2 }}>{noteNames(n, lang).join(', ')}</Text>}
              </div>
            </div>)}</div>
  )
}

export function WordNotesDialog({ list, onClose }: { list: WordNoteList | null; onClose: () => void }) {
  return (
    <Dialog open={!!list} onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={dialogWidth(600)}>
        {list && <DialogBody>
          <DialogTitle>{list.title}</DialogTitle>
          <DialogContent>
            <Text>{list.intro}</Text>
            <WordNoteItems notes={list.notes} />
          </DialogContent>
          <DialogActions><Button appearance="primary" onClick={onClose}>{t('Schließen')}</Button></DialogActions>
        </DialogBody>}
      </DialogSurface>
    </Dialog>
  )
}
