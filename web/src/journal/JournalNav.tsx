// Kennung journalnav (2.3): linke Spalte des Tagebuchs wie in Dokumente und Notizen – Tagebücher (eigene, geteilte, Tresor),
// gespeicherte Suchen und Filterlisten (Tags, Stimmung, Orte) mit Anzahl. Der Zustand (gewähltes Tagebuch, Filter)
// liegt in JournalView; gespeicherte Suchen je Benutzer in den Oberflächen-Einstellungen (prefs.journalSearches).
import { Button, MenuItem, mergeClasses, tokens } from '@fluentui/react-components'
import {
  Add20Regular, Book20Regular, Delete20Regular, Location20Regular, LockClosed20Regular, LockOpen20Regular, MoreHorizontal20Regular,
  People20Regular, Rename20Regular, Search20Regular, Tag20Regular,
} from '@fluentui/react-icons'
import { useState } from 'react'
import { t } from '../i18n'
import { usePrefs } from '../prefs'
import { ContextMenu, askConfirm, askText, useContextMenu } from '../shell/context'
import { SidePane } from '../shell/mobile'
import { pressable, useNavStyles } from '../shell/nav'
import { OPEN_COLOR } from '../tresor/tresor'
import { Facets, Journal, MOODS, SavedSearch } from './api'

/** Bezeichnung der Stimmung 1–5 für die Filterliste */
export const moodName = (m: number) => [t('Sehr schlecht'), t('Schlecht'), t('Neutral'), t('Gut'), t('Sehr gut')][m - 1] ?? ''

/** Die aktuellen Filter der Ansicht (ohne Tag aus dem Kalender) */
export interface NavFilter { journal: number | null; q: string; tag: string | null; mood: number | null; place: string | null }

const same = (s: SavedSearch, f: NavFilter) =>
  (s.journal ?? null) === f.journal && (s.q ?? '') === f.q.trim() && (s.tag ?? null) === f.tag && (s.mood ?? null) === f.mood && (s.place ?? null) === f.place

/** Gespeicherte Suchen: Liste, anlegen, umbenennen, löschen (je Benutzer, auf jedem Gerät gleich) */
export function useSavedSearches() {
  const { prefs, update } = usePrefs()
  const list = prefs.journalSearches ?? []
  const save = async (f: NavFilter) => {
    const name = (await askText(t('Suche speichern'), f.q.trim() || (f.tag ? '#' + f.tag : f.place ?? (f.mood ? moodName(f.mood) : '')), t('Name der Suche'), t('Speichern')))?.trim()
    if (!name) return
    const s: SavedSearch = { id: crypto.randomUUID?.() ?? String(Date.now()), name }
    if (f.journal != null) s.journal = f.journal
    if (f.q.trim()) s.q = f.q.trim()
    if (f.tag) s.tag = f.tag
    if (f.mood) s.mood = f.mood
    if (f.place) s.place = f.place
    update({ journalSearches: [...list, s] })
  }
  const rename = async (s: SavedSearch) => {
    const name = (await askText(t('Suche umbenennen'), s.name, t('Name der Suche'), t('Umbenennen')))?.trim()
    if (name && name !== s.name) update({ journalSearches: list.map(x => x.id === s.id ? { ...x, name } : x) })
  }
  const remove = async (s: SavedSearch) => {
    if (!await askConfirm('', t('Die gespeicherte Suche „{name}“ löschen? Die Einträge bleiben erhalten.', { name: s.name }), t('Löschen'))) return
    update({ journalSearches: list.filter(x => x.id !== s.id) })
  }
  return { list, save, rename, remove }
}

const LIMIT = 10

