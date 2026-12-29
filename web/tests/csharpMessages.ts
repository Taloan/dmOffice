// Liest aus C#-Quelltext die Meldungen, die der Server an die Oberfläche gibt: `error = "…"` und `new …Exception("…")`.
// Zusammengesetzte Texte ("a" + x + "b", $"a{x}b") werden zu einem Muster, wechselnde Teile sind darin null.
// Bei x ? "a" : "b" und x ?? "a" zählt jeder Zweig einzeln. Aufrufe und switch gelten als wechselnder Teil.

export type Part = string | null
export interface Message { line: number; kind: string; parts: Part[]; inserts: string[] }
interface Alt { parts: Part[]; inserts: string[] }

const MaxAlternatives = 12

/** Alle Meldungen einer Datei. `kinds` sind Feldnamen wie „error“ und dazu jede Exception. */
export function messagesOf(source: string, kinds = 'error|warning'): Message[] {
  return read(source, new RegExp(`(?<![\\w.])(${kinds})\\s*=\\s*(?![=>])|new (?:[\\w.]+\\.)?(\\w*Exception)\\(`, 'gi'))
}

/** Texte, die eine Hilfsmethode liefert: return "…", => "…" (auch Zweige von switch) und new("…"). */
export function returnedTexts(source: string): Message[] {
  return read(source, /\b(return)\s+|(=>)\s*|\b(new)\(/g)
}

function read(source: string, start: RegExp): Message[] {
  const s = source.replace(/\r\n/g, '\n')
  const out: Message[] = []
  const lines = [0]
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) lines.push(i + 1)
  let line = 0
  for (const m of s.matchAll(start)) {
    while (line + 1 < lines.length && lines[line + 1] <= m.index) line++
    if (/^\s*\/\//.test(s.slice(lines[line], m.index + 2))) continue
    for (const a of new Reader(s, m.index + m[0].length).expression())
      if (a.parts.some(p => p && /\p{L}{3}/u.test(p))) out.push({ line: line + 1, kind: m[2] ?? m[1] ?? 'error', ...a })
  }
  return out
}

class Reader {
  private s: string
  private i: number
  constructor(s: string, i: number) { this.s = s; this.i = i }

  /** Ausdruck bis zum nächsten , ; : ) } auf dieser Ebene; der Zeiger steht danach auf diesem Zeichen. */
  expression(): Alt[] {
    let left: Alt[] = [{ parts: [], inserts: [] }]
    const kept: Alt[] = []
    let from = this.i, open = false // open: seit `from` läuft ein Teil, der kein Text ist
    const close = () => {
      if (!open) return
      const text = this.s.slice(from, this.i).trim()
      left = left.map(a => ({ parts: [...a.parts, null], inserts: [...a.inserts, text] }))
      open = false
    }
    const literal = (alts: Alt[]) => {
      close()
      left = left.flatMap(a => alts.map(b => ({ parts: [...a.parts, ...b.parts], inserts: [...a.inserts, ...b.inserts] }))).slice(0, MaxAlternatives)
    }
    while (this.i < this.s.length) {
      const c = this.s[this.i]
      if (',;:)}]'.includes(c)) break
      if (/\s/.test(c)) { this.i++; continue }
      if (this.s.startsWith('//', this.i)) { this.i = this.end('\n'); continue }
      if (this.s.startsWith('/*', this.i)) { this.i = this.end('*/') + 2; continue }
      if (c === '+' && !open) { this.i++; continue }
      if (c === '+') { close(); this.i++; continue }
      if (c === '?' && this.s[this.i + 1] === '?') {
        close(); this.i += 2
        kept.push(...left.filter(a => a.parts.some(p => p != null)))
        return [...kept, ...this.expression()].slice(0, MaxAlternatives)
      }
      if (c === '?' && !'.['.includes(this.s[this.i + 1])) {
        this.i++
        const yes = this.expression()
        if (this.s[this.i] === ':') this.i++
        return [...kept, ...yes, ...this.expression()].slice(0, MaxAlternatives)
      }
      if (/["$@]/.test(c) && /^[$@]*"/.test(this.s.slice(this.i, this.i + 4))) {
        if (open) { this.text(); continue } // Vergleich mit einem Text: gehört zum laufenden Teil
        literal([this.text()]); continue
      }
      if (c === '(' && !open) {
        this.i++
        const inner = this.expression()
        if (this.s[this.i] === ')') this.i++
        else { this.i = this.balanced(this.i) + 1; literal([{ parts: [null], inserts: ['(…)'] }]); continue }
        literal(inner); continue
      }
      if (!open) { open = true; from = this.i }
      if ('([{'.includes(c)) { this.i = this.balanced(this.i + 1) + 1; continue }
      if (c === '\'') { this.i = this.char(); continue }
      this.i++
    }
    close()
    return [...kept, ...left].slice(0, MaxAlternatives)
  }

  private end(what: string) { const j = this.s.indexOf(what, this.i); return j < 0 ? this.s.length : j }
  private char() { let j = this.i + 1; while (j < this.s.length && this.s[j] !== '\'') j += this.s[j] === '\\' ? 2 : 1; return j + 1 }

  /** Stelle der Klammer, die die Ebene ab `from` schließt. */
  private balanced(from: number): number {
    let depth = 0
    const keep = this.i
    this.i = from
    while (this.i < this.s.length) {
      const c = this.s[this.i]
      if (/["$@]/.test(c) && /^[$@]*"/.test(this.s.slice(this.i, this.i + 4))) { this.text(); continue }
      if (c === '\'') { this.i = this.char(); continue }
      if (this.s.startsWith('//', this.i)) { this.i = this.end('\n'); continue }
      if ('([{'.includes(c)) depth++
      else if (')]}'.includes(c) && depth-- === 0) break
      this.i++
    }
    const at = this.i
    this.i = keep
    return at
  }

  /** Ein Text in Anführungszeichen, der Zeiger steht danach dahinter. */
  private text(): Alt {
    let dollar = 0, verbatim = false
    for (; this.s[this.i] !== '"'; this.i++) if (this.s[this.i] === '$') dollar++; else verbatim = true
    if (this.s.startsWith('"""', this.i)) { // mehrzeilige Rohtexte sind keine Meldungen
      const quotes = /^"+/.exec(this.s.slice(this.i))![0]
      this.i += quotes.length
      this.i = this.end(quotes) + quotes.length
      return { parts: [null], inserts: ['"""'] }
    }
    this.i++
    const parts: Part[] = [], inserts: string[] = []
    let t = ''
    while (this.i < this.s.length) {
      const c = this.s[this.i]
      if (c === '"') {
        if (verbatim && this.s[this.i + 1] === '"') { t += '"'; this.i += 2; continue }
        this.i++; break
      }
      if (c === '\\' && !verbatim) {
        const n = this.s[this.i + 1]
        if (n === 'u') { t += String.fromCharCode(parseInt(this.s.slice(this.i + 2, this.i + 6), 16)); this.i += 6; continue }
        t += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n
        this.i += 2; continue
      }
      if (dollar && (c === '{' || c === '}') && this.s[this.i + 1] === c) { t += c; this.i += 2; continue }
      if (dollar && c === '{') {
        const e = this.balanced(this.i + 1)
        parts.push(t, null); t = ''
        inserts.push(this.s.slice(this.i + 1, e).trim())
        this.i = e + 1; continue
      }
      t += c; this.i++
    }
    parts.push(t)
    return { parts: parts.filter(p => p !== ''), inserts }
  }
}

/** Aufeinanderfolgende feste Teile zusammenziehen. */
export function joined(parts: Part[]): Part[] {
  const out: Part[] = []
  for (const p of parts) if (p != null && out.length && out.at(-1) != null) out[out.length - 1] += p; else out.push(p)
  return out
}
