// Menüband der Tabelle: Reiter mit großen Knöpfen und zweizeiligen Blöcken gleicher Höhe; auf dem Handy eine Zeile mit Auswahl des Reiters.
import { Button, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { TextDirectionHorizontalLeft20Regular, TextDirectionRotate270Right20Regular, TextDirectionRotate315Right20Regular, TextDirectionRotate45Right20Regular, TextDirectionRotate90Right20Regular, TextDirectionVertical20Regular, TextIndentDecrease20Regular, TextIndentIncrease20Regular, FontDecrease20Regular, FontIncrease20Regular, CheckboxChecked24Regular, TextBulletListSquareEdit24Regular, ArrowAutofitHeight24Regular, ArrowAutofitWidth24Regular, ArrowFit20Regular, ArrowSplit24Regular, ArrowAutofitDown24Regular, TableResizeRow20Regular, TableResizeColumn20Regular, TableCellsSplit20Regular, ArrowSort24Regular, Image24Regular, CommentAdd24Regular, CommentMultiple24Regular, EyeOff24Regular, Search24Regular, TableCellsMerge20Regular, TableFreezeColumn24Regular, TableFreezeColumnAndRow24Regular, TableFreezeColumnAndRowDismiss24Regular, TableFreezeRow24Regular, Filter24Regular, FilterDismiss24Regular, TextSortAscending24Regular, TextSortDescending24Regular, AlignBottom20Regular, AlignCenterVertical20Regular, AlignTop20Regular, Autosum24Regular, BorderAll20Regular, BorderBottom20Regular, BorderLeft20Regular, BorderNone20Regular, BorderOutside20Regular, BorderOutsideThick20Regular, BorderRight20Regular, BorderTop20Regular, ChevronDown16Regular, ClipboardMore20Regular, ClipboardPaste24Regular, Copy20Regular, CurrencyDollarEuro20Regular, Cut20Regular, DecimalArrowLeft20Regular, DocumentAdd24Regular, TableDeleteColumn24Regular, TableDeleteRow24Regular, TableStackAbove24Regular, TableStackBelow24Regular, TableStackLeft24Regular, TableStackRight24Regular, DecimalArrowRight20Regular, MathFormula24Regular, PaintBrush20Regular, TextAlignCenter20Regular, TextAlignLeft20Regular, TextAlignRight20Regular, TextBold20Regular, TextClearFormatting20Regular, TextItalic20Regular, TextPercent20Regular, TextStrikethrough20Regular, TextUnderline20Regular, TextWrap24Regular, type FluentIcon } from '@fluentui/react-icons'
import { GroupDismiss24Regular, GroupList24Regular } from '@fluentui/react-icons' // [feature:xlsxprint]
import { TableSettings24Regular } from '@fluentui/react-icons' // [feature:tablepivot]
// [feature:tablecharts]
import { DataBarVertical24Regular } from '@fluentui/react-icons'
import { featureOn as chartsOn } from '../api'
// [/feature:tablecharts]
// [feature:tablesmartart]
import { Organization24Regular } from '@fluentui/react-icons'
import { featureOn as smartOn } from '../api'
// [/feature:tablesmartart]
import { lang, t } from '../i18n'
import { sourceItems } from './PictureSource'
import { useIsMobile } from '../shell/mobile'
import { Ribbon, RibbonButton, RibbonDivider } from '../shell/Ribbon'
import { PrintRibbonButton } from './PrintDialog' // [feature:officeprint]
import { featureOn as printOn } from '../api' // [feature:officeprint]
// [feature:officeprint]
import { DocumentHeaderFooter24Regular, DocumentMargins24Regular, DocumentPageBreak24Regular, DocumentPrint24Regular, DocumentTable24Regular } from '@fluentui/react-icons'
import { openSetup } from './PageSetup'
import { AreaItems, BreakItems, TitleItems } from './PrintMarks'
import type { Op } from './table.ts'
// [/feature:officeprint]
import { CheckMenu } from './ChecksUi'
// [feature:tableformat]
import { Table24Regular } from '@fluentui/react-icons'
import { CellStylePicker } from './CellStylePicker'
import { TableStylesButton, TableTab } from './TableTools'
// [/feature:tableformat]
import { CondsMenu } from './CondsMenu'
import { FunctionPicker } from './FunctionPicker'
import { NamesButton } from './NamesDialog'
import { type Border, borderOps } from './grid.ts'
import { formatName } from './cellFormatText.ts' // [feature:cellformat]
import { isPct, type NumberFormat, show } from './table.ts'
import { FONTS, SIZES, SIZE, gone, family, type GridControl } from './TableGrid'
import { askText } from '../shell/context'
import { isTurn, MAX_INDENT, STACKED } from './turn.ts'
import { ColorSplit } from './ColorSplit'
import type { ColorUse } from './lastColor.ts'
import { type Tone, useTones } from './tones.ts'
import { type SheetBar, SheetRibbon } from './sheetRibbon' // [feature:officeribbon]

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF']
const useStyles = makeStyles({
  ribbon: { margin: '0 8px 8px', borderBottom: 'none', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow4, overflow: 'hidden' },
  two: { display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '4px', flexShrink: 0, padding: '0 2px' },
  row: { display: 'flex', alignItems: 'center', gap: '2px', height: '32px', flexShrink: 0, '@media (max-width: 640px)': { height: '40px' } },
  btn: { minWidth: '32px', width: '32px', height: '32px', padding: 0 },
  btnTouch: { minWidth: '40px', width: '40px', height: '40px' },
  on: { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandForeground1} 22%, transparent)`, color: tokens.colorNeutralForeground1, ':hover': { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandForeground1} 32%, transparent)`, color: tokens.colorNeutralForeground1 } },
  ico: { position: 'relative', display: 'inline-flex' },
  pick: { justifyContent: 'space-between', fontWeight: 400, padding: '0 6px 0 10px', border: `1px solid ${tokens.colorNeutralStroke2}` },
  cut: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  mobileTab: { minWidth: 0, flexShrink: 0, height: '40px', fontWeight: 600, padding: '0 8px', alignSelf: 'center' },
})
// [feature:tableformat]
export type RibbonTab = 'start' | 'insert' | 'data' | 'view' | 'table'
/** table: Die aktive Zelle steht in einer Tabelle */
export const ribbonTabs = (table = false): [RibbonTab, string][] => [['start', t('ribbon|Start')], ['insert', t('table|Einfügen')], ['data', t('table|Daten')], ['view', t('table|Ansicht')], ...(table ? [['table', t('Tabellenentwurf')] as [RibbonTab, string]] : [])]
// [feature:tableformat:else]
// export type RibbonTab = 'start' | 'insert' | 'data' | 'view'
// export const ribbonTabs = (): [RibbonTab, string][] => [['start', t('ribbon|Start')], ['insert', t('table|Einfügen')], ['data', t('table|Daten')], ['view', t('table|Ansicht')]]
// [/feature:tableformat]

