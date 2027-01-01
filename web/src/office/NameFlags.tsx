// Namensschilder an den Auswahlen der anderen: nach jeder Bewegung kurz sichtbar, danach beim Überfahren oder Antippen.
import { makeStyles } from '@fluentui/react-components'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Pos } from './grid.ts'
import { type Area, FLAG_H, flagAt, type Other, selText } from './people.ts'

const SHOWN = 2000
const useStyles = makeStyles({
  flag: { position: 'absolute', pointerEvents: 'none', height: FLAG_H + 'px', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '0 6px', boxSizing: 'border-box', borderRadius: '4px', color: '#fff', fontSize: '11px', lineHeight: FLAG_H + 'px', fontWeight: 600, transitionProperty: 'opacity', transitionDuration: '.2s' },
})

interface Props {
  others: Other[]; sheet: string; grid: RefObject<HTMLElement | null>; posAt: (x: number, y: number) => Pos
  /** Lage der fremden Auswahl, sichtbarer Teil und eigene Griffe in denselben Pixeln */
  area: (o: Other) => Area; seen: Area; avoid: Area[]; level: (o: Other) => { zIndex: number }; width: (name: string) => number
}
export function NameFlags({ others, sheet, grid, posAt, area, seen, avoid, level, width }: Props) {
  const here = others.filter(o => o.box && o.sheet === sheet), [over, setOver] = useState(''), [taps, setTaps] = useState<Record<string, number>>({})
  const now = useRef({ here, posAt }); now.current = { here, posAt }
  useEffect(() => {
    const el = grid.current
    if (!el) return
    const hit = (e: PointerEvent) => { const p = now.current.posAt(e.clientX, e.clientY); return now.current.here.filter(({ box: b }) => p.row >= b!.r1 && p.row <= b!.r2 && p.col >= b!.c1 && p.col <= b!.c2).map(o => o.id) }
    const move = (e: PointerEvent) => { if (e.pointerType !== 'touch') setOver(hit(e).join(' ')) }, leave = () => setOver('')
    const down = (e: PointerEvent) => { if (e.pointerType === 'touch') { const l = hit(e); if (l.length) setTaps(x => ({ ...x, ...Object.fromEntries(l.map(id => [id, (x[id] ?? 0) + 1])) })) } }
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave); el.addEventListener('pointerdown', down)
    return () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); el.removeEventListener('pointerdown', down) }
  }, [grid])
  const near = over.split(' ')
  return <>{here.map(o => { const w = Math.min(160, width(o.name)), at = flagAt(area(o), w, avoid, seen); return at && <Flag key={o.id} o={o} turn={selText(sheet, o.box!) + (taps[o.id] ?? 0)} near={near.includes(o.id)} style={{ ...at, ...level(o), width: w }} /> })}</>
}
function Flag({ o, turn, near, style }: { o: Other; turn: string; near: boolean; style: React.CSSProperties }) {
  const s = useStyles(), [on, setOn] = useState(true)
  useEffect(() => { setOn(true); const id = setTimeout(() => setOn(false), SHOWN); return () => clearTimeout(id) }, [turn])
  return <div className={s.flag} data-flag={o.name} aria-hidden={!(on || near)} style={{ ...style, backgroundColor: o.color, opacity: on || near ? 1 : 0 }}>{o.name}</div>
}
