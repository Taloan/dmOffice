// [feature:noteparity]
// Notizeditor der Weboberfläche wie die Haftnotiz (windows/sanctum/Sanctum.Notes/Views/NoteEditor.xaml.cs, NoteEditor.Find.cs,
// Services/NoteMacros.cs, NoteTasks.cs): Datumsmakro per „//“, Auto-Listen, Aufgaben fortsetzen, Ein-/Ausrücken, Zeile verschieben,
// Suchen und Ersetzen, Schriftgröße, Anhangverweis und die Kürzel dazu. Das Datumsmakro schreibt dasselbe HTML wie HtmlFormat:
// <span style="color:#1A1A1A;background-color:#E4E4E4">&#160;17.08.2026&#160;</span>
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Text, tokens } from '@fluentui/react-components'
import { ArrowDown20Regular, ArrowUp20Regular, ChevronDown20Regular, ChevronLeft20Regular, ChevronRight20Regular, Dismiss20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { featureOn } from '../api'
import { locale, t } from '../i18n'

const MACRO_BG = 'rgb(228, 228, 228)'
const MACRO_STYLE = 'color:#1A1A1A;background-color:#E4E4E4'
const NBSP = ' '
const OPEN_BOX = '☐'
const INDENT_STEP = 26
const BLOCKS = new Set(['P', 'LI', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TD', 'TH'])

const sel = () => window.getSelection()
const setRange = (r: Range) => { const s = sel(); s?.removeAllRanges(); s?.addRange(r) }
const elOf = (n: Node | null): Element | null => (n ? (n.nodeType === 1 ? n as Element : n.parentElement) : null)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const pad2 = (n: number) => String(n).padStart(2, '0')
export const fmtMacroDate = (d: Date) => `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`
const parseMacroDate = (s: string): Date | null => {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s)
  if (!m) return null
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]))
  return d.getDate() === Number(m[1]) ? d : null
}

/** Ein Makro erkennt man an seiner Einfärbung (wie MacroAt in der Haftnotiz). */
const isMacro = (e: Element | null): e is HTMLElement => !!e && e.tagName === 'SPAN' && (e as HTMLElement).style.backgroundColor === MACRO_BG
const macroAt = (root: HTMLElement, node: Node | null): HTMLElement | null => {
  for (let e = elOf(node); e && e !== root; e = e.parentElement) if (isMacro(e)) return e
  return null
}
const macroText = (m: HTMLElement) => (m.textContent ?? '').split(NBSP).join(' ').trim()

/** Der Absatz bzw. Listenpunkt, in dem ein Knoten liegt. */
const leafBlock = (root: HTMLElement, node: Node | null): HTMLElement | null => {
  for (let e = elOf(node); e && e !== root; e = e.parentElement) if (/^(P|LI|H[1-6]|DIV|PRE)$/.test(e.tagName)) return e as HTMLElement
  return null
}
const isCode = (b: HTMLElement) => /consolas|courier/i.test(b.style.fontFamily)
const isTask = (b: HTMLElement) => /^[☐☑]/.test(b.textContent ?? '')
const protectedEl = (e: Element) => !!e.closest('[contenteditable="false"]')

/** Bearbeitbare Absätze der Auswahl (ohne Schreibmarke: der mit der Schreibmarke). */
function blocksInSelection(root: HTMLElement): HTMLElement[] {
  const s = sel()
  if (!s?.rangeCount || !root.contains(s.anchorNode)) return []
  const r = s.getRangeAt(0)
  if (r.collapsed) { const b = leafBlock(root, r.startContainer); return b && !protectedEl(b) ? [b] : [] }
  const out: HTMLElement[] = []
  root.querySelectorAll<HTMLElement>('p, li, h1, h2, h3, h4, h5, h6').forEach(b => {
    if (protectedEl(b) || (b.tagName === 'LI' && b.querySelector(':scope > p'))) return
    if (Array.from(b.childNodes).some(c => !(c.nodeType === 1 && /^(UL|OL)$/.test((c as Element).tagName)) && r.intersectsNode(c))) out.push(b)
  })
  return out
}

/** Schreibmarke merken und nach einem Umbau des Textes wieder setzen. */
const keepSel = () => {
  const s = sel()
  return s?.rangeCount ? { a: s.anchorNode!, ao: s.anchorOffset, f: s.focusNode!, fo: s.focusOffset } : null
}
const restoreSel = (root: HTMLElement, k: ReturnType<typeof keepSel>) => {
  if (!k || !root.contains(k.a) || !root.contains(k.f)) return
  try { sel()?.setBaseAndExtent(k.a, k.ao, k.f, k.fo) } catch { /* Stelle nicht mehr da */ }
}

// ---------------------------------------------------------------- Makros

/** Makro als HTML, wie es die Haftnotiz schreibt: geschützte Leerzeichen ringsum und im Text. */
const macroHtml = (text: string) => `<span style="${MACRO_STYLE}">&#160;${esc(text.split(' ').join(NBSP))}&#160;</span>`

