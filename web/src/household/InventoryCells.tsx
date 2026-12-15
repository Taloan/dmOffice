// Inventar (Kennung hhitems): Eingabefelder der Tabelle bei „In der Tabelle bearbeiten“. Gespeichert wird beim Verlassen des Felds
// oder mit der Eingabetaste, Esc nimmt die Eingabe zurück.
import { Input, Select, makeStyles } from '@fluentui/react-components'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { MoneyInput } from './HouseholdDialogs'
import { HOME, Member, Party, partyName } from './model'

const full = { width: '100%', minWidth: 0 }
const useStyles = makeStyles({ money: { width: '100%', minWidth: 0, '& > span': { display: 'flex', width: '100%', minWidth: 0 }, '& input': { width: '100%', minWidth: 0 } } })

export function TextCell({ value, label, type = 'text', required, onCommit }: {
  value: string; label: string; type?: 'text' | 'date'; required?: boolean; onCommit: (v: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const cancel = useRef(false)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    const v = cancel.current ? value : draft.trim()
    cancel.current = false
    if (v === value || (required && !v)) setDraft(value)
    else onCommit(v)
  }
  return <Input size="small" style={full} input={{ style: { width: '100%', minWidth: 0 } }} type={type} value={draft} aria-label={label}
    onChange={(_, d) => setDraft(d.value)} onBlur={commit}
    onKeyDown={e => {
      if (e.key === 'Enter') e.currentTarget.blur()
      else if (e.key === 'Escape') { cancel.current = true; e.currentTarget.blur() }
    }} />
}

export function MoneyCell({ value, label, onCommit }: { value: number | null; label: string; onCommit: (v: number | null) => void }) {
  const s = useStyles()
  return <div className={s.money} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}>
    <MoneyInput size="small" aria-label={label} value={value} onChange={v => { if (v !== value) onCommit(v) }} />
  </div>
}

export function OwnerCell({ value, members, label, onCommit }: { value: Party; members: Member[]; label: string; onCommit: (p: Party) => void }) {
  const key = value.type === 'member' ? 'm:' + value.user : value.type
  return <Select size="small" style={full} value={key} aria-label={label} onChange={(_, d) =>
    onCommit(d.value.startsWith('m:') ? { type: 'member', user: d.value.slice(2) } : HOME)}>
    <option value="household">{partyName(HOME, members)}</option>
    {members.map(m => <option key={m.id} value={'m:' + m.id}>{m.name}</option>)}
    {value.type === 'external' && <option value="external">{value.name || t('Außerhalb des Haushalts')}</option>}
  </Select>
}