export function JournalNav({ open, onClose, className, journals, tresor, filter, facets, onJournal, onOpenTresor, onNewInTresor, journalMenu,
  onTag, onMood, onPlace, onSearch }: {
  open: boolean; onClose: () => void; className?: string
  journals: Journal[] | null
  tresor: { exists: boolean; open: boolean } | null
  filter: NavFilter
  facets: Facets | null
  onJournal: (id: number | null) => void
  onOpenTresor: () => void; onNewInTresor?: () => void
  /** Kontextmenü eines Tagebuchs: dieselben Aktionen wie im Menüband */
  journalMenu: (j: Journal) => React.ReactNode
  onTag: (tag: string) => void; onMood: (mood: number) => void; onPlace: (place: string) => void
  /** Gespeicherte Suche anwenden; null: Filter zurücksetzen (zweiter Klick auf die aktive) */
  onSearch: (s: SavedSearch | null) => void
}) {
  const nv = useNavStyles()
  const searches = useSavedSearches()
  const jMenu = useContextMenu<Journal>()
  const sMenu = useContextMenu<SavedSearch>()
  const [allTags, setAllTags] = useState(false)
  const [allPlaces, setAllPlaces] = useState(false)

  const row = (key: string, active: boolean, icon: React.ReactNode, label: string, count: number | null | undefined, onClick: () => void,
    menu?: (e: React.MouseEvent) => void) => (
    <div key={key} className={mergeClasses(nv.row, active && nv.active)} onClick={onClick} onContextMenu={menu} {...pressable(onClick)} aria-current={active || undefined}>
      {icon}
      <span className={nv.name} title={label}>{label}</span>
      {menu && <Button className="dm-more" appearance="transparent" size="small" icon={<MoreHorizontal20Regular />} aria-label={t('Weitere Aktionen')}
        onClick={e => { e.stopPropagation(); menu(e) }} />}
      {count != null && <span className={nv.count}>{count}</span>}
    </div>
  )
  const more = (all: boolean, set: (v: boolean) => void, n: number) => n > LIMIT && (
    <Button appearance="transparent" size="small" style={{ justifyContent: 'flex-start', paddingLeft: 36, color: tokens.colorNeutralForeground3, flexShrink: 0 }}
      onClick={() => set(!all)}>{all ? t('Weniger anzeigen') : t('Alle {n} anzeigen', { n })}</Button>
  )

  const open_ = (journals ?? []).filter(j => !j.tresor)
  const inVault = (journals ?? []).filter(j => j.tresor)
  const total = open_.reduce((n, j) => n + j.count, 0)
  const tags = facets?.tags ?? [], moods = facets?.moods ?? [], places = facets?.places ?? []
  const activeSearch = searches.list.find(s => same(s, filter))

  return (
    <SidePane as="aside" className={mergeClasses(className, nv.pane)} open={open} onClose={onClose} width={{ key: 'journal.side', def: 240 }}>
      <div className={mergeClasses(nv.section, nv.first)}>{t('Tagebücher')}</div>
      {row('all', filter.journal == null, <Book20Regular />, t('Alle Tagebücher'), total || null, () => onJournal(null))}
      {open_.map(j => row('j' + j.id, filter.journal === j.id, j.owner ? <People20Regular /> : <Book20Regular style={j.color ? { color: j.color } : undefined} />,
        j.owner ? `${j.name} (${j.owner})` : j.name, j.count || null, () => onJournal(j.id), e => jMenu.open(e, j)))}
      {tresor?.exists && (!tresor.open || inVault.length > 0) && <>
        <div className={nv.section}>{t('Tresor')}</div>
        {tresor.open
          ? inVault.map(j => row('j' + j.id, filter.journal === j.id, <LockOpen20Regular style={{ color: OPEN_COLOR }} />, j.name, j.count || null,
              () => onJournal(j.id), e => jMenu.open(e, j)))
          : <>
            {row('open-tresor', false, <LockClosed20Regular />, t('Tresor entsperren …'), null, onOpenTresor)}
            {onNewInTresor && row('new-tresor', false, <Add20Regular />, t('Neuer Eintrag im Tresor …'), null, onNewInTresor)}
          </>}
      </>}

      {searches.list.length > 0 && <>
        <div className={nv.section}>{t('Gespeicherte Suchen')}</div>
        {searches.list.map(s => row('s' + s.id, s === activeSearch, <Search20Regular />, s.name, null,
          () => onSearch(s === activeSearch ? null : s), e => sMenu.open(e, s)))}
      </>}

      {tags.length > 0 && <>
        <div className={nv.section}>{t('Tags')}</div>
        {(allTags ? tags : tags.slice(0, LIMIT)).map(x => row('t' + x.tag, filter.tag?.toLowerCase() === x.tag.toLowerCase(), <Tag20Regular />, x.tag, x.count, () => onTag(x.tag)))}
        {more(allTags, setAllTags, tags.length)}
      </>}
      {moods.length > 0 && <>
        <div className={nv.section}>{t('Stimmung')}</div>
        {moods.map(x => row('m' + x.mood, filter.mood === x.mood,
          <span style={{ width: 20, textAlign: 'center', fontSize: 16, lineHeight: 1 }} aria-hidden>{MOODS.find(m => m.value === x.mood)?.emoji}</span>,
          moodName(x.mood), x.count, () => onMood(x.mood)))}
      </>}
      {places.length > 0 && <>
        <div className={nv.section}>{t('Orte')}</div>
        {(allPlaces ? places : places.slice(0, LIMIT)).map(x => row('p' + x.place, filter.place?.toLowerCase() === x.place.toLowerCase(), <Location20Regular />, x.place, x.count, () => onPlace(x.place)))}
        {more(allPlaces, setAllPlaces, places.length)}
      </>}

      <ContextMenu at={jMenu.ctx?.at} onClose={jMenu.close}>{jMenu.ctx && journalMenu(jMenu.ctx.data)}</ContextMenu>
      <ContextMenu at={sMenu.ctx?.at} onClose={sMenu.close}>
        {sMenu.ctx && (s => <>
          <MenuItem icon={<Rename20Regular />} onClick={() => searches.rename(s)}>{t('Umbenennen …')}</MenuItem>
          <MenuItem icon={<Delete20Regular />} onClick={() => searches.remove(s)}>{t('Löschen')}</MenuItem>
        </>)(sMenu.ctx.data)}
      </ContextMenu>
    </SidePane>
  )
}
