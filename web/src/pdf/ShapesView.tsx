// [feature:pdfannot2]
// PDF-Editor: Darstellung und Bedienung der weiteren Anmerkungen auf der Seite: Formen, Stempel, Bilder/Unterschriften, Radiergummi, Schreibmaschine.
import { tokens } from '@fluentui/react-components'
import { useRef, useState } from 'react'
import { t } from '../i18n'
import { type Annot, PALETTE, type Rect } from './model.ts'
import { arrowHead, type ExtraAnnot, type ExtraTool, growRect, normRect, type Pending, placeRect, type ShapeAnnot, shapeBigEnough } from './shapes.ts'

interface Vp { scale: number; convertToViewportPoint(x: number, y: number): number[]; convertToPdfPoint(x: number, y: number): number[] }
type NewExtra = { kind: 'shape'; shape: ShapeAnnot['shape']; pts: number[]; width: number; color: string; fill?: string | null }
  | { kind: 'image'; role: 'image' | 'sign'; rect: Rect; data: string; color: string }
  | { kind: 'stamp'; rect: Rect; label: string; image?: string; color: string }
  | { kind: 'text'; rect: Rect; text: string; size: number; color: string }

const px = (vp: Vp, x: number, y: number) => vp.convertToViewportPoint(x, y)
const cssOf = (vp: Vp, r: Rect) => {
  const [x1, y1] = px(vp, r.x, r.y), [x2, y2] = px(vp, r.x + r.w, r.y + r.h)
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
}

/** Form im SVG der Seite (Punkte in PDF-Koordinaten) */
function ShapeDraw({ s, vp, dashed }: { s: Pick<ShapeAnnot, 'shape' | 'pts' | 'width' | 'color' | 'fill'>; vp: Vp; dashed?: boolean }) {
  const w = Math.max(0.5, s.width) * vp.scale, p = s.pts, common = { stroke: s.color, strokeWidth: w, fill: s.fill ?? 'none', strokeDasharray: dashed ? '5 3' : undefined, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const }
  if (s.shape === 'line' || s.shape === 'arrow') {
    const [x1, y1] = px(vp, p[0], p[1]), [x2, y2] = px(vp, p[2], p[3])
    return <g><line x1={x1} y1={y1} x2={x2} y2={y2} {...common} fill="none" />
      {s.shape === 'arrow' && <polygon points={arrowHead(p[0], p[1], p[2], p[3], s.width).map(q => px(vp, q[0], q[1]).join(',')).join(' ')} fill={s.color} stroke={s.color} strokeWidth={w} strokeLinejoin="round" />}</g>
  }
  if (s.shape === 'polygon') {
    const pts: string[] = []
    for (let i = 0; i + 1 < p.length; i += 2) pts.push(px(vp, p[i], p[i + 1]).join(','))
    return <polygon points={pts.join(' ')} {...common} />
  }
  const r = cssOf(vp, normRect(p[0], p[1], p[2], p[3]))
  return s.shape === 'rect'
    ? <rect x={r.left} y={r.top} width={r.width} height={r.height} {...common} />
    : <ellipse cx={r.left + r.width / 2} cy={r.top + r.height / 2} rx={r.width / 2} ry={r.height / 2} {...common} />
}

/** Anmerkung der Arten Form, Bild/Unterschrift und Stempel im SVG */
export function ExtraShape({ a, vp }: { a: ExtraAnnot; vp: Vp }) {
  if (a.kind === 'shape') return <ShapeDraw s={a} vp={vp} />
  const c = cssOf(vp, a.rect)
  if (a.kind === 'image' || a.image) return <image href={a.kind === 'image' ? a.data : a.image} x={c.left} y={c.top} width={c.width} height={c.height} preserveAspectRatio="none" />
  const line = Math.max(1.5, a.rect.h * 0.06) * vp.scale, pad = a.rect.h * 0.1 * vp.scale + line
  const label = a.label || ''
  const size = Math.max(4, Math.min(c.height * 0.5, (c.width - 2 * pad) / Math.max(1, label.length * 0.68)))
  return <g><rect x={c.left + line / 2} y={c.top + line / 2} width={c.width - line} height={c.height - line} fill="none" stroke={a.color} strokeWidth={line} rx={line} />
    <text x={c.left + c.width / 2} y={c.top + c.height / 2} textAnchor="middle" dominantBaseline="central" fill={a.color} fontFamily="Helvetica, Arial, sans-serif" fontWeight={700} fontSize={size}>{label}</text></g>
}

