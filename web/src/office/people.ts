// Wer sonst noch in der Tabelle ist: Auswahl der anderen lesen und beschreiben (docs/office-gemeinsam.md).
import type { Person } from './session.ts'
import type { Box } from './grid.ts'
import { MAX_COLS, MAX_ROWS, type Table } from './table.ts'

export interface Other { id: string; name: string; initials: string; color: string; sheet: string | null; box: Box | null; /** eigenes weiteres Fenster */ self?: boolean }
/** Weiße Schrift ist auf allen lesbar; Violett bleibt der eigenen Auswahl */
export const COLORS = ['#0F6CBD', '#B3261E', '#107C41', '#A84300', '#0B7285', '#B4236F', '#5D4037', '#37474F']
export const initialsOf = (name: string) => { const w = name.trim().split(/\s+/).filter(Boolean); return ((w[0] ? [...w[0]][0] : '?') + (w.length > 1 ? [...w[w.length - 1]][0] : '')).toUpperCase() }
export const selText = (s: string, b: Box) => JSON.stringify({ s, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 })
/** Kommt von anderen Geräten: nur gültige Bereiche eines vorhandenen Blatts */
export function readSel(sel: string | null, t: Table): { sheet: string; box: Box } | null {
  try {
    const x = JSON.parse(sel ?? 'null') as Record<string, unknown> | null, n = (k: string, max: number) => { const v = x![k]; if (!Number.isInteger(v) || (v as number) < 0 || (v as number) >= max) throw new Error(k); return v as number }
    if (!x || !t.sheets.some(s => s.id === x.s)) return null
    const b = { r1: n('r1', MAX_ROWS), c1: n('c1', MAX_COLS), r2: n('r2', MAX_ROWS), c2: n('c2', MAX_COLS) }
    return b.r1 <= b.r2 && b.c1 <= b.c2 ? { sheet: x.s as string, box: b } : null
  } catch { return null }
}
/** Alle anderen Fenster, auch ein zweites eigenes */
export const othersOf = (people: Person[], client: string, t: Table): Other[] => people.filter(p => p.client !== client).map(p => {
  const at = readSel(p.sel, t)
  return { id: p.client, name: p.name, initials: initialsOf(p.name), color: COLORS[(Number.isInteger(p.color) && p.color > 0 ? p.color : 0) % COLORS.length], sheet: at?.sheet ?? null, box: at?.box ?? null, ...(p.me ? { self: true } : {}) }
})

// ---------------- Namensschild ----------------

export interface Area { l: number; t: number; r: number; b: number }
export const FLAG_H = 17
/** Platz für das Schild an einer fremden Auswahl: über, unter oder neben ihr, im sichtbaren Teil und nie auf den eigenen Griffen; null: kein Platz */
export function flagAt(box: Area, w: number, avoid: Area[], seen: Area): { left: number; top: number } | null {
  const up = box.t - FLAG_H
  for (const [left, top] of [[box.l, up], [box.r - w, up], [box.l, box.b], [box.r - w, box.b], [box.r, box.t], [box.l - w, box.t], [box.r, up], [box.l - w, up]]) {
    const a = { l: left, t: top, r: left + w, b: top + FLAG_H }
    if (a.l >= seen.l && a.r <= seen.r && a.t >= seen.t && a.b <= seen.b && !avoid.some(x => a.l < x.r && a.r > x.l && a.t < x.b && a.b > x.t)) return { left, top }
  }
  return null
}
