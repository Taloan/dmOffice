// [feature:pdfannot2]
// PDF-Editor: weitere Anmerkungen und Objekte (Formen, Stempel, Bilder/Unterschriften), Radiergummi, Geometrie. Reine Logik ohne Browser:
// write2.ts schreibt sie in die Datei, ShapesView.tsx zeigt sie an.
import type { Annot, Rect } from './model.ts'

export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'polygon'
interface Base { id: string; page: string; color: string; at?: number }
/** Form als echte PDF-Anmerkung (Line, Square, Circle, Polygon). pts: Linie/Pfeil und Rechteck/Ellipse = zwei Punkte (x1,y1,x2,y2), Polygon = alle Ecken */
export interface ShapeAnnot extends Base { kind: 'shape'; shape: ShapeKind; pts: number[]; width: number; fill?: string | null }
/** Bild oder Unterschrift: kommt beim Speichern als Bild in den Seiteninhalt (keine Anmerkung) */
export interface PicAnnot extends Base { kind: 'image'; role: 'image' | 'sign'; rect: Rect; data: string }
/** Stempel als Stamp-Anmerkung: fester Text (label) oder eigenes Bild */
export interface StampAnnot extends Base { kind: 'stamp'; rect: Rect; label: string; image?: string }
export type ExtraAnnot = ShapeAnnot | PicAnnot | StampAnnot

export const isExtra = (a: { kind: string }): a is ExtraAnnot => a.kind === 'shape' || a.kind === 'image' || a.kind === 'stamp'
export type ExtraTool = 'line' | 'arrow' | 'rect' | 'ellipse' | 'polygon' | 'eraser' | 'typewriter' | 'place'
export const EXTRA_TOOLS: string[] = ['line', 'arrow', 'rect', 'ellipse', 'polygon', 'eraser', 'typewriter', 'place']
export const SHAPE_TOOLS: ShapeKind[] = ['line', 'arrow', 'rect', 'ellipse', 'polygon']
export const isExtraTool = (k: string): k is ExtraTool => EXTRA_TOOLS.includes(k)

/** Was ein Klick auf die Seite ablegt (Werkzeug „place“) */
export type Pending =
  | { kind: 'stamp'; label: string; color: string; image?: undefined }
  | { kind: 'stamp'; label: string; color: string; image: string; ratio: number }
  | { kind: 'image'; role: 'image' | 'sign'; data: string; ratio: number; color?: undefined }

export const STAMPS: { id: string; color: string }[] = [
  { id: 'approved', color: '#1b7f3a' }, { id: 'draft', color: '#1e60b4' }, { id: 'confidential', color: '#c62828' }, { id: 'done', color: '#1b7f3a' },
]

// ---------------------------------------------------------------- Geometrie
export const normRect = (x1: number, y1: number, x2: number, y2: number): Rect => ({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) })
/** Länge und Breite der Pfeilspitze */
export const headOf = (width: number) => Math.max(8, width * 4)

/** Eckpunkte der Pfeilspitze (Spitze, links, rechts) am Ende (x2,y2) der Linie */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, width: number): [number, number][] {
  const len = headOf(width), ang = Math.atan2(y2 - y1, x2 - x1), spread = Math.PI / 7
  return [[x2, y2], [x2 - len * Math.cos(ang - spread), y2 - len * Math.sin(ang - spread)], [x2 - len * Math.cos(ang + spread), y2 - len * Math.sin(ang + spread)]]
}

/** Umgebendes Rechteck (mit Rand für Linienbreite und Pfeilspitze) */
export function shapeBounds(a: ShapeAnnot): Rect {
  const p = a.pts, pad = Math.max(a.width / 2, 0.5) + (a.shape === 'arrow' ? headOf(a.width) : 0)
  const xs = p.filter((_, i) => i % 2 === 0), ys = p.filter((_, i) => i % 2 === 1)
  const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys)
  return { x: x1 - pad, y: y1 - pad, w: x2 - x1 + 2 * pad, h: y2 - y1 + 2 * pad }
}
export function extraBounds(a: ExtraAnnot): Rect {
  if (a.kind === 'shape') return shapeBounds(a)
  return a.rect
}

const f = (n: number) => String(Math.round(n * 100) / 100)
const KAPPA = 0.5522847498

/** Zeichenbefehle einer Form (ohne Farbwahl der Füllung, dafür mit Strich- und Füllfarbe in 0..1) */
export function shapeContent(a: ShapeAnnot, stroke: [number, number, number], fill: [number, number, number] | null): string {
  const col = (c: number[]) => `${f(c[0])} ${f(c[1])} ${f(c[2])}`
  let s = `${col(stroke)} RG ${f(a.width)} w 1 J 1 j\n`
  const p = a.pts
  if (a.shape === 'line' || a.shape === 'arrow') {
    s += `${f(p[0])} ${f(p[1])} m ${f(p[2])} ${f(p[3])} l S\n`
    if (a.shape === 'arrow') {
      const h = arrowHead(p[0], p[1], p[2], p[3], a.width)
      s += `${col(stroke)} rg ${f(h[0][0])} ${f(h[0][1])} m ${f(h[1][0])} ${f(h[1][1])} l ${f(h[2][0])} ${f(h[2][1])} l h f\n`
    }
    return s
  }
  const paint = fill ? `${col(fill)} rg ` : ''
  const op = fill ? 'B' : 'S'
  if (a.shape === 'rect') {
    const r = normRect(p[0], p[1], p[2], p[3])
    return s + `${paint}${f(r.x)} ${f(r.y)} ${f(r.w)} ${f(r.h)} re ${op}\n`
  }
  if (a.shape === 'ellipse') {
    const r = normRect(p[0], p[1], p[2], p[3]), cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2, ry = r.h / 2, kx = rx * KAPPA, ky = ry * KAPPA
    return s + `${paint}${f(cx + rx)} ${f(cy)} m ${f(cx + rx)} ${f(cy + ky)} ${f(cx + kx)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)} c ` +
      `${f(cx - kx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + ky)} ${f(cx - rx)} ${f(cy)} c ${f(cx - rx)} ${f(cy - ky)} ${f(cx - kx)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)} c ` +
      `${f(cx + kx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - ky)} ${f(cx + rx)} ${f(cy)} c h ${op}\n`
  }
  let path = `${f(p[0])} ${f(p[1])} m `
  for (let i = 2; i + 1 < p.length; i += 2) path += `${f(p[i])} ${f(p[i + 1])} l `
  return s + `${paint}${path}h ${op}\n`
}

