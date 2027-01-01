// [feature:pdfedit]
// PDF-Editor: eine Seite mit Zeichnung, Textebene (markieren, kopieren), Anmerkungen, Formularfeldern und Suchtreffern.
// Gezeichnet wird erst, wenn die Seite nah am sichtbaren Bereich liegt; weit entfernte Seiten geben ihr Bild wieder frei.
import { tokens } from '@fluentui/react-components'
import { Delete20Regular } from '@fluentui/react-icons'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import { type Existing, existingOf, pdfjs, type PDFDocumentProxy, type PDFPageProxy, type Widget, widgetsOf } from './engine'
import { type Annot, boundsOf, editorKey, fieldBox, type Hit, mergeRects, PALETTE, type PageRef, type Rect } from './model.ts'
import { ExtraOverlay, ExtraProps, ExtraShape, Handles } from './ShapesView.tsx' // [feature:pdfannot2]
import { type ExtraTool, isExtra, isExtraTool, type Pending } from './shapes.ts' // [feature:pdfannot2]
import { LinkLayer } from './Sidebar.tsx' // [feature:pdfview]
import { type Link, pdfLinksOf } from './engine' // [feature:pdfview]
import type { Run } from './redactMarks.ts' // [feature:pdfprotect]
import { type TextItem, textItem } from './model.ts' // [feature:pdfprotect]

// [feature:pdfannot2]
export type Tool = 'select' | 'highlight' | 'underline' | 'strike' | 'note' | 'ink' | 'text' | ExtraTool
  | 'redactText' | 'redactArea' // [feature:pdfprotect]
// [feature:pdfannot2:else]
// export type Tool = 'select' | 'highlight' | 'underline' | 'strike' | 'note' | 'ink' | 'text'
// [/feature:pdfannot2]
export type NewAnnot = Annot extends infer A ? A extends Annot ? Omit<A, 'id' | 'page'> : never : never
export type Pick = { kind: 'mine'; id: string } | { kind: 'file'; id: string; page: number }
type Viewport = ReturnType<PDFPageProxy['getViewport']>

/** Größe einer Seite in Punkt, gedreht wie angezeigt */
export interface Dim { w: number; h: number }
export const turned = (d: Dim, rot: number): Dim => rot % 180 ? { w: d.h, h: d.w } : d

// Viewport je Seitenelement, damit Auswahl und Mausposition in PDF-Koordinaten umgerechnet werden können
const viewports = new WeakMap<Element, Viewport>()

/** Markierter Text als Rechtecke je Seite (PDF-Koordinaten), für Hervorheben, Unterstreichen, Durchstreichen */
export function selectionMarks(root: HTMLElement): { page: string; rects: Rect[] }[] {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return []
  const range = sel.getRangeAt(0), out: { page: string; rects: Rect[] }[] = []
  root.querySelectorAll<HTMLElement>('[data-page]').forEach(el => {
    const vp = viewports.get(el), layer = el.querySelector('.pdfText')
    if (!vp || !layer || !range.intersectsNode(layer)) return
    const box = el.getBoundingClientRect(), rects: Rect[] = []
    layer.querySelectorAll('span').forEach(span => {
      if (!range.intersectsNode(span)) return
      const r2 = document.createRange()
      r2.selectNodeContents(span)
      if (range.compareBoundaryPoints(Range.START_TO_START, r2) > 0) r2.setStart(range.startContainer, range.startOffset)
      if (range.compareBoundaryPoints(Range.END_TO_END, r2) < 0) r2.setEnd(range.endContainer, range.endOffset)
      for (const c of Array.from(r2.getClientRects())) {
        if (c.width < 0.5 || c.height < 0.5) continue
        const [x1, y1] = vp.convertToPdfPoint(c.left - box.left, c.top - box.top), [x2, y2] = vp.convertToPdfPoint(c.right - box.left, c.bottom - box.top)
        rects.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) })
      }
    })
    if (rects.length) out.push({ page: el.dataset.page!, rects: mergeRects(rects) })
  })
  return out
}

