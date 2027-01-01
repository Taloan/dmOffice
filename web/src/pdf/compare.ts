// [feature:pdfconvert]
// PDF-Editor: zwei PDFs vergleichen. Text wird über das ganze Dokument verglichen (nicht je Seite), damit reiner Umbruch keine Änderung ist;
// Scans und Zeichnungen als Bild. Ohne Browser, läuft auch in einem Worker: Texte und Bildpunkte kommen von außen.
import { mergeRects, pageText, type Rect, type TextItem, textItems } from './model.ts'
import { diffTokensAsync, interner, type Op, slideOps, softenOps, tidyOps } from './textDiff.ts'

export type CmpItem = TextItem
/** Ausgefülltes Formularfeld oder Anmerkung mit Text; steht nicht im Seitentext und wird für sich verglichen */
export interface CmpField { kind: 'field' | 'note'; /** Feldname oder Art der Anmerkung */ name: string; value: string; rect: Rect }
export interface CmpPage {
  items: CmpItem[]
  fields?: CmpField[]
  /** Seite besteht im Wesentlichen aus einem Bild oder einer Zeichnung */
  picture?: boolean
  /** Vorschaubild aus lookOf(); damit werden Seiten ohne Text einander nach Aussehen zugeordnet statt nur nach Reihenfolge */
  look?: Uint8Array
}
export interface CmpOptions { case: boolean; punctuation: boolean }
export interface CmpSpot { page: number; rects: Rect[]; text: string }
export interface CmpChange {
  kind: 'added' | 'removed' | 'changed'
  left?: CmpSpot; right?: CmpSpot
  /** Bei added/removed: Wort auf der anderen Seite, hinter dem die Stelle liegt (fehlt am Anfang des Dokuments) */
  at?: { page: number; rects: Rect[] }
  /** Kopf- oder Fußzeile: einmal gemeldet, gilt auf diesen Seiten (0-basiert) */
  running?: { left: number[]; right: number[] }
  /** Formularfeld oder Anmerkung statt Seitentext */
  field?: CmpField['kind']
}
export type CmpMode = 'text' | 'picture'
export type CmpWhy = 'text' | 'noText' | 'oneSided' | 'garbled' | 'drawing'
export interface CmpPair {
  left?: number; right?: number
  /** flow: kein Gegenstück, der Text steht aber auf Nachbarseiten der anderen Datei (reiner Umbruch). look: über das Bild zu vergleichen */
  state: 'same' | 'changed' | 'added' | 'removed' | 'flow' | 'look'
  moved?: boolean
  mode: CmpMode; why: CmpWhy
  /** Bei fehlendem Gegenstück: nächstgelegene Seite der anderen Datei */
  near?: number
}
export interface CmpSummary {
  added: number; removed: number; changed: number; total: number
  words: { left: number; right: number; added: number; removed: number }
  pages: { left: number; right: number; same: number; changed: number; added: number; removed: number; moved: number; look: number }
  /** Seiten, deren abweichende Seitenzahl in Kopf-/Fußzeilen nicht als Änderung zählt */
  pageNumbers: number
  /** Seiten, deren Text nicht lesbar ist (Schrift ohne Zeichenzuordnung); nur als Bild vergleichbar (0-basiert) */
  garbled: { left: number[]; right: number[] }
  /** Wörter auf Seiten, deren Gegenstück keinen Text hat; nicht in changes, weil das Bild verglichen wird */
  oneSidedWords: number
}
export interface CmpResult {
  pairs: CmpPair[]; changes: CmpChange[]; summary: CmpSummary
  /** Es gibt mehr Änderungen, als changes enthält (summary zählt alle) */
  cut: boolean
  /** Der Vergleich wurde stellenweise gröber, weil die Rechenmenge verbraucht war */
  coarse: boolean
}

/** Textstücke aus pdf.js getTextContent().items, wie textOf in engine.ts */
export const cmpItems = (items: readonly unknown[]): CmpItem[] => textItems(items)
/** Formularwerte und Texte von Anmerkungen aus pdf.js getAnnotations(); getTextContent() liefert beides nicht */
export function cmpFields(annots: readonly unknown[]): CmpField[] {
  const out: CmpField[] = []
  for (const raw of annots) {
    const a = raw as { subtype?: string; rect?: number[]; annotationFlags?: number; fieldType?: string; fieldName?: string; fieldValue?: unknown; checkBox?: boolean; radioButton?: boolean; pushButton?: boolean; exportValue?: string; buttonValue?: string; options?: { exportValue: string; displayValue: string }[]; contentsObj?: { str?: string }; textContent?: string[] }
    // Versteckt oder nicht für die Anzeige bestimmt
    if (!a.rect || (a.annotationFlags ?? 0) & 34 || a.subtype === 'Popup' || a.subtype === 'Link') continue
    const [x1, y1, x2, y2] = a.rect, rect = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
    if (a.subtype !== 'Widget') { const value = a.contentsObj?.str || a.textContent?.join('\n') || ''; if (value.trim()) out.push({ kind: 'note', name: a.subtype ?? '', value, rect }); continue }
    if (a.pushButton) continue
    const name = a.fieldName ?? '', v = a.fieldValue, on = a.checkBox ? a.exportValue : a.radioButton ? a.buttonValue : undefined
    if (a.checkBox || a.radioButton) { out.push({ kind: 'field', name: `${name}\n${on ?? ''}`, value: v != null && v === on ? '☑' : '☐', rect }); continue }
    const list = (Array.isArray(v) ? v : [v]).filter(x => typeof x === 'string' || typeof x === 'number').map(x => a.options?.find(o => o.exportValue === x)?.displayValue ?? String(x))
    out.push({ kind: 'field', name, value: list.join(', '), rect })
  }
  return out
}

// ---------------------------------------------------------------- Seiten vorbereiten
/** cells: Beginn weiterer Spalten nach einem breiten Zwischenraum */
interface Line { s: number; e: number; y: number; cells: number[] }
interface Page { text: string; lines: Line[]; skip: [number, number][]; garbled: boolean }
interface Token { p: number; s: number; e: number; key: string; p2?: number; s2?: number; e2?: number }

const turned = (x: number, y: number, deg: number): [number, number] => { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return [x * c - y * s, x * s + y * c] }
/** Gedrehte Stücke in ein waagerechtes Bezugssystem legen, sonst hält pageText jedes Stück für eine eigene Zeile */
const level = (items: CmpItem[]): CmpItem[] => items.some(i => i.ang) ? items.map(i => { if (!i.ang) return i; const [x, y] = turned(i.x, i.y, -i.ang); return { ...i, x, y } }) : items
/** Wie level; Zahlen aus getrennten Spalten ohne Leerzeichen dazwischen (1 und 12,00) nicht zu einer verschmelzen lassen */
function flat(items: CmpItem[]): CmpItem[] {
  const list = level(items), out: CmpItem[] = []
  for (const it of list) {
    const p = out[out.length - 1], gap = p ? it.x - p.x - p.w : 0
    if (p && !p.eol && /\p{N}[.,]?$/u.test(p.str) && /^[-−+]?\p{N}/u.test(it.str) && (gap > it.h * 0.25 || gap < -it.h * 0.5)) out.push({ ...p, str: ' ', x: p.x + p.w, w: Math.max(0, gap) })
    out.push(it)
  }
  return out.length === list.length ? list : out
}

function prepare(items: CmpItem[]): Page {
  const list = flat(items), { text, owner } = pageText(list, true), out: string[] = [], lines: Line[] = []
  let from = 0
  const line = (to: number) => { 
    if (!text.slice(from, to).trim()) return
    const cells: number[] = []
    let last: CmpItem | undefined
    for (let i = from; i < to; i++) if (i === from || owner[i] !== owner[i - 1]) { const it = list[owner[i]]; if (!it.str.trim()) continue; if (last && (it.x - last.x - last.w > it.h * 1.5 || it.x + it.w < last.x)) cells.push(i); last = it }
    lines.push({ s: from, e: to, y: list[owner[from]].y, cells })
  }
  for (let i = 0; i < text.length; i++) if (owner[i] < 0) { out.push(text.slice(from, i)); line(i); from = i + 1 }
  out.push(text.slice(from)); if (from < text.length) line(text.length)
  // Umbrüche als \n, gleiche Länge: Stellen im Text bleiben gültig
  const s = out.join('\n'), solid = s.replace(/\s/g, ''), odd = solid.match(/[\uE000-\uF8FF\uFFFD\u0000-\u001F]/g)?.length ?? 0
  return { text: s, lines, skip: [], garbled: odd > solid.length * 0.3 }
}

const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g
/** Ligaturen und Darstellungsformen auflösen. Kein NFKC über alles: aus „m²“ würde „m2“ */
const plain = (s: string) => s.replace(/[\uFB00-\uFDFF\uFE70-\uFEFC]/g, c => c.normalize('NFKC')).replace(INVISIBLE, '').normalize('NFC')
// Häkchen und Kästchen sind Inhalt; Aufzählungszeichen (■ ●) bleiben Satzzeichen
const PUNCT = '[^\\p{L}\\p{N}\\p{M}\\p{Co}\\p{Sc}\\p{Sm}%‰§&@#/\\\\\u2610-\u2612\u2705\u2713-\u2718\u274C\u274E]'
// Ein Minus vor einer Ziffer gehört zur Zahl
const LEAD = new RegExp(`^(?:(?![-−]\\p{N})${PUNCT})+`, 'u'), TAIL = new RegExp(`${PUNCT}+$`, 'u')
// Schriften ohne Wortabstände: Zeichen für Zeichen
const DENSE = /[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF]/u
const HYPHEN = /[-\u2010\u00AD]$/, NUM = '\uE000'

