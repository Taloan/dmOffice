// Tabelle (.dmtable): Aufbau der Datei, Änderungen als Einzelschritte (Op) und Berechnung.
// Jede Änderung läuft über apply(). So lässt sie sich zurücknehmen (invert) und beim gemeinsamen Bearbeiten auf einen
// inzwischen geänderten Stand umrechnen (transform). Der Server muss die Schritte dafür nur in eine Reihenfolge bringen.
import { type CellError, dateSerial, ERRORS_DE, isError, keyOf, type Lang, parseKey, renameInFormula, dayParts, roundTo, shiftFormula, type Value } from './formula.ts'

import { type Band, type Del, delAfterDel, delAfterIns, delAfterSort, rowAfter, rowsIn, sortAfterDel, unband } from './delRows.ts'
import { afterSort, type Filter, fixCell, type Freeze, inverse, type Merges, shiftFilter, shiftFreeze, shiftIndex, shiftMerges, shiftSort, shiftSpan, sortCells, sortKeys, sortedRow } from './layout.ts'
import { applyCheck, type CheckOp, type Checks, invertCheck, mapChecks, readChecks, renameInRule, restoreChecks, shiftCheckOp, shiftChecks } from './checks.ts'
import { applyCond, type CondOp, type Conds, invertCond, mapConds, readConds, renameInCondOp, renameInConds, restoreConds, shiftCondOp, shiftConds } from './conds.ts'
import { applyHide, type Hidden, hideDiff, oneVisible, readHidden, type SheetState, shiftHidden, tidySpans } from './hide.ts'
import { applyComments, type Comment, commentDiff, type CommentPart, readComment } from './comments.ts'
import { type Keep, readKeep, type Run, runsFit } from './runs.ts' // [feature:xlsxkeep]
import { isChartXml } from './images.ts' // [feature:xlsxkeep]
import { type Back, backOf, isFill, isRare, mapCharts, type Own, readOwn, renameChartXml, renameKeep, shiftBook, shiftChartXml } from './sheetOwn.ts' // [feature:xlsxkeep]
import { applyGroup, applyPrint, marksBack, type Outline, type Print, type PrintChange, printNow, readOutline, readPrint, shiftOutline, shiftPrint, shiftPrintStep } from './outline.ts' // [feature:xlsxprint]
import { applyPics, FILE_ID, isFile, isPic, type Pic, type PicPart, prune, shiftPics, type TableFiles, usedFiles } from './images.ts'
import { type Name, type Names, readNames, renameName, renameNames, shiftName, shiftNames } from './names.ts'
import { isTurn, MAX_INDENT } from './turn.ts'
import { afterRen, applyRen, applyTab, invertRen, invertTab, renameTabStep, type RenStep, shiftTabStep, type TabStep } from './tabSteps.ts' // [feature:tableformat]
import { moveFilter } from './tabRows.ts' // [feature:tableformat]
import { codeColor, type CodeInfo, codeInfo, isCode, runCode } from './numberCode.ts' // [feature:cellformat]

// [feature:cellformat]
/** code: Formatcode wie in Excel-Dateien (numberCode.ts) für alles, was die anderen Arten nicht ausdrücken */
export interface NumberFormat { k: 'num' | 'cur' | 'pct' | 'date' | 'text' | 'code'; d?: number; cur?: string; code?: string }
/** Rahmenlinie: 1 dünn, 2 dick, 3 mittel, 4 gestrichelt, 5 gepunktet, 6 doppelt, 7 Haarlinie; 8 bis 13 weitere Strichfolgen aus Excel (cellLook.ts) */
export type Line = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13
// [feature:cellformat:else]
// export interface NumberFormat { k: 'num' | 'cur' | 'pct' | 'date' | 'text'; d?: number; cur?: string }
// /** Rahmenlinie: 1 dünn, 2 dick */
// export type Line = 1 | 2
// [/feature:cellformat]
/** st durchgestrichen; ff Schriftart, fs Größe in Punkt; va senkrecht (ohne: unten); bt, br, bb, bl Rahmen oben, rechts, unten, links.
 * rot Drehung in Grad (1 bis 90 nach oben, −1 bis −90 nach unten, 255 gestapelt, turn.ts); ind Einzug in Stufen; fit Schrift verkleinern, bis der Text passt.
 * Jede Angabe steht für sich: So überschreiben sich zwei, die gleichzeitig Verschiedenes formatieren, nicht. */
export interface Style {
  b?: boolean; i?: boolean; u?: boolean; st?: boolean; ff?: string; fs?: number; c?: string; bg?: string
  // [feature:cellformat]
  /** justify Blocksatz, dist verteilt */
  al?: 'left' | 'center' | 'right' | 'justify' | 'dist'
  // [feature:cellformat:else]
  // al?: 'left' | 'center' | 'right'
  // [/feature:cellformat]
  va?: 'top' | 'middle'; wrap?: boolean; nf?: NumberFormat; bt?: Line; br?: Line; bb?: Line; bl?: Line
  rot?: number; ind?: number; fit?: boolean
  // [feature:cellformat]
  /** Linienfarben je Seite; Diagonalen: dd von oben links, du von unten links, dc ihre Farbe */
  btc?: string; brc?: string; bbc?: string; blc?: string; dd?: Line; du?: Line; dc?: string
  /** hoch- oder tiefgestellt; ud: die Unterstreichung (u) ist doppelt */
  vp?: 'sup' | 'sub'; ud?: boolean
  // [/feature:cellformat]
}
// [feature:tableformat]
/** cs: Zellvorlage, Nummer der eingebauten aus Excel oder Name einer eigenen (cellStyles.ts). Ihr Format steht zusätzlich in den Angaben oben */
export interface Style { cs?: number | string }
// [/feature:tableformat]
// [feature:xlsxkeep]
/** Nur aus Excel, der Editor zeigt es nicht: fx Farbverlauf oder Muster (gilt, solange bg seine Mischfarbe ist), px seltene Angaben (sheetOwn.ts) */
export interface Style { fx?: string; px?: string }
// [/feature:xlsxkeep]
/** Herkunft eines Werts: k Quelle (dms, file, finance, household, inventory, verein, contact …), id ihr Eintrag; box Anteile der Seite 0..1;
 * ver ETag oder Version; mode: aktueller Wert oder bestimmter Stand, at dessen Zeitpunkt. */
export interface Link { k: string; id: string; user?: string; name?: string; page?: number; box?: [number, number, number, number]; ver?: string; mode: 'live' | 'fixed'; at?: string }
/** v: eingegebener Wert; f: Formel ohne „=“ (gespeicherte Form); s: Aussehen; l: Verknüpfung zur Quelle;
 * x: Formel aus der Ausgangsdatei, die dmOffice nicht berechnen kann (Schreibweise von Excel). v ist dann ihr letztes Ergebnis. */
// [feature:tablelinks]
export interface Cell { v?: number | string | boolean; f?: string; s?: Style; l?: Link; x?: string
  u?: string
  /** Textläufe mit eigener Formatierung aus Excel; gelten nur, solange sie zusammen den Wert ergeben */
  rt?: Run[] // [feature:xlsxkeep]
}
/** Ziel eines Links in der Zelle (Feld u): Internetadresse (http, https), mailto:, tel: oder „Blatt!A1“ in dieser Tabelle. Eine Zelle hat l oder u, nie beides. */
export interface Url { u: string }
/** Das Ziel einer Zelle für einen Schritt link: Quelle (l) oder Adresse (u) */
export const targetOf = (c: Cell | null | undefined): Link | Url | undefined => c?.l ?? (c?.u ? { u: c.u } : undefined)
export const MAX_URL = 2048
/** Erlaubte Ziele: nur diese Arten werden gelesen, geschrieben und geöffnet. */
export function readUrl(x: unknown): string | undefined {
  if (typeof x !== 'string') return undefined
  const u = x.trim()
  if (!u || u.length > MAX_URL || /[\u0000-\u001f\u007f]/.test(u)) return undefined
  if (/^(https?:\/\/[^\s/?#]|mailto:[^\s]|tel:[+0-9][0-9 ()./-]*$)/i.test(u)) return u
  // Innerhalb der Tabelle: Blatt!Zelle oder Blatt!Zelle:Zelle (Blattname in Apostrophen, wenn nötig)
  if (/^(?:'(?:[^']|'')+'|[^'!:\\/?*[\]]+)!\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}(?::\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6})?$/.test(u)) return u
  return undefined
}
export const isUrl = (x: unknown): x is Url => typeof x === 'object' && x !== null && 'u' in x
// [feature:tablelinks:else]
// export interface Cell { v?: number | string | boolean; f?: string; s?: Style; l?: Link; x?: string }
// [/feature:tablelinks]
/** cols Spaltenbreiten, rows Zeilenhöhen in Pixeln; ohne Angabe passt sich die Höhe dem Inhalt an; images Bilder über den Zellen;
 * hidden von Hand ausgeblendete Zeilen und Spalten, state ausgeblendetes Blatt, comments Kommentare je Zelle, checks Auswahllisten und Eingaberegeln */
