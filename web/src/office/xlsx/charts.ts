// [feature:tablecharts]
// Diagramme in Excel-Dateien (xl/charts/chartN.xml): Schreiben als echtes Excel-Diagramm mit Verweisen auf den Bereich des Blatts,
// Lesen einfacher Diagramme (eine Art, Bereich auf demselben Blatt, zusammenhängend). Alles andere zählt der Import als fehlend.
import { colName, type Lang, quoteSheet, type Value } from '../formula.ts'
import type { Box } from '../grid.ts'
import { type Chart, chartColor, chartData, type ChartData, type ChartKind, type ChartRefs, boxRange, rangeBox } from '../charts.ts'
import type { Pic } from '../images.ts'
import { keepChart } from './chartKeep.ts' // [feature:xlsxkeep]
import { type NumberFormat, type Sheet, show, type Values } from '../table.ts'
import { writeFormat } from './format.ts'
import { attr, esc, escAttr, scan } from './xml.ts'

const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart', A = 'http://schemas.openxmlformats.org/drawingml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export const CHART_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'

// ---------------- Schreiben ----------------

/** Bezug in der Schreibweise von Excel: 'Blatt 1'!$A$1:$B$4 */
const absRef = (sheet: string, b: Box) => `${quoteSheet(sheet)}!$${colName(b.c1)}$${b.r1 + 1}${b.r1 === b.r2 && b.c1 === b.c2 ? '' : `:$${colName(b.c2)}$${b.r2 + 1}`}`
const fmtCode = (nf: NumberFormat | undefined): string => {
  if (nf?.k === 'code') return nf.code! // [feature:cellformat]
  return !nf || nf.k === 'text' ? 'General' : nf.k === 'date' ? 'dd/mm/yyyy' : String(writeFormat(nf))
}
const fill = (c: string) => `<a:solidFill><a:srgbClr val="${c.slice(1)}"/></a:solidFill>`
const strCache = (l: string[]) => `<c:strCache><c:ptCount val="${l.length}"/>${l.map((s, i) => `<c:pt idx="${i}"><c:v>${esc(s)}</c:v></c:pt>`).join('')}</c:strCache>`
const numCache = (l: (number | null)[], nf?: NumberFormat) => `<c:numCache><c:formatCode>${esc(fmtCode(nf))}</c:formatCode><c:ptCount val="${l.length}"/>${l.map((v, i) => v == null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache>`
const labels = (on: boolean | undefined) => on ? '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>' : ''
const text = (sz: number) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}"><a:solidFill><a:srgbClr val="595959"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="de-DE"/></a:p></c:txPr>`
const axis = (kind: 'cat' | 'val', id: number, cross: number, pos: string, o: { grid?: boolean; nf?: string; del?: boolean } = {}) =>
  `<c:${kind}Ax><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${o.del ? 1 : 0}"/><c:axPos val="${pos}"/>${o.grid ? '<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>' : ''}`
  + `<c:numFmt formatCode="${escAttr(o.nf ?? 'General')}" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="${kind === 'cat' ? 'low' : 'nextTo'}"/>`
  + `<c:spPr><a:ln w="9525">${kind === 'cat' ? fill('#BFBFBF') : '<a:noFill/>'}</a:ln></c:spPr>${text(900)}<c:crossAx val="${cross}"/><c:crosses val="autoZero"/>`
  + (kind === 'cat' ? '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>' : '<c:crossBetween val="between"/>') + `</c:${kind}Ax>`

