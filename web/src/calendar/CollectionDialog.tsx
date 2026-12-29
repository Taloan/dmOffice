import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Switch, makeStyles,
  Radio, RadioGroup, Tab, TabList,
} from '@fluentui/react-components'
import { useState } from 'react'
import { api, CalendarRemindDefault, Collection, featureOn } from '../api'
import { RemindDefaultEditor } from './ReminderEditor'
import { useApp } from '../App'
import { t } from '../i18n'
import { CALENDAR_KINDS } from './kinds'
import { askConfirm, askText } from '../shell/context'
import { FieldGroup } from '../shell/FieldGroup'

const palette = ['#0F6CBD', '#13A10E', '#CA5010', '#C239B3', '#E3008C', '#986F0B', '#038387', '#8764B8', '#D13438', '#69797E']

const useStyles = makeStyles({
  colors: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
  color: { width: '26px', height: '26px', borderRadius: '50%', border: '2px solid transparent', cursor: 'pointer', padding: 0 },
  on: { outline: '2px solid currentColor', outlineOffset: '2px' },
  form: { display: 'flex', flexDirection: 'column', gap: '12px' },
})

export async function importInto(id: number, file: File) {
  const f = new FormData()
  f.append('file', file, file.name)
  return api.form<ImportResult>(`/api/pim/import/${id}`, f)
}

export interface ImportResult { added: number; updated?: number; existing?: number; failed: number }

