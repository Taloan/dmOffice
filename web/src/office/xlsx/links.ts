// Links in Zellen (Feld u der Zelle): lesen aus <hyperlinks> samt Verweisen, schreiben dorthin zurück.
// Erlaubt sind nur die Ziele aus readUrl (Internetadresse, mailto:, tel:, „Blatt!A1“); alles andere bleibt Text und steht in den Hinweisen (links).
import { keyOf, parseKey } from '../formula.ts'
import { readUrl, type Sheet } from '../table.ts'
import type { Rel } from './rels.ts'
import { escAttr } from './xml.ts'

export interface Hyper { ref: string; id?: string; location?: string }
/** Mehr Zellen als das bekommen auf einmal keinen Link; der Rest bleibt Text (Hinweis links). */
const MAX_RANGE = 2000
const quote = (name: string) => /^[^'!:\\/?*[\]\s]+$/.test(name) && !/^\d/.test(name) ? name : `'${name.replace(/'/g, "''")}'`

/** Ziel eines hyperlink-Eintrags in der Schreibweise der Tabelle; undefined, wenn es nicht erlaubt ist */
export function targetOf(h: Hyper, rels: Map<string, Rel>, sheet: string): string | undefined {
  if (h.id) {
    const r = rels.get(h.id)
    if (!r?.external) return undefined
    // Manche Programme schreiben „#Blatt!A1“ als Adresse nach außen
    if (r.href.startsWith('#')) return targetOf({ ref: h.ref, location: r.href.slice(1) }, rels, sheet)
    return readUrl(r.href + (h.location ? '#' + h.location : ''))
  }
  if (!h.location) return undefined
  const loc = h.location.trim()
  return readUrl(/^\$?[A-Za-z]{1,3}\$?[1-9]\d*(:\$?[A-Za-z]{1,3}\$?[1-9]\d*)?$/.test(loc) ? `${quote(sheet)}!${loc}` : loc)
}

/** Links in die Zellen eintragen; liefert die Zellen (Bezüge), die nicht übernommen werden konnten */
export function applyLinks(sheet: Sheet, list: Hyper[], rels: Map<string, Rel>): string[] {
  const lost: string[] = []
  for (const h of list) {
    const u = targetOf(h, rels, sheet.name)
    let a: ReturnType<typeof parseKey>, b: ReturnType<typeof parseKey>
    try { const [x, y] = h.ref.toUpperCase().split(':'); a = parseKey(x); b = parseKey(y ?? x) } catch { lost.push(h.ref); continue }
    if (!u || (b.row - a.row + 1) * (b.col - a.col + 1) > MAX_RANGE) { lost.push(h.ref); continue }
    for (let r = a.row; r <= b.row; r++) for (let c = a.col; c <= b.col; c++) { const k = keyOf(r, c); sheet.cells[k] = { ...sheet.cells[k], u } }
  }
  return lost
}

/** <hyperlinks> für ein Blatt und die zugehörigen Verweise (Id rIdH1, …); leer, wenn es keine Links gibt */
export function writeLinks(s: Sheet): { xml: string; rels: string[] } {
  const items: string[] = [], rels: string[] = []
  for (const [k, c] of Object.entries(s.cells).sort((a, b) => { const x = parseKey(a[0]), y = parseKey(b[0]); return x.row - y.row || x.col - y.col })) {
    if (!c.u || !readUrl(c.u)) continue
    let tip = ''
    // [feature:xlsxkeep]
    // Ausgeschnitten und eingefügt: Der Text folgt dem Ziel, solange er dafür eindeutig ist
    { const x = s.own?.tip?.[k], l = x?.u === c.u ? [x.t] : [...new Set(Object.values(s.own?.tip ?? {}).flatMap(y => y.u === c.u ? [y.t] : []))]; if (l.length === 1) tip = ` tooltip="${escAttr(l[0])}"` }
    // [/feature:xlsxkeep]
    if (/^(https?:|mailto:|tel:)/i.test(c.u)) {
      const id = `rIdH${rels.length + 1}`
      rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escAttr(c.u)}" TargetMode="External"/>`)
      items.push(`<hyperlink ref="${k}" r:id="${id}"${tip}/>`)
    } else items.push(`<hyperlink ref="${k}" location="${escAttr(c.u)}" display="${escAttr(c.v === undefined ? '' : String(c.v))}"${tip}/>`)
  }
  return { xml: items.length ? `<hyperlinks>${items.join('')}</hyperlinks>` : '', rels }
}
