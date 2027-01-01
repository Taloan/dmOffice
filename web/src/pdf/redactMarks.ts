// [feature:pdfprotect]
// PDF-Editor Schwärzen: aus markiertem Text und Suchtreffern genaue Rechtecke machen. Die Textebene verteilt Buchstaben gleichmäßig auf die Breite der Zeile;
// maßgeblich ist aber, wo sie auf der Seite stehen. Daher wird die Stelle in den Glyphen der Seite gesucht. Gemessen wird entlang der Schreibrichtung,
// weil Text auf Seiten mit /Rotate senkrecht oder kopfüber in der Datei steht. Reine Logik ohne Browser.
import type { Glyph } from './content.ts'
import { along, type Hit, itemRects, pageText, type Rect, type TextItem, unionRect } from './model.ts'

/** Ausschnitt eines Textstücks: gemeint sind die Zeichen a bis b (ohne b) */
export interface Run { it: TextItem; a: number; b: number }
/** Zu schwärzende Fläche. quad: das Viereck, für das sie steht, wenn der Text nicht entlang der Seitenkanten läuft; dann zählt nur dieses */
export interface Patch extends Rect { quad?: number[] }
/** sure: Unter den Flächen liegen nachweislich die gemeinten Zeichen */
export interface Marked { rects: Patch[]; sure: boolean }

const solid = (s: string) => s.normalize('NFKD').replace(/\s+/g, '')
const RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/
const under = (g: Glyph, r: Rect) => { const x = g.x + g.w / 2, y = g.y + g.h / 2; return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h }

/** Ein durchgehender Balken über die Zeichen: Lücken zwischen den Wörtern verrieten deren Länge. Schräger und geneigter Text ergibt schmale Vierecke in seiner Richtung, damit kein Buchstabe daneben fehlt */
function bar(hit: Glyph[]): Patch[] {
  const flat = [unionRect(hit)], first = hit.find(g => g.quad && Math.hypot(g.quad[2] - g.quad[0], g.quad[3] - g.quad[1]) > 1e-3)?.quad
  if (!first) return flat
  const unit = (x: number, y: number) => { const n = Math.hypot(x, y) || 1; return [x / n, y / n] }, [ax, ay] = unit(first[2] - first[0], first[3] - first[1]), [bx, by] = unit(first[6] - first[0], first[7] - first[1]), det = ax * by - ay * bx
  const skew = Math.min(Math.abs(ax), Math.abs(ay))
  if ((skew < 0.002 && Math.min(Math.abs(bx), Math.abs(by)) < 0.002) || Math.abs(det) < 0.05) return flat
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
  for (const g of hit) {
    const q = g.quad ?? [g.x, g.y, g.x + g.w, g.y, g.x + g.w, g.y + g.h, g.x, g.y + g.h]
    for (let i = 0; i < 8; i += 2) { const x = q[i] - first[0], y = q[i + 1] - first[1], u = (x * by - y * bx) / det, v = (ax * y - ay * x) / det; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v) }
  }
  // Bilder und Linien werden nach dem umgebenden Rechteck bearbeitet, daher kurze Stücke
  const n = Math.max(1, Math.min(200, Math.ceil(skew * (u1 - u0) / Math.max(0.5, 0.4 * (v1 - v0)))))
  return Array.from({ length: n }, (_, i) => {
    const a = u0 + (u1 - u0) * i / n, b = u0 + (u1 - u0) * (i + 1) / n
    const quad = [[a, v0], [b, v0], [b, v1], [a, v1]].flatMap(([u, v]) => [first[0] + u * ax + v * bx, first[1] + u * ay + v * by]), xs = quad.filter((_, k) => k % 2 === 0), ys = quad.filter((_, k) => k % 2 === 1), x = Math.min(...xs), y = Math.min(...ys)
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, quad }
  })
}
/** Zeichen einer Folge, die den Wortlaut ab from bis to ausmachen */
const pick = (list: Glyph[], from: number, to: number) => { let at = 0; return list.filter(g => { const s = at; at += solid(g.uni).length; return s < to && at > from }) }
/** Alle Stellen des Wortlauts in der Zeichenfolge, als Zeichen */
function places(list: Glyph[], word: string, from: number, to: number): Glyph[][] {
  const all = list.map(g => solid(g.uni)).join(''), out: Glyph[][] = []
  for (let i = all.indexOf(word); i >= 0 && out.length < 1000; i = all.indexOf(word, i + 1)) out.push(pick(list, i + from, i + to))
  return out.filter(l => l.length)
}

