// Flüssiger Bildlauf: Der Browser verschiebt beim Scrollen nur dann ein fertiges Bild, wenn die scrollende Fläche selbst deckend ist. Liegt ihre
// Farbe auf einem Element darüber, malt er bei jedem Schritt den ganzen Ausschnitt neu, damit die Schrift geglättet bleibt (außer auf Anzeigen mit
// hoher Auflösung). Deshalb bekommt die Fläche unter der Maus die Farbe, die dort schon zu sehen ist: Das Aussehen bleibt gleich.
const MARK = 'data-dm-back', VAR = '--dm-back'
let marked = new Set<HTMLElement>()
// Beim Scrollen wechselt ständig, was unter der Maus liegt: schon Geprüftes nicht jedes Mal neu messen
const AGAIN_MS = 1500
const checked = new WeakMap<Element, number>()

/** Ob an einer Ecke, die a rundet, die Fläche el in die Rundung ragen würde. */
function overCorner(el: DOMRect, a: HTMLElement, cs: CSSStyleDeclaration): boolean {
  const r = a.getBoundingClientRect()
  const near = (radius: string, dx: number, dy: number) => { const n = parseFloat(radius); return n > 0 && dx < n && dy < n }
  return near(cs.borderTopLeftRadius, el.left - r.left, el.top - r.top) || near(cs.borderTopRightRadius, r.right - el.right, el.top - r.top)
    || near(cs.borderBottomLeftRadius, el.left - r.left, r.bottom - el.bottom) || near(cs.borderBottomRightRadius, r.right - el.right, r.bottom - el.bottom)
}

const alphaOf = (color: string) => {
  if (color === 'transparent') return 0
  const m = /^rgba?\(([^)]*)\)$/.exec(color)
  if (!m) return /\/\s*[\d.]+%?\s*\)$/.test(color) ? 0.5 : 1   // color(...) mit Deckkraft: nicht anfassen
  const p = m[1].split(/[\s,/]+/).filter(Boolean)
  return p.length > 3 ? parseFloat(p[3]) : 1
}

/** Eigener Stapelkontext: Was darin einen negativen z-index hat, bleibt darin. */
const isContext = (cs: CSSStyleDeclaration) => cs.position === 'fixed' || cs.position === 'sticky' || cs.position !== 'static' && cs.zIndex !== 'auto' || cs.isolation === 'isolate'
  || cs.opacity !== '1' || cs.transform !== 'none' || cs.filter !== 'none' || cs.mixBlendMode !== 'normal' || /transform|opacity|filter/.test(cs.willChange) || /layout|paint|strict|content/.test(cs.contain)

// Ebene, auf der ein Element gemalt wird: im Fluss unter den gelegten
const FLOW = -0.5
const levelOf = (cs: CSSStyleDeclaration, inner = FLOW) => isContext(cs) ? parseInt(cs.zIndex) || 0 : cs.position !== 'static' ? Math.max(inner, 0) : inner

const meet = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2

/** Ob unter el, aber über seinem Vorfahren a, etwas Eigenes gemalt wird (Hintergrundbild, Abdunklung): Geschwister von child, dem Weg von a zu el, mit Ebene level. */
function paintsBelow(rect: DOMRect, a: HTMLElement, child: HTMLElement, level: number): boolean {
  let before = true
  for (const x of a.children) {
    if (x === child) { before = false; continue }
    if (!meet(rect, x.getBoundingClientRect())) continue
    const other = levelOf(getComputedStyle(x))
    if (other < level || other === level && before) return true
  }
  for (const part of ['::before', '::after']) {
    const cs = getComputedStyle(a, part)
    if (cs.content !== 'none' && cs.content !== 'normal' && cs.position !== 'static' && (cs.backgroundImage !== 'none' || alphaOf(cs.backgroundColor) > 0)) return true
  }
  return false
}

/** Kinder mit negativem z-index lägen hinter der neuen Farbe. Sehr lange Inhalte nur zum Teil ansehen. */
function hasUnderlay(el: HTMLElement): boolean {
  if (isContext(getComputedStyle(el))) return false
  const all = el.getElementsByTagName('*')
  for (let i = 0; i < all.length && i < 1500; i++) {
    if (!(parseInt(getComputedStyle(all[i]).zIndex) < 0)) continue
    let p = all[i].parentElement
    while (p && p !== el && !isContext(getComputedStyle(p))) p = p.parentElement
    if (p === el) return true
  }
  return false
}