/** Makro an die Schreibmarke setzen oder ein vorhandenes ersetzen; beim Einfügen folgt ein Leerzeichen zum Weiterschreiben. */
function insertMacro(root: HTMLElement, text: string, at: Range | null, replace: HTMLElement | null) {
  root.focus()
  const add = !(replace?.isConnected)
  if (!add) { const r = document.createRange(); r.selectNode(replace!); setRange(r) }
  else if (at && root.contains(at.startContainer)) setRange(at)
  document.execCommand('insertHTML', false, macroHtml(text))
  // Chrome lässt die Schreibmarke im Makro; sie gehört dahinter, beim Einfügen nach einem einfachen Leerzeichen
  const s = sel()
  const m = s?.rangeCount ? macroAt(root, s.anchorNode) : null
  if (!m) return
  const r = document.createRange()
  if (add) {
    // Ein geschütztes Leerzeichen: ein einfaches am Absatzende zieht Chrome beim Weiterschreiben ins Makro zurück
    const n = document.createTextNode(NBSP)
    m.after(n)
    r.setStart(n, 1)
  } else r.setStartAfter(m)
  r.collapse(true)
  setRange(r)
}

/** Rück/Entf: ein Makro, in dem oder unmittelbar daneben die Schreibmarke steht, geht als Ganzes weg. */
function macroNear(root: HTMLElement, forward: boolean): HTMLElement | null {
  const s = sel()
  if (!s?.rangeCount || !s.isCollapsed || !root.contains(s.anchorNode)) return null
  const r = s.getRangeAt(0)
  const inside = macroAt(root, r.startContainer)
  if (inside) return inside
  let next: Node | null = null
  const node = r.startContainer
  if (node.nodeType === 3) {
    if (forward ? r.startOffset < node.textContent!.length : r.startOffset > 0) return null
    // Am Rand des Textes: der Nachbar, aber nie über die Grenze des Absatzes
    for (let cur: Node = node; cur !== root; cur = cur.parentNode!) {
      const sib = forward ? cur.nextSibling : cur.previousSibling
      if (sib) { next = sib; break }
      if (!cur.parentNode || BLOCKS.has((cur.parentNode as Element).tagName)) break
    }
  } else next = node.childNodes[forward ? r.startOffset : r.startOffset - 1] ?? null
  while (next && next.nodeType === 1 && !isMacro(next as Element)) next = forward ? next.firstChild : next.lastChild
  return next ? macroAt(root, next) : null
}
function deleteMacro(root: HTMLElement, m: HTMLElement) {
  const r = document.createRange(); r.selectNode(m); setRange(r)
  document.execCommand('delete')
  // Die Einfärbung des gelöschten Makros soll nicht für den nächsten Text gelten
  const cur = sel()
  if (cur?.rangeCount) { const k = cur.getRangeAt(0).cloneRange(); cur.removeAllRanges(); cur.addRange(k) }
}

// ---------------------------------------------------------------- Aufgaben und Listen

/** Kästchen samt folgendem Leerzeichen am Anfang eines Absatzes. */
function taskPrefix(b: HTMLElement): Range | null {
  const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT)
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const s = n.textContent ?? ''
    if (!s) continue
    if (!/^[☐☑]/.test(s)) return null
    const r = document.createRange()
    r.setStart(n, 0); r.setEnd(n, s[1] === ' ' ? 2 : 1)
    return r
  }
  return null
}
function setTask(b: HTMLElement, on: boolean) {
  if (isTask(b) === on) return
  if (!on) { const r = taskPrefix(b); if (r) { setRange(r); document.execCommand('delete') } return }
  const r = document.createRange()
  const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT)
  const first = w.nextNode()
  if (first) r.setStart(first, 0); else r.setStart(b, 0)
  r.collapse(true)
  setRange(r)
  document.execCommand('insertText', false, OPEN_BOX + ' ')
}
/** Ein Kästchen an allen markierten Zeilen; hat eine noch keins, bekommen alle eins (wie ToggleTaskList). */
function toggleTasks(root: HTMLElement) {
  const blocks = blocksInSelection(root)
  if (!blocks.length) return false
  const make = blocks.some(b => !isTask(b))
  if (blocks.length === 1) { setTask(blocks[0], make); return true }
  const k = keepSel()
  blocks.forEach(b => setTask(b, make))
  restoreSel(root, k)
  return true
}

/** Enter in einer Aufgabe: nächste Aufgabe; in einer leeren Aufgabe endet die Liste. */
function continueTask(root: HTMLElement): boolean {
  const s = sel()
  if (!s?.rangeCount || !root.contains(s.anchorNode)) return false
  const b = leafBlock(root, s.anchorNode)
  if (!b || protectedEl(b) || !isTask(b)) return false
  const text = b.textContent ?? ''
  if ((text.length > 2 ? text.slice(2).trim() : '') === '') { setTask(b, false); return true }
  if (!s.isCollapsed) document.execCommand('delete')
  document.execCommand('insertParagraph')
  const next = leafBlock(root, sel()?.anchorNode ?? null)
  if (next && !isTask(next)) setTask(next, true)
  return true
}