/** Wörter eines Textes; join: Trennstriche am Zeilenende auflösen (siehe resolve) */
class Lexer {
  tokens: Token[] = []
  /** Am Zeilenende getrennte Wörter: erste Hälfte, wird nach dem Lesen beider Dateien aufgelöst */
  broken: number[] = []
  private open = false
  private o: CmpOptions
  constructor(o: CmpOptions) { this.o = o }
  key(s: string) {
    let k = plain(s).replace(/\uE000+/g, '#').replace(/[\u2010\u2011]/g, '-')
    if (!this.o.case) k = k.toLocaleLowerCase('de')
    if (!this.o.punctuation) k = k.replace(/[‘’‛′]/g, "'").replace(/[‐‑‒–—]/g, '-')
    return k
  }
  private put(p: number, s: number, e: number, raw: string) { const key = this.key(raw); if (key) this.tokens.push({ p, s, e, key }) }
  add(p: number, text: string, skip: [number, number][] = []) {
    const re = /\S+/g
    let sk = 0
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const at = m.index, raw = m[0], end = at + raw.length
      while (sk < skip.length && skip[sk][1] <= at) sk++
      if (sk < skip.length && skip[sk][0] < end) continue
      let i = 0, j = raw.length
      const lead = LEAD.exec(raw)?.[0].length ?? 0
      if (lead < raw.length) { i = lead; j = raw.length - (TAIL.exec(raw.slice(lead))?.[0].length ?? 0) } else { i = j = raw.length }
      if (i) this.punct(p, at, at + i, raw.slice(0, i))
      const wasOpen = this.open && !i
      this.open = false
      if (j > i) {
        const core = raw.slice(i, j), n = this.tokens.length
        if (DENSE.test(core)) { let q = at + i; for (const part of core.match(/[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF]\p{M}*|[^\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF]+/gu) ?? []) { this.put(p, q, q + part.length, part); q += part.length } }
        else this.put(p, at + i, at + j, core)
        if (wasOpen && this.tokens.length === n + 1 && /^\p{L}/u.test(core)) this.broken.push(n - 1)
      }
      if (j < raw.length) {
        // Trennstrich am Zeilen- oder Seitenende: vorerst als eigenes Zeichen merken
        const rest = raw.slice(j), gap = /^\s*/.exec(text.slice(end, end + 40))![0]
        if (j > i && rest.length === 1 && HYPHEN.test(rest) && /[\p{L}\p{M}]$/u.test(raw.slice(0, j)) && (gap.includes('\n') || end + gap.length === text.length)) {
          this.tokens.push({ p, s: at + j, e: end, key: rest === '\u00AD' ? '\u00AD' : '-' }); this.open = true
        } else this.punct(p, at + j, end, rest)
      }
    }
  }
  private punct(p: number, s: number, e: number, raw: string) {
    if (!this.o.punctuation) return
    // Füllpunkte (Inhaltsverzeichnis) hängen von der Zeilenbreite ab: beliebig viele gelten als gleich
    const last = this.tokens[this.tokens.length - 1], dots = /^[.·_…]+$/.test(raw)
    if (dots && last?.p === p && /^[.·_…]+$/.test(last.key) && s - last.e <= 2) { last.e = e; last.key = '…'; return }
    if (dots && raw.length > 2) { this.tokens.push({ p, s, e, key: '…' }); return }
    this.put(p, s, e, raw)
  }
  /** Getrennte Wörter zusammensetzen. Ob der Strich zum Wort gehört (E-Mail-/Adresse), entscheiden die Wörter beider Dateien. */
  resolve(known: Set<string>): Token[] {
    const t = this.tokens, gone = new Set<number>()
    // broken zeigt auf den Strich; davor die erste, danach die zweite Hälfte. Rückwärts, damit mehrfach getrennte Wörter zusammenfinden
    for (let n = this.broken.length - 1; n >= 0; n--) {
      const i = this.broken[n], a = t[i - 1], b = t[i + 1], hard = t[i].key === '-'
      const joined = a.key + b.key, dashed = `${a.key}-${b.key}`, upper = /^\p{Lu}/u.test(b.key)
      if (hard && !known.has(joined)) {
        const apart = known.has(a.key + '-') && known.has(b.key)
        if (!known.has(dashed) && apart) continue
        a.key = known.has(dashed) || upper ? dashed : joined
      } else a.key = joined
      if (a.p === b.p && b.p2 === undefined) a.e = b.e; else { a.p2 = b.p2 ?? b.p; a.s2 = b.p2 === undefined ? b.s : b.s2; a.e2 = b.p2 === undefined ? b.e : b.e2; if (a.p === b.p) a.e = b.e; else a.e = t[i].e }
      gone.add(i); gone.add(i + 1)
    }
    const out: Token[] = []
    t.forEach((x, i) => { if (gone.has(i)) return; if (x.key === '\u00AD' || (!this.o.punctuation && x.key === '-')) return; out.push(x) })
    return out
  }
}

/** Wörter beider Seiten; die Schreibweisen ohne Trennung am Zeilenende dienen als Wörterbuch */
function lexBoth(L: Lexer, R: Lexer): [Token[], Token[]] {
  const known = new Set<string>()
  for (const x of [L, R]) {
    const cut = new Set(x.broken.flatMap(i => [i - 1, i, i + 1]))
    x.tokens.forEach((t, i) => { if (cut.has(i)) return; known.add(t.key); if (t.key === '-' && i && x.tokens[i - 1].e === t.s) known.add(x.tokens[i - 1].key + '-') })
  }
  return [L.resolve(known), R.resolve(known)]
}

// ---------------------------------------------------------------- Kopf- und Fußzeilen
interface Seen { page: number; line: Line; text: string; nums: string[] }
interface Running { zone: string; left: Seen[]; right: Seen[]; mask: boolean[] }

// Eine steigende Zahl ist nur dann eine Seitenzahl, wenn die Zeile sie als solche ausweist; sonst ist sie Inhalt (Rechnung Nr. 1001, 1002 …)
const PAGE_WORD = /(?<!\p{L})(?:seiten?|pages?|pagina|página|pág\.|pag\.|p\.|pp\.|pg\.?|s\.|blatt|bl\.|folio|fol\.|sheet|str\.|strona|strana|side|sida|sivu|страница|стр\.)\s*(?:nr\.?|no\.?)?\s*[:\-–—]?\s*$/iu
const OF = /^\s*(?:\/|von|of|de|di|van|av|af|z|ze|sur|из)\s*$/iu
/** Zeichen rund um eine frei stehende Zahl: „- 3 -“, „[3]“, „| 3“ */
const FREE = /^[\s\-–—|·•()[\]~.*_<>]*$/
/** Ob die i-te Zahl der Zeile als Seitenzahl gemeint sein kann. 2: ausgewiesen (Wort davor, „3 / 12“, „- 3 -“); 1: nur ihre Stellung spricht dafür (allein in der Zeile
 *  bzw. am Rand neben einem breiten Abstand oder Trennzeichen), das kann ebenso eine Rechnungsnummer in eigener Spalte sein */
