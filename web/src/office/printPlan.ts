// [feature:officeprint]
// Tabellen drucken: Einrichtung (aus den Druckangaben der Excel-Datei, outline.ts) und Aufteilung eines Blatts auf Seiten.
// Reine Rechnung ohne Oberfläche; gezeichnet wird in printRender.ts, bedient in PrintDialog.tsx.
import { applyPrint, type Area, type Print } from './outline.ts'

export type Paper = 'a3' | 'a4' | 'a5' | 'letter' | 'legal'
/** Papiergrößen in Millimetern (Breite, Höhe, hochkant) */
export const PAPERS: Record<Paper, [number, number]> = { a3: [297, 420], a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6] }
export const PAPER_NAMES: Paper[] = ['a4', 'a3', 'a5', 'letter', 'legal']
/** Papiergrößen (paperSize) in Excel-Dateien */
const EXCEL_PAPER: Record<string, Paper> = { 1: 'letter', 5: 'legal', 8: 'a3', 9: 'a4', 11: 'a5' }
export const PAPER_CODE: Record<Paper, string> = { a4: '9', a3: '8', a5: '11', letter: '1', legal: '5' }
export const MM = 96 / 25.4
/** Beschriftung der Zeilen und Spalten (Pixel auf dem Blatt, vor dem Verkleinern) */
export const HEAD_W = 36, HEAD_H = 20

/** pct: Prozent der Originalgröße; fit: höchstens w Seiten breit und h Seiten hoch (0: beliebig viele) */
export type Scale = { k: 'pct'; pct: number } | { k: 'fit'; w: number; h: number }
/** Kopf- und Fußzeilen in der Schreibweise von Excel (&L, &C, &R, &P, &N …), je für ungerade, gerade und erste Seite */
export interface HeadFoot { oddHeader?: string; oddFooter?: string; evenHeader?: string; evenFooter?: string; firstHeader?: string; firstFooter?: string; differentOddEven?: boolean; differentFirst?: boolean }
export interface Setup {
  paper: Paper; land: boolean
  /** Ränder in Millimetern: oben, rechts, unten, links */
  margins: [number, number, number, number]
  /** Abstand von Kopf- und Fußzeile zum Papierrand in Millimetern */
  header: number; footer: number
  scale: Scale
  grid: boolean; heads: boolean; centerH: boolean; centerV: boolean
  /** Reihenfolge: erst nach unten, dann nach rechts (Standard) oder umgekehrt */
  down: boolean
  first: number
  hf: HeadFoot
}
const INCH = 25.4
export const defaultSetup = (): Setup => ({ paper: 'a4', land: false, margins: [0.75 * INCH, 0.7 * INCH, 0.75 * INCH, 0.7 * INCH], header: 0.3 * INCH, footer: 0.3 * INCH, scale: { k: 'pct', pct: 100 }, grid: false, heads: false, centerH: false, centerV: false, down: true, first: 1, hf: {} })

