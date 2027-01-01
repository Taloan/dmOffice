// Bilder über dem Raster: zeichnen, auswählen, verschieben, Größe ändern, Zwischenablage, Ablegen von Dateien.
// Jede Änderung ist ein Einzelschritt (image), Bilddaten gehen nur beim Einfügen mit (file). Lage und Regeln: images.ts
import { Button, MenuDivider, MenuItem, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ArrowDownload20Regular, ArrowMaximize20Regular, Copy20Regular, Cut20Regular, Delete20Regular, Eraser20Regular, Image20Regular, MoreHorizontal20Regular, TextDescription20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { fmtSize } from '../api'
import { t, tError } from '../i18n'
import { askText, ContextMenu, useContextMenu } from '../shell/context'
import { useIsMobile } from '../shell/mobile'
import { MAX_SAVE } from './files.ts'
import { giveLabel, giveOut } from './giveOut'
import { clamp, colAt, type Pos, type rowLayout } from './grid.ts'
import { type ClipData, readClipboard } from './clipIn.ts'
import { drawn, type ImageFile, newFileId, type Pic, picture, pictureName, readImage, readPicHtml, sameFile, toBlob, toBytes } from './images.ts'
import { clipHtml, type PicSource, writeClip } from './picCopy'
import { type PictureFrom, StoredPicture } from './PictureSource'
import type { GridControl, State } from './TableGrid'
import type { Value } from './formula.ts'
import { fileOps, MAX_ROWS, newId, type Op, type Sheet, writeTable } from './table.ts'
import { useTones } from './tones.ts'
// [feature:tablecharts]
import { DataBarVertical20Regular } from '@fluentui/react-icons'
import { ChartFace } from './ChartView'
// [/feature:tablecharts]
// [feature:tablesmartart]
import { Organization20Regular } from '@fluentui/react-icons'
import { SmartArtView } from './SmartArtView'
// [/feature:tablesmartart]

/** Kopiertes oder ausgeschnittenes Bild; token erkennt es in der Zwischenablage wieder */
export interface PicClip { token: string; sheet: string; id: string; pic: Pic; /** fehlt bei Gezeichnetem */ file?: ImageFile; cut: boolean; /** abgelegtes PNG von Gezeichnetem */ png?: string }
/** Vorschau beim Ziehen, in der obersten Ebene des Rasters */
export interface PicMove { id: string; left: number; top: number; w: number; h: number; size: boolean }
type Corner = [-1 | 1, -1 | 1]
const CORNERS: Corner[] = [[-1, -1], [1, -1], [-1, 1], [1, 1]]
/** Kleinste Kante beim Ziehen, Abstand eines eingefügten Doppels */
const MIN = 16, STEP = 16

/** Was das Raster beisteuert, siehe useTableGrid */
interface Env {
  st: React.MutableRefObject<State>; set: (x: Partial<State>) => void; sheetNow: () => Sheet; apply: (ops: Op[], more?: Partial<State>) => void; onNote: (text: string) => void
  /** Werte des Blatts */ vals: Map<string, Value> | undefined; /** Stand eines Kontrollkästchens */ state: (p: Pic) => number
  write: boolean; frame?: object; zoom: number; view: { w: number; h: number }; grid: React.RefObject<HTMLDivElement>; touch: React.MutableRefObject<boolean>; commit: () => boolean; focusGrid: () => void
  geo: ReturnType<typeof rowLayout>; ex: number[]; nCols: number; /** fixierte Spalten und Zeilen, ihre Breite und Höhe */ fc: number; fr: number; fw: number; fh: number; rw: number; hh: number; px: (c: number) => number; py: (r: number) => number
  drag: (move: (p: Pos, e: PointerEvent, by: { x: number; y: number }) => void, done?: (ok: boolean) => void, axis?: 'both', tab?: () => void, start?: PointerEvent) => void; dragged: React.MutableRefObject<boolean>
}

export function usePics(x: Env) {
  const { st, set, sheetNow, apply, zoom, write, grid, geo, ex, nCols, fc, fr, fw, fh, rw, hh, px, py, drag, commit, focusGrid, touch, frame, onNote, dragged } = x
  const latest = useRef(x); latest.current = x
  const list = (): NonNullable<Sheet['images']> => sheetNow().images ?? {}
  const id = st.current.pic && list()[st.current.pic] ? st.current.pic : null
  /** Abstand von der Zelle: ist sie inzwischen schmaler, beginnt das Bild an ihrem Rand */
  const inner = (p: Pic) => ({ dx: Math.min(Math.round(p.x * zoom), Math.max(0, ex[Math.min(p.c, nCols - 1) + 1] - ex[Math.min(p.c, nCols - 1)] - 1)), dy: Math.min(Math.round(p.y * zoom), Math.max(0, geo.height(p.r) - 1)) })
  const size = (p: Pic) => ({ w: Math.max(1, Math.round(p.w * zoom)), h: Math.max(1, Math.round(p.h * zoom)) })
  /** In Blattkoordinaten */
  const rect = (p: Pic) => { const d = inner(p); return { left: ex[Math.min(p.c, nCols)] + d.dx, top: geo.top(p.r) + d.dy, ...size(p) } }
  /** In der obersten Ebene; an fixierten Zellen rollt das Bild nicht mit */
  const above = (p: Pic) => { const d = inner(p); return { left: px(p.c) + d.dx, top: py(p.r) + d.dy, ...size(p) } }
  const anchor = (left: number, top: number): Pick<Pic, 'r' | 'c' | 'x' | 'y'> => {
    const r = clamp(geo.rowAt(Math.max(0, top)), 0, MAX_ROWS - 1), c = colAt(Math.max(0, left), ex)
    return { r, c, x: Math.max(0, Math.round((left - ex[c]) / zoom)), y: Math.max(0, Math.round((top - geo.top(r)) / zoom)) }
  }
  /** Oberste Ebene → Blatt. fixed: Das Bild gehört danach zu den fixierten Spalten und Zeilen, über denen es liegt */
  const landing = (left: number, top: number, fixed: { x: boolean; y: boolean }) => { const g = grid.current!; return anchor(fixed.x ? clamp(left - g.scrollLeft, 0, Math.max(0, fw - 1)) : left, fixed.y ? clamp(top - g.scrollTop, 0, Math.max(0, fh - 1)) : top) }
  const overFixed = (clientX: number, clientY: number) => { const r = grid.current!.getBoundingClientRect(); return { x: fc > 0 && clientX - r.left - rw < fw, y: fr > 0 && clientY - r.top - hh < fh } }

  // ---------------- Bilddaten anzeigen ----------------

  const urls = useRef(new Map<string, { data: string; url: string }>()), alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; const m = urls.current; setTimeout(() => { if (!alive.current) { for (const u of m.values()) URL.revokeObjectURL(u.url); m.clear() } }) } }, [])
  /** null: noch unterwegs, undefined: fehlt */
  const url = (file: string): string | null | undefined => {
    const f = st.current.table.files?.[file], old = urls.current.get(file)
    if (!f) return undefined
    if (f.size) return null
    if (old?.data === f.data) return old.url
    if (old) URL.revokeObjectURL(old.url)
    const u = URL.createObjectURL(toBlob(f)); urls.current.set(file, { data: f.data, url: u })
    return u
  }

  // ---------------- Auswählen, Verschieben, Größe ----------------

  const change = (one: string, c: Partial<Record<keyof Pic, unknown>>) => { if (list()[one]) apply([{ t: 'image', s: sheetNow().id, c: { [one]: c } } as Op], { pic: one }) }
  const pick = (one: string) => { commit(); set({ pic: one }); focusGrid() }
  const start = (one: string, e: React.PointerEvent, corner?: Corner) => {
    const p = list()[one]
    if (!p || !write) return
    const from = above(p), ratio = from.w / from.h, here = sheetNow().id, g = grid.current!
    let last: PicMove | null = null, fixed = { x: p.c < fc, y: p.r < fr }
    drag((_, ev, by) => {
      if (!dragged.current) return
      if (!corner) {
        // by enthält das Rollen: In der obersten Ebene bleibt das Bild so unter dem Zeiger, auch über fixierten Spalten und Zeilen
        fixed = pics.current.overFixed(ev.clientX, ev.clientY)
        last = { id: one, w: from.w, h: from.h, size: false, left: Math.max(fixed.x ? g.scrollLeft : 0, from.left + by.x), top: Math.max(fixed.y ? g.scrollTop : 0, from.top + by.y) }
      } else {
        // Gezeichnetes ordnet sich neu an: Breite und Höhe frei, Bilder behalten ihr Seitenverhältnis
        const [cx, cy] = corner, free = drawn(p), w = free ? clamp(from.w + cx * by.x, MIN, cx < 0 ? from.w + from.left : 8000 * zoom) : clamp(Math.max(from.w + cx * by.x, (from.h + cy * by.y) * ratio), Math.max(MIN, MIN * ratio), Math.min(cx < 0 ? from.w + from.left : 8000 * zoom, (cy < 0 ? from.h + from.top : 8000 * zoom) * ratio))
        const h = free ? clamp(from.h + cy * by.y, MIN, cy < 0 ? from.h + from.top : 8000 * zoom) : w / ratio
        last = { id: one, w: Math.round(w), h: Math.round(h), size: true, left: cx < 0 ? from.left + from.w - Math.round(w) : from.left, top: cy < 0 ? from.top + from.h - Math.round(h) : from.top }
      }
      set({ picMove: last })
    }, ok => {
      set({ picMove: null })
      if (!ok || !last || sheetNow().id !== here) return
      const now = latest.current, to = corner && corner[0] > 0 && corner[1] > 0 ? {} : pics.current.landing(last.left, last.top, fixed)
      change(one, { ...to, ...(corner ? { w: Math.max(1, Math.round(last.w / now.zoom)), h: Math.max(1, Math.round(last.h / now.zoom)) } : {}) })
    }, 'both', undefined, e.nativeEvent)
  }
  const nudge = (dx: number, dy: number) => { if (!id || !write) return; const r = rect(list()[id]); change(id, anchor(Math.max(0, r.left + dx * zoom), Math.max(0, r.top + dy * zoom))) }
  const remove = (one = id) => { if (one && write && list()[one]) apply([{ t: 'image', s: sheetNow().id, c: { [one]: null } }], { pic: null }) }
  /** Zum nächsten Bild des Blatts */
  const next = (by: 1 | -1) => { const l = Object.entries(list()).sort(([, a], [, b]) => a.r - b.r || a.c - b.c).map(([k]) => k), i = l.indexOf(id ?? ''); if (l.length) set({ pic: l[(i + by + l.length) % l.length] }) }
  /** Größe der Bilddatei, beim Ausschnitt der sichtbare Teil */
  const original = (one: string) => {
    const p = list()[one], f = p && !drawn(p) && st.current.table.files?.[p.f], n = f && picture(toBytes(f))
    if (n) change(one, { w: Math.max(1, Math.round(n.w * (1 - (p.crop ? p.crop[0] + p.crop[2] : 0)))), h: Math.max(1, Math.round(n.h * (1 - (p.crop ? p.crop[1] + p.crop[3] : 0)))) })
  }
  const describe = async (one: string) => { const alt = await askText(t('Bildbeschreibung'), list()[one]?.alt ?? '', t('Beschreibung')); if (alt) change(one, { alt: alt.slice(0, 1000) }); setTimeout(focusGrid) }
  const download = (one: string) => { const p = list()[one], f = p && !drawn(p) ? st.current.table.files?.[p.f] : undefined; if (f) void giveOut(toBlob(f), pictureName(f)).catch(e => onNote(tError((e as Error)?.message || String(e)))) }

  // ---------------- Einfügen ----------------

  const picker = useRef<HTMLInputElement>(null), [stored, setStored] = useState(false)
  /** Knopf „Bild“: Datei vom Gerät oder aus der Ablage */
  const choose = (from: PictureFrom) => { if (from === 'files') setStored(true); else picker.current?.click() }
  /** spot: Stelle auf dem Blatt, sonst die aktive Zelle. want: Größe, wenn sie bekannt ist */
  const add = async (files: File[], spot?: Pick<Pic, 'r' | 'c' | 'x' | 'y'>, want?: { w?: number; h?: number }) => {
    if (!write || frame || !files.length) return
    const sheet = sheetNow().id, cell = st.current.sel.a, done: { f: ImageFile; w: number; h: number }[] = []
    let used = new TextEncoder().encode(writeTable(st.current.table)).length, full = false
    for (const file of files) {
      const f = file.type === 'image/svg+xml' ? null : await readImage(file), p = f && picture(toBytes(f))
      if (!f || !p) { onNote(t('„{name}“ kann nicht als Bild eingefügt werden.', { name: file.name || t('Bild') })); continue }
      used += f.data.length + 400
      if (used > MAX_SAVE) { full = true; break }
      done.push({ f, w: p.w, h: p.h })
    }
    const now = latest.current, v = now.view, table = st.current.table
    if (full) onNote(t('Das Bild passt nicht mehr in die Tabelle. Möglich sind insgesamt {max}.', { max: fmtSize(MAX_SAVE) }))
    if (!grid.current || !done.length || !now.write || !table.sheets.some(s => s.id === sheet)) return
    const c: Record<string, Pic> = {}, data: Op[] = [], at0 = spot ?? { r: cell.row, c: cell.col, x: 0, y: 0 }
    let last = '', known = { ...table.files }
    for (const [i, { f, w, h }] of done.entries()) {
      // Höchstens so groß, dass das Bild gut in das Fenster passt
      const k = want?.w && want.h ? 1 : Math.min(1, Math.max(80, (v.w - rw - fw) * .7 / zoom) / w, Math.max(80, (v.h - hh - fh) * .7 / zoom) / h), file = sameFile(known, f) ?? newFileId()
      if (!known[file]) { known = { ...known, [file]: f }; data.push(...fileOps(known, [file])) }
      c[last = 'p' + newId()] = { f: file, ...at0, x: at0.x + i * STEP, y: at0.y + i * STEP, w: Math.max(1, want?.w && want.h ? want.w : Math.round(w * k)), h: Math.max(1, want?.w && want.h ? want.h : Math.round(h * k)) }
    }
    apply([{ t: 'image', s: sheet, c }, ...data], sheetNow().id === sheet ? { pic: last } : {})
    setTimeout(focusGrid)
  }

  // ---------------- Zwischenablage ----------------

  const copy = (cut: boolean): PicClip | null => {
    const p = id && list()[id], f = p && !drawn(p) ? st.current.table.files?.[p.f] : undefined
    if (!p || !drawn(p) && (!f || f.size)) return null
    const clip = { token: newId(), sheet: sheetNow().id, id, pic: p, ...(f ? { file: f } : {}), cut: cut && write }
    set({ picClip: clip, clip: null, pic: id })
    return clip
  }
  const sourceOf = (c: PicClip): PicSource => { const now = latest.current; return { pic: c.pic, file: c.file, token: c.token, sheet: now.sheetNow(), vals: now.vals, theme: st.current.table.keep?.th, state: now.state(c.pic) } }
  const html = (c: PicClip) => clipHtml(sourceOf(c))
  /** Fertiges Bild für andere Dateien und Programme nachreichen: Es entsteht erst nach dem Kopieren */
  const send = (c: PicClip) => {
    const still = () => st.current.picClip === c
    void writeClip(sourceOf(c), still).then(data => { if (data) c.png = data }, () => { if (still()) onNote(t('Kopiert, aber nicht als Bild: Der Browser gibt die Zwischenablage nicht ganz frei. Außerhalb dieser Tabelle kommt es vielleicht nicht an.')) })
  }
  const pasteOwn = (clip: PicClip) => {
    if (!write || frame) return
    const s = sheetNow(), tab = st.current.table, from = tab.sheets.find(y => y.id === clip.sheet)?.images?.[clip.id], beside = id && list()[id], cell = st.current.sel.a
    const spot = beside ? anchor(rect(beside).left + STEP * zoom, rect(beside).top + STEP * zoom) : { r: cell.row, c: cell.col, x: 0, y: 0 }
    if (clip.cut && from) {
      const to = beside ? { r: beside.r, c: beside.c, x: beside.x, y: beside.y } : spot
      if (clip.sheet === s.id) apply([{ t: 'image', s: s.id, c: { [clip.id]: to } }], { picClip: null, pic: clip.id })
      else { const one = 'p' + newId(); apply([{ t: 'image', s: s.id, c: { [one]: { ...from, ...to } } }, { t: 'image', s: clip.sheet, c: { [clip.id]: null } }], { picClip: null, pic: one }) }
      return
    }
    if (!clip.file) { const one = 'p' + newId(); apply([{ t: 'image', s: s.id, c: { [one]: { ...clip.pic, ...spot } } }], { pic: one, ...(clip.cut ? { picClip: null } : {}) }); return }
    const file = sameFile(tab.files, clip.file) ?? newFileId(), one = 'p' + newId()
    if (!tab.files?.[file] && new TextEncoder().encode(writeTable(tab)).length + clip.file.data.length > MAX_SAVE) { onNote(t('Das Bild passt nicht mehr in die Tabelle. Möglich sind insgesamt {max}.', { max: fmtSize(MAX_SAVE) })); return }
    apply([{ t: 'image', s: s.id, c: { [one]: { ...clip.pic, f: file, ...spot } } }, ...(tab.files?.[file] ? [] : fileOps({ [file]: clip.file }, [file]))], { pic: one, ...(clip.cut ? { picClip: null } : {}) })
  }
  const isOwn = (x: { token?: string; file: ImageFile | null }) => { const c = st.current.picClip; return !!c && (x.token === c.token || !x.token && !!(c.file?.data ?? c.png) && x.file?.data === (c.file?.data ?? c.png)) }
  /** Über einen Knopf: Der Browser gibt die Zwischenablage nur nach Zustimmung und mit HTTPS heraus. done: ein Bild eingefügt, sonst stehen Text und HTML in data */
  const pasteRead = async (): Promise<{ done: boolean; data: ClipData | null }> => {
    if (frame || !navigator.clipboard?.read) return { done: false, data: null }
    const d = new DataTransfer(), x = await readClipboard(navigator.clipboard)
    d.setData('text/plain', x.text); d.setData('text/html', x.html)
    for (const f of x.files) d.items.add(new File([f.blob], '', { type: f.type }))
    return { done: paste(d), data: x }
  }
  /** Bild aus der Zwischenablage einfügen; false: Es ist keines, oder es sind Zellen und Text */
  const paste = (d: DataTransfer): boolean => {
    if (frame || st.current.edit || d.getData('text/plain').trim()) return false
    const html = d.getData('text/html'), own = readPicHtml(html), files = [...d.files].filter(f => f.type.startsWith('image/'))
    if (st.current.picClip && own && isOwn(own)) { pasteOwn(st.current.picClip); return true }
    // Excel legt zu Zellen ein Bild von ihnen dazu: Zellen gehen vor
    if (own?.token && !own.file && !files.length) { onNote(t('In der Zwischenablage fehlt das Bild dazu. Außerhalb seiner Tabelle lässt sich das Kopierte so nicht einfügen.')); return true }
    if (/<table[\s>]/i.test(html) || !own?.file && !files.length) return false
    void add(own?.file ? [new File([toBlob(own.file)], '', { type: own.file.mime })] : files, undefined, own?.file ? own : undefined)
    return true
  }

  // ---------------- Dateien ablegen ----------------

  const [over, setOver] = useState(false), away = useRef(0)
  const isFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')
  const drop = frame || !write ? {} : {
    onDragOver: (e: React.DragEvent) => { if (!isFiles(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; window.clearTimeout(away.current); away.current = window.setTimeout(() => setOver(false), 400); if (!over) setOver(true) },
    onDrop: (e: React.DragEvent) => {
      if (!isFiles(e)) return
      e.preventDefault(); e.stopPropagation(); setOver(false); commit()
      const r = grid.current!.getBoundingClientRect(), g = grid.current!
      void add([...e.dataTransfer.files], landing(Math.max(0, e.clientX - r.left - rw) + g.scrollLeft, Math.max(0, e.clientY - r.top - hh) + g.scrollTop, overFixed(e.clientX, e.clientY)))
    },
  }
  const ctx = useContextMenu<string>()
  const api = { id, list, rect, above, url, pick, start, nudge, remove, next, original, describe, download, add, copy, paste, pasteRead, pasteOwn, html, send, picker, choose, stored, closeStored: () => { setStored(false); setTimeout(focusGrid) }, say: onNote, over, drop, ctx, landing, overFixed, change, touch }
  const pics = useRef(api); pics.current = api
  return api
}
export type Pics = ReturnType<typeof usePics>

const useStyles = makeStyles({
  pic: { position: 'absolute', overflow: 'hidden', zIndex: 1, cursor: 'move', touchAction: 'auto' },
  held: { touchAction: 'none' }, faded: { opacity: .4 }, through: { pointerEvents: 'none' }, still: { cursor: 'default' },
  img: { position: 'absolute', display: 'block', maxWidth: 'none', pointerEvents: 'none' },
  wait: { position: 'absolute', inset: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', padding: '4px', textAlign: 'center', fontSize: '12px', color: '#605e5c', backgroundColor: '#f3f2f1', border: '1px dashed #8a8886', overflow: 'hidden' },
  frame: { position: 'absolute', boxSizing: 'border-box', pointerEvents: 'none', outline: `2px solid ${tokens.colorBrandBackground}`, boxShadow: '0 0 0 3px rgba(255,255,255,.75)' },
  cut: { outline: '2px dashed #605e5c' },
  // Sichtbar ist der Punkt, gefasst wird die größere Fläche darum
  knob: { position: 'absolute', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'auto', touchAction: 'none', '::after': { content: '""', width: '10px', height: '10px', boxSizing: 'border-box', borderRadius: '50%', backgroundColor: '#fff', border: `2px solid ${tokens.colorBrandBackground}`, boxShadow: '0 1px 3px rgba(0,0,0,.4)' } },
  knobTouch: { '::after': { width: '18px', height: '18px', border: `3px solid ${tokens.colorBrandBackground}` } },
  tip: { position: 'absolute', zIndex: 7, padding: '4px 10px', borderRadius: tokens.borderRadiusLarge, backgroundColor: '#242424', color: '#fff', boxShadow: '0 3px 12px rgba(0,0,0,.35)', fontSize: '13px', fontWeight: 600, lineHeight: '19px', whiteSpace: 'nowrap', pointerEvents: 'none', fontVariantNumeric: 'tabular-nums' },
  bar: { position: 'absolute', display: 'flex', gap: '2px', padding: '2px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16, colorScheme: 'normal', zIndex: 5 },
  barBtn: { minWidth: '44px', width: '44px', height: '44px' },
  drop: { position: 'absolute', inset: 0, zIndex: 8, pointerEvents: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', border: `3px dashed ${tokens.colorBrandStroke1}`, backgroundColor: 'rgba(21, 101, 192, .08)', boxSizing: 'border-box', borderRadius: tokens.borderRadiusLarge },
  dropText: { padding: '10px 18px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow16, fontSize: '15px', fontWeight: 600 },
})

/** Name für Vorlesen und Menü */
function kindName(p: Pic): string {
  if (p.ch) return p.ch.title || t('Diagramm') // [feature:tablecharts]
  if (p.sa) return t('SmartArt') // [feature:tablesmartart]
  return t('Bild')
}
function removeName(p: Pic | null | undefined | '' | 0): string {
  if (p && p.ch) return t('Diagramm löschen') // [feature:tablecharts]
  if (p && p.sa) return t('SmartArt löschen') // [feature:tablesmartart]
  return t('Bild löschen')
}

/** Inhalt eines Bilds samt Ausschnitt; Gezeichnetes in der Größe w × h bei Zoom zoom */
function Face({ p, url, w, h, g }: { p: Pic; url: string | null | undefined; w: number; h: number; g: GridControl }) {
  const s = useStyles(), [l, t0, r, b] = p.crop ?? [0, 0, 0, 0], W = w / (1 - l - r), H = h / (1 - t0 - b)
  // [feature:tablecharts]
  if (p.ch) return <ChartFace chart={p.ch} sheet={g.sheet} vals={g.vals} w={Math.max(1, w / g.zoom)} h={Math.max(1, h / g.zoom)} scale={g.zoom} />
  // [/feature:tablecharts]
  // [feature:tablesmartart]
  if (p.sa) return <SmartArtView sa={p.sa} w={Math.max(1, w / g.zoom)} h={Math.max(1, h / g.zoom)} scale={g.zoom} />
  // [/feature:tablesmartart]
  return url ? <img className={s.img} src={url} alt="" draggable={false} style={{ width: W, height: H, left: -l * W, top: -t0 * H }} />
    : <div className={s.wait}><Image20Regular />{w > 110 && h > 60 && (url === null ? t('Bild wird übertragen …') : t('Bild fehlt'))}</div>
}

/** Bilder in einem Ausschnitt des Blatts (r0 bis r1, c0 bis c1), in Blattkoordinaten */
export function PicLayer({ g, r0, r1, c0, c1, through }: { g: GridControl; r0: number; r1: number; c0: number; c1: number; through: boolean }) {
  const s = useStyles(), { pics, geo, ex, st, write, touch } = g, { picMove, picClip } = st.current, x0 = ex[c0], x1 = ex[c1 + 1], y0 = geo.top(r0), y1 = geo.top(r1 + 1)
  return <>{Object.entries(pics.list()).map(([id, p]) => {
    const r = pics.rect(p), on = pics.id === id, alt = p.alt || kindName(p)
    if (r.left > x1 || r.left + r.w < x0 || r.top > y1 || r.top + r.h < y0) return null
    return <div key={id} data-pic={id} role="img" aria-label={alt} title={p.alt} className={mergeClasses(s.pic, on && write && s.held, !write && s.still, (picMove?.id === id || picClip?.cut && picClip.id === id) && s.faded, through && s.through)} style={{ left: r.left, top: r.top, width: r.w, height: r.h }}
      onPointerDown={e => { if (e.button !== 0) return; e.stopPropagation(); const finger = e.pointerType === 'touch'; if (!finger) pics.pick(id); if (!finger || on) pics.start(id, e) }}
      onClick={e => { e.stopPropagation(); if (touch.current && !on) pics.pick(id) }} onDoubleClick={e => { e.stopPropagation(); if (drawn(p)) g.editDrawn(id) }} onContextMenu={e => { pics.pick(id); pics.ctx.open(e, id) }}>
      <Face p={p} url={drawn(p) ? undefined : pics.url(p.f)} w={r.w} h={r.h} g={g} />
    </div>
  })}</>
}

/** Rahmen, Griffe und Vorschau des ausgewählten Bilds, in der obersten Ebene */
export function PicFrame({ g }: { g: GridControl }) {
  const s = useStyles(), tone = useTones(), { pics, st, write, view, rw, hh, fc, fr, touch, zoom } = g, p = pics.id && pics.list()[pics.id], move = st.current.picMove, finger = touch.current
  if (!p || !pics.id) return null
  const id = pics.id, box = move ?? pics.above(p), deep = { zIndex: move || p.r < fr || p.c < fc ? 5 : 2 }, hit = finger ? 44 : 18
  // Mit dem Finger liegt die Greiffläche mehr außen: Auch ein kleines Bild lässt sich noch verschieben
  const out = finger ? 14 : 0, label = `${Math.round(box.w / zoom)} × ${Math.round(box.h / zoom)}`
  const barTop = box.top - 76 >= view.top ? box.top - 76 : Math.min(box.top + box.h + 28, view.top + view.h - hh - 54)
  return <>
    {move && <div className={s.pic} style={{ left: box.left, top: box.top, width: box.w, height: box.h, ...deep, pointerEvents: 'none', opacity: .85 }}><Face p={p} url={drawn(p) ? undefined : pics.url(p.f)} w={box.w} h={box.h} g={g} /></div>}
    <div data-picframe="" className={mergeClasses(s.frame, st.current.picClip?.cut && st.current.picClip.id === id && s.cut)} style={{ left: box.left, top: box.top, width: box.w, height: box.h, ...deep }}>
      {write && CORNERS.map(c => <div key={c.join()} data-knob={c.join()} className={mergeClasses(s.knob, finger && s.knobTouch)} title={t('Größe ändern')} style={{ width: hit, height: hit, left: (c[0] < 0 ? -out : box.w + out) - hit / 2, top: (c[1] < 0 ? -out : box.h + out) - hit / 2, cursor: c[0] === c[1] ? 'nwse-resize' : 'nesw-resize' }}
        onPointerDown={e => { if (e.button === 0) { e.stopPropagation(); pics.start(id, e, c) } }} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} />)}
    </div>
    {move?.size && <div data-tip="" className={s.tip} style={{ left: clamp(box.left + box.w + 10, view.left + 4, view.left + view.w - rw - 110), top: clamp(box.top + box.h - 12, view.top + 4, view.top + view.h - hh - 34) }}>{label}</div>}
    {finger && write && !move && <div className={s.bar} data-picbar="" style={{ left: clamp(box.left, view.left + 4, Math.max(view.left + 4, view.left + view.w - rw - 194)), top: Math.max(view.top + 4, barTop) }} onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
      {([[t('Ausschneiden'), <Cut20Regular style={{ color: tone.clip }} />, () => g.copyButton(true)], [t('Kopieren'), <Copy20Regular style={{ color: tone.clip }} />, () => g.copyButton(false)], [removeName(p), <Delete20Regular style={{ color: tone.remove }} />, () => pics.remove()]] as [string, JSX.Element, () => void][])
        .map(([name, icon, run]) => <Button key={name} appearance="subtle" className={s.barBtn} icon={icon} aria-label={name} title={name} onMouseDown={e => e.preventDefault()} onClick={run} />)}
      <Button appearance="subtle" className={s.barBtn} icon={<MoreHorizontal20Regular />} aria-label={t('Weitere Möglichkeiten')} title={t('Weitere Möglichkeiten')} onMouseDown={e => e.preventDefault()} onClick={e => pics.ctx.open(e, id)} />
    </div>}
  </>
}

/** Kontextmenü eines Bilds, Dateiauswahl und Hinweis beim Ablegen */
export function PicExtras({ g }: { g: GridControl }) {
  const s = useStyles(), tone = useTones(), mobile = useIsMobile(), { pics, write } = g, id = pics.ctx.ctx?.data, p = id && pics.list()[id], key = (x: string) => mobile ? undefined : x
  return <>
    {pics.over && <div className={s.drop}><div className={s.dropText}>{t('Bild in die Tabelle einfügen')}</div></div>}
    <input ref={pics.picker} type="file" accept="image/*" multiple hidden onChange={e => { const list = [...e.target.files ?? []]; e.target.value = ''; void pics.add(list) }} />
    {pics.stored && <StoredPicture onPick={f => void pics.add([f])} say={pics.say} onClose={pics.closeStored} />}
    <ContextMenu at={pics.ctx.ctx?.at} onClose={pics.ctx.close}>
      {write && <MenuItem icon={<Cut20Regular style={{ color: tone.clip }} />} secondaryContent={key(t('Strg+X'))} onClick={() => g.copyButton(true)}>{t('Ausschneiden')}</MenuItem>}
      <MenuItem icon={<Copy20Regular style={{ color: tone.clip }} />} secondaryContent={key(t('Strg+C'))} onClick={() => g.copyButton(false)}>{t('Kopieren')}</MenuItem>
      {!(p && drawn(p)) && <MenuItem icon={<ArrowDownload20Regular />} onClick={() => id && pics.download(id)}>{giveLabel(t('Bild herunterladen'), t('Bild speichern'))}</MenuItem>}
      {write && <><MenuDivider />
        {/* [feature:tablecharts] */}
        {p && p.ch && <MenuItem icon={<DataBarVertical20Regular style={{ color: tone.insert }} />} onClick={() => id && g.editDrawn(id)}>{t('Diagramm bearbeiten …')}</MenuItem>}
        {/* [/feature:tablecharts] */}
        {/* [feature:tablesmartart] */}
        {p && p.sa && <MenuItem icon={<Organization20Regular style={{ color: tone.insert }} />} onClick={() => id && g.editDrawn(id)}>{t('SmartArt bearbeiten …')}</MenuItem>}
        {/* [/feature:tablesmartart] */}
        {!(p && drawn(p)) && <>
          <MenuItem icon={<ArrowMaximize20Regular style={{ color: tone.insert }} />} onClick={() => id && pics.original(id)}>{t('Originalgröße')}</MenuItem>
          <MenuItem icon={<TextDescription20Regular style={{ color: tone.color }} />} onClick={() => id && void pics.describe(id)}>{t('Bildbeschreibung …')}</MenuItem>
          {p && p.alt && <MenuItem icon={<Eraser20Regular />} onClick={() => id && pics.change(id, { alt: null })}>{t('Bildbeschreibung entfernen')}</MenuItem>}
        </>}
        <MenuDivider />
        <MenuItem icon={<Delete20Regular style={{ color: tone.remove }} />} secondaryContent={key(t('Entf'))} onClick={() => id && pics.remove(id)}>{removeName(p)}</MenuItem></>}
    </ContextMenu>
  </>
}