/** Leertaste nach „- “, „* “, „+ “, „1. “ oder „[] “ am Zeilenanfang: Aufzählung, Nummerierung, Aufgabe. */
function autoList(root: HTMLElement): boolean {
  const s = sel()
  if (!s?.rangeCount || !s.isCollapsed || !root.contains(s.anchorNode)) return false
  // Erste Zeile einer neuen Notiz: Der Browser schreibt den Text ohne Absatz direkt in den Editor. Den Absatz erst anlegen, wenn
  // die Zeile wirklich mit einem Listenzeichen beginnt.
  if (s.anchorNode?.parentNode === root && s.anchorNode.nodeType === 3 && !s.anchorNode.previousSibling
    && /^\s*([-*+]|\[[ xX]?\]|\d{1,3}[.)])$/.test((s.anchorNode.textContent ?? '').slice(0, s.anchorOffset))) document.execCommand('formatBlock', false, 'p')
  const r = s.getRangeAt(0)
  const b = leafBlock(root, r.startContainer)
  if (!b || protectedEl(b) || b.closest('li') || isTask(b) || isCode(b)) return false
  const pre = document.createRange()
  pre.selectNodeContents(b); pre.setEnd(r.startContainer, r.startOffset)
  const prefix = pre.toString().replace(/^[\s ]+/, '')
  if (!prefix || prefix.length > 4) return false
  const bullet = prefix === '-' || prefix === '*' || prefix === '+'
  const task = prefix === '[]' || prefix === '[ ]' || prefix === '[x]' || prefix === '[X]'
  const num = /^(\d{1,3})[.)]$/.exec(prefix)
  if (!bullet && !task && !num) return false
  setRange(pre)
  document.execCommand('delete')
  if (task) { setTask(leafBlock(root, sel()?.anchorNode ?? null) ?? b, true); return true }
  document.execCommand(bullet ? 'insertUnorderedList' : 'insertOrderedList')
  if (num && Number(num[1]) > 1) {
    const ol = elOf(sel()?.anchorNode ?? null)?.closest('ol')
    if (ol) ol.setAttribute('start', String(Number(num[1])))
  }
  return true
}

// ---------------------------------------------------------------- Einrücken, verschieben, Schriftgröße

const itemOf = (b: HTMLElement): HTMLElement | null => (b.tagName === 'LI' ? b : b.parentElement?.tagName === 'LI' ? b.parentElement : null)

/** Einrücken: in Listen eine Ebene tiefer bzw. höher, sonst der Absatzeinzug (26 px, als margin wie in der Haftnotiz). */
function indent(root: HTMLElement, deeper: boolean, say: (text: string) => void): boolean {
  const blocks = blocksInSelection(root)
  if (!blocks.length) return false
  const k = keepSel()
  for (const b of blocks) {
    const li = itemOf(b)
    if (li) {
      const list = li.parentElement
      if (!list || !/^(UL|OL)$/.test(list.tagName)) continue
      if (deeper) {
        const prev = li.previousElementSibling
        if (!prev || prev.tagName !== 'LI') { say(t('Die erste Zeile einer Liste lässt sich nicht tiefer rücken.')); continue }
        let inner = prev.lastElementChild
        if (!inner || !/^(UL|OL)$/.test(inner.tagName)) { inner = document.createElement(list.tagName.toLowerCase()); prev.appendChild(inner) }
        inner.appendChild(li)
      } else {
        const parentItem = list.parentElement
        if (!parentItem || parentItem.tagName !== 'LI' || !parentItem.parentElement) { say(t('Diese Zeile ist schon auf der obersten Ebene.')); continue }
        parentItem.parentElement.insertBefore(li, parentItem.nextSibling)
        if (!list.children.length) list.remove()
      }
      continue
    }
    const cs = getComputedStyle(b)
    const left = Math.max(0, (parseFloat(cs.marginLeft) || 0) + (deeper ? INDENT_STEP : -INDENT_STEP))
    // Als Kurzschreibweise, nur die kennt die Haftnotiz beim Lesen
    b.style.margin = `${parseFloat(cs.marginTop) || 0}px ${parseFloat(cs.marginRight) || 0}px ${parseFloat(cs.marginBottom) || 0}px ${left}px`
  }
  restoreSel(root, k)
  return true
}

/** Alt+Umschalt+Hoch/Runter: Zeile (in Listen der Listenpunkt) mit dem Nachbarn tauschen. */
function moveLine(root: HTMLElement, up: boolean): boolean {
  const s = sel()
  if (!s?.rangeCount || !root.contains(s.anchorNode)) return false
  const b = leafBlock(root, s.anchorNode)
  if (!b || protectedEl(b)) return false
  const el = itemOf(b) ?? b
  const sib = up ? el.previousElementSibling : el.nextElementSibling
  if (!sib || sib.tagName !== el.tagName || protectedEl(sib)) return true
  const k = keepSel()
  el.parentElement!.insertBefore(el, up ? sib : sib.nextSibling)
  restoreSel(root, k)
  return true
}

/** Strg+Plus/Minus: Auswahl, ohne Auswahl die ganze Notiz; 8 bis 72 px. */
function changeFontSize(root: HTMLElement, delta: number): boolean {
  const s = sel()
  const inside = !!s?.rangeCount && root.contains(s.anchorNode)
  const size = (n: Node | null) => parseFloat(getComputedStyle(elOf(n) ?? root).fontSize) || 15
  const clamp = (v: number) => Math.min(72, Math.max(8, Math.round(v)))
  if (inside && !s!.isCollapsed) {
    const target = clamp(size(s!.getRangeAt(0).startContainer) + delta)
    document.execCommand('styleWithCSS', false, 'true')
    document.execCommand('fontSize', false, '7')
    root.querySelectorAll<HTMLElement>('span[style*="xxx-large"], font[size="7"]').forEach(e => {
      if (e.tagName === 'FONT') { const sp = document.createElement('span'); sp.style.fontSize = `${target}px`; sp.append(...Array.from(e.childNodes)); e.replaceWith(sp) }
      else e.style.fontSize = `${target}px`
      e.querySelectorAll<HTMLElement>('[style*="font-size"]').forEach(x => { x.style.removeProperty('font-size'); if (!x.getAttribute('style')) x.removeAttribute('style') })
    })
    return true
  }
  const blocks = Array.from(root.children).filter(c => c.getAttribute('contenteditable') !== 'false') as HTMLElement[]
  if (!blocks.length) return true
  const target = clamp(size(inside ? s!.anchorNode : blocks[0]) + delta)
  for (const b of blocks) {
    b.style.fontSize = `${target}px`
    b.querySelectorAll<HTMLElement>('[style*="font-size"]').forEach(x => { x.style.removeProperty('font-size'); if (!x.getAttribute('style')) x.removeAttribute('style') })
  }
  return true
}