export interface Sheet { id: string; name: string; cells: Record<string, Cell>; cols?: Record<string, number>; rows?: Record<string, number>; freeze?: Freeze; filter?: Filter; merges?: Merges; images?: Record<string, Pic>; hidden?: Hidden; state?: SheetState; comments?: Record<string, Comment>; checks?: Checks; conds?: Conds
  /** Gliederung: Ebenen der Zeilen und Spalten (outline.ts) */
  outline?: Outline // [feature:xlsxprint]
  /** Druckeinstellungen aus dem Druckdialog und aus Excel, gehen beim Speichern wieder mit (outline.ts) */
  print?: Print // [feature:xlsxprint]
  /** Angaben aus Excel, die dmOffice nicht zeigt (sheetOwn.ts) */
  own?: Own // [feature:xlsxkeep]
}
/** lang: Sprache der Tabelle für mehrdeutige Texte in Formeln (textFormat.ts), beim Anlegen gesetzt; fehlt sie: Deutsch. Nicht die Sprache der Oberfläche.
 * files: Bilddaten, jede Datei einmal, gleich wie viele Bilder sie zeigen */
// [feature:xlsxkeep]
export interface Table { format: 'dmtable'; version: 1; lang?: Lang; sheets: Sheet[]; files?: TableFiles; /** Definierte Namen und Tabellenbereiche (names.ts) */ names?: Names; /** Teile der Excel-Datei, die unverändert wieder mitgehen (Verweise auf andere Dateien) */ keep?: Keep }
// [feature:xlsxkeep:else]
// export interface Table { format: 'dmtable'; version: 1; lang?: Lang; sheets: Sheet[]; files?: TableFiles; /** Definierte Namen und Tabellenbereiche (names.ts) */ names?: Names }
// [/feature:xlsxkeep]

export const MAX_ROWS = 100000, MAX_COLS = 702
export const newId = () => Math.random().toString(36).slice(2, 10)
export const emptyTable = (name: string, lang?: Lang): Table => ({ format: 'dmtable', version: 1, ...(lang ? { lang } : {}), sheets: [{ id: newId(), name, cells: {} }] })

/** Nur bekannte, gültige Angaben einer Verknüpfung; ohne Quelle oder Art: keine. */
export function readLink(x: unknown): Link | undefined {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o || typeof o.k !== 'string' || !o.k || typeof o.id !== 'string' || !o.id || o.mode !== 'live' && o.mode !== 'fixed') return undefined
  const l: Link = { k: o.k, id: o.id, mode: o.mode }
  for (const p of ['user', 'name', 'ver', 'at'] as const) if (typeof o[p] === 'string' && (p !== 'at' || !Number.isNaN(Date.parse(o[p] as string)))) l[p] = o[p] as string
  if (Number.isInteger(o.page) && (o.page as number) > 0) l.page = o.page as number
  if (Array.isArray(o.box) && o.box.length === 4 && o.box.every(n => typeof n === 'number' && n >= 0 && n <= 1)) l.box = o.box as Link['box']
  return l
}

const HEX = /^#[0-9a-f]{6}$/i, FONT_NAME = /^[\p{L}\p{M}\p{N} ._-]{1,60}$/u
const isFlag = (v: unknown) => typeof v === 'boolean'
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v)
// [feature:cellformat]
/** Linienart aus einer Datei oder einem fremden Schritt */
export const isLine = (v: unknown): v is Line => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 13
// [feature:cellformat:else]
// const isLine = (v: unknown) => v === 1 || v === 2
// [/feature:cellformat]
const STYLE: Record<string, (v: unknown) => boolean> = {
  b: isFlag, i: isFlag, u: isFlag, st: isFlag, wrap: isFlag, fit: isFlag, c: isHex, bg: isHex, bt: isLine, br: isLine, bb: isLine, bl: isLine,
  ff: v => typeof v === 'string' && FONT_NAME.test(v), fs: v => typeof v === 'number' && v >= 1 && v <= 400,
  // [feature:cellformat]
  btc: isHex, brc: isHex, bbc: isHex, blc: isHex, dc: isHex, dd: isLine, du: isLine, ud: isFlag, vp: v => v === 'sup' || v === 'sub',
  al: v => v === 'left' || v === 'center' || v === 'right' || v === 'justify' || v === 'dist',
  // [feature:cellformat:else]
  // al: v => v === 'left' || v === 'center' || v === 'right',
  // [/feature:cellformat]
  va: v => v === 'top' || v === 'middle',
  rot: isTurn, ind: v => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_INDENT,
  /* erst beim Aufruf nachschlagen, sheetOwn.ts lädt table.ts mit */ fx: v => isFill(v), px: v => isRare(v), // [feature:xlsxkeep]
  cs: v => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 255 || typeof v === 'string' && /^[^\r\n]{1,255}$/.test(v), // [feature:tableformat]
}
/** Zahlenformat mit nur bekannten, gültigen Angaben */
export function readFormat(x: unknown): NumberFormat | undefined {
  const o = x as Record<string, unknown> | null
  if (o?.k === 'code') return isCode(o.code) ? { k: 'code', code: o.code } : undefined // [feature:cellformat]
  if (typeof o !== 'object' || !o || !['num', 'cur', 'pct', 'date', 'text'].includes(o.k as string)) return undefined
  if (o.d != null && !(Number.isInteger(o.d) && (o.d as number) >= 0 && (o.d as number) <= 20) || o.cur != null && !(typeof o.cur === 'string' && /^[A-Z]{3}$/.test(o.cur))) return undefined
  return { k: o.k as NumberFormat['k'], ...(o.d != null ? { d: o.d as number } : {}), ...(o.cur != null ? { cur: o.cur as string } : {}) }
}
/** Aussehen einer Zelle aus Datei oder fremdem Schritt: nur bekannte Angaben mit gültigem Wert, Farben nur als #RRGGBB (sie gelangen ins CSS).
 * Alles andere fällt weg. patch: null bleibt stehen (Schritt, der die Angabe entfernt). Nichts Gültiges: undefined. */
export function readStyle(x: unknown, patch = false): Style | undefined {
  if (typeof x !== 'object' || !x || Array.isArray(x)) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(x)) {
    if (k !== 'nf' && !Object.hasOwn(STYLE, k)) continue
    if (v === null) { if (patch) out[k] = null; continue }
    if (k === 'nf') { const nf = readFormat(v); if (nf) out.nf = nf } else if (STYLE[k](v)) out[k] = v
  }
  return Object.keys(out).length ? out as Style : undefined
}

/** Datei lesen; Unlesbares wirft (nie eine leere Tabelle zeigen, die beim Speichern den Inhalt überschriebe). */
export function readTable(text: string, name: string, lang?: Lang): Table {
  if (!text.trim()) return emptyTable(name, lang)
  const t = JSON.parse(text) as Table
  if (t?.format !== 'dmtable' || !Array.isArray(t.sheets) || !t.sheets.length) throw new Error('format')
  if (t.version !== 1) throw new Error('version')
  if (t.lang !== 'de' && t.lang !== 'en') delete t.lang
  // [feature:xlsxkeep]
  if ('keep' in t) { const k = readKeep(t.keep); if (k) t.keep = k; else delete t.keep }
  // [/feature:xlsxkeep]
  if ('names' in t) { const n = readNames(t.names); if (n) t.names = n; else delete t.names }
  for (const s of t.sheets) { if (typeof s.name !== 'string' || typeof s.cells !== 'object' || !s.cells) throw new Error('format'); s.id ||= newId()
    for (const c of Object.values(s.cells)) if (c && 's' in c) { const st = readStyle(c.s); if (st) c.s = st; else delete c.s }
    for (const c of Object.values(s.cells)) if (c && 'l' in c) { const l = readLink(c.l); if (l) c.l = l; else delete c.l }
    // [feature:xlsxkeep]
    for (const c of Object.values(s.cells)) if (c && 'rt' in c && (c.f !== undefined || !runsFit(c.rt, c.v))) delete c.rt
    // [/feature:xlsxkeep]
    // [feature:tablelinks]
    for (const c of Object.values(s.cells)) if (c && 'u' in c) { const u = c.l ? undefined : readUrl(c.u); if (u) c.u = u; else delete c.u }
    // [/feature:tablelinks]
    if (s.hidden !== undefined) { const h = readHidden(s.hidden); if (h) s.hidden = h; else delete s.hidden }
    if (s.state !== undefined && s.state !== 'hidden' && s.state !== 'veryHidden') delete s.state
    if (s.comments !== undefined) { const c = Object.entries(s.comments ?? {}).flatMap(([k, v]) => { const x = /^[A-Z]{1,3}[1-9]\d{0,6}$/.test(k) ? readComment(v) : undefined; return x ? [[k, x]] : [] }); if (c.length) s.comments = Object.fromEntries(c); else delete s.comments }
    if (s.images !== undefined && (typeof s.images !== 'object' || !s.images || !Object.values(s.images).every(isPic))) throw new Error('format')
    if (s.checks !== undefined) { const c = readChecks(s.checks); if (c) s.checks = c; else delete s.checks }
    if (s.conds !== undefined) { const c = readConds(s.conds); if (c) s.conds = c; else delete s.conds }
    // [feature:xlsxkeep]
    for (const p of Object.values(s.images ?? {})) if (p && 'cx' in p && !isChartXml(p.cx)) delete p.cx
    if (s.own !== undefined) { const o = readOwn(s.own); if (o) s.own = o; else delete s.own }
    // [/feature:xlsxkeep]
    // [feature:xlsxprint]
    if (s.outline !== undefined) { const o = readOutline(s.outline); if (o) s.outline = o; else delete s.outline }
    if (s.print !== undefined) { const p = readPrint(s.print); if (p) s.print = p; else delete s.print }
    // [/feature:xlsxprint]
  }
  if (t.files !== undefined && (typeof t.files !== 'object' || !t.files || !Object.entries(t.files).every(([id, f]) => FILE_ID.test(id) && isFile(f)))) throw new Error('format')
  moveFilter(t) // [feature:tableformat]
  return oneVisible(prune(t))
}
export const writeTable = (t: Table) => JSON.stringify(t)
export const newTableText = (lang: Lang, name: string) => writeTable(emptyTable(name, lang))

