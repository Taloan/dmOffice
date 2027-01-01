// XML lesen, ohne es auszuwerten: zerlegen in Marken, Text, Kommentare; daraus die Prüfung auf Wohlgeformtheit und das Einrücken.
// Es wird nichts geladen und nichts ausgeführt (keine DTD, keine Entitäten von außen). Ohne CodeMirror und ohne Fenster.
import { lineAt, type Problem } from './json.ts'

export interface XTok {
  /** open: <a>, close: </a>, empty: <a/>, text: Text zwischen Marken, cdata, comment, pi: <?…?>, doctype */
  type: 'open' | 'close' | 'empty' | 'text' | 'cdata' | 'comment' | 'pi' | 'doctype'
  from: number; to: number
  name?: string
  /** xml:space an dieser Marke */
  space?: 'preserve' | 'default'
}

/** Kennzeichnet Meldungstexte für web/tests/i18nComplete.test.ts */
const t = (s: string) => s
const NAME = /[:A-Z_a-z\u00C0-\uFFFF][-.0-9:A-Z_a-z\u00B7\u00C0-\uFFFF]*/y
const REF = /&(?:#[0-9]+|#x[0-9a-fA-F]+|[:A-Z_a-z\u00C0-\uFFFF][-.0-9:A-Z_a-z\u00B7\u00C0-\uFFFF]*);/y
const KNOWN = new Set(['lt', 'gt', 'amp', 'apos', 'quot'])
const WS = /[ \t\r\n]*/y
const blank = (s: string) => !/[^ \t\r\n]/.test(s)

/** Zerlegen und dabei prüfen. Beim ersten Fehler endet die Liste; bad nennt ihn */
export function scanXml(text: string): { toks: XTok[]; bad: Problem | null } {
  const toks: XTok[] = [], n = text.length
  const fail = (a: number, b: number, message: string, args?: Problem['args']) => ({ toks, bad: { from: a, to: Math.max(Math.min(b, n), Math.min(a + 1, n)), severity: 'error' as const, message, args } })
  const open: XTok[] = []
  let root = 0, doctype = false, i = 0
  const name = (at: number) => { NAME.lastIndex = at; return NAME.exec(text)?.[0] ?? '' }
  const ws = (at: number) => { WS.lastIndex = at; return at + WS.exec(text)![0].length }
  /** Text oder Attributwert: Verweise und unerlaubte Zeichen. Liefert die Meldung oder null */
  const content = (a: number, b: number, attr: boolean): ReturnType<typeof fail> | null => {
    for (let j = a; j < b; j++) {
      const c = text[j]
      if (c === '&') {
        REF.lastIndex = j
        const m = REF.exec(text)
        if (!m || j + m[0].length > b) return fail(j, j + 1, t('Ein einzelnes & muss als &amp; geschrieben werden.'))
        const ref = m[0].slice(1, -1)
        if (ref[0] !== '#' && !KNOWN.has(ref) && !doctype) return fail(j, j + m[0].length, t('Die Entität {ref} ist nicht bekannt. Ohne eigene Festlegung gibt es nur &lt; &gt; &amp; &apos; und &quot;.'), { ref: m[0] })
        j += m[0].length - 1
      } else if (c === '<' && attr) return fail(j, j + 1, t('Ein < in einem Attributwert muss als &lt; geschrieben werden.'))
      else if (c < ' ' && c !== '\t' && c !== '\n' && c !== '\r') return fail(j, j + 1, t('Das Steuerzeichen {char} ist in XML nicht erlaubt.'), { char: 'U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') })
      else if (c === ']' && !attr && text.startsWith(']]>', j)) return fail(j, j + 3, t('Die Zeichenfolge ]]> darf im Text nicht stehen; das > wird als &gt; geschrieben.'))
    }
    return null
  }
  while (i < n) {
    if (text[i] !== '<') {
      let j = text.indexOf('<', i)
      if (j < 0) j = n
      const bad = content(i, j, false)
      if (bad) return bad
      if (!open.length && !blank(text.slice(i, j))) { const at = i + text.slice(i, j).search(/[^ \t\r\n]/); return fail(at, j, root ? t('Nach dem Ende des Wurzelelements darf kein Text mehr stehen.') : t('Vor dem Wurzelelement darf kein Text stehen.')) }
      toks.push({ type: 'text', from: i, to: j }); i = j; continue
    }
    if (text.startsWith('<!--', i)) {
      const j = text.indexOf('-->', i + 4)
      if (j < 0) return fail(i, i + 4, t('Der Kommentar wird nicht mit --> abgeschlossen.'))
      const inner = text.indexOf('--', i + 4)
      if (inner >= 0 && inner < j) return fail(inner, inner + 2, t('In einem Kommentar dürfen keine zwei Bindestriche hintereinander stehen.'))
      toks.push({ type: 'comment', from: i, to: j + 3 }); i = j + 3; continue
    }
    if (text.startsWith('<![CDATA[', i)) {
      if (!open.length) return fail(i, i + 9, t('Ein CDATA-Abschnitt darf nur innerhalb des Wurzelelements stehen.'))
      const j = text.indexOf(']]>', i + 9)
      if (j < 0) return fail(i, i + 9, t('Der CDATA-Abschnitt wird nicht mit ]]> abgeschlossen.'))
      toks.push({ type: 'cdata', from: i, to: j + 3 }); i = j + 3; continue
    }
    if (text.startsWith('<?', i)) {
      const target = name(i + 2), j = text.indexOf('?>', i + 2)
      if (!target) return fail(i, i + 2, t('Nach <? fehlt der Name der Anweisung.'))
      if (j < 0) return fail(i, i + 2 + target.length, t('Die Anweisung wird nicht mit ?> abgeschlossen.'))
      if (target.toLowerCase() === 'xml' && i > 0) return fail(i, j + 2, t('Die XML-Deklaration muss ganz am Anfang der Datei stehen, auch ohne Leerzeichen oder Leerzeile davor.'))
      toks.push({ type: 'pi', from: i, to: j + 2, name: target }); i = j + 2; continue
    }
    if (text.startsWith('<!DOCTYPE', i)) {
      if (root || open.length) return fail(i, i + 9, t('Die DOCTYPE-Angabe muss vor dem Wurzelelement stehen.'))
      if (doctype) return fail(i, i + 9, t('Es darf nur eine DOCTYPE-Angabe geben.'))
      // Bis zum schließenden >, über Anführungszeichen und die eckige Klammer mit eigenen Festlegungen hinweg
      let j = i + 9, depth = 0, quote = ''
      for (; j < n; j++) {
        const c = text[j]
        if (quote) { if (c === quote) quote = ''; continue }
        if (c === '"' || c === "'") quote = c
        else if (c === '[') depth++
        else if (c === ']') depth--
        else if (c === '<' && text.startsWith('<!--', j)) { const e = text.indexOf('-->', j + 4); if (e < 0) break; j = e + 2 }
        else if (c === '>' && depth <= 0) break
      }
      if (j >= n) return fail(i, i + 9, t('Die DOCTYPE-Angabe wird nicht mit > abgeschlossen.'))
      doctype = true
      toks.push({ type: 'doctype', from: i, to: j + 1 }); i = j + 1; continue
    }
    if (text[i + 1] === '/') {
      const tag = name(i + 2)
      if (!tag) return fail(i, i + 2, t('Nach </ fehlt der Name des Elements.'))
      const j = ws(i + 2 + tag.length)
      if (text[j] !== '>') return fail(i, j, t('Die Endmarke </{name} wird nicht mit > abgeschlossen.'), { name: tag })
      const top = open.pop()
      if (!top) return fail(i, j + 1, t('Zur Endmarke </{name}> gibt es keine offene Anfangsmarke.'), { name: tag })
      if (top.name !== tag) return fail(i, j + 1, t('Die Endmarke </{name}> passt nicht zu <{open}> aus Zeile {line}.'), { name: tag, open: top.name!, line: lineAt(text, top.from) })
      toks.push({ type: 'close', from: i, to: j + 1, name: tag }); i = j + 1; continue
    }
    const tag = name(i + 1)
    if (!tag) return fail(i, i + 1, t('Ein einzelnes < muss als &lt; geschrieben werden.'))
    if (!open.length && root) return fail(i, i + 1 + tag.length, t('Ein XML-Dokument hat genau ein Wurzelelement; <{name}> wäre ein zweites.'), { name: tag })
    let j = i + 1 + tag.length, space: XTok['space']
    const seen = new Set<string>()
    for (; ;) {
      const k = ws(j)
      if (k >= n) return fail(i, i + 1 + tag.length, t('Die Marke <{name} wird nicht mit > abgeschlossen.'), { name: tag })
      if (text[k] === '>' || text[k] === '/' && text[k + 1] === '>') { j = k; break }
      const attr = name(k)
      if (!attr) return fail(k, k + 1, text[k] === '<' ? t('Die Marke <{name} wird nicht mit > abgeschlossen.') : t('Das Zeichen „{char}“ passt in der Marke <{name}> nicht.'), { name: tag, char: text[k] })
      if (k === j) return fail(k, k + attr.length, t('Vor dem Attribut {attr} fehlt ein Leerzeichen.'), { attr })
      if (seen.has(attr)) return fail(k, k + attr.length, t('Das Attribut {attr} steht in <{name}> doppelt.'), { attr, name: tag })
      seen.add(attr)
      const eq = ws(k + attr.length)
      if (text[eq] !== '=') return fail(k, k + attr.length, t('Dem Attribut {attr} fehlt der Wert: {attr}="…".'), { attr })
      const q = ws(eq + 1), quote = text[q]
      if (quote !== '"' && quote !== "'") return fail(q, q + 1, t('Der Wert des Attributs {attr} muss in Anführungszeichen stehen.'), { attr })
      const end = text.indexOf(quote, q + 1)
      if (end < 0) return fail(q, q + 1, t('Der Wert des Attributs {attr} wird nicht mit einem Anführungszeichen abgeschlossen.'), { attr })
      const bad = content(q + 1, end, true)
      if (bad) return bad
      if (attr === 'xml:space') { const v = text.slice(q + 1, end); if (v === 'preserve' || v === 'default') space = v }
      j = end + 1
    }
    const empty = text[j] === '/'
    const tok: XTok = { type: empty ? 'empty' : 'open', from: i, to: j + (empty ? 2 : 1), name: tag, ...(space ? { space } : {}) }
    toks.push(tok)
    if (!open.length) root++
    if (!empty) open.push(tok)
    i = tok.to
  }
  if (open.length) { const top = open[open.length - 1]; return fail(top.from, top.from + 1 + top.name!.length, t('<{name}> wird nicht geschlossen: Die Endmarke </{name}> fehlt.'), { name: top.name! }) }
  if (!root && !blank(text)) return fail(Math.max(0, n - 1), n, t('Das Dokument hat kein Wurzelelement.'))
  return { toks, bad: null }
}

