// JSON lesen, ohne es auszuwerten: Der Text wird in seine Bausteine zerlegt, jeder mit seiner Stelle. Daraus entstehen die Prüfung
// (genaue Stelle, verständliche Meldung) und das Formatieren (format.ts), das Zahlen und Zeichenfolgen Zeichen für Zeichen übernimmt.
// Ohne CodeMirror und ohne Fenster, damit es sich prüfen lässt.

/** Eine Meldung der Formatprüfung. message ist der deutsche Text mit Platzhaltern (Schlüssel für die Übersetzung), args füllen sie */
export interface Problem {
  from: number; to: number; severity: 'error' | 'warning'; message: string; args?: Record<string, string | number>
  /** Der Text endet, bevor der Wert fertig ist */
  atEnd?: boolean
}

/** json: genau nach Norm. jsonc: Kommentare und ein Komma vor der schließenden Klammer sind erlaubt */
export type JsonKind = 'json' | 'jsonc'
export interface Tok { type: 'punct' | 'string' | 'number' | 'word' | 'line' | 'block'; from: number; to: number }

/** Kennzeichnet Meldungstexte: web/tests/i18nComplete.test.ts findet sie so und verlangt die englische Fassung */
const t = (s: string) => s
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const WORD = /[A-Za-z_$][\w$]*/y

/** Zeile (ab 1) einer Stelle */
export const lineAt = (text: string, pos: number, from = 0, line = 1) => { for (let i = text.indexOf('\n', from); i >= 0 && i < pos; i = text.indexOf('\n', i + 1)) line++; return line }
const shown = (c: string) => c === '\t' ? 'Tab' : c < ' ' || c === '\u007f' ? 'U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') : c

/** Text in Bausteine zerlegen; beim ersten Zeichen, das nicht passt, endet die Liste mit der Meldung dazu */
export function scanJson(text: string, kind: JsonKind, from = 0, to = text.length): { toks: Tok[]; bad: Problem | null } {
  const toks: Tok[] = []
  const fail = (a: number, b: number, message: string, args?: Problem['args']) => ({ toks, bad: { from: a, to: Math.max(b, Math.min(a + 1, to)), severity: 'error' as const, message, args } })
  let i = from
  while (i < to) {
    const c = text[i]
    if (c === ' ' || c === '\n' || c === '\t' || c === '\r') { i++; continue }
    if (c === '{' || c === '}' || c === '[' || c === ']' || c === ':' || c === ',') { toks.push({ type: 'punct', from: i, to: i + 1 }); i++; continue }
    if (c === '"') {
      let j = i + 1
      for (; ; j++) {
        if (j >= to || text[j] === '\n') return fail(i, j, t('Die Zeichenfolge wird nicht mit einem Anführungszeichen abgeschlossen.'))
        const d = text[j]
        if (d === '"') break
        if (d < ' ') return fail(j, j + 1, t('Das Steuerzeichen {char} darf in einer Zeichenfolge nicht stehen. Ein Tab wird als \\t geschrieben, ein Zeilenumbruch als \\n.'), { char: shown(d) })
        if (d !== '\\') continue
        const e = text[j + 1]
        if (e === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6))) return fail(j, Math.min(j + 6, to), t('Nach \\u müssen vier Zeichen aus 0–9 und A–F stehen.')); j += 5 }
        else if (e !== undefined && '"\\/bfnrt'.includes(e) && j + 1 < to) j++
        else return fail(j, Math.min(j + 2, to), t('Nach einem \\ sind in einer Zeichenfolge nur " \\ / b f n r t und u erlaubt. Ein einzelner \\ wird als \\\\ geschrieben.'))
      }
      toks.push({ type: 'string', from: i, to: j + 1 }); i = j + 1; continue
    }
    if (c === '-' || c >= '0' && c <= '9') {
      NUMBER.lastIndex = i
      const m = NUMBER.exec(text), end = m ? i + m[0].length : i
      // Was direkt danach noch zur Zahl gehören will (1.5.2, 0x10, 12abc), macht sie ungültig
      let j = Math.max(end, i + 1)
      while (j < to && /[\w.+-]/.test(text[j]) && !(j === end && (text[j] === '-' || text[j] === '+'))) j++
      if (!m || j > end || end > to) {
        const raw = text.slice(i, j)
        return fail(i, j, /^-?0\d/.test(raw) ? t('Eine Zahl darf nicht mit einer überzähligen Null beginnen.') : /^-?\d+\.$|^-?\d+\.[eE]/.test(raw) ? t('Nach dem Dezimalpunkt muss eine Ziffer stehen.')
          : raw === '-' ? t('Nach dem Minuszeichen fehlt die Zahl.') : t('„{text}“ ist keine gültige Zahl.'), { text: raw })
      }
      toks.push({ type: 'number', from: i, to: end }); i = end; continue
    }
    if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const line = text[i + 1] === '/'
      let j = line ? text.indexOf('\n', i) : text.indexOf('*/', i + 2)
      if (line) { if (j < 0 || j > to) j = to; if (text[j - 1] === '\r') j-- }
      else { if (j < 0 || j + 2 > to) return fail(i, i + 2, t('Der Kommentar wird nicht mit */ abgeschlossen.')); j += 2 }
      if (kind !== 'jsonc') return fail(i, j, t('Kommentare sind in JSON nicht erlaubt. Die Sprache „JSON mit Kommentaren“ (unten in der Statuszeile) lässt sie zu.'))
      toks.push({ type: line ? 'line' : 'block', from: i, to: j }); i = j; continue
    }
    WORD.lastIndex = i
    const w = WORD.exec(text)
    if (w && i + w[0].length <= to) {
      const word = w[0]
      if (word === 'true' || word === 'false' || word === 'null') { toks.push({ type: 'word', from: i, to: i + word.length }); i += word.length; continue }
      const low = word.toLowerCase()
      return fail(i, i + word.length, low === 'true' || low === 'false' || low === 'null' ? t('„{text}“ wird in JSON klein geschrieben: {word}.')
        : low === 'nan' || low === 'infinity' || low === 'undefined' ? t('„{text}“ gibt es in JSON nicht. Erlaubt sind Zahlen, Zeichenfolgen, true, false und null.')
        : t('„{text}“ steht ohne Anführungszeichen. Zeichenfolgen und Schlüssel stehen in doppelten Anführungszeichen.'), { text: word, word: low })
    }
    if (c === "'") return fail(i, i + 1, t('Zeichenfolgen und Schlüssel stehen in JSON in doppelten Anführungszeichen, nicht in einfachen.'))
    if (c === '+' || c === '.') return fail(i, i + 1, c === '+' ? t('Eine Zahl darf nicht mit + beginnen.') : t('Vor dem Dezimalpunkt muss eine Ziffer stehen.'))
    if (c === '\u00a0' || c === '\ufeff' || c === '\u2028' || c === '\u2029' || c === '\u200b') return fail(i, i + 1, t('Hier steht ein unsichtbares Zeichen ({char}), das in JSON nicht erlaubt ist.'), { char: 'U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') })
    return fail(i, i + 1, t('Das Zeichen „{char}“ passt hier nicht.'), { char: shown(c) })
  }
  return { toks, bad: null }
}