/** Mindestgröße einer Form, damit kein unsichtbarer Strich entsteht */
export const shapeBigEnough = (shape: ShapeKind, pts: number[]) => {
  if (shape === 'polygon') return pts.length >= 6
  return Math.hypot(pts[2] - pts[0], pts[3] - pts[1]) >= 3
}

// ---------------------------------------------------------------- Radiergummi
const distSeg = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Abstand zweier Strecken; 0, wenn sie sich kreuzen */
const segDist = (a: number[], b: number[]) => {
  const side = (p: number[], x: number, y: number) => Math.sign((p[2] - p[0]) * (y - p[1]) - (p[3] - p[1]) * (x - p[0]))
  if (side(a, b[0], b[1]) * side(a, b[2], b[3]) < 0 && side(b, a[0], a[1]) * side(b, a[2], a[3]) < 0) return 0
  return Math.min(distSeg(a[0], a[1], b[0], b[1], b[2], b[3]), distSeg(a[2], a[3], b[0], b[1], b[2], b[3]), distSeg(b[0], b[1], a[0], a[1], a[2], a[3]), distSeg(b[2], b[3], a[0], a[1], a[2], a[3]))
}

/** Zeichnet der Radiergummi mit Radius r von (x,y) nach (x2,y2) über Striche, bleiben die Teile außerhalb übrig; ein getroffener Punkt-Strich fällt ganz weg */
export function erasePaths(paths: number[][], x: number, y: number, r: number, x2 = x, y2 = y): number[][] {
  const way = [x, y, x2, y2]
  const out: number[][] = []
  for (const p of paths) {
    if (p.length <= 2) { if (distSeg(p[0], p[1], x, y, x2, y2) > r) out.push(p); continue }
    let cur: number[] = []
    const flush = () => { if (cur.length >= 4) out.push(cur); else if (cur.length === 2) out.push(cur); cur = [] }
    for (let i = 0; i + 3 < p.length; i += 2) {
      const hit = segDist(way, [p[i], p[i + 1], p[i + 2], p[i + 3]]) <= r
      if (hit) { flush(); continue }
      if (!cur.length) cur.push(p[i], p[i + 1])
      cur.push(p[i + 2], p[i + 3])
    }
    flush()
  }
  return out
}
/** Radiergummi über die Zeichnungen (Ink) einer Seite entlang einer Spur; liefert dieselbe Liste, wenn nichts getroffen wurde */
export function eraseInk(annots: Annot[], page: string, trail: number[][], r: number): Annot[] {
  let changed = false
  const out: Annot[] = []
  for (const a of annots) {
    if (a.kind !== 'ink' || a.page !== page) { out.push(a); continue }
    let paths = a.paths
    // Bei schneller Bewegung liegen die Punkte der Spur weit auseinander: Auch der Weg dazwischen radiert
    trail.forEach(([x, y], i) => { const [fx, fy] = trail[i - 1] ?? [x, y]; paths = erasePaths(paths, x, y, r, fx, fy) })
    if (paths.length === a.paths.length && paths.every((q, i) => q.length === a.paths[i].length)) { out.push(a); continue }
    changed = true
    if (paths.length) out.push({ ...a, paths })
  }
  return changed ? out : annots
}

// ---------------------------------------------------------------- Text
/** Höhe, die ein Text in einem Feld der Breite w braucht (Schätzung nach mittlerer Zeichenbreite von Helvetica) */
export function textHeight(text: string, size: number, w: number): number {
  const per = size * 0.52, maxChars = Math.max(1, Math.floor((w - 4) / per))
  let lines = 0
  for (const para of text.split(/\r?\n/)) {
    let cur = 0, n = 1
    for (const word of para.split(' ')) {
      const l = word.length
      if (cur && cur + 1 + l > maxChars) { n++; cur = l } else cur += (cur ? 1 : 0) + l
    }
    lines += n
  }
  return lines * size * 1.2 + 4
}
/** Feld, das für den Text mindestens hoch genug ist (nie kleiner als vorher) */
export const growRect = (r: Rect, text: string, size: number): Rect => {
  const need = textHeight(text, size, r.w)
  return need > r.h ? { x: r.x, y: r.y + r.h - need, w: r.w, h: need } : r
}

// ---------------------------------------------------------------- Bilder
/** Bytes und Art aus einer data:-Adresse; null bei etwas anderem als PNG/JPEG */
export function decodeImage(url: string): { mime: 'image/png' | 'image/jpeg'; bytes: Uint8Array } | null {
  const m = /^data:(image\/png|image\/jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(url)
  if (!m) return null
  const bin = atob(m[2]), bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return { mime: m[1] as 'image/png' | 'image/jpeg', bytes }
}
/** Größe eines Bildes bei Platzierung: Breite in Punkt, Höhe nach Seitenverhältnis */
export const placeRect = (x: number, y: number, ratio: number, width: number): Rect => ({ x: x - width / 2, y: y - (width / ratio) / 2, w: width, h: width / ratio })
// [/feature:pdfannot2]
