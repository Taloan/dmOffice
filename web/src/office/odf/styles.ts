// Formatvorlagen und Zahlenformate aus content.xml und styles.xml einer OpenDocument-Datei: Gelesen werden die Eigenschaften je Vorlage samt Eltern.
import { type FormatInfo } from '../xlsx/format.ts'
import { scan } from '../xlsx/xml.ts'
import type { Line, Style } from '../table.ts'
import { attrs, pt } from './xml.ts'
// [feature:cellformat]
import { cellFormats } from '../table.ts'
import { addPart, newCode, type OdfCode, odfFormat, quoted } from './numberStyle.ts'
// [/feature:cellformat]

export interface RawStyle { family: string; name: string; parent?: string; data?: string; list?: string; level?: number; p: Record<string, string> }
type Num = { kind: string; name: string; d?: number; grouping: boolean; sci: boolean; fraction: boolean; symbol: string; fixed: string; date: boolean; time: boolean; mapped: boolean }

const CURRENCY: [RegExp, string][] = [[/€|EUR/i, 'EUR'], [/£|GBP/i, 'GBP'], [/[¥￥]|JPY/i, 'JPY'], [/CHF|SFr/i, 'CHF'], [/US\$|USD|\$/, 'USD']]
const NUM_KINDS = new Set(['number-style', 'percentage-style', 'currency-style', 'date-style', 'time-style', 'text-style', 'boolean-style'])
const PROPS = new Set(['text-properties', 'paragraph-properties', 'table-cell-properties', 'table-column-properties', 'table-row-properties', 'table-properties', 'graphic-properties', 'section-properties', 'list-level-properties'])

function numberFormat(n: Num): FormatInfo {
  const other = n.fixed.replace(/[%\s  ()+-]/g, '')
  switch (n.kind) {
    case 'percentage-style': return { nf: { k: 'pct', d: n.d ?? 0 }, ...(other ? { lossy: true } : {}) }
    case 'currency-style': {
      const cur = CURRENCY.find(([r]) => r.test(n.symbol))?.[1], d = n.d ?? 2
      if (!cur) return { nf: { k: 'num', d }, lossy: true }
      return { nf: { k: 'cur', cur, ...(d !== 2 ? { d } : {}) }, ...(other ? { lossy: true } : {}) }
    }
    case 'date-style': return { nf: { k: 'date' }, date: true, ...(n.time ? { time: true } : {}) }
    case 'time-style': return { time: true }
    case 'text-style': return { nf: { k: 'text' } }
    case 'number-style': {
      if (n.sci || n.fraction) return { lossy: true }
      if (n.d === undefined) return other ? { lossy: true } : {}
      if (!n.d && !n.grouping) return other ? { lossy: true } : { whole: true }
      return { nf: { k: 'num', d: n.d }, ...(other ? { lossy: true } : {}) }
    }
    default: return {}
  }
}

// [feature:doclevels]
/** Überschriften heißen 1., 1.1, 1.1.1 */
export const outlineSuffix = (level: number) => level === 1 ? '.' : ''
// [/feature:doclevels]
export class OdfStyles {
  readonly styles = new Map<string, RawStyle>()
  readonly defaults = new Map<string, Record<string, string>>()
  readonly numbers = new Map<string, FormatInfo>()
  readonly codes = new Map<string, OdfCode>() // [feature:cellformat]
  /** Listenvorlagen: Art je Ebene („bullet“ oder „number“) */
  readonly lists = new Map<string, ('bullet' | 'number')[]>()
  /** Zählart je Ebene einer Listenvorlage („1“, „a“, „i“ …) */
  readonly listFormats = new Map<string, string[]>()
  /** Überschriften sind nummeriert */
  outlineNumbers = false
  // [feature:doclevels]
  /** Gliederungsebenen (ab 1), deren Nummer genauso aussieht wie „Überschriften nummerieren“ im Dokument */
  readonly outline = new Set<number>()
  /** So viele Ebenen zeigt die Nummer, je Ebene einer Listenvorlage */
  readonly shown = new Map<string, number[]>()
  // [/feature:doclevels]
  /** Namen der Kopf- und Fußzeilen mit Inhalt, Seitenvorlage */
  headers = false