// [feature:pdfprotect]
/** Textstück zu jedem Element der Textebene: Lage und Schreibrichtung kommen aus der Datei, nicht aus der Darstellung */
const spanItem = new WeakMap<Element, TextItem>()
/** Markierter Text als Ausschnitte der Textstücke */
export function selectionRuns(root: HTMLElement): { page: string; runs: Run[] }[] {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return []
  const range = sel.getRangeAt(0), out: { page: string; runs: Run[] }[] = []
  root.querySelectorAll<HTMLElement>('[data-page]').forEach(el => {
    const layer = el.querySelector('.pdfText')
    if (!layer || !range.intersectsNode(layer)) return
    const runs: Run[] = []
    layer.querySelectorAll('span').forEach(span => {
      const node = span.firstChild, it = spanItem.get(span)
      if (!it || !(node instanceof Text) || !range.intersectsNode(node)) return
      const str = node.data, a = range.startContainer === node ? range.startOffset : 0, b = range.endContainer === node ? range.endOffset : str.length
      if (b > a) runs.push({ it, a, b })
    })
    if (runs.length) out.push({ page: el.dataset.page!, runs })
  })
  return out
}
// [/feature:pdfprotect]

export const PDF_CSS = `
.pdfPage{position:relative;background:#fff;color-scheme:light;box-shadow:0 1px 6px rgba(0,0,0,.35);margin:0 auto 12px;flex-shrink:0}
.pdfPage canvas{position:absolute;inset:0;width:100%;height:100%}
.pdfText{--scale-round-x:1px;--scale-round-y:1px;position:absolute;inset:0;overflow:clip;opacity:1;line-height:1;text-size-adjust:none;forced-color-adjust:none;transform-origin:0 0;z-index:4}
.pdfText :is(span,br){color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0 0}
.pdfText .markedContent{top:0;height:0}
.pdfText ::selection{background:rgba(0,90,200,.35)}
.pdfText br::selection{background:transparent}
.pdfText .endOfContent{display:block;position:absolute;inset:100% 0 0;z-index:0;cursor:default;user-select:none}
.pdfText.off{pointer-events:none}
.pdfText[data-main-rotation="90"]{transform:rotate(90deg) translateY(-100%)}
.pdfText[data-main-rotation="180"]{transform:rotate(180deg) translate(-100%,-100%)}
.pdfText[data-main-rotation="270"]{transform:rotate(270deg) translateX(-100%)}
.pdfPage .pdfW{position:absolute;box-sizing:border-box;margin:0;padding:0 2px;border:1px solid rgba(0,90,200,.45);background:rgba(120,170,255,.18);font-family:Helvetica,Arial,sans-serif;color:#000;z-index:6}
.pdfPage .pdfW:focus{outline:2px solid #0f6cbd;background:rgba(255,255,255,.92)}
.pdfPage .pdfW:disabled{background:#f1f1f1;border-color:rgba(0,0,0,.2)}
.pdfPage textarea.pdfW{resize:none;padding:2px;line-height:1.15}
.pdfPage input[type=checkbox].pdfW,.pdfPage input[type=radio].pdfW{padding:0;margin:0;accent-color:#0f6cbd}
`

const NONE: Annot[] = []
const cssRect = (vp: Viewport, r: Rect) => {
  const [x1, y1] = vp.convertToViewportPoint(r.x, r.y), [x2, y2] = vp.convertToViewportPoint(r.x + r.w, r.y + r.h)
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
}
const sv = (c: { left: number; top: number; width: number; height: number }) => ({ x: c.left, y: c.top, width: c.width, height: c.height })
const fromArr = (a: number[]): Rect => ({ x: Math.min(a[0], a[2]), y: Math.min(a[1], a[3]), w: Math.abs(a[2] - a[0]), h: Math.abs(a[3] - a[1]) })

export interface PageViewProps {
  r: PageRef; doc?: PDFDocumentProxy; scale: number; dim: Dim
  tool: Tool; color: string; inkWidth: number
  annots: Annot[]; forms: Record<string, string | boolean>; write: boolean
  hits: Hit[]; hitNow: Hit | null
  picked: Pick | null
  onPick: (p: Pick | null) => void
  onAdd: (page: string, a: NewAnnot) => string
  onChange: (id: string, patch: Partial<Annot>) => void
  onRemove: (p: Pick) => void
  onForm: (name: string, value: string | boolean) => void
  onMarks: () => void
  onReady?: (id: string, page: PDFPageProxy) => void
  // [feature:pdfannot2]
  fill?: string | null; pend?: Pending | null; hideAnn?: boolean
  onErase?: (page: string, trail: number[][]) => void
  // [/feature:pdfannot2]
  // [feature:pdfview]
  viewRot?: number
  onDest?: (dest: unknown) => void
  // [/feature:pdfview]
}