/** XML auf Wohlgeformtheit prüfen; leer: in Ordnung */
export const checkXml = (text: string): Problem[] => { const { bad } = scanXml(text); return bad ? [bad] : [] }

/** Welcher Text zwischen den Marken ist nur Satz (Zeilenumbruch und Einrückung) und darf beim Einrücken ersetzt werden? Nur der in
 * Elementen, die außer Leerraum ausschließlich Elemente, Kommentare und Anweisungen enthalten, und nicht unter xml:space="preserve".
 * drop: je Baustein, ob er solcher Leerraum ist. fixed: je Anfangsmarke, ob der Inhalt des Elements bleibt, wie er ist */
function layout(text: string, toks: XTok[]): { drop: boolean[]; fixed: boolean[] } {
  const n = toks.length, parent = new Array<number>(n).fill(-1), mixed = new Array<boolean>(n).fill(false), kids = new Array<number>(n).fill(0)
  const stack: number[] = []
  toks.forEach((tok, i) => {
    if (tok.type === 'close') stack.pop()
    const top = stack.length ? stack[stack.length - 1] : -1
    parent[i] = top
    if (tok.type === 'close') return
    if (top >= 0) { if (tok.type === 'cdata' || tok.type === 'text' && !blank(text.slice(tok.from, tok.to))) mixed[top] = true; else if (tok.type !== 'text') kids[top]++ }
    if (tok.type === 'open') stack.push(i)
  })
  // Ein Element mit Text, eines ohne Kinder (<a> </a>) und alles darunter bleibt Zeichen für Zeichen
  const fixed = new Array<boolean>(n).fill(false), drop = new Array<boolean>(n).fill(false)
  toks.forEach((tok, i) => {
    const p = parent[i]
    if (tok.type === 'open') fixed[i] = tok.space === 'preserve' || mixed[i] || !kids[i] || p >= 0 && fixed[p]
    drop[i] = tok.type === 'text' && (p < 0 || !fixed[p])
  })
  return { drop, fixed }
}