/** Entwurf einer Form während des Ziehens */
export function ExtraDraft({ draft, vp }: { draft: { shape: ShapeAnnot['shape']; pts: number[]; width: number; color: string; fill?: string | null }; vp: Vp }) {
  return <ShapeDraw s={draft} vp={vp} dashed />
}

/** Verschieben und Größe ändern eines Bild-, Stempel- oder Textfelds: gerechnet wird beim Ziehen, übernommen beim Loslassen */
export function Handles({ rect, vp, keepRatio, onChange }: { rect: Rect; vp: Vp; keepRatio: boolean; onChange: (r: Rect) => void }) {
  const [draft, setDraft] = useState<Rect | null>(null)
  const start = useRef<{ x: number; y: number; r: Rect; mode: 'move' | 'size' } | null>(null)
  const r = draft ?? rect, c = cssOf(vp, r)
  const down = (mode: 'move' | 'size') => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation(); e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId)
    start.current = { x: e.clientX, y: e.clientY, r: rect, mode }
  }
  const move = (e: React.PointerEvent) => {
    const s = start.current
    if (!s) return
    // Die Seite kann gedreht angezeigt werden: in PDF-Koordinaten umrechnen
    const a = vp.convertToPdfPoint(0, 0), b = vp.convertToPdfPoint(e.clientX - s.x, e.clientY - s.y)
    const ddx = b[0] - a[0], ddy = b[1] - a[1]
    if (s.mode === 'move') { setDraft({ ...s.r, x: s.r.x + ddx, y: s.r.y + ddy }); return }
    // Größe: die obere linke Ecke der Anzeige bleibt, der Anfasser liegt unten rechts
    const p0 = px(vp, s.r.x, s.r.y + s.r.h), p1 = px(vp, s.r.x + s.r.w, s.r.y)
    const left = Math.min(p0[0], p1[0]), top = Math.min(p0[1], p1[1])
    const right = Math.max(p0[0], p1[0]) + (e.clientX - s.x), bottom = Math.max(p0[1], p1[1]) + (e.clientY - s.y)
    let w = Math.max(12 * vp.scale, right - left), h = Math.max(8 * vp.scale, bottom - top)
    if (keepRatio) h = w * (s.r.h / s.r.w)
    const q1 = vp.convertToPdfPoint(left, top), q2 = vp.convertToPdfPoint(left + w, top + h)
    setDraft(normRect(q1[0], q1[1], q2[0], q2[1]))
  }
  const up = () => { start.current = null; if (draft) { onChange(draft); setDraft(null) } }
  const knob = { position: 'absolute' as const, width: 12, height: 12, right: -6, bottom: -6, background: tokens.colorBrandBackground, border: '1px solid #fff', borderRadius: 2, cursor: 'nwse-resize', touchAction: 'none' as const }
  return (
    <div style={{ position: 'absolute', ...c, zIndex: 7, border: `1.5px dashed ${tokens.colorBrandStroke1}`, boxSizing: 'border-box', cursor: 'move', touchAction: 'none' }}
      onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} onMouseUp={e => e.stopPropagation()}>
      <div style={knob} onPointerDown={down('size')} onPointerMove={move} onPointerUp={up} role="separator" aria-label={t('Größe ändern')} />
    </div>
  )
}

