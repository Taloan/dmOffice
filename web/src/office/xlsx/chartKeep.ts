// [feature:xlsxkeep]
// Das Diagramm der Excel-Datei behalten: Farben, Achsen, Linien und Beschriftungen, die dmOffice nicht nachbildet.
// Die Bezüge stehen ohne Blattname („!$A$1:$B$4“), damit Umbenennen nichts ausmacht. Hinaus geht es nur, solange es dasselbe zeigt wie das Diagramm auf dem Blatt.
import { colName, keyOf, type Lang, quoteSheet, type Value } from '../formula.ts'
import type { Box } from '../grid.ts'
import { type Chart, rangeBox } from '../charts.ts'
import { isChartXml } from '../images.ts'
import { type Sheet, show } from '../table.ts'
import { chartSheets } from '../sheetOwn.ts'
import { readChart, readRef } from './charts.ts'
import { esc, scan } from './xml.ts'

const F = /<((?:[\w.-]+:)?f)>([^<]*)<\/\1>/g
const plain = (s: string) => { let t = ''; try { scan(`<a>${s}</a>`, { text(x) { t += x } }) } catch { /* unlesbar: kein Bezug */ } return t }
/** Von dmOffice selbst geschrieben: Das entsteht beim Speichern ohnehin wieder */
const ours = (x: string) => /^<c:chartSpace(?: xmlns:[car]="[^"]*"){3}><c:roundedCorners val="0"\/><c:chart>/.test(x) && x.endsWith('<a:endParaRPr lang="de-DE"/></a:p></c:txPr></c:chartSpace>')
/** Text zum Mitnehmen; null: eigenes Diagramm, nichts mitzunehmen; false: hängt an weiteren Teilen der Datei oder ist zu groß. sheets: alle Blätter der Mappe */
export function chartXml(xml: string, sheet: string, sheets: string[]): string | null | false {
  const x = xml.replace(/^\uFEFF?\s*(?:<\?xml[^>]*\?>)?\s*/, '').trimEnd().replace(/<!--[^]*?-->/g, '').replace(/<((?:[\w.-]+:)?externalData)\b[^>]*(?:\/>|>[^]*?<\/\1>)/g, '')
  if (ours(x)) return null
  if (!isChartXml(x)) return false
  const out = x.replace(F, (all, n: string, f: string) => { const r = readRef(plain(f)); return r && r.sheet.toLowerCase() === sheet.toLowerCase() ? `<${n}>${abs(r.box)}</${n}>` : all }), far = chartSheets(out)
  return far?.every(n => sheets.some(x => x.toLowerCase() === n.toLowerCase())) ? out : false
}
const abs = (b: Box) => `!$${colName(b.c1)}$${b.r1 + 1}${b.r1 === b.r2 && b.c1 === b.c2 ? '' : `:$${colName(b.c2)}$${b.r2 + 1}`}`
const same = (a: Chart, b: Chart) => { const s = (c: Chart) => JSON.stringify(Object.entries(c).filter(([, v]) => v !== undefined && v !== false).sort((x, y) => x[0] < y[0] ? -1 : 1)); return s(a) === s(b) }
/** Teil chartN.xml aus dem mitgenommenen Text, mit heutigen Werten; null: Das Diagramm ist inzwischen ein anderes. file: Name eines Blatts in der Datei, undefined: gibt es nicht mehr */
export function keepChart(raw: string, ch: Chart, s: Sheet, name: string, file: (sheet: string) => string | undefined, rename: (f: string) => string, vals: Map<string, Value> | undefined, lang: Lang): string | null {
  const refs = (x: string, fn: (b: Box) => Box) => x.replace(F, (all, n: string, f: string) => { const b = f[0] === '!' ? rangeBox(f.slice(1)) : null; return b ? `<${n}>${esc(quoteSheet(name))}${abs(fn(b))}</${n}>` : f[0] === '!' ? all : `<${n}>${esc(rename(plain(f)))}</${n}>` })
  const was = readChart(refs(raw, b => b), name), a = was && rangeBox(was.src), b = rangeBox(ch.src)
  if (!was || !a || !b) return null
  const far = chartSheets(raw)
  if (!far || far.some(n => file(n) === undefined)) return null
  // Die Bezüge sind schon mitgewandert. Hat jemand den Bereich erweitert oder verschoben, folgen Anfang und Ende, sofern alles innerhalb liegt
  let xml = refs(raw, x => x), now: Chart | null = was
  if (!same(was, ch)) {
    let inside = !far.length
    refs(raw, x => { if (x.r1 < a.r1 || x.r2 > a.r2 || x.c1 < a.c1 || x.c2 > a.c2) inside = false; return x })
    if (!inside) return null
    const end = (lo: number, hi: number, a1: number, a2: number, b1: number, b2: number): [number, number] => [lo + b1 - a1, lo !== hi && hi === a2 ? b2 : hi + b1 - a1]
    xml = refs(raw, x => { const [r1, r2] = end(x.r1, x.r2, a.r1, a.r2, b.r1, b.r2), [c1, c2] = end(x.c1, x.c2, a.c1, a.c2, b.c1, b.c2); return { r1, r2, c1, c2 } }); now = readChart(xml, name)
  }
  if (!now || !same(now, ch)) return null
  // Gespeicherte Werte nachführen: Programme ohne eigene Berechnung zeigen sonst die alten
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xml.replace(/<((?:[\w.-]+:)?)(num|str)Ref>([^]*?)<\/\1\2Ref>/g, (all, p: string, k: string, inner: string) => {
    const f = new RegExp(`<${p}f>([^<]*)</${p}f>`).exec(inner), r = f && readRef(plain(f[1]))
    if (!r || r.sheet.toLowerCase() !== name.toLowerCase() || (r.box.r2 - r.box.r1 + 1) * (r.box.c2 - r.box.c1 + 1) > 20_000) return all
    const pts: string[] = [], code = new RegExp(`<${p}formatCode>([^<]*)</${p}formatCode>`).exec(inner)?.[1] ?? 'General'
    let n = 0
    for (let i = r.box.r1; i <= r.box.r2; i++) for (let j = r.box.c1; j <= r.box.c2; j++, n++) { const key = keyOf(i, j), v = vals?.get(key); const t = k === 'num' ? typeof v === 'number' && Number.isFinite(v) ? String(v) : '' : v == null ? '' : show(v, s.cells[key]?.s?.nf, lang); if (t !== '') pts.push(`<${p}pt idx="${n}"><${p}v>${esc(t)}</${p}v></${p}pt>`) }
    const cache = `<${p}${k}Cache>${k === 'num' ? `<${p}formatCode>${code}</${p}formatCode>` : ''}<${p}ptCount val="${n}"/>${pts.join('')}</${p}${k}Cache>`, old = new RegExp(`<${p}${k}Cache>[^]*?</${p}${k}Cache>|<${p}${k}Cache/>`)
    return `<${p}${k}Ref>${old.test(inner) ? inner.replace(old, () => cache) : inner.replace(f![0], () => f![0] + cache)}</${p}${k}Ref>`
  })
}
// [/feature:xlsxkeep]