// Dialoge und Menüs liegen auf einer eigenen Ebene mit anderer Schriftglättung: Eine Farbe darin würde die Schrift unter der Maus sichtbar ändern
const OVERLAY = '.fui-DialogSurface, .fui-PopoverSurface, .fui-MenuPopover, [popover]'

/** Farbe, die hinter el zu sehen ist; null, wenn el schon eine eigene hat oder dort nicht einfach eine Farbe ist (Bild, Verlauf, durchscheinend, etwas daruntergelegt). */
export function backingOf(el: HTMLElement): string | null {
  const own = getComputedStyle(el)
  if (own.backgroundImage !== 'none' || alphaOf(own.backgroundColor) > 0 || el.closest(OVERLAY)) return null
  const rect = el.getBoundingClientRect()
  let clipped = false, level = levelOf(own), child = el
  for (let a = el.parentElement; a; child = a, a = a.parentElement) {
    if (paintsBelow(rect, a, child, level)) return null
    const cs = getComputedStyle(a), alpha = alphaOf(cs.backgroundColor)
    if (cs.backgroundImage !== 'none' || (cs.backdropFilter && cs.backdropFilter !== 'none')) return null
    if (cs.overflowX !== 'visible' && cs.overflowY !== 'visible') clipped = true
    if (alpha > 0 && alpha < 1 || !clipped && overCorner(rect, a, cs)) return null
    if (alpha === 1) return hasUnderlay(el) || layered(el, a, rect) ? null : cs.backgroundColor
    level = levelOf(cs, level)
  }
  return null
}

/** Gegenprobe an fünf Stellen: Zwischen el und dem Vorfahren mit der Farbe darf nur der Weg dorthin liegen. */
function layered(el: HTMLElement, a: HTMLElement, r: DOMRect): boolean {
  return [[.5, .5], [.1, .1], [.9, .1], [.1, .9], [.9, .9]].some(([x, y]) => {
    const list = document.elementsFromPoint(r.left + r.width * x, r.top + r.height * y), from = list.indexOf(el), to = list.indexOf(a)
    return from >= 0 && list.slice(from + 1, to < 0 ? undefined : to).some(e => !e.contains(el))
  })
}

const scrolls = (el: HTMLElement) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1

// Kommt daneben etwas dazu oder ändert sich ein Vorfahr (Bild geladen, Fläche eingefärbt), gilt die Farbe nicht mehr. Läuft vor dem nächsten Zeichnen
let watcher: MutationObserver | null = null
function watch() {
  watcher?.disconnect()
  if (!marked.size) return
  watcher ??= new MutationObserver(resetBacking)
  for (const el of marked) for (let a = el.parentElement; a; a = a.parentElement) watcher.observe(a, { childList: true, attributes: true, attributeFilter: ['class', 'style'] })
}

function clear(keep: Set<HTMLElement>) {
  const same = keep.size === marked.size && [...keep].every(el => marked.has(el))
  for (const el of marked) if (!keep.has(el)) { el.removeAttribute(MARK); el.style.removeProperty(VAR); checked.delete(el) }
  marked = keep
  if (!same) watch()
}

function apply(target: Element) {
  const now = new Set<HTMLElement>(), at = performance.now()
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue
    if (marked.has(el)) { now.add(el); continue }
    if (at - (checked.get(el) ?? -AGAIN_MS) < AGAIN_MS) continue
    checked.set(el, at)
    if (!scrolls(el)) continue
    const color = backingOf(el)
    if (color) { el.style.setProperty(VAR, color); el.setAttribute(MARK, ''); now.add(el) }
  }
  clear(now)
}

/** Einmal beim Start. Nur mit der Maus: Mit dem Finger scrollt es auf Anzeigen, auf denen der Browser das schon selbst so macht. */
export function backScrollers(w: Window = window) {
  w.document.addEventListener('pointerover', e => {
    if (e.pointerType === 'mouse' && !e.buttons && e.target instanceof Element) apply(e.target)
  }, { capture: true, passive: true })
  // Maus steht schon, während der Inhalt erst kommt
  w.document.addEventListener('wheel', e => { if (!marked.size && e.target instanceof Element) apply(e.target) }, { capture: true, passive: true })
  // Beim Ziehen färben sich Flächen als Ziel ein: dann nichts überdecken
  w.document.addEventListener('dragenter', () => { if (marked.size) resetBacking() }, { capture: true, passive: true })
}

/** Farben haben sich geändert (hell/dunkel, Akzentfarbe). */
export function resetBacking() { clear(new Set()) }
