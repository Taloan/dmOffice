// [feature:tablesmartart]
// SmartArt über den Zellen: liegt wie ein Bild auf dem Blatt (images, Feld sa, Datei ''). Der Inhalt ist eine Gliederung als Text:
// eine Zeile je Element, Einrückung mit Leerzeichen oder Tab macht eine Unterebene. Daraus entstehen einfache Formen (SmartShape),
// die die Oberfläche als SVG zeichnet und der Excel-Export als Formen schreibt. Ohne DOM: läuft auch im Thread für den Export.

export type SmartKind = 'process' | 'cycle' | 'hierarchy' | 'list' | 'pyramid'
export const SMART_KINDS: SmartKind[] = ['process', 'cycle', 'hierarchy', 'list', 'pyramid']
export type SmartTone = 'blue' | 'colorful' | 'shades' | 'green' | 'outline'
export const SMART_TONES: SmartTone[] = ['blue', 'colorful', 'shades', 'green', 'outline']
/** k Layout; text Gliederung; tone Farbschema, ohne Angabe blau */
export interface SmartArt { k: SmartKind; text: string; tone?: Exclude<SmartTone, 'blue'> }
export const MAX_SMART_TEXT = 4000, MAX_ITEMS = 60, MAX_LEVEL = 4

export function isSmartArt(x: unknown): x is SmartArt {
  const o = x as SmartArt | null
  return typeof o === 'object' && !!o && !Array.isArray(o) && SMART_KINDS.includes(o.k) && typeof o.text === 'string' && o.text.length <= MAX_SMART_TEXT
    && (o.tone === undefined || (o.tone as string) !== 'blue' && SMART_TONES.includes(o.tone)) && Object.keys(o).every(k => k === 'k' || k === 'text' || k === 'tone')
}

export interface SmartItem { text: string; kids: SmartItem[] }
/** Gliederung lesen: Tab zählt wie vier Leerzeichen; eine Zeile, die weiter eingerückt ist als die vorige, gehört zu ihr. Leere Zeilen zählen nicht. */
export function parseOutline(text: string): SmartItem[] {
  const roots: SmartItem[] = [], stack: { indent: number; item: SmartItem }[] = []
  let n = 0
  for (const raw of text.split(/\r?\n/)) {
    const body = raw.trim()
    if (!body) continue
    if (++n > MAX_ITEMS) break
    const indent = /^[ \t]*/.exec(raw)![0].replace(/\t/g, '    ').length, item: SmartItem = { text: body.slice(0, 200), kids: [] }
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    while (stack.length >= MAX_LEVEL) stack.pop()
    if (stack.length) stack[stack.length - 1].item.kids.push(item); else roots.push(item)
    stack.push({ indent, item })
  }
  return roots
}
/** Gliederung als Text mit zwei Leerzeichen je Ebene */
export const outlineText = (items: SmartItem[], level = 0): string => items.map(i => '  '.repeat(level) + i.text + (i.kids.length ? '\n' + outlineText(i.kids, level + 1) : '')).join('\n')

// ---------------- Formen ----------------

/** Eine Form: rect, round (abgerundet), ellipse, arrow (Pfeil nach rechts, mit rot gedreht), tri (Dreieck), trap (Trapez, top: Breite der oberen Kante 0..1), line.
 * text: Absätze, die erste Zeile ist die Überschrift; fs Schriftgröße in Pixeln; left: linksbündig */
export interface SmartShape {
  k: 'rect' | 'round' | 'ellipse' | 'arrow' | 'tri' | 'trap' | 'line'
  x: number; y: number; w: number; h: number; rot?: number; top?: number
  fill?: string; line?: string; lw?: number
  text?: string[]; fs?: number; color?: string; left?: boolean
}

const ACCENTS = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47']
/** Farbe zwischen a und Weiß (t: Anteil Weiß) */
const tint = (hex: string, t: number) => '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + 255 * t).toString(16).padStart(2, '0')).join('').toUpperCase()
const shade = (hex: string, t: number) => '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join('').toUpperCase()
/** Füllung, Rand, Schrift für Form i von n; soft: Pfeile und Verbinder */
export function toneOf(tone: SmartTone, i: number, n: number): { fill: string; line: string; color: string; soft: string } {
  switch (tone) {
    case 'colorful': { const a = ACCENTS[(i + 1) % ACCENTS.length]; return { fill: a, line: '#FFFFFF', color: a === '#FFC000' || a === '#A5A5A5' ? '#262626' : '#FFFFFF', soft: '#BFBFBF' } }
    case 'shades': { const t = n > 1 ? i / (n - 1) * .55 : 0, f = i === 0 ? shade('#4472C4', .25) : tint('#4472C4', t); return { fill: f, line: '#FFFFFF', color: t > .4 ? '#1F3864' : '#FFFFFF', soft: tint('#4472C4', .6) } }
    case 'green': return { fill: '#70AD47', line: '#FFFFFF', color: '#FFFFFF', soft: tint('#70AD47', .55) }
    case 'outline': return { fill: '#FFFFFF', line: '#4472C4', color: '#262626', soft: tint('#4472C4', .55) }
    default: return { fill: '#4472C4', line: '#FFFFFF', color: '#FFFFFF', soft: tint('#4472C4', .6) }
  }
}