const flag = (x: string | undefined) => x === '1' || x === 'true'
const inch = (x: string | undefined, d: number) => { const n = Number(x); return x !== undefined && Number.isFinite(n) && n >= 0 ? Math.round(n * INCH * 10) / 10 : d }
/** Einrichtung aus den Druckangaben einer Excel-Datei; ohne Angaben gelten die Standardwerte von Excel (A4 hoch, 100 %) */
export function setupOf(p: Print | undefined): Setup {
  const d = defaultSetup()
  if (!p) return d
  const pg = p.page ?? {}, m = p.margins ?? {}
  const paper = EXCEL_PAPER[pg.paperSize ?? ''] ?? d.paper
  let scale: Scale = { k: 'pct', pct: Math.min(400, Math.max(10, Number(pg.scale) || 100)) }
  if (p.fit) scale = { k: 'fit', w: pg.fitToWidth === undefined ? 1 : Number(pg.fitToWidth), h: pg.fitToHeight === undefined ? 1 : Number(pg.fitToHeight) }
  return {
    ...d, paper, land: pg.orientation === 'landscape', scale,
    margins: [inch(m.top, d.margins[0]), inch(m.right, d.margins[1]), inch(m.bottom, d.margins[2]), inch(m.left, d.margins[3])],
    header: inch(m.header, d.header), footer: inch(m.footer, d.footer),
    grid: flag(p.opts?.gridLines), heads: flag(p.opts?.headings), centerH: flag(p.opts?.horizontalCentered), centerV: flag(p.opts?.verticalCentered),
    down: pg.pageOrder !== 'overThenDown',
    first: flag(pg.useFirstPageNumber) && Number.isInteger(Number(pg.firstPageNumber)) ? Number(pg.firstPageNumber) : 1,
    hf: { ...(p.hf?.oddHeader !== undefined ? { oddHeader: p.hf.oddHeader } : {}), ...(p.hf?.oddFooter !== undefined ? { oddFooter: p.hf.oddFooter } : {}), ...(p.hf?.evenHeader !== undefined ? { evenHeader: p.hf.evenHeader } : {}), ...(p.hf?.evenFooter !== undefined ? { evenFooter: p.hf.evenFooter } : {}),
      ...(p.hf?.firstHeader !== undefined ? { firstHeader: p.hf.firstHeader } : {}), ...(p.hf?.firstFooter !== undefined ? { firstFooter: p.hf.firstFooter } : {}), differentOddEven: flag(p.hf?.differentOddEven), differentFirst: flag(p.hf?.differentFirst) },
  }
}

// ---------------- Ränder ----------------

export type Edge = 'top' | 'bottom' | 'left' | 'right' | 'header' | 'footer'
/** Ränder und der Abstand von Kopf- und Fußzeile, in Zoll wie in der Datei */
export type Margins = Record<Edge, number>
export const EDGES: Edge[] = ['top', 'bottom', 'left', 'right', 'header', 'footer']
const around = (tb: number, lr: number, hf: number): Margins => ({ top: tb, bottom: tb, left: lr, right: lr, header: hf, footer: hf })
/** Dieselben Maße wie in Excel; „Normal“ gilt auch ohne Angabe */
export const MARGIN_SETS = { normal: around(0.75, 0.7, 0.3), narrow: around(0.75, 0.25, 0.3), wide: around(1, 1, 0.5) }
export const marginsOf = (p: Print | undefined): Margins => { const out = { ...MARGIN_SETS.normal }; for (const k of EDGES) { const v = p?.margins?.[k]; if (v !== undefined && Number(v) >= 0) out[k] = Number(v) } return out }
const cents = (inches: number) => Math.round(inches * 254)
/** Zentimeter mit höchstens zwei Stellen, wie das Feld sie zeigt */
export const cmText = (inches: number, lang: 'de' | 'en'): string => { const s = String(cents(inches) / 100); return lang === 'de' ? s.replace('.', ',') : s }
/** Getippte Zentimeter in Zoll. Zeigte das Feld dasselbe schon vorher, bleibt der genaue Wert. null: keine Zahl */
export function readCm(text: string, was: number): number | null {
  const m = /^\d{1,3}(?:[.,]\d{1,2})?$/.exec(text.trim())
  if (!m) return null
  const cm = Number(m[0].replace(',', '.')), n = Math.round(cm * 100)
  return [was, ...Object.values(MARGIN_SETS).flatMap(x => Object.values(x))].find(x => cents(x) === n) ?? cm / 2.54
}
/** So viel muss in jeder Richtung für den Inhalt bleiben, in Millimetern */
const MIN_ROOM = 10
export function marginsFit(m: Margins, paper: Paper, land: boolean): boolean {
  const [a, b] = PAPERS[paper], w = land ? b : a, h = land ? a : b
  return w - (m.left + m.right) * INCH >= MIN_ROOM && h - (m.top + m.bottom) * INCH >= MIN_ROOM && (m.header + m.footer) * INCH < h
}