/** Flächen der gemeinten Zeichen. Maßgeblich sind die Zeichen der Seite: pdf.js rechnet die Lage eines Textstücks nicht immer so, wie die Seite gezeichnet wird (Wortabstand bei Zwei-Byte-Schriften, senkrechter Satz).
 *  Lässt sich der Wortlaut nicht zuordnen, das ganze Textstück mit Zugabe an beiden Enden */
export function runRects(glyphs: Glyph[], { it, a, b }: Run): Marked {
  const text = solid(it.str), from = solid(it.str.slice(0, a)).length, want = solid(it.str.slice(a, b)), to = from + want.length
  if (to <= from) return { rects: [], sure: true }
  const seen = glyphs.filter(g => !g.space && solid(g.uni)), across = (g: Glyph) => along(it, g.x + g.w / 2, g.y + g.h / 2), line = seen.filter(g => { const [u, v] = across(g); return u >= -1 && u <= it.w + 1 && v >= -0.25 * it.h - 1 && v <= it.h + 1 })
  if (line.map(g => solid(g.uni)).join('') === text) return { rects: bar(pick(line, from, to)), sure: true }
  const row = (l: Glyph[]) => l.every(g => { const v = across(g)[1]; return v >= -0.25 * it.h - 1 && v <= it.h + 1 })
  // Doppelt gezeichneter Text (nachgeahmter Fettdruck) zählt als eine Stelle
  const same = (l: Glyph[][]) => l.every(p => Math.hypot(p[0].x - l[0][0].x, p[0].y - l[0][0].y) < 0.3 * it.h)
  if (!RTL.test(it.str)) for (const found of [places(seen, text, from, to), ...(text.split(want).length === 2 ? [places(line, want, 0, want.length), ...(want.length > 3 ? [places(seen, want, 0, want.length)] : [])] : [])]) {
    const near = found.filter(row), l = near.length ? near : found
    if (l.length && same(l)) return { rects: l.length > 1 ? bar(l.flat()) : bar(l[0]), sure: true }
    // Mehrmals in derselben Zeile: Welche Stelle gemeint ist, steht nicht fest, also jede
    if (near.length) return { rects: near.flatMap(bar), sure: false }
  }
  // Von rechts nach links geschrieben: Die Reihenfolge der Zeichen sagt nichts über ihre Lage
  const pad = RTL.test(it.str) || (!a && b >= it.str.length) ? 0 : 0.75 * it.h, rects = itemRects(it, -pad, it.w + pad, -0.25 * it.h, it.h)
  return { rects, sure: seen.filter(g => rects.some(r => under(g, r))).map(g => solid(g.uni)).join('').includes(want) }
}

/** Suchtreffer als Ausschnitte der Textstücke, aus denen er besteht */
export function hitRuns(items: TextItem[], hit: Hit): Run[] {
  const { owner, offset } = pageText(items), per = new Map<number, [number, number]>()
  for (let i = hit.start; i < hit.end; i++) {
    const k = owner[i]
    if (k === undefined || k < 0) continue
    const c = per.get(k)
    per.set(k, c ? [c[0], offset[i] + 1] : [offset[i], offset[i] + 1])
  }
  return [...per].map(([k, [a, b]]) => ({ it: items[k], a, b }))
}
// [/feature:pdfprotect]