/** Diagramme einer Datei: je Diagramm ein Teil xl/charts/chartN.xml */
export class ChartParts {
  readonly files: [string, string][] = []
  private readonly values: Values
  private readonly lang: Lang
  private readonly names: Map<string, string>
  /** names: Blatt-ID → Name in der geschriebenen Datei */
  constructor(values: Values, lang: Lang, names: Map<string, string>) { this.values = values; this.lang = lang; this.names = names }
  // [feature:xlsxkeep]
  /** Das Diagramm der Ausgangsdatei, wenn es noch gilt */
  kept(s: Sheet, ch: Chart, cx: string): string | null { return keepChart(cx, ch, s, this.names.get(s.id) ?? s.name, n => this.book.sheets.find(x => x.toLowerCase() === n.toLowerCase()), this.book.rename, this.values[s.id], this.lang) }
  /** Namen der Blätter in der Tabelle und wie Formeln sie in der Datei nennen */
  book: { sheets: string[]; rename: (f: string) => string } = { sheets: [], rename: f => f }
  // [/feature:xlsxkeep]
  /** Teil schreiben; Rückgabe: sein Name (chartN.xml). null: Bereich gelöscht oder ohne Werte */
  add(
    s: Sheet, ch: Chart,
    raw: string | null = null, // [feature:xlsxkeep]
  ): string | null {
    const d = chartData(ch, s, this.values[s.id], (v: Value | undefined, nf) => show(v ?? null, nf, this.lang))
    if (!d.series.length || !d.refs || d.refs.vals.length !== d.series.length) return null
    const name = `chart${this.files.length + 1}.xml`
    this.files.push([`xl/charts/${name}`, writeChart(ch, d, d.refs, this.names.get(s.id) ?? s.name)])
    if (raw !== null) this.files[this.files.length - 1][1] = raw // [feature:xlsxkeep]
    return name
  }
}

export function writeChart(c: Chart, d: ChartData, refs: ChartRefs, sheet: string): string {
  const series = d.series
  const ser = series.map((s, i) => {
    const color = chartColor(i), name = refs.names[i] ? `<c:tx><c:strRef><c:f>${esc(absRef(sheet, refs.names[i]!))}</c:f>${strCache([s.name])}</c:strRef></c:tx>` : ''
    const cat = refs.cats ? `<c:cat><c:strRef><c:f>${esc(absRef(sheet, refs.cats))}</c:f>${strCache(d.cats)}</c:strRef></c:cat>` : ''
    const val = (tag: string) => `<c:${tag}><c:numRef><c:f>${esc(absRef(sheet, refs.vals[i]))}</c:f>${numCache(s.vals, s.nf)}</c:numRef></c:${tag}>`
    const head = `<c:idx val="${i}"/><c:order val="${i}"/>${name}`
    switch (c.k) {
      case 'col': case 'bar': return `<c:ser>${head}<c:spPr>${fill(color)}</c:spPr><c:invertIfNegative val="0"/>${labels(c.labels)}${cat}${val('val')}</c:ser>`
      case 'area': return `<c:ser>${head}<c:spPr>${fill(color)}</c:spPr>${labels(c.labels)}${cat}${val('val')}</c:ser>`
      case 'line': return `<c:ser>${head}<c:spPr><a:ln w="28575" cap="rnd">${fill(color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>${labels(c.labels)}${cat}${val('val')}<c:smooth val="0"/></c:ser>`
      case 'scatter': return `<c:ser>${head}<c:spPr><a:ln w="25400"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(color)}<a:ln w="9525">${fill(color)}</a:ln></c:spPr></c:marker>${labels(c.labels)}`
        + (refs.xs ? `<c:xVal><c:numRef><c:f>${esc(absRef(sheet, refs.xs))}</c:f>${numCache(d.xs ?? [], d.xnf)}</c:numRef></c:xVal>` : refs.cats ? `<c:xVal><c:strRef><c:f>${esc(absRef(sheet, refs.cats))}</c:f>${strCache(d.cats)}</c:strRef></c:xVal>` : '') + `${val('yVal')}<c:smooth val="0"/></c:ser>`
      default: return `<c:ser>${head}${d.cats.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${fill(chartColor(k))}<a:ln w="19050"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('')}${labels(c.labels)}${cat}${val('val')}</c:ser>`
    }
  }).join('')
  const grouping = c.stack ? 'stacked' : c.k === 'col' || c.k === 'bar' ? 'clustered' : 'standard', valNf = fmtCode(series.find(s => s.nf)?.nf)
  const axes = (catPos: string, valPos: string) => `<c:axId val="500000001"/><c:axId val="500000002"/></c:${tag(c.k)}>${axis('cat', 500000001, 500000002, catPos)}${axis('val', 500000002, 500000001, valPos, { grid: true, nf: valNf })}`
  const plot = c.k === 'col' || c.k === 'bar' ? `<c:barChart><c:barDir val="${c.k}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="${c.stack ? 150 : 219}"/><c:overlap val="${c.stack ? 100 : -27}"/>${axes(c.k === 'bar' ? 'l' : 'b', c.k === 'bar' ? 'b' : 'l')}`
    : c.k === 'line' ? `<c:lineChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axes('b', 'l')}`
    : c.k === 'area' ? `<c:areaChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${ser}${axes('b', 'l')}`
    : c.k === 'scatter' ? `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}<c:axId val="500000001"/><c:axId val="500000002"/></c:scatterChart>${axis('val', 500000001, 500000002, 'b', { nf: fmtCode(d.xnf) })}${axis('val', 500000002, 500000001, 'l', { grid: true, nf: valNf })}`
    : c.k === 'pie' ? `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`
    : `<c:doughnutChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/><c:holeSize val="50"/></c:doughnutChart>`
  const title = c.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="0"><a:solidFill><a:srgbClr val="595959"/></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="de-DE" sz="1400" b="0"><a:solidFill><a:srgbClr val="595959"/></a:solidFill></a:rPr><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>'
  const legend = c.legend === 'none' ? '' : `<c:legend><c:legendPos val="${c.legend === 'right' ? 'r' : c.legend === 'top' ? 't' : 'b'}"/><c:overlay val="0"/>${text(900)}</c:legend>`
  return `${HEAD}<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`
    + `<c:spPr>${fill('#FFFFFF')}<a:ln w="9525">${fill('#D9D9D9')}</a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:endParaRPr lang="de-DE"/></a:p></c:txPr></c:chartSpace>`
}
const tag = (k: ChartKind) => k === 'col' || k === 'bar' ? 'barChart' : k === 'line' ? 'lineChart' : 'areaChart'

