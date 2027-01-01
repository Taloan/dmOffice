// Teile einer Excel-Datei, die dmOffice nicht speichert: Die Datei gilt dann nicht als verlustfrei bearbeitbar
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Table } from '../src/office/table.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const T: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's0', name: 'S0', cells: { A1: { v: 1 }, A2: { v: 2 } } }] }
/** Exportiert T und ändert danach einzelne Teile der Datei */
async function withParts(change: (name: string, xml: string) => string, extra: [string, string][] = []) {
  const out = await exportXlsx(T), zip = openZip(out.data, LIMITS), files: [string, string | Uint8Array][] = []
  for (const n of zip.names) { const d = (await zip.read(n))!; files.push([n, /\.(xml|rels)$/.test(n) ? change(n, new TextDecoder().decode(d)) : d]) }
  return (await importSheet('a.xlsx', await makeZip([...files, ...extra]), 'de')).notes.map(n => n.k).sort()
}
const sheet = (f: (x: string) => string) => (n: string, x: string) => n === 'xl/worksheets/sheet1.xml' ? f(x) : x

describe('Excel: Teile, die beim Speichern fehlen würden', () => {
  it('ohne solche Teile: keine Hinweise', async () => assert.deepEqual(await withParts((_, x) => x), []))
  it('Kopf- und Fußzeilen, Seitenumbrüche, Querformat, Anpassen an Seite und Druckbereich', async () => {
    assert.deepEqual(await withParts(sheet(x => x.replace('</worksheet>', '<headerFooter><oddHeader>&amp;CKopf</oddHeader></headerFooter></worksheet>'))), ['print'])
    assert.deepEqual(await withParts(sheet(x => x.replace('</worksheet>', '<rowBreaks count="1"><brk id="1" max="16383" man="1"/></rowBreaks></worksheet>'))), ['print'])
    assert.deepEqual(await withParts(sheet(x => x.replace('</worksheet>', '<pageSetup orientation="landscape"/></worksheet>'))), ['print'])
    assert.deepEqual(await withParts(sheet(x => x.replace('</worksheet>', '<pageSetup paperSize="9" orientation="portrait"/></worksheet>'))), [])
    assert.deepEqual(await withParts((n, x) => n === 'xl/workbook.xml' ? x.replace('</workbook>', '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">S0!$A$1:$A$2</definedName></definedNames></workbook>').replace(/<definedNames>(.*)<\/definedNames>(.*)<definedNames>/, '<definedNames>$1') : x), ['print'])
  })
  it('Gliederung und Sparklines', async () => {
    assert.deepEqual(await withParts(sheet(x => x.replace(/<row r="2"/, '<row r="2" outlineLevel="1"'))), ['outline'])
    assert.deepEqual(await withParts(sheet(x => x.replace('</worksheet>', '<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:sparklineGroups><x14:sparklineGroup/></x14:sparklineGroups></ext></extLst></worksheet>'))), ['sparklines'])
  })
  it('Datenverbindungen', async () => {
    const rel = '<Relationship Id="rIdC" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/connections" Target="connections.xml"/>'
    assert.deepEqual(await withParts((n, x) => n === 'xl/_rels/workbook.xml.rels' ? x.replace('</Relationships>', rel + '</Relationships>') : x, [['xl/connections.xml', '<connections xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>']]), ['connections'])
  })
})
