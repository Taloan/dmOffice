// Dokument (.dmdoc): was es geben kann. ProseMirror prüft damit jede geladene Datei und jeden eingefügten Inhalt.
// Jede Änderung ist bei ProseMirror ein Einzelschritt (Step) mit JSON-Form. Das gemeinsame Bearbeiten (together.ts) folgt dem Verfahren
// von prosemirror-collab: Der Server vergibt die Reihenfolge der Schritte, die Geräte passen ihre eigenen daran an. Das ist
// derselbe Aufbau wie bei der Tabelle (Einzelschritte, Reihenfolge vom Server). Yjs bräuchte eine zweite, eigene Form des Dokuments
// samt Verlauf in der Datei. Bilder stehen deshalb nicht in den Schritten, sondern mit Nummer unter files (format.ts).
// Neue Knoten, Marken und Attribute erhöhen DOC_FORMAT (together.ts); ob eine Datei damit Version 2 braucht, entscheidet docJson (format.ts).
// Rechnende Tabelle: Knoten „calc“ mit einem Blatt im Format .dmtable; ihre Einzelschritte sind die Ops der Tabelle (calc.ts).
// Ein Feld „value“ im Text zeigt den Wert einer ihrer Zellen.
import { okNumbering } from './levels.ts' // [feature:doclevels]
import { okComments } from './commentStore.ts' // [feature:doccomments]
import { okAt, okBlockTrack, okBy, okId } from './trackChanges.ts' // [feature:doctrack]
import { MAX_NOTE, okNote } from './footnote.ts' // [feature:docfootnote]
import { Schema, type DOMOutputSpec, type MarkSpec, type Node, type NodeSpec } from 'prosemirror-model'
import { tableNodes } from 'prosemirror-tables'
import { okPage } from './setup.ts' // [feature:docpage]
import { okBand } from './setup.ts' // [feature:dochead]
import { okData, okDef, okSize } from './figureData.ts'  // [feature:docchart]
import { entry, okEntries, okLevels, type TocEntry, tocMax, tocText } from './toc.ts' // [feature:doctoc]
import { FONT_SIZES } from '../fontStep.ts'
import { CALC_COLS, CALC_ROWS, type CalcAttrs, calcId, fits, okPriv, okTable, publicSpec, publicText, readCalc } from './calc.ts'

export const FONTS: [string, string][] = [['Arial', 'sans-serif'], ['Calibri', 'sans-serif'], ['Cambria', 'serif'], ['Courier New', 'monospace'], ['Georgia', 'serif'], ['Times New Roman', 'serif'], ['Trebuchet MS', 'sans-serif'], ['Verdana', 'sans-serif']]
export const SIZES = FONT_SIZES
/** Schriftgröße der Formatvorlagen in Punkt, wie in TEXT_CSS (look.ts); alle anderen haben die Standardgröße */
export const STYLE_SIZE: Record<string, number> = { title: 26, h1: 19, h2: 15, h3: 12.5 }
export const TEXT_SIZE = 11
const ownFont = (v: unknown): v is string => FONTS.some(f => f[0] === v)
export const shownFont = (name: string, _as?: string | null): string => name
export const okFont = ownFont
export const fontStack = (name: string, _as?: string | null) => `"${name}", ${FONTS.find(f => f[0] === name)?.[1] ?? 'sans-serif'}`
const fontData = (_name: string, _as: string | null): Record<string, string> => ({})