  /** Spalten und Hintergrundbild eines Rahmens mitlesen: Sie stehen als eigene Elemente in seinen Eigenschaften */

  /** content.xml oder styles.xml */
  read(xml: string) {
    let cur: RawStyle | null = null, def: string | null = null, num: Num | null = null, inText = '', list: string | null = null
    let code: OdfCode | null = null, cut = true // [feature:cellformat]
    scan(xml, {
      open: (n, a) => {
        if (num) {
          const x = attrs(a)
          if (code) addPart(code, n, x, cut) // [feature:cellformat]
          if (n === 'number') { if (x['number:decimal-places'] !== undefined) num.d = Number(x['number:decimal-places']) || 0; num.grouping ||= x['number:grouping'] === 'true' }
          else if (n === 'scientific-number') num.sci = true
          else if (n === 'fraction') num.fraction = true
          else if (n === 'currency-symbol') inText = 'symbol'
          else if (n === 'text') inText = 'fixed'
          else if (n === 'map') num.mapped = true
          else if (/^(day|month|year|day-of-week|week-of-year|quarter|era)$/.test(n)) num.date = true
          else if (/^(hours|minutes|seconds|am-pm)$/.test(n)) num.time = true
          return
        }
        if (cellFormats.on && NUM_KINDS.has(n)) { code = newCode(attrs(a)['number:language']); cut = attrs(a)['number:truncate-on-overflow'] !== 'false' } // [feature:cellformat]
        if (NUM_KINDS.has(n)) { num = { kind: n, name: attrs(a)['style:name'] ?? '', grouping: false, sci: false, fraction: false, symbol: '', fixed: '', date: false, time: false, mapped: false }; return }
        const x = attrs(a)
        if (n === 'style') {
          const name = x['style:name'] ?? '', family = x['style:family'] ?? ''
          cur = { family, name, ...(x['style:parent-style-name'] ? { parent: x['style:parent-style-name'] } : {}), ...(x['style:data-style-name'] ? { data: x['style:data-style-name'] } : {}), ...(x['style:list-style-name'] ? { list: x['style:list-style-name'] } : {}), ...(x['style:default-outline-level'] ? { level: Number(x['style:default-outline-level']) } : {}), p: {} }
          this.styles.set(`${family}:${name}`, cur)
        } else if (n === 'default-style') { def = x['style:family'] ?? ''; this.defaults.set(def, this.defaults.get(def) ?? {}) }
        else if (n === 'list-style') { list = x['style:name'] ?? ''; this.lists.set(list, []) }
        else if (n === 'outline-level-style' && x['style:num-format']) {
          this.outlineNumbers = true
          // [feature:doclevels]
          const l = Number(x['text:level'])
          if (x['style:num-format'] === '1' && (Number(x['text:display-levels']) || 1) === l && !x['style:num-prefix'] && (x['style:num-suffix'] ?? '') === outlineSuffix(l) && l <= 9 && (x['text:start-value'] ?? '1') === '1') this.outline.add(l)
          // [/feature:doclevels]
        }
        else if (list !== null && (n === 'list-level-style-number' || n === 'list-level-style-bullet' || n === 'list-level-style-image')) {
          const l = this.lists.get(list)!; const at = Math.max(0, (Number(x['text:level']) || 1) - 1)
          if (n === 'list-level-style-number' && x['text:display-levels']) { const s = this.shown.get(list) ?? []; s[at] = Number(x['text:display-levels']); this.shown.set(list, s) } // [feature:doclevels]
          l[at] = n === 'list-level-style-number' ? 'number' : 'bullet'; if (n === 'list-level-style-number') { const f = this.listFormats.get(list) ?? []; f[at] = x['style:num-format'] ?? '1'; this.listFormats.set(list, f) }
        }
        else if (PROPS.has(n)) {
          const target = cur ? cur.p : def !== null ? this.defaults.get(def) : null
          if (target) for (const [k, v] of Object.entries(x)) target[`${n.replace(/-properties$/, '')}.${k.slice(k.indexOf(':') + 1)}`] = v
        }
        else if (n === 'header' || n === 'footer' || n === 'header-left' || n === 'footer-left') this.headers = true
      },
      text: s => {
        if (code && num && inText) code.code += inText === 'symbol' ? `[$${s.trim()}]` : quoted(s, num.kind, code.lang) // [feature:cellformat]
        if (num && inText && s.trim() !== '') num[inText === 'symbol' ? 'symbol' : 'fixed'] += s; else if (num && inText === 'fixed') num.fixed += s
      },
      close: n => {
        if (num && code && NUM_KINDS.has(n)) { this.codes.set(num.name, code); code = null } // [feature:cellformat]
        if (num && NUM_KINDS.has(n)) { this.numbers.set(num.name, numberFormat(num)); num = null }
        else if (n === 'style') cur = null
        else if (n === 'default-style') def = null
        else if (n === 'list-style') list = null
        else if (n === 'currency-symbol' || n === 'text') inText = ''
      },
    })
  }