// ---------------- Einzelschritte ----------------

// [feature:xlsxkeep]
export type Content = { v?: Cell['v']; f?: string; x?: string; rt?: Run[] }
// [feature:xlsxkeep:else]
// export type Content = { v?: Cell['v']; f?: string; x?: string }
// [/feature:xlsxkeep]
export type Op =
  | { t: 'val'; s: string; c: Record<string, Content | null> }
  | { t: 'style'; s: string; c: Record<string, Style | null> }
  /** Verknüpfung setzen oder entfernen (null). Ein Schritt val löst sie: Wert zuerst, dann verknüpfen. */
  // [feature:tablelinks]
  | { t: 'link'; s: string; c: Record<string, Link | Url | null> }
  // [feature:tablelinks:else]
  // | { t: 'link'; s: string; c: Record<string, Link | null> }
  // [/feature:tablelinks]
  | { t: 'width'; s: string; c: Record<string, number | null> }
  | { t: 'height'; s: string; c: Record<string, number | null> }
  | { t: 'freeze'; s: string; r: number; c: number }
  /** Filter einrichten oder entfernen; hide danach mit rule */
  | { t: 'filter'; s: string; f: Omit<Filter, 'hide'> | null }
  /** Ausgeblendete Werte je Spalte; null: alle zeigen */
  | { t: 'rule'; s: string; c: Record<string, string[] | null> }
  | { t: 'merge'; s: string; c: Record<string, [number, number] | null> }
  /** Bilder einfügen (alle Angaben), verschieben und vergrößern (nur das Geänderte) oder löschen (null). Danach folgen mit file die Daten neuer Bilder. */
  | { t: 'image'; s: string; c: Record<string, PicPart | null> }
  /** Bilddaten, auf mehrere Schritte verteilbar: data ist der Teil ab at, size die ganze Länge. Gilt nur, solange ein Bild sie braucht. */
  | { t: 'file'; id: string; name: string; mime: string; size: number; at: number; data: string }
  | CheckOp
  | CondOp
  /** Zeilen oder Spalten ab at von Hand aus- (on) oder einblenden */
  | { t: 'hide'; s: string; axis: 'row' | 'col'; at: number; n: number; on: boolean }
  /** Blatt ausblenden; null: einblenden */
  | { t: 'state'; s: string; v: SheetState | null }
  /** Kommentar anlegen (alle Angaben), ändern oder beantworten (nur das Geänderte) oder löschen (null) */
  | { t: 'comment'; s: string; c: Record<string, CommentPart | null> }
  | { t: 'sort'; s: string; r: number; c1: number; c2: number; from: number[]; keep?: boolean; /** Teil einer Umrechnung (layout.ts), kein Sortieren eines Benutzers */ via?: true }
  // [feature:xlsxkeep]
  | { t: 'ins' | 'del'; s: string; axis: 'row' | 'col'; at: number; n: number; /** Beim Löschen: Spalten, in denen es andere Zeilen sind (delRows.ts) */ b?: Band[]; /** Nummern der Zeilen oder Spalten (undoMerge.ts) */ u?: [string, number, number][]; /** Rückgängig: was beim Löschen verloren ging */ back?: Back; /** Beim Einfügen: Zeilen anderer davor und dahinter, die es gerade nicht gibt (undoMerge.ts) */ nb?: { up: [string, number, number][]; down: [string, number, number][] } }
  // [feature:xlsxkeep:else]
  // | { t: 'ins' | 'del'; s: string; axis: 'row' | 'col'; at: number; n: number; /** Beim Löschen: Spalten, in denen es andere Zeilen sind (delRows.ts) */ b?: Band[] }
  // [/feature:xlsxkeep]
  /** Ebenen der Gliederung setzen (1 bis 7) oder entfernen (null), je Zeile oder Spalte */
  | { t: 'group'; s: string; axis: 'row' | 'col'; c: Record<string, number | null> } // [feature:xlsxprint]
  /** Druckeinrichtung ändern: einzelne Angaben setzen oder entfernen (null) */
  | { t: 'print'; s: string; c: PrintChange } // [feature:xlsxprint]
  /** Namen setzen oder entfernen (null) */
  | { t: 'name'; c: Record<string, Name | null> }
  /** Tabellenbereich ändern; umbenennen mit allen Formeln (tabSteps.ts) */
  | TabStep | RenStep // [feature:tableformat]
  /** Schutz von Blatt und Mappe, freigegebene Bereiche */
  | { t: 'addSheet'; sheet: Sheet; at: number }
  | { t: 'delSheet'; s: string }
  | { t: 'renSheet'; s: string; name: string }

// [feature:tablelinks]
const setTarget = (old: Cell, x: Link | Url | null): Cell => { const { l: _l, u: _u, ...rest } = old; return !x ? rest : isUrl(x) ? { ...rest, u: x.u } : { ...rest, l: x } }
// [/feature:tablelinks]
const clean = (c: Cell): Cell | null => {
  const out: Cell = {}
  if (c.f !== undefined) out.f = c.f; else if (c.v !== undefined) { out.v = c.v; if (c.x) out.x = c.x }
  // [feature:xlsxkeep]
  if (c.rt && out.f === undefined && runsFit(c.rt, out.v)) out.rt = c.rt
  // [/feature:xlsxkeep]
  if (c.s) { const s = Object.fromEntries(Object.entries(c.s).filter(([, v]) => v !== undefined && v !== null && v !== false)) as Style; if (Object.keys(s).length) out.s = s }
  if (c.l) out.l = c.l
  // [feature:tablelinks]
  else if (c.u) out.u = c.u
  // [/feature:tablelinks]
  return Object.keys(out).length ? out : null
}
function shiftKey(key: string, axis: 'row' | 'col', at: number, n: number): string | null {
  const p = parseKey(key), v = shiftIndex(p[axis], at, n)
  return v == null ? null : axis === 'row' ? keyOf(v, p.col) : keyOf(p.row, v)
}
const shiftKeys = <T>(c: Record<string, T>, axis: 'row' | 'col', at: number, n: number, map: (v: T) => T = v => v): Record<string, T> => {
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(c)) { const to = shiftKey(k, axis, at, n); if (to) out[to] = map(v) }
  return out
}
/** Wie shiftKeys, wenn die gelöschten Zeilen nicht in allen Spalten dieselben sind */
function overBands<T>(c: Record<string, T>, done: Del, map: (v: T) => T): Record<string, T> {
  const out: Record<string, T> = {}, rows = new Map<number, number[]>()
  for (const [k, v] of Object.entries(c)) { const p = parseKey(k); let l = rows.get(p.col); if (!l) rows.set(p.col, l = [...rowsIn(done, p.col)].sort((a, b) => a - b)); const r = rowAfter(l, p.row); if (r != null) out[keyOf(r, p.col)] = map(v) }
  return out
}
const shiftWidths = <T>(c: Record<string, T>, at: number, n: number): Record<string, T> => {
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(c)) { const to = shiftIndex(Number(k), at, n); if (to != null) out[to] = v }
  return out
}
/** Angaben eines Blatts setzen; leere fallen weg */
const put = <K extends 'cols' | 'rows' | 'freeze' | 'filter' | 'merges' | 'images' | 'hidden' | 'state' | 'comments' | 'checks' | 'conds'>(s: Sheet, k: K, v: Sheet[K]): Sheet => { const out = { ...s, [k]: v }; if (v === undefined || typeof v === 'object' && !Object.keys(v).length) delete out[k]; return out }
const merged = <T>(old: Record<string, T> | undefined, c: Record<string, T | null>): Record<string, T> => { const out = { ...old }; for (const [k, v] of Object.entries(c)) if (v == null) delete out[k]; else out[k] = v; return out }
const signed = (op: { t: 'ins' | 'del'; n: number }) => op.t === 'ins' ? op.n : -op.n

