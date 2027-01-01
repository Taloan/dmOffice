// Umwandeln ohne die Oberfläche anzuhalten. Der Code dafür (worker.ts) wird erst beim Aufruf geladen.
import { featureOn } from '../../api' // [feature:cellformat]
import type { Lang } from '../formula.ts'
import type { Table } from '../table.ts'
import { tableFormat } from '../tabMode.ts' // [feature:tableformat]
import { type Note, SheetError, type SheetErrorCode } from './notes.ts'

// [feature:odf]
export type OdsJob = { k: 'ods'; table: Table }
// [feature:odf:else]
// export type OdsJob = never
// [/feature:odf]
// [feature:xlsxprint]
export type Job = OdsJob | { k: 'import'; name: string; data: Uint8Array; lang: Lang; print?: boolean } | { k: 'xlsx'; table: Table } | { k: 'csv'; table: Table; sheet: string; lang: Lang }
// [feature:xlsxprint:else]
// export type Job = OdsJob | { k: 'import'; name: string; data: Uint8Array; lang: Lang } | { k: 'xlsx'; table: Table } | { k: 'csv'; table: Table; sheet: string; lang: Lang }
// [/feature:xlsxprint]
export function sheetJob(job: Extract<Job, { k: 'import' }>, stop?: AbortSignal): Promise<{ table: Table; notes: Note[] }>
export function sheetJob(job: Exclude<Job, { k: 'import' }>, stop?: AbortSignal): Promise<{ data: Uint8Array; notes: Note[] }>
export function sheetJob(job: Job, stop?: AbortSignal): Promise<unknown> {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'dmoffice-table' })
    const end = (fn: () => void) => { w.terminate(); stop?.removeEventListener('abort', off); fn() }, off = () => end(() => fail(new DOMException('', 'AbortError')))
    stop?.addEventListener('abort', off)
    w.onmessage = e => end(() => e.data.ok ? ok(e.data.ok) : fail(new SheetError(e.data.code as SheetErrorCode)))
    w.onerror = e => end(() => fail(new Error(e.message || 'worker')))
    // Der eigene Thread kennt die Schalter nicht
    const flags: { tabf?: boolean; cells?: boolean } = {}
    flags.tabf = tableFormat() // [feature:tableformat]
    flags.cells = featureOn('cellformat') // [feature:cellformat]
    w.postMessage({ ...job, ...flags }, job.k === 'import' ? [job.data.buffer] : [])
  })
}
