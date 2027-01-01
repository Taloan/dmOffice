// Querverbindungen der Tabelle (dmtable): „Als Tabelle öffnen“, „In Tabelle übernehmen“ und der Weg zurück zum Original.
// Klein gehalten, weil viele Bereiche es einbinden; Dialoge und Aufbau der Tabellen werden erst bei Bedarf geladen.
import { lazy, Suspense, useSyncExternalStore } from 'react'
import { featureOn } from '../../api'
import type { Link, Table } from '../table'
import type { SheetSpec } from './build'

/** Zeitraum, beide Tage eingeschlossen (yyyy-MM-dd) */
export interface DayRange { from: string; to: string }
/** vault: Die Daten stammen aus dem Tresor; gespeichert wird dort, außerhalb nur nach Rückfrage. summary: Zeilen fassen zusammen und haben kein einzelnes
 * Original. range: Der Benutzer wählt vorher den Zeitraum; build bekommt ihn. */
export interface TableRequest { name: string; vault?: boolean; summary?: boolean; range?: DayRange; build: (range: DayRange) => Table | Promise<Table> }
/** Wert aus einem Rahmen im Dokument. page ab 1, box in Anteilen der Seite */
export interface CollectRequest { doc: number; title: string; date: string | null; partner: string; text: string; vault: boolean; page: number; box: NonNullable<Link['box']> }
export type Request = { t: 'table'; r: TableRequest } | { t: 'collect'; r: CollectRequest } | { t: 'link'; l: Link; from?: string }

/** Tabellen liegen in der Dateiablage: Ohne sie (dmOffice Desktop) gibt es kein Ziel. */
export const tableSourcesOn = () => featureOn('dmtable') && featureOn('filearea')

let current: { n: number; q: Request } | null = null, n = 0
const subs = new Set<() => void>()
const set = (q: Request | null) => { current = q && { n: ++n, q }; subs.forEach(f => f()) }

export const openAsTable = (r: TableRequest) => set({ t: 'table', r })
/** Für Plugins: Spalten und Zeilen statt einer fertigen Tabelle. */
export const openRowsAsTable = <R,>(spec: SheetSpec<R>) => openAsTable({ name: spec.name, build: async () => { const b = await import('./build'); return b.tableOf(b.buildSheet(spec)) } })
export const addToTable = (r: CollectRequest) => set({ t: 'collect', r })
/** Original einer verknüpften Zelle öffnen. Prüft vorher, ob es noch da und für diesen Benutzer erreichbar ist. from: Pfad der Tabelle, damit „Zurück“ im Browser wieder dorthin führt. */
export const openLink = (l: Link, from?: string) => set({ t: 'link', l, from })

/** Adresse einer Tabelle im Editor der Dateiablage */
export const fileHash = (path: string) => '#/files/:office/' + path.split('/').map(encodeURIComponent).join('/')
/** Neu angelegte oder vorhandene Tabelle aus einem anderen Bereich öffnen. dmOrigin: Beim Schließen führt ein Schritt zurück wieder dorthin. */
export const openTableFile = (path: string) => {
  const oldURL = location.href
  history.pushState({ dmOrigin: 1 }, '', fileHash(path))
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }))
}

/** Sprung aus einer Tabelle zum Original: path der Tabelle, hash des Ziels, len die Länge des Verlaufs nach dem Sprung */
export interface Return { path: string; hash: string; len: number }
let ret: Return | null = null
const retSubs = new Set<() => void>()
export const setReturn = (r: Return | null) => { ret = r; retSubs.forEach(f => f()) }
const ReturnBar = lazy(() => import('./ReturnBar'))
const clearReturn = () => setReturn(null)

const Dialogs = lazy(() => import('./SourceDialogs'))
/** Einmal im Programm eingehängt (App.tsx). */
export function TableSources() {
  const c = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => current)
  const r = useSyncExternalStore(f => { retSubs.add(f); return () => { retSubs.delete(f) } }, () => ret)
  return <>
    {c && <Suspense fallback={null}><Dialogs key={c.n} request={c.q} onClose={() => { if (current === c) set(null) }} /></Suspense>}
    {r && <Suspense fallback={null}><ReturnBar key={r.hash + r.len} r={r} onDone={clearReturn} /></Suspense>}
  </>
}