function PageViewBase(p: PageViewProps) {
  const { r, doc, scale, tool } = p
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), layer = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [page, setPage] = useState<PDFPageProxy | null>(null)
  const [widgets, setWidgets] = useState<Widget[]>([])
  const [existing, setExisting] = useState<Existing[]>([])
  const [draw, setDraw] = useState<{ pts: number[][]; from?: number[] } | null>(null)
  const [links, setLinks] = useState<Link[]>([]) // [feature:pdfview]
  // [feature:pdfannot2]
  const hideAnn = !!p.hideAnn
  // [feature:pdfannot2:else]
  // const hideAnn = false
  // [/feature:pdfannot2]
  // [feature:pdfview]
  const viewRot = p.viewRot ?? 0
  // [feature:pdfview:else]
  // const viewRot = 0
  // [/feature:pdfview]

  useEffect(() => {
    const el = box.current
    if (!el) return
    const io = new IntersectionObserver(es => setNear(es.some(e => e.isIntersecting)), { rootMargin: '1500px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    let alive = true
    setPage(null)
    if (!doc) return
    void doc.getPage(r.page + 1).then(pg => { if (alive) { setPage(pg); p.onReady?.(r.id, pg) } }).catch(() => undefined)
    return () => { alive = false }
  }, [doc, r.page]) // eslint-disable-line react-hooks/exhaustive-deps
  const rotation = page ? (page.rotate + r.rot + viewRot) % 360 : (r.rot + viewRot) % 360
  const viewport = useMemo(() => page?.getViewport({ scale, rotation }) ?? null, [page, scale, rotation])
  const size = viewport ? { w: viewport.width, h: viewport.height } : { w: p.dim.w * scale, h: p.dim.h * scale }
  useEffect(() => { if (box.current && viewport) viewports.set(box.current, viewport) }, [viewport])

  // Felder und vorhandene Anmerkungen der Datei
  useEffect(() => {
    let alive = true
    if (!page || !near) return
    void widgetsOf(page).then(w => { if (alive) setWidgets(w) }).catch(() => undefined)
    void existingOf(page).then(x => { if (alive) setExisting(x) }).catch(() => undefined)
    void pdfLinksOf(page).then(x => { if (alive) setLinks(x) }).catch(() => undefined) // [feature:pdfview]
    return () => { alive = false }
  }, [page, near])

  // Zeichnung
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    if (!page || !viewport || !near) { c.width = c.height = 0; return }
    const dpr = Math.min(window.devicePixelRatio || 1, 2), px = viewport.width * viewport.height * dpr * dpr, k = px > 24e6 ? Math.sqrt(24e6 / px) : 1
    const vp = page.getViewport({ scale: scale * dpr * k, rotation })
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height)
    const task = page.render({ canvas: c, viewport: vp, annotationMode: hideAnn ? pdfjs.AnnotationMode.DISABLE : r.doc === 0 && p.write ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE })
    task.promise.catch(() => undefined)
    return () => task.cancel()
  }, [page, viewport, near, scale, rotation, r.doc, p.write, hideAnn])

  // Textebene
  useEffect(() => {
    const el = layer.current
    if (!el) return
    el.replaceChildren()
    if (!page || !viewport || !near) return
    el.style.setProperty('--total-scale-factor', String(scale)); el.style.setProperty('--scale-factor', String(scale)); el.style.setProperty('--user-unit', '1')
    // Die Ebene liegt ungedreht über der Seite und wird über data-main-rotation gedreht (PDF_CSS)
    let tl: InstanceType<typeof pdfjs.TextLayer> | null = null, alive = true
    void page.getTextContent().then(async c => {
      if (!alive) return
      tl = new pdfjs.TextLayer({ textContentSource: c, container: el, viewport })
      await tl.render()
      // [feature:pdfprotect]
      const texts = c.items.filter(x => 'str' in x)
      tl.textDivs.forEach((d, i) => { const x = texts[i], it = x && 'str' in x ? textItem(x, !!c.styles[x.fontName]?.vertical) : null; if (it) spanItem.set(d, it) })
      // [/feature:pdfprotect]
    }).catch(() => undefined)
    return () => { alive = false; tl?.cancel() }
  }, [page, viewport, near, scale])

  const point = (e: { clientX: number; clientY: number }) => {
    const b = box.current!.getBoundingClientRect()
    return { px: e.clientX - b.left, py: e.clientY - b.top, pt: viewport!.convertToPdfPoint(e.clientX - b.left, e.clientY - b.top) as number[] }
  }
  const mine = hideAnn ? NONE : p.annots
  const pickAt = (x: number, y: number): Pick | null => {
    const pad = 3 / scale
    const hit = (b: Rect) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad
    for (let i = mine.length - 1; i >= 0; i--) {
      const a = mine[i]
      if (isExtra(a)) { if (hit(boundsOf(a))) return { kind: 'mine', id: a.id }; continue } // [feature:pdfannot2]
      if (a.kind === 'note' ? hit({ x: a.x, y: a.y - 20, w: 20, h: 20 }) : a.kind === 'ink' ? hit(boundsOf(a)) : a.kind === 'text' ? hit(a.rect) : a.rects.some(hit)) return { kind: 'mine', id: a.id }
    }
    if (r.doc === 0 && !hideAnn) for (const e of existing) { const b = fromArr(e.rect); if (hit(b)) return { kind: 'file', id: e.id, page: r.page } }
    return null
  }

  let markTool = tool === 'highlight' || tool === 'underline' || tool === 'strike'
  if (tool === 'redactText') markTool = true // [feature:pdfprotect]
  // [feature:pdfannot2]
  const extraTool = isExtraTool(tool)
  // [feature:pdfannot2:else]
  // const extraTool = false
  // [/feature:pdfannot2]
  let overlay = extraTool || tool === 'note' || tool === 'ink' || tool === 'text'
  if (tool === 'redactArea') overlay = true // [feature:pdfprotect]
  const onUp = (e: React.MouseEvent) => {
    if (!viewport) return
    if (markTool) { window.setTimeout(p.onMarks, 0); return }
    if (tool !== 'select') return
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed) return
    const { pt } = point(e), found = pickAt(pt[0], pt[1])
    p.onPick(found)
  }
  const down = (e: React.PointerEvent) => {
    if (!viewport || !p.write || e.button !== 0) return
    const { pt } = point(e)
    if (tool === 'note') {
      const id = p.onAdd(r.id, { kind: 'note', x: pt[0], y: pt[1], text: '', color: p.color })
      p.onPick({ kind: 'mine', id })
    } else if (tool === 'ink') { (e.currentTarget as Element).setPointerCapture(e.pointerId); setDraw({ pts: [pt] }) }
    else if (tool === 'redactArea') { (e.currentTarget as Element).setPointerCapture(e.pointerId); setDraw({ pts: [pt], from: pt }) } // [feature:pdfprotect]
    else if (tool === 'text') { (e.currentTarget as Element).setPointerCapture(e.pointerId); setDraw({ pts: [pt], from: pt }) }
  }
  const move = (e: React.PointerEvent) => {
    if (!draw || !viewport) return
    const { pt } = point(e)
    setDraw(d => d && (d.from ? { ...d, pts: [d.from, pt] } : { pts: [...d.pts, pt] }))
  }
  const up = () => {
    const d = draw
    setDraw(null)
    if (!d) return
    if (d.from) {
      const a = d.pts[0], b = d.pts[1] ?? a, small = Math.abs(b[0] - a[0]) < 12 && Math.abs(b[1] - a[1]) < 12
      // [feature:pdfprotect]
      if (tool === 'redactArea') {
        const q = fromArr([a[0], a[1], b[0], b[1]])
        if (q.w >= 2 && q.h >= 2) p.onAdd(r.id, { kind: 'redact', rects: [q], color: '#000000' })
        return
      }
      // [/feature:pdfprotect]
      const rect = small ? { x: a[0], y: a[1] - 48, w: 180, h: 48 } : fromArr([a[0], a[1], b[0], b[1]])
      const id = p.onAdd(r.id, { kind: 'text', rect, text: '', size: 12, color: p.color })
      p.onPick({ kind: 'mine', id })
    } else if (d.pts.length > 0) {
      p.onAdd(r.id, { kind: 'ink', paths: [d.pts.flat()], width: p.inkWidth, color: p.color })
    }
  }

  const picked = p.picked
  const sel = picked?.kind === 'mine' ? mine.find(a => a.id === picked.id) : undefined
  const selFile = picked?.kind === 'file' && picked.page === r.page && r.doc === 0 ? existing.find(e => e.id === picked.id) : undefined
  const outline = sel ? boundsOf(sel) : selFile ? fromArr(selFile.rect) : null
  const popAt = viewport && outline ? cssRect(viewport, outline) : null

  return (
    <div ref={box} className="pdfPage" data-page={r.id} style={{ width: size.w, height: size.h }} onMouseUp={onUp}>
      <canvas ref={canvas} />
      {viewport && near && <>
        {/* Suchtreffer */}
        {p.hits.map((h, i) => h.rects.map((q, k) => <div key={i + '-' + k} style={{ position: 'absolute', ...cssRect(viewport, q), background: h === p.hitNow ? 'rgba(255,140,0,.55)' : 'rgba(255,230,0,.45)', mixBlendMode: 'multiply', zIndex: 2, pointerEvents: 'none' }} />))}
        {/* Anmerkungen */}
        <svg width={size.w} height={size.h} style={{ position: 'absolute', inset: 0, zIndex: 3, pointerEvents: 'none' }}>
          {mine.map(a => <Shape key={a.id} a={a} vp={viewport} on={picked?.kind === 'mine' && picked.id === a.id} />)}
          {draw && !draw.from && draw.pts.length > 0 && <polyline fill="none" stroke={p.color} strokeWidth={p.inkWidth * scale} strokeLinecap="round" strokeLinejoin="round"
            points={draw.pts.map(q => viewport.convertToViewportPoint(q[0], q[1]).join(',')).join(' ')} />}
          {draw?.from && draw.pts[1] && <rect {...sv(cssRect(viewport, fromArr([draw.pts[0][0], draw.pts[0][1], draw.pts[1][0], draw.pts[1][1]])))} fill="none" stroke={p.color} strokeDasharray="4 3" />}
          {outline && <rect {...sv(cssRect(viewport, outline))} fill="none" stroke="#0f6cbd" strokeWidth={1.5} strokeDasharray="5 3" />}
        </svg>
        {mine.filter(a => a.kind === 'text').map(a => a.kind === 'text' && <div key={a.id} style={{ position: 'absolute', ...cssRect(viewport, a.rect), padding: 2 * scale, boxSizing: 'border-box', overflow: 'hidden', zIndex: 3, pointerEvents: 'none',
          color: a.color, fontFamily: 'Helvetica, Arial, sans-serif', fontSize: a.size * scale, lineHeight: 1.2, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.text}</div>)}
        <div ref={layer} className={'pdfText' + (overlay ? ' off' : '')} data-text="" />
        {/* Felder */}
        {p.write && r.doc === 0 && widgets.map(w => <Field key={w.id} w={w} vp={viewport} scale={scale} forms={p.forms} onForm={p.onForm} />)}
        {overlay && !extraTool && p.write && <div style={{ position: 'absolute', inset: 0, zIndex: 5, cursor: tool === 'note' ? 'copy' : 'crosshair', touchAction: 'none' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} />}
        {/* [feature:pdfannot2] */}
        {extraTool && p.write && <ExtraOverlay tool={tool as ExtraTool} vp={viewport} size={size} color={p.color} width={p.inkWidth} fill={p.fill ?? null} pend={p.pend ?? null}
          onAdd={a => p.onAdd(r.id, a as NewAnnot)} onErase={trail => p.onErase?.(r.id, trail)} onDone={id => { if (id && (tool === 'place' || tool === 'typewriter')) p.onPick({ kind: 'mine', id }) }} />}
        {sel && p.write && tool === 'select' && (sel.kind === 'image' || sel.kind === 'stamp' || sel.kind === 'text') &&
          <Handles rect={sel.rect} vp={viewport} keepRatio={sel.kind === 'image' || (sel.kind === 'stamp' && !!sel.image)} onChange={rect => p.onChange(sel.id, { rect })} />}
        {/* [/feature:pdfannot2] */}
        {/* [feature:pdfview] */}
        {tool === 'select' && links.length > 0 && <LinkLayer links={links.filter(l => l.url || r.doc === 0)} vp={viewport} onDest={d => p.onDest?.(d)} />}
        {/* [/feature:pdfview] */}
        {popAt && picked && (sel || selFile) && <Popover at={popAt} box={size} sel={sel} file={selFile} write={p.write}
          onChange={patch => sel && p.onChange(sel.id, patch)} onRemove={() => p.onRemove(picked)} onClose={() => p.onPick(null)} />}
      </>}
    </div>
  )
}
export const PageView = memo(PageViewBase)

function Shape({ a, vp, on }: { a: Annot; vp: Viewport; on: boolean }) {
  void on
  if (isExtra(a)) return <ExtraShape a={a} vp={vp} /> // [feature:pdfannot2]
  if (a.kind === 'highlight') return <>{a.rects.map((q, i) => <rect key={i} {...sv(cssRect(vp, q))} fill={a.color} fillOpacity={0.4} />)}</>
  if (a.kind === 'underline' || a.kind === 'strike') return <>{a.rects.map((q, i) => {
    const y = a.kind === 'underline' ? q.y + Math.max(0.8, q.h * 0.08) : q.y + q.h * 0.42
    const [x1, y1] = vp.convertToViewportPoint(q.x, y), [x2] = vp.convertToViewportPoint(q.x + q.w, y)
    return <line key={i} x1={x1} y1={y1} x2={x2} y2={y1} stroke={a.color} strokeWidth={Math.max(1, vp.scale * Math.max(0.8, q.h * 0.05))} />
  })}</>
  // [feature:pdfprotect]
  if (a.kind === 'redact') return <>{a.rects.map((q, i) => q.quad ? <polygon key={i} points={[0, 2, 4, 6].map(k => vp.convertToViewportPoint(q.quad![k], q.quad![k + 1]).join(',')).join(' ')} fill="#000" fillOpacity={0.35} stroke="#d32f2f" strokeWidth={0.75} /> : <rect key={i} {...sv(cssRect(vp, q))} fill="#000" fillOpacity={0.35} stroke="#d32f2f" strokeWidth={1.5} />)}</>
  // [/feature:pdfprotect]
  if (a.kind === 'note') {
    const c = cssRect(vp, { x: a.x, y: a.y - 20, w: 20, h: 20 })
    return <g><rect {...sv(c)} fill={a.color} stroke="#333" strokeWidth={0.8} />{[6, 10, 14].map(k => <line key={k} x1={c.left + 3 * vp.scale} x2={c.left + 17 * vp.scale} y1={c.top + c.height - k * vp.scale} y2={c.top + c.height - k * vp.scale} stroke="#333" strokeWidth={Math.max(1, vp.scale)} />)}</g>
  }
  if (a.kind === 'ink') return <>{a.paths.map((pa, i) => {
    const pts: string[] = []
    for (let k = 0; k + 1 < pa.length; k += 2) pts.push(vp.convertToViewportPoint(pa[k], pa[k + 1]).join(','))
    if (pts.length === 1) pts.push(pts[0])
    return <polyline key={i} points={pts.join(' ')} fill="none" stroke={a.color} strokeWidth={a.width * vp.scale} strokeLinecap="round" strokeLinejoin="round" />
  })}</>
  return null
}

function Field({ w, vp, scale, forms, onForm }: { w: Widget; vp: Viewport; scale: number; forms: Record<string, string | boolean>; onForm: (n: string, v: string | boolean) => void }) {
  const c = fieldBox(cssRect(vp, fromArr(w.rect)), vp.rotation - w.rot), style: React.CSSProperties = { ...c, fontSize: Math.max(8, Math.min(c.height * 0.7, 14 * scale)) }
  const cur = forms[w.name]
  const [txt, setTxt] = useState<string>(typeof cur === 'string' ? cur : w.value)
  useEffect(() => { setTxt(typeof cur === 'string' ? cur : w.value) }, [cur, w.value])
  if (w.type === 'check') {
    const on = typeof cur === 'boolean' ? cur : w.value === 'true'
    return <input className="pdfW" type="checkbox" style={style} checked={on} disabled={w.readOnly} aria-label={w.name} onChange={e => onForm(w.name, e.target.checked)} />
  }
  if (w.type === 'radio') {
    const on = (typeof cur === 'string' ? cur : w.value) === w.export
    return <input className="pdfW" type="radio" style={style} checked={on} disabled={w.readOnly} aria-label={w.name} onChange={() => onForm(w.name, w.export ?? '')} />
  }
  if (w.type === 'choice') return <select className="pdfW" style={style} value={txt} disabled={w.readOnly} aria-label={w.name} onChange={e => { setTxt(e.target.value); onForm(w.name, e.target.value) }}>
    {!(w.options ?? []).some(o => o.value === txt) && <option value={txt}>{txt}</option>}
    {(w.options ?? []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
  const commit = () => { if (txt !== (typeof cur === 'string' ? cur : w.value)) onForm(w.name, txt) }
  return w.multiLine
    ? <textarea className="pdfW" style={style} value={txt} disabled={w.readOnly} aria-label={w.name} maxLength={w.maxLen} onChange={e => setTxt(e.target.value)} onBlur={commit} />
    : <input className="pdfW" style={style} value={txt} disabled={w.readOnly} aria-label={w.name} maxLength={w.maxLen} onChange={e => setTxt(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit() }} />
}

const FONTS = [9, 10, 11, 12, 14, 16, 18, 24, 32]
function Popover({ at, box, sel, file, write, onChange, onRemove, onClose }: {
  at: { left: number; top: number; width: number; height: number }; box: { w: number; h: number }
  sel?: Annot; file?: Existing; write: boolean; onChange: (p: Partial<Annot>) => void; onRemove: () => void; onClose: () => void
}) {
  let noColor = (sel as { kind?: string } | undefined)?.kind === 'image'
  if (sel?.kind === 'redact') noColor = true // [feature:pdfprotect]
  const hasText = sel && (sel.kind === 'note' || sel.kind === 'text' || sel.kind === 'highlight' || sel.kind === 'underline' || sel.kind === 'strike')
  const cur = !sel ? '' : sel.kind === 'note' || sel.kind === 'text' ? sel.text : sel.kind === 'ink' ? '' : (sel as { note?: string }).note ?? ''
  const [txt, setTxt] = useState(cur)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { setTxt(cur) }, [sel?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (hasText && write && (sel?.kind === 'note' || sel?.kind === 'text')) { ref.current?.focus(); window.requestAnimationFrame(() => ref.current?.focus()) } }, [sel?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const left = Math.max(4, Math.min(at.left, box.w - 240)), top = Math.min(at.top + at.height + 6, Math.max(4, box.h - 150))
  const save = () => {
    if (!sel || txt === cur) return
    onChange(sel.kind === 'note' || sel.kind === 'text' ? { text: txt } : { note: txt || undefined } as Partial<Annot>)
  }
  return (
    <div style={{ position: 'absolute', left, top, width: 232, zIndex: 20, background: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: 8, boxShadow: tokens.shadow16, padding: 8, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}
      onMouseUp={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') { save(); onClose() } if (!editorKey(e)) e.stopPropagation() }}>
      {file && <div style={{ maxHeight: 90, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{file.contents || file.subtype}</div>}
      {hasText && write && <textarea ref={ref} value={txt} rows={3} aria-label={t('Text')} onChange={e => setTxt(e.target.value)} onBlur={save}
        style={{ resize: 'vertical', font: 'inherit', padding: 4, background: tokens.colorNeutralBackground1, color: 'inherit', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: 4 }} />}
      {hasText && !write && txt && <div style={{ whiteSpace: 'pre-wrap' }}>{txt}</div>}
      {sel && write && !noColor && <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
        {PALETTE.map(c => <button key={c} type="button" aria-label={c} title={c} onClick={() => { save(); onChange({ color: c }) }}
          style={{ width: 20, height: 20, borderRadius: 10, background: c, border: sel.color.toLowerCase() === c ? `2px solid ${tokens.colorBrandForeground1}` : `1px solid ${tokens.colorNeutralStroke1}`, padding: 0, cursor: 'pointer' }} />)}
        {sel.kind === 'text' && <select value={sel.size} aria-label={t('Schriftgröße')} onChange={e => onChange({ size: Number(e.target.value) })}>{FONTS.map(n => <option key={n} value={n}>{n}</option>)}</select>}
      </div>}
      {sel && write && <ExtraProps a={sel} onChange={onChange} />} {/* [feature:pdfannot2] */}
      {write && <button type="button" onClick={onRemove} style={{ display: 'flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 4, font: 'inherit' }}><Delete20Regular />{t('Löschen')}</button>}
    </div>
  )
}
// [/feature:pdfedit]