// ---------------------------------------------------------------- Kalender

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** Kalender an der Schreibmarke: Klick oder Enter übernimmt, Esc schließt, Pfeile wählen den Tag. */
function DatePopup({ at, preset, onPick, onClose }: { at: { x: number; y: number }; preset: Date; onPick: (d: Date) => void; onClose: () => void }) {
  const [cur, setCur] = useState(preset)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.focus() }, [])
  const first = new Date(cur.getFullYear(), cur.getMonth(), 1)
  const start = addDays(first, -((first.getDay() + 6) % 7))
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const week = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(addDays(start, i)))
  const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(cur)
  const today = new Date()
  const go = (d: Date) => setCur(d)
  const jump = (n: number) => { const d = new Date(cur.getFullYear(), cur.getMonth() + n, 1); d.setDate(Math.min(cur.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); go(d) }
  const left = Math.max(4, Math.min(at.x, window.innerWidth - 260))
  const top = at.y + 290 > window.innerHeight ? Math.max(4, at.y - 300) : at.y
  return (
    <div onMouseDown={e => { if (e.target === e.currentTarget) onClose() }} style={{ position: 'fixed', inset: 0, zIndex: 1000000 }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-label={t('Datum wählen')} data-dm-datepopup
        onKeyDown={e => {
          const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
          if (e.key in step) { e.preventDefault(); go(addDays(cur, step[e.key])) }
          else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); jump(e.key === 'PageUp' ? -1 : 1) }
          else if (e.key === 'Enter') { e.preventDefault(); onPick(cur) }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
        }}
        style={{ position: 'fixed', left, top, width: 252, padding: 8, outline: 'none', background: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1,
          border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium, boxShadow: tokens.shadow16 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
          <Button appearance="subtle" size="small" icon={<ChevronLeft20Regular />} aria-label={t('Vorheriger Monat')} onMouseDown={e => e.preventDefault()} onClick={() => jump(-1)} />
          <Text weight="semibold" style={{ flex: 1, textAlign: 'center' }}>{month}</Text>
          <Button appearance="subtle" size="small" icon={<ChevronRight20Regular />} aria-label={t('Nächster Monat')} onMouseDown={e => e.preventDefault()} onClick={() => jump(1)} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center' }}>
          {week.map(w => <Text key={w} size={200} style={{ color: tokens.colorNeutralForeground3 }}>{w}</Text>)}
          {days.map(d => {
            const here = d.getMonth() === cur.getMonth(), chosen = sameDay(d, cur), now = sameDay(d, today)
            return <button key={d.getTime()} type="button" tabIndex={-1} data-day={fmtMacroDate(d)} onMouseDown={e => e.preventDefault()} onClick={() => onPick(d)}
              style={{ height: 28, padding: 0, cursor: 'pointer', borderRadius: tokens.borderRadiusSmall, fontSize: 13,
                border: now ? `1px solid ${tokens.colorBrandStroke1}` : '1px solid transparent',
                background: chosen ? tokens.colorBrandBackground : 'transparent',
                color: chosen ? tokens.colorNeutralForegroundOnBrand : here ? tokens.colorNeutralForeground1 : tokens.colorNeutralForeground4 }}>{d.getDate()}</button>
          })}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
          <Button size="small" appearance="subtle" onMouseDown={e => e.preventDefault()} onClick={() => onPick(today)}>{t('Heute')}</Button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Anhangverweis

type Att = { name: string; mime: string | null; size: number; blob: string }

function AttachmentDialog({ attachments, onPick, onAdd, onClose }: { attachments: Att[]; onPick: (a: Att) => void; onAdd: (files: FileList) => void; onClose: () => void }) {
  const [chosen, setChosen] = useState<string | null>(attachments[0]?.name ?? null)
  const input = useRef<HTMLInputElement>(null)
  const pick = attachments.find(a => a.name === chosen)
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 460 }}>
        <DialogBody>
          <DialogTitle>{t('Anhang einfügen')}</DialogTitle>
          <DialogContent>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3, display: 'block', marginBottom: 8 }}>
              {t('Vorhandenen Anhang wählen oder eine Datei hinzufügen. Bilder kommen als Bild an die Schreibmarke, alles andere als Verweis, der sich anklicken lässt.')}
            </Text>
            <div role="listbox" aria-label={t('Anhänge')} style={{ maxHeight: 240, overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium }}>
              {attachments.length === 0 && <Text size={200} style={{ display: 'block', padding: 12, color: tokens.colorNeutralForeground3 }}>{t('Diese Notiz hat noch keine Anhänge.')}</Text>}
              {attachments.map(a => (
                <div key={a.name} role="option" aria-selected={a.name === chosen} tabIndex={0} onClick={() => setChosen(a.name)} onDoubleClick={() => onPick(a)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onPick(a) } else if (e.key === ' ') { e.preventDefault(); setChosen(a.name) } }}
                  style={{ padding: '6px 10px', cursor: 'pointer', background: a.name === chosen ? tokens.colorNeutralBackground1Selected : undefined, overflowWrap: 'anywhere' }}>{a.name}</div>
              ))}
            </div>
            <input ref={input} type="file" multiple hidden onChange={e => { if (e.target.files?.length) { const dt = new DataTransfer(); Array.from(e.target.files).forEach(f => dt.items.add(f)); onAdd(dt.files) } e.target.value = '' }} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => input.current?.click()}>{t('Datei hinzufügen …')}</Button>
            <Button appearance="primary" disabled={!pick} onClick={() => pick && onPick(pick)}>{t('notes|Einfügen')}</Button>
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Suchen und Ersetzen

