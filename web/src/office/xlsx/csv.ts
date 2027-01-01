// CSV lesen (Trennzeichen und Zeichensatz erkennen) und schreiben
import { isError, keyOf, type Lang, parseKey } from '../formula.ts'
import { type Cell, compute, editText, errorText, MAX_COLS, MAX_ROWS, newId, readInput, show, type Table, type Values } from '../table.ts'
import type { Imported } from './read.ts'
import { type Limits, LIMITS, Notes, SheetError } from './notes.ts'

export function decodeText(d: Uint8Array): string {
  if (d[0] === 0xFF && d[1] === 0xFE) return new TextDecoder('utf-16le').decode(d)
  if (d[0] === 0xFE && d[1] === 0xFF) return new TextDecoder('utf-16be').decode(d)
  // Ältere Programme und Banken schreiben Windows-1252; gültiges UTF-8 entsteht dabei praktisch nie zufällig
  try { return new TextDecoder('utf-8', { fatal: true }).decode(d) } catch { return new TextDecoder('windows-1252').decode(d) }
}
/** Zeilen und Felder; Anführungszeichen dürfen Trennzeichen und Umbrüche enthalten */
export function splitCsv(s: string, sep: string, max = Infinity): string[][] {
  const out: string[][] = []
  let row: string[] = [], field = '', i = 0
  const end = () => { row.push(field); field = '' }, line = () => { end(); out.push(row); row = [] }
  while (i < s.length && out.length < max) {
    const c = s[i]
    if (c === '"' && field === '') {
      for (i++; i < s.length; i++) { if (s[i] !== '"') field += s[i]; else if (s[i + 1] === '"') { field += '"'; i++ } else break }
      i++
      while (i < s.length && s[i] !== sep && s[i] !== '\n' && s[i] !== '\r') field += s[i++]
    } else if (c === sep) { end(); i++ } else if (c === '\n' || c === '\r') { line(); i += c === '\r' && s[i + 1] === '\n' ? 2 : 1 } else { field += c; i++ }
  }
  if (out.length < max && (field !== '' || row.length)) line()
  return out
}
function separator(s: string): string {
  let best = ';', score = 0
  for (const sep of [';', ',', '\t', '|']) {
    const rows = splitCsv(s, sep, 30).filter(r => r.length > 1 || r[0] !== '')
    if (!rows.length) continue
    // Gleich viele Felder in den meisten Zeilen zählt mehr als viele Felder (Dezimalkommas)
    const counts = new Map<number, number>(); for (const r of rows) counts.set(r.length, (counts.get(r.length) ?? 0) + 1)
    const [width, n] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0], x = width > 1 ? n / rows.length + Math.min(width, 50) / 1000 : 0
    if (x > score + 1e-9) { best = sep; score = x }
  }
  return best
}

export function readCsv(d: Uint8Array, name: string, lang: Lang, limits: Limits = LIMITS): Imported {
  let s = decodeText(d).replace(/^﻿/, ''), sep: string
  if (s.includes('\0')) throw new SheetError('broken')
  const given = /^sep=(.)\r?\n/i.exec(s)
  if (given) { sep = given[1]; s = s.slice(given[0].length) } else sep = separator(s)
  const rows = splitCsv(s, sep), notes = new Notes(), cells: Record<string, Cell> = {}
  // Komma oder Punkt als Dezimalzeichen: zählen, was eindeutig ist
  let de = 0, en = 0
  for (const r of rows.slice(0, 2000)) for (const x of r) {
    if (/^\s*-?(?:\d+|\d{1,3}(?:\.\d{3})+),(?:\d{1,2}|\d{4,})\s*(?:€|EUR|%)?\s*$/.test(x) || /^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(x)) de++
    else if (/^\s*-?[$£]?\s*(?:\d+|\d{1,3}(?:,\d{3})+)\.(?:\d{1,2}|\d{4,})\s*(?:€|EUR|%)?\s*$/.test(x)) en++
  }
  const own: Lang = de > en ? 'de' : en > de ? 'en' : sep === ';' ? 'de' : lang
  let n = 0
  rows.forEach((r, row) => r.forEach((raw, col) => {
    if (raw === '') return
    if (row >= MAX_ROWS || col >= MAX_COLS) { notes.add('outside', keyOf(Math.min(row, 1e6), Math.min(col, 16383))); return }
    if (++n > limits.cells) throw new SheetError('tooBig')
    // Formeln aus einer fremden Textdatei nie ausführen; lange Nummern (Konto, EAN) und führende Nullen bleiben Text
    const x = raw[0] === "'" && /^'[=+\-@\t\r]/.test(raw) ? { v: raw.slice(1) } : raw[0] === '=' || raw[0] === "'" || /^\s*\d{12,}\s*$/.test(raw) ? { v: raw } : readInput(raw, own)
    cells[keyOf(row, col)] = { v: x.v, ...('nf' in x && x.nf ? { s: { nf: x.nf } } : {}) }
  }))
  return { table: { format: 'dmtable', version: 1, lang, sheets: [{ id: newId(), name, cells }] }, notes: notes.list() }
}

/** Ein Blatt als CSV, wie Excel es in dieser Sprache erwartet: UTF-8 mit Kennung, deutsch mit Semikolon und Dezimalkomma. */
export function writeCsv(t: Table, sheet: string, lang: Lang, values: Values = compute(t)): Uint8Array {
  const s = t.sheets.find(x => x.id === sheet)!, sep = lang === 'de' ? ';' : ',', rows = new Map<number, Map<number, string>>()
  let last = -1
  for (const [k, c] of Object.entries(s.cells)) {
    const v = c.f === undefined ? c.v : values[s.id]?.get(k)
    if (v == null) continue
    const p = parseKey(k), r = rows.get(p.row) ?? new Map<number, string>()
    let x = isError(v) ? errorText(v, lang) : typeof v === 'number' ? (c.s?.nf?.k === 'date' ? show(v, c.s.nf, lang) : editText(v, c.s?.nf, lang)) : show(v, undefined, lang)
    // Text, den eine Tabellenkalkulation als Formel ausführen könnte; Zahlen und Telefonnummern wie „+49 170“ sind harmlos
    if (typeof v === 'string' && /^\s*[=+\-@\t\r]/.test(x) && !/^\s*[+-][\d\s()./-]*$/.test(x)) x = "'" + x
    r.set(p.col, x.includes(sep) || /["\r\n]/.test(x) || x !== x.trim() ? `"${x.replace(/"/g, '""')}"` : x)
    rows.set(p.row, r); last = Math.max(last, p.row)
  }
  const out: string[] = []
  for (let i = 0; i <= last; i++) { const r = rows.get(i); out.push(r ? Array.from({ length: Math.max(...r.keys()) + 1 }, (_, c) => r.get(c) ?? '').join(sep) : '') }
  return new TextEncoder().encode('﻿' + out.map(x => x + '\r\n').join(''))
}