// [feature:tablepivot]
export function TableRibbon({ g, tab, onTab, onSheet, sheetItems, onPivot,
  bar, // [feature:officeribbon]
}: {
  bar?: SheetBar | null // Reiter aller Office-Module // [feature:officeribbon]
  g: GridControl; tab: RibbonTab; onTab: (x: RibbonTab) => void; onSheet: () => void; /** Einträge für Blätter im Menü „Ausblenden“ */ sheetItems?: React.ReactNode; onPivot: () => void }) {
// [feature:tablepivot:else]
// export function TableRibbon({ g, tab, onTab, onSheet, sheetItems }: { g: GridControl; tab: RibbonTab; onTab: (x: RibbonTab) => void; onSheet: () => void; /** Einträge für Blätter im Menü „Ausblenden“ */ sheetItems?: React.ReactNode }) {
// [/feature:tablepivot]
  const s = useStyles(), mobile = useIsMobile(), tone = useTones()
  const { sheet, sel, act, restyle, toggle, style: look_ } = g
  let filterOn = !!sheet.filter
  const marks = { sheet, box: g.box, whole: sel.whole, run: (ops: Op[]) => act(() => g.apply(ops))() } // [feature:officeprint]
  if (g.tabs.now) filterOn = !!g.tabs.now.n.fb // [feature:tableformat]
  const keep = (e: React.MouseEvent) => e.preventDefault()
  const plainBtn = (label: string, I: FluentIcon, x?: Tone, o: { on?: boolean; off?: boolean; run?: () => void } = {}) => (
    <Button appearance="subtle" className={mergeClasses(s.btn, mobile && s.btnTouch, o.on && s.on)} icon={<span className={s.ico}><I style={x && !o.off ? { color: tone[x] } : undefined} /></span>}
      title={label} aria-label={label} aria-pressed={o.on} disabled={o.off} onMouseDown={keep} onClick={o.run && act(o.run)} />)
  const btn = (label: string, I: FluentIcon, run_: () => void, o: { on?: boolean; off?: boolean; tone?: Tone } = {}) => plainBtn(label, I, o.tone, { on: !!o.on, off: o.off, run: run_ })
  const stack = (a: React.ReactNode, b: React.ReactNode) => mobile ? <div className={s.row}>{a}{b}</div> : <div className={s.two}><div className={s.row}>{a}</div><div className={s.row}>{b}</div></div>
  const big = (label: string, I: FluentIcon, x: Tone, run_: () => void, off = false) => <RibbonButton icon={<I style={off ? undefined : { color: tone[x] }} />} label={label} disabled={off} onMouseDown={keep} onClick={act(run_)} />
  const menuBig = (label: string, I: FluentIcon, items: React.ReactNode) => <Menu>
    <MenuTrigger disableButtonEnhancement><RibbonButton icon={<I style={{ color: tone.insert }} />} label={label} onMouseDown={keep} /></MenuTrigger><MenuPopover><MenuList>{items}</MenuList></MenuPopover>
  </Menu>
  const color = (use: ColorUse, label: string, value: string | undefined, none: string, set: (c: string | null) => void) => <ColorSplit use={use} label={label} tone={tone.color} value={value} none={none} set={c => act(() => set(c))()} />
  const pick = (label: string, value: string, width: number, items: React.ReactNode) => (
    <Menu>
      <MenuTrigger disableButtonEnhancement><Button appearance="outline" className={s.pick} icon={<ChevronDown16Regular />} iconPosition="after" style={{ minWidth: width, width, height: mobile ? 36 : 30 }} aria-label={label} title={label}><span className={s.cut}>{value}</span></Button></MenuTrigger>
      <MenuPopover style={{ maxHeight: 420, overflowY: 'auto' }}><MenuList>{items}</MenuList></MenuPopover>
    </Menu>)
  // [feature:cellformat]
  const nfName = formatName
  // [feature:cellformat:else]
  // const nfName = (nf?: NumberFormat) => !nf ? t('table|Standard') : nf.k === 'num' ? t('table|Zahl') : nf.k === 'cur' ? t('Währung') : nf.k === 'pct' ? t('table|Prozent') : nf.k === 'date' ? t('table|Datum') : t('table|Text')
  // [/feature:cellformat]
  // [feature:cellformat]
  /** Halbe Größen (13,5) aus „Zellen formatieren“ brauchen mehr Platz */
  const sizeText = String(look_.fs ?? SIZE).replace('.', lang === 'de' ? ',' : '.'), sizeRoom = g.openFormat ? 70 : 60
  // [feature:cellformat:else]
  // const sizeText = String(look_.fs ?? SIZE), sizeRoom = 60
  // [/feature:cellformat]
  const formats: [string, NumberFormat | undefined, string][] = [
    [t('table|Standard'), undefined, '1234,5'], [t('table|Zahl'), { k: 'num', d: 2 }, ''], ...CURRENCIES.map(c => [t('Währung') + ' ' + c, { k: 'cur', cur: c }, ''] as [string, NumberFormat, string]),
    [t('table|Prozent'), { k: 'pct', d: 0 }, ''], [t('table|Datum'), { k: 'date' }, ''], [t('table|Text'), { k: 'text' }, ''],
  ]


  /** Einzug gehört zu links- oder rechtsbündigem Text */
  const indent = (by: number) => restyle(c => { const n = Math.max(0, Math.min(MAX_INDENT, (c?.s?.ind ?? 0) + by)); return { ind: n || gone, ...(n && c?.s?.al !== 'right' ? { al: 'left' } : {}) } })
  const askAngle = async () => {
    const x = await askText(t('Textrichtung'), String(look_.rot && look_.rot !== STACKED ? look_.rot : 30), t('Winkel von −90° (nach unten) bis 90° (nach oben)')), n = Number((x ?? '').replace('−', '-').replace(/[°\s]/g, '').replace(',', '.'))
    if (x?.trim() && Number.isFinite(n)) { const rot = Math.round(Math.max(-90, Math.min(90, n))); restyle({ rot: isTurn(rot) ? rot : gone }) }
    setTimeout(g.focusGrid)
  }
  const functions = () => <FunctionPicker onOpen={g.markCaret} onPick={g.insertFunction} onClosed={g.functionsClosed}>
    <RibbonButton icon={<MathFormula24Regular style={{ color: tone.calc }} />} label={t('table|Funktionen')} onMouseDown={keep} />
  </FunctionPicker>
  const start = () => <>
        {big(t('Einfügen'), ClipboardPaste24Regular, 'clip', () => void g.pasteButton())}
        {stack(<>
          {btn(t('Ausschneiden'), Cut20Regular, () => g.copyButton(true), { tone: 'clip' })}
          {btn(t('Kopieren'), Copy20Regular, () => g.copyButton(false), { tone: 'clip' })}
          {btn(t('Inhalte einfügen …'), ClipboardMore20Regular, g.openSpecial, { tone: 'clip' })}
        </>, <>
          {btn(t('Format übertragen'), PaintBrush20Regular, g.pickPaint, { on: !!g.st.current.paint, tone: 'color' })}
          {btn(t('Formatierung entfernen'), TextClearFormatting20Regular, g.clearFormat, { tone: 'color' })}
        </>)}
        <RibbonDivider />
        {stack(<>
          {pick(t('Schriftart'), look_.ff ?? t('table|Standard'), 132, <>
            <MenuItem onClick={act(() => restyle({ ff: gone }))}>{t('table|Standard')}</MenuItem>
            {FONTS.map(([x]) => <MenuItem key={x} onClick={act(() => restyle({ ff: x }))}><span style={{ fontFamily: family({ ff: x }) }}>{x}</span></MenuItem>)}
          </>)}
          {pick(t('Schriftgröße'), sizeText, sizeRoom, SIZES.map(x => <MenuItem key={x} onClick={act(() => restyle({ fs: x === SIZE ? gone : x }))}>{x}</MenuItem>))}
          {btn(t('Schrift vergrößern'), FontIncrease20Regular, () => g.scaleFont(1), { tone: 'color' })}
          {btn(t('Schrift verkleinern'), FontDecrease20Regular, () => g.scaleFont(-1), { tone: 'color' })}
        </>, <>
          {btn(t('Fett'), TextBold20Regular, () => toggle('b'), { on: look_.b })}
          {btn(t('Kursiv'), TextItalic20Regular, () => toggle('i'), { on: look_.i })}
          {btn(t('Unterstrichen'), TextUnderline20Regular, () => toggle('u'), { on: look_.u })}
          {btn(t('Durchgestrichen'), TextStrikethrough20Regular, () => toggle('st'), { on: look_.st })}
          {color('text', t('Schriftfarbe'), look_.c, t('table|Automatisch'), c => restyle({ c: c ?? gone }))}
          {color('fill', t('Füllfarbe'), look_.bg, t('Keine Füllung'), c => restyle({ bg: c ?? gone }))}
          <Menu>
            <MenuTrigger disableButtonEnhancement>{plainBtn(t('Rahmen'), BorderAll20Regular, 'color')}</MenuTrigger>
            <MenuPopover><MenuList>
              {([['all', t('Alle Rahmenlinien'), BorderAll20Regular], ['outer', t('Rahmen außen'), BorderOutside20Regular], ['thick', t('Dicker Rahmen außen'), BorderOutsideThick20Regular], ['top', t('Rahmen oben'), BorderTop20Regular],
                ['bottom', t('Rahmen unten'), BorderBottom20Regular], ['left', t('Rahmen links'), BorderLeft20Regular], ['right', t('Rahmen rechts'), BorderRight20Regular], ['none', t('Kein Rahmen'), BorderNone20Regular]] as [Border, string, FluentIcon][])
                .map(([k, label, I]) => <MenuItem key={k} icon={<I style={{ color: tone.color }} />} onClick={act(() => { const b = g.range(100); if (b) g.apply(borderOps(sheet, b, k)) })}>{label}</MenuItem>)}
              {g.openFormat && <><MenuDivider /><MenuItem icon={<BorderAll20Regular style={{ color: tone.color }} />} onClick={act(() => g.openFormat!('border'))}>{t('Weitere Rahmen …')}</MenuItem></>} {/* [feature:cellformat] */}
            </MenuList></MenuPopover>
          </Menu>
        </>)}
        <RibbonDivider />
        {stack(<>
          {btn(t('table|Oben'), AlignTop20Regular, () => restyle({ va: 'top' }), { on: look_.va === 'top' })}
          {btn(t('table|Mitte'), AlignCenterVertical20Regular, () => restyle({ va: 'middle' }), { on: look_.va === 'middle' })}
          {btn(t('table|Unten'), AlignBottom20Regular, () => restyle({ va: gone }), {})}
          <Menu>
            <MenuTrigger disableButtonEnhancement>{plainBtn(t('Zellen verbinden'), TableCellsMerge20Regular, 'color', { on: !!g.merges.at(sel.a.row, sel.a.col) })}</MenuTrigger>
            <MenuPopover><MenuList>
              <MenuItem icon={<TableCellsMerge20Regular style={{ color: tone.color }} />} disabled={!!sel.whole || g.alone(g.box)} onClick={act(() => g.merge({ center: true }))}>{t('Verbinden und zentrieren')}</MenuItem>
              <MenuItem icon={<TableCellsMerge20Regular style={{ color: tone.color }} />} disabled={!!sel.whole || g.alone(g.box)} onClick={act(() => g.merge())}>{t('Zellen verbinden')}</MenuItem>
              <MenuItem icon={<TableCellsMerge20Regular style={{ color: tone.color }} />} disabled={!!sel.whole || g.alone(g.box)} onClick={act(() => g.merge({ rows: true }))}>{t('Zeilenweise verbinden')}</MenuItem>
              <MenuItem icon={<TableCellsSplit20Regular style={{ color: tone.color }} />} disabled={!g.merges.list.some(m => m.r1 <= g.box.r2 && m.r2 >= g.box.r1 && m.c1 <= g.box.c2 && m.c2 >= g.box.c1)} onClick={act(g.unmerge)}>{t('Verbund auflösen')}</MenuItem>
            </MenuList></MenuPopover>
          </Menu>
        </>, <>
          {btn(t('Linksbündig'), TextAlignLeft20Regular, () => restyle({ al: look_.al === 'left' ? gone : 'left' }), { on: look_.al === 'left' })}
          {btn(t('Zentriert'), TextAlignCenter20Regular, () => restyle({ al: look_.al === 'center' ? gone : 'center' }), { on: look_.al === 'center' })}
          {btn(t('Rechtsbündig'), TextAlignRight20Regular, () => restyle({ al: look_.al === 'right' ? gone : 'right' }), { on: look_.al === 'right' })}
          <Menu>
            <MenuTrigger disableButtonEnhancement>{plainBtn(t('Textrichtung und Einzug'), TextDirectionRotate45Right20Regular, 'color', { on: !!look_.rot || !!look_.ind || !!look_.fit })}</MenuTrigger>
            <MenuPopover><MenuList>
              {([[0, t('Waagerecht'), TextDirectionHorizontalLeft20Regular], [45, t('45° nach oben'), TextDirectionRotate315Right20Regular], [-45, t('45° nach unten'), TextDirectionRotate45Right20Regular], [90, t('90° nach oben'), TextDirectionRotate270Right20Regular], [-90, t('90° nach unten'), TextDirectionRotate90Right20Regular], [STACKED, t('Buchstaben untereinander'), TextDirectionVertical20Regular]] as [number, string, FluentIcon][])
                .map(([rot, label, I]) => <MenuItem key={rot} data-rot={rot} icon={<I style={{ color: tone.color }} />} secondaryContent={(look_.rot ?? 0) === rot ? '✓' : undefined} onClick={act(() => restyle({ rot: rot || gone }))}>{label}</MenuItem>)}
              <MenuItem icon={<TextDirectionRotate45Right20Regular />} secondaryContent={look_.rot && look_.rot !== STACKED && ![45, 90].includes(Math.abs(look_.rot)) ? `${look_.rot}°` : undefined} onClick={() => void askAngle()}>{t('Winkel …')}</MenuItem>
              <MenuDivider />
              <MenuItem icon={<TextIndentIncrease20Regular style={{ color: tone.color }} />} disabled={(look_.ind ?? 0) >= MAX_INDENT} onClick={act(() => indent(1))}>{t('Einzug vergrößern')}</MenuItem>
              <MenuItem icon={<TextIndentDecrease20Regular style={{ color: tone.color }} />} disabled={!look_.ind} onClick={act(() => indent(-1))}>{t('Einzug verkleinern')}</MenuItem>
              <MenuItem icon={<FontDecrease20Regular style={{ color: tone.color }} />} secondaryContent={look_.fit ? '✓' : undefined} onClick={act(() => restyle({ fit: look_.fit ? gone : true, ...(look_.fit ? {} : { wrap: gone }) }))}>{t('Schrift an die Zellbreite anpassen')}</MenuItem>
            </MenuList></MenuPopover>
          </Menu>
        </>)}
        <RibbonButton icon={<TextWrap24Regular />} label={t('Zeilenumbruch')} pressed={!!look_.wrap} onMouseDown={keep} onClick={act(() => toggle('wrap'))} />
        <RibbonDivider />
        {stack(
          // [feature:cellformat]
          pick(t('Zahlenformat'), nfName(look_.nf), 128, <>{formats.map(([label, nf]) => <MenuItem key={label} secondaryContent={nf?.k === 'text' ? undefined : show(nf?.k === 'date' ? 46371 : nf?.k === 'pct' ? 0.25 : 1234.5, nf, lang)} onClick={act(() => restyle({ nf: nf ?? gone }))}>{label}</MenuItem>)}{g.openFormat && <><MenuDivider /><MenuItem onClick={act(() => g.openFormat!('num'))}>{t('Weitere Formate …')}</MenuItem></>}</>),
          // [feature:cellformat:else]
          // pick(t('Zahlenformat'), nfName(look_.nf), 128, formats.map(([label, nf]) => <MenuItem key={label} secondaryContent={nf?.k === 'text' ? undefined : show(nf?.k === 'date' ? 46371 : nf?.k === 'pct' ? 0.25 : 1234.5, nf, lang)} onClick={act(() => restyle({ nf: nf ?? gone }))}>{label}</MenuItem>)),
          // [/feature:cellformat]
          <>
            {btn(t('Währung'), CurrencyDollarEuro20Regular, () => restyle({ nf: look_.nf?.k === 'cur' ? gone : { k: 'cur', cur: CURRENCIES[0] } }), { on: look_.nf?.k === 'cur', tone: 'number' })}
            {btn(t('table|Prozent'), TextPercent20Regular, () => restyle({ nf: isPct(look_.nf) ? gone : { k: 'pct', d: 0 } }), { on: isPct(look_.nf), tone: 'number' })}
            {btn(t('Weniger Nachkommastellen'), DecimalArrowLeft20Regular, () => g.decimals(-1), { tone: 'number' })}
            {btn(t('Mehr Nachkommastellen'), DecimalArrowRight20Regular, () => g.decimals(1), { tone: 'number' })}
          </>)}
        <RibbonDivider />
        <CondsMenu g={g} />
        {g.tabs.on && <><TableStylesButton g={g} /><CellStylePicker g={g} /></>} {/* [feature:tableformat] */}
        <RibbonDivider />
        {big(t('table|Summe'), Autosum24Regular, 'calc', () => g.autosum(), !!sel.whole)}
        {functions()}
  </>
  const insert = () => <>
    {big(t('Zeile darüber'), TableStackAbove24Regular, 'insert', () => g.lines('ins', 'row'), sel.whole === 'col' || sel.whole === 'all')}
    {big(t('Zeile darunter'), TableStackBelow24Regular, 'insert', () => g.lines('ins', 'row', true), sel.whole === 'col' || sel.whole === 'all')}
    {big(t('Spalte links'), TableStackLeft24Regular, 'insert', () => g.lines('ins', 'col'), sel.whole === 'row' || sel.whole === 'all')}
    {big(t('Spalte rechts'), TableStackRight24Regular, 'insert', () => g.lines('ins', 'col', true), sel.whole === 'row' || sel.whole === 'all')}
    <RibbonDivider />
    {big(t('Zeile löschen'), TableDeleteRow24Regular, 'remove', () => g.lines('del', 'row'), sel.whole === 'col' || sel.whole === 'all')}
    {big(t('Spalte löschen'), TableDeleteColumn24Regular, 'remove', () => g.lines('del', 'col'), sel.whole === 'row' || sel.whole === 'all')}
    <RibbonDivider />
    {g.tabs.on && big(t('Tabelle'), Table24Regular, 'insert', () => g.tabs.create(), !!g.tabs.now)} {/* [feature:tableformat] */}
    {menuBig(t('Bild'), Image24Regular, sourceItems(from => act(() => g.pics.choose(from))()))}
    {/* [feature:tablecharts] */}
    {chartsOn('tablecharts') && big(t('Diagramm'), DataBarVertical24Regular, 'insert', g.openChart, !!g.frame)}
    {/* [/feature:tablecharts] */}
    {/* [feature:tablesmartart] */}
    {smartOn('tablesmartart') && big(t('SmartArt'), Organization24Regular, 'insert', g.openSmart, !!g.frame)}
    {/* [/feature:tablesmartart] */}
    {big(t('Neues Blatt'), DocumentAdd24Regular, 'insert', onSheet)}
    <RibbonDivider />
    <RibbonButton icon={<CommentAdd24Regular style={{ color: tone.number }} />} label={t('Kommentar')} disabled={!!sel.whole} onMouseDown={keep} onClick={() => g.openTalk()} />
    <RibbonButton icon={<CommentMultiple24Regular style={{ color: tone.number }} />} label={t('Alle Kommentare')} pressed={g.st.current.remarks} onMouseDown={keep} onClick={() => g.setRemarks(!g.st.current.remarks)} />
    <RibbonDivider />
    {functions()}
  </>
  const data = () => <>
    {big(t('PivotTable'), TableSettings24Regular, 'number', onPivot) /* [feature:tablepivot] */}
    <RibbonDivider /> {/* [feature:tablepivot] */}
    {big(t('Aufsteigend sortieren'), TextSortAscending24Regular, 'number', () => g.sortBy(false))}
    {big(t('Absteigend sortieren'), TextSortDescending24Regular, 'number', () => g.sortBy(true))}
    {big(t('Sortieren nach mehreren Spalten'), ArrowSort24Regular, 'number', g.openSort)}
    <RibbonDivider />
    <RibbonButton icon={<Filter24Regular style={{ color: tone.number }} />} label={t('Filter')} pressed={filterOn} onMouseDown={keep} onClick={act(g.toggleFilter)} />
    {big(t('Alle Zeilen zeigen'), FilterDismiss24Regular, 'number', g.showAll, !g.filterOn())}
    <RibbonDivider />
    {/* [feature:xlsxprint] */}
    {g.outlined && <>
      {big(t('Gruppieren'), GroupList24Regular, 'number', () => g.group(true), !g.write)}
      {big(t('Gruppierung aufheben'), GroupDismiss24Regular, 'number', () => g.group(false), !g.write || !(sheet.outline?.row || sheet.outline?.col))}
      <RibbonDivider />
    </>}
    {/* [/feature:xlsxprint] */}
    <NamesButton g={g} />
    <RibbonButton icon={<TextBulletListSquareEdit24Regular style={{ color: tone.number }} />} label={t('Auswahlliste')} pressed={g.checks.draft?.k === 'list'} onMouseDown={keep} onClick={() => g.checks.draft ? g.checks.shut() : g.checks.edit()} />
    {menuBig(t('Eingaberegeln'), CheckboxChecked24Regular, <CheckMenu g={g} />)}
    <RibbonDivider />
    {big(t('Ergebnis ablegen'), Autosum24Regular, 'calc', () => g.startTotal(), !g.sums || g.sums.n < 2)}
    {big(t('Betrag aufteilen'), ArrowSplit24Regular, 'calc', () => g.startSplit(), !!sel.whole || !g.alone(g.box) || !g.canSplit(sel.a))}
    {big(t('Reihe ausfüllen'), ArrowAutofitDown24Regular, 'insert', g.fillSeries, !!sel.whole || g.alone(g.box))}
    <RibbonDivider />
    <RibbonButton icon={<Search24Regular style={{ color: tone.number }} />} label={t('Suchen und ersetzen')} pressed={g.find.open} onMouseDown={keep} onClick={() => g.find.open ? g.closeFind() : g.openFind()} />
  </>
  const { r: fr, c: fc } = sheet.freeze ?? { r: 0, c: 0 }, here = sel.a
  const view = () => <>
    <RibbonButton icon={<TableFreezeRow24Regular style={{ color: tone.insert }} />} label={t('Erste Zeile fixieren')} pressed={fr === 1} onMouseDown={keep} onClick={act(() => g.freeze(fr === 1 ? 0 : 1, fc))} />
    <RibbonButton icon={<TableFreezeColumn24Regular style={{ color: tone.insert }} />} label={t('Erste Spalte fixieren')} pressed={fc === 1} onMouseDown={keep} onClick={act(() => g.freeze(fr, fc === 1 ? 0 : 1))} />
    {big(t('Bis zur Auswahl fixieren'), TableFreezeColumnAndRow24Regular, 'insert', () => g.freeze(sel.whole === 'col' ? 0 : here.row, sel.whole === 'row' ? 0 : here.col), sel.whole === 'all' || !here.row && !here.col)}
    {big(t('table|Fixierung aufheben'), TableFreezeColumnAndRowDismiss24Regular, 'insert', () => g.freeze(0, 0), !fr && !fc)}
    <RibbonDivider />
    {menuBig(t('Zeilenhöhe'), ArrowAutofitHeight24Regular, <><MenuItem icon={<TableResizeRow20Regular />} onClick={() => void g.askSize('row')}>{t('Zeilenhöhe …')}</MenuItem><MenuItem icon={<ArrowFit20Regular />} onClick={act(() => g.autoSize('row'))}>{t('Höhe an den Inhalt anpassen')}</MenuItem></>)}
    {menuBig(t('Spaltenbreite'), ArrowAutofitWidth24Regular, <><MenuItem icon={<TableResizeColumn20Regular />} onClick={() => void g.askSize('col')}>{t('Spaltenbreite …')}</MenuItem><MenuItem icon={<ArrowFit20Regular />} onClick={act(() => g.autoSize('col'))}>{t('Breite an den Inhalt anpassen')}</MenuItem></>)}
    {menuBig(t('table|Ausblenden'), EyeOff24Regular, <>{sel.whole !== 'col' && sel.whole !== 'all' && g.hideItems('row')}{!sel.whole && <MenuDivider />}{sel.whole !== 'row' && sel.whole !== 'all' && g.hideItems('col')}{sel.whole !== 'all' && <MenuDivider />}{g.showAllItem}{sheetItems}</>)}
    {/* [feature:officeprint] */}
    {printOn('officeprint') && <><RibbonDivider />
      {printOn('xlsxprint') && !g.frame && <>
        {big(t('Seite einrichten'), DocumentMargins24Regular, 'insert', () => openSetup('page'))}
        {menuBig(t('Umbrüche'), DocumentPageBreak24Regular, <BreakItems {...marks} />)}
        {big(t('Kopf- und Fußzeile'), DocumentHeaderFooter24Regular, 'insert', () => openSetup('bands'))}
        {menuBig(t('Druckbereich'), DocumentPrint24Regular, <AreaItems {...marks} />)}
        {menuBig(t('Drucktitel'), DocumentTable24Regular, <TitleItems {...marks} />)}
      </>}
      <PrintRibbonButton /></>}
    {/* [/feature:officeprint] */}
  </>
  // [feature:tableformat]
  const tabs_ = ribbonTabs(!!g.tabs.now)
  // [feature:tableformat:else]
  // const tabs_ = ribbonTabs()
  // [/feature:tableformat]
  if (bar) return <SheetRibbon g={g} groups={[start(), insert(), data(), view()]} bar={bar} onPivot={onPivot} /> // [feature:officeribbon]
  return <Ribbon wrapClassName={s.ribbon}>
    {mobile && <Menu>
      <MenuTrigger disableButtonEnhancement><Button appearance="subtle" className={s.mobileTab} icon={<ChevronDown16Regular />} iconPosition="after">{tabs_.find(x => x[0] === tab)![1]}</Button></MenuTrigger>
      <MenuPopover><MenuList>{tabs_.map(([k, label]) => <MenuItem key={k} onClick={() => onTab(k)}>{label}</MenuItem>)}</MenuList></MenuPopover>
    </Menu>}
    {/* [feature:tableformat] */}
    {tab === 'start' ? start() : tab === 'insert' ? insert() : tab === 'data' ? data() : tab === 'table' ? <TableTab g={g} onPivot={onPivot} /> : view()}
    {/* [feature:tableformat:else] */}
    {/* {tab === 'start' ? start() : tab === 'insert' ? insert() : tab === 'data' ? data() : view()} */}
    {/* [/feature:tableformat] */}
  </Ribbon>
}