/** Einen Schritt anwenden; liefert einen neuen Stand, der alte bleibt unverändert. Ein Schritt für ein gelöschtes Blatt tut nichts. */
export function apply(t: Table, op: Op): Table {
  const edit = (id: string, fn: (s: Sheet) => Sheet): Table => ({ ...t, sheets: t.sheets.map(s => s.id === id ? fn(s) : s) })
  switch (op.t) {
    case 'val': case 'style': case 'link': return edit(op.s, s => {
      const cells = { ...s.cells }
      for (const [k, x] of Object.entries(op.c)) {
        const old = cells[k] ?? {}
        // [feature:tablelinks]
        const next = clean(op.t === 'val' ? { ...(x as Content | null ?? {}), s: old.s } : op.t === 'link' ? setTarget(old, x as Link | Url | null) : { ...old, s: x ? { ...old.s, ...x as Style } : undefined })
        // [feature:tablelinks:else]
        // const next = clean(op.t === 'val' ? { ...(x as Content | null ?? {}), s: old.s } : op.t === 'link' ? { ...old, l: x as Link | null ?? undefined } : { ...old, s: x ? { ...old.s, ...x as Style } : undefined })
        // [/feature:tablelinks]
        if (next) cells[k] = next; else delete cells[k]
      }
      return { ...s, cells }
    })
    case 'width': return edit(op.s, s => {
      const cols = { ...s.cols }
      for (const [k, w] of Object.entries(op.c)) if (w == null) delete cols[k]; else cols[k] = w
      return { ...s, cols }
    })
    case 'height': return edit(op.s, s => put(s, 'rows', merged(s.rows, op.c)))
    case 'merge': return edit(op.s, s => put(s, 'merges', merged(s.merges, op.c)))
    case 'image': return prune(edit(op.s, s => put(s, 'images', applyPics(s.images, op.c))))
    case 'file': {
      const old = t.files?.[op.id]
      if (old && !old.size || op.at && op.at !== old?.data.length || !usedFiles(t).has(op.id)) return t
      const data = op.at ? old!.data + op.data : op.data
      return { ...t, files: { ...t.files, [op.id]: { name: op.name, mime: op.mime, data, ...(data.length < op.size ? { size: op.size } : {}) } } }
    }
    case 'check': return edit(op.s, s => put(s, 'checks', applyCheck(s.checks, op)))
    case 'cond': return edit(op.s, s => put(s, 'conds', applyCond(s.conds, op)))
    case 'freeze': return edit(op.s, s => put(s, 'freeze', op.r || op.c ? { r: op.r, c: op.c } : undefined))
    case 'filter': return edit(op.s, s => put(s, 'filter', op.f ?? undefined))
    case 'rule': return edit(op.s, s => { if (!s.filter) return s; const hide = merged(s.filter.hide, op.c), { hide: _, ...f } = s.filter; return { ...s, filter: Object.keys(hide).length ? { ...f, hide } : f } })
    case 'hide': return edit(op.s, s => put(s, 'hidden', applyHide(s.hidden, op)))
    // [feature:xlsxprint]
    case 'group': return edit(op.s, s => { const outline = applyGroup(s.outline, op), { outline: _, ...rest } = s; return outline ? { ...rest, outline } : rest })
    case 'print': return edit(op.s, s => { const { print: old, ...rest } = s, print = applyPrint(old, op.c); return print ? { ...rest, print } : rest })
    // [/feature:xlsxprint]
    case 'state': return oneVisible(edit(op.s, s => put(s, 'state', op.v ?? undefined)))
    case 'comment': return edit(op.s, s => put(s, 'comments', applyComments(s.comments, op.c)))
    // [feature:xlsxkeep]
    case 'sort': return edit(op.s, s => { const own = s.own && { ...s.own, ...(s.own.tip ? { tip: sortKeys(s.own.tip, op) } : {}), ...(s.own.pl ? { pl: Object.keys(sortKeys(Object.fromEntries(s.own.pl.map(k => [k, 1])), op)) } : {}) }; return { ...put({ ...s, cells: sortCells(s, op) }, 'comments', s.comments && sortKeys(s.comments, op)), ...(own ? { own } : {}) } })
    // [feature:xlsxkeep:else]
    // case 'sort': return edit(op.s, s => put({ ...s, cells: sortCells(s, op) }, 'comments', s.comments && sortKeys(s.comments, op)))
    // [/feature:xlsxkeep]
    case 'ins': case 'del': {
      const name = t.sheets.find(s => s.id === op.s)?.name
      if (name == null) return t
      if (op.b) return unband(op).reduce(apply, t)
      const n = signed(op)
      // [feature:xlsxkeep]
      const back = op.t === 'ins' ? op.back : undefined
      if (t.keep || back || t.sheets.some(s => s.id === op.s && s.own
      )) t = shiftBook(t, op.s, op.axis, op.at, n, back)
      if (t.sheets.some(s => s.images)) t = { ...t, sheets: t.sheets.map(s => { const images = mapCharts(s.images, x => shiftChartXml(x, name, s.id === op.s, op.axis, op.at, n)); return images === s.images ? s : { ...s, images } }) }
      // [/feature:xlsxkeep]
      const fix = (c: Cell, own: boolean): Cell => fixCell(c, f => shiftFormula(f, name, own, op.axis, op.at, n))
      // [feature:xlsxprint]
      const moved = (s: Sheet): Sheet => { if (s.id !== op.s || !s.outline && !s.print) return s; const out = { ...s, outline: shiftOutline(s.outline, op.axis, op.at, n), print: shiftPrint(s.print, op.axis, op.at, n) }; if (!out.outline) delete out.outline; if (!out.print) delete out.print; return out }
      const also = (s: Sheet): Sheet => moved(put(put(s, 'checks', shiftChecks(s.checks, name, s.id === op.s, op.axis, op.at, n)), 'conds', shiftConds(s.conds, name, s.id === op.s, op.axis, op.at, n)))
      // [feature:xlsxprint:else]
      // const also = (s: Sheet): Sheet => put(put(s, 'checks', shiftChecks(s.checks, name, s.id === op.s, op.axis, op.at, n)), 'conds', shiftConds(s.conds, name, s.id === op.s, op.axis, op.at, n))
      // [/feature:xlsxprint]
      return { ...t, ...(t.names ? { names: shiftNames(t.names, name, op.axis, op.at, n) } : {}), sheets: t.sheets.map(s => also(s.id === op.s
        ? put(put(put(put(put(put(put({ ...s, cells: shiftKeys(s.cells, op.axis, op.at, n, c => fix(c, true)), ...(op.axis === 'col' && s.cols ? { cols: shiftWidths(s.cols, op.at, n) } : {}) },
          'rows', op.axis === 'row' && s.rows ? shiftWidths(s.rows, op.at, n) : s.rows), 'freeze', shiftFreeze(s.freeze, op.axis, op.at, n)), 'filter', shiftFilter(s.filter, op.axis, op.at, n)), 'merges', shiftMerges(s.merges, op.axis, op.at, n)), 'images', s.images && shiftPics(s.images, op.axis, op.at, n)), 'hidden', shiftHidden(s.hidden, op.axis, op.at, n)), 'comments', s.comments && shiftKeys(s.comments, op.axis, op.at, n))
        : { ...s, cells: Object.fromEntries(Object.entries(s.cells).map(([k, c]) => [k, fix(c, false)])) })) }
    }
    // [feature:tableformat]
    case 'tab': return applyTab(t, op)
    case 'ren': return applyRen(t, op)
    // [/feature:tableformat]
    case 'name': { const names = merged(t.names, op.c), { names: _, ...rest } = t; return Object.keys(names).length ? { ...rest, names } : rest }
    case 'addSheet': {
      if (t.sheets.some(s => s.id === op.sheet.id)) return t
      const sheets = [...t.sheets]; sheets.splice(op.at, 0, { ...op.sheet, name: freeName(t, op.sheet.name) })
      return { ...t, sheets }
    }
    // Das letzte Blatt bleibt, auch wenn zwei Leute gleichzeitig je eines löschen
    case 'delSheet': return t.sheets.length > 1 ? oneVisible(prune({ ...t, sheets: t.sheets.filter(s => s.id !== op.s) })) : t
    case 'renSheet': {
      const old = t.sheets.find(s => s.id === op.s)
      if (!old || old.name === op.name) return t
      const name = freeName({ ...t, sheets: t.sheets.filter(s => s.id !== op.s) }, op.name)
      if (t.keep) t = { ...t, keep: renameKeep(t.keep, old.name, name) } // [feature:xlsxkeep]
      if (t.sheets.some(s => s.images)) t = { ...t, sheets: t.sheets.map(s => { const images = mapCharts(s.images, x => renameChartXml(x, old.name, name)); return images === s.images ? s : { ...s, images } }) } // [feature:xlsxkeep]
      return { ...t, ...(t.names ? { names: renameNames(t.names, old.name, name) } : {}), sheets: t.sheets.map(s => ({ ...s, name: s.id === op.s ? name : s.name, ...(s.checks ? { checks: mapChecks(s.checks, f => renameInFormula(f, old.name, name)) } : {}), ...(s.conds ? { conds: renameInConds(s.conds, old.name, name) } : {}),
        cells: Object.fromEntries(Object.entries(s.cells).map(([k, c]) => [k, fixCell(c, f => renameInFormula(f, old.name, name))])) })) }
    }
  }
}
export function freeName(t: Table, name: string): string {
  const taken = new Set(t.sheets.map(s => s.name.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  for (let i = 2; ; i++) if (!taken.has(`${name} (${i})`.toLowerCase())) return `${name} (${i})`
}

// [feature:xlsxkeep]
const contentOf = (c: Cell | undefined): Content | null => c?.f !== undefined ? { f: c.f } : c?.v !== undefined ? { v: c.v, ...(c.x ? { x: c.x } : {}), ...(c.rt ? { rt: c.rt } : {}) } : null
// [feature:xlsxkeep:else]
// const contentOf = (c: Cell | undefined): Content | null => c?.f !== undefined ? { f: c.f } : c?.v !== undefined ? { v: c.v, ...(c.x ? { x: c.x } : {}) } : null
// [/feature:xlsxkeep]
const filterOps = (s: Sheet): Op[] => {
  if (!s.filter) return [{ t: 'filter', s: s.id, f: null }]
  const { hide, ...f } = s.filter
  return [{ t: 'filter', s: s.id, f }, ...(hide ? [{ t: 'rule', s: s.id, c: hide } as Op] : [])]
}
/** Zurückholen, was verschwand, und Formeln (auch anderer Blätter), die dabei ihren Bezug verloren oder verkürzt haben. only: nur dieses Blatt */
function restore(t: Table, after: Table, only?: string): Op[] {
  const out: Op[] = []
  for (const s of t.sheets) {
    if (only && s.id !== only) continue
    // [feature:tablelinks]
    const now = after.sheets.find(x => x.id === s.id)!, val: Record<string, Content | null> = {}, style: Record<string, Style | null> = {}, link: Record<string, Link | Url | null> = {}
    // [feature:tablelinks:else]
    // const now = after.sheets.find(x => x.id === s.id)!, val: Record<string, Content | null> = {}, style: Record<string, Style | null> = {}, link: Record<string, Link | null> = {}
    // [/feature:tablelinks]
    for (const [k, c] of Object.entries(s.cells)) {
      const n = now.cells[k]
      if (n?.f !== c.f || n?.v !== c.v || n?.x !== c.x) val[k] = contentOf(c)
      if (c.s && !n?.s) style[k] = c.s
      // [feature:tablelinks]
      if (targetOf(c) && (!targetOf(n) || val[k] !== undefined)) link[k] = targetOf(c)!
      // [feature:tablelinks:else]
      // if (c.l && (!n?.l || val[k] !== undefined)) link[k] = c.l
      // [/feature:tablelinks]
    }
    if (Object.keys(val).length) out.push({ t: 'val', s: s.id, c: val })
    if (Object.keys(style).length) out.push({ t: 'style', s: s.id, c: style })
    if (Object.keys(link).length) out.push({ t: 'link', s: s.id, c: link })
    out.push(...restoreChecks(s.id, s.checks, now.checks), ...restoreConds(s.id, s.conds, now.conds))
  }
  return out
}

/** Bilddaten als Schritte, für ein Bild, das es gleich (wieder) gibt. Sind sie noch da, bewirken sie nichts. */
export const fileOps = (files: TableFiles | undefined, ids: Iterable<string>): Op[] => [...new Set(ids)].flatMap(id => { const f = files?.[id]; return f ? [{ t: 'file', id, name: f.name, mime: f.mime, size: f.size ?? f.data.length, at: 0, data: f.data }] : [] })

/** Schritte, die op auf dem Stand t (davor) wieder aufheben. */
export function invert(t: Table, op: Op): Op[] {
  const sheet = 's' in op ? t.sheets.find(s => s.id === op.s) : undefined
  if (sheet && op.t === 'del' && op.b) return unband(op).reduce<{ t: Table; back: Op[] }>((x, o) => ({ t: apply(x.t, o), back: [...invert(x.t, o), ...x.back] }), { t, back: [] }).back
  switch (op.t) {
    case 'val': {
      if (!sheet) return []
      // [feature:tablelinks]
      const links = Object.keys(op.c).filter(k => targetOf(sheet.cells[k]))
      // [feature:tablelinks:else]
      // const links = Object.keys(op.c).filter(k => sheet.cells[k]?.l)
      // [/feature:tablelinks]
      return [{ t: 'val', s: op.s, c: Object.fromEntries(Object.keys(op.c).map(k => [k, contentOf(sheet.cells[k])])) },
        // [feature:tablelinks]
        ...(links.length ? [{ t: 'link', s: op.s, c: Object.fromEntries(links.map(k => [k, targetOf(sheet.cells[k])!])) } as Op] : [])]
        // [feature:tablelinks:else]
        // ...(links.length ? [{ t: 'link', s: op.s, c: Object.fromEntries(links.map(k => [k, sheet.cells[k].l!])) } as Op] : [])]
        // [/feature:tablelinks]
    }
    // [feature:tablelinks]
    case 'link': return sheet ? [{ t: 'link', s: op.s, c: Object.fromEntries(Object.keys(op.c).map(k => [k, targetOf(sheet.cells[k]) ?? null])) }] : []
    // [feature:tablelinks:else]
    // case 'link': return sheet ? [{ t: 'link', s: op.s, c: Object.fromEntries(Object.keys(op.c).map(k => [k, sheet.cells[k]?.l ?? null])) }] : []
    // [/feature:tablelinks]
    case 'style': return sheet ? [{ t: 'style', s: op.s, c: Object.fromEntries(Object.entries(op.c).map(([k, x]) => {
      const old = sheet.cells[k]?.s
      // Nur die geänderten Angaben zurück, damit eine andere Auszeichnung von jemand anderem bleibt; null statt undefined, damit es JSON übersteht
      return [k, x ? Object.fromEntries(Object.keys(x).map(p => [p, old?.[p as keyof Style] ?? null])) as Style : old ?? null]
    })) }] : []
    case 'width': return sheet ? [{ t: 'width', s: op.s, c: Object.fromEntries(Object.keys(op.c).map(k => [k, sheet.cols?.[k] ?? null])) }] : []
    case 'height': return sheet ? [{ t: 'height', s: op.s, c: Object.fromEntries(Object.keys(op.c).map(k => [k, sheet.rows?.[k] ?? null])) }] : []
    case 'merge': return sheet ? [{ t: 'merge', s: op.s, c: Object.fromEntries(Object.keys(op.c).map(k => [k, sheet.merges?.[k] ?? null])) }] : []
    case 'image': {
      if (!sheet) return []
      const c: Record<string, PicPart | null> = {}, files: string[] = []
      for (const [id, x] of Object.entries(op.c)) {
        const old = sheet.images?.[id]
        if (!old) { c[id] = null; continue }
        // Verschoben oder vergrößert: nur diese Angaben zurück
        if (x && x.f == null) c[id] = Object.fromEntries(Object.keys(x).map(k => [k, old[k as keyof Pic] ?? null]))
        else { c[id] = { ...(x && Object.fromEntries(Object.keys(x).map(k => [k, null]))), ...old }; files.push(old.f) }
      }
      return [{ t: 'image', s: op.s, c }, ...fileOps(t.files, files)]
    }
    case 'file': return []
    case 'check': return sheet ? invertCheck(sheet, op) : []
    case 'cond': return sheet ? invertCond(sheet, op) : []
    case 'hide': return sheet ? hideDiff(op.s, sheet.hidden, applyHide(sheet.hidden, op)) : []
    // [feature:xlsxprint]
    case 'group': return sheet ? [{ t: 'group', s: op.s, axis: op.axis, c: Object.fromEntries(Object.keys(op.c).map(k => [k, sheet.outline?.[op.axis]?.[k] ?? null])) }] : []
    case 'print': return sheet ? [{ t: 'print', s: op.s, c: printNow(sheet.print, op.c) }] : []
    // [/feature:xlsxprint]
    case 'state': return sheet ? [{ t: 'state', s: op.s, v: sheet.state ?? null }] : []
    case 'comment': return sheet ? commentDiff(op.s, sheet.comments, applyComments(sheet.comments, op.c)) : []
    case 'freeze': return sheet ? [{ t: 'freeze', s: op.s, r: sheet.freeze?.r ?? 0, c: sheet.freeze?.c ?? 0 }] : []
    case 'filter': return sheet ? filterOps(sheet) : []
    case 'rule': return sheet?.filter ? [{ t: 'rule', s: op.s, c: Object.fromEntries(Object.keys(op.c).map(k => [k, sheet.filter!.hide?.[k] ?? null])) }] : []
    case 'sort': { if (!sheet) return []; const back: Op = { ...op, from: inverse(op.from) }; return [back, ...restore(t, apply(apply(t, op), back), op.s)] }
    // [feature:xlsxkeep]
    case 'ins': {
      if (!sheet) return []
      const out: Op[] = [{ t: 'del', s: op.s, axis: op.axis, at: op.at, n: op.n }]
      // [feature:xlsxprint]
      // Was dabei am Blattende anstößt, bringt das Löschen allein nicht an seine Stelle zurück
      const marks = sheet.print && marksBack(sheet.print, shiftPrint(shiftPrint(sheet.print, op.axis, op.at, op.n), op.axis, op.at, -op.n))
      if (marks) out.push({ t: 'print', s: op.s, c: marks })
      // [/feature:xlsxprint]
      return out
    }
    // [feature:xlsxkeep:else]
    // case 'ins': return sheet ? [{ ...op, t: 'del' }] : []
    // [/feature:xlsxkeep]
    case 'del': {
      if (!sheet) return []
      // [feature:xlsxkeep]
      const back = backOf(t, op.s, op.axis, op.at, op.n), out: Op[] = [{ ...op, t: 'ins', ...(back ? { back } : {}) }], after = apply(apply(t, op), out[0]), now = after.sheets.find(x => x.id === op.s)!
      // [feature:xlsxkeep:else]
      // const out: Op[] = [{ ...op, t: 'ins' }], after = apply(apply(t, op), out[0]), now = after.sheets.find(x => x.id === op.s)!
      // [/feature:xlsxkeep]
      out.push(...restore(t, after))
      const names = Object.entries(t.names ?? {}).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(after.names?.[k]))
      if (names.length) out.push({ t: 'name', c: Object.fromEntries(names) })
      const lost = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined) => Object.fromEntries([...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter(k => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])).map(k => [k, a?.[k] ?? null]))
      for (const [k, f] of [['width', 'cols'], ['height', 'rows'], ['merge', 'merges']] as const) { const c = lost(sheet[f], now[f]); if (Object.keys(c).length) out.push({ t: k, s: op.s, c } as Op) }
      out.push(...hideDiff(op.s, sheet.hidden, now.hidden), ...commentDiff(op.s, sheet.comments, now.comments))
      // [feature:xlsxprint]
      for (const axis of ['row', 'col'] as const) { const c = lost(sheet.outline?.[axis], now.outline?.[axis]) as Record<string, number | null>; if (Object.keys(c).length) out.push({ t: 'group', s: op.s, axis, c }) }
      const marks = marksBack(sheet.print, now.print)
      if (marks
      ) out.push({ t: 'print', s: op.s, c: marks })
      // [/feature:xlsxprint]
      // [feature:tablecharts]
      // Auch der Bereich eines Diagramms kommt zurück
      const pics = Object.entries(sheet.images ?? {}).filter(([id, p]) => { const x = now.images?.[id]; return x && (x.r !== p.r || x.c !== p.c || x.x !== p.x || x.y !== p.y || x.ch?.src !== p.ch?.src) })
      if (pics.length) out.push({ t: 'image', s: op.s, c: Object.fromEntries(pics.map(([id, { r, c, x, y, ch }]) => [id, { r, c, x, y, ...(ch ? { ch } : {}) }])) })
      // [feature:xlsxkeep]
      for (const x of t.sheets) { const c = Object.fromEntries(Object.entries(x.images ?? {}).flatMap(([id, p]) => p.cx && p.cx !== after.sheets.find(y => y.id === x.id)?.images?.[id]?.cx ? [[id, { cx: p.cx }]] : [])); if (Object.keys(c).length) out.push({ t: 'image', s: x.id, c }) }
      // [/feature:xlsxkeep]
      // [feature:tablecharts:else]
      // const pics = Object.entries(sheet.images ?? {}).filter(([id, p]) => { const x = now.images?.[id]; return x && (x.r !== p.r || x.c !== p.c || x.x !== p.x || x.y !== p.y) })
      // if (pics.length) out.push({ t: 'image', s: op.s, c: Object.fromEntries(pics.map(([id, { r, c, x, y }]) => [id, { r, c, x, y }])) })
      // [/feature:tablecharts]
      if (JSON.stringify(sheet.freeze) !== JSON.stringify(now.freeze)) out.push({ t: 'freeze', s: op.s, r: sheet.freeze?.r ?? 0, c: sheet.freeze?.c ?? 0 })
      if (JSON.stringify(sheet.filter) !== JSON.stringify(now.filter)) out.push(...filterOps(sheet))
      return out
    }
    // [feature:tableformat]
    case 'tab': return invertTab(t, op)
    case 'ren': { const back = invertRen(t, op); return back.length ? [...back, ...restore(t, back.reduce(apply, apply(t, op)))] : [] }
    // [/feature:tableformat]
    case 'name': return [{ t: 'name', c: Object.fromEntries(Object.keys(op.c).map(k => [k, t.names?.[k] ?? null])) }]
    case 'addSheet': return [{ t: 'delSheet', s: op.sheet.id }]
    case 'delSheet': {
      if (!sheet || t.sheets.length < 2) return []
      const next = apply(t, op).sheets[0], was = t.sheets.find(s => s.id === next.id)!.state
      return [{ t: 'addSheet', sheet, at: t.sheets.indexOf(sheet) },
        ...(was !== next.state ? [{ t: 'state', s: next.id, v: was! } as Op] : []), ...fileOps(t.files, Object.values(sheet.images ?? {}).map(p => p.f))]
    }
    case 'renSheet': return sheet ? [{ t: 'renSheet', s: op.s, name: sheet.name }] : []
  }
}

