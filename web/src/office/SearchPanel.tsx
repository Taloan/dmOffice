// Suchen und Ersetzen in der Tabelle: die gemeinsame Leiste (FindPanel.tsx) mit den Optionen für Zellen. Sie schwebt über dem Raster, die Tabelle darunter bleibt an ihrem Platz.
import { DocumentMultiple20Regular, MathFormula20Regular, TextCaseTitle20Regular, TextWholeWord20Regular } from '@fluentui/react-icons'
import { t } from '../i18n'
import { FindBar } from './FindPanel'
import type { Search } from './search.ts'

export interface Find extends Search { open: boolean; by: string; /** Treffer, der gezeigt wird */ at: number; /** zählt hoch, wenn das Feld den Fokus bekommen soll */ focus: number }
export const noFind: Find = { open: false, text: '', by: '', at: -1, focus: 0 }

export const SearchPanel = ({ find, n, write, onChange, onStep, onReplace, onClose }: { find: Find; n: number; write: boolean; onChange: (x: Partial<Find>) => void; onStep: (by: 1 | -1) => void; onReplace: (all: boolean) => boolean; onClose: () => void }) =>
  <FindBar<'exact' | 'whole' | 'formulas' | 'all'> find={find} n={n} at={find.at} write={write} top={34} onStep={onStep} onReplace={onReplace} onClose={onClose} onChange={x => onChange('by' in x ? x : { ...x, at: -1 })}
    options={[['exact', t('Groß- und Kleinschreibung beachten'), TextCaseTitle20Regular], ['whole', t('Nur ganzer Zellinhalt'), TextWholeWord20Regular], ['formulas', t('In Formeln suchen'), MathFormula20Regular], ['all', t('Alle Blätter'), DocumentMultiple20Regular]]} />