const pair = (open: string) => open === '{' ? '}' : ']'

/** Aufbau prüfen: Klammern, Kommas, Doppelpunkte, doppelte Schlüssel. Die erste Meldung der Art „error“ beendet die Prüfung.
 * partial: Die Bausteine enden an einem unlesbaren Zeichen; was am Ende noch offen ist, wird dann nicht gemeldet */
export function checkJsonToks(text: string, toks: Tok[], kind: JsonKind, end = text.length, partial = false): Problem[] {
  const out: Problem[] = []
  const err = (tok: { from: number; to: number }, message: string, args?: Problem['args']) => { out.push({ from: tok.from, to: Math.max(tok.to, tok.from + 1), severity: 'error', message, args }); return out }
  const stack: { open: Tok; keys: Set<string> | null }[] = []
  // value: Wert erwartet. first: Wert oder schließende Klammer (gleich nach der öffnenden). key: Schlüssel erwartet. colon, after: nach einem Wert
  let st: 'value' | 'first' | 'key' | 'colon' | 'after' = 'value', comma: Tok | null = null, last: Tok | null = null, any = false
  const src = (x: Tok) => text.slice(x.from, x.to)
  for (const tok of toks) {
    if (tok.type === 'line' || tok.type === 'block') continue
    any = true
    const s = tok.type === 'punct' ? text[tok.from] : '', top = stack[stack.length - 1]
    const closes = s === '}' || s === ']'
    if (closes && (st === 'first' || comma && (st === 'value' || st === 'key')) && top) {
      if (s !== pair(text[top.open.from])) return err(tok, t('„{close}“ passt nicht zur Klammer „{open}“ aus Zeile {line}.'), { close: s, open: text[top.open.from], line: lineAt(text, top.open.from) })
      if (comma && st !== 'first') { if (kind !== 'jsonc') return err(comma, t('Dieses Komma ist zu viel: Nach dem letzten Eintrag steht keines.')) }
      stack.pop(); st = 'after'; comma = null; last = tok; continue
    }
    if (st === 'value' || st === 'first' && text[top!.open.from] === '[') {
      if (s === '{' || s === '[') { stack.push({ open: tok, keys: s === '{' ? new Set() : null }); st = 'first' }
      else if (tok.type !== 'punct') st = 'after'
      else return err(tok, s === ',' ? t('Hier steht ein Komma, wo ein Wert erwartet wird.') : closes ? t('Vor „{char}“ fehlt ein Wert.') : t('Hier wird ein Wert erwartet: eine Zahl, eine Zeichenfolge, true, false, null, { oder [.'), { char: s })
      comma = null
    } else if (st === 'first' || st === 'key') {
      if (tok.type !== 'string') return err(tok, s === ',' ? t('Hier steht ein Komma, wo ein Schlüssel erwartet wird.') : t('Hier wird ein Schlüssel in doppelten Anführungszeichen erwartet.'))
      // Gleiche Schlüssel in anderer Schreibweise ("a" und "\u0061") gelten als gleich
      let key = src(tok)
      if (key.includes('\\')) try { key = JSON.stringify(JSON.parse(key)) } catch { /* bleibt, wie es ist */ }
      if (top!.keys!.has(key)) out.push({ from: tok.from, to: tok.to, severity: 'warning', message: t('Der Schlüssel {key} kommt in diesem Objekt mehrfach vor. Die meisten Programme nehmen den letzten Wert.'), args: { key: src(tok).length > 60 ? src(tok).slice(0, 60) + '…' : src(tok) } })
      top!.keys!.add(key); st = 'colon'; comma = null
    } else if (st === 'colon') {
      if (s !== ':') return err(tok, t('Nach dem Schlüssel fehlt der Doppelpunkt.'))
      st = 'value'
    } else {
      if (!top) return err(tok, t('Nach dem Ende des Werts steht noch etwas. Eine JSON-Datei enthält genau einen Wert.'))
      const obj = text[top.open.from] === '{'
      if (s === ',') { st = obj ? 'key' : 'value'; comma = tok }
      else if (closes) {
        if (s !== pair(text[top.open.from])) return err(tok, t('„{close}“ passt nicht zur Klammer „{open}“ aus Zeile {line}.'), { close: s, open: text[top.open.from], line: lineAt(text, top.open.from) })
        stack.pop()
      } else return err(last ? { from: last.to - 1, to: last.to } : tok, obj ? t('Nach diesem Eintrag fehlt ein Komma oder die schließende Klammer }.') : t('Nach diesem Eintrag fehlt ein Komma oder die schließende Klammer ].'))
    }
    last = tok
  }
  if (!any || partial) return out
  // Am Ende offen: zuerst das Nächstliegende (Doppelpunkt, Wert), dann die Klammer
  const open = stack[stack.length - 1]?.open
  const message = st === 'colon' ? t('Nach dem Schlüssel fehlt der Doppelpunkt.') : st === 'key' ? t('Nach dem Komma fehlt der nächste Eintrag.') : st === 'value' ? t('Hier fehlt ein Wert.')
    : open ? t('Die Klammer „{open}“ aus Zeile {line} wird nicht geschlossen.') : null
  if (message) out.push({ from: Math.max(0, (last?.to ?? end) - 1), to: last?.to ?? end, severity: 'error', message, atEnd: true, ...(open && st !== 'colon' && st !== 'key' && st !== 'value' ? { args: { open: text[open.from], line: lineAt(text, open.from) } } : {}) })
  return out
}