// ---------------- Kopf- und Fußzeile bearbeiten ----------------

export type HfLine = 'oddHeader' | 'oddFooter' | 'evenHeader' | 'evenFooter' | 'firstHeader' | 'firstFooter'
/** Links, Mitte, rechts */
export type Zone = 'L' | 'C' | 'R'
export const ZONES: Zone[] = ['L', 'C', 'R']
/** Felder einer Zeile, wie sie im Eingabefeld stehen */
const HF_FIELDS = { page: 'P', pages: 'N', date: 'D', time: 'T', file: 'F', sheet: 'A' } as const
/** Excel nimmt keine längere Zeile an */
export const HF_MAX = 255
/** Teile einer Zeile in der Schreibweise der Datei */
export function zonesOf(code: string | undefined): Record<Zone, string> {
  const out = { L: '', C: '', R: '' }
  for (const x of hfParts(code ?? '')) out[x[1] as Zone] += x.slice(2)
  return out
}
/** Text eines Teils für das Eingabefeld; more: Er hat Schriftangaben, ein Bild oder anderes, was das Feld nicht zeigt */
export function zoneText(raw: string): { text: string; more: boolean } {
  let text = '', more = false
  for (const x of raw.match(/&"[^"]*"|&K[^&]{0,6}|&\d+|&[\s\S]|[^&]+|&$/g) ?? []) {
    const f = Object.entries(HF_FIELDS).find(e => x === '&' + e[1])
    if (x[0] !== '&') text += x; else if (x === '&&') text += '&'; else if (f) text += `{${f[0]}}`; else more = true
  }
  return { text, more }
}
const zoneCode = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').split(/(\{(?:page|pages|date|time|file|sheet)\})/)
  .map((x, i) => i % 2 ? '&' + HF_FIELDS[x.slice(1, -1) as keyof typeof HF_FIELDS] : x.replace(/&/g, '&&')).join('')
/** Zeile mit neuen Texten; ein Teil, dessen Text derselbe ist, behält alles, was die Datei dafür angibt */
export function withZones(code: string | undefined, set: Partial<Record<Zone, string>>): string {
  const now = zonesOf(code), hit = ZONES.filter(z => set[z] !== undefined && set[z] !== zoneText(now[z]).text)
  if (!hit.length) return code ?? ''
  for (const z of hit) now[z] = zoneCode(set[z]!)
  return ZONES.map(z => now[z] && `&${z}${now[z]}`).join('')
}

// ---------------- In den Dialogen gewählt ----------------