/**
 * op wurde auf einem Stand gemacht, in den inzwischen done eingegangen ist: op so umrechnen, dass er danach dasselbe meint.
 * name: Name des Blatts von done auf dem Stand, auf dem done gemacht wurde. null = es gibt nichts mehr zu tun.
 * Beide ändern dieselbe Zelle: Der spätere Schritt gilt (der Server legt die Reihenfolge fest).
 * first: op steht in der Reihenfolge vor done. Nur beim Einfügen an derselben Stelle macht das einen Unterschied: Der frühere bleibt davor.
 */
export function transform(op: Op, done: Op, name: string, first = false): Op | null {
  if (done.t === 'delSheet') return 's' in op && op.s === done.s ? null : op
  const inSheet = (o: Op & { t: 'addSheet' }, fix: (f: string) => string): Op => ({ ...o, sheet: { ...o.sheet, cells: Object.fromEntries(Object.entries(o.sheet.cells).map(([k, c]) => [k, fixCell(c, fix)])), ...(o.sheet.checks ? { checks: mapChecks(o.sheet.checks, fix) } : {}), ...(o.sheet.conds ? { conds: mapConds(o.sheet.conds, fix) } : {}) } })
  const inNames = (o: Op & { t: 'name' }, fix: (x: Name) => Name): Op => ({ ...o, c: Object.fromEntries(Object.entries(o.c).map(([k, x]) => [k, x && fix(x)])) })
  // [feature:tableformat]
  if (done.t === 'ren') return afterRen(op, done, first)
  if (done.t === 'renSheet' && op.t === 'tab') return renameTabStep(op, name, done.name)
  // [/feature:tableformat]
  if (done.t === 'renSheet' && op.t === 'name') return inNames(op, x => renameName(x, name, done.name))
  if (done.t === 'renSheet') return op.t === 'addSheet' ? inSheet(op, f => renameInFormula(f, name, done.name)) : op.t === 'check' ? op.rule ? { ...op, rule: renameInRule(op.rule, name, done.name) } : op : op.t === 'cond' ? renameInCondOp(op, f => renameInFormula(f, name, done.name)) : op.t !== 'val' ? op
    : { ...op, c: Object.fromEntries(Object.entries(op.c).map(([k, x]) => [k, x && fixCell(x, f => renameInFormula(f, name, done.name))])) }
  if (done.t === 'sort') return 's' in op && op.s === done.s ? afterSort(op, done, name) : op
  if (done.t !== 'ins' && done.t !== 'del') return op
  const n = signed(done), same = 's' in op && op.s === done.s, shifted = <T,>(c: Record<string, T>, map: (v: T) => T = v => v) => done.b ? overBands(c, done, map) : shiftKeys(c, done.axis, done.at, n, map)
  if (op.t === 'addSheet') return inSheet(op, f => shiftFormula(f, name, false, done.axis, done.at, n))
  if (op.t === 'name') return inNames(op, x => shiftName(x, name, done.axis, done.at, n))
  // [feature:tableformat]
  if (op.t === 'tab') return shiftTabStep(op, name, same, done.axis, done.at, n)
  if (op.t === 'ren') return op
  // [/feature:tableformat]
  if (op.t === 'check') return shiftCheckOp(op, name, same, done.axis, done.at, n)
  if (op.t === 'cond') return shiftCondOp(op, name, same, done.axis, done.at, n)
  if (op.t === 'val') {
    const fix = (x: Content | null) => x && fixCell(x, f => shiftFormula(f, name, same, done.axis, done.at, n))
    const c = same ? shifted(op.c, fix) : Object.fromEntries(Object.entries(op.c).map(([k, x]) => [k, fix(x)]))
    return Object.keys(c).length ? { ...op, c } : null
  }
  if (!same) return op
  if (op.t === 'style') { const c = shifted(op.c); return Object.keys(c).length ? { ...op, c } : null }
  if (op.t === 'link') { const c = shifted(op.c); return Object.keys(c).length ? { ...op, c } : null }
  if (op.t === 'comment') { const c = shifted(op.c); return Object.keys(c).length ? { ...op, c } : null }
  if (op.t === 'hide') { const x = done.axis === op.axis ? shiftHidden({ [op.axis]: [[op.at, op.at + op.n - 1]] }, op.axis, done.at, n)?.[op.axis]?.[0] : undefined; return done.axis !== op.axis ? op : x ? { ...op, at: x[0], n: x[1] - x[0] + 1 } : null }
  if (op.t === 'image') return { ...op, c: shiftPics(op.c, done.axis, done.at, n) }
  if (op.t === 'width') return done.axis === 'col' ? { ...op, c: shiftWidths(op.c, done.at, n) } : op
  if (op.t === 'height') return done.axis === 'row' ? { ...op, c: shiftWidths(op.c, done.at, n) } : op
  // [feature:xlsxprint]
  if (op.t === 'group') return done.axis === op.axis ? { ...op, c: shiftWidths(op.c, done.at, n) } : op
  if (op.t === 'print') return shiftPrintStep(op, done.axis, done.at, n)
  // [/feature:xlsxprint]
  if (op.t === 'rule') return done.axis === 'col' ? { ...op, c: shiftWidths(op.c, done.at, n) } : op
  if (op.t === 'freeze') { const f = shiftFreeze(op, done.axis, done.at, n); return { t: 'freeze', s: op.s, r: f?.r ?? 0, c: f?.c ?? 0 } }
  if (op.t === 'filter') { if (!op.f) return op; const f = shiftFilter(op.f, done.axis, done.at, n); return f ? { ...op, f } : null }
  if (op.t === 'merge') {
    // Auflösen: Ist die erste Zelle inzwischen gelöscht, beginnt der Verbund dahinter
    const gone = Object.fromEntries(Object.entries(op.c).filter(([, v]) => !v).map(([k]) => { const p = parseKey(k), x = { ...p, [done.axis]: shiftIndex(p[done.axis], done.at, n) ?? done.at }; return [keyOf(x.row, x.col), null] })), c = { ...gone, ...shiftMerges(Object.fromEntries(Object.entries(op.c).filter(([, v]) => v)) as Merges, done.axis, done.at, n) }
    return Object.keys(c).length ? { ...op, c } : null
  }
  if (op.t === 'sort') return done.b ? sortAfterDel(op, done) : shiftSort(op, done.axis, done.at, n)
  // Spalten eines Löschens, das der Reihenfolge einzelner Spalten folgt, wandern mit
  if (op.t === 'del' && op.b && done.axis === 'col') { const { b, ...rest } = op, l = b.flatMap(([a, z, rows]): Band[] => { const x = shiftSpan(a, z, done.at, n); return x ? [[x[0], x[1], rows]] : [] }); return l.length ? { ...rest, b: l } : rest }
  if ((op.t === 'ins' || op.t === 'del') && op.axis === done.axis) {
    if (op.t === 'ins') return { ...op, at: done.t === 'ins' ? (op.at < done.at || (first && op.at === done.at) ? op.at : op.at + done.n) : op.at <= done.at ? op.at : Math.max(done.at, op.at - done.n) }
    const end = op.at + op.n
    if (done.t === 'ins') {
      if (done.at <= op.at) return { ...op, at: op.at + done.n }
      // Mitten im gelöschten Bereich ist Neues entstanden: nur der Teil davor, der Rest folgt als eigener Schritt (transformAll)
      return done.at >= end ? op : { ...op, n: done.at - op.at }
    }
    const left = Math.max(0, Math.min(done.at, end) - op.at) + Math.max(0, end - Math.max(done.at + done.n, op.at))
    return left ? { ...op, at: Math.min(op.at, op.at <= done.at ? op.at : Math.max(done.at, op.at - done.n)), n: left } : null
  }
  return op
}
/** Wie transform, aber ohne Verlust, wenn aus einem Löschen zwei werden. */
export function transformAll(op: Op, done: Op, name: string, first = false): Op[] {
  // Ein anderer hat inzwischen sortiert, vielleicht nur einige Spalten: Gelöscht wird dort, wo die Zeile jetzt steht
  if (op.t === 'del' && op.axis === 'row' && done.t === 'sort' && op.s === done.s) return [delAfterSort(op, done)]
  if (op.t === 'del' && (done.t === 'ins' || done.t === 'del') && done.axis === op.axis && op.s === done.s && (op.b || done.b)) return (done.t === 'ins' ? delAfterIns : delAfterDel)(op, done, () => ({}))
  // Ausgeblendet wird der Inhalt, auf den gezeigt wurde
  if (op.t === 'hide' && op.axis === 'row' && done.t === 'sort' && op.s === done.s) {
    if (op.at >= done.r + done.from.length || op.at + op.n <= done.r) return [op]
    const inv = inverse(done.from), rows = Array.from({ length: op.n }, (_, i): [number, number] => { const r = sortedRow(done, inv, op.at + i, done.c1); return [r, r] })
    return tidySpans(rows).map(([a, b]) => ({ ...op, at: a, n: b - a + 1 }))
  }
  const part = transform(op, done, name, first)
  if (!part) return []
  if (op.t === 'del' && done.t === 'ins' && op.s === done.s && op.axis === done.axis && done.at > op.at && done.at < op.at + op.n)
    // Nach dem ersten Löschen liegt der Rest hinter dem neu Eingefügten
    return [part, { ...op, at: op.at + done.n, n: op.at + op.n - done.at }]
  return [part]
}