function pageLike(text: string, cells: number[], i: number, total: boolean): 0 | 1 | 2 {
  const all = [...text.matchAll(/\d+/g)], at = all[i].index, end = at + all[i][0].length, before = text.slice(0, at)
  if (PAGE_WORD.test(before)) return 2
  const next = all[i + 1], stop = total && next && OF.test(text.slice(end, next.index)) ? next.index + next[0].length : end
  if (stop > end) return 2
  if (/[-–—]\s*$/.test(before) && /^\s*[-–—]/.test(text.slice(stop)) && FREE.test(text.slice(stop))) return 2
  const from = Math.max(0, ...cells.filter(c => c <= at)), to = Math.min(text.length, ...cells.filter(c => c > at))
  if (FREE.test(text.slice(from, at)) && FREE.test(text.slice(stop, to)) && (!text.slice(0, from).trim() || to === text.length)) return /(?:nr|no|nummer|number|num|#|№|:)\.?\s*$/iu.test(text.slice(0, from)) ? 0 : 1
  return (/[|·•]\s*$/.test(before) && FREE.test(text.slice(stop))) || (FREE.test(before) && /^\s*[|·•]/.test(text.slice(stop))) ? 1 : 0
}
const median = (n: number[]) => [...n].sort((a, b) => a - b)[n.length >> 1]
/** Rolle der Ziffernfolgen einer Zeile: true = Seitenzahl oder Seitenanzahl. null: Werte ändern sich anders, also Inhalt und keine Kopfzeile. odd: Zeilen, deren Zahl aus der Reihe fällt; weak: Seitenzahlen, für die nur die Stellung spricht */
function roles(seen: Seen[], pages: number): { role: (boolean | undefined)[]; odd: Set<Seen>; weak: number[] } | null {
  const role: (boolean | undefined)[] = [], weak: number[] = [], odd = new Set<Seen>(), flat = (i: number) => seen.every(s => s.nums[i] === seen[0].nums[i])
  for (let i = 0; i < seen[0].nums.length; i++) {
    const v = seen.map(s => s.nums[i])
    if (flat(i)) {
      // Gleichbleibend: Seitenanzahl nur hinter einer Seitenzahl („3 von 12“), sonst Inhalt (Version 2 in einer Datei mit 2 Seiten)
      const { text } = seen[0], all = [...text.matchAll(/\d+/g)], count = i > 0 && role[i - 1] !== false && v[0] === String(pages) && OF.test(text.slice(all[i - 1].index + all[i - 1][0].length, all[i].index))
      role.push(count && role[i - 1] ? true : seen.length < 2 ? undefined : false); continue
    }
    const step = (n: number) => n > 0 && n < seen.length && v[n].length < 6 && Number(v[n]) - Number(v[n - 1]) === seen[n].page - seen[n - 1].page
    let good = 0
    for (let n = 1; n < seen.length; n++) if (step(n)) good++
    if (good < (seen.length - 1) * 0.7) return null
    const total = i + 1 < seen[0].nums.length && flat(i + 1) && seen[0].nums[i + 1] === String(pages)
    const like = seen.map(s => pageLike(s.text, s.line.cells.map(c => c - s.line.s), i, total))
    if (like.filter(x => x).length * 2 <= seen.length) return null
    if (like.filter(x => x === 2).length * 2 <= seen.length) weak.push(i)
    seen.forEach((s, n) => { if (!step(n) && !step(n + 1)) odd.add(s) })
    role.push(true)
  }
  return { role, odd, weak }
}
/** Zahl, für die nur die Stellung spricht: Seitenzahl nur, wenn sie in beiden Dateien gleich weit von der Seite abweicht oder nirgends über ihr liegt (Deckblatt, Verzeichnis davor). Sonst Inhalt: lieber eine Seitenzahl zu viel melden als eine Rechnungsnummer verschweigen */
function plausible(left: Seen[], right: Seen[], i: number): boolean {
  const off = (l: Seen[]) => median(l.map(s => Number(s.nums[i]) - s.page - 1)), a = left.length ? off(left) : 0, b = right.length ? off(right) : 0
  return (left.length > 0 && right.length > 0 && a === b) || (a <= 0 && b <= 0)
}
/** Wiederkehrende Zeilen am Rand herausnehmen: Nach einem Umbruch stehen sie sonst mitten im Text an anderer Stelle */
function findRunning(L: Page[], R: Page[]): Running[] {
  const map = new Map<string, Running>()
  for (const [side, pages] of [['left', L], ['right', R]] as const) pages.forEach((p, page) => {
    const ys: number[] = []
    for (const l of [...p.lines].sort((a, b) => b.y - a.y)) if (!ys.length || ys[ys.length - 1] - l.y > 2) ys.push(l.y)
    // Bei wenigen Zeilen gehört jede nur zu einem Rand
    const n = Math.min(3, ys.length >> 1 || 1), top = ys[n - 1], low = ys[Math.max(n, ys.length - n)] ?? -Infinity
    for (const line of p.lines) {
      const zone = line.y >= top - 2 ? 'T' : line.y <= low + 2 ? 'B' : ''
      if (!zone) continue
      const text = p.text.slice(line.s, line.e), id = zone + plain(text).replace(/\s+/g, ' ').trim().replace(/\d+/g, '#')
      let g = map.get(id)
      if (!g) map.set(id, g = { zone, left: [], right: [], mask: [] })
      g[side].push({ page, line, text, nums: text.match(/\d+/g) ?? [] })
    }
  })
  const out: Running[] = []
  for (const g of map.values()) {
    let often = false
    for (const [side, count] of [['left', L.length], ['right', R.length]] as const) {
      if (!g[side].length) continue
      const y = median(g[side].map(s => s.line.y)), seen = g[side] = g[side].filter((s, i, all) => Math.abs(s.line.y - y) < 12 && all[i - 1]?.page !== s.page), n = seen.length
      if ((n >= 3 && n >= 0.4 * (seen[n - 1].page - seen[0].page + 1)) || (n === 2 && count === 2)) often = true
    }
    if (!often) continue
    const a = g.left.length ? roles(g.left, L.length) : null, b = g.right.length ? roles(g.right, R.length) : null
    if ((g.left.length && !a) || (g.right.length && !b)) continue
    // Ausreißer in der Zählung sind Inhalt und bleiben im Text
    if (a) g.left = g.left.filter(s => !a.odd.has(s))
    if (b) g.right = g.right.filter(s => !b.odd.has(s))
    if ([...a?.weak ?? [], ...b?.weak ?? []].some(i => !plausible(g.left, g.right, i))) continue
    // Zählt die Zahl nur in einer Datei weiter, stünde sonst allein der Wert der ersten Seite für alle
    if (g.left.length > 1 && g.right.length > 1 && g.left[0].nums.some((_, i) => g.left.some(s => s.nums[i] !== g.left[0].nums[i]) !== g.right.some(s => s.nums[i] !== g.right[0].nums[i]))) continue
    const x = a?.role ?? [], y = b?.role ?? []
    g.mask = Array.from({ length: Math.max(x.length, y.length) }, (_, i) => !!(x[i] ?? y[i]) && !!(y[i] ?? x[i]))
    out.push(g)
    for (const [side, pages] of [['left', L], ['right', R]] as const) for (const s of g[side]) pages[s.page].skip.push([s.line.s, s.line.e])
  }
  for (const p of [...L, ...R]) p.skip.sort((a, b) => a[0] - b[0])
  return out
}

// ---------------------------------------------------------------- Vergleich
const gapIn = (L: Token[], R: Token[]) => (side: 0 | 1, i: number) => { const t = side ? R : L, p = t[i - 1]; return p.p !== t[i].p || p.p2 !== undefined || p.e !== t[i].s }
const isWord = (k: string) => /[\p{L}\p{N}]/u.test(k)
const isTextual = (p: CmpPage) => p.items.some(i => i.str.trim())

/** Wie ein Seitenpaar zu vergleichen ist: über den Text oder als Bild */
export function chooseMode(left: CmpPage | undefined, right: CmpPage | undefined): { mode: CmpMode; why: CmpWhy } {
  return modeOf(left && { page: left, garbled: prepare(left.items).garbled }, right && { page: right, garbled: prepare(right.items).garbled })
}
function modeOf(l?: { page: CmpPage; garbled: boolean }, r?: { page: CmpPage; garbled: boolean }): { mode: CmpMode; why: CmpWhy } {
  const list = [l, r].filter(x => !!x)
  if (list.some(x => x.garbled)) return { mode: 'picture', why: 'garbled' }
  const has = list.map(x => isTextual(x.page))
  if (!has.includes(true)) return { mode: 'picture', why: 'noText' }
  if (has.includes(false)) return { mode: 'picture', why: 'oneSided' }
  const chars = Math.max(...list.map(x => x.page.items.reduce((n, i) => n + i.str.trim().length, 0)))
  // Wenig Text auf einer Bildseite: Beschriftungen einer Zeichnung oder ein Stempel auf einem Scan
  if (list.some(x => x.page.picture) && chars < 200) return { mode: 'picture', why: 'drawing' }
  return { mode: 'text', why: 'text' }
}

interface Raw { op: Op; before?: Op; L: Token[]; R: Token[]; running?: CmpChange['running'] }

export async function comparePdf(left: CmpPage[], right: CmpPage[], o: Partial<CmpOptions> & { max?: number; signal?: AbortSignal; effort?: number } = {}): Promise<CmpResult> {
  const opt: CmpOptions = { case: o.case ?? true, punctuation: o.punctuation ?? true }, max = o.max ?? 2000
  let tick = Date.now()
  const rest = async () => { o.signal?.throwIfAborted(); if (Date.now() - tick > 40) { await new Promise(ok => setTimeout(ok)); tick = Date.now(); o.signal?.throwIfAborted() } }
  const src = [left, right], prep: Page[][] = [[], []]
  for (const s of [0, 1]) for (const p of src[s]) { prep[s].push(prepare(p.items)); await rest() }
  const garbled = prep.map(l => l.flatMap((p, i) => p.garbled ? [i] : []))
  const usable = prep.map(l => l.map(p => p.garbled ? { ...p, text: '', lines: [] } : p))
  const running = findRunning(usable[0], usable[1])

  const lexers = [new Lexer(opt), new Lexer(opt)]
  for (const s of [0, 1]) for (let i = 0; i < usable[s].length; i++) { lexers[s].add(i, usable[s][i].text, usable[s][i].skip); await rest() }
  const all = lexBoth(lexers[0], lexers[1]), intern = interner()
  let coarse = false
  const run = async (L: Token[], R: Token[]): Promise<{ raw: Op[]; ops: Op[] }> => {
    const ka = L.map(t => t.key), kb = R.map(t => t.key), a = intern(ka), b = intern(kb)
    const d = await diffTokensAsync(a, b, { effort: o.effort, signal: o.signal })
    coarse ||= d.coarse
    const start = (side: 0 | 1, i: number) => {
      const t = side ? R : L, x = t[i], y = t[i - 1]
      if (!x || !y) return 3
      return (x.p !== y.p || usable[side][x.p].text.slice(y.e, x.s).includes('\n') ? 1 : 0) + (/^[.!?:]/.test(y.key) ? 2 : 0) - (isWord(x.key) ? 0 : 1)
    }
    const raw = softenOps(slideOps(d.ops, a, b, start), ka, kb, gapIn(L, R))
    return { raw, ops: tidyOps(raw, ka, kb) }
  }

  // Wie viele Wörter jeder Seite auf welcher Seite der anderen Datei stehen
  const size = all.map((t, s) => { const n = new Array<number>(src[s].length).fill(0); for (const x of t) n[x.p]++; return n })
  const cells = (ops: Op[], L: Token[], R: Token[]) => {
    const m = new Map<number, number>()
    for (const q of ops) if (q.eq) for (let i = q.a0, n = q.a1 - q.a0, w = q.b1 - q.b0; i < q.a1; i++) {
      const id = L[i].p * right.length + R[q.b0 + Math.min(w - 1, Math.floor((i - q.a0) * w / n))].p
      m.set(id, (m.get(id) ?? 0) + 1)
    }
    return m
  }
  let main = await run(all[0], all[1]), M = all, grid = cells(main.raw, M[0], M[1])
  const moved = findMoved(all, size, grid, right.length)
  if (moved.length) {
    // Verschobene Seiten für sich vergleichen, der Rest noch einmal ohne sie
    const out = [new Set(moved.map(m => m[0])), new Set(moved.map(m => m[1]))]
    M = [all[0].filter(t => !out[0].has(t.p)), all[1].filter(t => !out[1].has(t.p))]
    main = await run(M[0], M[1]); grid = cells(main.raw, M[0], M[1])
  }
  const raws: Raw[] = []
  const collectOps = (ops: Op[], L: Token[], R: Token[], run?: CmpChange['running']) => ops.forEach((op, i) => { if (!op.eq) raws.push({ op, before: ops[i - 1], L, R, running: run }) })
  collectOps(main.ops, M[0], M[1])
  for (const [l, r] of moved) { const L = all[0].filter(t => t.p === l), R = all[1].filter(t => t.p === r); collectOps((await run(L, R)).ops, L, R); await rest() }

  // Seitenpaare: schwerste aufsteigende Folge der gemeinsamen Wörter
  const mate = [new Array<number>(left.length).fill(-1), new Array<number>(right.length).fill(-1)], movedL = new Set(moved.map(m => m[0]))
  const join = (l: number, r: number) => { mate[0][l] = r; mate[1][r] = l }
  for (const [l, r] of heaviest([...grid].map(([id, w]) => [Math.floor(id / right.length), id % right.length, w] as Cell).filter(([l, r, w]) => w >= 0.2 * Math.min(size[0][l], size[1][r])), right.length)) join(l, r)
  const fixed = mate[0].slice()
  for (const [l, r] of moved) join(l, r)
  fillGaps(fixed, mate, join, src, size)
  await rest()

  // Wörter auf Seiten, deren Gegenstück keinen Text hat (Scan gegen erkannten Text): nur das Bild sagt etwas aus
  const info = src.map((list, s) => list.map((page, i) => ({ page, garbled: prep[s][i].garbled })))
  const lost = src.map((list, s) => list.map((_, i) => { const m = mate[s][i]; return m >= 0 && size[s][i] > 0 && (info[1 - s][m].garbled || !isTextual(src[1 - s][m])) }))
  let oneSidedWords = 0
  for (const s of [0, 1]) for (const t of all[s]) if (lost[s][t.p] && isWord(t.key)) oneSidedWords++

  const summary: CmpSummary = {
    added: 0, removed: 0, changed: 0, total: 0, words: { left: 0, right: 0, added: 0, removed: 0 },
    pages: { left: left.length, right: right.length, same: 0, changed: 0, added: 0, removed: 0, moved: moved.length, look: 0 },
    pageNumbers: 0, garbled: { left: garbled[0], right: garbled[1] }, oneSidedWords,
  }
  all.forEach((t, s) => { for (const x of t) if (isWord(x.key)) summary.words[s ? 'right' : 'left']++ })
  compareRunning(running, usable, opt, mate, collectOps, summary)

  interface Part { page: number; from: number; to: number; list: Token[] }
  const parts = (t: Token[], from: number, to: number, s: number): Part[] => {
    const out: Part[] = []
    for (let i = from; i < to; i++) { if (lost[s][t[i].p]) continue; const p = out[out.length - 1]; if (p?.page === t[i].p && p.to === i) p.to++; else out.push({ page: t[i].p, from: i, to: i + 1, list: t }) }
    return out
  }
  const plan: { kind: CmpChange['kind']; l?: Part; r?: Part; raw: Raw; at?: { s: number; t: Token }; order: number }[] = []
  const touched = [new Set<number>(), new Set<number>()]
  for (const raw of raws) {
    const { op, L, R, before } = raw, pl = raw.running ? [{ page: L[op.a0]?.p, from: op.a0, to: op.a1, list: L }].filter(p => p.to > p.from) : parts(L, op.a0, op.a1, 0), pr = raw.running ? [{ page: R[op.b0]?.p, from: op.b0, to: op.b1, list: R }].filter(p => p.to > p.from) : parts(R, op.b0, op.b1, 1)
    for (let i = 0; i < Math.max(pl.length, pr.length); i++) {
      const l = pl[i], r = pr[i], kind = l && r ? 'changed' : l ? 'removed' : 'added'
      const prev = l ? pr[pr.length - 1] ? R[pr[pr.length - 1].to - 1] : R[(before?.b1 ?? 0) - 1] : pl[pl.length - 1] ? L[pl[pl.length - 1].to - 1] : L[(before?.a1 ?? 0) - 1]
      const at = l && r || !prev ? undefined : { s: l ? 1 : 0, t: prev }
      plan.push({ kind, l, r, raw, at, order: r ? r.page : at ? at.t.p : 0 })
      for (const [s, p] of [[0, l], [1, r]] as const) if (p) {
        touched[s].add(p.page)
        for (const q of raw.running?.[s ? 'right' : 'left'] ?? []) touched[s].add(q)
        for (let n = p.from; n < p.to; n++) if (isWord(p.list[n].key)) summary.words[s ? 'added' : 'removed']++
      }
      summary[kind]++; summary.total++
    }
  }
  // Kopfzeile nur auf einer Seite geändert: Die alte fehlt dort, die neue steht im übrigen Text. Zusammen ist das eine Änderung.
  const lineY = (s: number, p: Part) => usable[s][p.page].lines.find(l => l.s <= p.list[p.from].s && p.list[p.from].s < l.e)?.y ?? NaN
  for (const x of plan) {
    const s = x.l ? 0 : 1, mine = x.l ?? x.r!, run = x.raw.running
    if (!run || x.kind === 'changed' || run.left.length + run.right.length !== 1) continue
    const i = plan.findIndex(q => !q.raw.running && q.kind === (s ? 'removed' : 'added') && mate[s][mine.page] === (s ? q.l : q.r)!.page && Math.abs(lineY(1 - s, (s ? q.l : q.r)!) - lineY(s, mine)) < 3)
    if (i < 0) continue
    const [q] = plan.splice(i, 1)
    summary[q.kind]--; summary[x.kind]--; summary.changed++; summary.total--
    x.kind = 'changed'; x.l ??= q.l; x.r ??= q.r; x.at = undefined; x.raw = { ...x.raw, running: undefined }; x.order = x.r!.page
  }
  plan.sort((x, y) => x.order - y.order)
  const extra = compareFields(src, mate, opt, (l, r) => (grid.get(l * right.length + r) ?? 0) > 0)
  for (const { change: c } of extra) {
    summary[c.kind]++; summary.total++
    for (const [s, x] of [[0, c.left], [1, c.right]] as const) if (x) { touched[s].add(x.page); summary.words[s ? 'added' : 'removed'] += x.text.split(/\s+/).filter(isWord).length }
  }

  // Rechtecke erst hier: nur für gemeldete Stellen, seitenweise zwischengespeichert
  const cache = new Map<number, { items: CmpItem[]; owner: number[]; offset: number[] }>()
  const rectsOf = (s: number, page: number, spans: [number, number][]) => {
    const id = page * 2 + s
    let c = cache.get(id)
    if (!c) { if (cache.size > 8) cache.delete(cache.keys().next().value!); const items = flat(src[s][page].items), t = pageText(items, true); cache.set(id, c = { items, owner: t.owner, offset: t.offset }) }
    return spanRects(c.items, c.owner, c.offset, spans)
  }
  const spot = (s: number, p: Part): CmpSpot => {
    const page = usable[s][p.page], t = p.list.slice(p.from, p.to), spans: [number, number][] = []
    let text = ''
    t.forEach((x, i) => {
      const q = t[i - 1], cutBy = q && page.skip.some(k => k[0] >= q.e && k[1] <= x.s), skipBlank = !raw(q, x)
      if (q && !cutBy && x.s >= q.e) spans[spans.length - 1][1] = Math.max(spans[spans.length - 1][1], x.e); else spans.push([x.s, x.e])
      if (x.p2 === x.p) spans.push([x.s2!, x.e2!])
      if (text.length > TEXT_MAX) return
      const own = page.text.slice(x.s, x.e).replace(/[-\u2010\u00AD][^\S\n]*\n\s*/g, m => x.key.includes('-') && m[0] !== '\u00AD' ? '-' : '')
      const more = x.p2 === undefined ? '' : usable[s][x.p2].text.slice(x.s2!, x.e2!)
      text += (i && !skipBlank ? ' ' : '') + (more ? own.replace(HYPHEN, m => x.key.includes('-') && m !== '\u00AD' ? '-' : '') + more : own).replace(INVISIBLE, '')
    })
    function raw(a: Token | undefined, b: Token) { return !a || a.p2 !== undefined || /\s/.test(page.text.slice(a.e, b.s)) }
    return { page: p.page, rects: rectsOf(s, p.page, spans), text: text.length > TEXT_MAX ? text.slice(0, TEXT_MAX) + ' …' : text }
  }
  const changes: CmpChange[] = []
  const todo: { order: number; x?: (typeof plan)[number]; ready?: CmpChange }[] = extra.length ? [...plan.map(x => ({ order: x.order, x })), ...extra.map(e => ({ order: e.order, ready: e.change }))].sort((a, b) => a.order - b.order) : plan.map(x => ({ order: x.order, x }))
  for (const { x, ready } of todo.slice(0, max)) {
    if (!x) { changes.push(ready!); continue }
    const c: CmpChange = { kind: x.kind }
    if (x.l) c.left = spot(0, x.l)
    if (x.r) c.right = spot(1, x.r)
    if (x.at) { const { s, t } = x.at, end = t.p2 === undefined ? [t.p, t.s, t.e] : [t.p2, t.s2!, t.e2!]; c.at = { page: end[0], rects: rectsOf(s, end[0], [[end[1], end[2]]]).slice(-1) } }
    if (x.raw.running) c.running = x.raw.running
    changes.push(c)
    await rest()
  }

  const pairs: CmpPair[] = [], hit = size.map(n => n.map(() => 0))
  for (const [id, w] of grid) { hit[0][Math.floor(id / right.length)] += w; hit[1][id % right.length] += w }
  const lone = (s: number, i: number): CmpPair => {
    const flow = size[s][i] > 0 && hit[s][i] >= 0.5 * size[s][i]
    let near: number | undefined
    for (let d = 1; d <= mate[s].length && near === undefined; d++) for (const n of [i - d, i + d]) if (near === undefined && mate[s][n] >= 0) near = mate[s][n]
    if (!flow) summary.pages[s ? 'added' : 'removed']++
    return { [s ? 'right' : 'left']: i, state: flow ? 'flow' : s ? 'added' : 'removed', ...modeOf(s ? undefined : info[0][i], s ? info[1][i] : undefined), near }
  }
  let l = 0
  const lefts = () => { while (l < left.length && (mate[0][l] < 0 || movedL.has(l))) { if (mate[0][l] < 0) pairs.push(lone(0, l)); l++ } }
  for (let r = 0; r < right.length; r++) {
    const m = mate[1][r]
    if (m < 0) { pairs.push(lone(1, r)); continue }
    if (!movedL.has(m)) { lefts(); l = Math.max(l, m + 1) }
    const how = modeOf(info[0][m], info[1][r]), state = how.mode === 'picture' ? 'look' : touched[0].has(m) || touched[1].has(r) ? 'changed' : 'same'
    summary.pages[state]++
    pairs.push({ left: m, right: r, state, ...how, ...(movedL.has(m) ? { moved: true } : {}) })
  }
  lefts()
  return { pairs, changes, summary, cut: todo.length > max, coarse }
}
const TEXT_MAX = 4000

/** Formularfelder und Anmerkungen: nach Name, sonst nach gleichem Text und Lage, erst je Seitenpaar, dann über Seitengrenzen (Umbruch).
 *  flows: Text der linken Seite steht auch auf der rechten; nur dorthin kann eine Anmerkung oder ein mehrfach vergebener Name gewandert sein */
function compareFields(src: CmpPage[][], mate: number[][], opt: CmpOptions, flows: (l: number, r: number) => boolean): { order: number; change: CmpChange }[] {
  interface Item { f: CmpField; page: number; key: string; id: string }
  const key = (f: CmpField) => {
    let v = f.value
    if (!opt.punctuation) { const x = new Lexer(opt); x.add(0, v); v = x.resolve(new Set()).map(t => t.key).join(' ') } else v = plain(v)
    return (opt.case ? v : v.toLocaleLowerCase('de')).replace(/\s+/g, ' ').trim()
  }
  const out: { order: number; change: CmpChange }[] = [], [left, right] = src.map(list => list.map((p, page) => new Set((p.fields ?? []).map((f): Item => ({ f, page, key: key(f), id: `${f.kind}\n${f.name}` })))))
  const count = [left, right].map(list => { const m = new Map<string, number>(); for (const p of list) for (const x of p) m.set(x.id, (m.get(x.id) ?? 0) + 1); return m })
  const spot = ({ f, page }: Item): CmpSpot => ({ page, rects: [f.rect], text: f.value.length > TEXT_MAX ? f.value.slice(0, TEXT_MAX) + ' …' : f.value })
  const apart = (a: Rect, b: Rect) => Math.abs(a.x + a.w / 2 - b.x - b.w / 2) + Math.abs(a.y + a.h / 2 - b.y - b.h / 2), touch = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h
  const place = (l: number) => l < mate[0].length && mate[0][l] >= 0 ? mate[0][l] : Math.max(-1, ...mate[0].slice(0, l)) + 0.5
  const report = (x?: Item, y?: Item) => {
    const a = x?.f.value.trim() ? x : undefined, b = y?.f.value.trim() ? y : undefined, c: CmpChange = { kind: a && b ? 'changed' : a ? 'removed' : 'added', field: (x ?? y)!.f.kind }
    if (a) c.left = spot(a)
    if (b) c.right = spot(b)
    if (!(a && b)) {
      const other = a ? y?.page ?? mate[0][a.page] : x?.page ?? mate[1][b!.page]
      if (other >= 0) c.at = { page: other, rects: [((a ? y : x) ?? a ?? b)!.f.rect] }
    }
    out.push({ order: y ? y.page : place(x!.page), change: c })
  }
  const pair = (x: Item, y: Item) => { left[x.page].delete(x); right[y.page].delete(y); if (x.key !== y.key) report(x, y) }
  const within = (ok: (x: Item, y: Item) => boolean) => left.forEach((list, l) => {
    const r = mate[0][l]
    if (r >= 0 && right[r].size) for (const x of [...list]) {
      let best: Item | undefined, d = Infinity
      for (const y of right[r]) if (x.f.kind === y.f.kind && ok(x, y)) { const v = apart(x.f.rect, y.f.rect); if (v < d) { d = v; best = y } }
      if (best) pair(x, best)
    }
  })
  const across = (id: (x: Item) => string | undefined, ok: (l: number, r: number) => boolean) => {
    const rest = new Map<string, Item[]>()
    for (const p of right) for (const y of p) { const k = id(y); if (k !== undefined) { const l = rest.get(k); if (l) l.push(y); else rest.set(k, [y]) } }
    for (const p of left) for (const x of [...p]) { const k = id(x), list = k === undefined ? undefined : rest.get(k), i = list?.findIndex(y => ok(x.page, y.page)) ?? -1; if (i >= 0) pair(x, list!.splice(i, 1)[0]) }
  }
  const once = (x: Item) => x.f.kind === 'field' && !!x.f.name && (count[0].get(x.id) ?? 0) < 2 && (count[1].get(x.id) ?? 0) < 2
  const alike = (x: Item, y: Item) => x.id === y.id && x.key === y.key
  within((x, y) => alike(x, y) && touch(x.f.rect, y.f.rect))
  within(alike)
  // Durch den Umbruch auf die nächste Seite gerutscht: gleicher Name und Wert
  across(x => `${x.id}\n${x.key}`, flows)
  within((x, y) => x.id === y.id && (x.f.kind === 'field' && !!x.f.name || touch(x.f.rect, y.f.rect)))
  // Ein einmaliger Feldname bezeichnet dasselbe Feld, wo immer es steht
  across(x => once(x) ? x.id : undefined, () => true)
  within((x, y) => touch(x.f.rect, y.f.rect))
  for (const p of left) for (const x of p) if (x.key && x.key !== '☐') report(x)
  for (const p of right) for (const y of p) if (y.key && y.key !== '☐') report(undefined, y)
  return out
}

/** Rechtecke zu Textstellen einer Seite, je Zeile zusammengefasst; gedrehter Text wird in seiner Richtung zusammengefasst und zurückgedreht */
function spanRects(items: CmpItem[], owner: number[], offset: number[], spans: [number, number][]): Rect[] {
  const by = new Map<number, Rect[]>()
  for (const [s, e] of spans) for (let i = s; i < e;) {
    const k = owner[i]
    if (k < 0) { i++; continue }
    let j = i
    while (j < e && owner[j] === k) j++
    const it = items[k], len = Math.max(1, it.str.length), list = by.get(it.ang ?? 0) ?? []
    by.set(it.ang ?? 0, list)
    // Leerzeichen am Zeilenrand nicht mit einfärben
    if (it.str.trim() || (i > s && j < e)) list.push({ x: it.x + it.w * offset[i] / len, y: it.y - it.h * 0.2, w: it.w * (j - i) / len, h: it.h * 1.2 })
    i = j
  }
  return [...by].flatMap(([ang, list]) => mergeRects(list).map(r => {
    if (!ang) return r
    const c = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].map(([x, y]) => turned(x, y, ang)), xs = c.map(p => p[0]), ys = c.map(p => p[1]), x = Math.min(...xs), y = Math.min(...ys)
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
  }))
}

