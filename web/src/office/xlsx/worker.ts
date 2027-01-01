// Excel und CSV in einem eigenen Thread: Große Dateien brauchen Sekunden, die Oberfläche bleibt dabei bedienbar. Aufruf über client.ts
import { exportCsv, exportXlsx, importSheet, SheetError } from './index.ts'
import { exportOds } from './index.ts' // [feature:odf]
import { useTableFormat } from '../tabMode.ts' // [feature:tableformat]
import { cellFormats } from '../table.ts' // [feature:cellformat]
import type { Job } from './client.ts'

self.onmessage = async (e: MessageEvent<Job>) => {
  const j = e.data, post = (x: unknown, move: Transferable[] = []) => (self as unknown as Worker).postMessage(x, move)
  useTableFormat(() => (j as { tabf?: boolean }).tabf === true) // [feature:tableformat]
  cellFormats.on = !!(j as { cells?: boolean }).cells // [feature:cellformat]
  try {
    if (j.k === 'import') post({ ok: await importSheet(j.name, j.data, j.lang, undefined, j.print) }) // [feature:xlsxprint]
    else if (j.k === 'ods') { const r = await exportOds(j.table); post({ ok: r }, [r.data.buffer]) } // [feature:odf]
    else { const r = j.k === 'xlsx' ? await exportXlsx(j.table) : { data: exportCsv(j.table, j.sheet, j.lang), notes: [] }; post({ ok: r }, [r.data.buffer]) }
  } catch (x) { post({ code: x instanceof SheetError ? x.code : 'broken' }) }
}