/** Zweite Zeile der Meldung nach einem Import: aktualisiert, schon vorhanden, nicht lesbar. */
export function importDetail(r: ImportResult) {
  const parts = [
    r.updated ? t('{n} aktualisiert', { n: r.updated }) : '',
    r.existing ? t('{n} schon vorhanden', { n: r.existing }) : '',
    r.failed ? (r.failed === 1 ? t('1 Eintrag ließ sich nicht lesen') : t('{n} ließen sich nicht lesen', { n: r.failed })) : '',
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}

/**
 * Kalender, Aufgabenliste oder Adressbuch loeschen - mit Rueckfrage (Name eintippen).
 * Aus der Aufgabenansicht wird ein Kalender mit Terminen nicht geloescht, dort nur die Aufgaben abgeschaltet.
 * note: Zusatz in der Rueckfrage (z. B. letzter eigener Kalender). true: geloescht bzw. geaendert.
 */
export async function removeCollection(collection: Collection, kind: 'calendars' | 'addressbooks', tasks?: boolean, note?: string): Promise<boolean> {
  const mixed = kind === 'calendars' && collection.components.includes('VEVENT') && collection.components.includes('VTODO')
  if (tasks && mixed) {
    const n = collection.tasks ?? 0
    const ev = collection.events ?? 0
    const msg = [
      t('In „{name}“ keine Aufgaben mehr führen?', { name: collection.name }),
      n === 1 ? t('Die 1 Aufgabe darin wird nicht mehr angezeigt.') : n ? t('Die {n} Aufgaben darin werden nicht mehr angezeigt.', { n }) : '',
      ev === 1 ? t('Der 1 Termin bleibt.') : t('Die {n} Termine bleiben.', { n: ev }),
      note ?? '',
    ].filter(Boolean).join(' ')
    if (!await askConfirm('', msg)) return false
    await api.put(`/api/pim/collections/${collection.id}`, { components: 'VEVENT' })
    return true
  }
  const count = (n: number, one: string, many: string) => n === 1 ? t(one) : t(many, { n })
  const what = kind === 'addressbooks' ? count(collection.count, '1 Kontakt', '{n} Kontakte')
    : [collection.events ? count(collection.events, '1 Termin', '{n} Termine') : '', collection.tasks ? count(collection.tasks, '1 Aufgabe', '{n} Aufgaben') : ''].filter(Boolean).join(t(' und '))
  const others = (collection.sharedWith ?? []).map(x => x.name).join(', ')
  // Löschen bestätigt erst der eingetippte Name
  const answer = await askText(t('Endgültig löschen'), '', (what ? t('„{name}“ endgültig löschen – mit {what}, auch auf allen verbundenen Geräten.', { name: collection.name, what }) : t('„{name}“ endgültig löschen, auch auf allen verbundenen Geräten.', { name: collection.name }))
    + (others ? ' ' + t('{who} verliert den Zugriff.', { who: others }) : '')
    + (note ? ' ' + note : '')
    + ' ' + t('Zum Bestätigen den Namen eingeben:'), t('Endgültig löschen'))
  if (answer?.trim() !== collection.name) return false
  await api.del(`/api/pim/collections/${collection.id}`)
  return true
}

/** Kalender, Aufgabenliste oder Adressbuch anlegen, umbenennen, einfaerben, loeschen. */
export function CollectionDialog({ kind, collection, onClose, tasks, defaultKind, taskLists = [] }: {
  kind: 'calendars' | 'addressbooks'; collection: Collection | null; onClose: (changed: boolean) => void; tasks?: boolean
  /** Aufgabenlisten für „Aufgabe anlegen“ im Kalender-Standard (calremtask) */
  taskLists?: Collection[]
  /** Art eines neuen Kalenders (Vorgabe: normal) */
  defaultKind?: string
}) {
  const s = useStyles()
  const { fail } = useApp()
  const [name, setName] = useState(collection?.name ?? '')
  const [color, setColor] = useState(collection?.color ?? palette[collection ? 0 : Math.floor(Math.random() * palette.length)])
  const [withTasks, setWithTasks] = useState(collection ? collection.components.includes('VTODO') : !!tasks)
  const [withEvents, setWithEvents] = useState(collection ? collection.components.includes('VEVENT') : !tasks)
  // Aufgabenliste, Einkaufsliste oder Checkliste (Lists.cs)
  const [listType, setListType] = useState<string>(collection?.listType ?? 'tasks')

  // Art des Kalenders (CalendarKinds.cs): bestimmt der Besitzer
  const [calKind, setCalKind] = useState<string>(collection?.calendarKind ?? defaultKind ?? 'normal')

  const components = [withEvents && 'VEVENT', withTasks && 'VTODO'].filter(Boolean).join(',')

  // Kalender-Standard (calremdefault) im eigenen Reiter, nur für eigene Kalender mit Terminen
  const remindOn = featureOn('calremdefault') && kind === 'calendars' && withEvents && !tasks && (!collection || (collection.id > 0 && collection.canWrite !== false))
  const [tab, setTab] = useState<'cal' | 'remind'>('cal')
  const startRemind = JSON.stringify(collection?.remind ?? { reminders: [], rules: [] })
  const [remind, setRemind] = useState<CalendarRemindDefault>(() => JSON.parse(startRemind))

  const save = async () => {
    try {
      let id = collection?.id
      const calendarKind = kind === 'calendars' && withEvents ? calKind : undefined
      if (collection) await api.put(`/api/pim/collections/${collection.id}`, { name, color, components: kind === 'calendars' ? components : undefined, calendarKind })
      else id = (await api.post<{ id: number }>(`/api/pim/collections/${kind}`, { name, color, components: kind === 'calendars' ? components : undefined, calendarKind })).id
      if (id && withTasks && kind === 'calendars' && listType !== (collection?.listType ?? 'tasks'))
        await api.put(`/api/pim/lists/${id}`, { type: listType })
      if (id && remindOn && JSON.stringify(remind) !== startRemind) await api.put(`/api/pim/collections/${id}/remind`, remind)
      onClose(true)
    } catch (e) { fail(e) }
  }
  // Ein Kalender mit Terminen wird aus der Aufgabenansicht nie geloescht - dort nur die Aufgaben abschalten
  const mixed = !!collection && kind === 'calendars' && collection.components.includes('VEVENT') && collection.components.includes('VTODO')
  const fromTasksOnly = !!tasks && mixed
  const remove = async () => {
    if (!collection) return
    try { if (await removeCollection(collection, kind, tasks)) onClose(true) } catch (e) { fail(e) }
  }

  const noun = kind === 'addressbooks' ? 'Adressbuch' : tasks && !mixed ? 'Aufgabenliste' : 'Kalender'
  const newTitle = { Adressbuch: t('Neues Adressbuch'), Aufgabenliste: t('Neue Aufgabenliste'), Kalender: t('Neuer Kalender') }[noun]
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose(false)}>
      <DialogSurface style={{ maxWidth: remindOn ? 560 : 420 }}>
        <DialogBody>
          <DialogTitle>{collection ? (withEvents && withTasks && kind === 'calendars' ? t('Kalender und Aufgabenliste') : t(noun)) : newTitle}</DialogTitle>
          <DialogContent>
            {remindOn && <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as 'cal' | 'remind')} style={{ marginBottom: 8 }}>
              <Tab value="cal">{t('Kalender')}</Tab>
              <Tab value="remind">{t('Erinnerung')}</Tab>
            </TabList>}
            {remindOn && tab === 'remind' && <RemindDefaultEditor value={remind} onChange={setRemind} taskLists={taskLists} />}
            <form className={s.form} style={remindOn && tab === 'remind' ? { display: 'none' } : undefined} onSubmit={e => { e.preventDefault(); save() }}>
              <Field label={t('Name')}><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              {kind === 'calendars' && (
                <>
                  <Field label={t('Farbe')}>
                    <div className={s.colors}>
                      {palette.map(c => <button key={c} type="button" className={`${s.color} ${c === color ? s.on : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />)}
                    </div>
                  </Field>
                  <Field label={t('Enthält')} hint={withEvents && withTasks
                    ? t('Erscheint im Kalender und als Aufgabenliste – auch auf dem Handy, dort zweimal mit demselben Namen.')
                    : withTasks ? t('Erscheint als Aufgabenliste.') : t('Erscheint als Kalender.')}>
                    <FieldGroup style={{ display: 'flex', gap: 16 }}>
                      <Switch label={t('Termine')} checked={withEvents} onChange={(_, d) => setWithEvents(d.checked)} />
                      <Switch label={t('Aufgaben')} checked={withTasks} onChange={(_, d) => setWithTasks(d.checked)} />
                    </FieldGroup>
                  </Field>
                  {withEvents && (
                    <Field label={t('Art')} hint={CALENDAR_KINDS.find(k => k.key === calKind)?.hint()}>
                      <RadioGroup layout="horizontal" value={calKind} onChange={(_, d) => setCalKind(d.value)}>
                        {CALENDAR_KINDS.map(k => <Radio key={k.key} value={k.key} label={k.label()} />)}
                      </RadioGroup>
                    </Field>
                  )}
                  {withTasks && (
                    <Field label={t('Listentyp')} hint={listType === 'shop'
                      ? t('Mit Menge, Einheit und Abteilungen; Vorschläge aus früheren Einträgen.')
                      : listType === 'check' ? t('Abhaken und für das nächste Mal zurücksetzen – z. B. Packliste für den Urlaub.') : undefined}>
                      <RadioGroup layout="horizontal" value={listType} onChange={(_, d) => setListType(d.value)}>
                        <Radio value="tasks" label={t('Aufgaben')} />
                        <Radio value="shop" label={t('Einkaufsliste')} />
                        <Radio value="check" label={t('Checkliste')} />
                      </RadioGroup>
                    </Field>
                  )}
                </>
              )}
              <button type="submit" hidden />
            </form>
          </DialogContent>
          <DialogActions>
            {collection && <Button onClick={remove} style={{ marginRight: 'auto' }}>{fromTasksOnly ? t('Aus Aufgaben entfernen') : t('Löschen')}</Button>}
            <Button onClick={() => onClose(false)}>{t('Abbrechen')}</Button>
            <Button appearance="primary" onClick={save} disabled={!name.trim() || (kind === 'calendars' && !components)}>{t('Speichern')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
