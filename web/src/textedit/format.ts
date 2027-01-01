// Formatieren und Umformen von Text: JSON einrücken und verdichten, Zeilen sortieren, Leerzeichen und Tabs. Alles arbeitet am Text
// selbst. JSON wird dabei nie ausgewertet und neu geschrieben: Zahlen (1.0, 1e5, sehr große) und Zeichenfolgen bleiben Zeichen für
// Zeichen, die Reihenfolge der Schlüssel bleibt; nur der Leerraum zwischen den Bausteinen wird neu gesetzt.
import { checkJsonLines, checkJsonToks, type JsonKind, type Problem, scanJson, type Tok } from './json.ts'
import type { LangId } from './kinds.ts'
import { checkXml, indentXml } from './xml.ts'

/** Kennzeichnet Meldungstexte für web/tests/i18nComplete.test.ts */
const t = (s: string) => s
export type Formatted = { ok: true; text: string } | { ok: false; problem: Problem }
const tail = (text: string) => /\n[ \t\r]*$/.test(text) ? '\n' : ''

function tokens(text: string, kind: JsonKind): { toks: Tok[] } | { problem: Problem } {
  const { toks, bad } = scanJson(text, kind)
  const errs = checkJsonToks(text, toks, kind, text.length, !!bad).filter(p => p.severity === 'error')
  if (errs.length || bad) return { problem: errs[0] ?? bad! }
  return { toks }
}

/** JSON einrücken; unit: Zeichen je Stufe (zwei oder vier Leerzeichen, ein Tab). Kommentare (nur jsonc) bleiben an ihrem Baustein */
export function indentJson(text: string, kind: JsonKind, unit: string): Formatted {
  const r = tokens(text, kind)
  if ('problem' in r) return { ok: false, problem: r.problem }
  const toks = r.toks
  let out = '', depth = 0, pend: '' | 'nl' | 'sp' = '', afterLine = false
  const put = (s: string) => { if (out) out += pend === 'nl' ? '\n' + unit.repeat(depth) : pend === 'sp' ? ' ' : ''; out += s; pend = '' }
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i], src = text.slice(tok.from, tok.to), prev = toks[i - 1]
    if (tok.type === 'line' || tok.type === 'block') {
      // Stand der Kommentar hinter einem Baustein in derselben Zeile, bleibt er dort
      const same = !!prev && !text.slice(prev.to, tok.from).includes('\n')
      if (same) { out += ' ' + src; if (tok.type === 'line') pend = 'nl'; else if (!pend) pend = 'sp' }
      else { pend = 'nl'; put(src); pend = 'nl' }
      afterLine = tok.type === 'line'
      continue
    }
    const c = tok.type === 'punct' ? src : ''
    if (c === '{' || c === '[') {
      const next = toks[i + 1]
      put(src)
      if (next && next.type === 'punct' && (text[next.from] === '}' || text[next.from] === ']')) { out += text[next.from]; i++ }
      else { depth++; pend = 'nl' }
    } else if (c === '}' || c === ']') { depth--; pend = 'nl'; put(src) }
    else if (c === ',' || c === ':') { if (!afterLine) pend = ''; put(src); pend = c === ',' ? 'nl' : 'sp' }
    else put(src)
    afterLine = false
  }
  return { ok: true, text: out + tail(text) }
}

/** JSON verdichten: aller Leerraum zwischen den Bausteinen fällt weg. Mit Kommentaren geht das nicht, ohne sie zu verlieren */
export function compactJson(text: string, kind: JsonKind): Formatted {
  const r = tokens(text, kind)
  if ('problem' in r) return { ok: false, problem: r.problem }
  const note = r.toks.find(x => x.type === 'line' || x.type === 'block')
  if (note) return { ok: false, problem: { from: note.from, to: note.to, severity: 'error', message: t('Die Datei enthält Kommentare. Beim Verdichten gingen sie verloren, deshalb bleibt sie, wie sie ist.') } }
  return { ok: true, text: r.toks.map(x => text.slice(x.from, x.to)).join('') + tail(text) }
}

/** JSON Lines: jeden Wert in seiner Zeile verdichten; Zeilen und ihre Reihenfolge bleiben */
export function compactJsonLines(text: string): Formatted {
  const bad = checkJsonLines(text, 1).find(p => p.severity === 'error')
  if (bad) return { ok: false, problem: bad }
  return { ok: true, text: text.split('\n').map(line => { const end = line.endsWith('\r') ? '\r' : ''; return scanJson(line, 'json').toks.map(x => line.slice(x.from, x.to)).join('') + end }).join('\n') }
}

