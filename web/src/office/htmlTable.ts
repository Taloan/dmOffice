// Gewöhnliche Tabelle aus der Zwischenablage (Word, Webseite, Dokument) als Zellen. Das HTML ist fremder Inhalt: Es wird nur gelesen, nie angezeigt, und nichts daraus geladen.
// Heraus kommen Texte, die danach denselben Weg gehen wie eingefügter reiner Text (pasteText): Zahlen, Datum und Text mit = am Anfang werden genauso behandelt.
import { fromExcel } from './clipCss.ts'
import { fitsText, type Look, lookReader, numberIn } from './clipLook.ts'
import { dropComments, takeNotes } from './clipRest.ts'
import type { Box, Lang } from './formula.ts'
import { type Clip, parseTsv, toTsv } from './grid.ts'

export interface HtmlTable { text: string; /** Zeilen und Spalten; text fehlt, wenn es mehr als max Zellen sind */ size: [number, number]; /** verbundene Zellen, ab der Ecke gezählt */ merges: Box[]
  /** Nur aus Excel: Aussehen und Link je Zelle, Spaltenbreiten in Pixeln */
  looks?: (Look | null)[][]; cols?: (number | null)[]
  /** Genaue Werte neben der Anzeige (LibreOffice), so viele Zeilen und Spalten wie size: Beim Wiederholen gehört jeder zu seiner Zelle */
  nums?: (number | undefined)[][]
  /** Rechnende Tabellen von dmOffice darin, mit der Zeile, in der sie beginnen; ihre Texte sind leer */
  owns?: { row: number; clip: Clip }[] }

const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'LINK', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'CANVAS', 'VIDEO', 'AUDIO', 'SELECT', 'TEXTAREA', 'BUTTON'])
const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'BLOCKQUOTE', 'PRE', 'CAPTION', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'NAV', 'MAIN', 'ADDRESS', 'FIGURE', 'FIGCAPTION', 'FORM', 'HR'])
const MAX_HTML = 20_000_000
const styleOf = (el: Element) => el.getAttribute('style') ?? ''
const gone = (el: Element) => el.hasAttribute('hidden') || SKIP.has(el.tagName.toUpperCase()) || /display:\s*none|mso-hide:\s*all/i.test(styleOf(el))
const strange = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u200b\ufeff]/g