/** Was geändert wurde; alles andere bleibt, wie die Datei es vorgibt. margins in Zoll; hf: neue Texte je Zeile und Teil; first und even: eigene Zeilen für die erste und für gerade Seiten */
export interface Over { land?: boolean; paper?: Paper; scale?: Scale; grid?: boolean; heads?: boolean; pageNums?: boolean; margins?: Partial<Margins>; centerH?: boolean; centerV?: boolean; hf?: Partial<Record<HfLine, Partial<Record<Zone, string>>>>; first?: boolean; even?: boolean }
/** Eine geänderte Zeile wäre länger, als Excel sie nimmt */
export const hfTooLong = (p: Print | undefined, o: Over): boolean => Object.entries(o.hf ?? {}).some(([k, set]) => { const old = p?.hf?.[k] ?? '', to = withZones(old, set); return to !== old && to.length > HF_MAX })
/** Fußzeilen, die gelten: die für gerade Seiten und die erste nur, wenn sie eingeschaltet sind */
const feet = (hf: Print['hf']) => (['oddFooter', 'evenFooter', 'firstFooter'] as const).filter(k => k === 'oddFooter' || flag(hf?.[k === 'evenFooter' ? 'differentOddEven' : 'differentFirst']))
/** Teile einer Zeile (links, Mitte, rechts), jeder mit seinem Zeichen davor */
const hfParts = (code: string): string[] => (code.match(/&"[^"]*"|&[\s\S]|[^&]+|&$/g) ?? []).reduce<string[]>((l, x) => { if (/^&[LCR]$/.test(x)) l.push(x); else if (l.length) l[l.length - 1] += x; else l.push('&C' + x); return l }, [])
const counts = (part: string) => /&P/.test(part.replace(/&&/g, ''))
export const hasPageNo = (p: Print | undefined): boolean => feet(p?.hf).some(k => hfParts(p?.hf?.[k] ?? '').some(counts))
/** Seitenangabe eines Teils samt ihrem Wort und dem Trennzeichen davor herausnehmen; übriger Text und Schrift bleiben. Leer: Es stand nichts anderes darin */
function dropPageNo(part: string): string {
  // Angaben zur Schrift und „&&“ stehen als Platzhalter im Text; Steuerzeichen kommen darin sonst nicht vor
  const looks: string[] = [], L = '(?:\u0002\\d+\u0002)*', gap = '\\s*[-–—·•|/,;:]?\\s*', core = `(?:(?<!\\p{L})(?:[Ss]eite|[Pp]age)${L}\\s*)?${L}&P(?:[+-]\\d+)?(?:${L}\\s*(?:/|von|of)\\s*${L}&N)?`
  let first = false, s = part.slice(2).replace(/&&|&"[^"]*"|&K(?:[0-9A-Fa-f]{6}|\d\d[+-]\d{3})|&\d+|&[BIUEXYSOH]/g, x => x === '&&' ? '\u0001' : `\u0002${looks.push(x) - 1}\u0002`)
  const text = (x: string) => x.replace(/\u0002\d+\u0002|\s/g, '')
  for (const x of [`${L}[([]\\s*${core}\\s*[)\\]]`, L + core]) s = s.replace(new RegExp(gap + x, 'gu'), (all: string, at: number, whole: string) => { if (!text(whole.slice(0, at))) first = true; return (all.match(/\u0002\d+\u0002/g) ?? []).join('') })
  // Stand sie am Anfang, bleibt das Trennzeichen dahinter nicht allein stehen
  if (first) s = s.replace(new RegExp(`^(${L})${gap}`), '$1')
  if (!text(s)) return ''
  // Eine Ziffer gleich hinter der Schriftgröße gehörte sonst zu ihr
  return part.slice(0, 2) + s.replace(/\u0002(\d+)\u0002(?=(\d)?)/g, (_, i: string, digit?: string) => looks[Number(i)] + (digit && /^&\d+$/.test(looks[Number(i)]) ? ' ' : '')).replace(/\u0001/g, '&&')
}
/** Seitenzahl in die Zeile setzen, in die Mitte oder an den nächsten freien Platz; off: herausnehmen. Was sonst darin steht, bleibt. */
function pageNo(code: string, word: string, off: boolean): string | null {
  const l = hfParts(code)
  if (off) return l.map(x => counts(x) ? dropPageNo(x) : x).join('') || null
  if (l.some(counts)) return code
  const text = `${word} &P / &N`, free = ['&C', '&R', '&L'].find(x => !l.some(y => y.startsWith(x) && y.length > 2))
  return free ? [...l.filter(x => x !== free), free + text].sort((a, b) => 'LCR'.indexOf(a[1]) - 'LCR'.indexOf(b[1])).join('') : l.map(x => x.startsWith('&C') ? `${x} · ${text}` : x).join('')
}
/** Angaben, die sich durch das Gewählte im Blatt ändern (Schritt „print“, outline.ts); leer: nichts. word: „Seite“ vor der Seitenzahl. Längere Zeilen als 255 Zeichen lehnt Excel ab. */
export function printChange(p: Print | undefined, o: Over, word: string): Record<string, string | null> {
  const now = setupOf(p), c: Record<string, string | null> = {}
  if (o.land !== undefined && o.land !== now.land) c['page.orientation'] = o.land ? 'landscape' : 'portrait'
  if (o.paper && (p?.page?.paperSize === undefined ? o.paper !== now.paper : EXCEL_PAPER[p.page.paperSize] !== o.paper)) c['page.paperSize'] = PAPER_CODE[o.paper]
  // Der Maßstab steht immer ganz im Schritt: Halb zurückgenommen ergäbe er einen, den niemand gewählt hat
  if (o.scale && JSON.stringify(o.scale) !== JSON.stringify(now.scale)) Object.assign(c, o.scale.k === 'pct' ? { fit: null, 'page.scale': o.scale.pct === 100 ? null : String(o.scale.pct) } : { fit: '1', 'page.fitToWidth': String(o.scale.w), 'page.fitToHeight': String(o.scale.h) })
  if (o.grid !== undefined && o.grid !== now.grid) { c['opts.gridLines'] = o.grid ? '1' : null; if (o.grid && p?.opts?.gridLinesSet !== undefined && !flag(p.opts.gridLinesSet)) c['opts.gridLinesSet'] = null }
  if (o.heads !== undefined && o.heads !== now.heads) c['opts.headings'] = o.heads ? '1' : null
  if (o.pageNums !== undefined && o.pageNums !== hasPageNo(p)) for (const k of feet(p?.hf)) { const old = p?.hf?.[k] ?? '', to = pageNo(old, word, !o.pageNums); if ((to ?? '') !== old && (to?.length ?? 0) <= HF_MAX) c[`hf.${k}`] = to }
  if (o.margins) {
    // Fehlt die Angabe bisher ganz, stehen danach alle sechs da: Was fehlt, ergänzt sonst jedes Programm anders
    const was = marginsOf(p), set = EDGES.filter(k => o.margins![k] !== undefined && Math.abs(o.margins![k]! - was[k]) > 1e-9)
    for (const k of p?.margins || !set.length ? set : EDGES) c[`margins.${k}`] = String(Number((o.margins[k] ?? was[k]).toFixed(12)))
  }
  if (o.centerH !== undefined && o.centerH !== now.centerH) c['opts.horizontalCentered'] = o.centerH ? '1' : null
  if (o.centerV !== undefined && o.centerV !== now.centerV) c['opts.verticalCentered'] = o.centerV ? '1' : null
  for (const [k, set] of Object.entries(o.hf ?? {})) { const old = p?.hf?.[k] ?? '', to = withZones(old, set); if (to !== old && to.length <= HF_MAX) c[`hf.${k}`] = to || null }
  if (o.first !== undefined && o.first !== !!now.hf.differentFirst) c['hf.differentFirst'] = o.first ? '1' : null
  if (o.even !== undefined && o.even !== !!now.hf.differentOddEven) c['hf.differentOddEven'] = o.even ? '1' : null
  // Ohne Papierformat nähme Excel Letter statt des A4, das der Dialog zeigt
  if (Object.values(c).some(v => v !== null) && p?.page?.paperSize === undefined) c['page.paperSize'] ??= PAPER_CODE[now.paper]
  return c
}
/** Einrichtung eines Blatts mit dem Gewählten */
export const chosen = (p: Print | undefined, o: Over, word: string): Setup => setupOf(applyPrint(p, printChange(p, o, word)))

/** Papier in Pixeln (96 dpi) und der Platz für den Inhalt */
export function pageSize(s: Setup): { w: number; h: number; textW: number; textH: number } {
  const [pw, ph] = PAPERS[s.paper], w = (s.land ? ph : pw) * MM, h = (s.land ? pw : ph) * MM
  return { w, h, textW: Math.max(10, w - (s.margins[1] + s.margins[3]) * MM), textH: Math.max(10, h - (s.margins[0] + s.margins[2]) * MM) }
}

// ---------------- Seiten einteilen ----------------

export interface Cut {
  /** Ausdehnung je Zeile oder Spalte in Pixeln, 0 für ausgeblendete */
  size: (i: number) => number
  from: number; to: number
  /** Umbruch vor diesen Zeilen oder Spalten */
  breaks?: ReadonlySet<number>
  /** Wiederholte Zeilen oder Spalten (Drucktitel) */
  title?: [number, number]
  /** Platz je Seite in Pixeln (vor dem Verkleinern) */
  room: number
}
const sum = (size: (i: number) => number, a: number, b: number) => { let n = 0; for (let i = a; i <= b; i++) n += size(i); return n }
/** Zerlegt from…to in Abschnitte, die auf eine Seite passen. Jede Seite hat mindestens einen sichtbaren Eintrag; ausgeblendete zählen nicht. Titel kehren auf den Seiten wieder, die hinter ihnen beginnen. */
export function cut(c: Cut): [number, number][] {
  const out: [number, number][] = []
  for (let i = c.from; i <= c.to;) {
    const rep = c.title && i > c.title[1] ? c.title : null, room = c.room - (rep ? sum(c.size, rep[0], rep[1]) : 0)
    let j = i, used = 0, shown = 0
    while (j <= c.to) {
      if (j > i && c.breaks?.has(j)) break
      const s = c.size(j)
      if (shown > 0 && used + s > room + 0.01) break
      used += s; if (s > 0) shown++
      j++
    }
    out.push([i, Math.max(j, i + 1) - 1]); i = Math.max(j, i + 1)
  }
  return out.filter(([a, b]) => sum(c.size, a, b) > 0)
}

export interface PagePlan { area: number; r: [number, number]; c: [number, number]; titleRows?: [number, number]; titleCols?: [number, number] }
export interface SheetInput {
  area: Area[]
  rowSize: (r: number) => number; colSize: (c: number) => number
  rows?: [number, number]; cols?: [number, number]
  rowBreaks?: number[]; colBreaks?: number[]
}
export interface SheetPlan { scale: number; pages: PagePlan[] }

/** Der Maßstab ergibt sich aus der Einrichtung; beim Anpassen an die Seite wird verkleinert (nie vergrößert), bis es passt. Umbrüche von Hand gelten nicht in der Richtung, die angepasst wird. */
export function planSheet(inp: SheetInput, s: Setup): SheetPlan {
  const size = pageSize(s), head = s.heads
  const roomW = size.textW, roomH = size.textH
  const hw = head ? HEAD_W : 0, hh = head ? HEAD_H : 0
  const fit = s.scale.k === 'fit' ? s.scale : null
  const pages = (scale: number): PagePlan[] => {
    const out: PagePlan[] = [], fits = (t: [number, number] | undefined, of: (i: number) => number, room: number) => t && sum(of, t[0], t[1]) < room ? t : undefined
    // Titel, die eine ganze Seite füllten, ließen keinen Platz für den Inhalt
    const tr = fits(inp.rows, inp.rowSize, roomH / scale - hh), tc = fits(inp.cols, inp.colSize, roomW / scale - hw)
    inp.area.forEach((a, n) => {
      const rows = cut({ size: inp.rowSize, from: a[0], to: a[2], breaks: fit && fit.h > 0 ? undefined : new Set(inp.rowBreaks), title: tr && tr[1] < a[2] ? tr : undefined, room: (roomH) / scale - hh })
      const cols = cut({ size: inp.colSize, from: a[1], to: a[3], breaks: fit && fit.w > 0 ? undefined : new Set(inp.colBreaks), title: tc && tc[1] < a[3] ? tc : undefined, room: (roomW) / scale - hw })
      const one = (r: [number, number], c: [number, number]): PagePlan => ({ area: n, r, c, ...(tr && r[0] > tr[1] ? { titleRows: tr } : {}), ...(tc && c[0] > tc[1] ? { titleCols: tc } : {}) })
      if (s.down) for (const c of cols) for (const r of rows) out.push(one(r, c))
      else for (const r of rows) for (const c of cols) out.push(one(r, c))
    })
    return out
  }
  if (!fit) { const scale = (s.scale as { pct: number }).pct / 100; return { scale, pages: pages(scale) } }
  // Anfangswert aus den Gesamtmaßen, dann so lange verkleinern, bis die Seitenzahl stimmt
  const width = Math.max(...inp.area.map(a => sum(inp.colSize, a[1], a[3]))), height = Math.max(...inp.area.map(a => sum(inp.rowSize, a[0], a[2])))
  let scale = Math.min(1, fit.w > 0 ? (roomW * fit.w) / Math.max(1, width + hw) : 1, fit.h > 0 ? (roomH * fit.h) / Math.max(1, height + hh) : 1)
  scale = Math.max(0.1, scale)
  let plan = pages(scale)
  const over = (p: PagePlan[]) => inp.area.some((_, n) => {
    const l = p.filter(x => x.area === n)
    return fit.w > 0 && new Set(l.map(x => x.c[0])).size > fit.w || fit.h > 0 && new Set(l.map(x => x.r[0])).size > fit.h
  })
  for (let i = 0; i < 80 && scale > 0.1 && over(plan); i++) { scale = Math.max(0.1, scale * 0.97); plan = pages(scale) }
  return { scale, pages: plan }
}

// ---------------- Kopf- und Fußzeilen ----------------

export interface HfContext { page: number; pages: number; file: string; sheet: string; now: Date; lang: 'de' | 'en' }
export interface Band3 { l: string; c: string; r: string }
/** Zerlegt eine Zeile in der Schreibweise von Excel: &L, &C, &R teilen, &P Seite, &N Seitenzahl, &F Datei, &A Blatt, &D Datum, &T Zeit, && das Zeichen &. Schrift- und Farbangaben fallen weg. */
export function hfText(code: string | undefined, x: HfContext): Band3 {
  const out: Band3 = { l: '', c: '', r: '' }
  if (!code) return out
  let at: keyof Band3 = 'c'
  const p = (n: number) => String(n).padStart(2, '0'), d = x.now
  const date = x.lang === 'de' ? `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}` : `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (ch !== '&') { out[at] += ch; continue }
    const n = code[++i]
    if (n === undefined) break
    if (n === 'L') at = 'l'; else if (n === 'C') at = 'c'; else if (n === 'R') at = 'r'
    else if (n === '&') out[at] += '&'
    else if (n === 'P') out[at] += String(x.page)
    else if (n === 'N') out[at] += String(x.pages)
    else if (n === 'F') out[at] += x.file
    else if (n === 'A') out[at] += x.sheet
    else if (n === 'D') out[at] += date
    else if (n === 'T') out[at] += `${p(d.getHours())}:${p(d.getMinutes())}`
    else if (n === '"') { const e = code.indexOf('"', i + 1); i = e < 0 ? code.length : e }
    else if (n === 'K') i += 6
    else if (/\d/.test(n)) { while (/\d/.test(code[i + 1] ?? '')) i++ }
  }
  return out
}
/** Die Zeilen für Seite page (1-basiert, gezählt ab der ersten Seite des Ausdrucks) */
export function bandsFor(hf: HeadFoot, page: number, x: Omit<HfContext, 'page'>, first: number, firstOnSheet: boolean): { head: Band3; foot: Band3 } {
  const n = page + first - 1, ctx = { ...x, page: n }
  let h = hf.oddHeader, f = hf.oddFooter
  if (hf.differentOddEven && n % 2 === 0) { h = hf.evenHeader; f = hf.evenFooter }
  if (hf.differentFirst && firstOnSheet) { h = hf.firstHeader; f = hf.firstFooter }
  return { head: hfText(h, ctx), foot: hfText(f, ctx) }
}
// [/feature:officeprint]