/** Ungefähre Breite eines Texts in Pixeln (Segoe UI, Calibri). Ohne DOM, damit Oberfläche und Export gleich umbrechen. */
export function textWidth(s: string, fs: number): number {
  let w = 0
  for (const ch of s) w += ch === ' ' ? .28 : /[iljtf.,:;|!'Ii()[\]]/.test(ch) ? .3 : /[mwMW@]/.test(ch) ? .85 : /[A-ZÄÖÜ]/.test(ch) ? .64 : /\d/.test(ch) ? .55 : .52
  return w * fs
}
/** In Zeilen umbrechen; zu lange Wörter werden geteilt */
export function wrap(text: string, fs: number, width: number): string[] {
  const out: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter(Boolean)) {
    while (textWidth(word, fs) > width && word.length > 1) {
      if (line) { out.push(line); line = '' }
      let k = word.length - 1
      while (k > 1 && textWidth(word.slice(0, k), fs) > width) k--
      out.push(word.slice(0, k)); word = word.slice(k)
    }
    const next = line ? line + ' ' + word : word
    if (line && textWidth(next, fs) > width) { out.push(line); line = word } else line = next
  }
  if (line) out.push(line)
  return out
}
export const LINE = 1.2
/** Kleinste Schrift, bis zu der verkleinert wird, damit ein Wort ganz bleibt. Darunter wird es geteilt */
const WHOLE = 8
/** Größte Schrift (höchstens max), mit der alle Absätze umgebrochen in w × h passen; möglichst ohne ein Wort zu teilen */
export function fitSize(paras: string[], w: number, h: number, max: number, min = 6): number {
  if (w <= 0 || h <= 0) return min
  const words = paras.map(p => p.split(/\s+/))
  const size = (low: number, whole: boolean) => {
    for (let fs = Math.floor(max); fs >= low; fs -= fs > 14 ? 1 : .5) {
      const own = (i: number) => i ? fs * .85 : fs
      if (whole && words.some((ws, i) => ws.some(x => textWidth(x, own(i)) > w))) continue
      const lines = paras.flatMap((p, i) => wrap(p, own(i), w))
      if (lines.length * fs * LINE <= h && lines.every(l => textWidth(l, fs) <= w + .5)) return fs
    }
    return null
  }
  return size(Math.max(min, WHOLE), true) ?? size(min, false) ?? min
}
/** Zeilen einer Form: Überschrift und darunter die Unterpunkte (kleiner) */
export function linesOf(s: SmartShape, pad: number): { text: string; fs: number; bullet: boolean }[] {
  if (!s.text?.length || !s.fs) return []
  const room = Math.max(4, (s.k === 'trap' || s.k === 'tri' ? s.w * (s.k === 'tri' ? .45 : ((s.top ?? 0) + 1) / 2 * .92) : s.k === 'ellipse' ? s.w * .74 : s.w) - 2 * pad)
  return s.text.flatMap((p, i) => wrap(p, i ? s.fs! * .85 : s.fs!, room).map(text => ({ text, fs: i ? s.fs! * .85 : s.fs!, bullet: i > 0 })))
}

const flat = (i: SmartItem, depth = 0): string[] => i.kids.flatMap(k => ['• ' + k.text, ...flat(k, depth + 1)])
const paras = (i: SmartItem) => [i.text, ...flat(i)]