/** Sammelt Text wie der Browser: Leerraum zählt einmal, br und Absätze sind Umbrüche */
function writer() {
  const lines = ['']
  return {
    text(s: string, pre: boolean) { if (pre) { const [a, ...more] = s.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n'); lines[lines.length - 1] += a; lines.push(...more) } else lines[lines.length - 1] += s.replace(/[ \t\r\n\f]+/g, ' ') },
    br() { lines.push('') },
    /** Anfang oder Ende eines Absatzes: Eine angefangene Zeile ist zu Ende */
    block() { if (lines[lines.length - 1].trim()) lines.push('') },
    take(): string { const out = lines.map(l => l.replace(strange, '').replace(/[\u00a0\u202f]/g, ' ').replace(/ {2,}/g, ' ').trim()).join('\n').trim(); lines.splice(0, lines.length, ''); return out },
  }
}
type Writer = ReturnType<typeof writer>
function read(n: Node, to: Writer, pre: boolean, table?: (t: HTMLTableElement) => void) {
  for (const x of n.childNodes) {
    if (x.nodeType === 3) to.text(x.nodeValue ?? '', pre)
    else if (x.nodeType === 1) {
      const el = x as Element, tag = el.tagName.toUpperCase()
      if (gone(el)) continue
      if (tag === 'BR') to.br()
      else if (tag === 'TABLE' && table) table(el as HTMLTableElement)
      else { const cell = tag === 'TD' || tag === 'TH' || BLOCK.has(tag); if (cell) to.block(); read(el, to, pre || tag === 'PRE' || /white-space:\s*(pre|break)/i.test(styleOf(el)), table); if (cell) to.block() }
    }
  }
}

interface Grid { rows: string[][]; tds: (Element | undefined)[][]; merges: Box[]; w: number }
/** Zeilen einer Tabelle; null: mehr als max Zellen, dann nennt big die Größe */
function gridOf(t: HTMLTableElement, max: number): Grid | { big: [number, number] } {
  const trs = [...t.rows], rows: string[][] = [], tds: (Element | undefined)[][] = [], taken: boolean[][] = trs.map(() => []), at: (Box & { off: boolean })[] = [], off = trs.map(tr => gone(tr) || !!tr.parentElement && gone(tr.parentElement))
  let starts = 0, ends = 0, sum = 0
  for (const [r, tr] of trs.entries()) {
    // Eine Zelle reicht höchstens bis zum Ende ihres Abschnitts
    let last = r; while (last + 1 < trs.length && trs[last + 1].parentElement === tr.parentElement) last++
    const row: string[] = rows[r] = []
    tds[r] = []
    let c = 0
    for (const td of tr.cells) {
      if (gone(td)) continue
      while (taken[r][c]) c++
      const r2 = td.rowSpan === 0 ? last : Math.min(last, r + td.rowSpan - 1), c2 = c + td.colSpan - 1
      sum += (r2 - r + 1) * td.colSpan
      if (sum > max * 4) return { big: [trs.length, Math.max(ends, c2 + 1)] }
      for (let y = r; y <= r2; y++) for (let x = c; x <= c2; x++) taken[y][x] = true
      const to = writer(); read(td, to, false); row[c] = to.take(); tds[r][c] = td
      starts = Math.max(starts, c + 1); ends = Math.max(ends, c2 + 1)
      // Text, der in leere Nachbarzellen ragt, ist kein Verbund
      if ((r2 > r || c2 > c) && !/mso-ignore:\s*colspan/i.test(styleOf(td))) at.push({ r1: r, c1: c, r2, c2, off: off[r] })
      c = c2 + 1
    }
  }
  // Spalten, in denen nirgends eine Zelle beginnt, zeigt auch der Browser nicht (colspan="100" in einer Fußzeile)
  const named = [...t.querySelectorAll('col')].reduce((n, x) => n + x.span, 0), w = Math.max(starts, Math.min(ends, named)), line: number[] = []
  let n = 0
  for (const x of off) line.push(x ? n : n++)
  if (n * w > max) return { big: [n, w] }
  const merges = at.flatMap(({ off: hidden, ...m }) => { const r1 = line[m.r1], r2 = line[m.r2 + 1] !== undefined ? line[m.r2 + 1] - 1 : n - 1, c2 = Math.min(m.c2, w - 1); return !hidden && r2 >= r1 && (r2 > r1 || c2 > m.c1) ? [{ r1, c1: m.c1, r2, c2 }] : [] })
  return { rows: rows.filter((_, i) => !off[i]).map(r => Array.from({ length: w }, (_, c) => r[c] ?? '')), tds: tds.filter((_, i) => !off[i]), merges, w }
}

/** Kommentare aus Word fallen weg. „1.200[1]“ ist erst ohne das Zeichen der Fußnote eine Zahl; ihr Text folgt nach der Tabelle in eigenen Zeilen. Liefert, ob etwas geändert wurde */
function tidy(body: HTMLElement): boolean {
  const some = dropComments(body), notes = takeNotes(body), own = [...body.querySelectorAll('sup[data-fn]')]
  notes.forEach(x => x.ref.remove())
  // Fußnoten aus einem Dokument von dmOffice tragen ihren Text am Zeichen
  for (const x of own) { const p = body.ownerDocument.createElement('p'); p.textContent = x.getAttribute('data-fn'); body.append(p); x.remove() }
  return some || notes.length + own.length > 0
}
const parsed = (html: string): Document => new DOMParser().parseFromString(html, 'text/html')
/** Breiten aus <col>; 0 oder ausgeblendet: null */
const widthsOf = (t: Element) => [...t.querySelectorAll('col')].flatMap(x => { const w = Number(x.getAttribute('width')); return Array.from({ length: Math.min(1000, Number(x.getAttribute('span')) || 1) }, () => w > 0 && !gone(x) ? w : null) })
/** Inhalt mit mindestens einer Tabelle; sonst null. Text neben den Tabellen steht zeilenweise in der ersten Spalte. Eine Tabelle, die andere enthält, ordnet nur an: Es zählen die inneren.
 * plain: der reine Text daneben. Ergibt er dieselben Zeilen und Spalten, gilt sein Wortlaut; Word lässt darin bei verbundenen Zellen Spalten aus.
 * own: liest eine rechnende Tabelle von dmOffice mit Formeln und Aussehen */
export function readHtmlTable(html: string, plain: string, max: number, parse = parsed, lang: Lang = 'de', own_?: (html: string) => Clip | null): HtmlTable | null {
  if (html.length > MAX_HTML || !/<table[\s>]/i.test(html)) return null
  const rows: string[][] = [], merges: Box[] = [], side = writer()
  let w = 1, big: [number, number] | null = null, found = false
  const excel = fromExcel(html), looks: (Look | null)[][] = [], nums: (number | undefined)[][] = []
  let look: ReturnType<typeof lookReader> | null = null, cols: (number | null)[] | undefined
  const owns: NonNullable<HtmlTable['owns']> = []
  const flush = () => { const s = side.take(); if (s) for (const l of s.split('\n')) if (l) rows.push([l]) }
  const table = (t: HTMLTableElement) => {
    flush()
    if (big) return
    const mine = t.hasAttribute('data-calc') && own_?.(t.outerHTML)
    if (mine) {
      const n = mine.cells.length, m = mine.cells[0].length
      if ((rows.length + n) * Math.max(w, m) > max) { big = [rows.length + n, Math.max(w, m)]; found = true; return }
      owns.push({ row: rows.length, clip: mine }); found = true; w = Math.max(w, m)
      for (const x of mine.merges ?? []) merges.push({ ...x, r1: x.r1 + rows.length, r2: x.r2 + rows.length })
      for (let i = 0; i < n; i++) rows.push([])
      return
    }
    if (t.querySelector('table')) { read(t, side, false, table); flush(); return }
    if (t.caption && !gone(t.caption)) { read(t.caption, side, false); flush() }
    const g = gridOf(t, max)
    if ('big' in g) { big = g.big; found = true; return }
    if (!g.w || !g.rows.length) return
    found = true
    for (const m of g.merges) merges.push({ ...m, r1: m.r1 + rows.length, r2: m.r2 + rows.length })
    if (excel || /\ssdval=/i.test(html)) for (const [i, r] of g.tds.entries()) {
      if (excel) looks[rows.length + i] = Array.from({ length: g.w }, (_, c) => r[c] ? (look ??= lookReader(r[c]!.ownerDocument, lang))(r[c]!) : null); else nums[rows.length + i] = Array.from({ length: g.w }, (_, c) => { const n = r[c] && numberIn(r[c]!); return n !== undefined && fitsText(n, g.rows[i][c], lang) ? n : undefined })
    }
    if (excel) cols ??= widthsOf(t).slice(0, g.w)
    for (const r of g.rows) rows.push(r)
    w = Math.max(w, g.w)
  }
  let changed = false
  try { const { body } = parse(html); changed = tidy(body); read(body, side, false, table) } catch { return null }
  flush()
  if (big) return { text: '', size: big, merges: [] }
  if (!found || !rows.length) return null
  if (rows.length * w > max) return { text: '', size: [rows.length, w], merges: [] }
  // Der reine Text enthielte entfernte Zeichen noch
  const own = plain && !changed && !owns.length && parseTsv(plain), same = own && own.length === rows.length && own.every(r => r.length === w)
  return { text: same ? plain : toTsv(rows.map(r => Array.from({ length: w }, (_, c) => r[c] ?? ''))), size: [rows.length, w], merges, ...(looks.length ? { looks, cols } : {}), ...(nums.length ? { nums: rows.map((_, i) => Array.from({ length: w }, (_x, c) => nums[i]?.[c])) } : {}), ...(owns.length ? { owns } : {}) }
}