  /** Eigenschaften einer Vorlage mit allen Eltern und den Vorgaben der Familie */
  resolve(family: string, name: string | undefined): { p: Record<string, string>; data?: string; level?: number; list?: string } {
    const chain: RawStyle[] = []
    for (let n = name, i = 0; n && i < 20; i++) { const s = this.styles.get(`${family}:${n}`); if (!s) break; chain.unshift(s); n = s.parent }
    const p: Record<string, string> = { ...this.defaults.get(family) }
    let data: string | undefined, level: number | undefined, list: string | undefined
    for (const s of chain) { Object.assign(p, s.p); if (s.data) data = s.data; if (s.level !== undefined) level = s.level; if (s.list) list = s.list }
    return { p, ...(data ? { data } : {}), ...(level !== undefined ? { level } : {}), ...(list ? { list } : {}) }
  }
  // [feature:cellformat]
  format(data: string | undefined): FormatInfo {
    const code = data ? this.codes.get(data) : undefined
    return code && odfFormat(code, n => this.codes.get(n)) || (data && this.numbers.get(data)) || {}
  }
  // [feature:cellformat:else]
  // format(data: string | undefined): FormatInfo { return (data && this.numbers.get(data)) || {} }
  // [/feature:cellformat]
}

/** Rahmen: „0.74pt solid #000000“ */
const border = (v: string | undefined): Line | undefined => {
  if (!v || /^\s*(none|hidden)\b/.test(v) || /^\s*0(\.0+)?(pt|cm|in|mm)?\s/.test(v)) return undefined
  const w = pt(v.trim().split(/\s+/)[0])
  // [feature:cellformat]
  if (cellFormats.on) {
    const wide = w !== undefined && w >= 1.3, kind = /\b(dotted|fine-dashed|dashed|dash-dot-dot|dash-dot|double(?:-thin)?)\b/.exec(v)?.[1]
    if (kind) return kind.startsWith('double') ? 6 : kind === 'dotted' ? 5 : kind === 'dash-dot' ? wide ? 10 : 9 : kind === 'dash-dot-dot' ? wide ? 12 : 11 : wide ? 8 : 4
    return w === undefined || w >= .4 && !wide ? 1 : w < .4 ? 7 : w < 2.1 ? 3 : 2
  }
  // [/feature:cellformat]
  return w !== undefined && w >= 1.5 ? 2 : 1
}
const HEX = /^#[0-9a-f]{6}$/i
const name = (v: string | undefined) => v?.replace(/^['"]|['"]$/g, '').trim() || undefined

/** Aussehen einer Zelle aus den Eigenschaften; base: die Vorgabe des Blatts (Schriftart und -größe, die nicht als eigene Angabe zählen) */
export function cellStyle(p: Record<string, string>, base: Record<string, string>): Style {
  const s: Style = {}
  if (p['text.font-weight'] === 'bold' || Number(p['text.font-weight']) >= 600) s.b = true
  if (p['text.font-style'] === 'italic' || p['text.font-style'] === 'oblique') s.i = true
  if (p['text.text-underline-style'] && p['text.text-underline-style'] !== 'none') s.u = true
  if (p['text.text-line-through-style'] && p['text.text-line-through-style'] !== 'none') s.st = true
  const ff = name(p['text.font-name'] ?? p['text.font-family']), bf = name(base['text.font-name'] ?? base['text.font-family'])
  if (ff && ff !== bf && /^[\p{L}\p{M}\p{N} ._-]{1,60}$/u.test(ff)) s.ff = ff
  const fs = pt(p['text.font-size']), bs = pt(base['text.font-size'])
  if (fs && fs > 0 && Math.abs(fs - (bs ?? 10)) > .05) s.fs = Math.min(400, Math.round(fs * 10) / 10)
  const c = p['text.color']; if (c && HEX.test(c) && c.toLowerCase() !== '#000000') s.c = c
  const bg = p['table-cell.background-color']; if (bg && HEX.test(bg)) s.bg = bg
  const al = p['paragraph.text-align']
  if (cellFormats.on && al === 'justify') s.al = p['paragraph.text-justify'] === 'distribute' ? 'dist' : 'justify' // [feature:cellformat]
  if (al === 'center') s.al = 'center'; else if (al === 'end' || al === 'right') s.al = 'right'; else if (al === 'left') s.al = 'left'
  const va = p['table-cell.vertical-align']; if (va === 'middle') s.va = 'middle'; else if (va === 'top') s.va = 'top'
  if (p['table-cell.wrap-option'] === 'wrap') s.wrap = true
  if (p['table-cell.shrink-to-fit'] === 'true') s.fit = true
  for (const [k, side] of [['bt', 'top'], ['br', 'right'], ['bb', 'bottom'], ['bl', 'left']] as const) { const l = border(p[`table-cell.border-${side}`] ?? p['table-cell.border']); if (l) s[k] = l }
  // [feature:cellformat]
  if (cellFormats.on) {
    const color = (v: string | undefined) => { const c = /#[0-9a-f]{6}\b/i.exec(v ?? '')?.[0]; return c && c !== '#000000' ? c.toUpperCase() : undefined }
    for (const [k, side] of [['bt', 'top'], ['br', 'right'], ['bb', 'bottom'], ['bl', 'left']] as const) { const c = s[k] && color(p[`table-cell.border-${side}`] ?? p['table-cell.border']); if (c) s[`${k}c`] = c }
    const down = p['table-cell.diagonal-tl-br'], up = p['table-cell.diagonal-bl-tr'], dd = border(down), du = border(up), dc = color(dd ? down : up)
    if (dd) s.dd = dd; if (du) s.du = du; if ((dd || du) && dc) s.dc = dc
    if (s.u && p['text.text-underline-type'] === 'double') s.ud = true
    const vp = /^\s*(super|sub|-?\d)/.exec(p['text.text-position'] ?? '')?.[1]; if (vp && vp !== '0') s.vp = vp === 'sub' || vp[0] === '-' ? 'sub' : 'sup'
  }
  // [/feature:cellformat]
  const rot = Number(p['table-cell.rotation-angle'])
  if (rot && Number.isFinite(rot)) { const r = rot > 180 ? rot - 360 : rot; if (Math.abs(r) <= 90 && Number.isInteger(r)) s.rot = r }
  const ind = pt(p['paragraph.margin-left']); if (ind && ind > 0) s.ind = Math.min(15, Math.max(1, Math.round(ind / 10)))
  return s
}