/** Formen für die Fläche w × h */
export function layoutSmart(sa: SmartArt, w: number, h: number): SmartShape[] {
  // Rand rundum, wie im Rahmen einer SmartArt in Office
  const m = Math.min(w, h) * .05
  return arrange(sa, w - 2 * m, h - 2 * m).map(s => ({ ...s, x: s.x + m, y: s.y + m }))
}
function arrange(sa: SmartArt, w: number, h: number): SmartShape[] {
  const items = parseOutline(sa.text), tone = sa.tone ?? 'blue'
  if (!items.length || w < 8 || h < 8) return []
  const out: SmartShape[] = []
  const pad = (s: SmartShape) => Math.max(3, Math.min(s.w, s.h) * .07)
  /** Gleiche Schrift für alle Formen mit Text, wie in Office */
  const finish = (max: number) => {
    const boxes = out.filter(s => s.text)
    const fit = (s: SmartShape) => { const p = pad(s), room = s.k === 'trap' || s.k === 'tri' ? s.w * (s.k === 'tri' ? .45 : ((s.top ?? 0) + 1) / 2 * .92) : s.k === 'ellipse' ? s.w * .74 : s.w; return fitSize(s.text!, room - 2 * p, (s.k === 'ellipse' ? s.h * .74 : s.k === 'tri' ? s.h * .55 : s.h) - 2 * p, max) }
    // Die Spitze der Pyramide ist zu schmal, um die Schrift der übrigen Schichten vorzugeben
    const rest = boxes.filter(s => s.k !== 'tri'), fs = Math.min(...(rest.length ? rest : boxes).map(fit))
    for (const s of boxes) s.fs = s.k === 'tri' && rest.length ? Math.min(fs, fit(s)) : fs
    return out
  }
  const big = Math.max(9, Math.min(24, Math.min(w, h) / 8))
  const n = items.length
  switch (sa.k) {
    case 'process': {
      const across = w >= h * .9, gap = .38
      // Kästen 3:2, Pfeile dazwischen
      const len = across ? w : h, side = across ? h : w, box = len / (n + (n - 1) * gap), kids = items.some(i => i.kids.length)
      const thick = Math.min(side, box * (across ? (kids ? 1.1 : .66) : (kids ? .9 : .5)) * (across ? 1 : 3)), at0 = (side - thick) / 2
      items.forEach((it, i) => {
        const c = toneOf(tone, i, n), p = i * box * (1 + gap)
        out.push({ k: 'round', ...(across ? { x: p, y: at0, w: box, h: thick } : { x: at0, y: p, w: thick, h: box }), fill: c.fill, line: c.line, lw: 1, text: paras(it), color: c.color, left: it.kids.length > 0 })
        if (i < n - 1) {
          // Pfeil mittig in der Lücke; senkrecht ist es derselbe Pfeil, um seine Mitte gedreht
          const aw = box * gap * .62, ah = Math.min(thick * .45, aw * 1.15), mid = p + box + box * gap / 2
          out.push(across ? { k: 'arrow', x: mid - aw / 2, y: side / 2 - ah / 2, w: aw, h: ah, fill: c.soft } : { k: 'arrow', x: side / 2 - aw / 2, y: mid - ah / 2, w: aw, h: ah, rot: 90, fill: c.soft })
        }
      })
      return finish(big)
    }
    case 'cycle': {
      const o = Math.min(w, h) / 2, cx = w / 2, cy = h / 2
      if (n === 1) { const c = toneOf(tone, 0, 1), d = o * 1.6; out.push({ k: 'ellipse', x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: c.fill, line: c.line, lw: 1, text: paras(items[0]), color: c.color }); return finish(big) }
      const s = Math.sin(Math.PI / n), d = Math.min(o * .95, 1.3 * s * o / (1 + .65 * s)), r = o - d / 2
      items.forEach((it, i) => {
        const a = -Math.PI / 2 + i * 2 * Math.PI / n, c = toneOf(tone, i, n)
        out.push({ k: 'ellipse', x: cx + r * Math.cos(a) - d / 2, y: cy + r * Math.sin(a) - d / 2, w: d, h: d, fill: c.fill, line: c.line, lw: 1, text: paras(it), color: c.color })
      })
      items.forEach((_, i) => {
        // Pfeil in der Mitte zwischen zwei Kreisen, entlang des Rings
        const a = -Math.PI / 2 + (i + .5) * 2 * Math.PI / n, chord = 2 * r * s, aw = Math.min((chord - d) * .62, d * .45), ah = Math.min(d * .28, aw * .9)
        if (aw < 6) return
        const mx = cx + r * Math.cos(a) * Math.cos(Math.PI / n), my = cy + r * Math.sin(a) * Math.cos(Math.PI / n)
        out.push({ k: 'arrow', x: mx - aw / 2, y: my - ah / 2, w: aw, h: ah, rot: (a * 180 / Math.PI + 90 + 360) % 360, fill: toneOf(tone, i, n).soft })
      })
      // Kreise über die Pfeile
      out.sort((a, b) => (a.k === 'arrow' ? 0 : 1) - (b.k === 'arrow' ? 0 : 1))
      return finish(big * .8)
    }
    case 'hierarchy': {
      // Baum: Breite je Knoten nach Zahl seiner Blätter, Ebenen gleich hoch
      const leaves = (i: SmartItem): number => i.kids.length ? i.kids.reduce((s, k) => s + leaves(k), 0) : 1
      const depth = (i: SmartItem): number => 1 + Math.max(0, ...i.kids.map(depth))
      const total = items.reduce((s, i) => s + leaves(i), 0), levels = Math.max(...items.map(depth))
      const unit = w / total, rowH = h / levels, bw = Math.min(unit * .86, rowH * 2.4), bh = Math.min(rowH * .62, bw * .7)
      const lines: SmartShape[] = [], boxes: SmartShape[] = []
      const soft = toneOf(tone, 0, 1).soft, conn = tone === 'colorful' ? '#A5A5A5' : soft === '#FFFFFF' ? '#8FAADC' : shade(soft, .2)
      const place = (it: SmartItem, lvl: number, from: number, idx: number): { cx: number; top: number; bottom: number } => {
        const span = leaves(it) * unit, cx = from + span / 2, top = lvl * rowH + (rowH - bh) / 2, c = toneOf(tone, tone === 'shades' ? lvl : idx, tone === 'shades' ? levels : n)
        boxes.push({ k: 'rect', x: cx - bw / 2, y: top, w: bw, h: bh, fill: c.fill, line: c.line, lw: 1, text: [it.text], color: c.color })
        let at = from
        const kids = it.kids.map((k, j) => { const p = place(k, lvl + 1, at, tone === 'colorful' ? idx + j + 1 : idx); at += leaves(k) * unit; return p })
        if (kids.length) {
          const mid = top + bh + (kids[0].top - top - bh) / 2
          lines.push({ k: 'line', x: cx, y: top + bh, w: 0, h: mid - top - bh, line: conn, lw: 1.25 })
          if (kids.length > 1) lines.push({ k: 'line', x: kids[0].cx, y: mid, w: kids[kids.length - 1].cx - kids[0].cx, h: 0, line: conn, lw: 1.25 })
          for (const k of kids) lines.push({ k: 'line', x: k.cx, y: mid, w: 0, h: k.top - mid, line: conn, lw: 1.25 })
        }
        return { cx, top, bottom: top + bh }
      }
      let at = 0
      items.forEach((it, i) => { place(it, 0, at, i); at += leaves(it) * unit })
      out.push(...lines, ...boxes)
      return finish(big * .85)
    }
    case 'list': {
      // Blöcke in einem Raster, dessen Felder etwa 3:2 sind
      let cols = 1, best = Infinity
      for (let c = 1; c <= n; c++) { const rows = Math.ceil(n / c), q = Math.abs(Math.log((w / c) / (h / rows) / 1.5)) + (rows * c - n) * .08; if (q < best) { best = q; cols = c } }
      const rows = Math.ceil(n / cols), gx = w / cols * .08, gy = h / rows * .1, bw = (w - gx * (cols - 1)) / cols, bh = (h - gy * (rows - 1)) / rows
      items.forEach((it, i) => {
        const c = toneOf(tone, i, n), r = Math.floor(i / cols), k = i % cols
        // Letzte Zeile mittig
        const inRow = r === rows - 1 ? n - r * cols : cols, off = (cols - inRow) * (bw + gx) / 2
        out.push({ k: 'rect', x: off + k * (bw + gx), y: r * (bh + gy), w: bw, h: bh, fill: c.fill, line: c.line, lw: 1, text: paras(it), color: c.color, left: it.kids.length > 0 })
      })
      return finish(big)
    }
    case 'pyramid': {
      // Dreieck in Schichten; das erste Element liegt oben
      const W = Math.min(w, h * 1.25), x0 = (w - W) / 2, gap = Math.min(4, h / n * .06), lh = (h - gap * (n - 1)) / n
      items.forEach((it, i) => {
        const y = i * (lh + gap), t = y / h, b = (y + lh) / h, c = toneOf(tone, i, n)
        out.push(i === 0 ? { k: 'tri', x: x0 + W * (1 - b) / 2, y, w: W * b, h: lh, fill: c.fill, line: c.line, lw: 1, text: paras(it), color: c.color }
          : { k: 'trap', x: x0 + W * (1 - b) / 2, y, w: W * b, h: lh, top: t / b, fill: c.fill, line: c.line, lw: 1, text: paras(it), color: c.color })
      })
      return finish(big)
    }
  }
}
// [/feature:tablesmartart]