const ALIGN = ['left', 'center', 'right', 'justify']
export const MAX_INDENT = 8
const check = (name: string, ok: (v: any) => boolean) => (v: unknown) => { if (!ok(v)) throw new RangeError(`Ungültig: ${name}`) }
const orNull = (ok: (v: any) => boolean) => (v: unknown) => v === null || ok(v)
const ID = /^[a-z0-9]{4,40}$/
const HEX = /^#[0-9a-f]{6}$/i
const isHex = (v: unknown) => typeof v === 'string' && HEX.test(v)
const isInt = (a: number, b: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= a && (v as number) <= b

/** Nur Adressen, die ein Link haben darf; ohne Angabe gilt https. Sonst null. */
export function safeHref(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  // Browser überlesen Steuerzeichen und Umbrüche in Adressen
  const s = raw.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, '').replace(/\s+/g, ' ').trim()
  if (!s || s.length > 4000) return null
  if (/^(https?:\/\/[^\s/]|mailto:[^\s]|tel:[^\s])/i.test(s)) return s.replace(/ /g, '%20')
  if (/^[^\s@/:]+@[^\s@/:]+\.[a-z]{2,}$/i.test(s)) return 'mailto:' + s
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#][^\s]*)?$/i.test(s)) return 'https://' + s
  return null
}

/** Farbe aus dem Browser (rgb(…) oder #…) als #rrggbb; Durchsichtiges und Unbekanntes: null. */
export function hexColor(v: string): string | null {
  v = v.trim()
  if (HEX.test(v)) return v.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + [...v.slice(1)].map(c => c + c).join('').toLowerCase()
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+)%?)?\s*\)$/.exec(v)
  if (!m || m[4] === '0') return null
  return '#' + [m[1], m[2], m[3]].map(x => Math.min(255, +x).toString(16).padStart(2, '0')).join('')
}

const blockAttrs = {
  align: { default: null, validate: check('align', orNull(v => ALIGN.includes(v))) },
  indent: { default: 0, validate: check('indent', isInt(0, MAX_INDENT)) },
  // [feature:doctrack]
  // Absatzmarke neu oder gelöscht (trackChanges.ts)
  trk: { default: null, validate: check('trk', okBlockTrack) },
  // [/feature:doctrack]
}
const readBlock = (el: HTMLElement) => {
  const a = el.style.textAlign || el.getAttribute('align') || ''
  return { align: ALIGN.includes(a) && a !== 'left' ? a : null, indent: Math.min(MAX_INDENT, Math.max(0, parseInt(el.dataset.indent ?? '', 10) || 0)) }
}
const writeBlock = (n: Node): Record<string, string> => ({
  ...(n.attrs.align ? { style: `text-align:${n.attrs.align}` } : {}), ...(n.attrs.indent ? { 'data-indent': String(n.attrs.indent) } : {}),
  ...(n.attrs.trk ? { 'data-trk': n.attrs.trk.k } : {}), // [feature:doctrack]
})

const cells = tableNodes({
  tableGroup: 'block', cellContent: 'block+',
  cellAttributes: {
    bg: { default: null, validate: check('bg', orNull(isHex)), getFromDOM: el => hexColor(el.style.backgroundColor), setDOMAttr: (v, a) => { if (v) a.style = (a.style || '') + `background-color:${v};` } },
  },
})

