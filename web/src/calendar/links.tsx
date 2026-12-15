import { Menu, MenuItem, MenuList, MenuPopover, MenuTrigger } from '@fluentui/react-components'
import { CalendarAdd20Regular, CalendarArrowRight20Regular, Link20Regular, Location20Regular, Mail20Regular, Note20Regular, SquareArrowForward20Regular, TaskListAdd20Regular } from '@fluentui/react-icons'
import { Attendee, CalEvent, Task } from '../api'
import { locale, t } from '../i18n'
import { fmtTime } from '../shell/hooks'
import { goPim, textToHtml, writeMail } from '../shell/pimLinks'

/** Bausteine der verknüpfenden Kontextmenüs in Kalender und Aufgaben (Kennung pimmenus). */

/** Verweis eines Termins aus einer Mail auf die Mail (SmartMail): eigene Zeile „Mail: #/mail/open/<konto>/<message-id>“,
 *  von Hand eingetragen auch mit voller Adresse davor. Gruppe 1: wie geschrieben, Gruppe 2: der Sprung in dmOffice. */
export const MAIL_LINE = /^[ \t]*Mail:[ \t]*(\S*?(#\/mail\/open\/\S+))[ \t]*$/m

const isoDay = (d: Date) => d.toLocaleDateString('sv-SE')
/** Tag einer Fälligkeit: reines Datum oder Zeitpunkt, immer als lokaler Tag */
export const dueDate = (due: string) => /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(due + 'T00:00') : new Date(due)
export const showDay = (d: Date) => { location.hash = '#/calendar/' + isoDay(d) }

/** Zeitraum in einer Zeile; ganztägige Termine enden am Tag nach dem letzten */
export function eventWhen(start: Date, end: Date, allDay: boolean): string {
  const day = (d: Date) => d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
  if (allDay) {
    const last = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1)
    return last > start ? `${day(start)} – ${day(last)}` : day(start)
  }
  return isoDay(start) === isoDay(end) ? `${day(start)}, ${fmtTime(start)} – ${fmtTime(end)}` : `${day(start)}, ${fmtTime(start)} – ${day(end)}, ${fmtTime(end)}`
}

/** Zeit, Ort, Teilnehmer und Beschreibung als Text für E-Mail, Aufgabe und Notiz */
export function eventText(e: CalEvent, start: Date, end: Date, people: Attendee[] = []): string {
  const description = (e.description ?? '').replace(MAIL_LINE, '').trim()
  return [
    t('Termin: {when}', { when: eventWhen(start, end, e.allDay) }),
    e.location && t('Ort: {place}', { place: e.location }),
    people.length > 0 && t('Teilnehmer: {names}', { names: people.map(a => a.name || a.email).join(', ') }),
    description && '\n' + description,
  ].filter(Boolean).join('\n')
}

/** Neuer Termin für eine Aufgabe: zur Uhrzeit der Fälligkeit, ohne Uhrzeit um 9 Uhr an dem Tag; Vergangenes bekommt keinen Beginn */
export function planTask(x: Pick<Task, 'title' | 'description' | 'due' | 'dueAllDay'>) {
  let start: Date | undefined
  if (x.due) {
    start = dueDate(x.due)
    if (x.dueAllDay) start.setHours(9, 0, 0, 0)
    if (start.getTime() < Date.now()) start = undefined
  }
  goPim('event', { title: x.title, description: x.description ?? '', start })
}

const taskText = (x: Task) => [x.due && t('Fällig: {date}', { date: dueDate(x.due).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) }), x.description?.trim()].filter(Boolean).join('\n')

/** Untermenü „Daraus erstellen“; close: das Kontextmenü schließen (Untermenüs schließen es nicht von selbst) */
function CreateFrom({ close, onEvent, eventLabel, onMail, onTask, onNote }: {
  close: () => void; onEvent?: () => void; eventLabel?: string; onMail?: () => void; onTask?: () => void; onNote?: () => void
}) {
  const item = (f: (() => void) | undefined, icon: JSX.Element, label: string) => f && <MenuItem icon={icon} onClick={() => { close(); f() }}>{label}</MenuItem>
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><MenuItem icon={<SquareArrowForward20Regular />}>{t('Daraus erstellen')}</MenuItem></MenuTrigger>
      <MenuPopover><MenuList>
        {item(onMail, <Mail20Regular />, t('E-Mail'))}
        {item(onEvent, eventLabel ? <CalendarArrowRight20Regular /> : <CalendarAdd20Regular />, eventLabel ?? t('Termin'))}
        {item(onTask, <TaskListAdd20Regular />, t('Aufgabe'))}
        {item(onNote, <Note20Regular />, t('Notiz'))}
      </MenuList></MenuPopover>
    </Menu>
  )
}

/** Aufgabe: Termin, E-Mail oder Notiz daraus */
export const TaskCreate = ({ task, hasMail, close }: { task: Task; hasMail: boolean; close: () => void }) => (
  <CreateFrom close={close} onEvent={() => planTask(task)}
    onMail={hasMail ? () => writeMail([], task.title, textToHtml([task.title, taskText(task)].filter(Boolean).join('\n'))) : undefined}
    onNote={() => goPim('note', { title: task.title, html: textToHtml(taskText(task)) })} />
)

/** Mehrere Aufgaben oder eine ganze Liste per E-Mail */
export const mailTasks = (subject: string, list: Task[]) =>
  writeMail([], subject, textToHtml(list.map(x => '– ' + x.title + (x.due ? ` (${t('Fällig: {date}', { date: dueDate(x.due).toLocaleDateString(locale) })})` : '')).join('\n')))

/** Termin: E-Mail, Folgetermin, Aufgabe oder Notiz daraus. people: Teilnehmer ohne mich */
export function EventCreate({ e, start, end, people, hasMail, close, onFollowUp }: {
  e: CalEvent; start: Date; end: Date; people: Attendee[]; hasMail: boolean; close: () => void; onFollowUp: () => void
}) {
  const title = e.title || t('Termin')
  const text = () => eventText(e, start, end, people)
  return <CreateFrom close={close} eventLabel={t('Folgetermin')} onEvent={onFollowUp}
    onMail={hasMail ? () => writeMail([], title, textToHtml(title + '\n' + text())) : undefined}
    // Fällig am Tag des Termins, solange er noch bevorsteht
    onTask={() => goPim('task', { title, description: text(), ...(isoDay(start) >= isoDay(new Date()) ? { due: isoDay(start), dueAllDay: true } : {}) })}
    onNote={() => goPim('note', { title, html: textToHtml(text()) })} />
}

/** Ort eines Termins: Adresse im Netz öffnen oder den Ort auf der Karte suchen */
export function PlaceItem({ place }: { place: string }) {
  const url = place.match(/https?:\/\/\S+/)?.[0]
  const open = (u: string) => window.open(u, '_blank', 'noopener')
  return url ? <MenuItem icon={<Link20Regular />} onClick={() => open(url)}>{t('Link öffnen')}</MenuItem>
    : <MenuItem icon={<Location20Regular />} onClick={() => open('https://www.openstreetmap.org/search?query=' + encodeURIComponent(place))}>{t('Ort auf der Karte anzeigen')}</MenuItem>
}
