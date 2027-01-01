// [feature:tablecharts]
// Diagramm als SVG, gezeichnet in der Größe des Diagramms (Pixel bei 100 %) und auf die Anzeige skaliert. Aussehen wie das Standarddiagramm in Excel:
// weiße Fläche, graue Gitterlinien, Achsenbeschriftung in Grau, Office-Farben. Leere Zellen sind Lücken, negative Werte liegen unter der Nulllinie.
import { useMemo } from 'react'
import { lang, locale, t } from '../i18n'
import { type Chart, chartColor, chartData, type ChartData, niceTicks, stepDecimals, ticksOf, valueSpan } from './charts.ts'
import type { Value } from './formula.ts'
import { type NumberFormat, type Sheet, show } from './table.ts'
import { isPct } from './table.ts' // [feature:cellformat]
import { codeInfo, stepCode } from './numberCode.ts' // [feature:cellformat]

const FONT = 'Calibri, Carlito, "Segoe UI", Arial, sans-serif', INK = '#595959', GRID = '#D9D9D9', AXIS = '#BFBFBF'
/** Geschätzte Breite eines Texts; reicht zum Platzieren der Beschriftungen */
const width = (s: string, fs: number) => [...s].reduce((n, c) => n + (/[il.,:;'|!]/.test(c) ? .28 : /[mwMW@%]/.test(c) ? .85 : /[A-Z0-9€$]/.test(c) ? .6 : .5), 0) * fs
const cut = (s: string, fs: number, room: number) => { if (width(s, fs) <= room) return s; let x = s; while (x.length > 1 && width(x + '…', fs) > room) x = x.slice(0, -1); return x + '…' }

/** Zahl für Achse und Beschriftung: im Format der Quelle, an der Achse mit so vielen Stellen, wie der Schritt braucht */
function number(v: number, nf: NumberFormat | undefined, step?: number): string {
  if (step !== undefined && (!nf || nf.k === 'num' || nf.k === 'cur' || nf.k === 'pct')) {
    const d = stepDecimals(nf?.k === 'pct' ? step * 100 : step)
    if (nf) return show(v, { ...nf, d }, lang)
    return v.toLocaleString(locale, { maximumFractionDigits: d, minimumFractionDigits: d })
  }
  // [feature:cellformat]
  // Achse: Der Code gibt die Stellen vor, der Schritt braucht vielleicht mehr
  const i = step !== undefined && nf?.k === 'code' ? codeInfo(nf.code!) : null
  if (i?.k === 'num') { let code = nf!.code!; for (let n = i.d, d = stepDecimals(isPct(nf) ? step! * 100 : step!); n < d; n++) code = stepCode(code, 1); return show(v, { k: 'code', code }, lang).trim() }
  // [/feature:cellformat]
  return nf ? show(v, nf, lang) : v.toLocaleString(locale, { maximumFractionDigits: 10 })
}

/** Diagramm eines Blatts mit seinen aktuellen Werten */
export function ChartFace({ chart, sheet, vals, w, h, scale = 1 }: { chart: Chart; sheet: Sheet; vals: Map<string, Value> | undefined; w: number; h: number; scale?: number }) {
  const data = useMemo(() => chartData(chart, sheet, vals, (v, nf) => show(v ?? null, nf, lang)), [chart, sheet, vals])
  return <ChartView chart={chart} data={data} w={w} h={h} scale={scale} />
}

/** Beispiel für die Kacheln im Dialog */
const SAMPLE: ChartData = { cats: ['1', '2', '3', '4'], series: [{ name: 'A', vals: [4, 7, 5, 9] }, { name: 'B', vals: [3, 4, 6, 5] }], xs: [1, 2, 3, 4] }
export const ChartIcon = ({ chart, size = 56 }: { chart: Chart; size?: number }) => <ChartView chart={{ ...chart, title: undefined, labels: false, legend: 'none' }} data={chart.k === 'pie' || chart.k === 'donut' ? { ...SAMPLE, series: [SAMPLE.series[0]] } : SAMPLE} w={size} h={size * .75} mini />

interface Mark { key: string; el: JSX.Element }

export function ChartView({ chart: c, data: d, w, h, scale = 1, mini }: { chart: Chart; data: ChartData; w: number; h: number; scale?: number; mini?: boolean }) {
  const fs = mini ? 0 : 12, pad = mini ? 3 : 10, out: Mark[] = [], labels: Mark[] = []
  const pie = c.k === 'pie' || c.k === 'donut', series = d.series
  // Titel
  let top = pad, bottom = h - pad, left = pad, right = w - pad
  if (c.title && !mini) {
    const tfs = Math.min(18.7, Math.max(11, w / 26)), line = cut(c.title, tfs, w - 2 * pad)
    out.push({ key: 'title', el: <text x={w / 2} y={top + tfs * .9} fontSize={tfs} textAnchor="middle" fill={INK}>{line}</text> })
    top += tfs * 1.5
  }
  // Legende
  const entries = (pie ? d.cats.map((name, i) => ({ name, color: chartColor(i), line: false })) : series.map((s, i) => ({ name: s.name, color: chartColor(i), line: c.k === 'line'
  }))).filter(x => x.name !== '')
  const legend = !mini && entries.length && c.legend !== 'none' && series.length ? (c.legend ?? 'bottom') : null
  if (legend === 'bottom' || legend === 'top') {
    const item = (x: { name: string }) => 18 + Math.min(width(x.name, fs), w * .4) + 12
    const rows: { name: string; color: string; line: boolean }[][] = [[]]
    let used = 0
    for (const x of entries) { if (used + item(x) > w - 2 * pad && rows[rows.length - 1].length) { if (rows.length === 3) break; rows.push([]); used = 0 } rows[rows.length - 1].push(x); used += item(x) }
    const lh = fs * 1.5, block = rows.length * lh, y0 = legend === 'bottom' ? bottom - block : top
    rows.forEach((row, r) => {
      let x = (w - row.reduce((s, e) => s + item(e), 0) + 12) / 2
      for (const e of row) { const y = y0 + r * lh + lh / 2; out.push(legendItem(e, x, y, fs, w * .4, `lg${r}-${x}`)); x += item(e) }
    })
    if (legend === 'bottom') bottom -= block + 4; else top += block + 4
  } else if (legend === 'right') {
    const wide = Math.min(w * .35, Math.max(...entries.map(e => 18 + width(e.name, fs)))), lh = fs * 1.6, shown = entries.slice(0, Math.max(1, Math.floor((bottom - top) / lh)))
    const y0 = (top + bottom) / 2 - shown.length * lh / 2
    shown.forEach((e, i) => out.push(legendItem(e, w - pad - wide, y0 + i * lh + lh / 2, fs, wide - 18, `lg${i}`)))
    right -= wide + 10
  }
  const empty = !series.length || series.every(s => s.vals.every(v => v == null))
  if (empty) {
    if (!mini) out.push({ key: 'none', el: <text x={w / 2} y={(top + bottom) / 2} fontSize={fs} textAnchor="middle" fill="#8A8886">{c.src ? t('Im Datenbereich stehen keine Zahlen.') : t('Der Datenbereich wurde gelöscht.')}</text> })
  } else if (pie) drawPie(); else drawAxes()

  function drawPie() {
    const s = series[0], vals = s.vals.map(v => v != null && v > 0 ? v : 0), sum = vals.reduce((a, b) => a + b, 0)
    if (!sum) return
    const r = Math.max(4, Math.min(right - left, bottom - top) / 2 - (mini ? 0 : 4)), cx = (left + right) / 2, cy = (top + bottom) / 2, hole = c.k === 'donut' ? r * .5 : 0
    let a = -Math.PI / 2
    vals.forEach((v, i) => {
      if (!v) return
      const b = a + v / sum * 2 * Math.PI, path = slice(cx, cy, r, hole, a, b)
      out.push({ key: 'p' + i, el: <path d={path} fill={chartColor(i)} stroke="#fff" strokeWidth={mini ? .75 : 1.5} strokeLinejoin="round" /> })
      if (c.labels && !mini) {
        const m = (a + b) / 2, at = hole ? (r + hole) / 2 : r * .62, text = number(s.vals[i]!, s.nf)
        labels.push({ key: 'pl' + i, el: <text x={cx + at * Math.cos(m)} y={cy + at * Math.sin(m) + fs * .35} fontSize={fs} textAnchor="middle" fill="#fff" fontWeight={600}>{text}</text> })
      }
      a = b
    })
  }

  function drawAxes() {
    const horizontal = c.k === 'bar', scatter = c.k === 'scatter', stack = !!c.stack && !scatter
    const span = valueSpan(d, stack) ?? { lo: 0, hi: 1 }, vt = niceTicks(span.lo, span.hi, mini ? 4 : Math.max(2, Math.min(8, Math.floor((horizontal ? right - left : bottom - top) / (horizontal ? 70 : 36)))))
    const nf = series.find(s => s.nf)?.nf, vLabels = ticksOf(vt).map(v => ({ v, text: mini ? '' : number(v, nf, vt.step) }))
    const n = d.cats.length
    // x beim Punktdiagramm: eigene Zahlen oder 1, 2, 3 … wie in Excel bei Text
    const xs = scatter ? (d.xs ?? d.cats.map((_, i) => i + 1)) : null, xSpan = xs ? xs.reduce<{ lo: number; hi: number }>((m, x) => x == null ? m : { lo: Math.min(m.lo, x), hi: Math.max(m.hi, x) }, { lo: Infinity, hi: -Infinity }) : null
    const xt = xSpan && xSpan.lo !== Infinity ? niceTicks(xSpan.lo, xSpan.hi, mini ? 4 : Math.max(2, Math.floor((right - left) / 70))) : null
    const xLabels = xt ? ticksOf(xt).map(v => ({ v, text: mini ? '' : number(v, d.xnf, xt.step) })) : []
    // Platz für die Beschriftungen
    const catTexts = mini ? d.cats.map(() => '') : d.cats
    const sideW = mini ? 0 : horizontal ? Math.min((right - left) * .3, Math.max(...catTexts.map(s => width(s, fs)))) + 8 : Math.max(...vLabels.map(l => width(l.text, fs))) + 8
    const foot = mini ? 0 : fs * 1.6
    const x0 = left + sideW, x1 = right - (mini ? 0 : 6), y0 = top + (mini ? 0 : 4), y1 = bottom - foot
    if (x1 - x0 < 10 || y1 - y0 < 10) return
    // Wert → Lage auf der Wertachse
    const along = (v: number) => horizontal ? x0 + (v - vt.min) / (vt.max - vt.min) * (x1 - x0) : y1 - (v - vt.min) / (vt.max - vt.min) * (y1 - y0)
    const zero = along(Math.min(vt.max, Math.max(vt.min, 0)))
    // Gitter und Beschriftung der Wertachse
    for (const l of vLabels) {
      const p = along(l.v)
      out.push({ key: 'g' + l.v, el: horizontal ? <line x1={p} x2={p} y1={y0} y2={y1} stroke={GRID} strokeWidth={mini ? .5 : 1} /> : <line x1={x0} x2={x1} y1={p} y2={p} stroke={GRID} strokeWidth={mini ? .5 : 1} /> })
      if (l.text) out.push({ key: 'vl' + l.v, el: horizontal ? <text x={p} y={y1 + fs * 1.2} fontSize={fs} textAnchor="middle" fill={INK}>{l.text}</text> : <text x={x0 - 6} y={p + fs * .35} fontSize={fs} textAnchor="end" fill={INK}>{l.text}</text> })
    }
    if (scatter && xt) {
      const xAt = (v: number) => x0 + (v - xt.min) / (xt.max - xt.min) * (x1 - x0)
      xLabels.forEach(l => {
        out.push({ key: 'xg' + l.v, el: <line x1={xAt(l.v)} x2={xAt(l.v)} y1={y0} y2={y1} stroke={GRID} strokeWidth={mini ? .5 : 1} /> })
        if (l.text) out.push({ key: 'xl' + l.v, el: <text x={xAt(l.v)} y={y1 + fs * 1.2} fontSize={fs} textAnchor="middle" fill={INK}>{l.text}</text> })
      })
      series.forEach((s, i) => s.vals.forEach((v, k) => {
        const x = xs![k]
        if (v == null || x == null) return
        const px = xAt(x), py = along(v)
        out.push({ key: `s${i}-${k}`, el: <circle cx={px} cy={py} r={mini ? 2 : 3.5} fill={chartColor(i)} /> })
        if (c.labels && !mini) labels.push({ key: `sl${i}-${k}`, el: <text x={px} y={py - 7} fontSize={fs} textAnchor="middle" fill="#404040">{number(v, s.nf)}</text> })
      }))
      return
    }
    // Rubriken: Bänder entlang der Kategorieachse; beim Balkendiagramm liegt die erste unten wie in Excel
    const len = horizontal ? y1 - y0 : x1 - x0, band = len / Math.max(1, n)
    const bandAt = (k: number) => horizontal ? y1 - (k + 1) * band : x0 + k * band
    if (!mini) {
      const every = Math.max(1, Math.ceil((horizontal ? fs * 1.3 : Math.max(...d.cats.map(s => Math.min(width(s, fs), 90)), 10) + 8) / band))
      d.cats.forEach((s, k) => {
        if (k % every) return
        const mid = bandAt(k) + band / 2
        out.push({ key: 'cl' + k, el: horizontal ? <text x={x0 - 6} y={mid + fs * .35} fontSize={fs} textAnchor="end" fill={INK}>{cut(s, fs, sideW - 8)}</text>
          : <text x={mid} y={y1 + fs * 1.2} fontSize={fs} textAnchor="middle" fill={INK}>{cut(s, fs, band * every - 4)}</text> })
      })
    }
    // Kategorieachse auf der Nulllinie
    const axis = <line x1={horizontal ? zero : x0} x2={horizontal ? zero : x1} y1={horizontal ? y0 : zero} y2={horizontal ? y1 : zero} stroke={AXIS} strokeWidth={mini ? .5 : 1} />
    const base = Array.from({ length: n }, () => ({ pos: 0, neg: 0 }))
    if (c.k === 'col' || c.k === 'bar') {
      // Wie Excel: Abstand zwischen den Gruppen 219 % (gestapelt 150 %) einer Säulenbreite, 27 % zwischen den Säulen einer Gruppe
      const m = stack ? 1 : series.length, bw = stack ? band / 2.5 : band / (m + (m - 1) * .27 + 2.19), group = m * bw + (m - 1) * .27 * bw
      series.forEach((s, i) => s.vals.forEach((v, k) => {
        if (v == null) return
        let from = 0, to = v
        if (stack) { const b = base[k]; if (v >= 0) { from = b.pos; b.pos += v; to = b.pos } else { from = b.neg; b.neg += v; to = b.neg } }
        const a = along(from), b = along(to), lo = Math.min(a, b), size = Math.max(Math.abs(b - a), v ? .5 : 0)
        // Balken: die erste Reihe unten
        const off = (band - group) / 2 + (stack ? 0 : i * bw * 1.27), across = horizontal ? bandAt(k) + band - off - bw : bandAt(k) + off
        out.push({ key: `b${i}-${k}`, el: horizontal ? <rect x={lo} y={across} width={size} height={bw} fill={chartColor(i)} /> : <rect x={across} y={lo} width={bw} height={size} fill={chartColor(i)} /> })
        if (c.labels && !mini) {
          const mid = across + bw / 2, text = number(v, s.nf)
          labels.push({ key: `bl${i}-${k}`, el: stack
            ? (horizontal ? <text x={(a + b) / 2} y={mid + fs * .35} fontSize={fs} textAnchor="middle" fill="#fff">{text}</text> : <text x={mid} y={(a + b) / 2 + fs * .35} fontSize={fs} textAnchor="middle" fill="#fff">{text}</text>)
            : (horizontal ? <text x={b + (v < 0 ? -4 : 4)} y={mid + fs * .35} fontSize={fs} textAnchor={v < 0 ? 'end' : 'start'} fill="#404040">{text}</text> : <text x={mid} y={b + (v < 0 ? fs + 2 : -4)} fontSize={fs} textAnchor="middle" fill="#404040">{text}</text>) })
        }
      }))
      out.push({ key: 'axis', el: axis })
      return
    }
    // Linie und Fläche: Punkte in der Mitte der Bänder; leere Zellen unterbrechen die Linie
    out.push({ key: 'axis', el: axis })
    const at = (k: number) => bandAt(k) + band / 2
    const sums = d.cats.map(() => 0)
    for (const i of series.keys()) {
      const s = series[i], color = chartColor(i)
      const pts = s.vals.map((v, k) => { if (v == null) return stack && c.k === 'area' ? { k, v: sums[k], from: sums[k] } : null; const from = stack ? sums[k] : 0, to = from + v; if (stack) sums[k] = to; return { k, v: to, from } })
      const runs: { k: number; v: number; from: number }[][] = []
      pts.forEach(p => { if (!p) { runs.push([]); return } if (!runs.length) runs.push([]); runs[runs.length - 1].push(p) })
      runs.filter(r => r.length).forEach((r, j) => {
        const line = r.map(p => `${at(p.k)},${along(p.v)}`).join(' ')
        if (c.k === 'area') {
          const back = [...r].reverse().map(p => `${at(p.k)},${along(stack ? p.from : Math.min(vt.max, Math.max(vt.min, 0)))}`).join(' ')
          out.push({ key: `a${i}-${j}`, el: r.length > 1 ? <polygon points={`${line} ${back}`} fill={color} /> : <line x1={at(r[0].k)} x2={at(r[0].k)} y1={along(r[0].v)} y2={along(stack ? r[0].from : 0)} stroke={color} strokeWidth={2} /> })
        } else out.push({ key: `l${i}-${j}`, el: r.length > 1 ? <polyline points={line} fill="none" stroke={color} strokeWidth={mini ? 1.5 : 2.5} strokeLinejoin="round" strokeLinecap="round" /> : <circle cx={at(r[0].k)} cy={along(r[0].v)} r={mini ? 1.5 : 3} fill={color} /> })
      })
      if (c.labels && !mini) pts.forEach((p, k) => { if (p && s.vals[k] != null) labels.push({ key: `ll${i}-${k}`, el: <text x={at(k)} y={along(p.v) - 7} fontSize={fs} textAnchor="middle" fill="#404040">{number(s.vals[k]!, s.nf)}</text> }) })
    }
  }

  return <svg width={w * scale} height={h * scale} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block', fontFamily: FONT }} aria-hidden>
    <rect x={.5} y={.5} width={Math.max(0, w - 1)} height={Math.max(0, h - 1)} fill="#fff" stroke={mini ? 'none' : GRID} />
    {out.map(m => <g key={m.key}>{m.el}</g>)}
    {labels.map(m => <g key={m.key}>{m.el}</g>)}
  </svg>
}

function legendItem(e: { name: string; color: string; line: boolean }, x: number, y: number, fs: number, room: number, key: string): Mark {
  return { key, el: <>
    {e.line ? <line x1={x} x2={x + 14} y1={y} y2={y} stroke={e.color} strokeWidth={2.5} strokeLinecap="round" /> : <rect x={x + 2} y={y - 5} width={10} height={10} fill={e.color} />}
    <text x={x + 18} y={y + fs * .35} fontSize={fs} fill={INK}>{cut(e.name, fs, room)}</text>
  </> }
}

/** Kreisausschnitt von a bis b (Bogenmaß), mit Loch für das Ringdiagramm */
function slice(cx: number, cy: number, r: number, hole: number, a: number, b: number): string {
  const full = b - a >= 2 * Math.PI - 1e-9, p = (rad: number, ang: number) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`
  if (full) {
    const m = a + Math.PI
    return hole ? `M${p(r, a)}A${r},${r} 0 1 1 ${p(r, m)}A${r},${r} 0 1 1 ${p(r, a)}M${p(hole, a)}A${hole},${hole} 0 1 0 ${p(hole, m)}A${hole},${hole} 0 1 0 ${p(hole, a)}Z`
      : `M${p(r, a)}A${r},${r} 0 1 1 ${p(r, m)}A${r},${r} 0 1 1 ${p(r, a)}Z`
  }
  const large = b - a > Math.PI ? 1 : 0
  return hole ? `M${p(r, a)}A${r},${r} 0 ${large} 1 ${p(r, b)}L${p(hole, b)}A${hole},${hole} 0 ${large} 0 ${p(hole, a)}Z` : `M${cx},${cy}L${p(r, a)}A${r},${r} 0 ${large} 1 ${p(r, b)}Z`
}
// [/feature:tablecharts]