/** Rahmen in der Zeichnung des Blatts (xdr:graphicFrame) für ein Diagramm mit Verweis rel */
export const chartFrame = (p: Pic, n: number, rel: string, anchor: (inner: string) => string) => anchor(`<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n}" name="${escAttr(`Diagramm ${n - 1}`)}"${p.alt ? ` descr="${escAttr(p.alt)}"` : ''}/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>`
  + `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="${rel}"/></a:graphicData></a:graphic></xdr:graphicFrame>`)

// ---------------- Lesen ----------------

interface El { n: string; a: string; k: El[]; t: string }
function tree(xml: string): El {
  const root: El = { n: '', a: '', k: [], t: '' }, open = [root]
  scan(xml, { open(n, a) { const e = { n, a, k: [], t: '' }; open[open.length - 1].k.push(e); open.push(e) }, text(s) { open[open.length - 1].t += s }, close() { open.pop() } })
  return root.k[0] ?? root
}
const kid = (e: El | undefined, ...names: string[]): El | undefined => names.reduce<El | undefined>((x, n) => x?.k.find(y => y.n === n), e)
const val = (e: El | undefined) => e ? attr(e.a, 'val') : undefined
const all = (e: El, n: string): El[] => [...(e.n === n ? [e] : []), ...e.k.flatMap(x => all(x, n))]

/** 'Blatt 1'!$A$1:$B$4 → Blatt und Bereich; null: anderes Format, mehrere Bereiche */
export function readRef(f: string): { sheet: string; box: Box } | null {
  const m = /^\s*(?:'((?:[^']|'')+)'|([^'!:]+))!\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?\s*$/i.exec(f)
  if (!m) return null
  const b = rangeBox(`${m[3].toUpperCase()}${m[4]}${m[5] ? `:${m[5].toUpperCase()}${m[6]}` : ''}`)
  if (!b) return null
  return { sheet: m[1] != null ? m[1].replace(/''/g, "'") : m[2], box: b }
}