/** Kopf- und Fußzeilen: jede Vorlage einmal vergleichen; eine Zeile, die nur auf einzelnen Seiten fehlt, zählt dort */
function compareRunning(list: Running[], pages: Page[][], opt: CmpOptions, mate: number[][], report: (ops: Op[], L: Token[], R: Token[], run: CmpChange['running']) => void, summary: CmpSummary) {
  const words = (g: Running, s: 0 | 1, seen: Seen): Token[] => {
    let n = 0
    const p = pages[s][seen.page], text = ' '.repeat(seen.line.s) + p.text.slice(seen.line.s, seen.line.e).replace(/\d+/g, m => g.mask[n++] ? NUM.repeat(m.length) : m)
    const x = new Lexer(opt); x.add(seen.page, text)
    return x.resolve(new Set())
  }
  const whole = (L: Token[], R: Token[]): Op[] => L.length + R.length ? [{ eq: false, a0: 0, a1: L.length, b0: 0, b1: R.length }] : []
  const nums = new Set<number>(), only: [Running[], Running[]] = [[], []]
  for (const g of list) {
    if (!g.left.length || !g.right.length) { only[g.left.length ? 0 : 1].push(g); continue }
    const at = [new Map(g.left.map(s => [s.page, s])), new Map(g.right.map(s => [s.page, s]))]
    for (const s of [0, 1] as const) {
      const miss = [...at[s].values()].filter(x => mate[s][x.page] >= 0 && !at[1 - s].has(mate[s][x.page]) && pages[1 - s][mate[s][x.page]].lines.length)
      if (miss.length) { const t = words(g, s, miss[0]), run = miss.map(x => x.page); report(whole(s ? [] : t, s ? t : []), s ? [] : t, s ? t : [], { left: s ? [] : run, right: s ? run : [] }) }
    }
    for (const x of g.left) { const y = at[1].get(mate[0][x.page]); if (y && x.nums.some((v, i) => g.mask[i] && v !== y.nums[i])) nums.add(y.page) }
    diffLine(g, g)
  }
  function diffLine(a: Running, b: Running) {
    const L = words(a, 0, a.left[0]), R = words(b, 1, b.right[0]), ka = L.map(t => t.key), kb = R.map(t => t.key), run = { left: a.left.map(s => s.page), right: b.right.map(s => s.page) }
    // Zeilen sind kurz: gleicher Anfang und gleiches Ende bleiben, dazwischen eine Änderung
    let i = 0, j = 0
    while (i < ka.length && i < kb.length && ka[i] === kb[i]) i++
    while (j < ka.length - i && j < kb.length - i && ka[ka.length - 1 - j] === kb[kb.length - 1 - j]) j++
    if (i === ka.length && i === kb.length) return
    report(softenOps([{ eq: false, a0: i, a1: ka.length - j, b0: i, b1: kb.length - j }], ka, kb, gapIn(L, R)), L, R, run)
  }
  for (const a of only[0]) {
    const y = median(a.left.map(s => s.line.y))
    let best = -1, dist = 15
    only[1].forEach((b, n) => { const d = Math.abs(median(b.right.map(s => s.line.y)) - y); if (b.zone === a.zone && d < dist) { dist = d; best = n } })
    if (best >= 0) { diffLine(a, only[1][best]); only[1].splice(best, 1) } else { const t = words(a, 0, a.left[0]); report(whole(t, []), t, [], { left: a.left.map(s => s.page), right: [] }) }
  }
  for (const b of only[1]) { const t = words(b, 1, b.right[0]); report(whole([], t), [], t, { left: [], right: b.right.map(s => s.page) }) }
  summary.pageNumbers = nums.size
}