/** Fundstellen ohne Rücksicht auf Groß- und Kleinschreibung; auch über einen Formatwechsel, nie über einen Absatz oder Zeilenumbruch. */
function findAll(root: HTMLElement, needle: string): Range[] {
  const out: Range[] = []
  if (!needle) return out
  const want = needle.split(NBSP).join(' ').toLowerCase()
  let group: { node: Text; start: number }[] = []
  let text = ''
  const flush = () => {
    const hay = text.toLowerCase()
    if (hay.length === text.length) {
      const point = (offset: number, end: boolean): [Text, number] | null => {
        for (const g of group) {
          const len = g.node.data.length
          if (end ? offset > g.start && offset <= g.start + len : offset >= g.start && offset < g.start + len) return [g.node, offset - g.start]
        }
        return null
      }
      for (let i = hay.indexOf(want); i >= 0; i = hay.indexOf(want, i + Math.max(1, want.length))) {
        const a = point(i, false), b = point(i + want.length, true)
        if (!a || !b) continue
        const r = document.createRange()
        r.setStart(a[0], a[1]); r.setEnd(b[0], b[1])
        out.push(r)
      }
    }
    group = []; text = ''
  }
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let lastBlock: Element | null = null
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 1) { if ((n as Element).tagName === 'BR') flush(); continue }
    if (protectedEl(n.parentElement!)) continue
    let blk: Element | null = n.parentElement
    while (blk && blk !== root && !BLOCKS.has(blk.tagName)) blk = blk.parentElement
    if (blk !== lastBlock) { flush(); lastBlock = blk }
    const node = n as Text
    group.push({ node, start: text.length })
    text += node.data.split(NBSP).join(' ')
  }
  flush()
  return out
}

const hl = () => (typeof CSS !== 'undefined' ? (CSS as unknown as { highlights?: Map<string, unknown> }).highlights : undefined)
const setHighlights = (all: Range[], cur: number) => {
  const map = hl(), H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (!map || !H) return
  if (all.length) { map.set('dm-find', new H(...all.filter((_, i) => i !== cur))); map.set('dm-find-cur', new H(...(all[cur] ? [all[cur]] : []))) }
  else { map.delete('dm-find'); map.delete('dm-find-cur') }
}

interface FindOpen { replace: boolean; seed: string; from: Range | null; nonce: number }

interface BulkEdit { before: string; after: string; steps: number }