/** Text dieser Sprache einrücken (unit: Zeichen je Stufe) oder verdichten (null) */
export function formatText(lang: LangId, text: string, unit: string | null): Formatted {
  const kind = lang === 'jsonc' ? 'jsonc' : 'json'
  if (unit === null) return lang === 'jsonl' ? compactJsonLines(text) : compactJson(text, kind)
  if (lang !== 'xml') return indentJson(text, kind, unit)
  const out = indentXml(text, unit)
  return out === null ? { ok: false, problem: checkXml(text)[0] } : { ok: true, text: out }
}

/** Für die Prüfung: die Bausteine ohne Leerraum, in ihrer Reihenfolge */
export const jsonContent = (text: string, kind: JsonKind) => scanJson(text, kind).toks.map(x => text.slice(x.from, x.to))

// ---------------- Zeilen ----------------
// Alle arbeiten auf Zeilen, die \n trennt. Ein \r am Zeilenende (Datei mit gemischten Zeilenenden) gehört zum Zeilenende und bleibt.

const lines = (text: string, f: (line: string) => string) => text.split('\n').map(l => { const cr = l.endsWith('\r') ? '\r' : ''; return f(cr ? l.slice(0, -1) : l) + cr }).join('\n')

/** Leerzeichen und Tabs am Zeilenende entfernen */
export const trimTrailing = (text: string) => lines(text, l => l.replace(/[ \t]+$/, ''))

/** Tabs durch Leerzeichen ersetzen, spaltengenau: Was untereinander stand, steht weiter untereinander */
export const tabsToSpaces = (text: string, width: number) => lines(text, l => {
  if (!l.includes('\t')) return l
  let out = '', col = 0
  for (const c of l) { if (c === '\t') { const n = width - col % width; out += ' '.repeat(n); col += n } else { out += c; col++ } }
  return out
})

/** Leerzeichen am Zeilenanfang durch Tabs ersetzen; ein Rest unter einer Tabbreite bleibt als Leerzeichen. Im Text ändert sich nichts */
export const spacesToTabs = (text: string, width: number) => lines(text, l => {
  const lead = /^[ \t]*/.exec(l)![0]
  if (!lead.includes(' ')) return l
  let col = 0
  for (const c of lead) col = c === '\t' ? col + width - col % width : col + 1
  return '\t'.repeat(Math.floor(col / width)) + ' '.repeat(col % width) + l.slice(lead.length)
})

/** Zeilen umstellen oder weglassen. Die letzte Zeile ist leer, wenn der Text mit einem Zeilenende aufhört: Sie nimmt daran nicht teil.
 * f bekommt die Zeilen ohne ihr \r und nennt die Nummern, die bleiben, in der neuen Reihenfolge. ends 'place': Die Zeilenenden bleiben an ihrem
 * Platz (Sortieren); 'line': Sie gehen mit ihrer Zeile weg. Hinter der letzten Zeile steht immer, was dort stand: Bei gemischten Zeilenenden
 * bliebe sonst ein einzelnes \r am Ende der Datei zurück */
const body = (text: string, ends: 'place' | 'line', f: (rows: string[]) => number[]) => {
  const all = text.split('\n'), last = all[all.length - 1] === '' && all.length > 1 ? all.pop()! : null
  const cr = all.map(s => s.endsWith('\r') ? '\r' : ''), rows = all.map((s, i) => cr[i] ? s.slice(0, -1) : s), keep = f(rows)
  const out = keep.map((n, i) => rows[n] + (i === keep.length - 1 ? cr[cr.length - 1] : ends === 'place' ? cr[i] : cr[n]))
  return (last === null ? out : [...out, last]).join('\n')
}

/** Zeilen sortieren; gleichrangige behalten ihre Reihenfolge. locale: Sprache der Oberfläche (ä bei a) */
export function sortLines(text: string, o: { descending?: boolean; locale?: string } = {}) {
  const cmp = new Intl.Collator(o.locale, { numeric: true, sensitivity: 'variant', caseFirst: 'upper' })
  return body(text, 'place', rows => { const out = rows.map((_, i) => i).sort((a, b) => cmp.compare(rows[a], rows[b]) || (rows[a] < rows[b] ? -1 : rows[a] > rows[b] ? 1 : a - b)); return o.descending ? out.reverse() : out })
}

/** Doppelte Zeilen entfernen: Die erste bleibt an ihrer Stelle, spätere gleiche fallen weg */
export const uniqueLines = (text: string) => body(text, 'line', rows => { const seen = new Set<string>(); return rows.map((_, i) => i).filter(i => !seen.has(rows[i]) && seen.add(rows[i])) })

/** Leere Zeilen (auch solche nur aus Leerzeichen) entfernen */
export const dropEmptyLines = (text: string) => body(text, 'line', rows => rows.map((_, i) => i).filter(i => /[^ \t\r]/.test(rows[i])))