/** JSON prüfen; leer: in Ordnung. Eine leere Datei wird nicht beanstandet */
export function checkJson(text: string, kind: JsonKind): Problem[] {
  const { toks, bad } = scanJson(text, kind)
  const out = checkJsonToks(text, toks, kind, text.length, !!bad)
  // Ein Fehler im Aufbau vor dem unlesbaren Zeichen ist der erste und damit der, den man beheben muss
  return bad && !out.some(p => p.severity === 'error') ? [...out, bad] : out
}

/** JSON Lines: jede Zeile ein eigener Wert; leere Zeilen zählen nicht. Höchstens max Meldungen */
export function checkJsonLines(text: string, max = 100): Problem[] {
  const out: Problem[] = []
  for (let from = 0; from <= text.length && out.length < max;) {
    let to = text.indexOf('\n', from)
    if (to < 0) to = text.length
    const { toks, bad } = scanJson(text, 'json', from, to)
    if (bad) out.push(bad)
    else if (toks.length) {
      const errs = checkJsonToks(text, toks, 'json', to).map(p => p.atEnd ? { ...p, message: t('Der Wert endet nicht in dieser Zeile. In JSON Lines steht jeder Wert vollständig in einer Zeile.'), args: undefined } : p)
      out.push(...errs)
    }
    from = to + 1
  }
  return out.slice(0, max)
}