/** Seiten, die an anderer Stelle wieder auftauchen: beiderseits überwiegend ohne Treffer, untereinander aber ähnlich (Wortdreier) */
function findMoved(all: Token[][], size: number[][], grid: Map<number, number>, cols: number): [number, number][] {
  const hit = size.map(n => n.map(() => 0))
  for (const [id, w] of grid) { hit[0][Math.floor(id / cols)] += w; hit[1][id % cols] += w }
  const free = size.map((n, s) => new Set(n.flatMap((c, i) => c >= 8 && hit[s][i] < 0.5 * c ? [i] : [])))
  if (!free[0].size || !free[1].size) return []
  const triples = (s: number) => {
    const m = new Map<string, Set<number>>(), t = all[s]
    for (let i = 0; i + 2 < t.length; i++) if (free[s].has(t[i].p) && t[i + 2].p === t[i].p) { const k = `${t[i].key} ${t[i + 1].key} ${t[i + 2].key}`, x = m.get(k); if (x) x.add(t[i].p); else m.set(k, new Set([t[i].p])) }
    return m
  }
  const A = triples(0), B = triples(1), score = new Map<number, number>(), uniq = size.map(n => n.map(() => 0))
  for (const [s, m] of [[0, A], [1, B]] as const) for (const set of m.values()) for (const p of set) uniq[s][p]++
  // Floskeln, die auf vielen Seiten stehen, sagen nichts über die Zuordnung
  for (const [k, ls] of A) { const rs = B.get(k); if (rs && ls.size * rs.size <= 400) for (const l of ls) for (const r of rs) score.set(l * cols + r, (score.get(l * cols + r) ?? 0) + 1) }
  const used = [new Set<number>(), new Set<number>()], out: [number, number][] = []
  for (const [id, n] of [...score].sort((x, y) => y[1] - x[1])) {
    const l = Math.floor(id / cols), r = id % cols
    if (used[0].has(l) || used[1].has(r) || 2 * n < 0.5 * (uniq[0][l] + uniq[1][r])) continue
    used[0].add(l); used[1].add(r); out.push([l, r])
  }
  return out.sort((x, y) => x[1] - y[1])
}

