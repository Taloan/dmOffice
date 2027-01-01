// Formeln der OpenDocument-Dateien („of:=SUM([.A1:.B2];1)“) und die Schreibweise von Excel („SUM(A1:B2,1)“) ineinander umschreiben.
// Gelesen und geschrieben wird danach wie bei Excel (xlsx/formulas.ts).

const COL = /^\$?[A-Za-z]{1,3}$/, CELL = /^\$?[A-Za-z]{1,3}\$?\d+$/
const bareSheet = (s: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(s) && !CELL.test(s) && !/^R\d*C\d*$/i.test(s)
const quoteX = (s: string) => bareSheet(s) ? s : `'${s.replace(/'/g, "''")}'`
const quoteO = (s: string) => bareSheet(s) ? s : `'${s.replace(/'/g, "''")}'`

interface End { sheet?: string; cell: string }
/** „$'Mein Blatt'.A1“ oder „.A1“ */
function end(s: string): End | null {
  const m = /^\$?(?:'((?:[^']|'')+)'|([^.'\s:]+))?\.(\$?[A-Za-z]*\$?\d*)$/.exec(s)
  if (!m || !m[3]) return null
  const sheet = m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]
  return { ...(sheet !== undefined ? { sheet } : {}), cell: m[3] }
}
/** Inhalt von „[…]“ in Excel-Schreibweise; null: Bezug auf eine andere Datei, über mehrere Blätter oder kaputt */
function refToExcel(s: string): string | null {
  if (/^#REF!$/i.test(s)) return '#REF!'
  const parts = s.split(/:(?=(?:[^']*'[^']*')*[^']*$)/)
  if (parts.length > 2) return null
  const a = end(parts[0]), b = parts[1] === undefined ? null : end(parts[1])
  if (!a || (parts[1] !== undefined && !b)) return null
  if (a.sheet?.includes('#') || a.sheet?.startsWith('file:')) return null
  if (b?.sheet !== undefined && b.sheet !== a.sheet) return null
  return `${a.sheet !== undefined ? quoteX(a.sheet) + '!' : ''}${a.cell}${b ? ':' + b.cell : ''}`
}

/** Formel einer Zelle („of:=…“, „=…“) in Excel-Schreibweise ohne „=“; null: lässt sich nicht übertragen (andere Datei, Blattbereiche) */
export function odfToExcel(src: string): string | null {
  const m = /^(?:(?:of|oooc|msoxl):)?=?([\s\S]*)$/.exec(src.trim())
  const s = m![1]
  let out = ''
  for (let i = 0; i < s.length;) {
    const c = s[i]
    if (c === '"') { let j = i + 1; for (; j < s.length; j++) if (s[j] === '"') { if (s[j + 1] === '"') j++; else break } out += s.slice(i, j + 1); i = j + 1 }
    else if (c === '[') {
      let j = i + 1, q = false
      for (; j < s.length; j++) { if (s[j] === "'") q = !q; else if (s[j] === ']' && !q) break }
      if (j >= s.length) return null
      const r = refToExcel(s.slice(i + 1, j))
      if (r === null) return null
      out += r; i = j + 1
    }
    else if (c === ';') { out += ','; i++ }
    else if (c === '{') {
      let j = i + 1; for (; j < s.length && s[j] !== '}'; j++) if (s[j] === '"') { for (j++; j < s.length && s[j] !== '"'; j++); }
      if (j >= s.length) return null
      out += '{' + s.slice(i + 1, j).replace(/"[^"]*"|[;|]/g, x => x === ';' ? ',' : x === '|' ? ';' : x) + '}'; i = j + 1
    }
    else if (/[A-Za-z_]/.test(c)) {
      const r = /^[A-Za-z_][\w.]*/.exec(s.slice(i))![0]
      i += r.length
      if (/^(TRUE|FALSE)$/i.test(r) && s[i] === '(' && s[i + 1] === ')') { out += r.toUpperCase(); i += 2; continue }
      out += s[i] === '(' ? r.replace(/^(COM\.MICROSOFT|ORG\.OPENOFFICE|ORG\.LIBREOFFICE)\./i, '') : r
    }
    else { out += c; i++ }
  }
  return out
}

/** Excel-Schreibweise (ohne „=“) in die einer ODF-Formel ohne „of:=“; null: nicht übertragbar */
export function excelToOdf(src: string): string | null {
  let out = ''
  const ref = (sheet: string | undefined, a: string, b?: string) => `[${sheet !== undefined ? '$' + quoteO(sheet) : ''}.${a}${b ? ':.' + b : ''}]`
  for (let i = 0; i < src.length;) {
    const c = src[i]
    let sheet: string | undefined
    if (c === '"') { let j = i + 1; for (; j < src.length; j++) if (src[j] === '"') { if (src[j + 1] === '"') j++; else break } out += src.slice(i, j + 1); i = j + 1; continue }
    if (c === "'") {
      let j = i + 1; for (; j < src.length; j++) if (src[j] === "'") { if (src[j + 1] === "'") j++; else break }
      if (src[j + 1] !== '!') return null
      sheet = src.slice(i + 1, j).replace(/''/g, "'"); i = j + 2
    }
    if (c === '{') { // Matrixkonstante: Spalten mit „;“, Zeilen mit „|“
      let j = i + 1; for (; j < src.length && src[j] !== '}'; j++) if (src[j] === '"') { for (j++; j < src.length && src[j] !== '"'; j++); }
      if (j >= src.length) return null
      out += '{' + src.slice(i + 1, j).replace(/"[^"]*"|[,;]/g, x => x === ',' ? ';' : x === ';' ? '|' : x) + '}'; i = j + 1; continue
    }
    if (sheet === undefined && /\d/.test(c) && /^\d/.test(src.slice(i)) ) {
      const n = /^\d+\.?\d*(?:[eE][+-]?\d+)?|^\.\d+/.exec(src.slice(i))![0]
      out += n; i += n.length; continue
    }
    const here = src.slice(i)
    // Blätter und Namen dürfen Umlaute haben
    const run = /^[$\p{L}_][\p{L}\p{N}_.$]*/u.exec(here)?.[0]
    if (run === undefined) {
      if (sheet !== undefined) return null
      out += c === ',' ? ';' : c; i++; continue
    }
    if (sheet === undefined && src[i + run.length] === '!') { sheet = run; i += run.length + 1 }
    if (sheet !== undefined) {
      const r = /^\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}/.exec(src.slice(i))?.[0]
      if (!r) return null
      const [a, b] = r.split(':'); out += ref(sheet, a, b); i += r.length; continue
    }
    if (src[i + run.length] === '(') { out += run.replace(/^_xlfn\.(?:_xlws\.)?/i, 'COM.MICROSOFT.'); i += run.length; continue }
    if (CELL.test(run) || (COL.test(run) && src[i + run.length] === ':')) {
      let r = run
      const rest = src.slice(i + run.length), more = /^:(\$?[A-Za-z]{1,3}\$?\d*)(?![\w(])/.exec(rest)
      if (more && (CELL.test(run) ? /\d/.test(more[1]) : !/\d/.test(more[1]))) r += more[0]
      const [a, b] = r.split(':'); out += ref(undefined, a, b); i += r.length; continue
    }
    out += /^(TRUE|FALSE)$/i.test(run) ? run.toUpperCase() + '()' : run; i += run.length
  }
  return out
}
