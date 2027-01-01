// [feature:tablesmartart]
// SmartArt als SVG: Formen aus layoutSmart, Text zeilenweise umbrochen und gemeinsam verkleinert. Gezeichnet in der Größe der SmartArt, skaliert auf die Anzeige.
import { useMemo } from 'react'
import { LINE, layoutSmart, linesOf, type SmartArt, type SmartShape } from './smartart.ts'

const FONT = 'Calibri, Carlito, "Segoe UI", Arial, sans-serif'

function outline(s: SmartShape): JSX.Element {
  const common = { fill: s.fill ?? 'none', stroke: s.line ?? 'none', strokeWidth: s.lw ?? 1 }
  const { x, y, w, h } = s
  switch (s.k) {
    case 'rect': return <rect x={x} y={y} width={w} height={h} {...common} />
    case 'round': { const r = Math.min(w, h) * .1; return <rect x={x} y={y} width={w} height={h} rx={r} ry={r} {...common} /> }
    case 'ellipse': return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...common} />
    case 'tri': return <polygon points={`${x + w / 2},${y} ${x + w},${y + h} ${x},${y + h}`} {...common} />
    case 'trap': { const inset = w * (1 - (s.top ?? 0)) / 2; return <polygon points={`${x + inset},${y} ${x + w - inset},${y} ${x + w},${y + h} ${x},${y + h}`} {...common} /> }
    case 'line': return <line x1={x} y1={y} x2={x + w} y2={y + h} stroke={s.line} strokeWidth={s.lw ?? 1} />
    case 'arrow': {
      // Pfeil nach rechts wie die Office-Form (rightArrow): Schaft halb so hoch, Spitze halb so lang wie die kürzere Seite
      const head = Math.min(w, h) * .5, shaft = h * .25
      return <polygon transform={s.rot ? `rotate(${s.rot} ${x + w / 2} ${y + h / 2})` : undefined} points={`${x},${y + shaft} ${x + w - head},${y + shaft} ${x + w - head},${y} ${x + w},${y + h / 2} ${x + w - head},${y + h} ${x + w - head},${y + h - shaft} ${x},${y + h - shaft}`} {...common} />
    }
  }
}

function words(s: SmartShape, i: number): JSX.Element | null {
  const pad = Math.max(3, Math.min(s.w, s.h) * .07), lines = linesOf(s, pad)
  if (!lines.length) return null
  const total = lines.reduce((n, l) => n + l.fs * LINE, 0)
  // Mitte: im Dreieck tiefer, weil es oben schmal ist
  const mid = s.k === 'tri' ? s.y + s.h * .64 : s.y + s.h / 2
  let y = mid - total / 2
  const anchor = s.left ? 'start' : 'middle', x = s.left ? s.x + pad + 2 : s.x + s.w / 2
  return <text key={'t' + i} fill={s.color} textAnchor={anchor}>{lines.map((l, j) => { y += l.fs * LINE; return <tspan key={j} x={x} y={y - l.fs * (LINE - 1) / 2 - l.fs * .18} fontSize={l.fs} fontWeight={!l.bullet && (s.text?.length ?? 0) > 1 ? 600 : 400}>{l.text}</tspan> })}</text>
}

/** bare: ohne Text (Kacheln im Dialog) */
export function SmartArtView({ sa, w, h, scale = 1, bare }: { sa: SmartArt; w: number; h: number; scale?: number; bare?: boolean }) {
  const shapes = useMemo(() => layoutSmart(sa, w, h), [sa, w, h])
  return <svg width={w * scale} height={h * scale} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block', fontFamily: FONT, overflow: 'visible' }} aria-hidden>
    {shapes.map((s, i) => <g key={i}>{outline(s)}</g>)}
    {!bare && shapes.map(words)}
  </svg>
}
// [/feature:tablesmartart]