type Cell = [number, number, number]
/** Paare (links, rechts, Gewicht) in beiderseits steigender Folge mit größtem Gesamtgewicht */
function heaviest(cells: Cell[], cols: number): [number, number][] {
  cells.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const tree = new Array<number>(cols + 1).fill(-1), sum = new Float64Array(cells.length), prev = new Int32Array(cells.length).fill(-1)
  let best = -1
  cells.forEach(([, r, w], n) => {
    let p = -1
    for (let i = r; i > 0; i -= i & -i) if (tree[i] >= 0 && (p < 0 || sum[tree[i]] > sum[p])) p = tree[i]
    sum[n] = w + (p < 0 ? 0 : sum[p]); prev[n] = p
    for (let i = r + 1; i <= cols; i += i & -i) if (tree[i] < 0 || sum[tree[i]] < sum[n]) tree[i] = n
    if (best < 0 || sum[n] > sum[best]) best = n
  })
  const out: [number, number][] = []
  for (let n = best; n >= 0; n = prev[n]) out.push([cells[n][0], cells[n][1]])
  return out.reverse()
}

const lookDiff = (a: Uint8Array, b: Uint8Array) => { if (a.length !== b.length) return 255; let n = 0; for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]); return n / a.length }
/** Seiten ohne oder mit kaum Text zwischen den gefundenen Paaren zuordnen: nach Aussehen, sonst der Reihe nach */
function fillGaps(fixed: number[], mate: number[][], join: (l: number, r: number) => void, src: CmpPage[][], size: number[][]) {
  const small = (s: number, i: number) => mate[s][i] < 0 && size[s][i] < 10
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)
  let pl = 0, pr = 0
  for (let l = 0; l <= fixed.length; l++) {
    if (l < fixed.length && fixed[l] < 0) continue
    const r = l < fixed.length ? fixed[l] : src[1].length
    let A = range(pl, l).filter(i => small(0, i)), B = range(pr, r).filter(i => small(1, i))
    if (A.length && B.length && A.every(i => src[0][i].look) && B.every(i => src[1][i].look) && A.length * B.length <= 250000) {
      const W = B.length + 1, best = new Float64Array((A.length + 1) * W), sim = (i: number, j: number) => 24 - lookDiff(src[0][A[i]].look!, src[1][B[j]].look!)
      const got = new Float32Array(A.length * B.length)
      for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) { const v = got[i * B.length + j] = sim(i, j); best[i * W + j] = Math.max(best[(i + 1) * W + j], best[i * W + j + 1], v > 0 ? v + best[(i + 1) * W + j + 1] : 0) }
      for (let i = 0, j = 0; i < A.length && j < B.length;) { const v = got[i * B.length + j]; if (v > 0 && best[i * W + j] === v + best[(i + 1) * W + j + 1]) join(A[i++], B[j++]); else if (best[i * W + j] === best[(i + 1) * W + j]) i++; else j++ }
      // Übrige nur dann der Reihe nach, wenn gleich viele übrig sind; sonst sind Seiten hinzugekommen oder entfallen
      A = A.filter(i => mate[0][i] < 0); B = B.filter(i => mate[1][i] < 0)
      if (A.length === B.length) A.forEach((i, n) => { if (between(i, B[n])) join(i, B[n]) })
    } else for (let n = 0; n < Math.min(A.length, B.length); n++) join(A[n], B[n])
    // Scan gegen dieselbe Seite mit Text: gleich viele Seiten übrig, je Paar eine ohne Text
    const X = range(pl, l).filter(i => mate[0][i] < 0), Y = range(pr, r).filter(i => mate[1][i] < 0)
    if (X.length === Y.length) X.forEach((i, n) => { if (!size[0][i] !== !size[1][Y[n]] && between(i, Y[n])) join(i, Y[n]) })
    pl = l + 1; pr = r + 1
  }
  function between(l: number, r: number) {
    let p = l - 1, q = l + 1
    while (p >= pl && mate[0][p] < 0) p--
    while (q < mate[0].length && mate[0][q] < 0) q++
    return (p < pl || mate[0][p] < r) && (q >= mate[0].length || fixed[q] < 0 || mate[0][q] > r)
  }
}

