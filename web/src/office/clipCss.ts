// Stilangaben im HTML der Zwischenablage lesen. Excel und Word geben Schrift, Füllung und Rahmen über Klassen in einem Stilblock an. Der Block wird nur
// gelesen, nie in die Seite gesetzt: Daraus kommen einzelne Angaben, die jeder Benutzer dieses Moduls selbst prüft (Farbe nur als #rrggbb).
export type Css = Record<string, string>

// Der Inhalt ist fremd: Alles hier geht einmal von vorn nach hinten durch, damit auch ein präparierter Block die Seite nicht anhält.
/** So viele Angaben je Regel, Auswahlen je Regel und Klassen je Element zählen; Office braucht einen Bruchteil davon */
const MAX_DECL = 300, MAX_SELECT = 300, MAX_CLASS = 50, MAX_RULES = 20_000

/** Stelle nach dem schließenden Zeichen; -1: Es fehlt */
function endOf(s: string, at: number, quote: string): number {
  for (let i = at + 1; i < s.length; i++) { if (s[i] === '\\') i++; else if (s[i] === quote) return i + 1 }
  return -1
}
const isWord = (c: number) => c >= 48 && c <= 57 || c >= 65 && c <= 90 || c >= 97 && c <= 122 || c === 95 || c === 45, isSpace = (c: number) => c === 32 || c >= 9 && c <= 13 || c === 160
/** Angaben „a: b; c: d“; Anführungszeichen und \ schützen ; und : */
export function declarations(s: string): Css {
  const out: Css = Object.create(null), open = { '"': false, "'": false }
  for (let i = 0, n = 0; n < MAX_DECL; n++) {
    const colon = s.indexOf(':', i)
    if (colon < 0) break
    let z = colon; while (z > i && isSpace(s.charCodeAt(z - 1))) z--
    let a = z; while (a > i && isWord(s.charCodeAt(a - 1))) a--
    let e = colon + 1
    if (a === z) { i = e; continue }
    for (; e < s.length && s[e] !== ';'; e++) {
      const c = s[e]
      if (c === '\\') { if (e + 1 >= s.length) break; e++ }
      else if (c === '"' || c === "'") { const to: number = open[c] ? -1 : endOf(s, e, c); if (to < 0) { open[c] = true; break } e = to - 1 }
    }
    out[s.slice(a, z).toLowerCase()] = s.slice(colon + 1, e).trim()
    i = e
  }
  return out
}
/** Ohne Zwischentexte; einer ohne Ende reicht bis zum Schluss */
function bare(s: string): string {
  const out: string[] = []
  for (let i = 0; ;) { const a = s.indexOf('/*', i); if (a < 0) { out.push(s.slice(i)); break } out.push(s.slice(i, a)); const z = s.indexOf('*/', a + 2); if (z < 0) break; i = z + 2 }
  return out.join('')
}
/** Regeln „Auswahl { Angaben }“ der innersten Ebene */
function* blocksOf(s: string): Generator<[string, string]> {
  let from = 0, open = -1
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '"' && open >= 0) { const to = endOf(s, i, c); if (to < 0) return; i = to - 1 }
    else if (c === '{') { if (open >= 0) from = open + 1; open = i }
    else if (c === '}') { if (open >= 0) yield [s.slice(from, open), s.slice(open + 1, i)]; from = i + 1; open = -1 }
  }
}
/** Regeln für „td“ und „.klasse“ aus allen Stilblöcken; andere Auswahlen (@page, Kombinationen) zählen nicht */
export function rulesOf(doc: Document): Map<string, Css> {
  const out = new Map<string, Css>()
  for (const el of doc.querySelectorAll('style')) {
    for (const [select, body] of blocksOf(bare((el.textContent ?? '').slice(0, 2_000_000).replace(/<!--|-->/g, '')))) {
      let css: Css | null = null
      for (const sel of select.split(',', MAX_SELECT)) {
        const k = sel.trim().toLowerCase()
        if (/^(?:td|(?:[a-z]\w*)?\.[\w-]+)$/.test(k) && (out.has(k) || out.size < MAX_RULES)) out.set(k, Object.assign(out.get(k) ?? Object.create(null), css ??= declarations(body)))
      }
    }
  }
  return out
}
/** Was für ein Element gilt: Grundangaben der Zellen, Klassen, eigene Angaben */
export function cssOf(el: Element, rules: Map<string, Css>, base: Css | undefined = el.tagName === 'TD' || el.tagName === 'TH' ? rules.get('td') : undefined): Css {
  const out: Css = Object.assign(Object.create(null), base), tag = el.tagName.toLowerCase()
  for (const c of (el.getAttribute('class') ?? '').toLowerCase().split(/\s+/, MAX_CLASS)) if (c) Object.assign(out, rules.get('.' + c), rules.get(`${tag}.${c}`))
  return Object.assign(out, declarations(el.getAttribute('style') ?? ''))
}

const NAMES: Record<string, string> = { black: '#000000', white: '#ffffff', red: '#ff0000', lime: '#00ff00', blue: '#0000ff', yellow: '#ffff00', aqua: '#00ffff', cyan: '#00ffff', fuchsia: '#ff00ff', magenta: '#ff00ff', maroon: '#800000', green: '#008000', navy: '#000080', olive: '#808000', purple: '#800080', teal: '#008080', silver: '#c0c0c0', gray: '#808080', grey: '#808080', windowtext: '#000000', window: '#ffffff' }
/** Farbe als #rrggbb; sonst undefined (auch „none“, „transparent“ und „auto“) */
export function colorOf(v: string | undefined): string | undefined {
  for (const x of (v ?? '').toLowerCase().match(/#[0-9a-f]{3,8}\b|rgba?\([^()]*\)|[a-z]+/g) ?? []) {
    if (Object.hasOwn(NAMES, x)) return NAMES[x]
    if (/^#[0-9a-f]{6}$/.test(x)) return x
    if (/^#[0-9a-f]{3}$/.test(x)) return '#' + [...x.slice(1)].map(c => c + c).join('')
    const m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(x)
    if (!m) continue
    // Durchscheinende Farbe: was auf weißem Grund zu sehen ist
    const a = m[4] === undefined ? 1 : Math.min(1, parseFloat(m[4]) / (m[4].endsWith('%') ? 100 : 1))
    return a ? '#' + m.slice(1, 4).map(c => Math.round(255 + (Math.min(255, Number(c)) - 255) * a).toString(16).padStart(2, '0')).join('') : undefined
  }
  return undefined
}
/** Füllung eines Kastens */
export const fillOf = (c: Css) => colorOf(c['background-color']) ?? colorOf((c.background ?? '').replace(/url\([^()]*\)/gi, ''))
/** Stammt das HTML aus Excel? */
export const fromExcel = (html: string) => /<meta[^>]+content\s*=\s*"?Excel\.Sheet/i.test(html) || /xmlns:x\s*=\s*"urn:schemas-microsoft-com:office:excel"/i.test(html)