/** Rückgängig und Wiederholen fassen die Schritte eines BulkEdit zusammen, solange der Text genau davor bzw. danach steht. */
function groupUndo(root: HTMLElement, bulk: { current: BulkEdit | null }) {
  let running = false
  const on = (ev: Event) => {
    const e = ev as InputEvent, b = bulk.current
    if (running || !b || (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo')) return
    const undo = e.inputType === 'historyUndo', goal = undo ? b.before : b.after
    if (root.innerHTML !== (undo ? b.after : b.before)) return
    e.preventDefault()
    running = true
    try { for (let i = 0; i < b.steps && root.innerHTML !== goal; i++) if (!document.execCommand(undo ? 'undo' : 'redo')) break }
    finally { running = false }
  }
  root.addEventListener('beforeinput', on)
  return () => root.removeEventListener('beforeinput', on)
}

function FindBar({ root, readOnly, bulk, open, onClose }: { root: HTMLElement; readOnly: boolean; bulk: { current: BulkEdit | null }; open: FindOpen; onClose: () => void }) {
  const [query, setQuery] = useState(open.seed)
  const [repl, setRepl] = useState('')
  const [showRepl, setShowRepl] = useState(open.replace && !readOnly)
  const [msg, setMsg] = useState('')
  const [, tick] = useState(0)
  const matches = useRef<Range[]>([])
  const cur = useRef(-1)
  const findBox = useRef<HTMLInputElement>(null)
  const replBox = useRef<HTMLInputElement>(null)
  const queryRef = useRef(query)
  queryRef.current = query

  const reveal = (r: Range | undefined) => {
    const e = r && elOf(r.startContainer)
    if (e) e.scrollIntoView({ block: 'nearest' })
  }
  /** Neu suchen; jump: zur ersten Fundstelle ab der Schreibmarke springen, sonst bei der Nummer bleiben. */
  const refresh = (jump: boolean, keep?: number) => {
    matches.current = findAll(root, queryRef.current)
    const list = matches.current
    if (!list.length) cur.current = -1
    else if (keep !== undefined) cur.current = Math.min(keep, list.length - 1)
    else if (jump || cur.current < 0 || cur.current >= list.length) {
      const from = open.from
      let i = from && root.contains(from.startContainer) ? list.findIndex(m => m.compareBoundaryPoints(Range.START_TO_START, from) >= 0) : 0
      if (i < 0) i = 0
      cur.current = i
    }
    if (jump) setMsg('')
    setHighlights(list, cur.current)
    if (jump && cur.current >= 0) reveal(list[cur.current])
    tick(n => n + 1)
  }
  useEffect(() => { setMsg(''); refresh(true) }, [query]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open.replace && !readOnly) setShowRepl(true)
    if (open.seed) setQuery(open.seed)
    findBox.current?.focus(); findBox.current?.select()
  }, [open.nonce]) // eslint-disable-line react-hooks/exhaustive-deps
  // Nach jeder Änderung im Text neu suchen, ohne zu springen
  useEffect(() => {
    let timer: number | undefined
    const onInput = () => { clearTimeout(timer); timer = window.setTimeout(() => refresh(false), 200) }
    root.addEventListener('input', onInput)
    return () => { root.removeEventListener('input', onInput); clearTimeout(timer) }
  }, [root]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setHighlights([], -1), [])

  const step = (dir: number) => {
    if (!matches.current.length) { refresh(true); return }
    cur.current = (cur.current + dir + matches.current.length) % matches.current.length
    setHighlights(matches.current, cur.current)
    reveal(matches.current[cur.current])
    tick(n => n + 1)
  }
  // F3 und Umschalt+F3 gehen weiter, solange die Leiste offen ist
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F3' || !root.parentElement?.parentElement?.contains(e.target as Node)) return
      e.preventDefault(); step(e.shiftKey ? -1 : 1)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  })
  const close = () => {
    const m = matches.current[cur.current]
    onClose()
    root.focus()
    if (m && m.startContainer.isConnected) setRange(m)
  }
  const replaceRange = (r: Range) => {
    root.focus(); setRange(r)
    if (repl) document.execCommand('insertText', false, repl); else document.execCommand('delete')
  }
  const replaceCurrent = () => {
    const m = matches.current[cur.current]
    if (readOnly || !m) return
    const keep = cur.current
    replaceRange(m)
    refresh(false, keep)
    replBox.current?.focus()
  }
  const replaceAll = () => {
    const list = matches.current.slice()
    if (readOnly || !list.length) return
    // Von hinten nach vorn, damit die Stellen davor stehen bleiben
    const before = root.innerHTML
    for (let i = list.length - 1; i >= 0; i--) replaceRange(list[i])
    bulk.current = { before, after: root.innerHTML, steps: list.length }
    refresh(true)
    setMsg(list.length === 1 ? t('1 ersetzt') : t('{n} ersetzt', { n: list.length }))
    replBox.current?.focus()
  }

  const n = matches.current.length
  const count = !query ? '' : msg || (n === 0 ? t('keine Treffer') : t('{n} von {total}', { n: cur.current + 1, total: n }))
  const small = { appearance: 'subtle' as const, size: 'small' as const, onMouseDown: (e: React.MouseEvent) => e.preventDefault() }
  return (
    <div style={{ position: 'relative', height: 0, zIndex: 30 }}>
      <style>{'::highlight(dm-find){background-color:rgba(242,201,76,.45)}::highlight(dm-find-cur){background-color:rgba(242,155,44,.75)}'}</style>
      <div role="search" aria-label={t('Suchen und Ersetzen')} data-dm-findbar style={{ position: 'absolute', top: 4, right: 22, padding: 4, background: tokens.colorNeutralBackground1,
        border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium, boxShadow: tokens.shadow8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Button {...small} icon={showRepl ? <ChevronDown20Regular /> : <ChevronRight20Regular />} disabled={readOnly}
            title={showRepl ? t('Ersetzen ausblenden') : t('Ersetzen (Strg+H)')} aria-label={t('Ersetzen')} onClick={() => setShowRepl(v => !v)} />
          <Input ref={findBox} size="small" style={{ width: 190 }} value={query} placeholder={t('notes|Suchen')} aria-label={t('notes|Suchen')}
            onChange={(_, d) => setQuery(d.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) } else if (e.key === 'Escape') { e.preventDefault(); close() } }} />
          <Text size={200} aria-live="polite" style={{ minWidth: 70, marginLeft: 4, color: tokens.colorNeutralForeground3 }}>{count}</Text>
          <Button {...small} icon={<ArrowUp20Regular />} disabled={!n} title={t('Vorherige (Umschalt+Enter, Umschalt+F3)')} aria-label={t('Vorherige')} onClick={() => step(-1)} />
          <Button {...small} icon={<ArrowDown20Regular />} disabled={!n} title={t('Nächste (Enter, F3)')} aria-label={t('Nächste')} onClick={() => step(1)} />
          <Button {...small} icon={<Dismiss20Regular />} title={t('Schließen (Esc)')} aria-label={t('Schließen')} onClick={close} />
        </div>
        {showRepl && !readOnly && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, paddingLeft: 30 }}>
            <Input ref={replBox} size="small" style={{ width: 190 }} value={repl} placeholder={t('Ersetzen durch')} aria-label={t('Ersetzen durch')} onChange={(_, d) => setRepl(d.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); replaceCurrent() } else if (e.key === 'Escape') { e.preventDefault(); close() } }} />
            <Button size="small" disabled={!n} title={t('Diese Fundstelle ersetzen (Enter)')} onMouseDown={e => e.preventDefault()} onClick={replaceCurrent}>{t('Ersetzen')}</Button>
            <Button size="small" disabled={!n} title={t('Alle Fundstellen ersetzen')} onMouseDown={e => e.preventDefault()} onClick={replaceAll}>{t('Alle')}</Button>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Einbindung in den Editor

