import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Switch, Tab, TabList,
  Text, Textarea, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import { Mail20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FluentProvider } from '@fluentui/react-components'
import { Account, api, Attendee, Collection, defaultAccount, featureOn, may, RemindRule } from '../api'
import { defaultText, ReminderList, RemindHints, remindText } from './ReminderEditor'
import { AddressInput } from '../mail/AddressInput'
import { useApp } from '../App'
import { activeTheme, storedTheme } from '../theme'
import { locale, t } from '../i18n'
import { NaturalDate, parseNaturalDate } from '../shell/naturalDate'
import { DateHint } from '../shell/DateHint'
import { artName, artOf, arts, suggestArt, withArt } from './arts'
import { askConfirm } from '../shell/context'
import { FilterSelect } from '../shell/FilterSelect'
import { MAIL_LINE } from './links'
import { isTeams } from './graph'
import { dayRules, deletePath, deleteTarget, ruleAt, ruleChange } from './series'
import { FieldGroup } from '../shell/FieldGroup'

export interface EventDraft {
  calendar?: number
  uri?: string
  /** Stand beim Laden - der Server lehnt mit 409 ab, wenn sich der Termin inzwischen geaendert hat */
  etag?: string
  title: string
  location?: string
  description?: string
  start: Date
  end: Date
  allDay: boolean
  rRule: string
  reminder: number | null
  /** calremind: alle Erinnerungen; null = Standard des Kalenders; undefined = Kennung aus (nur reminder) */
  reminders?: RemindRule[] | null
  /** calremshared: meine eigenen Erinnerungen in einem fremden, nur lesbaren Kalender; null = die des Besitzers */
  myReminders?: RemindRule[] | null
  busy: boolean
  recurring?: boolean
  instance?: string
  /** Teilnehmer und Organisator (Mailadresse) - bei fremden Einladungen nur zum Ansehen */
  attendees?: Attendee[]
  organizer?: string | null
  /** Kategorien (Version 2: darin die Art des Termins) */
  categories?: string[]
}

/** "Name" <adresse> bzw. adresse aus dem Empfaengerfeld */
const parseAddress = (v: string): Attendee => {
  const m = v.match(/^"?([^"<]*)"?\s*<(.+)>$/)
  return m ? { email: m[2].trim(), name: m[1].trim() || null } : { email: v.trim(), name: null }
}
const formatAddress = (a: Attendee) => (a.name ? `"${a.name.replace(/"/g, '')}" <${a.email}>` : a.email)
const statusLabel = (s?: string) => ({ ACCEPTED: t('Zugesagt'), TENTATIVE: t('Mit Vorbehalt'), DECLINED: t('Abgesagt') } as Record<string, string>)[(s ?? '').toUpperCase()] ?? t('Keine Antwort')
const statusColor = (s?: string) => ({ ACCEPTED: '#2E7D32', TENTATIVE: '#E8A33D', DECLINED: '#C62828' } as Record<string, string>)[(s ?? '').toUpperCase()] ?? 'var(--colorNeutralForeground3)'

/** Vorschlag fuer den Beginn aus einem Text: das erste kuenftige Datum darin ("21.10.2026 10:00", "21.10. um 10 Uhr", "21.10.26"),
 *  sonst die naechste volle Stunde. */
export function guessStart(text: string): Date {
  let start = new Date(); start.setMinutes(0, 0, 0); start.setHours(start.getHours() + 1)
  const rx = /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})?(?:[^\d\n]{0,12}?(\d{1,2})(?:[:.](\d{2}))?\s*(?:Uhr|h)?)?/g
  for (const hit of text.matchAll(rx)) {
    const day = Number(hit[1]), month = Number(hit[2]) - 1
    let year = hit[3] ? Number(hit[3]) : new Date().getFullYear()
    if (year < 100) year += 2000
    const hour = hit[4] ? Number(hit[4]) : 9, minute = hit[5] ? Number(hit[5]) : 0
    const d = new Date(year, month, day, hour, minute)
    if (d.getDate() === day && d > new Date() && hour < 24) { start = d; break }
  }
  return start
}