// ---------------------------------------------------------------- Liste der Ansicht
/** Bildvergleich eines Seitenpaars: abweichende Bereiche als Anteil der Seite; bad: nicht vergleichbar */
export type CmpDiff = { left: Rect[]; right: Rect[]; /** Mit geringerer Auflösung verglichen als vorgesehen (Seite größer als A3) */ low?: boolean } | 'bad'
export interface CmpEntry { pair: number; change?: CmpChange }
/** Auflösung und Toleranz für den Bildvergleich; die Obergrenze lässt A3 ungekürzt. Bei 100 dpi sind Striche kleiner Schrift nur einen Punkt breit, eine geänderte Ziffer (3 und 8) fiele nicht auf */
export const CMP_IMAGE = { dpi: 200, maxPixels: 8e6, tolerance: 32 }
/** Ob ein so gezeichnetes Seitenbild gröber ist als vorgesehen; kleine Abweichungen können dann fehlen */
export const cmpLow = (dpi: number) => dpi < CMP_IMAGE.dpi * 0.98
/** Einträge in Reihenfolge der Seitenpaare: Änderungen im Text, ganze Seiten, abweichende Bilder (auch bei Textseiten) */
export function cmpEntries(res: CmpResult, diffs: ReadonlyMap<number, CmpDiff>): CmpEntry[] {
  const at = [new Map<number, number>(), new Map<number, number>()]
  res.pairs.forEach((p, i) => { if (p.left !== undefined) at[0].set(p.left, i); if (p.right !== undefined) at[1].set(p.right, i) })
  const out: CmpEntry[] = res.changes.map(c => ({ pair: (c.left ? at[0].get(c.left.page) : c.right && at[1].get(c.right.page)) ?? 0, change: c })), used = new Set(out.map(e => e.pair))
  res.pairs.forEach((p, i) => {
    if (p.state === 'added' || p.state === 'removed') { if (!used.has(i)) out.push({ pair: i }); return }
    const d = diffs.get(i)
    if (p.moved || (d && (d === 'bad' || d.left.length))) out.push({ pair: i })
  })
  return out.sort((a, b) => a.pair - b.pair)
}
/** Gezeigte Seiten: Nach einem Umbruch liegt die Stelle rechts oft nicht auf der Seite, die zum linken Blatt gehört */
export const cmpShown = (p: CmpPair, c?: CmpChange): { left?: number; right?: number } => c ? { left: c.left?.page ?? c.at?.page ?? p.left, right: c.right?.page ?? c.at?.page ?? p.right } : { left: p.left, right: p.right }
/** Seitenpaare, die (auch) als Bild verglichen sind, solche, von denen nur der Text verglichen ist, und noch offene Bildvergleiche; low: davon mit geringerer Auflösung */
export function cmpScope(res: CmpResult, diffs: ReadonlyMap<number, CmpDiff>): { picture: number; textOnly: number; open: number; low: number } {
  let low = 0, picture = 0, textOnly = 0, open = 0
  res.pairs.forEach((p, i) => { const d = diffs.get(i); if (d) { picture++; if (d !== 'bad' && d.low) low++ } else if (p.state === 'look') open++; else if (p.state !== 'added' && p.state !== 'removed') textOnly++ })
  return { picture, textOnly, open, low }
}

// ---------------------------------------------------------------- Bildvergleich
export interface Pixels { px: Uint8ClampedArray | Uint8Array; w: number; h: number }
export interface ImageDiffOptions {
  /** Erlaubte Abweichung je Farbkanal, 0–255 (Vorgabe 48) */
  tolerance?: number
  /** Kleinen Versatz des ganzen Blatts ausgleichen (Scans; Vorgabe an) */
  align?: boolean
  /** Obergrenze der Bereiche; darüber werden benachbarte zusammengefasst (Vorgabe 400) */
  max?: number
}
export interface ImageDiffResult {
  /** Abweichende Bereiche in Bildpunkten von a und dieselben in b (gleiche Reihenfolge), Ursprung oben links */
  rects: Rect[]; rectsB: Rect[]
  /** Anteil abweichender Bildpunkte, 0–1 */
  share: number
  /** Ausgeglichener Versatz von b gegen a */
  shift: { x: number; y: number }
  /** Seitenverhältnis verschieden: Seiten nicht deckungsgleich, das ganze Bild gilt als abweichend */
  size: boolean
}

/** Kleines Graubild (16 × 16) für die Zuordnung von Seiten ohne Text */
export function lookOf(img: Pixels, n = 16): Uint8Array {
  const out = new Uint8Array(n * n)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const x0 = Math.floor(x * img.w / n), x1 = Math.max(x0 + 1, Math.floor((x + 1) * img.w / n)), y0 = Math.floor(y * img.h / n), y1 = Math.max(y0 + 1, Math.floor((y + 1) * img.h / n)), sx = Math.max(1, (x1 - x0) >> 4), sy = Math.max(1, (y1 - y0) >> 4)
    let s = 0, c = 0
    for (let q = y0; q < y1; q += sy) for (let p = x0; p < x1; p += sx) { s += luma(img, (q * img.w + p) * 4); c++ }
    out[y * n + x] = s / c
  }
  return out
}
const luma = ({ px }: Pixels, i: number) => { const v = (px[i] * 77 + px[i + 1] * 151 + px[i + 2] * 28) >> 8, t = px[i + 3]; return t === 255 ? v : 255 - ((255 - v) * t / 255) }

/** Versatz über die Schwärzung je Zeile und Spalte; nur wenn er die Abweichung deutlich senkt */
function shiftOf(a: Pixels, b: Pixels): { x: number; y: number } {
  const ink = (m: Pixels, rows: boolean) => {
    const n = rows ? m.h : m.w, other = rows ? m.w : m.h, step = Math.max(1, Math.floor(other / 400)), out = new Float64Array(n)
    for (let i = 0; i < n; i++) { let s = 0; for (let j = step >> 1; j < other; j += step) s += 255 - luma(m, (rows ? i * m.w + j : j * m.w + i) * 4); out[i] = s / (other / step) }
    return out
  }
  const find = (rows: boolean) => {
    const p = ink(a, rows), q = ink(b, rows), lim = Math.min(40, Math.ceil(p.length * 0.015))
    const cost = (d: number) => { let s = 0, c = 0; for (let i = lim; i < p.length - lim; i++) if (i + d < q.length) { s += Math.abs(p[i] - q[i + d]); c++ } return s / Math.max(1, c) }
    const zero = cost(0)
    let best = 0, low = zero
    for (let d = -lim; d <= lim; d++) { const v = cost(d); if (v < low) { low = v; best = d } }
    return low < zero * 0.5 ? best : 0
  }
  return { x: find(false), y: find(true) }
}

/** Durchsichtiges auf Weiß legen; undurchsichtige Bilder (der Regelfall) bleiben, wie sie sind */
function opaque(m: Pixels): Pixels {
  let i = 3
  while (i < m.px.length && m.px[i] === 255) i += 4
  if (i >= m.px.length) return m
  const px = new Uint8ClampedArray(m.px.length)
  for (i = 0; i < px.length; i += 4) { const t = m.px[i + 3] / 255; for (let c = 0; c < 3; c++) px[i + c] = 255 - (255 - m.px[i + c]) * t; px[i + 3] = 255 }
  return { ...m, px }
}

/** Summen über 5 × 5 Bildpunkte der Helligkeit; der Rand von 2 Punkten bleibt 0 */
function sums(m: Pixels): Uint16Array {
  const { w, h } = m, out = new Uint16Array(w * h), rows = Array.from({ length: 5 }, () => new Uint16Array(w)), col = new Uint16Array(w)
  for (let y = 0; y < h; y++) {
    const row = rows[y % 5]
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) { const v = (m.px[i] * 77 + m.px[i + 1] * 151 + m.px[i + 2] * 28) >> 8; col[x] += v - row[x]; row[x] = v }
    if (y < 4) continue
    let s = 0
    for (let x = 0, o = (y - 2) * w - 2; x < w; x++) { s += col[x]; if (x >= 5) s -= col[x - 5]; if (x >= 4) out[o + x] = s }
  }
  return out
}
/** Schwache Abweichungen, die zusammenhängen: Bei 6 und 8 in 8 pt liegt jeder Punkt noch im Bereich seiner Nachbarn, die Schwärzung der Stelle aber nicht.
 *  Geprüft wird das geglättete Bild (weniger Rauschen, flachere Kanten); Kontrast der ganzen Seite und Helligkeit des Papiers sind vorher angeglichen. */