export interface ParityOptions {
  root: React.RefObject<HTMLDivElement | null>
  /** Notiz geladen (der Editor steht im DOM) */
  noteId: number | undefined
  readOnly: boolean
  titleRef: React.RefObject<HTMLInputElement | null>
  changed: () => void
  attachments: Att[]
  /** Adresse eines Bildes aus einem Anhang (Verzeichnis der Blobs der Notiz) */
  blobBase: string
  upload: (files: FileList) => void
  openAttachment: (name: string) => boolean
  /** Notiz löschen wie der Löschen-Befehl (Papierkorb, Rückgängig); fehlt, wenn das nicht geht */
  onTrash?: () => void
  /** Zur Liste zurück (Handy, Kartenansicht) */
  onOverview?: () => void
  say: (text: string) => void
}

/** Alles zusammen: Tastaturbelegung, Kalender, Suchleiste, Anhangdialog. `ui` gehört ins JSX des Editors. */
export function useNoteParity(o: ParityOptions) {
  const ctx = useRef(o)
  ctx.current = o
  const [pop, setPop] = useState<{ at: { x: number; y: number }; preset: Date; caret: Range | null; replace: HTMLElement | null } | null>(null)
  const [find, setFind] = useState<FindOpen | null>(null)
  const [attDlg, setAttDlg] = useState<Range | null | false>(false)
  const [rootEl, setRootEl] = useState<HTMLElement | null>(null)

  useEffect(() => { setRootEl(featureOn('noteparity') ? o.root.current : null) }, [o.noteId]) // eslint-disable-line react-hooks/exhaustive-deps
  // „Alle ersetzen“ ist für den Browser je Fundstelle ein eigener Schritt; Strg+Z und Strg+Y nehmen sie zusammen, auch bei geschlossener Suchleiste
  const bulk = useRef<BulkEdit | null>(null)
  useEffect(() => rootEl ? groupUndo(rootEl, bulk) : undefined, [rootEl])

  const openPicker = (caret: Range | null, preset: Date, replace: HTMLElement | null) => {
    const root = ctx.current.root.current
    if (!root) return
    const r = caret ?? (replace ? (() => { const x = document.createRange(); x.selectNode(replace); return x })() : null)
    const rect = r ? Array.from(r.getClientRects()).pop() ?? elOf(r.startContainer)?.getBoundingClientRect() : root.getBoundingClientRect()
    setPop({ at: { x: rect ? rect.left : 40, y: rect ? rect.bottom + 4 : 40 }, preset, caret: caret ? caret.cloneRange() : null, replace })
  }
  const openFind = (replace: boolean) => {
    const root = ctx.current.root.current
    if (!root) return
    const s = sel()
    const inRoot = !!s?.rangeCount && root.contains(s.anchorNode)
    const text = inRoot ? s!.toString() : ''
    setFind(old => ({ replace: replace || !!old?.replace, seed: text && !text.includes('\n') && text.length <= 200 ? text.replace(/\r/g, '') : '',
      from: inRoot ? s!.getRangeAt(0).cloneRange() : old?.from ?? null, nonce: (old?.nonce ?? 0) + 1 }))
  }
  const insertAttachment = (a: Att, at: Range | null) => {
    const root = ctx.current.root.current
    if (!root) return
    if ((a.mime ?? '').startsWith('image/')) {
      root.focus(); if (at && root.contains(at.startContainer)) setRange(at)
      document.execCommand('insertHTML', false, `<p><img src="${ctx.current.blobBase}/${encodeURIComponent(a.blob)}" data-blob="${esc(a.blob)}" style="max-width:100%" /></p>`)
    } else insertMacro(root, a.name, at, null)
    ctx.current.changed()
  }

  useEffect(() => {
    const root = o.root.current
    if (!root || o.noteId === undefined || !featureOn('noteparity')) return
    const pane = root.parentElement?.parentElement
    const onBeforeInput = (e: InputEvent) => {
      if (ctx.current.readOnly || e.inputType !== 'insertText' || e.data !== '/') return
      const s = sel()
      if (!s?.rangeCount || !s.isCollapsed) return
      const r = s.getRangeAt(0), n = r.startContainer
      if (n.nodeType !== 3 || r.startOffset < 1 || n.textContent![r.startOffset - 1] !== '/' || protectedEl(n.parentElement!)) return
      // „//“: das erste Zeichen wieder weg, das zweite gar nicht erst einfügen
      e.preventDefault()
      const x = document.createRange(); x.setStart(n, r.startOffset - 1); x.setEnd(n, r.startOffset)
      setRange(x); document.execCommand('delete')
      openPicker(sel()!.getRangeAt(0).cloneRange(), new Date(), null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || !(e.target instanceof Node) || !pane?.contains(e.target)) return
      const c = ctx.current
      const inRoot = root.contains(e.target)
      const k = e.key
      const lower = k.length === 1 ? k.toLowerCase() : k
      const ctrl = e.ctrlKey || e.metaKey
      const done = () => { e.preventDefault(); e.stopPropagation() }
      // Im ganzen Editor: Suchen, Löschen, Titel, Übersicht
      if (ctrl && !e.altKey && !e.shiftKey && lower === 'f') { done(); openFind(false); return }
      if (ctrl && !e.altKey && !e.shiftKey && lower === 'h') { done(); if (c.readOnly) openFind(false); else openFind(true); return }
      if (ctrl && !e.altKey && e.shiftKey && lower === 'f') { if (c.onOverview) { done(); c.onOverview() } return }
      if (ctrl && !e.altKey && !e.shiftKey && lower === 'd') { if (c.onTrash) { done(); c.onTrash() } return }
      if (k === 'F2' && !ctrl && !e.altKey && !e.shiftKey && e.target !== c.titleRef.current) { done(); c.titleRef.current?.focus(); c.titleRef.current?.select(); return }
      if (!inRoot || c.readOnly) return
      // Im Text
      if (ctrl && !e.altKey && (k === '+' || k === '=' || k === '-' || k === '_')) { done(); if (changeFontSize(root, k === '+' || k === '=' ? 2 : -2)) c.changed(); return }
      if (ctrl && e.shiftKey && !e.altKey && lower === 'a') { done(); if (toggleTasks(root)) c.changed(); return }
      if (ctrl && !e.shiftKey && !e.altKey && lower === 'm') { done(); const s = sel(); setAttDlg(s?.rangeCount && root.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null); return }
      if ((k === 'Backspace' || k === 'Delete') && !e.altKey) {
        const m = macroNear(root, k === 'Delete')
        if (m) { done(); deleteMacro(root, m); c.changed() }
        return
      }
      if (e.altKey && e.shiftKey && !ctrl && k.startsWith('Arrow')) {
        done()
        if (k === 'ArrowRight' || k === 'ArrowLeft') { if (indent(root, k === 'ArrowRight', c.say)) c.changed() }
        else if (moveLine(root, k === 'ArrowUp')) c.changed()
        return
      }
      if (ctrl || e.altKey) return
      if (k === ' ' && !e.shiftKey) { if (autoList(root)) done(); return }
      if (k === 'Enter' && !e.shiftKey) {
        const s = sel()
        const b = s?.rangeCount && root.contains(s.anchorNode) ? leafBlock(root, s.anchorNode) : null
        if (b && !protectedEl(b) && isCode(b)) { done(); document.execCommand('insertLineBreak'); return }
        if (continueTask(root)) done()
      }
    }
    const onClick = (e: MouseEvent) => {
      const m = macroAt(root, e.target as Node)
      if (!m || ctx.current.readOnly && parseMacroDate(macroText(m))) return
      const text = macroText(m), date = parseMacroDate(text)
      if (date) { e.preventDefault(); openPicker(null, date, m) }
      else if (!ctx.current.openAttachment(text)) ctx.current.say(`${t('Zu „{name}“ gibt es in dieser Notiz keinen Anhang mehr.', { name: text })} ${t('Vermutlich wurde er entfernt. Der Verweis im Text kann gelöscht werden.')}`)
    }
    // Die Hand zeigt, wo ein Klick etwas auslöst
    const onMove = (e: MouseEvent) => { const want = macroAt(root, e.target as Node) ? 'pointer' : ''; if (root.style.cursor !== want) root.style.cursor = want }
    root.addEventListener('beforeinput', onBeforeInput)
    root.addEventListener('click', onClick)
    root.addEventListener('mousemove', onMove)
    document.addEventListener('keydown', onKey, true)
    return () => {
      root.removeEventListener('beforeinput', onBeforeInput)
      root.removeEventListener('click', onClick)
      root.removeEventListener('mousemove', onMove)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [o.noteId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Notizwechsel: Leiste und Kalender schließen
  useEffect(() => { setFind(null); setPop(null); setAttDlg(false) }, [o.noteId])

  const root = featureOn('noteparity') ? o.root.current : null
  return {
    indent: (deeper: boolean) => { if (root && indent(root, deeper, o.say)) o.changed() },
    ui: <>
      {pop && root && <DatePopup at={pop.at} preset={pop.preset}
        onClose={() => { const p = pop; setPop(null); root.focus(); if (p.caret && root.contains(p.caret.startContainer)) setRange(p.caret) }}
        onPick={d => { const p = pop; setPop(null); insertMacro(root, fmtMacroDate(d), p.caret, p.replace); o.changed() }} />}
      {attDlg !== false && <AttachmentDialog attachments={o.attachments} onClose={() => { const at = attDlg; setAttDlg(false); root?.focus(); if (at && root?.contains(at.startContainer)) setRange(at) }}
        onAdd={files => o.upload(files)} onPick={a => { const at = attDlg || null; setAttDlg(false); insertAttachment(a, at) }} />}
    </>,
    /** Suchleiste: gehört zwischen Menüleiste und Text */
    findBar: find && rootEl ? <FindBar key={o.noteId} bulk={bulk} root={rootEl} readOnly={o.readOnly} open={find} onClose={() => setFind(null)} /> : null,
  }
}
// [/feature:noteparity]