// ---------------- Berechnung ----------------

export type Values = Record<string, Map<string, Value>>
export { compute, detailOf, preview, spillOwner } from './compute.ts'

// ---------------- Eingabe und Anzeige ----------------

const CUR: Record<string, string> = { '€': 'EUR', '$': 'USD', '£': 'GBP', '¥': 'JPY', '￥': 'JPY', JPY: 'JPY', EUR: 'EUR', USD: 'USD', GBP: 'GBP', CHF: 'CHF' }
const validDate = (y: number, m: number, d: number): number | null => {
  // Tage, die nur Excel kennt: So zeigt eine Zelle die Nummern 0 und 60
  if (y === 1900 && (m === 1 && d === 0 || m === 2 && d === 29)) return d ? 60 : 0
  if (y < 100) y += y < 50 ? 2000 : 1900
  const x = new Date(Date.UTC(y, m - 1, d))
  return y >= 1900 && y < 10000 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? dateSerial(y, m, d) : null
}
/** „31.12.2026“ (Deutsch), „31/12/2026“ (Englisch), „2026-12-31“ als laufende Nummer */
const readDay = (s: string, lang: Lang): number | null => {
  let m: RegExpExecArray | null
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return validDate(+m[1], +m[2], +m[3])
  if (lang === 'de' && (m = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/.exec(s))) return validDate(+m[3], +m[2], +m[1])
  if (lang === 'en' && (m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(s))) return validDate(+m[3], +m[2], +m[1]) // wie überall in dmOffice auf Englisch: Tag/Monat/Jahr
  return null
}
// [feature:cellformat]
/** Schalter cellformat an? Gesetzt von der Oberfläche und in worker.ts; ohne ihn gelten Eingabe, Excel und Linienbreiten wie bisher. */
export const cellFormats = { on: false }
/** „14:30“, „14:30:15,5“, „2:30 pm“, „36:15“, auch hinter einem Datum */
function readClock(s: string, lang: Lang): { v: number; nf: NumberFormat } | null {
  const two = /^(\S+)\s+(\S.*)$/.exec(s), day = two && readDay(two[1], lang), m = /^(\d{1,4}):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,3}))?)?(?:\s*(am|pm))?$/i.exec(day != null ? two![2] : s)
  if (!m || day != null && +m[1] > 23 || m[5] && !(+m[1] >= 1 && +m[1] <= 12)) return null
  const h = m[5] ? +m[1] % 12 + (/p/i.test(m[5]) ? 12 : 0) : +m[1], tail = (m[3] ? ':ss' : '') + (m[4] ? '.' + '0'.repeat(m[4].length) : '')
  return { v: (day ?? 0) + (h * 3600 + +m[2] * 60 + +(m[3] ?? 0) + +`0.${m[4] ?? 0}`) / 86400, nf: { k: 'code', code: (day != null ? 'dd/mm/yyyy ' : '') + (m[5] ? `h:mm${tail} AM/PM` : `${h > 23 ? '[h]' : 'hh'}:mm${tail}`) } }
}
/** Datum und Uhrzeit zum Bearbeiten, so dass dasselbe wieder herauskommt; long: Stunden über 24 */
function timeText(v: number, i: Pick<CodeInfo, 'day' | 'clock' | 'long'>, lang: Lang): string {
  const ms = Math.round(v * 86400000), day = Math.floor(ms / 86400000), rest = ms - day * 86400000, long = i.long && !i.day, p = (n: number, l = 2) => String(Math.floor(n)).padStart(l, '0')
  const clock = `${p((long ? ms : rest) / 3600000)}:${p(rest / 60000 % 60)}${rest % 60000 ? ':' + p(rest / 1000 % 60) : ''}${rest % 1000 ? (lang === 'de' ? ',' : '.') + p(rest % 1000, 3) : ''}`
  if (long || !day && (rest || !i.day)) return clock
  return show(day, { k: 'date' }, lang) + (rest || !i.day ? ' ' + clock : '')
}
// [/feature:cellformat]
/** Getipptes deuten: Zahl, Datum, Prozent, Währung oder Text. nf: Format, das sich daraus ergibt. Formeln („=…“) behandelt der Aufrufer. */
// [feature:cellformat]
/** clock: die Zelle zeigt Datum oder Uhrzeit, Uhrzeiten gelten dann immer */
export function readInput(raw: string, lang: Lang, asText = false, clock = false): { v?: Cell['v']; nf?: NumberFormat } {
// [feature:cellformat:else]
// export function readInput(raw: string, lang: Lang, asText = false): { v?: Cell['v']; nf?: NumberFormat } {
// [/feature:cellformat]
  if (raw === '') return {}
  if (asText) return { v: raw }
  if (raw[0] === "'") return { v: raw.slice(1) }
  const s = raw.trim()
  if (/^(wahr|true)$/i.test(s)) return { v: true }
  if (/^(falsch|false)$/i.test(s)) return { v: false }
  const date = readDay(s, lang)
  if (date != null) return { v: date, nf: { k: 'date' } }
  // [feature:cellformat]
  const time = clock || cellFormats.on ? readClock(s, lang) : null
  if (time) return time
  // [/feature:cellformat]
  const m = /^(-?)\s*(€|\$|£|¥|￥|EUR|USD|GBP|CHF|JPY)?\s*(-?[\d.,]+)\s*(%|€|\$|£|¥|￥|EUR|USD|GBP|CHF|JPY)?$/.exec(s)
  if (!m || (m[2] && m[4])) return { v: raw }
  const body = m[3], plain = lang === 'de' ? /^-?(?:\d{1,3}(?:\.\d{3})+|\d+)?(?:,\d*)?$/ : /^-?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?$/
  if (!/\d/.test(body) || !plain.test(body)) return { v: raw }
  const n = Number(lang === 'de' ? body.replace(/\./g, '').replace(',', '.') : body.replace(/,/g, '')) * (m[1] ? -1 : 1)
  if (Number.isNaN(n)) return { v: raw }
  // Führende Null (Postleitzahl, Telefonnummer) und sehr lange Ziffernfolgen bleiben Text, sonst gingen Ziffern verloren
  const digits = body.replace(/\D/g, '')
  if (!m[2] && !m[4] && (/^0\d/.test(body) || digits.length > 15)) return { v: raw }
  if (m[4] === '%') { const d = (body.split(lang === 'de' ? ',' : '.')[1] ?? '').length; return { v: Number((n / 100).toPrecision(15)), nf: { k: 'pct', d } } }
  const cur = CUR[m[2] ?? m[4] ?? '']
  // Yen haben gewöhnlich keine Nachkommastellen
  return cur ? { v: n, nf: { k: 'cur', cur, ...(cur === 'JPY' && Number.isInteger(n) ? { d: 0 } : {}) } } : { v: n }
}