const nodes: Record<string, NodeSpec> = {
  doc: {
    content: 'block+',
    attrs: {
      // [feature:docpage]
      page: { default: null, validate: check('page', okPage) },
      // [/feature:docpage]
      // [feature:dochead]
      head: { default: null, validate: check('head', okBand) }, foot: { default: null, validate: check('foot', okBand) },
      // [/feature:dochead]
      // [feature:doccomments]
      comments: { default: null, validate: check('comments', okComments) },
      // [/feature:doccomments]
      // [feature:doclevels]
      headnum: { default: false, validate: 'boolean' },
      // [/feature:doclevels]
      // [feature:doctrack]
      track: { default: false, validate: 'boolean' },
      // [/feature:doctrack]
    },
  },
  paragraph: { content: 'inline*', group: 'block', attrs: blockAttrs, parseDOM: [{ tag: 'p', getAttrs: readBlock }, { tag: 'div', getAttrs: readBlock, priority: 10 }], toDOM: n => ['p', writeBlock(n), 0] },
  title: { content: 'inline*', group: 'block', defining: true, attrs: blockAttrs, parseDOM: [{ tag: 'h1[data-title]', getAttrs: readBlock, priority: 60 }], toDOM: n => ['h1', { 'data-title': '', ...writeBlock(n) }, 0] },
  heading: {
    content: 'inline*', group: 'block', defining: true, attrs: { ...blockAttrs, level: { default: 1, validate: check('level', isInt(1, 4)) } },
    parseDOM: [1, 2, 3, 4, 5, 6].map(l => ({ tag: 'h' + l, getAttrs: (el: HTMLElement) => ({ ...readBlock(el), level: Math.min(4, l) }) })),
    toDOM: n => ['h' + n.attrs.level, writeBlock(n), 0],
  },
  quote: { content: 'block+', group: 'block', defining: true, parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
  rule: { group: 'block', parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] },
  page_break: { group: 'block', parseDOM: [{ tag: 'div[data-page-break]', priority: 60 }], toDOM: () => ['div', { 'data-page-break': '' }] },
  bullet_list: { content: 'list_item+', group: 'block list', parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
  ordered_list: {
    content: 'list_item+', group: 'block list', attrs: { order: { default: 1, validate: check('order', isInt(0, 1e6)) },
      // [feature:doclevels]
      numbering: { default: 'decimal', validate: check('numbering', okNumbering) },
      // [/feature:doclevels]
    },
    parseDOM: [{ tag: 'ol', getAttrs: (el: HTMLElement) => ({ order: Math.min(1e6, Math.max(0, parseInt(el.getAttribute('start') ?? '1', 10) || 1)), ...(el.hasAttribute('data-multi') ? { numbering: 'multi' } : {}) }) }],
    toDOM: n => ['ol', { ...(n.attrs.order === 1 ? {} : { start: n.attrs.order }), ...(n.attrs.numbering === 'multi' ? { 'data-multi': '', style: `counter-reset:dm-l ${n.attrs.order - 1}` } : {}) }, 0],
  },
  list_item: { content: 'paragraph block*', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] },
  check_list: { content: 'check_item+', group: 'block list', parseDOM: [{ tag: 'ul[data-check]', priority: 60 }], toDOM: () => ['ul', { 'data-check': '' }, 0] },
  check_item: {
    content: 'paragraph block*', defining: true, attrs: { done: { default: false, validate: 'boolean' } },
    // Der Inhalt steckt in einem eigenen div. Ohne contentElement würde daraus beim Einfügen ein leerer Absatz
    parseDOM: [{ tag: 'li[data-done]', priority: 60, getAttrs: (el: HTMLElement) => ({ done: el.dataset.done === '1' }), contentElement: (el: HTMLElement) => [...el.children].find((x): x is HTMLElement => x.tagName === 'DIV') ?? el }],
    toDOM: n => ['li', { 'data-done': n.attrs.done ? '1' : '0' }, ['div', 0]],
  },
  ...cells as unknown as Record<string, NodeSpec>,
  calc: {
    group: 'block', atom: true, leafText: n => publicText(n.attrs as CalcAttrs),
    attrs: {
      id: { validate: check('id', v => typeof v === 'string' && ID.test(v)) }, table: { validate: check('table', okTable) }, priv: { default: [], validate: check('priv', okPriv) },
      rows: { validate: check('rows', isInt(1, CALC_ROWS)) }, cols: { validate: check('cols', isInt(1, CALC_COLS)) }, lines: { default: 'all', validate: check('lines', v => ['all', 'rows', 'none'].includes(v)) },
    },
    parseDOM: [{ tag: 'table[data-calc]', priority: 70, getAttrs: (el: HTMLElement) => { const a = readCalc(el, calcId); return a && fits(a) ? a as unknown as Record<string, unknown> : false } }],
    toDOM: n => publicSpec(n.attrs as CalcAttrs),
  },
  // [feature:docchart]
  // Diagramm oder SmartArt als eigener Block: def = Beschreibung (charts.ts, smartart.ts), table = rechnende Tabelle im Dokument oder leer, data = eigene Daten (figure.ts)
  chartfig: {
    group: 'block', atom: true, selectable: true,
    attrs: { kind: { default: 'chart', validate: check('kind', v => v === 'chart' || v === 'smart') }, def: { validate: check('def', okDef) }, table: { default: '', validate: check('table', v => v === '' || typeof v === 'string' && ID.test(v)) },
      data: { default: '', validate: check('data', okData) }, w: { default: 480, validate: check('w', okSize) }, h: { default: 288, validate: check('h', okSize) } },
    parseDOM: [{ tag: 'div[data-chartfig]', priority: 60, getAttrs: (el: HTMLElement) => {
      try {
        const x = JSON.parse(el.dataset.chartfig ?? ''), w = Number(el.dataset.w), h = Number(el.dataset.h)
        return (x.kind === 'chart' || x.kind === 'smart') && okDef(x.def) && okSize(w) && okSize(h) && okData(x.data ?? '') ? { kind: x.kind, def: x.def, table: typeof x.table === 'string' && ID.test(x.table) ? x.table : '', data: x.data ?? '', w, h } : false
      } catch { return false }
    } }],
    toDOM: n => ['div', { 'data-chartfig': JSON.stringify({ kind: n.attrs.kind, def: n.attrs.def, table: n.attrs.table, data: n.attrs.data }), 'data-w': String(n.attrs.w), 'data-h': String(n.attrs.h) }],
  },
  // [/feature:docchart]
  // [feature:doctoc]
  // Inhaltsverzeichnis: levels = tiefste Ebene, entries = Überschriften beim letzten Aktualisieren (toc.ts)
  toc: {
    group: 'block', atom: true, selectable: true, leafText: n => tocText(n.attrs.entries),
    attrs: { levels: { default: 3, validate: check('levels', okLevels) }, entries: { default: [], validate: check('entries', okEntries) } },
    parseDOM: [{ tag: 'div[data-toc]', priority: 60, getAttrs: (el: HTMLElement) => {
      const levels = Math.min(tocMax(), Math.max(1, parseInt(el.dataset.levels ?? '3', 10) || 3)), entries: TocEntry[] = []
      el.querySelectorAll<HTMLElement>('[data-l]').forEach(e => { const t = (e.querySelector('span:not([data-p])')?.textContent ?? e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), l = parseInt(e.dataset.l!, 10), p = parseInt(e.dataset.p ?? '', 10), n = parseInt(e.dataset.n ?? '', 10)
        if (t && l >= 1 && l <= tocMax() && entries.length < 500) entries.push(entry(t, l, p >= 1 && p <= 99999 ? p : undefined, n >= 1 && n <= 500 ? n : undefined, (e.querySelector<HTMLElement>('span[data-h]')?.dataset.h ?? '').slice(0, 100))) })
      return { levels, entries }
    } }],
    toDOM: n => ['div', { 'data-toc': '', 'data-levels': String(n.attrs.levels) }, ...(n.attrs.entries as TocEntry[]).map(e => ['div', { 'data-l': String(e.l), ...(e.n ? { 'data-n': String(e.n) } : {}) }, ['span', e.h ? { 'data-h': e.h } : {}, e.t], ...(e.p ? [['span', { 'data-p': String(e.p) }, String(e.p)]] : [])] as DOMOutputSpec)],
  },
  // [/feature:doctoc]
  // table: id der rechnenden Tabelle; cell: Adresse, leer nach dem Löschen der Zelle. Den Text setzt, wer das Dokument kennt (calcTools.ts).
  value: {
    inline: true, group: 'inline', atom: true,
    attrs: { table: { validate: check('table', v => typeof v === 'string' && ID.test(v)) }, cell: { default: '', validate: check('cell', v => v === '' || typeof v === 'string' && /^[A-Z]{1,3}[1-9]\d{0,5}$/.test(v)) } },
    parseDOM: [{ tag: 'span[data-value]', getAttrs: (el: HTMLElement) => { const m = /^([a-z0-9]{4,40})!([A-Z]{1,3}[1-9]\d{0,5})?$/.exec(el.dataset.value!); return m ? { table: m[1], cell: m[2] ?? '' } : false } }],
    toDOM: n => ['span', { 'data-value': `${n.attrs.table}!${n.attrs.cell}` }],
  },
  // [feature:docfootnote]
  footnote: {
    inline: true, group: 'inline', atom: true,
    attrs: { text: { default: '', validate: check('text', okNote) } },
    // Vor der Regel für hochgestellten Text, sonst fiele die Fußnote beim Einfügen weg
    parseDOM: [{ tag: 'sup[data-fn]', priority: 60, getAttrs: (el: HTMLElement) => ({ text: (el.dataset.fn ?? '').slice(0, MAX_NOTE) }) }],
    toDOM: n => ['sup', { 'data-fn': n.attrs.text, title: n.attrs.text }],
  },
  // [/feature:docfootnote]
  text: { group: 'inline' },
  br: { inline: true, group: 'inline', selectable: false, linebreakReplacement: true, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
  // file: Nummer unter files in der Datei; width in Prozent der Textbreite (null: so groß wie das Bild, höchstens Textbreite)
  image: {
    inline: true, group: 'inline', draggable: true,
    attrs: {
      file: { validate: check('file', v => typeof v === 'string' && /^[a-z0-9]{4,40}$/.test(v)) },
      alt: { default: '', validate: check('alt', v => typeof v === 'string' && v.length <= 1000) },
      width: { default: null, validate: check('width', orNull(v => typeof v === 'number' && v >= 2 && v <= 100)) },
    },
    parseDOM: [{ tag: 'img[data-file]', getAttrs: (el: HTMLElement) => /^[a-z0-9]{4,40}$/.test(el.dataset.file!) ? { file: el.dataset.file, alt: (el.getAttribute('alt') ?? '').slice(0, 1000), width: readWidth(el.dataset.width) } : false }],
    toDOM: n => ['img', { 'data-file': n.attrs.file, alt: n.attrs.alt, ...(n.attrs.width ? { 'data-width': String(n.attrs.width), style: `width:${n.attrs.width}%` } : {}) }],
  },
}
const readWidth = (v?: string) => { const n = Number(v); return v && n >= 2 && n <= 100 ? n : null }

// [feature:doctrack]
const trackAttrs = () => ({ id: { validate: check('id', okId) }, by: { default: '', validate: check('by', okBy) }, at: { default: '', validate: check('at', okAt) } })
/** Farbe je Verfasser: aus dem Namen, damit sie auf jedem Gerät gleich ist */
const trackColor = (by: string) => TRACK_COLORS[[...by].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 7) % TRACK_COLORS.length]
const TRACK_COLORS = ['#0F6CBD', '#B3261E', '#107C41', '#A84300', '#0B7285', '#B4236F', '#5D4037', '#37474F']
const trackDom = (kind: 'ins' | 'del', a: Record<string, unknown>): Record<string, string> => ({ [`data-${kind}`]: String(a.id), ...(a.by ? { 'data-by': String(a.by), title: String(a.by) } : {}), ...(a.at ? { 'data-at': String(a.at) } : {}), style: `--dm-tc:${trackColor(String(a.by ?? ''))}` })
// [/feature:doctrack]
const simple = (tag: string, ...parseDOM: NonNullable<MarkSpec['parseDOM']>): MarkSpec => ({ parseDOM: [{ tag }, ...parseDOM], toDOM: (): DOMOutputSpec => [tag, 0] })
const marks: Record<string, MarkSpec> = {
  // [feature:doccomments]
  comment: {
    attrs: { id: { validate: check('id', v => typeof v === 'string' && ID.test(v)) } }, inclusive: false, excludes: '',
    parseDOM: [{ tag: 'span[data-comment]', getAttrs: (el: HTMLElement) => ID.test(el.dataset.comment ?? '') ? { id: el.dataset.comment } : false }],
    toDOM: m => ['span', { 'data-comment': m.attrs.id }, 0],
  },
  // [/feature:doccomments]
  // [feature:doctrack]
  // Nachverfolgte Änderung am Text: eingefügt (ins) oder gelöscht (del), mit Verfasser und Zeitpunkt. Kopierter Text ohne gelöschte Teile (ignore).
  ins: { attrs: trackAttrs(), inclusive: false, toDOM: m => ['span', trackDom('ins', m.attrs), 0] },
  del: { attrs: trackAttrs(), inclusive: false, parseDOM: [{ tag: 'span[data-del]', ignore: true, priority: 80 }], toDOM: m => ['span', trackDom('del', m.attrs), 0] },
  // [/feature:doctrack]
  link: {
    inclusive: false, attrs: { href: { validate: check('href', v => safeHref(v) === v) } },
    parseDOM: [{ tag: 'a[href]', getAttrs: (el: HTMLElement) => { const href = safeHref(el.getAttribute('href')); return href ? { href } : false } }],
    toDOM: m => ['a', { href: m.attrs.href, rel: 'noopener noreferrer', target: '_blank' }, 0],
  },
  font: {
    // name: eine eigene Schrift oder der Name aus der Datei
    attrs: {
      name: { validate: check('font', okFont) },
      /** Die eigene Schrift, mit der eine fremde gezeigt wird */
    },
    parseDOM: [
      { style: 'font-family', getAttrs: v => { const n = v.split(',')[0].replace(/["']/g, '').trim(); return FONTS.some(f => f[0] === n) ? { name: n } : false } },
    ],
    toDOM: m => ['span', { ...fontData(m.attrs.name, m.attrs.as ?? null), style: `font-family:${fontStack(m.attrs.name, m.attrs.as)}` }, 0] },
  size: { attrs: { pt: { validate: check('size', v => typeof v === 'number' && v >= 4 && v <= 200) } }, parseDOM: [{ style: 'font-size', getAttrs: v => { const m = /^([\d.]+)pt$/.exec(v); return m && +m[1] >= 4 && +m[1] <= 200 ? { pt: +m[1] } : false } }], toDOM: m => ['span', { style: `font-size:${m.attrs.pt}pt` }, 0] },
  color: { attrs: { hex: { validate: check('color', isHex) } }, parseDOM: [{ style: 'color', getAttrs: v => { const hex = hexColor(v); return hex ? { hex } : false } }], toDOM: m => ['span', { style: `color:${m.attrs.hex}` }, 0] },
  marker: { attrs: { hex: { validate: check('marker', isHex) } }, parseDOM: [{ style: 'background-color', getAttrs: v => { const hex = hexColor(v); return hex ? { hex } : false } }], toDOM: m => ['span', { style: `background-color:${m.attrs.hex}` }, 0] },
  bold: simple('strong', { tag: 'b' }, { style: 'font-weight', getAttrs: v => /^(bold(er)?|[6-9]\d\d)$/.test(v) && null }),
  italic: simple('em', { tag: 'i' }, { style: 'font-style=italic' }),
  underline: simple('u', { style: 'text-decoration', getAttrs: v => /underline/.test(v) && null, consuming: false }, { style: 'text-decoration-line', getAttrs: v => /underline/.test(v) && null, consuming: false }),
  strike: simple('s', { tag: 'del' }, { tag: 'strike' }, { style: 'text-decoration', getAttrs: v => /line-through/.test(v) && null, consuming: false }, { style: 'text-decoration-line', getAttrs: v => /line-through/.test(v) && null, consuming: false }),
  sup: { ...simple('sup'), excludes: 'sub sup' },
  sub: { ...simple('sub'), excludes: 'sub sup' },
}

export const schema = new Schema({ nodes, marks })