/** XML einrücken. Geändert wird nur Leerraum zwischen Marken, der kein Inhalt sein kann; Text, Attribute, Kommentare und alles in
 * Elementen mit Text bleiben Zeichen für Zeichen. null: Das Dokument ist nicht wohlgeformt */
export function indentXml(text: string, unit: string): string | null {
  const { toks, bad } = scanXml(text)
  if (bad) return null
  const { drop, fixed } = layout(text, toks)
  let out = '', depth = 0, inline = 0
  toks.forEach((tok, i) => {
    const src = text.slice(tok.from, tok.to)
    // inline: innerhalb eines Elements, dessen Inhalt bleibt, wie er ist
    if (inline) { out += src; if (tok.type === 'open') inline++; else if (tok.type === 'close' && --inline === 0) depth--; return }
    if (drop[i]) return
    if (tok.type === 'close') depth--
    if (out) out += '\n'
    out += unit.repeat(Math.max(0, depth)) + src
    if (tok.type === 'open') { depth++; if (fixed[i]) inline = 1 }
  })
  return out + (/\n[ \t\r]*$/.test(text) ? '\n' : '')
}

/** Für die Prüfung: die Folge der Bausteine ohne den Leerraum, der beim Einrücken ersetzt werden darf */
export function xmlContent(text: string): string[] | null {
  const { toks, bad } = scanXml(text)
  if (bad) return null
  const { drop } = layout(text, toks)
  return toks.filter((_, i) => !drop[i]).map(tok => text.slice(tok.from, tok.to))
}