/** Fläche über der Seite für die Werkzeuge Form, Radiergummi, Platzieren und Schreibmaschine */
export function ExtraOverlay({ tool, vp, size, color, width, fill, pend, onAdd, onErase, onDone }: {
  tool: ExtraTool; vp: Vp; size: { w: number; h: number }; color: string; width: number; fill: string | null; pend: Pending | null
  onAdd: (a: NewExtra) => string; onErase: (trail: number[][]) => void; onDone: (id: string | null) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ a: number[]; b: number[] } | null>(null)
  const [poly, setPoly] = useState<number[][]>([])
  const [hover, setHover] = useState<number[] | null>(null)
  const [trail, setTrail] = useState<number[][]>([])
  const at = (e: { clientX: number; clientY: number }) => {
    const b = box.current!.getBoundingClientRect()
    return vp.convertToPdfPoint(e.clientX - b.left, e.clientY - b.top) as number[]
  }
  const shapeTool = tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse'
  const closed = tool === 'rect' || tool === 'ellipse'
  const finishPoly = (pts: number[][]) => {
    setPoly([]); setHover(null)
    if (pts.length >= 3) onDone(onAdd({ kind: 'shape', shape: 'polygon', pts: pts.flat(), width, color, fill }))
  }
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    box.current?.focus()
    const pt = at(e)
    if (shapeTool) { (e.currentTarget as Element).setPointerCapture(e.pointerId); setDrag({ a: pt, b: pt }) }
    else if (tool === 'eraser') { (e.currentTarget as Element).setPointerCapture(e.pointerId); setTrail([pt]) }
    else if (tool === 'polygon') {
      const first = poly[0]
      if (first && poly.length >= 3 && Math.hypot(px(vp, pt[0], pt[1])[0] - px(vp, first[0], first[1])[0], px(vp, pt[0], pt[1])[1] - px(vp, first[0], first[1])[1]) < 9) finishPoly(poly)
      else setPoly(p => [...p, pt])
    } else if (tool === 'typewriter') {
      const id = onAdd({ kind: 'text', rect: { x: pt[0], y: pt[1] - 18, w: 180, h: 18 }, text: '', size: 12, color: color === PALETTE[0] ? '#000000' : color })
      onDone(id)
    } else if (tool === 'place' && pend) {
      if (pend.kind === 'image') {
        const w = pend.role === 'sign' ? 140 : 200
        onDone(onAdd({ kind: 'image', role: pend.role, rect: placeRect(pt[0], pt[1], pend.ratio, w), data: pend.data, color: '#000000' }))
      } else if (pend.image) onDone(onAdd({ kind: 'stamp', rect: placeRect(pt[0], pt[1], pend.ratio, 120), label: pend.label, image: pend.image, color: pend.color }))
      else onDone(onAdd({ kind: 'stamp', rect: placeRect(pt[0], pt[1], 160 / 46, 160), label: pend.label, color: pend.color }))
    }
  }
  const move = (e: React.PointerEvent) => {
    const pt = at(e)
    if (drag) setDrag({ ...drag, b: pt })
    else if (trail.length) setTrail(tr => [...tr, pt])
    else if (tool === 'polygon' && poly.length) setHover(pt)
    if (tool === 'eraser') setHover(pt)
  }
  const up = () => {
    if (drag) {
      const pts = [drag.a[0], drag.a[1], drag.b[0], drag.b[1]]
      setDrag(null)
      if (shapeBigEnough(tool as ShapeAnnot['shape'], pts)) onDone(onAdd({ kind: 'shape', shape: tool as ShapeAnnot['shape'], pts, width, color, fill: closed ? fill : null }))
    } else if (trail.length) { const tr = trail; setTrail([]); onErase(tr) }
  }
  const key = (e: React.KeyboardEvent) => {
    if (tool !== 'polygon' || !poly.length) return
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finishPoly(poly) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPoly([]); setHover(null) }
  }
  const radius = 6 * vp.scale
  const hv = hover ? px(vp, hover[0], hover[1]) : null
  return (
    <div ref={box} tabIndex={0} role="application" aria-label={t('Zeichenfläche')} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => tool === 'eraser' && !trail.length && setHover(null)}
      onDoubleClick={() => { if (tool === 'polygon' && poly.length) finishPoly(poly.slice(0, -1)) }} onKeyDown={key} onMouseUp={e => e.stopPropagation()}
      style={{ position: 'absolute', inset: 0, zIndex: 5, outline: 'none', touchAction: 'none', cursor: tool === 'eraser' ? 'none' : tool === 'place' ? 'copy' : tool === 'typewriter' ? 'text' : 'crosshair' }}>
      <svg width={size.w} height={size.h} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        {drag && shapeTool && <ExtraDraft draft={{ shape: tool as ShapeAnnot['shape'], pts: [drag.a[0], drag.a[1], drag.b[0], drag.b[1]], width, color, fill: closed ? fill : null }} vp={vp} />}
        {tool === 'polygon' && poly.length > 0 && <>
          <polyline fill="none" stroke={color} strokeWidth={width * vp.scale} strokeDasharray="5 3" points={[...poly, ...(hover ? [hover] : [])].map(q => px(vp, q[0], q[1]).join(',')).join(' ')} />
          {poly.map((q, i) => { const c = px(vp, q[0], q[1]); return <circle key={i} cx={c[0]} cy={c[1]} r={i === 0 ? 5 : 3} fill={i === 0 ? '#fff' : color} stroke={color} />})}
        </>}
        {tool === 'eraser' && trail.length > 0 && <polyline fill="none" stroke="rgba(120,120,120,.35)" strokeWidth={radius * 2} strokeLinecap="round" strokeLinejoin="round" points={trail.map(q => px(vp, q[0], q[1]).join(',')).join(' ')} />}
        {tool === 'eraser' && hv && <circle cx={hv[0]} cy={hv[1]} r={radius} fill="rgba(255,255,255,.4)" stroke="#555" />}
      </svg>
    </div>
  )
}