const formats = new Map<string, Intl.NumberFormat>()
const intl = (lang: Lang, o: Intl.NumberFormatOptions) => {
  const k = lang + JSON.stringify(o); let f = formats.get(k)
  if (!f) formats.set(k, f = new Intl.NumberFormat(lang === 'de' ? 'de-DE' : 'en-US', o))
  return f
}
export const errorText = (e: CellError, lang: Lang) => lang === 'de' ? ERRORS_DE[e.err] ?? e.err : e.err
// [feature:xlsxkeep]
const FIXED = /^#(?:N\/A|VALUE!|REF!|DIV\/0!|NUM!|NAME\?|NULL!|SPILL!|CALC!|CIRC!)$/
/** Fester Fehlerwert: steht als sein Name in der Zelle, der Buchstabe e in px unterscheidet ihn von gleich lautendem Text */
export const fixedError = (c: Cell | null | undefined): CellError | null => typeof c?.v === 'string' && c.v[0] === '#' && c.f === undefined && !!c.s?.px?.includes('e') && FIXED.test(c.v) ? { err: c.v } : null
/** Aussehen mit dem Zeichen für einen festen Fehlerwert */
export const errorStyle = (s?: Style | null): Style => s?.px?.includes('e') ? s : { ...s, px: (s?.px ?? '') + 'e' }
/** Getippter Name eines Fehlers in einer Zelle, in der schon ein fester Fehlerwert stand */
export const typedError = (raw: string, s: Style | undefined, lang: Lang): string | null => {
  const x = raw.trim().toUpperCase(), en = lang === 'de' ? Object.keys(ERRORS_DE).find(k => ERRORS_DE[k] === x) ?? x : x
  return x[0] === '#' && s?.px?.includes('e') && FIXED.test(en) ? en : null
}
/** Inhalt einer Zelle ohne Formel als Wert */
export const plainValue = (c: Cell): Value => fixedError(c) ?? c.v!
/** Was beim Bearbeiten in der Zelle steht (ohne Formel) */
export const editCell = (c: Cell | undefined, lang: Lang): string => { const e = fixedError(c); return e ? errorText(e, lang) : editText(c?.v, c?.s?.nf, lang) }
// [feature:xlsxkeep:else]
// export const plainValue = (c: Cell): Value => c.v!
// export const editCell = (c: Cell | undefined, lang: Lang): string => editText(c?.v, c?.s?.nf, lang)
// [/feature:xlsxkeep]