const useStyles = makeStyles({
  grid: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px 12px', '@media (max-width: 767px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  full: { gridColumn: '1 / -1' },
  addresses: { border: `1px solid ${tokens.colorNeutralStroke1}`, borderBottomColor: tokens.colorNeutralStrokeAccessible, borderRadius: tokens.borderRadiusMedium, padding: '0 8px', backgroundColor: tokens.colorNeutralBackground1 },
  people: { display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: '13px', color: tokens.colorNeutralForeground2 },
  dot: { display: 'inline-block', width: '8px', height: '8px', borderRadius: '4px', marginRight: '6px' },
})

const pad = (n: number) => String(n).padStart(2, '0')
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const localDateTime = (d: Date) => `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
/** Ganztaegig: Ende liegt exklusiv auf dem Folgetag (Mitternacht) - angezeigt wird der letzte Tag. In Kalendertagen, nicht in 24 h (Sommerzeit). */
const lastDay = (start: Date, end: Date) =>
  end.getHours() === 0 && end.getMinutes() === 0 && localDate(end) > localDate(start)
    ? new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1) : end
const dayNumber = (x: Date) => Math.round(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86400000)

function repeatOptions(start: Date) {
  const day = start.toLocaleDateString(locale, { weekday: 'long' })
  const [weekly, biweekly, monthly] = dayRules(start)
  return [
    { value: '', label: t('Keine Wiederholung') },
    { value: 'FREQ=DAILY', label: t('Täglich') },
    { value: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: t('Jeden Werktag (Mo–Fr)') },
    { value: weekly, label: t('Wöchentlich am {day}', { day }) },
    { value: biweekly, label: t('Alle zwei Wochen am {day}', { day }) },
    { value: monthly, label: t('Monatlich am {n}.', { n: start.getDate() }) },
    { value: 'FREQ=YEARLY', label: t('Jährlich am {date}', { date: start.toLocaleDateString(locale, { day: 'numeric', month: 'long' }) }) },
  ]
}

const reminders = [
  { value: '', label: t('Keine') }, { value: '0', label: t('Zum Beginn') }, { value: '5', label: t('5 Minuten vorher') },
  { value: '15', label: t('15 Minuten vorher') }, { value: '30', label: t('30 Minuten vorher') }, { value: '60', label: t('1 Stunde vorher') },
  { value: '120', label: t('2 Stunden vorher') }, { value: '1440', label: t('1 Tag vorher') }, { value: '10080', label: t('1 Woche vorher') },
]

export function EventDialog({ draft, calendars, taskLists = [], onClose }: {
  draft: EventDraft; calendars: Collection[]; onClose: (changed: boolean) => void
  /** Eigene Aufgabenlisten für „Aufgabe anlegen“ (calremtask) */
  taskLists?: Collection[]
}) {
  const s = useStyles()
  const { fail, notify, me, undoable } = useApp()
  const [d, setD] = useState<EventDraft>(draft)
  // Teilnehmer: eigene Termine (oder neue) einladen; Einladungen anderer nur ansehen
  const [accounts, setAccounts] = useState<Account[]>([])
  useEffect(() => { api.get<Account[]>('/api/mail/accounts').then(setAccounts).catch(() => {}) }, [])
  // Dazu die interne Adresse (Version 2): unter ihr lädt man Benutzer dieses dmOffice ein
  const mine = [...accounts.map(a => a.email.toLowerCase()), `${me.login.toLowerCase()}@dmoffice.intern`]
  const foreign = !!draft.organizer && !mine.includes(draft.organizer.toLowerCase())
  const [people, setPeople] = useState<string[]>((draft.attendees ?? []).filter(a => !mine.includes(a.email.toLowerCase())).map(formatAddress))
  const [account, setAccount] = useState<string | undefined>(undefined)
  const [notifyPeople, setNotifyPeople] = useState(true)
  const hadPeople = (draft.attendees ?? []).length > 0
  const [moveTo, setMoveTo] = useState<number | undefined>(draft.calendar)
  const [busy, setBusy] = useState(false)
  // Termin aus einem abonnierten Kalender: nur ansehen
  const home = calendars.find(c => c.id === draft.calendar)
  const sharedRO = !!home && !may(home, 'write') && !!draft.uri
  const mayDrop = !!home && !home.subscription && may(home, 'delete')
  /** Wählbare Kalender: in andere verschieben nur, wer den Termin im bisherigen löschen darf */
  const homes = calendars.filter(c => c.id === draft.calendar && !!draft.uri || may(c, 'create') && (!draft.uri || mayDrop))
  const readOnly = (!!home?.subscription && !!draft.uri) || sharedRO
  const set = (p: Partial<EventDraft>) => setD(x => ({ ...x, ...p }))
  // Mehrere Erinnerungen (calremind); Standard des Kalenders (calremdefault) gilt, solange der Termin keine eigenen hat
  const remindOn = featureOn('calremind')
  const calDefault = featureOn('calremdefault') ? home?.remind ?? null : null
  // Fremder, nur lesbarer Kalender (calremshared): eigene Erinnerungen nur für mich, die des Besitzers bleiben
  const personal = remindOn && readOnly && !!home?.owner && featureOn('calremshared')
  const [rems, setRems] = useState<RemindRule[]>(() => (personal ? draft.myReminders : null) ?? draft.reminders ?? (draft.reminder != null ? [{ minutes: draft.reminder, at: draft.allDay }] : []))
  const [useDefault, setUseDefault] = useState(() => personal ? draft.myReminders == null : !!calDefault && draft.reminders === null)
  // Abo-Termin: nur die Erinnerungen lassen sich ändern (sie ersetzen die des Anbieters, der Termin bleibt)
  const remindOnly = personal || (remindOn && readOnly && !sharedRO && !!home?.subscription)
  const ownerText = draft.reminders != null ? (draft.reminders.length ? draft.reminders.map(r => remindText(r, draft.allDay)).join(', ') : t('Keine'))
    : calDefault ? defaultText(calDefault, draft.title, draft.allDay) : t('Keine')
  // Aufgaben aus Erinnerungen legt nur der Besitzer an (in seiner Liste): in geteilten Kalendern keine Auswahl
  const ownLists = (home?.owner ? [] : taskLists).filter(l => l.id > 0 && !l.subscription)
  // Termine aus Mails (E-Mail-Ankündigungen) tragen „Mail: #/mail/open/…“ in der Beschreibung: als Knopf oben zeigen, im Text ausblenden
  const mailLine = MAIL_LINE.exec(d.description ?? '')
  const mailLink = mailLine?.[2] ?? d.description?.match(/#\/mail\/open\/\S+/)?.[0] ?? null
  const shownDescription = mailLine ? (d.description ?? '').replace(MAIL_LINE, '').replace(/\s+$/, '') : d.description ?? ''
  const setDescription = (text: string) => set({ description: mailLine ? `${text.replace(/\s+$/, '')}\nMail: ${mailLine[1]}` : text })
  // Art (Version 2): aus den Kategorien; neue Termine bekommen einen Vorschlag zum Titel, bis man selbst wählt
  const [art, setArt] = useState<string | null>(artOf(draft.categories)?.key ?? null)
  // Folgetermin: bringt seine Art mit
  const [artTouched, setArtTouched] = useState(!draft.uri && !!artOf(draft.categories))
  // Neuer Termin: Datum aus dem Titel ("Zahnarzt morgen 15 Uhr") - laufend uebernehmen, mit x verwerfen
  const [nl, setNl] = useState<NaturalDate | null>(null)
  const [nlOff, setNlOff] = useState(false)
  // Reiter statt eines langen Formulars (Kennung dialogtabs): Termin · Teilnehmer · Mehr
  const tabs = featureOn('dialogtabs')
  const [tab, setTab] = useState<'main' | 'people' | 'more' | 'remind'>('main')
  const shows = (x: typeof tab) => !tabs || tab === x
  const [orig] = useState({ start: draft.start, end: draft.end, allDay: draft.allDay })
  useEffect(() => {
    if (artTouched || draft.uri || d.title.trim().length < 3) return
    const h = setTimeout(() => suggestArt(d.title).then(k => setArt(k)), 400)
    return () => clearTimeout(h)
  }, [d.title, artTouched]) // eslint-disable-line react-hooks/exhaustive-deps
  const typeTitle = (title: string) => {
    if (d.uri || nlOff) { set({ title }); return }
    // Uhrzeit ohne Tagesangabe gilt am gewählten Tag (angeklickter Tag), nicht heute
    const nd = parseNaturalDate(title, new Date(), orig.start)
    setNl(nd)
    if (!nd) { set({ title, ...orig }); return }
    if (nd.hasTime) {
      const len = Math.max(orig.allDay ? 3600000 : orig.end.getTime() - orig.start.getTime(), 15 * 60000)
      set({ title, start: nd.date, end: new Date(nd.date.getTime() + len), allDay: false })
    } else {
      const day = nd.date
      set({ title, start: day, end: new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1), allDay: true })
    }
  }
  const options = repeatOptions(d.start)
  const custom = d.rRule && !options.some(o => o.value === d.rRule)

  const saveRemind = async () => {
    setBusy(true)
    try {
      await api.post('/api/pim/events/remind', { items: [{ calendar: draft.calendar, uri: d.uri }], reminders: useDefault ? null : rems, default: useDefault })
      onClose(true)
    } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const save = async () => {
    if (remindOnly) { saveRemind(); return }
    let scope: 'series' | 'instance' = 'series'
    if (d.recurring && d.uri) {
      const r = await askScope(t('Termin speichern'))
      if (!r) return
      scope = r
    }
    setBusy(true)
    try {
      const iso = (x: Date, end = false) => {
        if (!d.allDay) return x.toISOString()
        // Ganztaegig: Ende ist der Tag danach (wie in iCalendar)
        const y = end ? new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1) : x
        return localDate(y)
      }
      const endDay = d.allDay ? lastDay(d.start, d.end) : d.end
      const r = await api.post('/api/pim/events', {
        calendar: draft.calendar ?? d.calendar, uri: d.uri, etag: d.etag, title: nl && !nlOff && !d.uri ? nl.title : d.title, location: d.location, description: d.description,
        start: iso(d.start), end: d.allDay ? iso(endDay, true) : iso(d.end), allDay: d.allDay,
        ...ruleChange(scope, draft.rRule, d.rRule), busy: d.busy,
        // Mit calremind die ganze Liste (das alte Feld bleibt für ältere Server lesbar: die erste Benachrichtigung davor)
        ...(remindOn ? {
          reminders: useDefault ? null : rems, remindDefault: useDefault,
          reminder: useDefault ? null : rems.find(r => r.list == null && r.minutes >= 0)?.minutes ?? null,
        } : { reminder: d.reminder }),
        // Kategorien nur, wenn sich die Art geändert hat (null: unverändert)
        categories: art !== (artOf(draft.categories)?.key ?? null) || (!d.uri && !!draft.categories?.length) ? withArt(draft.categories, art) : null,
        scope, instance: d.instance, moveTo: moveTo !== draft.calendar ? moveTo : undefined,
        // Teilnehmer nur bei eigenen Terminen; null laesst sie unveraendert
        attendees: foreign || readOnly ? null : people.map(parseAddress).filter(a => a.email.includes('@')),
        account: account ?? defaultAccount(accounts)?.id, notify: notifyPeople,
      }) as { invited?: number; cancelled?: number; error?: string }
      if (r?.error) notify(r.error, undefined, 'warning')
      else if (r?.invited || r?.cancelled) notify(r.invited ? t('Einladung an {n} Teilnehmer im Postausgang', { n: r.invited }) : t('Absage an {n} Teilnehmer im Postausgang', { n: r.cancelled ?? 0 }))
      onClose(true)
    } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const remove = async () => {
    if (!d.uri || draft.calendar == null) return
    let scope: 'series' | 'instance' = 'series'
    if (d.recurring) {
      const r = await askScope(t('Termin löschen'))
      if (!r) return
      scope = r
    // Ohne Teilnehmer keine Rückfrage: danach gibt es „Rückgängig“
    } else if (hadPeople && !foreign && !await askConfirm('', t('Termin löschen? Die Teilnehmer bekommen eine Absage.'), t('Löschen'))) return
    try {
      const uri = d.uri, calendar = draft.calendar
      const r = await api.del(deletePath(calendar, uri, deleteTarget({ recurring: d.recurring, recurrenceId: d.instance }, scope))) as { cancelled?: number; undo?: string } | undefined
      if (r?.cancelled) notify(t('Absage an {n} Teilnehmer im Postausgang', { n: r.cancelled }))
      else if (r?.undo) undoable(t('Termin gelöscht'), () => restoreEvent(calendar, uri, r.undo!))
      onClose(true)
    } catch (e) { fail(e) }
  }

  const setStart = (v: string) => {
    const start = d.allDay ? new Date(v + 'T00:00') : new Date(v)
    if (isNaN(start.getTime())) return
    const rRule = d.uri && d.recurring ? ruleAt(d.rRule, d.start, start) : d.rRule
    if (d.allDay) {
      // Dauer in Kalendertagen mitnehmen
      const days = Math.max(dayNumber(d.end) - dayNumber(d.start), 0)
      set({ start, rRule, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + days) })
      return
    }
    const len = d.end.getTime() - d.start.getTime()
    set({ start, rRule, end: new Date(start.getTime() + Math.max(len, 0)) })
  }
  const setEnd = (v: string) => {
    const day = new Date(v + 'T00:00')
    // Ganztägig: das Feld zeigt den letzten Tag, gespeichert wird wie überall der Tag danach
    const end = d.allDay ? new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1) : new Date(v)
    if (!isNaN(end.getTime())) set({ end })
  }
  const endShown = d.allDay ? lastDay(d.start, d.end) : d.end
  // Ende vor Beginn: am Feld zeigen und nicht speichern, statt still zu ändern
  const endBefore = d.allDay ? dayNumber(endShown) < dayNumber(d.start) : d.end.getTime() < d.start.getTime()
  // Langer Kalendername: im Feld gekürzt, ganz im Tooltip
  const calLabel = (c => c?.owner ? t('{name} (von {owner})', { name: c.name, owner: c.owner }) : c?.name ?? '')(calendars.find(c => c.id === moveTo))

  // Etwas eingegeben: Klick daneben, Esc oder Zurück fragen nach, statt alles zu verwerfen
  const [initial] = useState(() => JSON.stringify({ d: draft, people, art, moveTo: draft.calendar, rems, useDefault }))
  const dirty = (!readOnly || remindOnly) && JSON.stringify({ d, people, art, moveTo, rems, useDefault }) !== initial
  const askClose = async () => {
    if (!dirty || await askConfirm('', t('Eingaben verwerfen?'), t('Verwerfen'))) onClose(false)
  }
  // Anderer Bereich gewählt (Kopfzeile, Tastenkürzel): Dialog schließen statt über der neuen Seite stehen zu lassen.
  // Mit Eingaben erst nachfragen; abgelehnt geht es zurück in den Bereich des Dialogs.
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const areaOf = (h: string) => h.replace(/^#\/?/, '').split('/')[0]
    const area = areaOf(location.hash)
    const onHash = async () => {
      if (areaOf(location.hash) === area) return
      if (!dirtyRef.current || await askConfirm('', t('Eingaben verwerfen?'), t('Verwerfen'))) closeRef.current(false)
      else history.back()
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <Dialog open onOpenChange={(_, x) => { if (!x.open) askClose() }}>
      <DialogSurface style={{ maxWidth: 640 }}>
        <DialogBody>
          <DialogTitle action={mailLink ? <Button appearance="primary" icon={<Mail20Regular />} onClick={() => { onClose(false); location.hash = mailLink }}>{t('Mail öffnen')}</Button> : undefined}>
            {d.uri ? t('Termin') : t('Neuer Termin')}
          </DialogTitle>
          <DialogContent style={tabs ? { minHeight: 380 } : undefined}>
            {tabs && <TabList selectedValue={tab} onTabSelect={(_, v) => setTab(v.value as typeof tab)} style={{ marginBottom: 8 }}>
              <Tab value="main">{t('Termin')}</Tab>
              {(!(foreign || readOnly) || hadPeople) && <Tab value="people">{people.length ? `${t('Teilnehmer')} (${people.length})` : t('Teilnehmer')}</Tab>}
              <Tab value="more">{t('Mehr')}</Tab>
              {remindOn && <Tab value="remind">{useDefault || !rems.length ? t('Erinnerung') : `${t('Erinnerung')} (${rems.length})`}</Tab>}
            </TabList>}
            {remindOnly && <Text size={200} block style={{ color: 'var(--colorNeutralForeground3)', marginBottom: 8 }}>{personal ? t('Nur lesbar – nur deine eigenen Erinnerungen lassen sich ändern.') : t('Abonniert – nur die Erinnerungen lassen sich ändern.')}</Text>}
            <form className={s.grid} onSubmit={e => { e.preventDefault(); if (!endBefore) save() }}>
              {shows('main') && <>
              <Field label={t('Titel')} className={s.full}>
                <Input value={d.title} onChange={(_, v) => typeTitle(v.value)} autoFocus placeholder={d.uri ? undefined : t('z. B. „Zahnarzt morgen 15 Uhr“')} />
                {nl && !nlOff && !d.uri && <DateHint nd={nl} onIgnore={() => { setNlOff(true); set({ ...orig }) }} />}
              </Field>
              <Field label={t('Ort')} className={s.full}><Input value={d.location ?? ''} onChange={(_, v) => set({ location: v.value })} /></Field>
              </>}
              {shows('more') && <Field label={t('Art')}>
                <Dropdown disabled={readOnly} value={(() => { const a = arts.find(x => x.key === art); return a ? a.icon + ' ' + artName(a) : t('Ohne Art') })()} selectedOptions={[art ?? '']}
                  onOptionSelect={(_, v) => { setArtTouched(true); setArt(v.optionValue || null) }}>
                  <Option value="" text={t('Ohne Art')}>{t('Ohne Art')}</Option>
                  {arts.map(a => <Option key={a.key} value={a.key} text={a.icon + ' ' + artName(a)}>{a.icon + ' ' + artName(a)}</Option>)}
                </Dropdown>
              </Field>}
              {!shows('people') ? null : foreign || readOnly ? (hadPeople && (
                <Field label={t('Teilnehmer')} className={s.full}>
                  <div className={s.people}>
                    {draft.organizer && <span>{t('Organisator: {who}', { who: draft.organizer })}</span>}
                    {(draft.attendees ?? []).map(a => (
                      <span key={a.email} title={a.email}><span className={s.dot} style={{ backgroundColor: statusColor(a.status) }} />{a.name || a.email} · {statusLabel(a.status)}</span>
                    ))}
                  </div>
                </Field>
              )) : <>
                <Field label={t('Teilnehmer einladen')} className={s.full} hint={people.length ? undefined : t('Namen oder Adressen – Benutzer dieses dmOffice lädt Pukki im Chat ein, alle anderen bekommen die Einladung per Mail.')}>
                  <div className={s.addresses}><AddressInput value={people} onChange={setPeople} people fieldName={t('Teilnehmer einladen')} /></div>
                </Field>
                {(draft.attendees ?? []).some(a => !mine.includes(a.email.toLowerCase())) && (
                  <div className={mergeClasses(s.full, s.people)}>
                    {(draft.attendees ?? []).filter(a => !mine.includes(a.email.toLowerCase())).map(a => (
                      <span key={a.email} title={a.email}><span className={s.dot} style={{ backgroundColor: statusColor(a.status) }} />{a.name || a.email} · {statusLabel(a.status)}</span>
                    ))}
                  </div>
                )}
                {(people.length > 0 || hadPeople) && accounts.length === 0 && (
                  <span className={mergeClasses(s.full, s.people)}>{t('Ohne Mailkonto erfahren nur Benutzer dieses dmOffice von der Einladung – Adressen außerhalb werden gespeichert, aber nicht benachrichtigt.')}</span>
                )}
                {(people.length > 0 || hadPeople) && accounts.length > 0 && <>
                  {accounts.length > 1 && !draft.organizer && (
                    <Field label={t('Einladen als')}>
                      <Dropdown value={(accounts.find(a => a.id === account) ?? defaultAccount(accounts))?.email ?? ''} selectedOptions={[account ?? defaultAccount(accounts)?.id ?? '']}
                        onOptionSelect={(_, v) => setAccount(v.optionValue)}>
                        {accounts.map(a => <Option key={a.id} value={a.id}>{a.email}</Option>)}
                      </Dropdown>
                    </Field>
                  )}
                  <Switch className={accounts.length > 1 && !draft.organizer ? undefined : s.full} checked={notifyPeople} onChange={(_, v) => setNotifyPeople(v.checked)}
                    label={d.uri ? t('Teilnehmer über die Änderung informieren') : t('Einladung per Mail senden')} />
                </>}
              </>}
              {shows('main') && <>
              <Field label={t('Beginn')}>
                <Input type={d.allDay ? 'date' : 'datetime-local'} value={d.allDay ? localDate(d.start) : localDateTime(d.start)} onChange={(_, v) => setStart(v.value)} />
              </Field>
              <Field label={t('Ende')} validationState={endBefore ? 'error' : 'none'} validationMessage={endBefore ? t('Das Ende liegt vor dem Beginn.') : undefined}>
                <Input type={d.allDay ? 'date' : 'datetime-local'} value={d.allDay ? localDate(endShown) : localDateTime(d.end)} onChange={(_, v) => setEnd(v.value)} />
              </Field>
              <Switch label={t('Ganztägig')} checked={d.allDay} onChange={(_, v) => set({ allDay: v.checked, ...(v.checked ? {} : { end: new Date(d.start.getTime() + 3600000) }) })} />
              </>}
              {shows('more') && <>
              <Switch label={t('Für andere als beschäftigt anzeigen')} checked={d.busy} onChange={(_, v) => set({ busy: v.checked })} />
              <Field label={t('Wiederholen')}>
                <Dropdown value={custom ? t('Eigene Regel (bleibt)') : options.find(o => o.value === d.rRule)?.label ?? ''} selectedOptions={[d.rRule]}
                  onOptionSelect={(_, v) => set({ rRule: v.optionValue ?? '' })}>
                  {custom && <Option value={d.rRule}>{t('Eigene Regel (bleibt)')}</Option>}
                  {options.map(o => <Option key={o.value} value={o.value}>{o.label}</Option>)}
                </Dropdown>
              </Field>
              {!remindOn && <Field label={t('Erinnerung')}>
                <Dropdown value={reminders.find(r => r.value === (d.reminder == null ? '' : String(d.reminder)))?.label ?? (d.reminder === 1 ? t('1 Minute vorher') : t('{n} Minuten vorher', { n: d.reminder ?? 0 }))}
                  selectedOptions={[d.reminder == null ? '' : String(d.reminder)]}
                  onOptionSelect={(_, v) => set({ reminder: v.optionValue ? Number(v.optionValue) : null })}>
                  {reminders.map(r => <Option key={r.value} value={r.value}>{r.label}</Option>)}
                </Dropdown>
              </Field>}
              </>}
              {remindOn && (!tabs || tab === 'remind') && <Field label={t('Erinnerungen')} className={s.full}
                hint={personal ? t('Gelten nur für dich; der Termin selbst bleibt unverändert.') : remindOnly ? t('Ersetzen die Erinnerungen des Anbieters; der Termin selbst bleibt unverändert.') : undefined}>
                <FieldGroup style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {personal && <Switch checked={useDefault} onChange={(_, v) => setUseDefault(v.checked)}
                    label={t('Wie beim Besitzer: {what}', { what: ownerText })} />}
                  {calDefault && !personal && <Switch checked={useDefault} disabled={readOnly && !remindOnly} onChange={(_, v) => setUseDefault(v.checked)}
                    label={t('Standard des Kalenders: {what}', { what: defaultText(calDefault, d.title, d.allDay, ownLists) })} />}
                  {useDefault && calDefault && !personal && d.allDay && <RemindHints lists={[calDefault.reminders, ...calDefault.rules.map(r => r.reminders)]} allDay />}
                  {!useDefault && <ReminderList value={rems} onChange={setRems} allDay={d.allDay} taskLists={ownLists} disabled={readOnly && !remindOnly} />}
                </FieldGroup>
              </Field>}
              {shows('main') && <Field label={t('Kalender')} className={s.full}>
                {featureOn('filterpick') ? <FilterSelect value={String(moveTo)} style={{ minWidth: 0, maxWidth: '100%' }} onChange={v => setMoveTo(Number(v))}
                  items={homes.map(c => ({ id: String(c.id), label: c.owner ? t('{name} (von {owner})', { name: c.name, owner: c.owner }) : c.name }))} /> :
                <Dropdown value={calLabel} selectedOptions={[String(moveTo)]} title={calLabel} style={{ minWidth: 0, maxWidth: '100%' }}
                  button={{ children: <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{calLabel}</span> }}
                  onOptionSelect={(_, v) => setMoveTo(Number(v.optionValue))}>
                  {homes.map(c => <Option key={c.id} value={String(c.id)}>{c.owner ? t('{name} (von {owner})', { name: c.name, owner: c.owner }) : c.name}</Option>)}
                </Dropdown>}
              </Field>}
              {shows('more') && <Field label={t('Beschreibung')} className={s.full}>
                <Textarea value={shownDescription} onChange={(_, v) => setDescription(v.value)} rows={5} resize="vertical" />
              </Field>}
              <button type="submit" hidden />
            </form>
          </DialogContent>
          <DialogActions>
            {readOnly && !remindOnly && <span style={{ marginRight: 'auto', color: 'var(--colorNeutralForeground3)' }}>{sharedRO ? home && isTeams(home) ? t('Du kannst diesen Termin nur ansehen.') : t('Der Besitzer hat diesen Kalender nur zum Lesen mit dir geteilt.') : t('Aus einem abonnierten Kalender – nur lesbar.')}</span>}
            {d.uri && mayDrop && <Button onClick={remove} style={{ marginRight: 'auto' }}>{t('Löschen')}</Button>}
            <Button onClick={() => onClose(false)}>{readOnly && !remindOnly ? t('Schließen') : t('Abbrechen')}</Button>
            {/* disabledFocusable: der Fokus bleibt im Dialog, Esc wirkt auch nach einem gescheiterten Speichern */}
            {(!readOnly || remindOnly) && <Button appearance="primary" onClick={() => { if (!busy && !endBefore) save() }} disabledFocusable={busy || endBefore}>{t('Speichern')}</Button>}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

/** „Rückgängig“ nach dem Löschen: legt den Stand von vorher wieder an; offene Kalender laden neu. */
export const EVENT_RESTORED = 'dmoffice:event-restored'
export async function restoreEvent(calendar: number, uri: string, data: string) {
  await api.post(`/api/pim/events/${calendar}/${encodeURIComponent(uri)}/restore`, { data })
  window.dispatchEvent(new Event(EVENT_RESTORED))
}

/** Bei Serien: nur dieses Vorkommen oder alle? Null: abgebrochen. */
export function askScope(title: string): Promise<'series' | 'instance' | null> {
  return new Promise(resolve => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (r: 'series' | 'instance' | null) => { root.unmount(); host.remove(); resolve(r) }
    const dark = storedTheme() === 'dark' || (storedTheme() === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    root.render(
      <FluentProvider theme={activeTheme(dark)}>
        <Dialog open onOpenChange={(_, x) => !x.open && done(null)}>
          <DialogSurface style={{ maxWidth: 420 }}>
            <DialogBody>
              <DialogTitle>{title}</DialogTitle>
              <DialogContent>{t('Der Termin gehört zu einer Serie.')}</DialogContent>
              <DialogActions>
                <Button onClick={() => done(null)}>{t('Abbrechen')}</Button>
                <Button onClick={() => done('instance')}>{t('Nur diesen')}</Button>
                <Button appearance="primary" onClick={() => done('series')}>{t('Ganze Serie')}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      </FluentProvider>,
    )
  })
}