/** Eigenschaften einer Form im Popover: Strichstärke und Füllung */
export function ExtraProps({ a, onChange }: { a: Annot; onChange: (p: Partial<Annot>) => void }) {
  if (a.kind !== 'shape') return null
  const fillable = a.shape === 'rect' || a.shape === 'ellipse' || a.shape === 'polygon'
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <select value={a.width} aria-label={t('Strichstärke')} onChange={e => onChange({ width: Number(e.target.value) } as Partial<Annot>)}>
        {[1, 2, 3, 4, 6, 10].map(n => <option key={n} value={n}>{n} pt</option>)}
      </select>
      {fillable && <>
        <span style={{ fontSize: 12 }}>{t('Füllung')}</span>
        <button type="button" aria-label={t('Keine Füllung')} title={t('Keine Füllung')} onClick={() => onChange({ fill: null } as Partial<Annot>)}
          style={{ width: 20, height: 20, borderRadius: 10, padding: 0, cursor: 'pointer', background: `linear-gradient(135deg, transparent 45%, #d32f2f 45%, #d32f2f 55%, transparent 55%)`, border: !a.fill ? `2px solid ${tokens.colorBrandForeground1}` : `1px solid ${tokens.colorNeutralStroke1}` }} />
        {PALETTE.map(c => <button key={c} type="button" aria-label={t('Füllung') + ' ' + c} title={t('Füllung') + ' ' + c} onClick={() => onChange({ fill: c } as Partial<Annot>)}
          style={{ width: 20, height: 20, borderRadius: 10, background: c, padding: 0, cursor: 'pointer', border: a.fill?.toLowerCase() === c ? `2px solid ${tokens.colorBrandForeground1}` : `1px solid ${tokens.colorNeutralStroke1}` }} />)}
      </>}
    </div>
  )
}

/** Wächst das Textfeld mit dem Text (Schreibmaschine) */
export const growText = (a: Annot, text: string): Partial<Annot> | null => a.kind === 'text' ? { text, rect: growRect(a.rect, text, a.size) } as Partial<Annot> : null
// [/feature:pdfannot2]