// ---------------- Eigenschaften, die mehrere Stellen brauchen ----------------

// [feature:cellformat]
const infoOf = (nf: NumberFormat | undefined) => nf?.k === 'code' ? codeInfo(nf.code!) : null
/** Zeigt das Format ein Datum (auch mit Uhrzeit)? */
export const isDay = (nf: NumberFormat | undefined): boolean => nf?.k === 'date' || !!infoOf(nf)?.day
/** Nur eine Uhrzeit oder Dauer */
export const isClock = (nf: NumberFormat | undefined): boolean => { const i = infoOf(nf); return !!i?.clock && !i.day }
export const isPct = (nf: NumberFormat | undefined): boolean => nf?.k === 'pct' || !!infoOf(nf)?.pct
/** Nachkommastellen, die das Format zeigt; undefined: ohne Format, Datum, Text */
export const decimalsOf = (nf: NumberFormat | undefined): number | undefined => { const i = infoOf(nf); return i ? i.k === 'num' ? i.d : undefined : nf?.d }
/** Schriftfarbe, die das Zahlenformat für diesen Wert vorgibt (negative Zahlen rot) */
export const formatColor = (v: Value | undefined, nf: NumberFormat | undefined): string | undefined => nf?.k === 'code' ? codeColor(v, nf.code!) : undefined
/** Text bricht in der Zelle um: Blocksatz und verteilter Text immer */
export const wraps = (s: Style | undefined): boolean => !!s?.wrap || s?.al === 'justify' || s?.al === 'dist'
/** Seite, an der der Inhalt steht */
export const sideOf = (s: Style | undefined, v: Value | undefined): 'left' | 'center' | 'right' => s?.al === 'justify' ? 'left' : s?.al === 'dist' ? 'center' : s?.al ?? (typeof v === 'number' ? 'right' : typeof v === 'string' ? 'left' : 'center')
/** text-decoration; doppelt unterstrichen und durchgestrichen zugleich: der Strich kommt mit struck() auf ein inneres Element, sonst wäre er auch doppelt */
export const decoration = (s: Style | undefined, link = false): string | undefined => { const u = s?.u || link; return u && s?.ud ? 'underline double' : u || s?.st ? `${u ? 'underline' : ''} ${s?.st ? 'line-through' : ''}` : undefined }
export const struck = (s: Style | undefined, link = false): boolean => !!(s?.ud && s.st && (s.u || link))
// [feature:cellformat:else]
// export const isDay = (nf: NumberFormat | undefined): boolean => nf?.k === 'date'
// export const isClock = (_nf: NumberFormat | undefined): boolean => false
// export const isPct = (nf: NumberFormat | undefined): boolean => nf?.k === 'pct'
// export const decimalsOf = (nf: NumberFormat | undefined): number | undefined => nf?.d
// export const formatColor = (_v: Value | undefined, _nf: NumberFormat | undefined): string | undefined => undefined
// export const wraps = (s: Style | undefined): boolean => !!s?.wrap
// export const sideOf = (s: Style | undefined, v: Value | undefined): 'left' | 'center' | 'right' => s?.al ?? (typeof v === 'number' ? 'right' : typeof v === 'string' ? 'left' : 'center')
// export const decoration = (s: Style | undefined, link = false): string | undefined => s?.u || link || s?.st ? `${s?.u || link ? 'underline' : ''} ${s?.st ? 'line-through' : ''}` : undefined
// [/feature:cellformat]

/** Zeichen, die vor dem Betrag stehen, wie in deutschem Excel; so schreibt sie auch xlsx/format.ts */
const SIGN: Record<string, string> = { USD: '$', GBP: '£', JPY: '¥' }
export function show(v: Value | undefined, nf: NumberFormat | undefined, lang: Lang): string {
  if (v == null) return ''
  if (isError(v)) return errorText(v, lang)
  if (typeof v === 'boolean') return lang === 'de' ? (v ? 'WAHR' : 'FALSCH') : v ? 'TRUE' : 'FALSE'
  if (nf?.k === 'code') return runCode(v, nf.code!, lang).t // [feature:cellformat]
  if (typeof v === 'string') return v
  const digits = (d: number) => ({ minimumFractionDigits: d, maximumFractionDigits: d })
  const fixed = (x: number, d: number, o: Intl.NumberFormatOptions = {}) => intl(lang, { ...digits(d), ...o }).format(roundTo(x, d) || 0)
  switch (nf?.k) {
    case 'num': return fixed(v, nf.d ?? 2)
    case 'cur': {
      const cur = nf.cur ?? 'EUR'
      if (lang !== 'de') return fixed(v, nf.d ?? 2, { style: 'currency', currency: cur })
      const s = fixed(v, nf.d ?? 2), sign = SIGN[cur]
      return !sign ? `${s}\u00a0${cur === 'EUR' ? '€' : cur}` : s[0] === '-' ? `-${sign}${s.slice(1)}` : sign + s
    }
    // Ohne Abstand und ohne Tausenderpunkt: 0% zeigt auch in deutschem Excel 1250%
    case 'pct': return fixed(Number((v * 100).toPrecision(15)), nf.d ?? 0, { useGrouping: false }) + '%'
    case 'date': {
      if (v < 0 || v > 2958465) return '####'
      const { y, m, d } = dayParts(Math.floor(v)), at = lang === 'de' ? '.' : '/', p = (n: number) => String(n).padStart(2, '0')
      return p(d) + at + p(m + 1) + at + y
    }
    default: return Math.abs(v) >= 1e15 || (v !== 0 && Math.abs(v) < 1e-9) ? String(v).replace('.', lang === 'de' ? ',' : '.')
      : intl(lang, { useGrouping: false, maximumFractionDigits: 10 }).format(v)
  }
}
/** Was beim Bearbeiten in der Zelle steht (ohne Formel). */
export function editText(v: Cell['v'], nf: NumberFormat | undefined, lang: Lang): string {
  if (v === undefined) return ''
  // [feature:cellformat]
  const i: Pick<CodeInfo, 'day' | 'clock' | 'long'> | null = nf?.k === 'date' ? cellFormats.on ? { day: true, clock: false, long: false } : null : infoOf(nf), timed = !!i && (i.day || i.clock)
  if (typeof v === 'string') return nf?.k !== 'text' && (v[0] === '=' || v[0] === "'" || readInput(v, lang, false, timed).v !== v) ? "'" + v : v
  if (typeof v === 'number' && timed && v >= 0 && v < 2958466) return timeText(v, i!, lang)
  // [/feature:cellformat]
  if (typeof v !== 'number') return typeof v === 'string' && nf?.k !== 'text' && (v[0] === '=' || v[0] === "'" || readInput(v, lang).v !== v) ? "'" + v : show(v, nf, lang)
  if (nf?.k === 'date' && Number.isInteger(v)) return show(v, nf, lang)
  const plain = (x: number) => String(Number(x.toPrecision(15))).replace('.', lang === 'de' ? ',' : '.')
  return isPct(nf) ? plain(v * 100) + '%' : plain(v)
}