const KINDS: Record<string, ChartKind> = { barChart: 'col', bar3DChart: 'col', lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'donut', scatterChart: 'scatter' }
/** Diagramm aus chartN.xml, dessen Bereich auf dem Blatt sheet liegt; null: Diese Art oder dieser Aufbau lässt sich nicht übernehmen */
export function readChart(xml: string, sheet: string): Chart | null {
  let root: El
  try { root = tree(xml) } catch { return null }
  const plot = kid(root, 'chart', 'plotArea')
  if (!plot) return null
  const types = plot.k.filter(e => /Chart$/.test(e.n))
  if (types.length !== 1 || !KINDS[types[0].n]) return null
  const ty = types[0], sers = ty.k.filter(e => e.n === 'ser')
  if (!sers.length) return null
  let k = KINDS[ty.n]
  if (k === 'col' && val(kid(ty, 'barDir')) === 'bar') k = 'bar'
  const grouping = val(kid(ty, 'grouping')), stack = grouping === 'stacked' || grouping === 'percentStacked'
  // Bezüge je Reihe; alle auf diesem Blatt
  const ref = (e: El | undefined) => { const f = e && all(e, 'f')[0]?.t; if (!f) return undefined; const r = readRef(f); return r && r.sheet.toLowerCase() === sheet.toLowerCase() ? r.box : null }
  const parts = sers.map(s => ({ name: ref(kid(s, 'tx')), cat: ref(kid(s, k === 'scatter' ? 'xVal' : 'cat')), val: ref(kid(s, k === 'scatter' ? 'yVal' : 'val')) }))
  if (parts.some(p => !p.val || p.name === null || p.cat === null)) return null
  const vals = parts.map(p => p.val!), first = vals[0], down = first.c1 === first.c2 && (first.r2 > first.r1 || !!parts[0].cat && parts[0].cat.c1 === parts[0].cat.c2 && parts[0].cat.r2 > parts[0].cat.r1)
  // Reihen nebeneinander, gleich lang, ohne Lücke; Namen direkt davor, Rubriken in der Spalte (Zeile) davor
  const lo = (b: Box) => down ? b.r1 : b.c1, hi = (b: Box) => down ? b.r2 : b.c2, pos = (b: Box) => down ? b.c1 : b.r1
  if (vals.some(v => (down ? v.c1 !== v.c2 : v.r1 !== v.r2) || lo(v) !== lo(first) || hi(v) !== hi(first) || pos(v) !== pos(first) + vals.indexOf(v))) return null
  const named = parts.every(p => p.name), cat = parts[0].cat
  if (parts.some(p => !!p.name !== named || JSON.stringify(p.cat) !== JSON.stringify(cat))) return null
  if (named && parts.some((p, i) => !(p.name!.r1 === p.name!.r2 && p.name!.c1 === p.name!.c2 && pos(p.name!) === pos(vals[i]) && (down ? p.name!.r1 : p.name!.c1) === lo(first) - 1))) return null
  if (cat && (lo(cat) !== lo(first) || hi(cat) !== hi(first) || pos(cat) !== pos(first) - 1 || (down ? cat.c1 !== cat.c2 : cat.r1 !== cat.r2))) return null
  const from = cat ? pos(first) - 1 : pos(first), to = pos(first) + vals.length - 1, start = named ? lo(first) - 1 : lo(first)
  const box: Box = down ? { r1: start, r2: hi(first), c1: from, c2: to } : { r1: from, r2: to, c1: start, c2: hi(first) }
  // Titel: eigener Text oder Verweis (dann gilt der zuletzt gespeicherte Text)
  const t = kid(root, 'chart', 'title', 'tx'), title = t ? all(t, 't').map(x => x.t).join('') || all(t, 'v').map(x => x.t).join('') : ''
  const legend = kid(root, 'chart', 'legend'), lp = val(kid(legend, 'legendPos'))
  const labels = all(ty, 'dLbls').some(d => val(kid(d, 'showVal')) === '1' || val(kid(d, 'showVal')) === 'true')
  const ch: Chart = { k, src: boxRange(box), ...(title.trim() ? { title: title.trim().slice(0, 200) } : {}), ...(down ? {} : { rows: true }), ...(stack && k !== 'pie' && k !== 'donut' && k !== 'scatter' ? { stack: true } : {}),
    ...(!legend ? { legend: 'none' as const } : lp === 'r' || lp === 'l' || lp === 'tr' ? { legend: 'right' as const } : lp === 't' ? { legend: 'top' as const } : {}), ...(labels ? { labels: true } : {}) }
  return ch
}
// [/feature:tablecharts]