function addFaint(a: Pixels, b: Pixels, shift: { x: number; y: number }, count: Uint8Array, box: Int32Array, cw: number, ch: number) {
  const A = sums(a), B = sums(b), aw = a.w, bw = b.w, x0 = Math.max(3, 3 - shift.x), x1 = Math.min(aw, bw - shift.x) - 3, y0 = Math.max(3, 3 - shift.y), y1 = Math.min(a.h, b.h - shift.y) - 3
  if (x1 <= x0 || y1 <= y0) return
  // Zellen neben deutlichen Abweichungen verfälschten den Abgleich
  const off = new Uint8Array(cw * ch)
  for (let c = 0; c < count.length; c++) if (count[c]) for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) { const x = c % cw + p, y = Math.floor(c / cw) + q; if (x >= 0 && x < cw && y >= 0 && y < ch) off[y * cw + x] = 1 }
  let ma = 0, mb = 0, va = 0, vb = 0, all = 0
  for (let y = y0; y < y1; y += 2) for (let x = x0, i = y * aw, j = (y + shift.y) * bw + shift.x; x < x1; x += 2) { if (off[(y >> 3) * cw + (x >> 3)]) continue; const p = A[i + x], q = B[j + x]; ma += p; mb += q; va += p * p; vb += q * q; all++ }
  all ||= 1; va = va / all - (ma / all) ** 2; vb = vb / all - (mb / all) ** 2
  const gain = va > 0 && vb > 0 ? Math.max(0.8, Math.min(1.25, Math.sqrt(va / vb))) : 1
  if (gain !== 1) for (let i = 0; i < B.length; i++) B[i] = B[i] * gain
  // Mittlerer Unterschied der Umgebung, Felder von 32 Bildpunkten samt Nachbarfeldern
  const gw = (aw >> 5) + 3, gh = (a.h >> 5) + 3, sum = new Float64Array(gw * gh), num = new Float64Array(gw * gh), base = new Float64Array(gw * gh)
  for (let y = y0; y < y1; y += 2) for (let x = x0, i = y * aw, j = (y + shift.y) * bw + shift.x; x < x1; x += 2) { if (off[(y >> 3) * cw + (x >> 3)]) continue; const g = ((y >> 5) + 1) * gw + (x >> 5) + 1; sum[g] += A[i + x] - B[j + x]; num[g]++ }
  for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) { let s = 0, n = 0; for (let q = y - 1; q <= y + 1; q++) for (let p = x - 1; p <= x + 1; p++) { s += sum[q * gw + p]; n += num[q * gw + p] } base[y * gw + x] = n ? s / n : 0 }
  const over = (v: number, Q: Uint16Array, w: number, i: number) => {
    let low = Infinity, high = -Infinity
    for (let q = i - w; q <= i + w; q += w) for (let p = q - 1; p <= q + 1; p++) { const z = Q[p]; if (z < low) low = z; if (z > high) high = z }
    return low - v > FAINT || v - high > FAINT
  }
  const faint = new Uint8Array(cw * ch)
  for (let y = y0; y < y1; y++) for (let x = x0, i = y * aw, j = (y + shift.y) * bw + shift.x; x < x1; x++) {
    const m = base[((y >> 5) + 1) * gw + (x >> 5) + 1], d = A[i + x] - B[j + x] - m
    if ((d > FAINT || d < -FAINT) && (over(A[i + x] - m, B, bw, j + x) || over(B[j + x] + m, A, aw, i + x))) faint[(y >> 3) * cw + (x >> 3)]++
  }
  // Fenster von 2 × 2 Zellen; neben einer deutlichen Abweichung sagt der verwischte Rand nichts Neues
  const hits = new Set<number>()
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const cells = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]].filter(([p, q]) => p < cw && q < ch).map(([p, q]) => q * cw + p)
    if (cells.reduce((n, c) => n + faint[c], 0) < 14) continue
    let near = 0
    for (let q = Math.max(0, y - 1); q <= Math.min(ch - 1, y + 2); q++) for (let p = Math.max(0, x - 1); p <= Math.min(cw - 1, x + 2); p++) near += count[q * cw + p]
    if (near < 4) for (const c of cells) if (faint[c]) hits.add(c)
  }
  for (const c of hits) { const k = c * 4, x = c % cw * 8, y = Math.floor(c / cw) * 8; count[c] = Math.max(4, count[c]); box[k] = x; box[k + 1] = y; box[k + 2] = Math.min(aw, x + 8) - 1; box[k + 3] = Math.min(a.h, y + 8) - 1 }
}
/** Schwelle für addFaint, als Summe über 25 Bildpunkte */
const FAINT = 12 * 25

export function imageDiff(a: Pixels, b: Pixels, o: ImageDiffOptions = {}): ImageDiffResult {
  const tol = o.tolerance ?? 48, max = o.max ?? 400, full = (m: Pixels) => ({ x: 0, y: 0, w: m.w, h: m.h })
  if (!a.w || !a.h || !b.w || !b.h || a.px.length < a.w * a.h * 4 || b.px.length < b.w * b.h * 4) throw new Error('imageDiff: Bilddaten unvollständig')
  if (Math.abs((a.w / a.h) / (b.w / b.h) - 1) > 0.03) return { rects: [full(a)], rectsB: [full(b)], share: 1, shift: { x: 0, y: 0 }, size: true }
  a = opaque(a); b = opaque(b)
  // Größen, die nur gerundet abweichen, Punkt auf Punkt; sonst auf das Maß von a strecken
  const scale = (n: number, m: number) => Math.abs(n - m) <= 3 ? 1 : m / n
  const fx = scale(a.w, b.w), fy = scale(a.h, b.h), stretched = fx !== 1 || fy !== 1
  let map = b
  if (stretched) {
    const px = new Uint8ClampedArray(a.w * a.h * 4)
    for (let y = 0; y < a.h; y++) { const q = Math.min(b.h - 1, Math.floor((y + 0.5) * b.h / a.h)) * b.w; for (let x = 0; x < a.w; x++) { const i = (y * a.w + x) * 4, j = (q + Math.min(b.w - 1, Math.floor((x + 0.5) * b.w / a.w))) * 4; px[i] = b.px[j]; px[i + 1] = b.px[j + 1]; px[i + 2] = b.px[j + 2]; px[i + 3] = b.px[j + 3] } }
    map = { px, w: a.w, h: a.h }
  }
  const shift = o.align === false ? { x: 0, y: 0 } : shiftOf(a, map), A = a.px, B = map.px, aw = a.w, bw = map.w
  const far = (i: number, j: number) => {
    let d = A[i] - B[j]
    if (d > tol || d < -tol) return true
    d = A[i + 1] - B[j + 1]
    if (d > tol || d < -tol) return true
    d = A[i + 2] - B[j + 2]
    return d > tol || d < -tol
  }
  const within = (P: Pixels['px'], p: number, Q: Pixels['px'], w: number, h: number, x: number, y: number) => {
    const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1), y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1)
    for (let c = 0; c < 3; c++) {
      const v = P[p + c]
      let low = false, high = false
      for (let q = y0; q <= y1 && !(low && high); q++) for (let i = (q * w + x0) * 4 + c, end = (q * w + x1) * 4 + c; i <= end; i += 4) { const d = Q[i] - v; if (d <= tol) low = true; if (d >= -tol) high = true }
      if (!low || !high) return false
    }
    return true
  }
  // Zellen von 8 Bildpunkten mit Zahl und Ausdehnung der Abweichungen
  const C = 8, cw = Math.ceil(aw / C), ch = Math.ceil(a.h / C), count = new Uint8Array(cw * ch), box = new Int32Array(cw * ch * 4)
  let bad = 0
  for (let y = Math.max(0, -shift.y); y < a.h && y + shift.y < map.h; y++) for (let x = Math.max(0, -shift.x), end = Math.min(aw, bw - shift.x); x < end; x++) {
    const i = (y * aw + x) * 4, bx = x + shift.x, by = y + shift.y, j = (by * bw + bx) * 4
    if (A[i] === B[j] && A[i + 1] === B[j + 1] && A[i + 2] === B[j + 2] && A[i + 3] === B[j + 3]) continue
    if (!far(i, j)) continue
    // Kantenglättung und Versatz bis einen Punkt, auch um Bruchteile: Liegt der Wert beiderseits im Bereich der Nachbarschaft, ist es dieselbe Kante
    if (within(A, i, B, bw, map.h, bx, by) && within(B, j, A, aw, a.h, x, y)) continue
    bad++
    const c = (y >> 3) * cw + (x >> 3), k = c * 4
    if (!count[c]++) { box[k] = x; box[k + 1] = y; box[k + 2] = x; box[k + 3] = y } else { if (x < box[k]) box[k] = x; if (x > box[k + 2]) box[k + 2] = x; if (y > box[k + 3]) box[k + 3] = y }
  }
  addFaint(a, map, shift, count, box, cw, ch)
  // Benachbarte Zellen zu Bereichen; zu viele Bereiche: mit größerem Abstand noch einmal, damit keiner wegfällt
  let rects: Rect[] = []
  for (let reach = 2; ; reach *= 2) {
    rects = []
    const seen = new Uint8Array(cw * ch), stack: number[] = [], near: number[] = []
    for (let c = 0; c < count.length; c++) if (count[c]) near.push(c)
    // Abstand über Vergröberung statt über eine große Nachbarschaft, sonst wächst der Aufwand quadratisch
    const g = Math.max(1, reach >> 1), gw = Math.ceil(cw / g), grid = new Map<number, number[]>()
    for (const c of near) { const id = Math.floor(Math.floor(c / cw) / g) * gw + Math.floor((c % cw) / g), l = grid.get(id); if (l) l.push(c); else grid.set(id, [c]) }
    const span = g === 1 ? 2 : 1
    for (const [first] of grid) {
      if (seen[first]) continue
      seen[first] = 1; stack.push(first)
      let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, n = 0
      while (stack.length) {
        const id = stack.pop()!, gx = id % gw, gy = Math.floor(id / gw)
        for (const c of grid.get(id)!) { const k = c * 4; n += count[c]; x0 = Math.min(x0, box[k]); y0 = Math.min(y0, box[k + 1]); x1 = Math.max(x1, box[k + 2]); y1 = Math.max(y1, box[k + 3]) }
        for (let dy = -span; dy <= span; dy++) for (let dx = -span; dx <= span; dx++) { const q = (gy + dy) * gw + gx + dx; if (gx + dx >= 0 && gx + dx < gw && gy + dy >= 0 && grid.has(q) && !seen[q]) { seen[q] = 1; stack.push(q) } }
      }
      // Einzelne Punkte sind Rauschen; ein Komma oder i-Punkt hat bei 110 dpi mindestens vier
      if (n >= 4) rects.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 })
    }
    if (rects.length <= max || reach > cw + ch) break
  }
  rects = mergeOverlaps(rects)
  rects.sort((p, q) => p.y - q.y || p.x - q.x)
  return { rects, rectsB: rects.map(r => ({ x: (r.x + shift.x) * fx, y: (r.y + shift.y) * fy, w: r.w * fx, h: r.h * fy })), share: bad / (a.w * a.h), shift, size: false }
}
function mergeOverlaps(list: Rect[]): Rect[] {
  for (let again = true; again;) {
    again = false
    const out: Rect[] = []
    for (const r of list) {
      const o = out.find(q => r.x <= q.x + q.w && q.x <= r.x + r.w && r.y <= q.y + q.h && q.y <= r.y + r.h)
      if (!o) { out.push({ ...r }); continue }
      const x = Math.min(o.x, r.x), y = Math.min(o.y, r.y)
      o.w = Math.max(o.x + o.w, r.x + r.w) - x; o.h = Math.max(o.y + o.h, r.y + r.h) - y; o.x = x; o.y = y; again = true
    }
    list = out
  }
  return list
}
// [/feature:pdfconvert]
