// Rechnende Tabelle im Dokument bearbeiten: das Raster der Tabelle liegt über ihr im Blatt, das Menüband wechselt auf ihre Befehle.
// Jede Änderung geht als Einzelschritt in das Dokument (calcTr) und damit in denselben Verlauf wie der Text.
import { MenuDivider, MenuItem, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { AlignCenterVertical20Regular, FontDecrease20Regular, FontIncrease20Regular, AlignTop20Regular, Autosum24Regular, BorderAll20Regular, BorderBottom20Regular, BorderLeft20Regular, BorderNone20Regular, BorderOutside20Regular, BorderOutsideThick20Regular, BorderRight20Regular, BorderTop20Regular, Checkmark24Regular, ClipboardMore20Regular, ClipboardPaste24Regular, Copy20Regular, CurrencyDollarEuro20Regular, Cut20Regular, DecimalArrowLeft20Regular, DecimalArrowRight20Regular, EyeOff24Regular, Filter20Regular, FilterDismiss20Regular, MathFormula24Regular, PaintBrush20Regular, TableCellsMerge20Regular, TableCellsSplit20Regular, TableDeleteRow24Regular, TableDismiss20Regular, TableInsertColumn20Regular, TableInsertRow20Regular, TableInsertRow24Regular, TextAlignCenter20Regular, TextAlignLeft20Regular, TextAlignRight20Regular, TextBold20Regular, TextClearFormatting20Regular, TextItalic20Regular, TextPercent20Regular, TextStrikethrough20Regular, TextUnderline20Regular } from '@fluentui/react-icons'
import { closeHistory } from 'prosemirror-history'
import type { EditorView } from 'prosemirror-view'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { lang, locale, t } from '../../i18n'
import { useIsMobile } from '../../shell/mobile'
import { Ribbon, RibbonDivider } from '../../shell/Ribbon'
import { keyOf, parseKey, toLocal } from '../formula.ts'
import { type Border, borderOps, COL_W, keysOf } from '../grid.ts'
import { formatName } from '../cellFormatText.ts' // [feature:cellformat]
import { isPct, type NumberFormat, type Op, show, type Table } from '../table.ts'
import { family, FONTS, gone, SIZES, TableFormulaBar, TableGrid, useTableGrid } from '../TableGrid'
import { useTones } from '../tones.ts'
import { boxHtml, CALC_COLS, CALC_ROWS, type Lines, readBox, rowBelow, sizeOf } from './calc.ts'
import { calcsOf, calcTr, fieldsOf, type Found } from './calcTools.ts'
import type { undo } from './commands'
import { undo as undoStep } from './undoSafe'
import { useParts } from './parts'
import type { Other } from '../people.ts'

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF']
const useStyles = makeStyles({
  panel: { position: 'absolute', zIndex: 2, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', paddingTop: '6px', overflow: 'hidden', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow28, border: `1px solid ${tokens.colorBrandStroke1}` },
  full: { position: 'absolute', inset: 0, borderRadius: 0, border: 'none', boxShadow: 'none' },
})

export interface CalcApi { commit: () => void; editing: () => boolean; step: (c: typeof undo) => void; /** Schritte anderer: Auswahl und offene Eingabe mitführen */ follow: (ops: Op[]) => void }
/** cell: Zelle, die beim Öffnen ausgewählt ist */
export default function CalcPanel({ id, cell, view, stage, scale, ribbon, ribbonClass, api, others, onSelect, onClose, onNote }: {
  id: string; cell: string | null; view: EditorView; stage: HTMLElement; scale: number; ribbon: HTMLElement | null; ribbonClass: string
  api: React.MutableRefObject<CalcApi | null>; onClose: () => void; onNote: (text: string) => void
  others: Other[]; onSelect: (sel: string) => void
}) {
  const s = useStyles(), mobile = useIsMobile(), tone = useTones(), p = useParts(tone)
  const now = calcsOf(view.state.doc).get(id), last = useRef<Found>(now!)
  if (now) last.current = now
  const { attrs } = last.current, table = attrs.table, sheet = table.sheets[0], size = sizeOf(attrs), zoom = mobile ? 1 : Math.min(2, Math.max(0.7, scale))
  useEffect(() => { if (!now) onClose() }) // Die Tabelle wurde gelöscht, etwa durch Rückgängig

  const send = (ops: Op[], set: Parameters<typeof calcTr>[3] = {}, moved?: Map<string, string>): Table => {
    const tr = calcTr(view.state, id, ops, set, moved)
    if (!tr) onNote(t('Eine Tabelle im Text kann bis zu {r} Zeilen und {c} Spalten haben.', { r: CALC_ROWS.toLocaleString(locale), c: CALC_COLS }))
    else view.dispatch(tr)
    return calcsOf(view.state.doc).get(id)?.attrs.table ?? table
  }
  /** Ausschneiden und Einfügen: Wertfelder im Text ziehen mit um */
  const movedBy = (ops: Op[]): Map<string, string> | undefined => {
    const clip = g.st.current.clip, vals = ops.filter(o => o.t === 'val')
    if (!clip?.cut || vals.length < 2) return undefined
    const to = Object.keys(vals[vals.length - 1].c).map(parseKey), r = Math.min(...to.map(x => x.row)), c = Math.min(...to.map(x => x.col))
    return new Map(keysOf(clip.box).map(k => { const x = parseKey(k); return [k, keyOf(x.row - clip.box.r1 + r, x.col - clip.box.c1 + c)] }))
  }
  /** Am Rand Eingefügtes gehört zur Tabelle */
  const grow = (ops: Op[]): Parameters<typeof calcTr>[3] => { const o = ops.length === 1 ? ops[0] : null; return o?.t === 'ins' && o.at === (o.axis === 'row' ? size.rows : size.cols) ? o.axis === 'row' ? { rows: size.rows + o.n } : { cols: size.cols + o.n } : {} }
  const g = useTableGrid({
    table, write: true, zoom, onNote, others, onSelect, onOps: ops => send(ops, grow(ops), movedBy(ops)),
    onSwap: make => { undoStep(view.state, view.dispatch); return send(make(calcsOf(view.state.doc).get(id)!.attrs.table)) },
    frame: { ...size, hidden: attrs.priv, hint: t('Nur für mich'), font: 'Arial, Helvetica, sans-serif' }, html: { write: b => boxHtml(table, sheet.id, attrs.priv, b), read: h => readBox(h, false) },
  })
  const live = useRef(g); live.current = g
  const { sel, box, act, restyle, toggle, style: look } = g
  api.current = {
    follow: ops => { const c = calcsOf(view.state.doc).get(id); if (c) g.follow(ops, c.attrs.table) },
    commit: g.commit, editing: () => !!g.st.current.edit,
    step: c => {
      const old = last.current.attrs.table
      c(view.state, view.dispatch, view)
      const after = calcsOf(view.state.doc).get(id)?.attrs.table
      if (!after || after === old) return
      // Dorthin, wo sich etwas geändert hat
      const a = old.sheets[0].cells, b = after.sheets[0].cells, key = [...Object.keys(b), ...Object.keys(a)].find(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
      g.showChange(key ? [{ t: 'val', s: sheet.id, c: { [key]: null } }] : [], after)
    },
  }
  const start = () => { const x = parseKey(cell ?? 'A1'); g.select({ a: x, f: x }); g.focusGrid(); requestAnimationFrame(() => requestAnimationFrame(() => live.current.reveal(x))) } // nochmals, wenn die ganze Höhe gezeichnet ist
  useEffect(() => { if (mobile) start(); return () => { api.current = null } }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------- Lage ----------------

  const first = useRef<number | null>(null)
  const root = useRef<HTMLDivElement>(null), [at, setAt] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const widths = Array.from({ length: size.cols }, (_, c) => Math.round((sheet.cols?.[c] ?? COL_W) * zoom)).reduce((a, b) => a + b, 0), tall = g.geo.top(size.rows)
  useLayoutEffect(() => {
    if (mobile) return
    const place = () => {
      const c = calcsOf(view.state.doc).get(id), el = c && view.nodeDOM(c.pos) as HTMLElement | null
      if (!el) return
      const r = (el.firstElementChild ?? el).getBoundingClientRect(), o = stage.getBoundingClientRect(), bar = 44
      const width = Math.min(stage.clientWidth - 24, widths + g.rw + 74), height = Math.min(stage.clientHeight - 24, Math.max(230, tall + bar + g.hh + g.rh + 18))
      const next = { width, height, left: Math.round(Math.min(Math.max(12, r.left - o.left + stage.scrollLeft - g.rw), stage.scrollLeft + stage.clientWidth - width - 12)), top: 0 }
      // Auf der Tabelle; bei einer langen dort, wo gerade gelesen wird
      first.current ??= stage.scrollTop
      const top = r.top - o.top + stage.scrollTop - bar - g.hh
      next.top = Math.round(Math.max(8, Math.min(Math.max(top, first.current + 12), Math.max(top, top + r.height + bar + g.hh - height))))
      setAt(x => x && x.left === next.left && x.top === next.top && x.width === next.width && x.height === next.height ? x : next)
    }
    place()
    const watch = new ResizeObserver(place); watch.observe(stage); watch.observe(view.dom)
    return () => watch.disconnect()
  }, [id, widths, tall, zoom, mobile, g.rw]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRef(false)
  useLayoutEffect(() => {
    if (!at || shown.current) return
    shown.current = true
    start() // erst jetzt: Unsichtbares nimmt keinen Fokus an, und die Zelle soll im fertigen Ausschnitt liegen
    // Ganz ins Bild holen
    if (at.top + at.height > stage.scrollTop + stage.clientHeight) stage.scrollTop = at.top + at.height - stage.clientHeight + 12
    if (at.top < stage.scrollTop) stage.scrollTop = at.top - 8
  }, [at]) // eslint-disable-line react-hooks/exhaustive-deps

  const done = () => { g.commit(); onClose() }
  /** Offenes Menü, Auswahlfeld oder Dialog über dem Rahmen: Escape gilt dort. Der Editor selbst ist auch ein Dialog, enthält aber den Rahmen. */
  const inside = (x: HTMLElement) => { const c = x.closest('[role=menu],[role=listbox],[role=dialog],[role=alertdialog],.fui-PopoverSurface,[aria-expanded=true]'); return !!c && !c.contains(root.current) }
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Escape' && !g.st.current.edit && !g.st.current.clip && !g.st.current.paint && !inside(e.target as HTMLElement)) { e.preventDefault(); e.stopPropagation(); done() } }

  // ---------------- Befehle ----------------

  const inCols = Array.from({ length: Math.min(box.c2, size.cols - 1) - box.c1 + 1 }, (_, i) => box.c1 + i), priv = inCols.length > 0 && inCols.every(c => attrs.priv.includes(c))
  const togglePriv = () => {
    const next = priv ? attrs.priv.filter(c => !inCols.includes(c)) : [...new Set([...attrs.priv, ...inCols])].sort((a, b) => a - b)
    send([], { priv: next })
    if (priv) return
    const used = fieldsOf(view.state.doc).some(f => f.node.attrs.table === id && f.node.attrs.cell && inCols.includes(parseKey(f.node.attrs.cell).col))
    onNote(used ? t('Werte aus diesen Spalten, die im Text stehen, bleiben für alle sichtbar.') : t('In Druck, PDF und beim Kopieren fehlen diese Spalten. In der Datei bleiben sie enthalten.'))
  }
  /** Neue Zeile oder Spalte hinter der Auswahl; sie sieht aus wie die davor */
  const below = () => { const r = Math.min(box.r2, size.rows - 1); send(rowBelow(sheet, r), r >= size.rows - 1 ? { rows: size.rows + 1 } : {}); g.select({ a: { row: r + 1, col: sel.whole ? 0 : sel.a.col }, f: { row: r + 1, col: sel.whole ? 0 : sel.a.col } }) }
  const right = () => {
    const c = Math.min(box.c2, size.cols - 1), style = Object.fromEntries(Object.entries(sheet.cells).flatMap(([k, x]) => { const q = parseKey(k); return q.col === c && x.s ? [[keyOf(q.row, c + 1), x.s]] : [] })), w = sheet.cols?.[c]
    send([{ t: 'ins', s: sheet.id, axis: 'col', at: c + 1, n: 1 }, ...(Object.keys(style).length ? [{ t: 'style', s: sheet.id, c: style } as Op] : []), ...(w ? [{ t: 'width', s: sheet.id, c: { [c + 1]: w } } as Op] : [])], c >= size.cols - 1 ? { cols: size.cols + 1 } : {})
    g.select({ a: { row: sel.whole ? 0 : sel.a.row, col: c + 1 }, f: { row: sel.whole ? 0 : sel.a.row, col: c + 1 } })
  }
  const remove = () => { const c = calcsOf(view.state.doc).get(id); g.cancel(); onClose(); if (c) view.dispatch(closeHistory(view.state.tr.delete(c.pos, c.pos + 1)).scrollIntoView()) }
  const border = (k: Border) => act(() => { const b = g.range(); if (b) g.apply(borderOps(sheet, b, k)) })
  // [feature:cellformat]
  const nfName = formatName
  // [feature:cellformat:else]
  // const nfName = (nf?: NumberFormat) => !nf ? t('table|Standard') : nf.k === 'num' ? t('table|Zahl') : nf.k === 'cur' ? t('Währung') : nf.k === 'pct' ? t('table|Prozent') : nf.k === 'date' ? t('table|Datum') : t('table|Text')
  // [/feature:cellformat]
  // [feature:cellformat]
  /** Halbe Größen (13,5) aus „Zellen formatieren“ brauchen mehr Platz */
  const sizeText = String(look.fs ?? '–').replace('.', lang === 'de' ? ',' : '.'), sizeRoom = g.openFormat ? 70 : 60
  // [feature:cellformat:else]
  // const sizeText = String(look.fs ?? '–'), sizeRoom = 60
  // [/feature:cellformat]
  const formats: [string, NumberFormat | undefined][] = [[t('table|Standard'), undefined], [t('table|Zahl'), { k: 'num', d: 2 }], ...CURRENCIES.map(c => [t('Währung') + ' ' + c, { k: 'cur', cur: c }] as [string, NumberFormat]), [t('table|Prozent'), { k: 'pct', d: 0 }], [t('table|Datum'), { k: 'date' }], [t('table|Text'), { k: 'text' }]]
  const btn = (label: string, I: Parameters<typeof p.button>[1], run: () => void, x?: Parameters<typeof p.button>[2], on = false) => p.button(label, I, x, { on, run: act(run) })
  const LINES: [Lines, string][] = [['all', t('Alle Linien')], ['rows', t('Nur waagerechte Linien')], ['none', t('Keine Linien')]]
  const fn = sel.whole ? undefined : true

  const bar = <Ribbon wrapClassName={ribbonClass}>
    {p.big(t('Fertig'), Checkmark24Regular, 'calc', done)}
    <RibbonDivider />
    {p.big(t('Einfügen'), ClipboardPaste24Regular, 'clip', () => { g.commit(); void g.pasteButton() })}
    {p.stack(p.button(t('Ausschneiden'), Cut20Regular, 'clip', { run: () => { g.commit(); g.copyButton(true) } }), <>{p.button(t('Kopieren'), Copy20Regular, 'clip', { run: () => { g.commit(); g.copyButton(false) } })}{p.button(t('Inhalte einfügen …'), ClipboardMore20Regular, 'clip', { run: g.openSpecial })}{mobile && btn(t('Format übertragen'), PaintBrush20Regular, g.pickPaint, 'clip', !!g.st.current.paint)}</>)}
    {!mobile && p.stack(btn(t('Format übertragen'), PaintBrush20Regular, g.pickPaint, 'clip', !!g.st.current.paint), btn(t('Formatierung entfernen'), TextClearFormatting20Regular, g.clearFormat, 'color'))}
    <RibbonDivider />
    {p.stack(<>
      {p.pick(t('Schriftart'), look.ff ?? t('Schrift des Textes'), 150, <><MenuItem onClick={act(() => restyle({ ff: gone }))}>{t('Schrift des Textes')}</MenuItem>{FONTS.map(([x]) => <MenuItem key={x} onClick={act(() => restyle({ ff: x }))}><span style={{ fontFamily: family({ ff: x }) }}>{x}</span></MenuItem>)}</>)}
      {p.pick(t('Schriftgröße'), sizeText, sizeRoom, <><MenuItem onClick={act(() => restyle({ fs: gone }))}>{t('Größe des Textes')}</MenuItem>{SIZES.map(x => <MenuItem key={x} onClick={act(() => restyle({ fs: x }))}>{x}</MenuItem>)}</>)}
      {btn(t('Schrift vergrößern'), FontIncrease20Regular, () => g.scaleFont(1), 'color')}
      {btn(t('Schrift verkleinern'), FontDecrease20Regular, () => g.scaleFont(-1), 'color')}
    </>, <>
      {btn(t('Fett'), TextBold20Regular, () => toggle('b'), undefined, !!look.b)}
      {btn(t('Kursiv'), TextItalic20Regular, () => toggle('i'), undefined, !!look.i)}
      {btn(t('Unterstrichen'), TextUnderline20Regular, () => toggle('u'), undefined, !!look.u)}
      {btn(t('Durchgestrichen'), TextStrikethrough20Regular, () => toggle('st'), undefined, !!look.st)}
      {p.color('text', t('Schriftfarbe'), 'color', look.c, t('doc|Automatisch'), c => act(() => restyle({ c: c ?? gone }))())}
      {p.color('fill', t('Füllfarbe'), 'color', look.bg, t('Keine Füllung'), c => act(() => restyle({ bg: c ?? gone }))())}
    </>)}
    <RibbonDivider />
    {p.stack(<>
      {btn(t('table|Oben'), AlignTop20Regular, () => restyle({ va: look.va === 'top' ? gone : 'top' }), undefined, look.va === 'top')}
      {btn(t('table|Mitte'), AlignCenterVertical20Regular, () => restyle({ va: look.va === 'middle' ? gone : 'middle' }), undefined, look.va === 'middle')}
      {p.menu(p.button(t('Rahmen'), BorderAll20Regular), <>
        {LINES.map(([k, label]) => <MenuItem key={k} icon={attrs.lines === k ? <Checkmark24Regular style={{ width: 20, height: 20 }} /> : <span />} onClick={act(() => { send([], { lines: k }) })}>{label}</MenuItem>)}
        <MenuItem icon={<BorderBottom20Regular />} onClick={border('bottom')}>{t('Rahmen unten')}</MenuItem>
        <MenuItem icon={<BorderTop20Regular />} onClick={border('top')}>{t('Rahmen oben')}</MenuItem>
        <MenuItem icon={<BorderLeft20Regular />} onClick={border('left')}>{t('Rahmen links')}</MenuItem>
        <MenuItem icon={<BorderRight20Regular />} onClick={border('right')}>{t('Rahmen rechts')}</MenuItem>
        <MenuItem icon={<BorderAll20Regular />} onClick={border('all')}>{t('Alle Rahmenlinien')}</MenuItem>
        <MenuItem icon={<BorderOutside20Regular />} onClick={border('outer')}>{t('Rahmen außen')}</MenuItem>
        <MenuItem icon={<BorderOutsideThick20Regular />} onClick={border('thick')}>{t('Dicker Rahmen außen')}</MenuItem>
        <MenuItem icon={<BorderNone20Regular />} onClick={border('none')}>{t('Kein Rahmen')}</MenuItem>
        {g.openFormat && <><MenuDivider /><MenuItem icon={<BorderAll20Regular />} onClick={act(() => g.openFormat!('border'))}>{t('Weitere Rahmen …')}</MenuItem></>} {/* [feature:cellformat] */}
      </>)}
    </>, <>
      {btn(t('Linksbündig'), TextAlignLeft20Regular, () => restyle({ al: look.al === 'left' ? gone : 'left' }), undefined, look.al === 'left')}
      {btn(t('Zentriert'), TextAlignCenter20Regular, () => restyle({ al: look.al === 'center' ? gone : 'center' }), undefined, look.al === 'center')}
      {btn(t('Rechtsbündig'), TextAlignRight20Regular, () => restyle({ al: look.al === 'right' ? gone : 'right' }), undefined, look.al === 'right')}
      {p.menu(p.button(t('Zellen verbinden'), TableCellsMerge20Regular, 'color', { on: !!g.merges.at(sel.a.row, sel.a.col) }), <>
        <MenuItem icon={<TableCellsMerge20Regular style={{ color: tone.color }} />} disabled={!!sel.whole || g.alone(box)} onClick={act(() => g.merge({ center: true }))}>{t('Verbinden und zentrieren')}</MenuItem>
        <MenuItem icon={<TableCellsMerge20Regular style={{ color: tone.color }} />} disabled={!!sel.whole || g.alone(box)} onClick={act(() => g.merge())}>{t('Zellen verbinden')}</MenuItem>
        <MenuItem icon={<TableCellsSplit20Regular style={{ color: tone.color }} />} disabled={!g.merges.list.some(m => m.r1 <= box.r2 && m.r2 >= box.r1 && m.c1 <= box.c2 && m.c2 >= box.c1)} onClick={act(g.unmerge)}>{t('Verbund auflösen')}</MenuItem>
      </>)}
    </>)}
    <RibbonDivider />
    {p.stack(
      // [feature:cellformat]
      p.pick(t('Zahlenformat'), nfName(look.nf), 128, <>{formats.map(([label, nf]) => <MenuItem key={label} secondaryContent={nf?.k === 'text' ? undefined : show(nf?.k === 'date' ? 46371 : nf?.k === 'pct' ? 0.25 : 1234.5, nf, lang)} onClick={act(() => restyle({ nf: nf ?? gone }))}>{label}</MenuItem>)}{g.openFormat && <><MenuDivider /><MenuItem onClick={act(() => g.openFormat!('num'))}>{t('Weitere Formate …')}</MenuItem></>}</>),
      // [feature:cellformat:else]
      // p.pick(t('Zahlenformat'), nfName(look.nf), 128, formats.map(([label, nf]) => <MenuItem key={label} secondaryContent={nf?.k === 'text' ? undefined : show(nf?.k === 'date' ? 46371 : nf?.k === 'pct' ? 0.25 : 1234.5, nf, lang)} onClick={act(() => restyle({ nf: nf ?? gone }))}>{label}</MenuItem>)),
      // [/feature:cellformat]
      <>
        {btn(t('Währung'), CurrencyDollarEuro20Regular, () => restyle({ nf: look.nf?.k === 'cur' ? gone : { k: 'cur', cur: 'EUR' } }), 'number', look.nf?.k === 'cur')}
        {btn(t('table|Prozent'), TextPercent20Regular, () => restyle({ nf: isPct(look.nf) ? gone : { k: 'pct', d: 0 } }), 'number', isPct(look.nf))}
        {btn(t('Weniger Nachkommastellen'), DecimalArrowLeft20Regular, () => g.decimals(-1), 'number')}
        {btn(t('Mehr Nachkommastellen'), DecimalArrowRight20Regular, () => g.decimals(1), 'number')}
      </>)}
    <RibbonDivider />
    {p.big(t('table|Summe'), Autosum24Regular, 'calc', act(() => g.autosum()), { off: !fn })}
    {p.bigMenu(t('Weitere Berechnungen'), MathFormula24Regular, 'calc', ([['AVERAGE', t('Mittelwert')], ['COUNT', t('table|Anzahl')], ['MIN', t('Kleinster Wert')], ['MAX', t('Größter Wert')]]).map(([f, label]) => <MenuItem key={f} secondaryContent={toLocal(f, lang) === label.toUpperCase() ? undefined : toLocal(f, lang)} onClick={act(() => g.autosum(f))}>{label}</MenuItem>), !fn)}
    <RibbonDivider />
    {p.stack(btn(t('Filter'), Filter20Regular, g.toggleFilter, 'number', !!sheet.filter), p.button(t('Alle Zeilen zeigen'), FilterDismiss20Regular, 'number', { off: !sheet.filter?.hide, run: act(g.showAll) }))}
    <RibbonDivider />
    {p.bigMenu(t('Zeilen und Spalten einfügen'), TableInsertRow24Regular, 'insert', <>
      {sel.whole !== 'col' && <MenuItem icon={<TableInsertRow20Regular style={{ color: tone.insert }} />} onClick={act(below)}>{t('Zeile darunter einfügen')}</MenuItem>}
      {sel.whole !== 'row' && <MenuItem icon={<TableInsertColumn20Regular style={{ color: tone.insert }} />} onClick={act(right)}>{t('Spalte rechts einfügen')}</MenuItem>}
      {g.insertMenu}</>)}
    {p.bigMenu(t('Zeilen und Spalten löschen'), TableDeleteRow24Regular, 'remove', <>{g.deleteMenu}<MenuDivider /><MenuItem icon={<TableDismiss20Regular style={{ color: tone.remove }} />} onClick={remove}>{t('Tabelle löschen')}</MenuItem></>)}
    <RibbonDivider />
    {p.big(t('Nur für mich'), EyeOff24Regular, 'color', act(togglePriv), { on: priv, off: !inCols.length })}
  </Ribbon>

  return <>
    {ribbon && createPortal(bar, ribbon)}
    <div ref={root} data-calc-panel="" className={mergeClasses(s.panel, mobile && s.full)} style={mobile ? undefined : at ?? { visibility: 'hidden', width: 400, height: 240 }} onKeyDownCapture={onKey} role="region" aria-label={t('Rechnende Tabelle')}>
      <TableFormulaBar g={g} />
      <TableGrid g={g} />
    </div>
  </>
}
