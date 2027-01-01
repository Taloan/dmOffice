// Raster einer Tabelle: zeichnen, auswählen, eingeben, Formeln, Ausfüllen, Zwischenablage. Der Baustein bekommt die Tabelle und
// meldet jede Änderung als Einzelschritte (onOps); Laden, Speichern, Rückgängig und das Menüband sind Sache dessen, der ihn einbaut.
// Tasten nimmt nur das Raster selbst an. Das Blatt ist immer hell, wie auf Papier; die Köpfe folgen dem Design.
import { FONT_SIZES, fontStep } from './fontStep.ts'
import { Button, Input, MenuDivider, MenuItem, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
// [feature:tablelinks]
import { Link20Regular, LinkEdit20Regular, TextBulletListSquareEdit20Regular, Add16Filled, ArrowFit20Regular, ArrowSplit16Filled, ArrowSplit20Regular, ArrowAutofitHeight20Regular, ArrowAutofitWidth20Regular, Autosum20Regular, Search20Regular, TableCellsMerge20Regular, TableCellsSplit20Regular, Checkmark20Regular, ChevronDown16Regular, ChevronUpDown16Filled, Filter16Filled, EyeOff16Regular, TextSortAscending20Regular, TextSortDescending20Regular, ClipboardMore20Regular, ClipboardPaste20Regular, Copy20Regular, Cut20Regular, Dismiss20Regular, Eraser20Regular, Link16Regular, LinkDismiss20Regular, MathFormula20Regular, Comment20Regular, CommentAdd20Regular, CommentMultiple20Regular, Delete20Regular, Eye20Regular, EyeOff20Regular, TableDeleteColumn20Regular, TableDeleteRow20Regular, TableInsertColumn20Regular, TableInsertRow20Regular, TextClearFormatting20Regular } from '@fluentui/react-icons'
// [feature:tablelinks:else]
// import { TextBulletListSquareEdit20Regular, Add16Filled, ArrowFit20Regular, ArrowSplit16Filled, ArrowSplit20Regular, ArrowAutofitHeight20Regular, ArrowAutofitWidth20Regular, Autosum20Regular, Search20Regular, TableCellsMerge20Regular, TableCellsSplit20Regular, Checkmark20Regular, ChevronDown16Regular, ChevronUpDown16Filled, Filter16Filled, EyeOff16Regular, TextSortAscending20Regular, TextSortDescending20Regular, ClipboardMore20Regular, ClipboardPaste20Regular, Copy20Regular, Cut20Regular, Dismiss20Regular, Eraser20Regular, Link16Regular, LinkDismiss20Regular, MathFormula20Regular, Comment20Regular, CommentAdd20Regular, CommentMultiple20Regular, Delete20Regular, Eye20Regular, EyeOff20Regular, TableDeleteColumn20Regular, TableDeleteRow20Regular, TableInsertColumn20Regular, TableInsertRow20Regular, TextClearFormatting20Regular } from '@fluentui/react-icons'
// [/feature:tablelinks]
import { useTones } from './tones.ts'
// [feature:tableformat]
import { calcOps, canMerge, copiedTable, editOps, filterSpots, growOps, insertOps, roomForPaste, sortTableOp, withTables } from './tabOps.ts'
import { spotsOf } from './tabRows.ts'
import { tableFormat } from './tabMode.ts'
import { withTable } from './tableLook.ts'
import { tableEdges, TableGrips, TableMenu, TotalPick, useTabs } from './TableTools'
// [/feature:tableformat]
// [feature:tablelinks]
import { CellLinkDialog, openCellLink } from './CellLink'
import { featureOn } from '../api'
// [/feature:tablelinks]
// [feature:tablecharts]
import { featureOn as chartsOn } from '../api'
import { ChartDialog, CHART_H, CHART_W } from './ChartDialog'
import { boxRange, type Chart, defaultRows, rangeBox } from './charts.ts'
import { newId as chartId } from './table.ts'
import { freeRow as chartRow } from './images.ts'
// [/feature:tablecharts]
// [feature:tablesmartart]
import { featureOn as smartOn } from '../api'
import { SmartArtDialog, SMART_H, SMART_W } from './SmartArtDialog'
import type { SmartArt } from './smartart.ts'
import { newId as smartId } from './table.ts'
import { freeRow as smartRow } from './images.ts'
import { textsIn } from './grid.ts'
// [/feature:tablesmartart]
import { BreakLines } from './PrintMarks' // [feature:officeprint]
import { featureOn as printOn } from '../api' // [feature:officeprint]
import { featureOn as ribbonOn } from '../api' // [feature:officeribbon]
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { lang, t } from '../i18n'
import { askText, ContextMenu, useContextMenu } from '../shell/context'
import { askConfirm } from '../shell/context' // [feature:tablecellmove]
import { useIsMobile } from '../shell/mobile'
import { useIsDark } from '../theme'
import { fillChoices, fillDownTo, fillOps, fillTarget, type FillTo, fillWithin, type Pick } from './fill.ts'
import { gapAt, previewOf, type Series, splitTo, type Total, totalAt } from './gestures.ts'
import { PickBar, SeriesList, seriesName, totalName } from './Handles'
import { movedPos, movedSel } from './follow.ts'
import { NameFlags } from './NameFlags'
import { CheckDrop, CheckExtras, CheckLayer, CheckMarks, useChecks } from './ChecksUi'
import { assign, carryChecks } from './checks.ts'
import { CondExtras, condMarks, useConds } from './CondsUi'
import { carryConds, dropConds } from './conds.ts'
import { cutAreas } from './areas.ts'
import { placeTurned, STACKED, stackedColumns, turnedAlign, turnedRoom, turnedSize, turnOf } from './turn.ts'
import { type PicClip, PicExtras, PicFrame, PicLayer, type PicMove, usePics } from './Pictures'
import { picEnd } from './images.ts'
import { type Other, selText } from './people.ts'
import { insertClipOps } from './insertClip.ts'
import { isCovered, mergeOps, mergesOf, unmergeOps } from './merge.ts'
import { type Comment, type CommentPart, headOf, MAX_REPLIES, newCommentId, type Place as CommentPlace } from './comments.ts'
import { CommentCard, CommentMark, CommentsPanel, nextFocus, pending, type Talk } from './CommentsUi'
import { afterUngroup, outlineDepth, groupOp, type Group, groupsOf, levelOps, toggleOps } from './outline.ts' // [feature:xlsxprint]
import { hiddenSet, hideOps, near, reach, shownSheets, type Span, startAt, visible } from './hide.ts'
import { findAll, type Hit, replaceOps } from './search.ts'
import { type Find, noFind, SearchPanel } from './SearchPanel'
import { detailOf, spillOwner } from './compute.ts'
import { FormulaOrigin } from './FormulaOrigin'
import { findName, placeOf } from './names.ts'
import { argIndex, callAt, englishName, suggest } from './callHint.ts'
import { argSep, FunctionPicker } from './FunctionPicker'
import { COMMON, FUNCTION_HELP } from './functionHelp.ts'
import { continueOps, dataOf, filterEnd, type FilterSpot, hasHeader, hiddenRows, isTotal, regionAt, sheetSpots, type SortKey, sortOp } from './rows.ts'
import { FilterMenu, SortDialog, type SortPlan } from './RowsUi'
import { boxOf, colName, cycleRef, fromLocal, functionName, isError, keyOf, parseKey, type Ref, refSpans, renameInFormula, shiftFormula, sourceText, toLocal, writeRef } from './formula.ts'
import type { HtmlTable } from './htmlTable.ts'
import { commentOps, commentsFit, extraOf, ownLinks, withComments } from './clipExtra.ts'
import { cellsIn, type ClipData, readClipboard } from './clipIn.ts'
import { clipOf, exactOps, freshWidths } from './clipLook.ts'
import { contentOnly, formatsOnly, type PasteWish, rulesToTurn, valuesAt, wished } from './pasteSpecial.ts'
import { PasteDialog } from './PasteDialog'
import { useTwice } from './paintTwice.ts'
import { PASTE_BLOCKED } from './words.ts'
import { at, boxName, type Box, changedSel, shownRows, boxOfSel as rawBox, clamp, type Clip, colAt, COL_W, edges, filled, jump, keysOf, limit, MIN_W, noLook, paintOps, parseTsv, pasteBox, pasteOps, pasteText, type Pos, readPlace, refText, ROW_H, rowLayout, type Selection, sizeOf, toTsv, typeOps, usedOf, wantsRef } from './grid.ts'
import { apply, type Cell, compute, decimalsOf, decoration, type Link, editCell, formatColor, isClock, isDay, isPct, MAX_COLS, MAX_ROWS, type NumberFormat, type Op, preview, show, type Sheet, sideOf, type Style, type Table, wraps } from './table.ts'
// [feature:cellformat]
import { featureOn as formatOn } from '../api'
import { diagonals, fontShare, lineFill, lineWidth, stretch, vpShift } from './cellLook.ts'
import { stepCode } from './numberCode.ts'
import { CellFormatDialog, type FormatTab } from './CellFormatDialog'
import { type CellChanges, formatOps, type Open, openOf } from './cellFormat.ts'
import { TableSettings20Regular } from '@fluentui/react-icons'
import { cellFormats, type Line, struck } from './table.ts'
// [/feature:cellformat]
const BLANK: Cell = {}
/** Tab geht im Raster zur nächsten Zelle; ohne diese Angabe nimmt Fluent die Taste vorher weg und setzt den Fokus auf den nächsten Knopf. */
const OWN_TAB = JSON.stringify({ focusable: { ignoreKeydown: { Tab: true } } });
const NONE: Set<number> = new Set(), NOBODY: Other[] = []
const firstSheet = (t: Table) => shownSheets(t)[0] ?? t.sheets[0]
/** So viele Zellen lassen sich auf einmal formatieren oder füllen. */
const MAX_AT_ONCE = 50000
const FONT = '"Segoe UI", "Segoe UI Web (West European)", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", sans-serif'
/** Angabe am Aussehen entfernen (null übersteht JSON, undefined nicht) */
export const gone = null as unknown as undefined
export const FONTS: [string, string][] = [['Arial', 'sans-serif'], ['Calibri', 'sans-serif'], ['Cambria', 'serif'], ['Courier New', 'monospace'], ['Georgia', 'serif'], ['Times New Roman', 'serif'], ['Trebuchet MS', 'sans-serif'], ['Verdana', 'sans-serif']]
export const SIZES = FONT_SIZES
export const SIZE = 10
// Farben der Bezüge in einer Formel: auf dem hellen Blatt und in der Eingabezeile bei dunklem Design
const REF_LIGHT = ['#C2410C', '#7E3794', '#1565C0', '#0B7A3B', '#B5175E', '#7A5F00', '#0B6B7D'], REF_DARK = ['#FF9D5C', '#D0A5F8', '#7CB8FF', '#6CCB86', '#FF8FB8', '#E0C04C', '#5CC9DB']

const HEAD = `color-mix(in srgb, ${tokens.colorBrandForeground1} 26%, transparent)`
const useStyles = makeStyles({
  bar: { display: 'flex', alignItems: 'center', gap: '6px', padding: '0 8px 6px', flexShrink: 0 },
  place: { width: '104px', flexShrink: 0 },
  fx: { flex: 1, minWidth: 0 },
  grid: { flex: 1, minHeight: 0, position: 'relative', overflow: 'auto', backgroundColor: '#fff', color: '#1b1b1b', colorScheme: 'light', fontFamily: FONT, outline: 'none', cursor: 'cell', userSelect: 'none', WebkitTouchCallout: 'none', overflowAnchor: 'none' },
  frame: { flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column' },
  top: { position: 'absolute', top: 0 },
  fixed: { position: 'sticky', height: 0 },
  pane: { position: 'absolute', top: 0, overflow: 'hidden', backgroundColor: '#fff' },
  headPane: { position: 'absolute', top: 0, left: 0, backgroundColor: tokens.colorNeutralBackground4 },
  headFixed: { position: 'sticky', zIndex: 1, flexShrink: 0, backgroundColor: tokens.colorNeutralBackground4 },
  edgeRight: { boxShadow: '2px 0 0 #8a8886' }, edgeBottom: { boxShadow: '0 2px 0 #8a8886' }, edgeBoth: { boxShadow: '2px 0 0 #8a8886, 0 2px 0 #8a8886, 2px 2px 0 #8a8886' },
  ghost: { backgroundColor: '#fff', color: tokens.colorBrandBackground, opacity: 0.72, zIndex: 1 },
  goal: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', border: '2px solid #0B7A3B', borderRadius: '2px', zIndex: 2 }, goalBad: { border: '2px solid #C4314B', backgroundColor: 'rgba(196, 49, 75, .12)' },
  tip: { position: 'absolute', zIndex: 7, padding: '4px 10px', borderRadius: tokens.borderRadiusLarge, backgroundColor: '#242424', color: '#fff', boxShadow: '0 3px 12px rgba(0,0,0,.35)', fontSize: '13px', fontWeight: 600, lineHeight: '19px', whiteSpace: 'nowrap', pointerEvents: 'none', fontVariantNumeric: 'tabular-nums' }, tipBad: { backgroundColor: '#A4262C' }, tipMore: { fontWeight: 400, fontSize: '12px', opacity: 0.85 },
  chip: { position: 'absolute', boxSizing: 'border-box', height: '22px', padding: '0 9px', display: 'flex', alignItems: 'center', gap: '6px', borderRadius: '11px', backgroundColor: '#fff', color: '#1b1b1b', boxShadow: '0 1px 5px rgba(0,0,0,.32)', fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap', cursor: 'grab', touchAction: 'none', fontVariantNumeric: 'tabular-nums', ':hover': { boxShadow: '0 2px 9px rgba(0,0,0,.42)' } },
  divide: { position: 'absolute', width: '18px', height: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', backgroundColor: '#0B7A3B', color: '#fff', border: '1px solid #fff', boxSizing: 'border-box', cursor: 'grab', touchAction: 'none', boxShadow: '0 1px 4px rgba(0,0,0,.35)' },
  plus: { position: 'absolute', zIndex: 3, width: '16px', height: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', backgroundColor: '#0B6B7D', color: '#fff', cursor: 'grab', touchAction: 'none', boxShadow: '0 0 0 1px #fff', '& svg': { width: '12px', height: '12px' } },
  foldLine: { position: 'absolute', zIndex: 2, backgroundColor: tokens.colorBrandForeground1, pointerEvents: 'none' },
  fold: { position: 'absolute', zIndex: 4, boxSizing: 'border-box', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${tokens.colorBrandForeground1}`, borderRadius: '4px', backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorBrandForeground1, cursor: 'pointer', '& svg': { width: '12px', height: '12px', flexShrink: 0 }, ':hover': { backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand }, ':disabled': { cursor: 'default', opacity: .8 } },
  foldTouch: { '::before': { content: '""', position: 'absolute', inset: '-9px' } },
  plusLine: { position: 'absolute', width: '2px', backgroundColor: '#0B6B7D', pointerEvents: 'none' },
  plusTouch: { position: 'absolute', zIndex: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', '& svg': { width: '12px', height: '12px', flexShrink: 0 }, backgroundColor: '#0B6B7D', color: '#fff', touchAction: 'none', boxShadow: '0 0 0 1px #fff, 0 1px 4px rgba(0,0,0,.4)', '::before': { content: '""', position: 'absolute', inset: '-14px' } },
  gap: { position: 'absolute', zIndex: 5, boxSizing: 'border-box', pointerEvents: 'none', backgroundColor: 'rgba(222, 243, 247, .93)', borderTop: '2px dashed #0B6B7D', borderBottom: '2px dashed #0B6B7D' },
  seriesBtn: { position: 'fixed', zIndex: 1001, boxShadow: tokens.shadow8 },
  sizerRow: { left: 0, right: 0, top: 'auto', cursor: 'row-resize' },
  heads: { display: 'flex', position: 'sticky', top: 0, zIndex: 6, backgroundColor: tokens.colorNeutralBackground4 },
  corner: { position: 'sticky', left: 0, zIndex: 2, flexShrink: 0, backgroundColor: tokens.colorNeutralBackground4, borderRight: `1px solid ${tokens.colorNeutralStroke2}`, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, boxSizing: 'border-box', cursor: 'pointer' },
  head: {
    position: 'absolute', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', color: tokens.colorNeutralForeground2, backgroundColor: tokens.colorNeutralBackground4,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, cursor: 'pointer',
  },
  headOn: { backgroundImage: `linear-gradient(${HEAD}, ${HEAD})`, color: tokens.colorNeutralForeground1, fontWeight: 600 },
  headAll: { backgroundImage: 'none', backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand },
  sizer: { position: 'absolute', top: 0, bottom: 0, cursor: 'col-resize', touchAction: 'none', zIndex: 1 },
  rows: { position: 'sticky', left: 0, zIndex: 3, backgroundColor: tokens.colorNeutralBackground4 },
  /** Für sich gelayoutet: Ein neues Band kostet nichts für die vorhandenen */
  band: { position: 'absolute', left: 0, top: 0, width: 0, height: 0, contain: 'layout style' },
  line: { position: 'absolute', backgroundColor: '#e2e2e2', pointerEvents: 'none' },
  fill: { position: 'absolute', pointerEvents: 'none' },
  text: { fontVariantNumeric: 'tabular-nums', position: 'absolute', overflow: 'hidden', whiteSpace: 'pre', boxSizing: 'border-box', pointerEvents: 'none' },
  sel: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', border: `2px solid ${tokens.colorBrandBackground}`, zIndex: 1 },
  shade: { position: 'absolute', pointerEvents: 'none', backgroundColor: tokens.colorBrandBackground, opacity: 0.1 },
  cut: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', border: '2px dashed #605e5c', zIndex: 1 },
  knob: { position: 'absolute', width: '32px', height: '32px', zIndex: 2, touchAction: 'none', '::after': { content: '""', position: 'absolute', inset: '9px', borderRadius: '50%', backgroundColor: tokens.colorBrandBackground, border: '2px solid #fff' } },
  cell: { position: 'absolute', zIndex: 2, margin: 0, padding: '0 3px', border: 'none', outline: 'none', resize: 'none', overflow: 'hidden', whiteSpace: 'pre', boxSizing: 'border-box', fontFamily: FONT, color: '#1b1b1b', backgroundColor: '#fff' },
  idle: { opacity: 0, pointerEvents: 'none' },
  under: { position: 'absolute', zIndex: 2, padding: '0 3px', overflow: 'hidden', whiteSpace: 'pre', boxSizing: 'border-box', backgroundColor: '#fff', color: '#1b1b1b', pointerEvents: 'none' },
  over: { backgroundColor: 'transparent', color: 'transparent', caretColor: '#1b1b1b' },
  fxBox: { position: 'relative', height: '32px', boxSizing: 'border-box', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground1, overflow: 'hidden', ':focus-within': { border: `1px solid ${tokens.colorBrandStroke1}` } },
  fxText: { position: 'absolute', inset: 0, width: '100%', height: '100%', boxSizing: 'border-box', margin: 0, padding: '0 10px', border: 'none', outline: 'none', fontFamily: FONT, fontSize: '14px', lineHeight: '30px', whiteSpace: 'pre', overflow: 'hidden', backgroundColor: 'transparent', color: tokens.colorNeutralForeground1 },
  fxClear: { color: 'transparent', caretColor: tokens.colorNeutralForeground1 },
  link: { position: 'absolute', zIndex: 1, padding: 0, border: 'none', background: 'none', display: 'flex', color: '#8A8886', cursor: 'pointer', borderRadius: '3px', ':hover': { color: tokens.colorBrandBackground, backgroundColor: 'rgba(128,128,128,.15)' } },
  filter: { position: 'absolute', zIndex: 1, boxSizing: 'border-box', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #c8c6c4', borderRadius: '5px', backgroundColor: '#fff', color: '#323130', cursor: 'pointer', ':hover': { backgroundColor: '#edebe9' } },
  filterOn: { backgroundColor: tokens.colorBrandBackground, border: '1px solid #fff', color: '#fff', ':hover': { backgroundColor: tokens.colorBrandBackgroundHover } },
  // [feature:tableformat]
  stuck: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px', minWidth: 0, width: '100%', boxSizing: 'border-box', padding: '0 8px 0 6px', fontWeight: 600 },
  stuckText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1, textAlign: 'left' },
  stuckBtn: { flexShrink: 0, width: '18px', height: '18px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: '4px', backgroundColor: 'transparent', color: 'inherit', cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  stuckOn: { backgroundColor: tokens.colorBrandBackground, color: '#fff', ':hover': { backgroundColor: tokens.colorBrandBackgroundHover } },
  // [/feature:tableformat]
  headFiltered: { color: tokens.colorBrandForeground1, fontWeight: 600 },
  chipTouch: { '::before': { content: '""', position: 'absolute', inset: '-14px -6px 0' } },
  linkTouch: { '::before': { content: '""', position: 'absolute', inset: '-6px' } },
  source: { position: 'absolute', zIndex: 1, '::before': { content: '""', position: 'absolute', left: 0, top: 0, borderTop: '7px solid #1565C0', borderRight: '7px solid transparent' } },
  result: { position: 'absolute', zIndex: 3, padding: '1px 7px', borderRadius: tokens.borderRadiusMedium, backgroundColor: '#fff', color: '#1565C0', boxShadow: '0 1px 5px rgba(0,0,0,.35)', fontSize: '12px', lineHeight: '18px', whiteSpace: 'nowrap', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'none' },
  refBox: { position: 'absolute', boxSizing: 'border-box', zIndex: 1, pointerEvents: 'none' },
  refDot: { position: 'absolute', width: '8px', height: '8px', zIndex: 2, touchAction: 'none', pointerEvents: 'auto' },
  refDotTouch: { '::before': { content: '""', position: 'absolute', inset: '-12px' } },
  mover: { position: 'absolute', zIndex: 2, cursor: 'move', touchAction: 'none' }, // [feature:tablecellmove]
  filler: { position: 'absolute', zIndex: 2, width: '9px', height: '9px', boxSizing: 'border-box', backgroundColor: tokens.colorBrandBackground, border: '1px solid #fff', cursor: 'crosshair', touchAction: 'none' },
  // Flach auf der Linie: Der Inhalt der Zellen darüber und darunter bleibt lesbar
  fillerTouch: { width: '28px', height: '9px', borderRadius: '5px', border: '1.5px solid #fff', boxShadow: '0 1px 3px rgba(0,0,0,.35)', '::before': { content: '""', position: 'absolute', inset: '-12px -8px -18px' } },
  other: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', border: '2px solid', zIndex: 1 },
  // Der Name steht kurz da und gibt die Zelle dann frei
  dashed: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', border: `2px dashed ${tokens.colorBrandBackground}`, zIndex: 1 },
  hints: { position: 'fixed', zIndex: 1001, minWidth: '160px', maxWidth: 'min(440px, calc(100vw - 16px))', padding: '4px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16 },
  hint: { padding: '5px 10px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  hintText: { marginLeft: '10px', fontSize: '12px', color: tokens.colorNeutralForeground2 },
  call: { padding: '7px 12px 8px', maxWidth: 'min(440px, calc(100vw - 16px))', boxSizing: 'border-box', fontSize: '13px', lineHeight: '19px', pointerEvents: 'none' },
  arg: { color: tokens.colorNeutralForeground2 },
  argNow: { fontWeight: 600, backgroundColor: `color-mix(in srgb, ${tokens.colorBrandForeground1} 22%, transparent)`, borderRadius: '4px', padding: '1px 4px' },
  hintOn: { backgroundColor: tokens.colorNeutralBackground1Selected },
})

interface Edit { sheet: string; pos: Pos; text: string; /** Inhalt zu Beginn: Unverändertes überschreibt nicht, was inzwischen jemand anderes eingetragen hat */ was?: string; bar: boolean; /** Mit einem Zeichen begonnen: Pfeiltasten übernehmen */ quick: boolean; /** gerade eingesetzter Bezug im Text */ ref?: [number, number] | null }
export interface State { table: Table; sheet: string; sel: Selection; edit: Edit | null; fill: ReturnType<typeof fillTarget>; paint: (Style | null)[][] | null; clip: Clip | null; size: { axis: 'row' | 'col'; i: number; v: number } | null
  mode: Mode | null; /** zuletzt Ausgefülltes, solange sich die Reihe noch wechseln lässt */ after: After | null; find: Find
  /** Maus über einem Kopf: Kante, an der das Plus steht */ edge: { axis: 'row' | 'col'; at: number } | null; /** Maus über der aktiven Zelle */ over: boolean
  /** ausgewähltes Bild */ pic: string | null; picClip: PicClip | null; picMove: PicMove | null
  /** angehefteter Kommentar, Kommentar unter der Maus, Übersicht offen */ talk: Talk | null; peek: Pos | null; remarks: boolean
  /** Auswahl wird am Rand gezogen: Ziel, copy mit Strg */ moving?: { box: Box; copy: boolean } | null }
/** total: Ergebnis ablegen, split: Betrag aufteilen, gap: Lücke aufziehen. drag: beim Ziehen, sonst mit Leiste zum Wählen */
type Mode = { k: 'total'; from: { s: string; boxes: Box[] }; fn: Total; to: Pos | null; drag: boolean } | { k: 'split'; from: { s: string } & Pos; box: Box | null; drag: boolean } | { k: 'gap'; axis: 'row' | 'col'; at: number; px: number }
interface After { sheet: string; src: Box; to: FillTo; options: Series[]; pick: number; open: boolean }

let ruler: CanvasRenderingContext2D | null = null
export const family = (st?: Style, base = FONT) => st?.ff ? `"${st.ff}", ${FONTS.find(x => x[0] === st.ff)?.[1] ?? 'sans-serif'}` : base
const sizePx = (z: number, st?: Style) => (st?.fs ?? SIZE) * 4 / 3 * z
// [feature:cellformat]
/** Schriftgröße der Zeichen: hoch- und tiefgestellte sind kleiner, die Zeile bleibt so hoch */
const glyphPx = (z: number, st?: Style) => sizePx(z, st) * fontShare(st)
const dropPx = (z: number, st?: Style) => sizePx(z, st) * vpShift(st)
// [feature:cellformat:else]
// const glyphPx = sizePx
// const dropPx = (_z: number, _st?: Style) => 0
// [/feature:cellformat]
const lineHeight = (z: number, st?: Style) => Math.round(sizePx(z, st) * 1.35)
const measure = (text: string, z: number, style?: Style, font?: string) => {
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = `${style?.i ? 'italic ' : ''}${style?.b ? '700 ' : ''}${glyphPx(z, style)}px ${family(style, font)}`
  return ruler.measureText(text).width
}
/** Umbruch an Wörtern, überlange Wörter an der Zeichengrenze */
function wrapped(text: string, width: number, z: number, st?: Style, font?: string): string[] {
  const out: string[] = []
  for (const part of text.split('\n')) {
    let line = ''
    for (let word of part.split(/(?<= )/)) {
      if (line && measure((line + word).trimEnd(), z, st, font) > width) { out.push(line); line = '' }
      while (word.length > 1 && !line && measure(word.trimEnd(), z, st, font) > width) { let n = word.length - 1; while (n > 1 && measure(word.slice(0, n), z, st, font) > width) n--; out.push(word.slice(0, n)); word = word.slice(n) }
      line += word
    }
    out.push(line)
  }
  return out
}
/** Gedrehter Text: seine Zeilen und die Größe des Blocks vor dem Drehen. room: Höhe, in der er umbricht */
function turnedBlock(full: string, z: number, st: Style, font: string | undefined, room: number | null) {
  const rot = turnOf(st), lh = lineHeight(z, st)
  if (rot === STACKED) { const cols = stackedColumns(full), w = cols.map(c => Math.ceil(Math.max(6 * z, ...c.split('\n').map(x => measure(x, z, st, font)))) + 1); return { rot, lh, lines: cols, cols: w, w: w.reduce((a, b) => a + b, 0), h: Math.max(...cols.map(c => c.split('\n').length)) * lh } }
  const lines = wraps(st) && room !== null ? wrapped(full, turnedRoom(room, lh, rot), z, st, font) : full.split('\n')
  return { rot, lh, lines, cols: null, w: Math.ceil(Math.max(...lines.map(x => measure(x.trimEnd(), z, st, font)))) + 1, h: lines.length * lh }
}
// [feature:cellformat]
/** Inhalt der Zelle: Blocksatz und verteilter Text zeilenweise gestreckt, durchgestrichen neben doppelter Unterstreichung */
function Inner({ text, full, st, link, split }: { text: string; full: string; st: Style | undefined; link: boolean; split(part: string): string[] }) {
  const rows = st?.al === 'justify' || st?.al === 'dist' ? full.split('\n').flatMap(part => split(part).map((x, i, l) => ({ x, last: i === l.length - 1 }))) : null
  const body = rows ? rows.map(({ x, last }, i) => <div key={i} style={stretch(st, x, last) ? { whiteSpace: 'nowrap', textAlign: 'justify', textAlignLast: 'justify' } : undefined}>{x.trimEnd() || ' '}</div>) : text
  return struck(st, link) ? <span style={{ textDecoration: 'line-through', ...(rows ? { display: 'block' } : {}) }}>{body}</span> : body
}
// [/feature:cellformat]
/** Breite einer Stufe des Einzugs */
const INDENT = 9
/** Zeilen je Band, siehe TableGrid */
const BAND = 8
/** Zeichen neben dem Inhalt einer Zelle: Verknüpfung, Kommentar */
interface Extra { key: string; r: number; c: number; x: number; y: number; w: number; h: number; m: boolean }
/** Gezeichnete Zellen nach Ebenen: Eine Fläche verdeckt die Linien aller Bänder, nie deren Text */
interface Sketch { marks: JSX.Element[]; fills: JSX.Element[]; borders: JSX.Element[]; texts: JSX.Element[]; extras: Extra[] }
interface Band { marks: JSX.Element; fills: JSX.Element; borders: JSX.Element; texts: JSX.Element; extras: Extra[] }
const sketch = (): Sketch => ({ marks: [], fills: [], borders: [], texts: [], extras: [] })
const filterSize = (h: number, w: number, z: number) => Math.round(Math.min(20 * Math.max(1, z), h - 4, w - 6))
const isTouch = (e: { pointerType?: string }) => e.pointerType === 'touch'

export interface GridOptions {
  table: Table; write: boolean; zoom: number
  /** Einzelschritte übernehmen; liefert den neuen Stand */
  onOps: (ops: Op[]) => Table
  /** Den letzten eigenen Schritt durch andere ersetzen; make bekommt den Stand davor. Bleibt ein Schritt für Rückgängig */
  onSwap: (make: (t: Table) => Op[],
  ) => Table
  onNote: (text: string) => void
  /** Name, unter dem eigene Kommentare stehen */
  me?: string
  /** Beleg- oder Quellensymbol einer Zelle angeklickt */
  openLink?: (link: Link) => void
  /** Auswahl anderer, die dieselbe Tabelle geöffnet haben */
  others?: Other[]
  /** Eigene Auswahl, als Text für die anderen */
  onSelect?: (sel: string) => void
  /** Hinweis und Farbe am Symbol einer verknüpften Zelle */
  linkNote?: (cell: Cell) => { text: string; tone: string } | null
  /** Weitere Zeilen im Kontextmenü über „Verknüpfung entfernen“ */
  linkMenu?: () => JSX.Element | null
  /** Tabelle als Teil eines Dokuments: so viele Zeilen und Spalten gehören dazu; hidden: Spalten, die beim Kopieren nach außen fehlen; font: Schrift ohne eigene Angabe */
  frame?: { rows: number; cols: number; hidden: number[]; hint: string; font: string }
  /** Kopierter Bereich als HTML mit Formeln für andere Tabellen und Dokumente, und der Weg zurück */
  html?: { write: (box: Box, share?: string) => string; read: (html: string) => Clip | null
    /** Kommentare für andere Tabs bereithalten; liefert ihre Kennung für write. ask: dort nach ihnen fragen, null: nicht mehr da (clipShare.ts) */
    keep?: (c: Clip['comments']) => string | undefined; ask?: (id: string) => Promise<unknown> }
}
export type GridControl = ReturnType<typeof useTableGrid>

/** Auswahl, Eingabe und Befehle einer Tabelle. Dazu gehören <TableGrid> und auf Wunsch <TableFormulaBar>. */
export function useTableGrid({ table, write, zoom, onOps, onSwap, onNote, me, openLink, linkNote, linkMenu, others = NOBODY, onSelect, frame, html,
}: GridOptions) {
  cellFormats.on = formatOn('cellformat') // [feature:cellformat]
  const mobile = useIsMobile(), tone = useTones()
  const [, draw] = useReducer((n: number) => n + 1, 0)
  // Der Stand liegt in einer Ref: Tastatur und Maus lesen immer den neuesten, set() zeichnet neu
  const st = useRef<State>(null as unknown as State)
  st.current ??= { table, sheet: firstSheet(table).id, sel: startAt(firstSheet(table)), edit: null, fill: null, paint: null, clip: null, size: null, mode: null, after: null, find: noFind, edge: null, over: false, pic: null, picClip: null, picMove: null, talk: null, peek: null, remarks: false }
  st.current.table = table
  /** Ausgewählt ist entweder ein Bild oder Zellen: Eine neue Auswahl und jede Eingabe heben die des Bilds auf */
  const set = useCallback((x: Partial<State>) => { if (x.sel || x.edit || x.sheet || x.mode) st.current.pic = null; if (x.sel || x.edit || x.sheet || x.mode) { st.current.peek = null; if (!pending(st.current.talk)) st.current.talk = null } Object.assign(st.current, x); draw() }, [])
  const sheetNow = (): Sheet => st.current.table.sheets.find(x => x.id === st.current.sheet) ?? firstSheet(st.current.table)
  const { sel, edit } = st.current
  const sheet = sheetNow(), merges = mergesOf(sheet)
  /** Auswahl als Bereich; angeschnittene verbundene Zellen gehören ganz dazu */
  const boxOfSel = (x: Selection): Box => x.whole ? rawBox(x) : mergesOf(sheetNow()).grow(rawBox(x))
  const alone = (b: Box) => sizeOf(b) === 1 || (m => !!m && sizeOf(m) === sizeOf(b))(mergesOf(sheetNow()).at(b.r1, b.c1))

  const values = useMemo(() => compute(table), [table])
  const used = useMemo(() => [...detailOf(values)?.spill[sheet.id]?.values() ?? []].reduce((u, b) => ({ row: Math.max(u.row, b.r2), col: Math.max(u.col, b.c2) }), usedOf(sheet)), [sheet, values])
  /** Woher der Wert einer Zelle stammt: x Formel der Ausgangsdatei, owner Zelle der Formel, deren Ergebnis hierher reicht */
  const origin = (p: Pos): { x?: string; owner?: string } | null => { const k = keyOf(p.row, p.col), x = sheetNow().cells[k]?.x, owner = spillOwner(values, sheetNow().id, k); return x ? { x } : owner ? { owner } : null }
  /** Teil eines Ergebnisses über mehrere Zellen: hier nicht zu ändern */
  const locked = (p: Pos): boolean => { const k = origin(p)?.owner; if (k) onNote(t('Diese Zelle gehört zum Ergebnis der Formel in {cell}. Ändern lässt es sich dort.', { cell: k }))
    return !!k }
  const vals = values[sheet.id]
  // Ausgefilterte Zeilen: Befehle und Kopieren wirken nur auf das Sichtbare
  const hidden = useMemo(() => hiddenRows(table, values)[sheet.id] ?? NONE, [table, values, sheet.id])
  // Alle Filter des gezeigten Blatts
  // [feature:tableformat]
  const flts = useMemo<FilterSpot[]>(() => tableFormat() && !frame ? filterSpots(table, values, sheet) : sheetSpots(sheet, vals), [table, values, sheet]) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:tableformat:else]
  // const flts = useMemo<FilterSpot[]>(() => sheetSpots(sheet, vals), [sheet, vals])
  // [/feature:tableformat]
  const shown_ = (keys: string[]) => hidden.size ? keys.filter(k => !hidden.has(parseKey(k).row)) : keys
  // Nicht zu sehen sind außerdem von Hand ausgeblendete Zeilen und Spalten; Befehle wirken wie in Excel auch auf sie
  const offRows = hiddenSet(sheet.hidden?.row), offCols = hiddenSet(sheet.hidden?.col), offR = useMemo(() => !offRows.size ? hidden : !hidden.size ? offRows : new Set([...offRows, ...hidden]), [hidden, offRows])
  const snap = (p: Pos): Pos => ({ row: visible(p.row, 1, offR, MAX_ROWS), col: visible(p.col, 1, offCols, MAX_COLS) })
  const someHidden = (b: Box) => { for (const r of hidden) if (r >= b.r1 && r <= b.r2) return true; return false }
  const hiddenNote = () => onNote(t('Im Bereich sind Zeilen ausgefiltert. Möglich ist das, sobald alle Zeilen sichtbar sind.'))

  // [feature:tableformat]
  const do_ = (ops_: Op[], more: Partial<State> = {}) => {
    const ops = tabs.on && write ? withTables(st.current.table, ops_) : ops_
    if (write && ops.length) st.current.table = onOps(ops); carry(ops); set({ after: null, ...more })
  }
  // [feature:tableformat:else]
  // const do_ = (ops: Op[], more: Partial<State> = {}) => { if (write && ops.length) st.current.table = onOps(ops); carry(ops); set({ after: null, ...more }) }
  // [/feature:tableformat]
  /** Offene Karte bleibt bei ihrer Zelle */
  const carry = (ops: Op[]) => {
    let x = st.current.talk
    for (const op of ops) { const p = x && movedPos(x, op, x.s); if (x) x = p && st.current.table.sheets.some(y => y.id === x!.s) ? { ...x, ...p } : null }
    if (!x && pending(st.current.talk)) onNote(t('Die Zelle wurde gelöscht. Dein Kommentar war: {text}', { text: st.current.talk!.text }))
    st.current.talk = x
  }
  /** Nach Rückgängig und Wiederholen dorthin, wo sich etwas geändert hat */
  const showChange = (ops: Op[], after: Table) => {
    const before = sheetNow().id
    st.current.table = after; carry(ops)
    const last = ops.find(o => 's' in o && after.sheets.some(x => x.id === o.s)), first = ops.find(o => o.t === 'val' || o.t === 'style')
    set({ fill: null, after: null, mode: null, clip: st.current.clip?.cut ? null : st.current.clip, ...(last && 's' in last ? { sheet: last.s } : {}) })
    if (sheetNow().state && !after.sheets.every(x => x.state)) { const x = firstSheet(after); set({ sheet: x.id, sel: startAt(x) }) }
    const one = ops.find((o): o is Extract<Op, { t: 'image' }> => o.t === 'image' && o.s === sheetNow().id), pic = one && Object.keys(one.c).find(k => sheetNow().images?.[k])
    if (pic) { const p = sheetNow().images![pic]; set({ pic }); setTimeout(() => revealRef.current({ row: p.r, col: p.c })); return }
    if (first && 'c' in first) { const x = changedSel(before === sheetNow().id ? st.current.sel : null, ops, sheetNow().id); if (x) { const k = Object.keys(first.c)[0]; select(x, k ? parseKey(k) : x.a) } }
  }
  /** Anderer Stand geladen */
  /** Ergebnis: Hinweis auf Getipptes, das dabei verloren ging; null: nichts */
  const reset = (tab: Table): string | null => {
    const lost = dropInput('load')
    st.current.table = tab; const x = tab.sheets.find(x => x.id === st.current.sheet && !x.state), y = x ?? firstSheet(tab); set({ sheet: y.id, ...(x && x.id === sheet.id && !offR.has(st.current.sel.a.row) ? {} : { sel: startAt(y) }), edit: null, fill: null, clip: null, paint: null, mode: null, after: null, pic: null, picClip: null, picMove: null, talk: null, peek: null })
    return lost
  }

  /** Schritte anderer: Auswahl, offene Eingabe und Kopiertes bleiben bei ihren Zellen, auch wenn sich Zeilen und Spalten verschieben */
  const follow = (ops: Op[], now: Table) => {
    const x = st.current, names = new Map(x.table.sheets.map(y => [y.id, y.name])), here = sheetNow().id, moves = (o: Op): o is Extract<Op, { t: 'ins' | 'del' | 'sort' }> => o.t === 'ins' || o.t === 'del' || o.t === 'sort', more: Partial<State> = {}
    let { sel: s0, edit: e, clip, after: last } = x, lost: string | null = null, down = 0, right = 0
    for (const op of ops) {
      if (op.t === 'renSheet') {
        const old = names.get(op.s), to = now.sheets.find(y => y.id === op.s)?.name
        if (old && to) { if (e) e = reworded(e, f => renameInFormula(f, old, to)); names.set(op.s, to) }
      }
      if (op.t === 'val' || op.t === 'style') { if (last && op.s === last.sheet && Object.keys(op.c).some(k => { const p = parseKey(k), b = last!.to.box; return p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2 })) last = null; continue }
      if (!moves(op)) continue
      if (op.s === here) {
        if (op.t !== 'sort') {
          const n = op.t === 'ins' ? op.n : -op.n
          if (op.axis === 'row' && op.at < geo.rowAt(view.top + fh)) down += n; if (op.axis === 'col' && op.at < colAt(view.left + fw, ex)) right += n
        }
        s0 = movedSel(s0, op, here); dragging.current?.abort(); Object.assign(more, { fill: null, mode: null, edge: null }); setSorting(null); setFilterAt(null)
      }
      if (last?.sheet === op.s) last = null
      if (clip?.sheet === op.s) {
        const b = clip.box, m = op.t === 'sort' ? null : movedSel({ a: { row: b.r1, col: b.c1 }, f: { row: b.r2, col: b.c2 } }, op, op.s), to = m && rawBox(m)
        clip = to && to.r2 - to.r1 === b.r2 - b.r1 && to.c2 - to.c1 === b.c2 - b.c1 ? { ...clip, box: to } : null
      }
      if (!e) continue
      if (op.t !== 'sort') { const n = op.t === 'ins' ? op.n : -op.n, { axis, at } = op; e = reworded(e, f => shiftFormula(f, names.get(op.s) ?? '', e!.sheet === op.s, axis, at, n)) }
      const p = movedPos(e.pos, op, e.sheet)
      if (p) e = { ...e, pos: p }; else { if (e.text !== e.was) lost = e.text; e = null }
    }
    if (e && !now.sheets.some(y => y.id === e!.sheet)) { if (e.text !== e.was) lost = e.text; e = null }
    if (lost !== null) onNote(t('Die Zelle wurde von jemand anderem gelöscht. Deine Eingabe war: {text}', { text: lost }))
    if (e !== x.edit && e) { const el = field(); if (el && e.text !== x.edit!.text) { const end = el.value.length - (el.selectionStart ?? 0); caret.current = [Math.max(0, e.text.length - end), Math.max(0, e.text.length - end)] } }
    conds.follow(ops); checks.follow(ops, new Map(x.table.sheets.map(y => [y.id, y.name])), now)
    x.table = now; carry(ops)
    if (!now.sheets.some(y => y.id === here && !y.state)) Object.assign(more, { sheet: firstSheet(now).id, fill: null, mode: null })
    // Was im Fenster steht, bleibt stehen
    const g0 = grid.current
    if (g0 && (down || right)) want.current = { l: Math.max(0, g0.scrollLeft + right * COL_W * zoom), t: Math.max(0, g0.scrollTop + down * rh) }
    set({ ...more, sel: more.sheet ? startAt(firstSheet(now)) : s0, edit: e, clip: clip && now.sheets.some(y => y.id === clip!.sheet) ? clip : null, after: last, pic: more.sheet || e ? null : x.pic, talk: x.talk })
  }
  const reworded = (e: Edit, fix: (f: string) => string): Edit => {
    const one = (text: string) => { if (text[0] !== '=') return text; try { const f = fromLocal(text.slice(1), lang), to = fix(f); return to === f ? text : '=' + toLocal(to, lang) } catch { return text } }
    const text = one(e.text)
    return { ...e, text, ...(e.was !== undefined ? { was: one(e.was) } : {}), ...(text !== e.text ? { ref: null } : {}) }
  }

  /** Ausgefilterte Zeilen bleiben unberührt, und unter verbundene Zellen gerät kein Inhalt */
  const visibleOps = (ops: Op[]): Op[] => {
    const m = mergesOf(sheetNow())
    if (!hidden.size && !m.list.length) return ops
    return ops.map(o => {
      if (o.t !== 'val' && o.t !== 'style' && o.t !== 'link' || o.s !== sheetNow().id) return o
      return { ...o, c: Object.fromEntries(Object.entries(o.c).filter(([k, x]) => { const p = parseKey(k); return !hidden.has(p.row) && (o.t === 'style' || !x || !isCovered(m, p.row, p.col)) })) } as Op
    })
  }

  /** Bereich, auf den ein Befehl wirkt; null mit Hinweis, wenn er zu groß ist */
  const range = (min = 0): Box | null => {
    const b = limit(boxOfSel(st.current.sel), usedOf(sheetNow()), st.current.sel.whole, min)
    if (sizeOf(b) <= MAX_AT_ONCE) return b
    onNote(t('Der markierte Bereich ist zu groß. Möglich sind bis zu {n} Zellen auf einmal.', { n: MAX_AT_ONCE }))
    return null
  }
  const restyle = (x: Partial<Style> | ((c: Cell | undefined, key: string) => Partial<Style>)) => {
    const b = range(100)
    if (b) do_([{ t: 'style', s: sheetNow().id, c: Object.fromEntries(shown_(keysOf(b)).map(k => [k, (typeof x === 'function' ? x(sheetNow().cells[k], k) : x) as Style])) }])
  }
  /** Jede Zelle geht von ihrer eigenen Größe aus. Ohne Angabe gilt die Standardgröße, im Dokument (frame) die des Textes. */
  const scaleFont = (dir: 1 | -1) => { const base = frame ? 11 : SIZE; restyle(c => { const n = fontStep(c?.s?.fs ?? base, dir, 1, 400); return { fs: n === base ? gone : n } }) }
  const linked = () => shown_(filled(sheetNow(), boxOfSel(st.current.sel))).filter(k => sheetNow().cells[k].l)
  /** Zeilen oder Spalten der Auswahl ausblenden; danach steht die Auswahl auf der nächsten sichtbaren */
  const hide = (axis: 'row' | 'col') => {
    const b = boxOfSel(st.current.sel), [lo, hi] = axis === 'row' ? [b.r1, b.r2] : [b.c1, b.c2], max = axis === 'row' ? MAX_ROWS : MAX_COLS, sh = sheetNow(), ops = hideOps(sh, axis, lo, hi, true)
    const left = visible(hi + 1 < max ? hi + 1 : lo - 1, hi + 1 < max ? 1 : -1, new Set([...axis === 'row' ? offR : offCols, ...Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)]), max)
    if (left < 0 || left >= lo && left <= hi) { onNote(axis === 'row' ? t('Mindestens eine Zeile bleibt sichtbar.') : t('Mindestens eine Spalte bleibt sichtbar.')); return }
    if (ops.length) do_(ops, { edge: null, sel: st.current.sel.whole ? headSel(axis, left, left) : at(axis === 'row' ? left : b.r1, axis === 'col' ? left : b.c1) })
  }
  /** Ausgeblendetes an der Auswahl; leer: nichts zum Einblenden */
  const unhidable = (axis: 'row' | 'col'): Span[] => { const b = boxOfSel(st.current.sel); return near(sheetNow().hidden?.[axis], axis === 'row' ? b.r1 : b.c1, axis === 'row' ? b.r2 : b.c2) }
  const unhide = (axis: 'row' | 'col', l: Span[] = unhidable(axis)) => {
    if (!l.length) return
    commit()
    do_(l.flatMap(([a, z]) => hideOps(sheetNow(), axis, a, z, false)), { edge: null, sel: headSel(axis, l[0][0], Math.min(l[0][1], l[0][0] + 999)) })
    setTimeout(() => revealRef.current(axis === 'row' ? { row: l[0][0], col: st.current.sel.a.col } : { row: st.current.sel.a.row, col: l[0][0] }))
  }
  // [feature:xlsxprint]
  /** Leiste der Gliederung neben den Köpfen: senkrechte Striche je Ebene, Knopf mit + oder − an der Zusammenfassung der Gruppe */
  const gutter = (axis: 'row' | 'col', from: number, to: number) => {
    const lv = sheet.outline?.[axis]
    if (!outlineOn || !lv || frame) return null
    const row = axis === 'row', off = row ? offR : offCols, size = row ? og.r : og.c
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).filter(i => !off.has(i) && (lv[i] || outSums[axis].has(i))).map(i => {
      const at = row ? { left: 0, top: geo.top(i), width: size, height: geo.height(i) } : { top: 0, left: ex[i], height: size, width: ex[i + 1] - ex[i] }
      return <div key={`o${i}`} style={{ position: 'absolute', zIndex: 3, pointerEvents: 'none', ...at }}>
        {Array.from({ length: lv[i] ?? 0 }, (_, k) => <span key={k} style={{ position: 'absolute', background: tokens.colorNeutralForeground3, ...(row ? { left: k * OUT + 7, top: 0, bottom: 0, width: 2 } : { top: k * OUT + 7, left: 0, right: 0, height: 2 }) }} />)}
        {(outSums[axis].get(i) ?? []).map(g => <button key={g.l} type="button" data-outline="" aria-label={g.closed ? t('Gruppe aufklappen') : t('Gruppe zuklappen')} title={g.closed ? t('Gruppe aufklappen') : t('Gruppe zuklappen')}
          style={{ position: 'absolute', pointerEvents: 'auto', padding: 0, width: 11, height: 11, lineHeight: '9px', fontSize: 11, textAlign: 'center', cursor: 'pointer', border: `1px solid ${tokens.colorNeutralForeground3}`, background: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, ...(row ? { left: g.l * OUT - OUT + 2, top: 'calc(50% - 5px)' } : { top: g.l * OUT - OUT + 2, left: 'calc(50% - 5px)' }) }}
          onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); commit(); do_(toggleOps(sheetNow(), axis, g), { edge: null }) }}>{g.closed ? '+' : '\u2212'}</button>)}
      </div>
    })
  }
  /** Knöpfe 1, 2, 3 … in der Ecke: nur die Ebenen bis dahin zeigen */
  const levels = () => outlineOn && !frame && (og.r > 0 || og.c > 0) ? <>
    {(['row', 'col'] as const).map(axis => outlineDepth(sheet, axis) > 0 && Array.from({ length: outlineDepth(sheet, axis) + 1 }, (_, k) => <button key={axis + k} type="button" data-outline="" aria-label={t('Ebene {n} zeigen', { n: k + 1 })} title={t('Ebene {n} zeigen', { n: k + 1 })}
      style={{ position: 'absolute', padding: 0, width: 12, height: 12, lineHeight: '10px', fontSize: 10, cursor: 'pointer', border: `1px solid ${tokens.colorNeutralForeground3}`, background: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, ...(axis === 'row' ? { left: k * OUT + 2, top: hh - 15 } : { left: 2, top: k * OUT + 2 }) }}
      onClick={e => { e.stopPropagation(); commit(); do_(levelOps(sheetNow(), axis, k), { edge: null }) }}>{k + 1}</button>))}
  </> : null
  /** Zeilen oder Spalten der Auswahl in eine Gruppe nehmen (up) oder aus ihr heraus */
  const group = (up: boolean) => {
    const b = boxOfSel(st.current.sel), w = st.current.sel.whole, axis = w === 'col' || (!w && b.r1 === b.r2 && b.c2 > b.c1) ? 'col' : 'row', sh = sheetNow()
    const op = groupOp(sh, axis, axis === 'row' ? b.r1 : b.c1, axis === 'row' ? b.r2 : b.c2, up)
    if (!op) { if (up) onNote(t('Mehr als sieben Ebenen sind nicht möglich.')); return }
    commit()
    do_([op, ...(up ? [] : afterUngroup(sh, op))], { edge: null })
  }
  // [/feature:xlsxprint]
  /** Beim Löschen und Leeren ganzer Bereiche: sagen, dass auch Unsichtbares betroffen war */
  const hiddenIn = (axis: 'row' | 'col', a: number, z: number) => { let n = 0; for (const [x, y] of sheetNow().hidden?.[axis] ?? []) n += Math.max(0, Math.min(y, z) - Math.max(x, a) + 1); return n }
  // [feature:tablelinks]
  /** Ziel in dieser Tabelle („Blatt!A1“) anspringen */
  const jumpTo = (place: string): boolean => {
    const i = place.lastIndexOf('!'); let name = place.slice(0, i); if (name.startsWith("'")) name = name.slice(1, -1).replace(/''/g, "'")
    const to = st.current.table.sheets.find(x => x.name === name), x = readPlace(place.slice(i + 1).split(':')[0].replace(/\$/g, ''))
    if (!to || to.state || !x) { onNote(t('Das Ziel „{place}“ gibt es nicht.', { place })); return false }
    commit(); goSheet(to.id); select(x, x.a); focusGrid(); return true
  }
  const [linking, setLinking] = useState<{ start: string } | null>(null)
  const linkAt = () => sheetNow().cells[keyOf(st.current.sel.a.row, st.current.sel.a.col)]?.u ?? ''
  const editLink = () => { if (!write || !featureOn('tablelinks')) return; commit(); setLinking({ start: linkAt() }) }
  const setLink = (u: string | null) => {
    const sh = sheetNow(), keys = shown_(keysOf(boxOfSel(st.current.sel))), val: Record<string, { v: string }> = {}
    if (u) for (const k of keys) { const c = sh.cells[k]; if (!c || c.v === undefined && c.f === undefined) val[k] = { v: u } }
    const ops: Op[] = []
    if (Object.keys(val).length) ops.push({ t: 'val', s: sh.id, c: val })
    ops.push({ t: 'link', s: sh.id, c: Object.fromEntries(keys.filter(k => u || sh.cells[k]?.u).map(k => [k, u ? { u } : null])) })
    if (Object.keys((ops[ops.length - 1] as Extract<Op, { t: "link" }>).c).length) do_(ops)
    setLinking(null); setTimeout(focusGrid)
  }
  const hasLink = () => !!linkAt()
  // [/feature:tablelinks]
  // [feature:tablecharts]
  const [charting, setCharting] = useState<{ id: string | null; ch: Chart; size: { w: number; h: number } } | null>(null)
  /** Neues Diagramm aus der Auswahl; eine einzelne Zelle steht für den zusammenhängenden Bereich um sie */
  const openChart = () => {
    if (!write || frame || !chartsOn('tablecharts')) return
    commit()
    const sel = st.current.sel, b0 = limit(boxOfSel(sel), usedOf(sheetNow()), sel.whole)
    const b = sizeOf(b0) === 1 ? regionAt(values[sheetNow().id] ?? new Map(), sel.a.row, sel.a.col) ?? b0 : b0
    setCharting({ id: null, ch: { k: 'col', src: boxRange(b), ...(defaultRows(b) ? { rows: true } : {}) }, size: { w: CHART_W, h: CHART_H } })
  }
  const putChart = (ch: Chart) => {
    const x = charting; setCharting(null); setTimeout(focusGrid)
    if (!x || !write) return
    const sh = sheetNow()
    if (x.id) { if (sh.images?.[x.id]) do_([{ t: 'image', s: sh.id, c: { [x.id]: { ch } } }], { pic: x.id }); return }
    const b = ch.src ? rangeBox(ch.src) : null, one = 'p' + chartId()
    const r = b ? b.r1 : st.current.sel.a.row, c = b ? Math.min(b.c2 + 1, MAX_COLS - 1) : st.current.sel.a.col
    const n = { f: '', r, c, x: 0, y: 0, w: CHART_W, h: CHART_H, ch }; n.r = chartRow(sh, n, ROW_H, COL_W)
    do_([{ t: 'image', s: sh.id, c: { [one]: n } }], { pic: one })
    setTimeout(() => revealRef.current({ row: n.r, col: n.c }, picEnd(sh, n, ROW_H, COL_W)))
  }
  // [/feature:tablecharts]
  // [feature:tablesmartart]
  const [smarting, setSmarting] = useState<{ id: string | null; sa: SmartArt; size: { w: number; h: number }; at?: Pos } | null>(null)
  /** Neue SmartArt; Texte der Auswahl werden zu Elementen, die SmartArt steht dann rechts daneben */
  const openSmart = () => {
    if (!write || frame || !smartOn('tablesmartart')) return
    commit()
    const sel = st.current.sel, b = limit(boxOfSel(sel), usedOf(sheetNow()), sel.whole), lines = sizeOf(b) > 1 && sizeOf(b) <= 2000 ? textsIn(sheetNow(), values[sheetNow().id], b, lang, 60) : []
    const text = (lines.length > 1 ? lines : [t('smartart|Planen'), t('smartart|Umsetzen'), t('smartart|Prüfen'), t('smartart|Verbessern')]).join('\n')
    setSmarting({ id: null, sa: { k: 'process', text }, size: { w: SMART_W, h: SMART_H }, at: lines.length > 1 ? { row: b.r1, col: Math.min(b.c2 + 1, MAX_COLS - 1) } : sel.a })
  }
  const putSmart = (sa: SmartArt) => {
    const x = smarting; setSmarting(null); setTimeout(focusGrid)
    if (!x || !write) return
    const sh = sheetNow()
    if (x.id) { if (sh.images?.[x.id]) do_([{ t: 'image', s: sh.id, c: { [x.id]: { sa } } }], { pic: x.id }); return }
    const one = 'p' + smartId(), a = x.at ?? st.current.sel.a
    const n = { f: '', r: a.row, c: a.col, x: 0, y: 0, w: SMART_W, h: SMART_H, sa }; n.r = smartRow(sh, n, ROW_H, COL_W)
    do_([{ t: 'image', s: sh.id, c: { [one]: n } }], { pic: one })
    setTimeout(() => revealRef.current({ row: n.r, col: n.c }, picEnd(sh, n, ROW_H, COL_W)))
  }
  // [/feature:tablesmartart]
  /** Dialog zu etwas Gezeichnetem öffnen */
  const editDrawn = (id: string) => {
    const p = sheetNow().images?.[id]
    if (!p || !write) return
    commit()
    if (p.ch && chartsOn('tablecharts')) setCharting({ id, ch: p.ch, size: { w: p.w, h: p.h } }) // [feature:tablecharts]
    if (p.sa && smartOn('tablesmartart')) setSmarting({ id, sa: p.sa, size: { w: p.w, h: p.h } }) // [feature:tablesmartart]
  }
  const unlink = () => { const keys = linked(); if (keys.length) do_([{ t: 'link', s: sheetNow().id, c: Object.fromEntries(keys.map(k => [k, null])) }]) }
  const clearFormat = () => { const keys = shown_(filled(sheetNow(), boxOfSel(st.current.sel))).filter(k => sheetNow().cells[k].s); if (keys.length) do_(noLook(sheetNow(), keys)) }
  const clearContent = () => { const keys = shown_(filled(sheetNow(), boxOfSel(st.current.sel))).filter(k => sheetNow().cells[k].v !== undefined || sheetNow().cells[k].f !== undefined); if (keys.length) do_([{ t: 'val', s: sheetNow().id, c: Object.fromEntries(keys.map(k => [k, null])) }]) }
  const lines = (what: 'ins' | 'del', axis: 'row' | 'col', after = false) => {
    const b = boxOfSel(st.current.sel), first = axis === 'row' ? b.r1 : b.c1, n = (axis === 'row' ? b.r2 : b.c2) - first + 1, from = after ? first + n : first, p = { row: axis === 'row' ? from : b.r1, col: axis === 'col' ? from : b.c1 }
    if (n >= (axis === 'row' ? MAX_ROWS : MAX_COLS)) return
    const u = usedOf(sheetNow())
    if (what === 'ins' && (axis === 'row' ? u.row + n >= MAX_ROWS : u.col + n >= MAX_COLS)) { onNote(t('Das Blatt bietet dafür nicht genügend Platz.')); return }
    // Gelöscht werden nur sichtbare Zeilen, von unten nach oben
    const parts: Op[] = [], lost = what === 'del' ? hiddenIn(axis, from, from + n - 1) : 0
    if (what === 'del' && axis === 'row' && someHidden(b)) { for (let e = from + n - 1; e >= from; e--) { if (hidden.has(e)) continue; let a = e; while (a > from && !hidden.has(a - 1)) a--; parts.push({ t: 'del', s: sheetNow().id, axis, at: a, n: e - a + 1 }); e = a } }
    // [feature:tableformat]
    const one_: Op[] = [{ t: what, s: sheetNow().id, axis, at: from, n }]
    do_(parts.length ? parts : what === 'ins' && tabs.on ? insertOps(st.current.table, sheetNow().id, axis, from, n, one_, tabs.here()?.name) : one_, { clip: null, sel: what === 'del' && st.current.sel.whole !== axis ? at(p.row, p.col) : !after ? st.current.sel : st.current.sel.whole ? headSel(axis, from, from + n - 1) : at(p.row, p.col) })
    // [feature:tableformat:else]
    // do_(parts.length ? parts : [{ t: what, s: sheetNow().id, axis, at: from, n }], { clip: null, sel: what === 'del' && st.current.sel.whole !== axis ? at(p.row, p.col) : !after ? st.current.sel : st.current.sel.whole ? headSel(axis, from, from + n - 1) : at(p.row, p.col) })
    // [/feature:tableformat]
    if (lost) onNote(axis === 'row' ? lost === 1 ? t('Darunter war eine ausgeblendete Zeile. Rückgängig holt sie zurück.') : t('Darunter waren {n} ausgeblendete Zeilen. Rückgängig holt sie zurück.', { n: lost }) : lost === 1 ? t('Darunter war eine ausgeblendete Spalte. Rückgängig holt sie zurück.') : t('Darunter waren {n} ausgeblendete Spalten. Rückgängig holt sie zurück.', { n: lost }))
  }
  const tooMuchTalk = () => t('Ohne Kommentare eingefügt: Zusammen sind sie zu umfangreich.')
  /** Kopierte oder ausgeschnittene Zeilen und Spalten vor der Auswahl einfügen */
  const insertClip = () => {
    const c = st.current.clip, b = boxOfSel(st.current.sel), axis = c?.whole
    if (!c || !axis) return
    const n = axis === 'row' ? c.cells.length : c.cells[0].length, u = usedOf(sheetNow())
    if (axis === 'row' ? u.row + n >= MAX_ROWS : u.col + n >= MAX_COLS) { onNote(t('Das Blatt bietet dafür nicht genügend Platz.')); return }
    const r = insertClipOps(st.current.table, sheetNow().id, axis, axis === 'row' ? b.r1 : b.c1, c)
    if (r && !c.cut && !commentsFit(c, r.box)) onNote(tooMuchTalk())
    if (r?.ops.length) do_(r.ops, { clip: r.clip, sel: axis === 'row' ? headSel(axis, r.box.r1, r.box.r2) : headSel(axis, r.box.c1, r.box.c2) })
  }
  const decimals = (by: number) => restyle((c, k) => {
    const nf = c?.s?.nf, v = vals.get(k)
    if (isDay(nf) || isClock(nf) || nf?.k === 'text') return {}
    if (nf?.k === 'code') return { nf: { k: 'code', code: stepCode(nf.code!, by) } } // [feature:cellformat]
    const shown = typeof v === 'number' && !nf ? (String(v).split('.')[1] ?? '').length : decimalsOf(nf) ?? (nf?.k === 'pct' ? 0 : 2)
    return { nf: { ...(nf ?? { k: 'num' }), d: clamp(shown + by, 0, 10) } as NumberFormat }
  })
  const autosum = (fn = 'SUM') => {
    const b = boxOfSel(st.current.sel), sh = sheetNow(), num = (r: number, c: number) => typeof vals.get(keyOf(r, c)) === 'number', part = { SUM: 9, AVERAGE: 1, COUNT: 2, MAX: 4, MIN: 5 }[fn]
    // In einer gefilterten Liste nur das Sichtbare: TEILERGEBNIS
    const open = (r1: number, r2: number) => part && someHidden({ r1, r2, c1: 0, c2: 0 }) ? `SUBTOTAL(${part},` : `${fn}(`, sum = (r1: number, c1: number, r2: number, c2: number) => `${open(r1, r2)}${boxName({ r1, c1, r2, c2 })})`
    if (st.current.sel.whole) return
    if (b.r2 > b.r1 && !alone(b)) {
      // Mehrere Zeilen markiert: unter jede Spalte die Summe, in die letzte Zeile, wenn sie leer ist
      const free = Array.from({ length: b.c2 - b.c1 + 1 }, (_, i) => b.c1 + i).every(c => !sh.cells[keyOf(b.r2, c)]?.f && sh.cells[keyOf(b.r2, c)]?.v === undefined), row = free ? b.r2 : b.r2 + 1, to = free ? b.r2 - 1 : b.r2
      if (row >= MAX_ROWS) return
      do_([{ t: 'val', s: sh.id, c: Object.fromEntries(Array.from({ length: b.c2 - b.c1 + 1 }, (_, i) => [keyOf(row, b.c1 + i), { f: sum(b.r1, b.c1 + i, to, b.c1 + i) }])) }], { sel: { a: { row, col: b.c1 }, f: { row, col: b.c2 } } })
      return
    }
    // Eine Zelle: Summe der Zahlen darüber, sonst links daneben; als Formel zum Anpassen
    const { row, col } = st.current.sel.a
    let r = row - 1, c = col - 1
    while (r >= 0 && num(r, col)) r--
    while (c >= 0 && num(row, c)) c--
    const ref = r < row - 1 ? boxName({ r1: r + 1, c1: col, r2: row - 1, c2: col }) : c < col - 1 ? boxName({ r1: row, c1: c + 1, r2: row, c2: col - 1 }) : ''
    const head = '=' + toLocal(open(r + 1, row - 1), lang)
    begin(head + ref + ')', false, false, [head.length, head.length + ref.length])
  }

  // ---------------- Sortieren und Filtern ----------------

  const [sorting, setSorting] = useState<SortPlan | null>(null), [filterAt, setFilterAt] = useState<{ head: number; col: number; target: HTMLElement | null } | null>(null)
  /** Liste, um die es geht: die Auswahl, sonst der Filter, sonst der zusammenhängende Bereich um die Zelle */
  const listNow = (): { box: Box; header: boolean; tab?: string } | null => {
    const sh = sheetNow(), sel0 = st.current.sel, b = limit(boxOfSel(sel0), usedOf(sh), sel0.whole), f = sh.filter, p = sel0.a
    // [feature:tableformat]
    const own = tabs.here()
    if (own) return { box: { r1: own.head < 0 ? own.r1 : own.head, r2: own.r2, c1: own.box.c1, c2: own.box.c2 }, header: own.head >= 0, tab: own.name }
    // [/feature:tableformat]
    const inFilter = f && b.r2 >= f.r && b.r1 <= filterEnd(sh, vals, f) + 1 && p.col >= f.c1 && p.col <= f.c2
    if (inFilter && (b.c1 === b.c2 || sel0.whole)) return { box: { r1: f.r, r2: filterEnd(sh, vals, f), c1: f.c1, c2: f.c2 }, header: true }
    let start = p.row
    if (sel0.whole === 'col' || sel0.whole === 'all') { start = 0; while (start < used.row && !has(start, p.col)) start++ }
    const around = regionAt(vals, start, p.col)
    const box_ = !sel0.whole && b.r2 > b.r1 && (b.c2 > b.c1 || !around || around.c1 === around.c2) ? b : around
    return box_ && box_.r2 > box_.r1 ? { box: box_, header: hasHeader(sh, vals, box_) } : null
  }
  const noList = () => onNote(t('Dafür wird eine Liste mit mehreren Zeilen gebraucht. Markiert werden kann eine Zelle darin oder die ganze Liste.'))
  const runSort = (p: SortPlan) => {
    const sh = sheetNow(), data = dataOf(sh, p.box, p.header), big = Object.entries(sh.merges ?? {}).some(([k, [h, w]]) => { const q = parseKey(k); return q.row <= data.r2 && q.row + h > data.r1 && q.col <= data.c2 && q.col + w > data.c1 })
    setSorting(null)
    if (big) { onNote(t('In der Liste sind Zellen verbunden. Sortieren ist möglich, sobald der Verbund aufgelöst ist.')); return }
    // [feature:tableformat]
    const op = p.tab ? sortTableOp(st.current.table, values, p.tab, p.keys) : sortOp(sh, vals, data, p.keys, lang)
    // [feature:tableformat:else]
    // const op = sortOp(sh, vals, data, p.keys, lang)
    // [/feature:tableformat]
    if (op) do_([op]); else onNote(t('Die Liste ist bereits so sortiert.'))
  }
  const sortBy = (desc: boolean, col = st.current.sel.a.col) => { const l = listNow(); if (!l) noList(); else runSort({ ...l, keys: [{ col: clamp(col, l.box.c1, l.box.c2), desc }] }) }
  const openSort = () => { const l = listNow(); if (!l) noList(); else setSorting({ ...l, keys: [{ col: clamp(st.current.sel.a.col, l.box.c1, l.box.c2), desc: false } as SortKey] }) }
  const toggleFilter = () => {
    // [feature:tableformat]
    const own = tabs.here()
    if (own) { if (own.head < 0) onNote(t('Dafür wird die Überschriftenzeile gebraucht.')); else tabs.turn('fb', !own.n.fb); return }
    // [/feature:tableformat]
    const sh = sheetNow()
    if (sh.filter) { do_([{ t: 'filter', s: sh.id, f: null }]); return }
    const l = listNow()
    if (!l) { noList(); return }
    do_([{ t: 'filter', s: sh.id, f: { r: l.box.r1, r2: dataOf(sh, l.box, true).r2, c1: l.box.c1, c2: l.box.c2 } }])
  }
  /** Filter, der gerade Zeilen ausblendet: der an der Zelle, sonst jeder */
  const hiding = () => { const on = flts.filter(f => Object.keys(f.hide).length), p = st.current.sel.a, here = on.filter(f => p.row >= f.head && p.row <= f.r2 && p.col >= f.c1 && p.col <= f.c2); return here.length ? here : on }
  const showAll = () => { const ops = hiding().flatMap(f => f.clear()); if (ops.length) do_(ops) }
  const openFilter = (head: number, col: number, target: HTMLElement | null) => { commit(); setFilterAt({ head, col, target }) }
  const spot = filterAt && flts.find(f => f.head === filterAt.head && filterAt.col >= f.c1 && filterAt.col <= f.c2)
  const rowsUi = <>
    {/* [feature:tablelinks] */}
    {linking && <CellLinkDialog start={linking.start} onSet={setLink} onRemove={() => setLink(null)} onClose={() => { setLinking(null); setTimeout(focusGrid) }} />}
    {/* [/feature:tablelinks] */}
    {/* [feature:tablecharts] */}
    {charting && <ChartDialog start={charting.ch} fresh={!charting.id} sheet={sheet} vals={vals} size={charting.size} onOk={putChart} onClose={() => { setCharting(null); setTimeout(focusGrid) }} />}
    {/* [/feature:tablecharts] */}
    {/* [feature:tablesmartart] */}
    {smarting && <SmartArtDialog start={smarting.sa} fresh={!smarting.id} size={smarting.size} onOk={putSmart} onClose={() => { setSmarting(null); setTimeout(focusGrid) }} />}
    {/* [/feature:tablesmartart] */}
    {sorting && <SortDialog plan={sorting} sheet={sheet} vals={vals} onClose={() => { setSorting(null); setTimeout(focusGrid) }} onSort={p => { runSort(p); setTimeout(focusGrid) }} />}
    {filterAt && spot && <FilterMenu key={filterAt.head + '-' + filterAt.col} spot={spot} vals={vals} sheet={sheet} col={filterAt.col} target={filterAt.target} onClose={() => { setFilterAt(null); setTimeout(focusGrid) }}
      onSort={desc => { setFilterAt(null); runSort({ box: { r1: spot.head, r2: spot.r2, c1: spot.c1, c2: spot.c2 }, header: true, tab: spot.tab, keys: [{ col: filterAt.col, desc }] }); setTimeout(focusGrid) }}
      onHide={hide => { setFilterAt(null); do_([spot.set(filterAt.col, hide)]); setTimeout(focusGrid) }} />}
  </>
  /** „12 von 60 Zeilen“, solange ein Filter Zeilen ausblendet */
  const filtered = (f => f ? { n: f.r2 - f.head - [...hidden].filter(r => r > f.head && r <= f.r2).length, of: f.r2 - f.head } : null)(hiding()[0])

  // ---------------- Eingeben ----------------

  const cellRef = useRef<HTMLTextAreaElement>(null), fxRef = useRef<HTMLInputElement>(null), caret = useRef<[number, number] | null>(null), touch = useRef(false)
  const field = () => st.current.edit?.bar || st.current.edit && st.current.edit.sheet !== sheetNow().id ? fxRef.current : cellRef.current
  const focusGrid = () => { if (touch.current) { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); grid.current?.focus({ preventScroll: true }) } else cellRef.current?.focus({ preventScroll: true }) }
  /** Ein Dialog liegt über dem Raster: den Fokus dort lassen, sonst gilt der Dialog als verborgen */
  const covered = () => [...document.querySelectorAll('[role=dialog][aria-modal=true]')].some(d => !d.contains(grid.current))
  const textOf = (p: Pos, sh = sheetNow()) => { const k = keyOf(p.row, p.col), c = sh.cells[k]
    if (spillOwner(values, sh.id, k)) return show(values[sh.id].get(k), c?.s?.nf, lang); return c?.f !== undefined ? '=' + toLocal(c.f, lang) : editCell(c, lang) }
  const begin = (text: string, bar: boolean, quick: boolean, mark?: [number, number]) => {
    if (!write || locked(st.current.sel.a)) return
    bar ||= touch.current
    caret.current = mark ?? [text.length, text.length]
    set({ edit: { sheet: sheetNow().id, pos: st.current.sel.a, text, was: textOf(st.current.sel.a), bar, quick }, fill: null })
    reveal(st.current.sel.a)
    // Sofort, noch im Tippen: sonst öffnet Android die Tastatur nicht
    ;(bar ? fxRef.current : cellRef.current)?.focus({ preventScroll: true })
  }
  const commit = (): boolean => {
    const e = st.current.edit
    if (!e) return true
    const sh = st.current.table.sheets.find(x => x.id === e.sheet), key = keyOf(e.pos.row, e.pos.col)
    const more = { edit: null, fill: null, sheet: e.sheet }
    if (!sh || e.text === e.was || e.text === textOf(e.pos, sh)) { set(more); return true }
    const typed = typeOps(sh, { [key]: e.text }, lang, st.current.table)
    const ops = frame ? typed : checks.guard(sh, e.pos, e.text, typed)
    // [feature:tablelinks]
    const keep = ops && sh.cells[key]?.u && ops.some(o => o.t === 'val' && o.s === sh.id && key in o.c) ? [{ t: 'link', s: sh.id, c: { [key]: { u: sh.cells[key].u! } } } as Op] : []
    // [feature:tableformat]
    if (ops) do_([...ops, ...keep, ...(tabs.on ? growOps(st.current.table, sh.id, { r1: e.pos.row, r2: e.pos.row, c1: e.pos.col, c2: e.pos.col }, ops) : continueOps(st.current.table, sh.id, e.pos.row, e.pos.col, ops))], more); else set({ ...more, sel: at(e.pos.row, e.pos.col) })
    // [feature:tableformat:else]
    // if (ops) do_([...ops, ...keep, ...continueOps(st.current.table, sh.id, e.pos.row, e.pos.col, ops)], more); else set({ ...more, sel: at(e.pos.row, e.pos.col) })
    // [/feature:tableformat]
    // [feature:tablelinks:else]
    // if (ops) do_([...ops, ...continueOps(st.current.table, sh.id, e.pos.row, e.pos.col, ops)], more); else set({ ...more, sel: at(e.pos.row, e.pos.col) })
    // [/feature:tablelinks]
    // [feature:tableformat]
    // Eine neue Formel gilt für die ganze Spalte; eigener Schritt, damit sich das allein zurücknehmen lässt
    if (ops && tabs.on && e.text[0] === '=' && st.current.table.names) { const now = st.current.table, more_ = calcOps(now, compute(now), sh.id, e.pos.row, e.pos.col); if (more_.length) do_(more_) }
    // [/feature:tableformat]
    return !!ops
  }
  /** Zu den Zellen eines Namens */
  const goName = (name: string) => {
    const tab = st.current.table, k = findName(tab.names, name.trim()), at = k === undefined ? null : placeOf(tab, k, isTotal), to = at && tab.sheets.find(x => x.name.toLowerCase() === at.sheet.toLowerCase())
    if (!at || !to) return
    const b = at.box, x = { a: { row: b.r1, col: b.c1 }, f: { row: b.r2, col: b.c2 } }
    commit(); goSheet(to.id); if (!to.state) select(x, x.a); focusGrid()
  }
  const commitRef = useRef(commit); commitRef.current = commit
  const cancel = () => { const e = st.current.edit; if (e) set({ edit: null, fill: null, sheet: e.sheet }); focusGrid() }
  const typing = (text: string, el: HTMLInputElement | HTMLTextAreaElement, bar: boolean) => {
    const e = st.current.edit
    if (!e && write && text && locked(st.current.sel.a)) return
    caret.current = [el.selectionStart ?? text.length, el.selectionEnd ?? text.length]
    if (e) set({ edit: { ...e, text, bar, ref: null }, fill: null })
    else if (write && text) set({ edit: { sheet: sheetNow().id, pos: st.current.sel.a, text, was: textOf(st.current.sel.a), bar, quick: !bar }, fill: null })
    setHint(0); setMark(el.selectionStart ?? text.length)
  }
  useLayoutEffect(() => {
    const el = field()
    if (st.current.edit && el) {
      if (document.activeElement !== el && !document.activeElement?.closest('[role=dialog][aria-modal=true]')) el.focus({ preventScroll: true })
      if (caret.current) { el.setSelectionRange(...caret.current); setMark(caret.current[1]) }
    }
    caret.current = null
  })
  /** Beim Schreiben einer Formel angeklickte Zellen als Bezug einsetzen */
  const pointTo = (x: Selection): boolean => {
    const e = st.current.edit, el = field()
    if (!e) return checks.point(x) || conds.point(x)
    const pos = el?.selectionStart ?? e.text.length, span = e.ref ?? (wantsRef(e.text, pos) ? [pos, el?.selectionEnd ?? pos] as [number, number] : null)
    if (!span) return false
    const ref = refText(boxOfSel(x), x.whole, e.sheet === sheetNow().id ? null : sheetNow().name), end = span[0] + ref.length
    caret.current = [end, end]
    set({ edit: { ...e, text: e.text.slice(0, span[0]) + ref + e.text.slice(span[1]), ref: [span[0], end], quick: false } })
    return true
  }

  /** Schreibmarke woanders hingesetzt: der nächste Klick ersetzt den eingesetzten Bezug nicht mehr */
  const dropRef = (el: HTMLInputElement | HTMLTextAreaElement) => { if (st.current.edit) setMark(el.selectionStart ?? 0); const e = st.current.edit; if (e?.ref && caret.current == null && el === field() && el.value.length === e.text.length && el.selectionStart !== e.ref[1]) set({ edit: { ...e, ref: null } }) }
  const fxUnder = useRef<HTMLDivElement>(null)
  const syncFx = () => { if (fxUnder.current && fxRef.current) fxUnder.current.scrollLeft = fxRef.current.scrollLeft }
  useLayoutEffect(syncFx)

  // Schreibmarke: gemerkt für den Hinweis auf das Argument und für die Auswahl der Funktionen, die den Fokus nimmt
  const [mark, setMark] = useState(0)
  const call = useMemo(() => edit ? callAt(edit.text, mark, lang) : null, [edit?.text, mark]) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:officeribbon]
  /** Auswahl der Funktionen ohne Wahl geschlossen: Eine offene Eingabe geht in ihrem Feld weiter */
  const functionsClosed = () => { if (!st.current.edit) focusGrid(); else if (ribbonOn('officeribbon')) field()?.focus({ preventScroll: true }) }
  // [feature:officeribbon:else]
  // const functionsClosed = () => { if (!st.current.edit) focusGrid() }
  // [/feature:officeribbon]
  const markCaret = () => { const el = field(); if (st.current.edit && el) setMark(el.selectionStart ?? st.current.edit.text.length) }
  /** Funktion (englischer Name) an der Schreibmarke einsetzen, sonst als neue Formel in die Zelle */
  const insertFunction = (fn: string) => {
    const e = st.current.edit, word = functionName(fn, lang) + '(' + (FUNCTION_HELP[fn]?.args[lang].length ? '' : ')')
    if (!write) return
    if (e && e.text[0] === '=') {
      const pos = Math.max(1, Math.min(mark, e.text.length)), text = e.text.slice(0, pos) + word + e.text.slice(pos)
      caret.current = [pos + word.length, pos + word.length]; set({ edit: { ...e, text, ref: null, quick: false } })
    } else if (e) { caret.current = [word.length + 1, word.length + 1]; set({ edit: { ...e, text: '=' + word, ref: null, quick: false } }) }
    else if (COMMON.includes(fn) && !st.current.sel.whole) autosum(fn)
    else begin('=' + word, false, false)
  }

  // Vorschläge für Funktionsnamen
  const [hint, setHint] = useState(0)
  const hints = useMemo(() => {
    if (!edit || edit.text[0] !== '=' || edit.ref) return null
    const m = /(?:^|[=(;,+\-*/^&<>: ])([\p{L}][\p{L}\p{N}.]*)$/u.exec(edit.text)
    if (!m) return null
    const list = [...suggest(m[1], lang), ...Object.keys(table.names ?? {}).filter(n => n.toLowerCase().startsWith(m[1].toLowerCase()))].slice(0, 8)
    return list.length ? { from: edit.text.length - m[1].length, list } : null
  }, [edit?.text, edit?.ref, table.names]) // eslint-disable-line react-hooks/exhaustive-deps
  const takeHint = (f: string) => { const e = st.current.edit; if (!e || !hints) return; const text = e.text.slice(0, hints.from) + f + (englishName(f, lang) ? '(' : ''); caret.current = [text.length, text.length]; set({ edit: { ...e, text, quick: false } }) }

  // ---------------- Ansicht ----------------

  const grid = useRef<HTMLDivElement>(null)
  /** Was im Fenster steht. Beim Rollen zeichnet nur das Raster neu (onView), alles andere erst bei geänderter Größe oder wenn das Blatt länger wird. */
  const view = useRef({ left: 0, top: 0, w: 800, h: 600 }).current, onView = useRef<(() => void) | null>(null), rest = useRef({ timer: 0, run: () => {} }).current
  const [, resized] = useReducer((n: number) => n + 1, 0)
  const look = useCallback(() => {
    const g = grid.current
    if (!g || view.left === g.scrollLeft && view.top === g.scrollTop && view.w === g.clientWidth && view.h === g.clientHeight) return
    const size = view.w !== g.clientWidth || view.h !== g.clientHeight
    Object.assign(view, { left: g.scrollLeft, top: g.scrollTop, w: g.clientWidth, h: g.clientHeight })
    if (size) resized(); else onView.current?.()
    window.clearTimeout(rest.timer); rest.timer = window.setTimeout(() => rest.run(), 120)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(rest.timer), []) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:xlsxprint]
  const outlineOn = featureOn('xlsxprint'), OUT = 13
  const og = { r: outlineOn && outlineDepth(sheet, 'row') ? (outlineDepth(sheet, 'row') + 1) * OUT + 2 : 0, c: outlineOn && outlineDepth(sheet, 'col') ? (outlineDepth(sheet, 'col') + 1) * OUT + 2 : 0 }
  const outSums = useMemo(() => {
    const m = { row: new Map<number, Group[]>(), col: new Map<number, Group[]>() }
    for (const axis of ['row', 'col'] as const) for (const g of groupsOf(sheet, axis)) if (g.sum >= 0) m[axis].set(g.sum, [...m[axis].get(g.sum) ?? [], g])
    return m
  }, [sheet.outline, sheet.hidden]) // eslint-disable-line react-hooks/exhaustive-deps
  const rh = Math.round(ROW_H * zoom), hh = Math.round(24 * Math.max(1, zoom)) + og.c
  // [feature:xlsxprint:else]
  // const rh = Math.round(ROW_H * zoom), hh = Math.round(24 * Math.max(1, zoom))
  // [/feature:xlsxprint]
  const box = boxOfSel(sel)
  const far = useMemo(() => Object.values(sheet.images ?? {}).map(p => picEnd(sheet, p, ROW_H, COL_W)).reduce((a, b) => ({ row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) }), { row: 0, col: 0 }), [sheet])
  const [deep, setDeep] = useState(0)
  const nRows = Math.max(reach(Math.max(used.row + 51, far.row + 11, sel.a.row + 21, sel.f.row + 21, deep, 100), sheet.hidden?.row, MAX_ROWS), sel.whole ? 1 : Math.max(sel.a.row, sel.f.row) + 1)
  // [feature:xlsxprint]
  const rw = Math.max(36, Math.ceil(measure(String(nRows), 0.95 * Math.max(1, zoom)) + 14)) + og.r
  // [feature:xlsxprint:else]
  // const rw = Math.max(36, Math.ceil(measure(String(nRows), 0.95 * Math.max(1, zoom)) + 14))
  // [/feature:xlsxprint]
  const [wide, setWide] = useState(26)
  const nCols = Math.max(reach(Math.max(used.col + 11, far.col + 3, sel.a.col + 6, sel.f.col + 6, wide), sheet.hidden?.col, MAX_COLS), sel.whole === 'row' || sel.whole === 'all' ? 1 : Math.max(sel.a.col, sel.f.col) + 1)
  const size = st.current.size, cols = size?.axis === 'col' ? { ...sheet.cols, [size.i]: size.v } : sheet.cols, heights = size?.axis === 'row' ? { ...sheet.rows, [size.i]: size.v } : sheet.rows
  const ex = useMemo(() => edges(cols, nCols, zoom, offCols), [sheet.cols, offCols, st.current.size, nCols, zoom]) // eslint-disable-line react-hooks/exhaustive-deps
  const widen = () => { if (view.left + view.w + 400 > ex[nCols] && nCols < reach(MAX_COLS, sheet.hidden?.col, MAX_COLS)) setWide(w => Math.min(MAX_COLS, Math.max(w, nCols) + 10)) }
  useEffect(widen, [view.w, ex, nCols]) // eslint-disable-line react-hooks/exhaustive-deps

  const gapMode = st.current.mode?.k === 'gap' && st.current.mode.axis === 'row' ? st.current.mode : null, opening = gapMode && { at: gapMode.at, n: gapAt(sheet, 'row', gapMode.at, gapMode.px, rh).n }
  const measured = useMemo(() => {
    const tall = new Map<number, number>()
    for (const [k, c] of Object.entries(sheet.cells)) {
      if (!wraps(c.s) && !(c.s?.fs && c.s.fs > SIZE) && !turnOf(c.s)
      ) continue
      const p = readPlace(k)?.a, v = vals.get(k)
      if (!p || offR.has(p.row) || heights?.[p.row]) continue
      const m = merges.at(p.row, p.col)
      if (m && (m.r2 > m.r1 || m.r1 !== p.row || m.c1 !== p.col)) continue
      if (turnOf(c.s)) {
        if (v == null || v === '') continue
        const x = turnedBlock(show(v, c.s!.nf, lang), zoom, c.s!, frame?.font, null), arrow = flts.some(f => f.head === p.row && p.col >= f.c1 && p.col <= f.c2)
        const h = Math.min(Math.round(545 * zoom), Math.ceil(turnedSize(x.w, x.h, x.rot).h) + Math.round(6 * zoom) + (arrow ? filterSize(100, Math.round((cols?.[p.col] ?? COL_W) * zoom), zoom) + 4 : 0))
        if (h > (tall.get(p.row) ?? rh)) tall.set(p.row, h)
        continue
      }
      let w = 0
      for (let x = p.col; x <= (m?.c2 ?? p.col); x++) if (!offCols.has(x)) w += Math.round((cols?.[x] ?? COL_W) * zoom)
      if (!w) continue
      const n = wraps(c.s) && typeof v === 'string' ? wrapped(v, w - (7 + (c.s?.ind ?? 0) * INDENT) * zoom, zoom, c.s, frame?.font).length : 1
      const h = n * lineHeight(zoom, c.s) + Math.round(5 * zoom)
      if (h > (tall.get(p.row) ?? rh)) tall.set(p.row, h)
    }
    for (const [r, h] of Object.entries(heights ?? {})) tall.set(Number(r), Math.round(h * zoom))
    return tall
  }, [sheet, vals, offR, st.current.size, zoom]) // eslint-disable-line react-hooks/exhaustive-deps
  const geo = useMemo(() => {
    const tall = new Map(measured)
    for (const r of offR) if (r < nRows) tall.set(r, 0)
    // Lücke beim Aufziehen: die Zeile dahinter rückt nach unten, den freien Platz überdeckt die Vorschau
    if (opening) tall.set(opening.at, (tall.get(opening.at) ?? rh) + opening.n * rh)
    return rowLayout(rh, tall)
  }, [measured, offR, offR.size ? nRows : 0, opening?.at, opening?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  // Nach dem Rollen: Das Blatt reicht immer ein Stück über das Gezeigte hinaus. In Stufen, damit es nicht bei jedem Schritt wächst
  rest.run = () => { const n = Math.ceil((geo.rowAt(view.top + view.h) + 50) / 50) * 50; setDeep(n > used.row + 51 ? n : 0); widen() }

  // Fixiertes nimmt höchstens zwei Drittel ein, damit auf schmalen Geräten noch Platz zum Rollen bleibt
  let fr = Math.min(sheet.freeze?.r ?? 0, nRows), fc = Math.min(sheet.freeze?.c ?? 0, nCols)
  if (geo.top(fr) > (view.h - hh) * 0.67) fr = 0
  if (ex[fc] > (view.w - rw) * 0.67) fc = 0
  const fh = geo.top(fr), fw = ex[fc]
  /** Lage einer Zelle in der obersten Ebene, die mit dem Blatt rollt */
  const px = (c: number) => (ex[Math.min(c, nCols)] ?? 0) + (c < fc ? view.left : 0), py = (r: number) => geo.top(r) + (r < fr ? view.top : 0)

  const mine = selText(sheet.id, box)
  useEffect(() => { onSelect?.(mine) }, [mine]) // eslint-disable-line react-hooks/exhaustive-deps

  /** to: möglichst bis dorthin zeigen, p bleibt dabei in Sicht */
  const reveal = (p: Pos, to?: Pos) => {
    const g = grid.current
    if (!g) return
    const last = Math.max(p.col, to?.col ?? 0), e = edges(sheetNow().cols, last + 1, zoom, hiddenSet(sheetNow().hidden?.col)), x = e[p.col], w = e[last + 1] - x, y = geo.top(p.row), ph = geo.height(p.row), vw = g.clientWidth - rw, vhh = g.clientHeight - hh
    let { scrollLeft: l, scrollTop: tp } = g
    if (p.col < fc) { /* fixiert: immer zu sehen */ } else if (x - fw < l) l = x - fw; else if (x + w > l + vw) l = Math.min(x - fw, x + w - vw)
    if (p.row < fr) { /* fixiert */ } else if (y - fh < tp) tp = y - fh; else { const end = to && to.row > p.row ? geo.top(to.row) + geo.height(to.row) : y + ph; if (end > tp + vhh) tp = Math.min(y - fh, end - vhh) }
    want.current = { l, t: tp }
    g.scrollLeft = l; g.scrollTop = tp
  }
  // Liegt das Ziel hinter dem bisher gezeichneten Ende, greift das Rollen erst nach dem Zeichnen
  const want = useRef<{ l: number; t: number } | null>(null)
  useLayoutEffect(() => { const g = grid.current, w = want.current; if (g && w) { g.scrollLeft = w.l; g.scrollTop = w.t; want.current = null } })
  const select = (x: Selection, show: Pos | null = x.whole ? null : x.f) => { set({ sel: x, after: null }); if (show) reveal(show) }
  const goSheet = (id: string) => {
    const e = st.current.edit
    if (e && !(e.ref || wantsRef(e.text, field()?.selectionStart ?? e.text.length))) commit()
    if (id === sheetNow().id) return
    const to = st.current.table.sheets.find(x => x.id === id)
    if (!to) return
    if (to.state) { onNote(t('Das Blatt „{name}“ ist ausgeblendet.', { name: to.name })); return }
    set({ sheet: id, sel: st.current.edit?.sheet === id ? at(st.current.edit.pos.row, st.current.edit.pos.col) : startAt(to), fill: null, ...(st.current.edit ? { edit: { ...st.current.edit, bar: true } } : {}) })
    want.current = { l: 0, t: 0 }
    if (!st.current.edit) setTimeout(focusGrid)
  }

  // ---------------- Maus und Finger ----------------

  const posAt = (x: number, y: number): Pos => {
    const r = grid.current!.getBoundingClientRect()
    const dy = clamp(y, r.top + hh, r.bottom) - r.top - hh, dx = Math.max(0, clamp(x, r.left + rw, r.right) - r.left - rw)
    const q = { row: clamp(geo.rowAt(dy < fh ? dy : dy + grid.current!.scrollTop), 0, nRows - 1), col: colAt(dx < fw ? dx : dx + grid.current!.scrollLeft, ex) }, p = { row: visible(q.row, -1, offR, nRows), col: visible(q.col, -1, offCols, nCols) }, m = merges.at(p.row, p.col)
    return m ? { row: m.r1, col: m.c1 } : p
  }
  const posRef = useRef(posAt); posRef.current = posAt
  /** Ziehen bis zum Loslassen; am Rand rollt das Blatt weiter */
  const dragged = useRef(false)
  /** Laufendes Ziehen: Esc bricht ab, Tab wechselt, was dabei entsteht */
  const dragging = useRef<{ abort: () => void; tab?: () => void } | null>(null)
  /** done bekommt ok = false, wenn abgebrochen oder außerhalb der Tabelle losgelassen wurde */
  const drag = (move: (p: Pos, e: PointerEvent, by: { x: number; y: number }) => void, done?: (ok: boolean) => void, axis: 'both' | 'row' | 'col' = 'both', tab?: () => void, start?: PointerEvent) => {
    let last: PointerEvent | null = null, from = start ?? null
    const g0 = grid.current!, l0 = g0.scrollLeft, t0 = g0.scrollTop
    dragged.current = false
    const step = () => {
      if (!last || !from || !grid.current) return
      const r = grid.current.getBoundingClientRect(), g = grid.current, left = r.left + rw + (from.clientX - r.left - rw >= fw ? fw : 0), top = r.top + hh + (from.clientY - r.top - hh >= fh ? fh : 0)
      if (axis !== 'row') g.scrollLeft += last.clientX > r.right - 12 ? 24 : last.clientX < left ? -24 : 0
      if (axis !== 'col') g.scrollTop += last.clientY > r.bottom - 12 ? 24 : last.clientY < top ? -24 : 0
      move(posRef.current(last.clientX, last.clientY), last, { x: last.clientX - from.clientX + g.scrollLeft - l0, y: last.clientY - from.clientY + g.scrollTop - t0 })
    }
    const on = (e: PointerEvent) => { last = e; from ??= e; if (Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) > 6) dragged.current = true; step() }
    const timer = window.setInterval(step, 50)
    const stop = (ok: boolean) => { window.clearInterval(timer); window.removeEventListener('pointermove', on); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel_); dragging.current = null; done?.(ok) }
    const up = (e: PointerEvent) => { const r = grid.current?.getBoundingClientRect(); stop(!!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) }, cancel_ = () => stop(false)
    window.addEventListener('pointermove', on); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel_)
    dragging.current = { abort: cancel_, tab }
  }
  const press = (p: Pos, e: React.PointerEvent) => {
    // [feature:tablelinks]
    { const u = (e.ctrlKey || e.metaKey) && featureOn('tablelinks') ? sheetNow().cells[keyOf(p.row, p.col)]?.u : undefined; if (u) { openCellLink(u, jumpTo); return } }
    // [/feature:tablelinks]
    if (st.current.mode?.k === 'total') { aim(p); applyMode(); return }
    if (pointTo(at(p.row, p.col))) { drag(f => pointTo({ a: p, f })); return }
    commit()
    const a = e.shiftKey ? st.current.sel.a : p
    select({ a, f: p }, null); focusGrid()
    drag(f => { const s0 = st.current.sel; if (s0.f.row !== f.row || s0.f.col !== f.col) select({ a, f }, null) }, applyPaint)
  }
  const tap = (p: Pos) => {
    if (st.current.mode?.k === 'total') { aim(p); applyMode(); return }
    if (pointTo(at(p.row, p.col))) return
    const cur = st.current.sel, again = !st.current.edit && !st.current.pic && !cur.whole && cur.a.row === p.row && cur.a.col === p.col && cur.f.row === p.row && cur.f.col === p.col
    commit()
    if (again && write) { if (!checks.open()) begin(textOf(p), true, false) }
    else { select(at(p.row, p.col)); applyPaint(); focusGrid(); if (commentAt(p)) setTalk(newTalk(p)) }
  }
  /** Nach einem Doppelklick auf den Knopf gilt das Aufgenommene für mehrere Stellen */
  const paintKept = useRef(false), secondClick = useTwice()
  /** Format übertragen: gemerktes Aussehen auf die neue Auswahl legen */
  const applyPaint = () => {
    const from = st.current.paint, b = from && range(100)
    if (!from || !b) return
    const to = sizeOf(b) === 1 ? pasteBox(b, from.length, from[0].length) : b
    do_(visibleOps(paintOps(sheetNow(), to, from)), { paint: paintKept.current ? from : null, sel: st.current.sel.whole ? st.current.sel : { a: { row: to.r1, col: to.c1 }, f: { row: to.r2, col: to.c2 } } })
  }
  /** Ausfüllkästchen und Griffe liegen am Handy über Nachbarzellen: Antippen ohne Ziehen meint die Zelle darunter */
  const through = (e: React.MouseEvent) => { e.stopPropagation(); if (touch.current && !dragged.current) tap(posAt(e.clientX, e.clientY)) }
  const looksHere = () => { const b = range(); return b && Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => keysOf({ ...b, r1: b.r1 + i, r2: b.r1 + i }).map(k => sheetNow().cells[k]?.s ?? null)) }
  const pickPaint = () => {
    const twice = secondClick()
    if (st.current.paint) { if (twice && !paintKept.current) paintKept.current = true; else set({ paint: null }); return }
    const looks = looksHere(); paintKept.current = false
    if (looks) set({ paint: looks })
  }
  /** Mit den Tasten aufgenommenes Aussehen; es bleibt für weitere Bereiche */
  const keptPaint = useRef<State['paint']>(null)
  // Ausfüllkästchen
  const fillSource = () => { const { sel: x } = st.current; return limit(boxOfSel(x), usedOf(sheetNow()), x.whole) }
  const within = (to: FillTo, src: Box): FillTo => ({ ...to, box: to.axis === 'col' ? { ...to.box, r2: Math.min(to.box.r2, src.r2) } : { ...to.box, c2: Math.min(to.box.c2, src.c2) } })
  /** Werte, Aussehen und Eingaberegeln für das Ausgefüllte */
  const filledOps = (sh: Sheet, src: Box, to: FillTo, count: boolean, pick?: Series) => {
    const h = src.r2 - src.r1 + 1, w = src.c2 - src.c1 + 1, turn = (n: number, m: number) => ((n % m) + m) % m
    const like = (r: number, c: number) => hidden.has(r) ? null : { row: src.r1 + turn(r - src.r1, h), col: src.c1 + turn(c - src.c1, w) }
    // Regeln und Bedingungen bleiben im geschützten Blatt, wie sie sind
    // [feature:tableformat]
    const ops = visibleOps([...fillOps(sh, src, to, count, pick), ...carryChecks(sh, to.box, sh, like), ...carryConds(sh, to.box, sh, like)])
    return tabs.on ? editOps(st.current.table, sh.id, to.box, ops) : ops
    // [feature:tableformat:else]
    // return visibleOps([...fillOps(sh, src, to, count, pick), ...carryChecks(sh, to.box, sh, like), ...carryConds(sh, to.box, sh, like)])
    // [/feature:tableformat]
  }
  const fillTo = (to: FillTo, count: boolean, pick?: Series, src = fillSource(), open = false) => {
    const { sel: x } = st.current, full = x.whole ? boxOfSel(x) : src, part = within(to, src)
    if (sizeOf(part.box) + sizeOf(src) > MAX_AT_ONCE) { set({ fill: null }); onNote(t('Der markierte Bereich ist zu groß. Möglich sind bis zu {n} Zellen auf einmal.', { n: MAX_AT_ONCE })); return }
    const b = { r1: Math.min(full.r1, to.box.r1), c1: Math.min(full.c1, to.box.c1), r2: Math.max(full.r2, to.box.r2), c2: Math.max(full.c2, to.box.c2) }, options = fillChoices(sheetNow(), src, part), i = Math.max(0, options.findIndex(o => pick ? o === pick || o.k === pick.k && o.step === pick.step : count && o.k === 'number'))
    do_(filledOps(sheetNow(), src, part, count, pick), { fill: null, sel: x.whole ? headSel(x.whole as 'row' | 'col', x.whole === 'row' ? b.r1 : b.c1, x.whole === 'row' ? b.r2 : b.c2) : { a: { row: b.r1, col: b.c1 }, f: { row: b.r2, col: b.c2 } },
      after: options.length > 1 ? { sheet: sheetNow().id, src, to: part, options, pick: i, open: open || touch.current } : null })
  }
  /** Reihe beim Ziehen: Nummer der Auswahl, mit Tab weiter; -1: die wahrscheinlichste */
  const [fillPick, setFillPick] = useState(-1), fillPickRef = useRef(-1), fillCount = useRef(false)
  const pickFill = (i: number) => { fillPickRef.current = i; setFillPick(i) }
  const dragFill = (e: React.PointerEvent) => {
    e.stopPropagation(); commit(); fillCount.current = e.ctrlKey; pickFill(-1); set({ after: null })
    const options = () => { const to = st.current.fill; return to ? fillChoices(sheetNow(), fillSource(), within(to, fillSource())) : [] }
    drag((p, m) => { fillCount.current = m.ctrlKey; set({ fill: fillTarget(boxOfSel(st.current.sel), p.row, p.col) }) }, ok => { const x = st.current.fill; if (x && ok) fillTo(x, fillCount.current, options()[fillPickRef.current]); else set({ fill: null }); pickFill(-1) }, 'both',
      () => { const n = options().length; if (n > 1) pickFill((Math.max(0, fillPickRef.current) + 1) % n) })
  }
  const fillDown = () => { const b = boxOfSel(st.current.sel), r = st.current.sel.whole ? -1 : fillDownTo(has, b); if (r >= 0) fillTo({ axis: 'row', dir: 1, box: { ...b, r1: b.r2 + 1, r2: r } }, false) }
  /** Ohne Ziehen: Startwerte und Ziel sind zusammen markiert */
  const fillSeries = () => {
    const b = range(), x = b && !alone(b) ? fillWithin(sheetNow(), b) : null
    if (x) fillTo(x.to, false, undefined, x.src, true); else if (b) onNote(t('Dafür werden die Startwerte und die leeren Zellen dahinter zusammen markiert.'))
  }
  /** Andere Reihe für das gerade Ausgefüllte, im selben Rückgängig-Schritt */
  const swapSeries = (i: number, open = false) => {
    const x = st.current.after
    if (!x) return
    if (i !== x.pick) st.current.table = onSwap(t0 => { st.current.table = t0; const s0 = t0.sheets.find(y => y.id === x.sheet); return s0 ? filledOps(s0, x.src, x.to, false, x.options[i]) : [] })
    set({ after: { ...x, pick: i, open } })
  }

  // ---------------- Handgriffe: Ergebnis ablegen, Betrag aufteilen, Lücke aufziehen ----------------

  const [totalFn, setTotalFn] = useState<Total>('SUM')
  const setMode = (m: Mode | null) => set({ mode: m })
  const aim = (p: Pos) => { const m = st.current.mode; if (m?.k === 'total' && (m.to?.row !== p.row || m.to.col !== p.col)) setMode({ ...m, to: p }) }
  const split = (m: Mode & { k: 'split' }) => { const s0 = st.current.table.sheets.find(x => x.id === m.from.s), b = m.drag ? m.box : boxOfSel(st.current.sel); return s0 && b && sheetNow().id === m.from.s ? splitTo(s0, m.from, compute(st.current.table)[s0.id].get(keyOf(m.from.row, m.from.col)), st.current.sel.whole && !m.drag ? { ...b, r2: b.r1, c2: b.c1 - 1 } : b) : null }
  /** Mit dem jetzigen Stand rechnen, nicht mit dem vom Beginn */
  const applyMode = () => {
    const m = st.current.mode
    if (!m) return
    if (m.k === 'total') {
      const r = m.to && totalAt(st.current.table, m.from, { s: sheetNow().id, ...m.to }, m.fn)
      if (r?.ok) do_(r.ops, { mode: null, sel: at(m.to!.row, m.to!.col) })
      else if (m.drag) setMode(null); else return
    } else if (m.k === 'split') {
      const r = split(m)
      if (r) do_(visibleOps(r.ops), { mode: null, ...(m.drag ? { sel: { a: { row: m.box!.r1, col: m.box!.c1 }, f: { row: m.box!.r2, col: m.box!.c2 } } } : {}) })
      else if (m.drag) setMode(null); else return
    }
    focusGrid()
  }
  /** from: Ziehen am Σ; sonst wird die Zielzelle mit Pfeiltasten, Klick oder Antippen gewählt */
  const startTotal = (from?: React.PointerEvent) => {
    from?.stopPropagation(); commit()
    const b = fillSource(), m = { k: 'total' as const, from: { s: sheetNow().id, boxes: [st.current.sel.whole === 'col' ? boxOfSel(st.current.sel) : b] }, fn: totalFn }
    if (!from) { const to = { row: Math.min(b.r2 + 1, MAX_ROWS - 1), col: b.c2 }; setMode({ ...m, to: touch.current ? null : to, drag: false }); if (!touch.current) reveal(to); focusGrid(); return }
    drag((p, _, by) => { if (dragged.current || Math.hypot(by.x, by.y) > 6) setMode({ ...m, to: p, drag: true }) }, ok => { if (ok && dragged.current) applyMode(); else setMode(null) })
  }
  const tapTotal = (e: React.MouseEvent) => { e.stopPropagation(); if (!dragged.current) startTotal() }
  const canSplit = (p: Pos) => { const nf = sheetNow().cells[keyOf(p.row, p.col)]?.s?.nf; return typeof vals.get(keyOf(p.row, p.col)) === 'number' && !isDay(nf) && !isClock(nf) && nf?.k !== 'text' }
  const startSplit = (from?: React.PointerEvent) => {
    from?.stopPropagation(); commit()
    const p = st.current.sel.a, b = boxOfSel(st.current.sel), m = { k: 'split' as const, from: { s: sheetNow().id, ...p } }
    if (st.current.sel.whole || !alone(b) || !canSplit(p)) { onNote(t('Dafür wird eine Zelle mit einem Betrag gebraucht.')); return }
    if (!from) { setMode({ ...m, box: null, drag: false }); focusGrid(); return }
    drag(x => { const to = fillTarget(b, x.row, x.col); setMode({ ...m, box: to && (to.axis === 'row' ? { ...to.box, c2: to.box.c1 } : { ...to.box, r2: to.box.r1 }), drag: true }) }, ok => { if (ok && dragged.current) applyMode(); else setMode(null) })
  }
  const gapOf = (m: Mode & { k: 'gap' }) => gapAt(sheetNow(), m.axis, m.at, m.px, m.axis === 'row' ? rh : Math.round(COL_W * zoom))
  const startGap = (axis: 'row' | 'col', i: number, e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault(); commit()
    drag((_, __, by) => { if (dragged.current) setMode({ k: 'gap', axis, at: i, px: axis === 'row' ? by.y : by.x }) }, ok => { const m = st.current.mode; if (ok && dragged.current && m?.k === 'gap') openGap(axis, i, m.px); else setMode(null); focusGrid() }, axis)
  }
  // [feature:tableformat]
  const openGap = (axis: 'row' | 'col', i: number, px: number) => { const r = gapOf({ k: 'gap', axis, at: i, px }); if (r.n) do_(tabs.on ? insertOps(st.current.table, sheetNow().id, axis, i, r.n, r.ops) : r.ops, { mode: null, clip: null, edge: null, sel: movedSel(st.current.sel, r.ops[0], sheetNow().id) }); else setMode(null) }
  // [feature:tableformat:else]
  // const openGap = (axis: 'row' | 'col', i: number, px: number) => { const r = gapOf({ k: 'gap', axis, at: i, px }); if (r.n) do_(r.ops, { mode: null, clip: null, edge: null, sel: movedSel(st.current.sel, r.ops[0], sheetNow().id) }); else setMode(null) }
  // [/feature:tableformat]
  /** Antippen oder Klicken ohne Ziehen: eine Zeile oder Spalte. Erst beim Klick, sonst träfe er die Zelle darunter */
  const tapGap = (axis: 'row' | 'col', i: number, e: React.MouseEvent) => { e.stopPropagation(); if (!dragged.current) openGap(axis, i, axis === 'row' ? rh : COL_W * zoom) }

  // Anfasser an einem Bezug der Formel: gegenüberliegende Ecke bleibt
  const dragRef = (i: number, b: Box, right: boolean, bottom: boolean, e: React.PointerEvent) => {
    e.stopPropagation()
    const fix = { row: bottom ? b.r1 : b.r2, col: right ? b.c1 : b.c2 }
    drag(p => {
      const ed = st.current.edit, x = ed && refSpans(ed.text.slice(1), lang)[i]
      if (!x) return
      const n = boxOfSel({ a: fix, f: p }), one_ = n.r1 === n.r2 && n.c1 === n.c2
      const text = writeRef({ ...x.ref, a: { ...x.ref.a, row: n.r1, col: n.c1 }, b: one_ ? null : { ...(x.ref.b ?? x.ref.a), row: n.r2, col: n.c2 } })
      const all_ = ed.text.slice(0, x.from + 1) + text + ed.text.slice(x.to + 1)
      if (all_ === ed.text) return
      const end = x.from + 1 + text.length
      caret.current = [end, end]; set({ edit: { ...ed, text: all_, ref: null, quick: false } })
    })
  }
  const headSel = (whole: 'row' | 'col', a: number, f: number): Selection => { const p = startAt(sheetNow()).a; return whole === 'row' ? { a: { row: a, col: p.col }, f: { row: f, col: p.col }, whole } : { a: { row: p.row, col: a }, f: { row: p.row, col: f }, whole } }
  const pressHead = (whole: 'row' | 'col', i: number, shift: boolean, slide: boolean) => {
    if (pointTo(headSel(whole, i, i))) { if (slide) drag(p => pointTo(headSel(whole, i, whole === 'row' ? p.row : p.col)), undefined, whole); return }
    commit()
    const a = shift && st.current.sel.whole === whole ? st.current.sel.a[whole] : i
    set({ sel: headSel(whole, a, i) }); focusGrid()
    if (slide) drag(p => set({ sel: headSel(whole, a, whole === 'row' ? p.row : p.col) }), applyPaint, whole)
    else applyPaint()
  }
  const all = () => { commit(); set({ sel: { ...startAt(sheetNow()), whole: 'all' } }); focusGrid() }
  const resize = (axis: 'row' | 'col', i: number, e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation(); commit()
    const row = axis === 'row', x0 = row ? e.clientY : e.clientX, w0 = row ? Math.round(geo.height(i) / zoom) : sheetNow().cols?.[i] ?? COL_W
    let w = w0
    const on = (m: PointerEvent) => { w = Math.round(clamp(w0 + ((row ? m.clientY : m.clientX) - x0) / zoom, row ? 12 : MIN_W, row ? 600 : 800)); set({ size: { axis, i, v: w } }) }
    const end = () => {
      window.removeEventListener('pointermove', on); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end)
      if (w === w0) set({ size: null }); else do_([{ t: row ? 'height' : 'width', s: sheetNow().id, c: Object.fromEntries(linesFor(axis, i).map(c => [c, w])) }], { size: null })
    }
    window.addEventListener('pointermove', on); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end)
  }
  /** Gehört die Zeile oder Spalte zu einer Auswahl ganzer Zeilen oder Spalten, gilt die Größe für alle (ausgefilterte Zeilen ausgenommen) */
  const linesFor = (axis: 'row' | 'col', i: number) => { const b = boxOfSel(st.current.sel), [x, y] = axis === 'row' ? [b.r1, b.r2] : [b.c1, b.c2]; return st.current.sel.whole === axis && i >= x && i <= y ? Array.from({ length: y - x + 1 }, (_, n) => x + n).filter(n => !(axis === 'col' ? offCols : offR).has(n)) : [i] }
  const colsFor = (col: number) => linesFor('col', col)
  /** Zeilenhöhe wieder nach dem Inhalt */
  const fitRow = (row: number) => { const c = linesFor('row', row).filter(r => sheetNow().rows?.[r]); if (c.length) do_([{ t: 'height', s: sheetNow().id, c: Object.fromEntries(c.map(r => [r, null])) }]) }
  /** Zeilen oder Spalten der Auswahl */
  const chosen = (axis: 'row' | 'col') => { const b = limit(boxOfSel(st.current.sel), used, st.current.sel.whole, 100); return axis === 'row' ? Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => b.r1 + i).filter(r => !offR.has(r)) : Array.from({ length: b.c2 - b.c1 + 1 }, (_, i) => b.c1 + i).filter(c => !offCols.has(c)) }
  const askSize = async (axis: 'row' | 'col') => {
    const p = st.current.sel.a, row = axis === 'row', list = chosen(axis), x = await askText(row ? t('Zeilenhöhe') : t('Spaltenbreite'), String(row ? Math.round(geo.height(p.row) / zoom) : sheetNow().cols?.[p.col] ?? COL_W), t('Pixel')), n = Number(x?.replace(',', '.'))
    if (x && n > 0) do_([{ t: row ? 'height' : 'width', s: sheetNow().id, c: Object.fromEntries(list.map(i => [i, Math.round(clamp(n, row ? 12 : MIN_W, row ? 600 : 800))])) }])
    setTimeout(focusGrid)
  }
  const autoSize = (axis: 'row' | 'col') => { if (axis === 'col') fit(st.current.sel.a.col, chosen('col')); else { const c = chosen('row').filter(r => sheetNow().rows?.[r]); if (c.length) do_([{ t: 'height', s: sheetNow().id, c: Object.fromEntries(c.map(r => [r, null])) }]) } }
  const freeze = (r: number, c: number) => do_([{ t: 'freeze', s: sheetNow().id, r, c }])

  // ---------------- Verbinden ----------------

  const merge = (o: { rows?: boolean; center?: boolean } = {}) => {
    const b = range()
    if (!b) return
    if (someHidden(b)) { hiddenNote(); return }
    if (tabs.on && !canMerge(st.current.table, sheetNow(), b)) { onNote(t('In einer Tabelle lassen sich Zellen nicht verbinden.')); return } // [feature:tableformat]
    const r = mergeOps(sheetNow(), b, o)
    do_(r.ops)
    if (r.dropped) onNote(r.dropped === 1 ? t('Ein weiterer Inhalt im Bereich ist entfallen. Rückgängig holt ihn zurück.') : t('{n} weitere Inhalte im Bereich sind entfallen. Rückgängig holt sie zurück.', { n: r.dropped }))
  }
  const unmerge = () => do_(unmergeOps(sheetNow(), boxOfSel(st.current.sel)))
  // [feature:cellformat]
  /** Dialog „Zellen formatieren“: Bereich wie bei restyle(), übernommen in einem Schritt */
  const [forming, setForming] = useState<{ tab: FormatTab; sheet: string; box: Box; keys: string[]; open: Open } | null>(null)
  const openFormat = formatOn('cellformat') && write ? (tab: FormatTab = 'num') => { if (!commit()) return; const b = range(100); if (b) setForming({ tab, sheet: sheetNow().id, box: b, keys: shown_(keysOf(b)), open: openOf(st.current.sel.whole) }) } : undefined
  const applyFormat = (c: CellChanges) => {
    // Die Auswahl neu bestimmen: Beim gemeinsamen Bearbeiten kann sie inzwischen verschoben sein
    const b = forming?.sheet === sheetNow().id ? range(100) : null
    setForming(null); setTimeout(focusGrid)
    if (!b) return
    if (c.merge !== undefined && someHidden(b)) { hiddenNote(); delete c.merge }
    const r = formatOps(sheetNow(), b, shown_(keysOf(b)), c, openOf(st.current.sel.whole))
    if (r.ops.length) do_(r.ops)
    if (r.dropped) onNote(r.dropped === 1 ? t('Ein weiterer Inhalt im Bereich ist entfallen. Rückgängig holt ihn zurück.') : t('{n} weitere Inhalte im Bereich sind entfallen. Rückgängig holt sie zurück.', { n: r.dropped }))
  }
  const formUi = forming && <CellFormatDialog sheet={sheet} box={forming.box} keys={forming.keys} open={forming.open} value={vals.get(keyOf(sel.a.row, sel.a.col))} active={sheet.cells[keyOf(sel.a.row, sel.a.col)]?.s} start={forming.tab} lang={lang}
    canMerge={!sel.whole && (!alone(forming.box) || !!merges.at(sel.a.row, sel.a.col))} size={{ n: frame ? 11 : SIZE, own: !!frame, label: t('Größe des Textes') }}
    fonts={[{ name: null, label: frame ? t('Schrift des Textes') : t('table|Standard'), css: frame?.font ?? FONT }, ...FONTS.map(([x]) => ({ name: x, label: x, css: family({ ff: x }) }))]} onOk={applyFormat} onClose={() => { setForming(null); setTimeout(focusGrid) }} />
  // [/feature:cellformat]

  const fit = (col: number, cols_ = colsFor(col)) => {
    const list = new Set(cols_), w: Record<string, number> = {}
    for (const [k, c] of Object.entries(sheetNow().cells)) {
      const p = readPlace(k)!.a
      if (list.has(p.col) && !merges.at(p.row, p.col)) w[p.col] = Math.max(w[p.col] ?? 0, turnOf(c.s) ? (x => turnedSize(x.w, x.h, x.rot).w)(turnedBlock(show(vals.get(k), c.s?.nf, lang), 1, c.s!, frame?.font, wraps(c.s) && sheetNow().rows?.[p.row] ? sheetNow().rows![p.row] - 6 : null)) : (c.s?.ind ?? 0) * INDENT + Math.max(...show(vals.get(k), c.s?.nf, lang).split('\n').map(x => measure(x, 1, c.s, frame?.font))))
    }
    if (Object.keys(w).length) do_([{ t: 'width', s: sheetNow().id, c: Object.fromEntries(Object.entries(w).map(([k, x]) => [k, Math.round(clamp(x + 10, MIN_W + 8, 800))])) }])
  }
  const ctx = useContextMenu<null>()
  const onContext = (e: React.MouseEvent, whole?: { axis: 'row' | 'col'; i: number }) => {
    if (st.current.edit && (e.target === cellRef.current)) return
    commit()
    const b = boxOfSel(st.current.sel)
    if (whole) { if (st.current.sel.whole !== whole.axis || whole.i < (whole.axis === 'row' ? b.r1 : b.c1) || whole.i > (whole.axis === 'row' ? b.r2 : b.c2)) set({ sel: headSel(whole.axis, whole.i, whole.i) }) }
    else { const p = posAt(e.clientX, e.clientY); if (p.row < b.r1 || p.row > b.r2 || p.col < b.c1 || p.col > b.c2) select(at(p.row, p.col), null) }
    ctx.open(e, null)
  }

  const pics = usePics({ st, set, sheetNow, apply: do_, zoom, write, grid, geo, ex, nCols, fc, fr, fw, fh, rw, hh, px, py, drag, commit, focusGrid, touch, frame, view, onNote, dragged,
    vals,
    state: () => 0,
  })

  const conds = useConds({ st, set, sheetNow, apply: do_, write: write && !frame, table, values, focusGrid, commit, touch, onNote, reveal })
  // [feature:tableformat]
  const tabs = useTabs({ st, set, sheetNow, apply: do_, table, values, sheet, hidden, offR, offCols, write, off: !!frame, focusGrid, commit: () => { commit() }, onNote, range, visibleOps, select, show: reveal, boxOf: boxOfSel, drag })
  // [/feature:tableformat]
  const checks = useChecks({ st, set, sheetNow, apply: do_, write: write && !frame, table, values, focusGrid, commit, begin, touch, onNote, reveal })
  /** Getipptes, das nirgends mehr ankommen kann (anderer Stand geladen, Schreibrecht weg): aufgeben und nennen. Bliebe es unsichtbar stehen, hielte es Schließen und Übernehmen ohne erkennbaren Grund auf. null: Es gab nichts */
  const dropInput = (why: 'load' | 'write'): string | null => {
    const x = st.current, e = x.edit, q = checks.ui.ask, typed = q ? q.text : e && e.text !== e.was && e.text.trim() ? e.text : null, said = pending(x.talk) ? x.talk!.text.trim() : null
    checks.ui.ask = null; x.edit = null
    if (said !== null) x.talk = null
    const out: string[] = []
    if (typed !== null) out.push(why === 'load' ? t('Ein anderer Stand wurde geladen. Deine Eingabe war: {text}', { text: typed }) : t('Die Tabelle lässt sich gerade nicht bearbeiten. Deine Eingabe war: {text}', { text: typed }))
    if (said !== null) out.push(why === 'load' ? t('Ein anderer Stand wurde geladen. Dein Kommentar war: {text}', { text: said }) : t('Die Tabelle lässt sich gerade nicht bearbeiten. Dein Kommentar war: {text}', { text: said }))
    return out.length ? out.join(' ') : null
  }
  // Ohne Schreibrecht zeigt die Tabelle weder die Karte eines angefangenen Kommentars noch nimmt sie eine Eingabe an
  const wrote = useRef(write)
  useEffect(() => {
    const had = wrote.current; wrote.current = write
    if (!had || write) return
    const lost = dropInput('write'); draw()
    if (lost) onNote(lost)
  }, [write]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------- Zwischenablage ----------------

  const copy = (cut: boolean): Clip | null => {
    const b = limit(boxOfSel(st.current.sel), usedOf(sheetNow()), st.current.sel.whole)
    if (sizeOf(b) > MAX_AT_ONCE) { onNote(t('Der markierte Bereich ist zu groß. Möglich sind bis zu {n} Zellen auf einmal.', { n: MAX_AT_ONCE })); return null }
    const some = someHidden(b)
    if (some && cut) { hiddenNote(); return null }
    const sh = sheetNow(), cells: Clip['cells'] = [], rows: string[][] = [], from: number[] = []
    for (let r = b.r1; r <= b.r2; r++) {
      if (hidden.has(r)) continue
      from.push(r)
      const keys = keysOf({ ...b, r1: r, r2: r })
      cells.push(keys.map(k => { const c = sh.cells[k] ?? null, o = spillOwner(values, sh.id, k), v = o && !(p => p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2)(parseKey(o)) ? vals.get(k) : null; return v == null ? c : { ...c, v: isError(v) ? v.err : v } })); rows.push(keys.filter((_, i) => !frame?.hidden.includes(b.c1 + i)).map(k => show(vals.get(k), sh.cells[k]?.s?.nf, lang)))
    }
    if (!rows.length) return null
    const { comments } = extraOf(sh, b, from)
    const clip = { ...(comments ? { comments } : {}), ...valuesAt(values, sh.id, from.map(r => keysOf({ ...b, r1: r, r2: r })), k => vals.get(k)), text: toTsv(rows), sheet: sh.id, box: b, cells, cut: cut && write, ...(st.current.sel.whole === 'row' || st.current.sel.whole === 'col' ? { whole: st.current.sel.whole } : {}), ...(some ? { rows: from } : mergesOf(sh).list.some(m => m.r1 >= b.r1 && m.r2 <= b.r2 && m.c1 >= b.c1 && m.c2 <= b.c2) ? { merges: mergesOf(sh).list.filter(m => m.r1 >= b.r1 && m.r2 <= b.r2 && m.c1 >= b.c1 && m.c2 <= b.c2).map(m => ({ r1: m.r1 - b.r1, r2: m.r2 - b.r1, c1: m.c1 - b.c1, c2: m.c2 - b.c1 })) } : {}) }
    set({ clip, picClip: null })
    return clip
  }
  const same = (a: string, b: string) => a.replace(/\r\n?/g, '\n').replace(/\n$/, '') === b.replace(/\n$/, '')
  /** table: gewöhnliche Tabelle aus fremdem HTML. Sie ist Text wie jeder andere, bringt aber ihre verbundenen Zellen mit, aus Excel auch Aussehen, Links und Spaltenbreiten */
  const paste = (text: string | null, other?: Clip | null, table?: HtmlTable | null, how?: PasteWish) => {
    if (!write) return
    const mine = st.current.clip, b = boxOfSel(st.current.sel)
    let held = mine && (text == null || same(text, mine.text)) ? mine : other, grid = held ? null : table
    const target = st.current.sel.whole ? { ...b, ...(st.current.sel.whole !== 'row' ? { r2: b.r1 } : { c2: b.c1 }), ...(st.current.sel.whole === 'all' ? { c2: b.c1 } : {}) } : alone(b) ? { ...b, r2: b.r1, c2: b.c1 } : b
    if (how) {
      if (held?.cut) { onNote(t('Ausgeschnittenes lässt sich nur ganz einfügen. Kopiert geht es auch in Teilen.')); return }
      const x = wished(how, { clip: held ?? null, table: grid ?? null, text: text ?? '' }, { row: target.r1, col: target.c1 }, lang, featureOn('tablelinks'), MAX_AT_ONCE)
      if (x === 'big') { onNote(t('Der markierte Bereich ist zu groß. Möglich sind bis zu {n} Zellen auf einmal.', { n: MAX_AT_ONCE })); return }
      if (!x) { onNote(how.kind === 'formats' ? t('In der Zwischenablage ist kein Format.') : t('In der Zwischenablage ist nichts zum Einfügen.')); return }
      held = x.clip; grid = x.table; text = x.text
    }
    if (grid) text = grid.text
    /** Aussehen am Ziel bleibt */
    const bareIn = how?.kind === 'text' || how?.kind === 'values'
    const own = !!held
    if (!own && !text && !grid) return
    const size = held ? [held.cells.length, held.cells[0].length] : grid ? grid.size : (r => [r.length, Math.max(...r.map(x => x.length))])(parseTsv(text!))
    if (Math.max(sizeOf(target), size[0] * size[1]) > MAX_AT_ONCE) { onNote(t('Der markierte Bereich ist zu groß. Möglich sind bis zu {n} Zellen auf einmal.', { n: MAX_AT_ONCE })); return }
    if (how?.swap && (target.r1 + size[0] > MAX_ROWS || target.c1 + size[1] > MAX_COLS)) { onNote(t('Getauscht passt der Bereich hier nicht auf das Blatt.')); return }
    if (Math.max(target.r2 - target.r1 + 1, size[0]) > 1 && someHidden({ ...target, r2: Math.max(target.r2, target.r1 + size[0] - 1) })) { hiddenNote(); return }
    if (how?.kind === 'formats' && held) {
      const box = pasteBox(target, size[0], size[1])
      do_(visibleOps(formatsOnly(sheetNow(), box, held)), { sel: { a: { row: box.r1, col: box.c1 }, f: { row: box.r2, col: box.c2 } } })
      return
    }
    let base = st.current.table, into = sheetNow(), took = held ?? (grid?.looks || grid?.owns ? clipOf(grid.text, grid.looks ?? [], grid.merges, { row: target.r1, col: target.c1 }, lang, featureOn('tablelinks'), grid.owns) : null)
    if (took && took !== mine) took = ownLinks(took, base)
    // [feature:tableformat]
    // Über eine Summenzeile hinweg: Vorher kommen Zeilen für die Daten dazu, die Summenzeile rückt nach unten
    const pre: Op[] = []
    if (tabs.on) {
      const box = pasteBox(held?.cut ? { ...target, r2: target.r1, c2: target.c1 } : target, size[0], size[1]), room = roomForPaste(base, compute(base), into.id, box)
      if (room) {
        if ('why' in room || held?.cut && held.sheet === into.id) { onNote(t('Der eingefügte Bereich würde die Summenzeile überschreiben.')); return }
        pre.push(...room.ops); base = pre.reduce(apply, base); into = base.sheets.find(x => x.id === into.id)!
        if (held?.sheet === into.id) { const at_ = (p: Pos) => pre.reduce<Pos | null>((x, o) => x && (o.t === 'ins' ? movedPos(x, o, into.id) : x), p) ?? p, a = at_({ row: held.box.r1, col: held.box.c1 }), z = at_({ row: held.box.r2, col: held.box.c2 }); if (z.row - a.row === held.box.r2 - held.box.r1) took = { ...held, box: { r1: a.row, c1: a.col, r2: z.row, c2: z.col } } }
      }
    }
    // [/feature:tableformat]
    const clip = took, r = clip ? pasteOps(base, into, target, clip) : pasteText(into, target, text!, lang)
    let ops = grid?.nums ? exactOps(r.ops, r.box, grid.nums) : r.ops
    if (bareIn
    ) ops = contentOnly(into, r.box, ops)
    else if (size[0] * size[1] < 2) ops = visibleOps(ops)
    else {
      // Mehrere Zellen bringen ihre eigene Aufteilung mit: Verbund am Ziel lösen, kopierten Verbund neu anlegen
      const c: Record<string, [number, number]> = {}
      const joined = clip ? clip.merges : grid?.merges
      if (joined) for (let y = r.box.r1; y <= r.box.r2; y += size[0]) for (let x = r.box.c1; x <= r.box.c2; x += size[1]) for (const m of joined) if (y + m.r2 <= r.box.r2 && x + m.c2 <= r.box.c2) c[keyOf(y + m.r1, x + m.c1)] = [m.r2 - m.r1 + 1, m.c2 - m.c1 + 1]
      const from = clip?.cut && base.sheets.find(x => x.id === clip.sheet)
      ops = [...(from
        ? unmergeOps(from, clip.box) : []), ...unmergeOps(into, r.box), ...ops, ...(Object.keys(c).length ? [{ t: 'merge', s: into.id, c } as Op] : [])]
    }
    // Kommentare kommen mit; Ausgeschnittenes hat seine schon mitgenommen
    if (clip && !clip.cut && !frame
    ) { if (!commentsFit(clip, r.box)) onNote(tooMuchTalk()); ops = [...ops, ...commentOps(clip, into, r.box)] }
    // Eingaberegeln kommen mit; Ausgeschnittenes lässt keine zurück
    const src = clip && !frame && base.sheets.find(x => x.id === clip.sheet)
    if (src) {
      // Regeln eines geschützten Blatts bleiben dort, wie sie sind
      const there = (y: number, x: number) => { const i = (y - r.box.r1) % size[0], j = (x - r.box.c1) % size[1], [a, b] = clip.turned ? [j, i] : [i, j]; return { row: clip.rows?.[a] ?? clip.box.r1 + a, col: clip.box.c1 + b } }, turned = clip.turned && rulesToTurn(src, clip.box), left = clip.cut
        ? cutAreas([[clip.box.r1, clip.box.c1, clip.box.r2, clip.box.c2]], src.id === into.id ? [[r.box.r1, r.box.c1, r.box.r2, r.box.c2]] : []) : []
      ops = [...ops, ...carryChecks(into, r.box, turned ? turned.sheet : src, there)]
      if (turned && turned.left) onNote(t('Eingaberegeln und bedingte Formate mit Bezug auf andere Zellen kommen beim Tauschen nicht mit.'))
      if (left.length && src.checks) ops.push(...assign(src.id, left, null))
      // Auf dem Stand danach gerechnet, denn mit den Zellen sind auch die Bezüge der Regeln umgezogen
      const now = ops.reduce(apply, base), at_ = (id: string) => now.sheets.find(x => x.id === id)!, more = carryConds(at_(into.id), r.box, turned ? rulesToTurn(at_(src.id), clip.box).sheet : at_(src.id), there)
      ops = [...ops, ...more]
      if (left.length && src.conds) ops.push(...dropConds(more.reduce(apply, now).sheets.find(x => x.id === src.id)!, left))
    }
    // [feature:tableformat]
    if (tabs.on) {
      // Eine ganze Tabelle im Kopierten ist auch am Ziel wieder eine
      const from = clip && !clip.cut && !clip.rows && !clip.turned && r.box.r2 - r.box.r1 + 1 === size[0] && r.box.c2 - r.box.c1 + 1 === size[1] ? clip : null, made: Op[] = []
      if (from) for (const x of spotsOf(base, from.sheet)) {
        const y = x.box, dr = r.box.r1 - from.box.r1, dc = r.box.c1 - from.box.c1
        if (y.r1 < from.box.r1 || y.r2 > from.box.r2 || y.c1 < from.box.c1 || y.c2 > from.box.c2) continue
        made.push(...copiedTable([...ops, ...made].reduce(apply, base), x, into.id, { r1: y.r1 + dr, r2: y.r2 + dr, c1: y.c1 + dc, c2: y.c2 + dc }))
      }
      ops = [...pre, ...ops, ...(made.length ? made : growOps(base, into.id, r.box, ops))]
    }
    if (grid?.cols && !frame
    ) ops.push(...freshWidths(into, r.box, grid.cols))
    do_(ops, { sel: { a: { row: r.box.r1, col: r.box.c1 }, f: { row: r.box.r2, col: r.box.c2 } }, ...(clip?.cut ? { clip: null } : {}) })
    // [feature:tableformat:else]
    // do_(ops, { sel: { a: { row: r.box.r1, col: r.box.c1 }, f: { row: r.box.r2, col: r.box.c2 } }, ...(clip?.cut ? { clip: null } : {}) })
    // [/feature:tableformat]
    if (!own || bareIn) checks.pasted(r.box)
  }
  // [feature:tablecellmove]
  /** Auswahl am Rand greifen und ziehen: Loslassen verschiebt (Ausschneiden und Einfügen, ein Rückgängig), mit Strg wird kopiert */
  const startMove = (e: React.PointerEvent) => {
    if (e.button !== 0 || isTouch(e) || !write || st.current.edit) return
    e.stopPropagation(); e.preventDefault(); commit()
    const b = boxOfSel(st.current.sel), p = posAt(e.clientX, e.clientY), dr = p.row - b.r1, dc = p.col - b.c1, h = b.r2 - b.r1, w = b.c2 - b.c1
    drag((x, m) => {
      if (!dragged.current) return
      const r1 = clamp(x.row - dr, 0, MAX_ROWS - 1 - h), c1 = clamp(x.col - dc, 0, MAX_COLS - 1 - w)
      set({ moving: { box: { r1, c1, r2: r1 + h, c2: c1 + w }, copy: m.ctrlKey || m.metaKey } })
    }, ok => {
      const m = st.current.moving
      set({ moving: null })
      if (ok && dragged.current && m) void dropMove(b, m.box, m.copy)
      else if (!dragged.current) { select(at(p.row, p.col), null); focusGrid() }
    }, 'both', undefined, e.nativeEvent)
  }
  const dropMove = async (from: Box, to: Box, dup: boolean) => {
    const sh = sheetNow()
    if (to.r1 === from.r1 && to.c1 === from.c1) { focusGrid(); return }
    const own = (q: Pos) => !dup && q.row >= from.r1 && q.row <= from.r2 && q.col >= from.c1 && q.col <= from.c2
    const full = keysOf(to).some(k => { const x = sh.cells[k]; return (x?.v !== undefined || x?.f !== undefined) && !own(parseKey(k)) })
    if (full && !await askConfirm(t('Inhalt der Zielzellen ersetzen?'), t('Die Zielzellen enthalten bereits Daten. Rückgängig stellt sie wieder her.'), t('Ersetzen'))) { focusGrid(); return }
    if (st.current.sheet !== sh.id) return
    const before = st.current.clip
    set({ sel: { a: { row: from.r1, col: from.c1 }, f: { row: from.r2, col: from.c2 } } })
    if (!copy(!dup)) { set({ clip: before }); focusGrid(); return }
    set({ sel: at(to.r1, to.c1) })
    paste(null)
    if (dup
    ) set({ clip: before })
    focusGrid()
  }
  // [/feature:tablecellmove]
  const onCopy = (e: React.ClipboardEvent, cut: boolean) => {
    if (st.current.edit) return
    e.preventDefault()
    if (pics.id) { const p = pics.copy(cut); if (p) { e.clipboardData.setData('text/html', pics.html(p)); pics.send(p) } return }
    const c = copy(cut)
    if (!c) return
    e.clipboardData.setData('text/plain', c.text)
    if (html) e.clipboardData.setData('text/html', html.write(c.box, html.keep?.(c.comments)))
  }
  /** Strg+Umschalt+V: wann gedrückt; das Ereignis der Zwischenablage selbst nennt die Umschalttaste nicht */
  const plainAt = useRef(0)
  const onPaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text/plain'), bare = performance.now() - plainAt.current < 1000
    plainAt.current = -1000
    if (write && !bare && pics.paste(e.clipboardData)) { e.preventDefault(); return }
    // Beim Schreiben in einer leeren Zelle: mehrere Zellen aus Excel trotzdem als Zellen einfügen (Handy: langes Drücken im Eingabefeld)
    if (st.current.edit && !(st.current.edit.text === '' && /[\t\n]/.test(text.replace(/\n$/, '')))) return
    e.preventDefault(); if (st.current.edit) cancel()
    pasteData({ text, html: e.clipboardData.getData('text/html') }, bare ? { kind: 'values', swap: false } : undefined)
  }
  /** Der Stand der letzten Anzeige, für das Einfügen nach dem Warten auf einen anderen Tab */
  const fresh = useRef({ paste, write, open: false }), turnNo = useRef(0)
  fresh.current = { ...fresh.current, paste, write }
  useEffect(() => { fresh.current.open = true; return () => { fresh.current.open = false } }, [])
  /** Inhalt der Zwischenablage einfügen. d ist schon gelesen: Nach dem Warten gibt der Browser sie nicht mehr her */
  const pasteData = (d: ClipData, how?: PasteWish) => {
    const x = cellsIn(d, html?.read, MAX_AT_ONCE, lang), { own } = x, mine = st.current.clip, no = ++turnNo.current
    if (!write || !own?.share || !html?.ask || how && how.kind !== 'all' || mine && same(d.text, mine.text)) { paste(d.text, own, x.table, how); return }
    const spot = () => JSON.stringify([st.current.sheet, st.current.sel]), was = spot()
    void html.ask(own.share).then(c => {
      // Inzwischen geschlossen oder noch einmal eingefügt: Es gilt das Letzte
      if (!fresh.current.open || no !== turnNo.current) return
      if (!fresh.current.write || st.current.edit || spot() !== was) { onNote(t('Nicht eingefügt: Die Auswahl hat sich inzwischen geändert.')); return }
      if (!c) onNote(t('Ohne Kommentare eingefügt: Sie kommen nur aus einem anderen Tab mit, der noch offen ist.'))
      fresh.current.paste(d.text, c ? withComments(own, c) : own, null, how)
    })
  }
  // „Inhalte einfügen …“
  const [special, setSpecial] = useState(false)
  const openSpecial = () => { if (!write) return; commit(); setSpecial(true) }
  const pasteSpecial = async (how: PasteWish) => {
    let d: Awaited<ReturnType<typeof readClipboard>> | null = null
    try { d = await readClipboard(navigator.clipboard) } catch { /* nicht erlaubt oder ohne HTTPS: das hier Kopierte */ }
    if (d && (d.text || /<table[\s>]/i.test(d.html))) pasteData(d, how)
    else if (d?.files.length) onNote(t('Ein Bild lässt sich nur ganz einfügen.'))
    else if (st.current.clip) paste(null, null, null, how)
    else onNote(d ? t('In der Zwischenablage ist nichts zum Einfügen.') : t(PASTE_BLOCKED))
    focusGrid()
  }
  /** Knöpfe: kopieren läuft über dasselbe Ereignis wie Strg+C und geht damit auch ohne HTTPS */
  const copyButton = (cut: boolean) => {
    focusGrid()
    if (pics.id) { if (!document.execCommand(cut ? 'cut' : 'copy') || !st.current.picClip) { const p = pics.copy(cut); if (p) pics.send(p) } return }
    if (!document.execCommand(cut ? 'cut' : 'copy') || !st.current.clip) { const c = copy(cut); if (c) void navigator.clipboard?.writeText(c.text).catch(() => { /* bleibt in dieser Tabelle kopiert */ }) }
  }
  const pasteButton = async () => {
    let text: string | null = null, data: ClipData | null = null
    try { const x = await pics.pasteRead(); if (x.done) { focusGrid(); return } data = x.data; text = data?.text || null } catch { /* nicht erlaubt: weiter wie ohne Bilder */ }
    if (data && (text || /<table[\s>]/i.test(data.html))) { pasteData(data); focusGrid(); return }
    if (!text && st.current.picClip) { pics.pasteOwn(st.current.picClip); focusGrid(); return }
    if (!text) try { text = await navigator.clipboard.readText() } catch { /* nicht erlaubt oder ohne HTTPS: das hier Kopierte */ }
    if (!text && !st.current.clip) onNote(t(PASTE_BLOCKED))
    else paste(text || null)
    focusGrid()
  }

  // ---------------- Tastatur ----------------

  const tabCol = useRef<number | null>(null)
  const has = (r: number, c: number) => { const x = sheetNow().cells[keyOf(r, c)]; return !!x && (x.f !== undefined || x.v !== undefined) || vals.has(keyOf(r, c)) }
  /** Einen Schritt weiter: über verbundene Zellen und ausgefilterte Zeilen hinweg; ist dahinter keine mehr, bleibt es bei p */
  const stepFrom = (p: Pos, dr: number, dc: number): Pos => {
    const m = merges.at(p.row, p.col), to = { row: clamp((m && dr > 0 ? m.r2 : m && dr < 0 ? m.r1 : p.row) + dr, 0, MAX_ROWS - 1), col: clamp((m && dc > 0 ? m.c2 : m && dc < 0 ? m.c1 : p.col) + dc, 0, MAX_COLS - 1) }
    if (dr) { to.row = visible(to.row, dr, offR, MAX_ROWS); if ((to.row - p.row) * dr <= 0) return p }
    if (dc) { to.col = visible(to.col, dc, offCols, MAX_COLS); if ((to.col - p.col) * dc <= 0) return p }
    const n = merges.at(to.row, to.col)
    return n ? { row: n.r1, col: n.c1 } : to
  }
  const move = (dr: number, dc: number, extend = false, far = false) => {
    const { a, f } = st.current.sel, from = extend ? f : a
    let to = stepFrom(from, dr, dc)
    if (far) { const j = jump(has, from, dr, dc, used), m = merges.at(j.row, j.col); to = m ? { row: m.r1, col: m.c1 } : j; to = { row: dr ? visible(to.row, dr, offR, MAX_ROWS) : to.row, col: dc ? visible(to.col, dc, offCols, MAX_COLS) : to.col } }
    select(extend ? { a, f: to } : at(to.row, to.col), to)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    const ed = st.current.edit, mod = e.ctrlKey || e.metaKey, k = e.key, stop = () => { e.preventDefault(); e.stopPropagation() }, ar = k === 'ArrowDown' ? [1, 0] : k === 'ArrowUp' ? [-1, 0] : k === 'ArrowLeft' ? [0, -1] : k === 'ArrowRight' ? [0, 1] : null
    if (dragging.current && (k === 'Escape' || k === 'Tab')) { stop(); if (k === 'Tab') dragging.current.tab?.(); else dragging.current.abort(); return }
    const m = st.current.mode, af = st.current.after
    if (m && m.k !== 'gap' && !m.drag) {
      if (k === 'Escape') { stop(); setMode(null); return }
      if (k === 'Enter') { stop(); applyMode(); return }
      if (m.k === 'total' && ar) { stop(); const to = stepFrom(m.to ?? st.current.sel.a, ar[0], ar[1]); aim(to); reveal(to); return }
    }
    if (af?.open && !mod) {
      if (k === 'ArrowDown' || k === 'ArrowUp') { stop(); swapSeries((af.pick + (k === 'ArrowDown' ? 1 : af.options.length - 1)) % af.options.length, true); return }
      if (k === 'Enter' || k === 'Escape') { stop(); set({ after: k === 'Enter' ? null : { ...af, open: false } }); return }
    }
    if (ed) {
      if (checks.typeKey(e)) return
      if (hints && (k === 'ArrowDown' || k === 'ArrowUp')) { stop(); setHint(h => (h + (k === 'ArrowDown' ? 1 : hints.list.length - 1)) % hints.list.length); return }
      if (hints && k === 'Tab') { stop(); takeHint(hints.list[hint] ?? hints.list[0]); return }
      if (k === 'Escape') { stop(); cancel(); return }
      if (k === 'F4' && ed.text[0] === '=') {
        stop()
        const p = (field()?.selectionStart ?? 1) - 1, x = refSpans(ed.text.slice(1), lang).find(y => p >= y.from && p <= y.to)
        if (!x) return
        const text = writeRef(cycleRef(x.ref)), end = x.from + 1 + text.length
        caret.current = [end, end]; set({ edit: { ...ed, text: ed.text.slice(0, x.from + 1) + text + ed.text.slice(x.to + 1), ref: ed.ref && [x.from + 1, end], quick: false } })
        return
      }
      if (k === 'Enter' && e.altKey && !ed.bar) { stop(); const el = cellRef.current!, p = el.selectionStart; caret.current = [p + 1, p + 1]; set({ edit: { ...ed, text: ed.text.slice(0, p) + '\n' + ed.text.slice(el.selectionEnd) } })
        return }
      const go = k === 'Enter' ? [e.shiftKey ? -1 : 1, 0] : k === 'Tab' ? [0, e.shiftKey ? -1 : 1]
        : ed.quick && !ed.text.startsWith('=') ? k === 'ArrowDown' ? [1, 0] : k === 'ArrowUp' ? [-1, 0] : k === 'ArrowLeft' ? [0, -1] : k === 'ArrowRight' ? [0, 1] : null : null
      if (!go) { if (!mod || k.length > 1) e.stopPropagation(); return }
      stop()
      const p = ed.pos
      if (!commit()) return
      // [feature:tableformat]
      if (k === 'Tab') { const c = tabs.tab(p, e.shiftKey); if (c != null) { tabCol.current = c; focusGrid(); return } }
      // [/feature:tableformat]
      if (k === 'Tab') tabCol.current ??= p.col
      const q = stepFrom(p, go[0], go[1]), col = k === 'Enter' && tabCol.current != null ? tabCol.current : q.col
      if (k !== 'Tab') tabCol.current = null
      select(at(q.row, col)); focusGrid()
      return
    }
    if (pics.id && !(mod && k.length === 1)) {
      const by = mod ? 1 : 8
      if (ar) { stop(); pics.nudge(ar[1] * by, ar[0] * by); return }
      if (k === 'Delete' || k === 'Backspace') { stop(); pics.remove(); return }
      if (k === 'Tab') { stop(); pics.next(e.shiftKey ? -1 : 1); return }
      if (k === 'Escape' || k === 'Enter') { stop(); set(k === 'Escape' && st.current.picClip?.cut ? { picClip: null } : { pic: null }); return }
    }
    // Strg+Alt+C und Strg+Alt+V: Format aufnehmen und übertragen, wie im Dokument. Mit AltGr gehört die Taste der Tastatur, die damit ein Zeichen schreibt
    if (e.ctrlKey && e.altKey && !e.shiftKey && !e.getModifierState('AltGraph') && !ed && !pics.id && write && (e.code === 'KeyC' || e.code === 'KeyV')) {
      stop()
      if (e.code === 'KeyC') keptPaint.current = looksHere() || keptPaint.current
      else if (keptPaint.current) { paintKept.current = false; st.current.paint = keptPaint.current; applyPaint() }
      return
    }
    if (mod && !e.altKey) {
      const l = k.toLowerCase()
      if (l === 'v') plainAt.current = e.shiftKey ? performance.now() : -1000
      if ((l === 't' || l === 'l') && !e.shiftKey && tabs.on && write) { stop(); tabs.create(); return } // [feature:tableformat]
      // [feature:tablelinks]
      if (l === 'k' && !ed && !e.shiftKey) { stop(); editLink(); return }
      // [/feature:tablelinks]
      if ((l === '1' || e.code === 'Digit1' && !e.shiftKey) && openFormat && !pics.id) { stop(); openFormat(); return } // [feature:cellformat]
      const run_ = l === 'a' ? all : l === 'b' ? () => toggle('b') : l === 'i' ? () => toggle('i') : l === 'u' ? () => toggle('u') : l === 'x' && e.shiftKey ? () => toggle('st') : k === '>' ? () => scaleFont(1) : k === '<' ? () => scaleFont(-1)
        : k === 'Home' ? () => select(startAt(sheetNow())) : k === 'End' ? () => select(at(visible(Math.max(0, used.row), -1, offR, MAX_ROWS), visible(Math.max(0, used.col), -1, offCols, MAX_COLS))) : null
      if (run_) { stop(); run_(); return }
      // Strg+C, X, V laufen über die Ereignisse der Zwischenablage; Speichern und Rückgängig nimmt, wer das Raster einbaut
      if (k.length === 1) return
    }
    if (k === 'ArrowDown' && e.altKey && checks.open()) { stop(); return }
    // [feature:tableformat]
    if (k === 'ArrowDown' && e.altKey && write && tabs.now?.total === sel.a.row) { stop(); tabs.setPicking(true); return }
    // [/feature:tableformat]
    if (k === 'ArrowDown' && e.altKey) { const f = flts.find(x => x.head === sel.a.row && sel.a.col >= x.c1 && sel.a.col <= x.c2); if (f) { stop(); openFilter(f.head, sel.a.col, grid.current?.querySelector<HTMLElement>(`[data-filter="${sel.a.col}"][data-head="${f.head}"]`) ?? null); return } }
    if (ar) { stop(); tabCol.current = null; move(ar[0], ar[1], e.shiftKey, mod); return }
    const page = Math.max(1, Math.floor((view.h - hh) / rh) - 1)
    if (k === 'PageDown' || k === 'PageUp') { stop(); move(k === 'PageDown' ? page : -page, 0, e.shiftKey); return }
    if (k === 'Home') { stop(); const { a, f } = st.current.sel; const c = startAt(sheetNow()).a.col; select(e.shiftKey ? { a, f: { row: f.row, col: c } } : at(a.row, c)); return }
    if (k === 'Enter') { stop(); const c = tabCol.current; tabCol.current = null; const q = stepFrom(st.current.sel.a, e.shiftKey ? -1 : 1, 0); select(at(q.row, c ?? q.col)); return }
    // [feature:tableformat]
    if (k === 'Tab') { const c = tabs.tab(st.current.sel.a, e.shiftKey); if (c != null) { stop(); tabCol.current = c; return } }
    // [/feature:tableformat]
    if (k === 'Tab') { stop(); tabCol.current ??= st.current.sel.a.col; move(0, e.shiftKey ? -1 : 1); return }
    if (k === 'F2' && e.shiftKey && !frame) { stop(); openTalk(); return }
    if (k === 'F2') { stop(); begin(textOf(st.current.sel.a), false, false); return }
    if (k === 'Delete' || k === 'Backspace') { stop(); clearContent(); return }
    if (k === 'Escape') { stop(); if (st.current.talk || st.current.peek) set({ talk: null, peek: null }); else if (st.current.clip || st.current.paint || st.current.picClip) set({ clip: null, paint: null, picClip: null }); return }
    // Auf dem Handy mit angeschlossener Tastatur liegt der Fokus auf dem Raster, sonst nimmt das Zellfeld das Zeichen selbst auf
    if (k.length === 1 && !mod && !e.altKey && e.target === grid.current) { stop(); begin(k, false, true) }
    else e.stopPropagation()
  }

  // ---------------- Suchen und Ersetzen ----------------

  const find = st.current.find, query = useMemo(() => ({ text: find.text, exact: find.exact, whole: find.whole, formulas: find.formulas, all: find.all }), [find.text, find.exact, find.whole, find.formulas, find.all])
  // Ausgeblendete Blätter bleiben außen vor; Treffer in ausgeblendeten Zeilen und Spalten zählen mit und werden benannt
  const searched = { ...table, sheets: table.sheets.filter(x => !x.state || x.id === sheet.id) }
  const hits = useMemo<Hit[]>(() => find.open && find.text ? findAll(searched, values, sheet.id, query, lang, hiddenRows(table, values)) : [], [find.open, query, table, values, sheet.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const setFind = (x: Partial<Find>) => set({ find: { ...st.current.find, ...x } })
  const openFind = () => {
    commit()
    const b = boxOfSel(st.current.sel), word = alone(b) && !st.current.find.text ? show(vals.get(keyOf(b.r1, b.c1)), sheetNow().cells[keyOf(b.r1, b.c1)]?.s?.nf, lang) : ''
    st.current.remarks = false
    setFind({ open: true, focus: st.current.find.focus + 1, at: -1, ...(word && word.length < 60 ? { text: word } : {}) })
  }
  const closeFind = () => { setFind({ open: false, at: -1 }); setTimeout(focusGrid) }
  const goHit = (list: Hit[], i: number) => { const h = list[i]; if (!h) return; const sh = st.current.table.sheets.find(x => x.id === h.s); set({ sheet: h.s, after: null, sel: at(h.row, h.col) }); if (hiddenSet(sh?.hidden?.row).has(h.row)) onNote(t('Die Zelle {name} liegt in einer ausgeblendeten Zeile.', { name: keyOf(h.row, h.col) })); else if (hiddenSet(sh?.hidden?.col).has(h.col)) onNote(t('Die Zelle {name} liegt in einer ausgeblendeten Spalte.', { name: keyOf(h.row, h.col) })); setTimeout(() => revealRef.current(h)) }
  /** Nächster Treffer ab der aktiven Zelle */
  const stepHit = (by: 1 | -1) => {
    if (!hits.length) return
    const p = st.current.sel.a, here = hits.findIndex(h => h.s === sheet.id && h.row === p.row && h.col === p.col), later = (h: Hit) => h.s !== sheet.id || h.row > p.row || h.row === p.row && h.col > p.col
    const i = here >= 0 ? st.current.find.at < 0 && by > 0 ? here : here + by : by > 0 ? hits.findIndex(later) : (hits.findIndex(later) + hits.length) % hits.length - 1, n = (i + hits.length) % hits.length
    goHit(hits, n)
    // Mit mehreren Blättern beginnt die Liste danach mit dem gezeigten Blatt: die Nummer neu bestimmen
    setFind({ at: hits[n].s === sheet.id ? n : 0 })
  }
  /** true: Es ist etwas ersetzt */
  const replace = (all_: boolean): boolean => {
    const f = st.current.find
    if (!all_ && (f.at < 0 || !hits[f.at] || hits[f.at].key !== keyOf(st.current.sel.a.row, st.current.sel.a.col))) { stepHit(1); return false }
    const r = replaceOps(table, all_ ? hits : [hits[f.at]], query, f.by, lang)
    if (r.ops.length) do_(r.ops)
    if (all_) { setFind({ at: -1 }); onNote(r.n === 1 ? t('Eine Zelle geändert') : t('{n} Zellen geändert', { n: r.n })) }
    else if (!r.n) { onNote(t('Ersetzt wird im eingegebenen Inhalt. Dieser Treffer stammt aus einem Ergebnis oder aus dem Zahlenformat.')); stepHit(1) }
    else setTimeout(() => stepRef.current(1))
    return !!r.ops.length
  }
  const stepRef = useRef(stepHit); stepRef.current = stepHit
  const revealRef = useRef(reveal); revealRef.current = reveal

  // ---------------- Kommentare ----------------

  /** Zelle eines Verbunds ist immer dessen erste */
  const anchor = (p: Pos): Pos => { const m = mergesOf(sheetNow()).at(p.row, p.col); return m ? { row: m.r1, col: m.c1 } : { row: p.row, col: p.col } }
  const commentAt = (p: Pos): Comment | undefined => { const c = sheetNow().comments, q = c && anchor(p); return q && c[keyOf(q.row, q.col)] }
  const newTalk = (p: Pos): Talk => ({ ...anchor(p), s: sheetNow().id, part: null, text: '', was: '', had: !!commentAt(p), focus: 0 })
  const setTalk = (x: Talk | null) => set({ talk: x, peek: null })
  const openTalk = (p: Pos = st.current.sel.a) => {
    if (!write && !commentAt(p)) return
    commit()
    const old = st.current.talk, q = anchor(p), x = old && pending(old) && old.s === sheetNow().id && old.row === q.row && old.col === q.col ? old : newTalk(p)
    if (old && pending(old) && x !== old) { onNote(t('Ein anderer Kommentar ist noch nicht gespeichert.')); st.current.sheet = old.s; setTalk({ ...old, focus: nextFocus() }); setTimeout(() => revealRef.current(old)); return }
    reveal(q); setTalk({ ...x, focus: nextFocus() })
  }
  const closeTalk = () => { set({ talk: null, peek: null }); focusGrid() }
  const comment = (p: Pos, x: CommentPart | null, s = sheetNow().id) => do_([{ t: 'comment', s, c: { [keyOf(p.row, p.col)]: x } }])
  /** Offenen Entwurf übernehmen. Ist sein Kommentar inzwischen gelöscht, entsteht ein neuer. false: nichts zu speichern */
  const saveTalk = (): boolean => {
    const x = st.current.talk, text = x?.text.trim(), s = x && st.current.table.sheets.find(y => y.id === x.s)
    if (!write || !x || !s || !text || !pending(x)) return false
    const c = s.comments?.[keyOf(x.row, x.col)], id = newCommentId(), r = { t: text, ...(me ? { by: me } : {}), at: new Date().toISOString() }
    if (c && x.part !== 'main' && !(x.part && c.r?.[x.part]) && Object.keys(c.r ?? {}).length >= MAX_REPLIES) { onNote(t('Zu einem Kommentar sind höchstens {n} Antworten möglich.', { n: MAX_REPLIES })); return false }
    const ops: CommentPart = !c ? { id, ...r } : x.part === 'main' ? { t: c.note ? c.t.slice(0, headOf(c)) + text : text } : x.part && c.r?.[x.part] ? { r: { [x.part]: { ...c.r[x.part], t: text } } } : { r: { [id]: r }, ...(c.done ? { done: null } : {}) }
    st.current.talk = null
    comment(x, ops, s.id); setTalk({ ...x, part: null, text: '', was: '', had: true, focus: 0 }); focusGrid()
    return true
  }
  const toggleDone = (p: Pos) => { const c = commentAt(p), x = st.current.talk; if (c) { comment(anchor(p), { done: c.done ? null : true }); setTalk(x ?? newTalk(p)) } }
  const dropReply = (p: Pos, id: string) => { const x = st.current.talk; comment(anchor(p), { r: { [id]: null } }); setTalk({ ...(x && x.part !== id ? x : newTalk(p)), focus: touch.current ? 0 : nextFocus() }) }
  const commentsIn = (b: Box): Pos[] => Object.keys(sheetNow().comments ?? {}).map(parseKey).filter(p => p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2 && !hidden.has(p.row))
  const dropComments = (l: Pos[]) => { if (l.length) { st.current.talk = null; do_([{ t: 'comment', s: sheetNow().id, c: Object.fromEntries(l.map(p => [keyOf(p.row, p.col), null])) }], { peek: null }); setTimeout(focusGrid, 90) } }
  const setRemarks = (on: boolean) => { set({ remarks: on, ...(on ? { find: { ...st.current.find, open: false } } : {}) }); if (!on) focusGrid() }
  const goComment = (x: CommentPlace) => { commit(); set({ sheet: x.s, after: null, sel: at(x.row, x.col), ...(mobile ? { remarks: false } : {}) }); setTimeout(() => { revealRef.current(x); if (!pending(st.current.talk)) setTalk(newTalk(x)) }) }
  /** Maus über einer Zelle mit Ecke: die Karte kommt nach kurzem Verweilen und bleibt, solange die Maus auf ihr liegt */
  const peekRef = useRef<{ timer: number; next: Pos | null }>({ timer: 0, next: null })
  const peekAt = (p: Pos | null) => {
    const x = peekRef.current, q = p && !frame && !st.current.edit && !st.current.mode && !dragging.current && commentAt(p) ? anchor(p) : null, now = st.current.peek
    if (q?.row === x.next?.row && q?.col === x.next?.col) return
    window.clearTimeout(x.timer); x.next = q
    if (!q && !now || q && now && q.row === now.row && q.col === now.col) return
    x.timer = window.setTimeout(() => set({ peek: q }), q ? 350 : 250)
  }
  const holdPeek = (on: boolean) => { if (on) { window.clearTimeout(peekRef.current.timer); peekRef.current.next = st.current.peek } else if (!st.current.talk) peekAt(null) }
  useEffect(() => () => window.clearTimeout(peekRef.current.timer), [])
  /** Zelle in Fensterkoordinaten */
  const screenArea = (p: Pos) => {
    const r = grid.current!.getBoundingClientRect(), m = merges.at(p.row, p.col), x = r.left + rw - view.left, y = r.top + hh - view.top
    return { l: x + px(p.col), t: y + py(p.row), r: x + px(m?.c2 ?? p.col) + ex[(m?.c2 ?? p.col) + 1] - ex[m?.c2 ?? p.col], b: y + py(m?.r2 ?? p.row) + geo.height(m?.r2 ?? p.row) }
  }

  // ---------------- Befehle ----------------

  const active = sheet.cells[keyOf(sel.a.row, sel.a.col)], look_ = active?.s ?? {}
  // [feature:cellformat]
  const toggle = (p: 'b' | 'i' | 'u' | 'st' | 'wrap') => restyle({ [p]: sheetNow().cells[keyOf(st.current.sel.a.row, st.current.sel.a.col)]?.s?.[p] ? gone : true, ...(p === 'u' ? { ud: gone } : {}) })
  // [feature:cellformat:else]
  // const toggle = (p: 'b' | 'i' | 'u' | 'st' | 'wrap') => restyle({ [p]: sheetNow().cells[keyOf(st.current.sel.a.row, st.current.sel.a.col)]?.s?.[p] ? gone : true })
  // [/feature:cellformat]
  const act = (fn: () => void) => () => { commit(); fn(); if (!st.current.edit) setTimeout(() => { if (!st.current.edit && !covered() && !document.activeElement?.closest('[data-comment],[data-comments]')) focusGrid() }, 60) }
  const one = !sel.whole
  const editMenu = <>
    <MenuItem icon={<Cut20Regular style={{ color: tone.clip }} />} secondaryContent={mobile ? undefined : t('Strg+X')} onClick={() => copyButton(true)}>{t('Ausschneiden')}</MenuItem>
    <MenuItem icon={<Copy20Regular style={{ color: tone.clip }} />} secondaryContent={mobile ? undefined : t('Strg+C')} onClick={() => copyButton(false)}>{t('Kopieren')}</MenuItem>
    <MenuItem icon={<ClipboardPaste20Regular style={{ color: tone.clip }} />} secondaryContent={mobile ? undefined : t('Strg+V')} onClick={() => void pasteButton()}>{t('paste|Einfügen')}</MenuItem>
    {write && <MenuItem icon={<ClipboardMore20Regular style={{ color: tone.clip }} />} onClick={openSpecial}>{t('Inhalte einfügen …')}</MenuItem>}
    <MenuDivider />
  </>
  const held = st.current.clip?.whole && (one || sel.whole === st.current.clip.whole) ? st.current.clip : null, heldN = held ? held.whole === 'row' ? held.cells.length : held.cells[0].length : 0
  const insertMenu = <>
    {held?.whole === 'row' && <MenuItem icon={<TableInsertRow20Regular style={{ color: tone.insert }} />} onClick={act(insertClip)}>{held.cut ? heldN === 1 ? t('Ausgeschnittene Zeile einfügen') : t('{n} ausgeschnittene Zeilen einfügen', { n: heldN }) : heldN === 1 ? t('Kopierte Zeile einfügen') : t('{n} kopierte Zeilen einfügen', { n: heldN })}</MenuItem>}
    {held?.whole === 'col' && <MenuItem icon={<TableInsertColumn20Regular style={{ color: tone.insert }} />} onClick={act(insertClip)}>{held.cut ? heldN === 1 ? t('Ausgeschnittene Spalte einfügen') : t('{n} ausgeschnittene Spalten einfügen', { n: heldN }) : heldN === 1 ? t('Kopierte Spalte einfügen') : t('{n} kopierte Spalten einfügen', { n: heldN })}</MenuItem>}
    {(one || sel.whole === 'row') && <MenuItem icon={<TableInsertRow20Regular style={{ color: tone.insert }} />} onClick={act(() => lines('ins', 'row'))}>{box.r1 === box.r2 ? t('Zeile darüber einfügen') : t('{n} Zeilen darüber einfügen', { n: box.r2 - box.r1 + 1 })}</MenuItem>}
    {(one || sel.whole === 'col') && <MenuItem icon={<TableInsertColumn20Regular style={{ color: tone.insert }} />} onClick={act(() => lines('ins', 'col'))}>{box.c1 === box.c2 ? t('Spalte links einfügen') : t('{n} Spalten links einfügen', { n: box.c2 - box.c1 + 1 })}</MenuItem>}
  </>
  const deleteMenu = <>
    {(one || sel.whole === 'row') && <MenuItem icon={<TableDeleteRow20Regular style={{ color: tone.remove }} />} onClick={act(() => lines('del', 'row'))}>{shownRows(hidden, box) === 1 ? t('Zeile löschen') : t('{n} Zeilen löschen', { n: shownRows(hidden, box) })}</MenuItem>}
    {(one || sel.whole === 'col') && <MenuItem icon={<TableDeleteColumn20Regular style={{ color: tone.remove }} />} onClick={act(() => lines('del', 'col'))}>{box.c1 === box.c2 ? t('Spalte löschen') : t('{n} Spalten löschen', { n: box.c2 - box.c1 + 1 })}</MenuItem>}
  </>
  const hideItems = (axis: 'row' | 'col') => {
    const n = axis === 'row' ? box.r2 - box.r1 + 1 : box.c2 - box.c1 + 1, back = unhidable(axis).reduce((x, [a, z]) => x + z - a + 1, 0)
    return <>
      <MenuItem icon={<EyeOff20Regular style={{ color: tone.insert }} />} onClick={act(() => hide(axis))}>{axis === 'row' ? n === 1 ? t('Zeile ausblenden') : t('{n} Zeilen ausblenden', { n }) : n === 1 ? t('Spalte ausblenden') : t('{n} Spalten ausblenden', { n })}</MenuItem>
      {back > 0 && <MenuItem icon={<Eye20Regular style={{ color: tone.insert }} />} onClick={act(() => unhide(axis))}>{axis === 'row' ? back === 1 ? t('Ausgeblendete Zeile einblenden') : t('{n} ausgeblendete Zeilen einblenden', { n: back }) : back === 1 ? t('Ausgeblendete Spalte einblenden') : t('{n} ausgeblendete Spalten einblenden', { n: back })}</MenuItem>}
    </>
  }

  const showAllItem = !frame && sheet.hidden && <MenuItem icon={<Eye20Regular style={{ color: tone.insert }} />} onClick={act(() => { const h = sheetNow().hidden ?? {}; do_([...(h.row ?? []).flatMap(([a, z]) => hideOps(sheetNow(), 'row', a, z, false)), ...(h.col ?? []).flatMap(([a, z]) => hideOps(sheetNow(), 'col', a, z, false))], { edge: null }) })}>{t('Alle Zeilen und Spalten einblenden')}</MenuItem>
  const noted = one ? commentsIn(box) : [], anyComment = table.sheets.some(x => !x.state && x.comments)
  const commentMenu = frame || !one ? null : <>
    {(write || commentAt(sel.a)) && <MenuItem icon={commentAt(sel.a) ? <Comment20Regular style={{ color: tone.number }} /> : <CommentAdd20Regular style={{ color: tone.number }} />} secondaryContent={mobile ? undefined : t('Umschalt+F2')} onClick={() => openTalk()}>{commentAt(sel.a) ? t('Kommentar öffnen') : t('Kommentar hinzufügen')}</MenuItem>}
    {write && noted.length > 0 && <MenuItem icon={<Delete20Regular style={{ color: tone.remove }} />} onClick={act(() => dropComments(noted))}>{noted.length === 1 ? t('Kommentar löschen') : t('{n} Kommentare löschen', { n: noted.length })}</MenuItem>}
    {anyComment && <MenuItem icon={<CommentMultiple20Regular style={{ color: tone.number }} />} onClick={() => setRemarks(true)}>{t('Alle Kommentare')}</MenuItem>}
  </>
  const lineMenu = <>{insertMenu}{deleteMenu}</>

  const sums = useMemo(() => {
    if (alone(box)) return null
    let n = 0, sum = 0, count = 0
    for (const k of shown_(filled(sheet, box))) { const v = vals.get(k); if (v == null || v === '') continue; count++; if (typeof v === 'number' && !isDay(sheet.cells[k]?.s?.nf)) { n++; sum += v } }
    return count ? { n, sum, count } : null
  }, [sheet, vals, hidden, box.r1, box.r2, box.c1, box.c2]) // eslint-disable-line react-hooks/exhaustive-deps
  const plain = (x: number) => show(Number(x.toPrecision(12)), look_.nf?.k === 'cur' || isPct(look_.nf) || isClock(look_.nf) ? look_.nf : undefined, lang)

  const own = edit && edit.sheet === sheet.id
  const a = own ? edit.pos : sel.a, am = merges.at(a.row, a.col), aw = (ex[(am?.c2 ?? a.col) + 1] ?? ex[a.col]) - ex[a.col], ah = geo.top((am?.r2 ?? a.row) + 1) - geo.top(a.row)
  const shown = edit ? edit.text : textOf(sel.a)
  const long = own ? Math.max(...edit.text.split('\n').map(l => measure(l, zoom, look_, frame?.font))) + 14 : 0, tall = own ? edit.text.split('\n').length : 1
  // Bezüge der Formel: derselbe Bezug bekommt überall dieselbe Farbe, mit und ohne $
  const home = edit ? table.sheets.find(x => x.id === edit.sheet) ?? sheet : sheet, seen = new Map<string, number>()
  const refs = shown[0] !== '=' ? [] : refSpans(shown.slice(1), lang).map(x => {
    const id = (x.ref.sheet ?? home.name).toLowerCase() + '!' + writeRef({ ...x.ref, sheet: null }).replace(/\$/g, '')
    if (!seen.has(id)) seen.set(id, seen.size)
    return { from: x.from + 1, to: x.to + 1, ref: x.ref as Ref, n: seen.get(id)! % REF_LIGHT.length }
  })
  const colored = (colors: string[]) => {
    const out: React.ReactNode[] = []; let i = 0
    for (const x of refs) { out.push(shown.slice(i, x.from), <span key={x.from} style={{ color: colors[x.n] }}>{shown.slice(x.from, x.to)}</span>); i = x.to }
    return [...out, shown.slice(i)]
  }
  const formula = shown[0] === '=' && shown.length > 1
  const early = own && formula ? preview(table, values, sheet.id, keyOf(a.row, a.col), fromLocal(shown.slice(1), lang)) : null
  // Was an der aktiven Zelle liegt, folgt in fixierten Zeilen und Spalten jedem Schritt beim Rollen
  const editBox = () => ({ left: px(a.col) + 1, top: py(a.row) + 1, width: Math.max(aw - 3, Math.min(long, Math.max(aw, ex[nCols] - px(a.col) - 4, 60))), height: Math.max(ah - 3, tall * lineHeight(zoom, look_)), lineHeight: lineHeight(zoom, look_) + 'px',
    paddingTop: tall > 1 ? 0 : Math.max(0, (ah - 3 - lineHeight(zoom, look_)) / 2), fontSize: sizePx(zoom, look_), fontFamily: family(look_, frame?.font), fontWeight: look_.b ? 700 : undefined, fontStyle: look_.i ? 'italic' : undefined })
  return { get ax() { return px(a.col) }, get ay() { return py(a.row) }, get editBox() { return editBox() }, table, sheet, write, zoom, sel, box, edit, used, vals, hints, hint, call, mark, markCaret, functionsClosed, insertFunction, view, onView, grid, cellRef, fxRef, fxUnder, touch, ctx, editMenu, insertMenu, deleteMenu, lineMenu, sums, plain, st, rh, hh, rw, nRows, nCols, ex, geo, a, own, aw, shown, refs, home, colored, formula, early, one,
    me, commentAt, newTalk, setTalk, openTalk, closeTalk, saveTalk, toggleDone, dropReply, dropComments, setRemarks, goComment, peekAt, holdPeek, screenArea, commentMenu, offR, offCols, snap, hideItems, showAllItem, hide, unhide, unhidable, look, set, range, apply: do_, showChange, reset, follow, others, begin, commit, cancel, typing, dropRef, syncFx, takeHint, reveal, select, goSheet, focusGrid, field, textOf, sheetNow, posAt, press, tap, through, pressHead, all, resize, fit, onContext, drag, dragFill, fillDown, dragRef, has,
    // [feature:tablelinks]
    frame, pics, checks, conds, copyButton, pasteButton, special, setSpecial, openSpecial, pasteSpecial, onCopy, onPaste, onKey, style: look_, toggle, act, restyle, scaleFont, clearFormat, clearContent, linked, unlink, hasLink, editLink, setLink, openLink, linkNote, linkMenu, decimals, autosum, pickPaint, lines, hidden, rowsUi, filtered, sortBy, openSort, toggleFilter, showAll, openFilter,
    // [feature:tablelinks:else]
    // frame, pics, checks, conds, copyButton, pasteButton, special, setSpecial, openSpecial, pasteSpecial, onCopy, onPaste, onKey, style: look_, toggle, act, restyle, scaleFont, clearFormat, clearContent, linked, unlink, openLink, linkNote, linkMenu, decimals, autosum, pickPaint, lines, hidden, rowsUi, filtered, sortBy, openSort, toggleFilter, showAll, openFilter,
    // [/feature:tablelinks]
    merges, alone, fr, fc, fh, fw, px, py, setMode, aim, split, applyMode, startTotal, startSplit, startGap, tapGap, tapTotal, gapOf, canSplit, totalFn, setTotalFn, fillSeries, swapSeries, fillPick, fillCount, fillSource, within, fitRow, askSize, autoSize, freeze, merge, unmerge, find, hits, setFind, openFind, closeFind, stepHit, replace, values, origin, locked, goName,
    startMove, // [feature:tablecellmove]
    tabs, // [feature:tableformat]
    flts, filterOn: () => !!hiding().length,
    openFormat, formUi, // [feature:cellformat]
    editDrawn,
    openChart, // [feature:tablecharts]
    openSmart, // [feature:tablesmartart]
    group, gutter, levels, og, // [feature:xlsxprint]
    outlined: outlineOn, // [feature:xlsxprint]
  }
}

/** Zellbezug und Eingabezeile */
export function TableFormulaBar({ g }: { g: GridControl }) {
  const s = useStyles(), mobile = useIsMobile(), dark = useIsDark(), tone = useTones()
  const { write, sel, box, sheet, edit, shown, formula, colored, fxRef, fxUnder, touch, commit, cancel, select, focusGrid, typing, syncFx, dropRef, textOf, set, st, onKey, sheetNow, markCaret, insertFunction } = g
  return (
      <div className={s.bar} onKeyDown={e => { if (e.target === fxRef.current) onKey(e) }}>
        {!(mobile && edit) && <Place key={sheet.id + boxName(box, sel.whole)} value={sel.whole === 'all' ? t('table|Alles') : boxName(box, sel.whole)} className={s.place} onGo={x => { commit(); select(x, x.a); focusGrid() }} onName={g.goName} onLeave={focusGrid} />}
        {/* Am Rechner immer da, damit das Feld beim Schreiben nicht springt */}
        {(edit || !mobile && write) && <>
          <Button appearance="subtle" icon={<Dismiss20Regular />} disabled={!edit} aria-label={t('Abbrechen')} title={t('Abbrechen')} onMouseDown={e => e.preventDefault()} onClick={cancel} />
          <Button appearance="subtle" icon={<Checkmark20Regular />} disabled={!edit} aria-label={t('Übernehmen')} title={t('Übernehmen')} onMouseDown={e => e.preventDefault()} onClick={() => { commit(); focusGrid() }} />
        </>}
        {write ? <FunctionPicker onOpen={markCaret} onPick={insertFunction} onClosed={g.functionsClosed}>
          <Button appearance="subtle" icon={<MathFormula20Regular style={{ color: tone.calc }} />} aria-label={t('Funktion einfügen')} title={t('Funktion einfügen')} onMouseDown={e => e.preventDefault()} />
        </FunctionPicker> : <MathFormula20Regular style={{ flexShrink: 0, color: tone.calc }} />}
        <div className={s.fx}><div className={s.fxBox}>
          {formula && <div ref={fxUnder} className={s.fxText} aria-hidden>{colored(dark ? REF_DARK : REF_LIGHT)}</div>}
          <input ref={fxRef} className={mergeClasses(s.fxText, formula && s.fxClear)} spellCheck={false} autoComplete="off" autoCapitalize="off" enterKeyHint="next" readOnly={!write} aria-label={t('Inhalt der Zelle')}
            value={shown.replace(/\n/g, '↵')} onChange={e => typing(e.target.value.replace(/↵/g, '\n'), e.target, true)} onScroll={syncFx} onSelect={e => { syncFx(); dropRef(e.currentTarget) }} onPointerDown={e => { touch.current = isTouch(e) }}
            onFocus={e0 => { const e = st.current.edit; if (!e && write && g.locked(st.current.sel.a)) e0.currentTarget.blur(); else if (!e && write) set({ edit: { sheet: sheetNow().id, pos: st.current.sel.a, text: textOf(st.current.sel.a), was: textOf(st.current.sel.a), bar: true, quick: false }, fill: null }); else if (e && !e.bar) set({ edit: { ...e, bar: true } }) }} />
          <FormulaOrigin g={g} />
        </div></div>
        <Button appearance="subtle" icon={<Search20Regular />} aria-label={t('Suchen und ersetzen')} title={t('Suchen und ersetzen')} onMouseDown={e => e.preventDefault()} onClick={() => g.find.open ? g.closeFind() : g.openFind()} />
      </div>
  )
}

/** Das Raster füllt seinen Rahmen aus (display: flex, Spalte). */
export function TableGrid({ g }: { g: GridControl }) {
  const s = useStyles(), mobile = useIsMobile(), tone = useTones()
  const { table, values, sheet, write, zoom, sel, box, edit, vals, frame, hints, hint, call, view, onView, grid, cellRef, touch, ctx, editMenu, lineMenu, st, hh, rh, rw, nRows, nCols, ex, geo, og, gutter, levels, a, own, ax, ay, refs, home, colored, formula, early, editBox, one, look, set, typing, dropRef, takeHint,
    // [feature:tablelinks]
    focusGrid, field, textOf, posAt, press, tap, through, pressHead, all, resize, fit, fitRow, onContext, drag, dragFill, fillDown, dragRef, has, select, copyButton, onCopy, onPaste, onKey, style: look_, act, clearFormat, clearContent, linked, unlink, hasLink, editLink, setLink, openLink, linkNote, linkMenu, begin, rowsUi, sortBy, openFilter, peekAt, commentMenu, commentAt, offR, offCols, hideItems, unhide,
    // [feature:tablelinks:else]
    // focusGrid, field, textOf, posAt, press, tap, through, pressHead, all, resize, fit, fitRow, onContext, drag, dragFill, fillDown, dragRef, has, select, copyButton, onCopy, onPaste, onKey, style: look_, act, clearFormat, clearContent, linked, unlink, openLink, linkNote, linkMenu, begin, rowsUi, sortBy, openFilter, peekAt, commentMenu, commentAt, offR, offCols, hideItems, unhide,
    // [/feature:tablelinks]
    merges, flts, alone, fr, fc, fh, fw, px, py, setMode, aim, split, applyMode, startTotal, startSplit, startGap, tapGap, tapTotal, gapOf, canSplit, totalFn, setTotalFn, fillSeries, swapSeries, fillPick, fillCount, fillSource, within, find, hits, setFind, closeFind, stepHit, replace, sums, others,
    startMove, // [feature:tablecellmove]
  } = g
  useEffect(() => { const el = grid.current; if (!el) return; look(); const ro = new ResizeObserver(look); ro.observe(el); return () => ro.disconnect() }, [look]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { touch.current = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches; focusGrid() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  // Gezeichnet wird in Bändern zu BAND Zeilen: was zu sehen ist sofort, darüber und darunter nach und nach ein Vorrat von etwa einer Fensterhöhe
  const win = useRef({ stick: undefined as string | undefined, b0: 0, b1: -1, c0: 0, c1: -1, top: 0, down: true, more: false, timer: 0, frame: 0 }).current, bandOf = (r: number) => Math.floor(r / BAND), yEnd = geo.top(nRows)
  const spans = () => {
    const stock = clamp(view.h, 400, 1200), last = nRows - 1, row = (y: number) => clamp(geo.rowAt(Math.max(0, y)), Math.min(fr, last), last)
    return { v0: bandOf(row(view.top + fh)), v1: bandOf(row(view.top + view.h)), s0: bandOf(row(view.top + fh - stock)), s1: bandOf(row(view.top + view.h + stock)), c0: Math.max(fc, colAt(view.left + fw, ex)), c1: Math.min(nCols - 1, colAt(view.left + view.w, ex) + 1) }
  }
  const now = spans()
  {
    const empty = (b: number) => geo.top(b * BAND) === geo.top((b + 1) * BAND), near = win.b0 <= now.v1 + 1 && win.b1 >= now.v0 - 1
    let b0 = near ? Math.max(now.s0, Math.min(now.v0, win.b0)) : now.v0, b1 = near ? Math.min(now.s1, Math.max(now.v1, win.b1)) : now.v1
    if (win.more) { if (b1 < now.s1 && (win.down || b0 <= now.s0)) do b1++; while (b1 < now.s1 && empty(b1)); else if (b0 > now.s0) do b0--; while (b0 > now.s0 && empty(b0)) }
    win.b0 = b0; win.b1 = b1
    const n = now.c1 - now.c0 + 1
    if (win.c0 > now.c0 || win.c1 < now.c1 || win.c0 < fc || win.c1 >= nCols || win.c1 - win.c0 > n * 3) { win.c0 = Math.max(fc, now.c0 - (n >> 2)); win.c1 = Math.min(nCols - 1, now.c1 + (n >> 2)) }
  }
  const r0 = Math.max(fr, win.b0 * BAND), r1 = Math.min(nRows - 1, win.b1 * BAND + BAND - 1), { c0, c1 } = win
  const touching = touch.current, { mode, after, edge, over, clip, fill } = st.current
  const fltOn = flts.filter(f => Object.keys(f.hide).length)
  const rect = (b: Box) => { const a = ex[Math.min(b.c1, nCols)], e = ex[Math.min(b.c2 + 1, nCols)]; return { left: a - (b.c1 ? 1 : 0), top: geo.top(b.r1) - (b.r1 ? 1 : 0), width: e - a + (b.c1 ? 1 : 0), height: geo.top(Math.min(b.r2 + 1, nRows)) - geo.top(b.r1) + (b.r1 ? 1 : 0) } }
  const single = alone(box), pics = g.pics, look_c = g.conds.view

  // ---------------- Vorschau der Handgriffe ----------------

  /** Blasse Werte in den Zielzellen; tip steht am Rand der Zelle tipAt */
  const ghost = new Map<string, { text: string; right: boolean; nf?: NumberFormat }>()
  let tip: { lines: string[]; bad?: boolean } | null = null, tipAt: Pos | null = null, tipBy: FillTo | null = null, goal: Box | null = null
  const ghostVals = (ops: Op[]) => { for (const o of ops) if (o.t === 'val') for (const [k, x] of Object.entries(o.c)) { const p = parseKey(k); if (x?.v !== undefined && (p.row >= r0 || p.row < fr) && p.row <= r1 && !offR.has(p.row) && !offCols.has(p.col)) { const nf = (ops.find(y => y.t === 'style' && y.c[k]?.nf) as Extract<Op, { t: 'style' }> | undefined)?.c[k]?.nf ?? sheet.cells[k]?.s?.nf; ghost.set(k, { text: show(x.v, nf, lang), right: typeof x.v === 'number' }) } } }
  const money = (x: number, nf?: NumberFormat) => show(x, nf ?? (Number.isInteger(x) ? undefined : { k: 'num' }), lang)
  if (fill) {
    const src = fillSource(), to = within(fill, src), options = fillChoices(sheet, src, to), pick: Pick | undefined = options[fillPick], far = to.axis === 'row' ? { row: to.dir > 0 ? to.box.r2 : to.box.r1, col: to.box.c1 } : { row: to.box.r1, col: to.dir > 0 ? to.box.c2 : to.box.c1 }
    // Nur so weit rechnen, wie etwas zu sehen ist, dazu die letzte Zelle für die Anzeige am Zeiger
    const near: FillTo = to.axis === 'col' ? to : { ...to, box: to.dir > 0 ? { ...to.box, r2: Math.min(to.box.r2, Math.max(to.box.r1, r1)) } : { ...to.box, r1: Math.max(to.box.r1, Math.min(to.box.r2, r0)) } }
    if (sizeOf(to.box) <= MAX_AT_ONCE) {
      ghostVals(fillOps(sheet, src, near, fillCount.current, pick))
      const line = to.axis === 'row' ? { ...src, c2: src.c1 } : { ...src, r2: src.r1 }, lastTo = to.axis === 'row' ? { ...to, box: { ...to.box, c2: to.box.c1 } } : { ...to, box: { ...to.box, r2: to.box.r1 } }, x = fillOps(sheet, line, lastTo, fillCount.current, pick).find(o => o.t === 'val') as Extract<Op, { t: 'val' }>, v = x?.c[keyOf(far.row, far.col)]?.v
      if (v !== undefined) tip = { lines: [show(v, sheet.cells[keyOf(src.r1, src.c1)]?.s?.nf, lang), ...(pick ? [seriesName(options[fillPick])] : []), ...(options.length > 1 && !touching ? [t('Tab: andere Reihe')] : [])] }
    }
    tipAt = far; tipBy = to
  } else if (mode?.k === 'total' && mode.to) {
    const r = totalAt(table, mode.from, { s: sheet.id, ...mode.to }, mode.fn), key = keyOf(mode.to.row, mode.to.col)
    tipAt = mode.to; goal = merges.at(mode.to.row, mode.to.col) ?? { r1: mode.to.row, r2: mode.to.row, c1: mode.to.col, c2: mode.to.col }
    if (r.ok) {
      const nf = (r.ops.find(o => o.t === 'style') as Extract<Op, { t: 'style' }> | undefined)?.c[key]?.nf ?? sheet.cells[key]?.s?.nf, v = preview(table, values, sheet.id, key, r.formula)
      ghost.set(key, { text: show(v, nf, lang), right: true }); tip = { lines: ['=' + toLocal(r.formula, lang), ...(r.replaces ? [t('Der Inhalt der Zelle wird ersetzt')] : [])] }
    } else tip = { bad: true, lines: [r.why === 'inside' ? t('Nicht möglich: Die Zelle gehört zur Auswahl') : r.why === 'circular' ? t('Nicht möglich: Die Auswahl rechnet mit dieser Zelle') : t('Nicht möglich')] }
  }
  const parts = mode?.k === 'split' ? split(mode) : null
  if (mode?.k === 'split') {
    const b = mode.drag ? mode.box : sel.whole || sel.a.row === mode.from.row && sel.a.col === mode.from.col && single ? null : box, nf = sheet.cells[keyOf(mode.from.row, mode.from.col)]?.s?.nf
    if (b) {
      goal = b; tipAt = { row: b.r2, col: b.c2 }
      if (parts) { ghostVals(parts.ops); tip = { lines: [(parts.n === 1 ? t('1 Zelle') : t('{n} Zellen', { n: parts.n })) + ' · ' + t('je {amount}', { amount: money(parts.each, nf) }), ...(parts.last !== parts.each ? [t('letzte {amount}', { amount: money(parts.last, nf) })] : []), ...(parts.replaces ? [parts.replaces === 1 ? t('1 gefüllte Zelle wird ersetzt') : t('{n} gefüllte Zellen werden ersetzt', { n: parts.replaces })] : [])] } }
      else tip = { bad: true, lines: [t('Möglich ist eine Zeile oder eine Spalte ohne die Zelle mit dem Betrag')] }
    }
  }
  // [feature:tablecellmove]
  const moving = st.current.moving
  if (moving) { goal = moving.box; tipAt = { row: moving.box.r2, col: moving.box.c2 }; tip = { lines: [moving.copy ? t('Kopieren nach {place}', { place: boxName(moving.box) }) : t('Verschieben nach {place}', { place: boxName(moving.box) }), ...(moving.copy || touching ? [] : [t('Strg: kopieren')])] } }
  // [/feature:tablecellmove]
  // [feature:tableformat]
  const { sizing } = g.tabs, look_t = g.tabs.view
  if (sizing) { goal = sizing.box; tipAt = { row: sizing.box.r2, col: sizing.box.c2 }; tip = { lines: [boxName(sizing.box)], ...(sizing.bad ? { bad: true } : {}) } }
  // [/feature:tableformat]
  const gap = mode?.k === 'gap' ? { ...mode, ...gapOf(mode) } : null
  const found = useMemo(() => find.open ? hits.filter(h => h.s === sheet.id).map(h => ({ key: h.key, ...parseKey(h.key) })) : [], [find.open, hits, sheet.id])

  // ---------------- Zellen zeichnen ----------------

  // Fertige Bänder bleiben, solange sich am Blatt nichts ändert: Beim Rollen kommt so nur dazu, was neu ins Bild rückt
  const drawn = useRef<{ by: unknown[]; bands: Map<string, Band> }>({ by: [], bands: new Map() }).current
  // [feature:tableformat]
  { const by: unknown[] = [sheet, vals, ex, geo, nCols, zoom, offR, offCols, merges, !!frame, frame?.font, rh, look_c, look_t, flts]
    if (by.length !== drawn.by.length || by.some((x, i) => x !== drawn.by[i])) { drawn.by = by; drawn.bands.clear() } }
  // [feature:tableformat:else]
  // { const by = [sheet, vals, ex, geo, nCols, zoom, offR, offCols, merges, !!frame, frame?.font, rh, look_c]; if (by.length !== drawn.by.length || by.some((x, i) => x !== drawn.by[i])) { drawn.by = by; drawn.bands.clear() } }
  // [/feature:tableformat]

  const cellAt = ({ marks, fills, borders, texts, extras }: Sketch, r: number, c: number) => {
    // [feature:tableformat]
    const key = keyOf(r, c), cond = look_c?.at(r, c), tl = look_t?.at(r, c), cell: Cell | undefined = sheet.cells[key] ?? (vals.has(key) || cond || tl ? BLANK : undefined), m = merges.list.length ? merges.at(r, c) : null, first = !m || m.r1 === r && m.c1 === c
    // [feature:tableformat:else]
    // const key = keyOf(r, c), cond = look_c?.at(r, c), cell: Cell | undefined = sheet.cells[key] ?? (vals.has(key) || cond ? BLANK : undefined), m = merges.list.length ? merges.at(r, c) : null, first = !m || m.r1 === r && m.c1 === c
    // [/feature:tableformat]
    // [feature:tableformat]
    const y = geo.top(r), x = ex[c], h = m && first ? geo.top(m.r2 + 1) - y : geo.height(r), w = (m && first ? ex[Math.min(m.c2 + 1, nCols)] : ex[c + 1]) - x, base = withTable(tl, cell?.s), style = cond?.s ? { ...base, ...cond.s } as Style : base
    // [feature:tableformat:else]
    // const y = geo.top(r), x = ex[c], h = m && first ? geo.top(m.r2 + 1) - y : geo.height(r), w = (m && first ? ex[Math.min(m.c2 + 1, nCols)] : ex[c + 1]) - x, style = cond?.s ? { ...cell?.s, ...cond.s } as Style : cell?.s
    // [/feature:tableformat]
    if (m && first && !style?.bg) fills.push(<div key={key + 'm'} className={s.fill} style={{ left: x, top: y, width: w - 1, height: h - 1, background: '#fff' }} />)
    if (first && w > 0 && h > 0 && (cell?.l || !frame && sheet.comments?.[key])) extras.push({ key, r, c, x, y, w, h, m: !!m })
    if (!cell) return
    if (style?.bg && first) fills.push(<div key={key} className={s.fill} style={{ left: x - (c ? 1 : 0), top: y - (r ? 1 : 0), width: w + (c ? 1 : 0), height: h + (r ? 1 : 0), background: style.bg }} />)
    if (style?.bt || style?.br || style?.bb || style?.bl) {
      // Im Inneren eines Verbunds keine Linien
      const x2 = ex[c + 1], y2 = geo.top(r + 1), hc = geo.height(r), wc = x2 - x
      // [feature:cellformat]
      const line = (k: string, n: Line, across: boolean, at_: number, color?: string) => { const width = lineWidth(n); borders.push(<div key={key + k} data-line={n} className={s.fill} style={{ background: lineFill(n, color, across), ...(across ? { left: x - 1, width: wc + 1, top: at_ - (width > 1 ? 1 : 0), height: width } : { top: y - 1, height: hc + 1, left: at_ - (width > 1 ? 1 : 0), width }) }} />) }
      if (style.bt && (!m || m.r1 === r)) line('t', style.bt, true, Math.max(0, y - 1), style.btc); if (style.bb && (!m || m.r2 === r)) line('b', style.bb, true, y2 - 1, style.bbc)
      if (style.bl && (!m || m.c1 === c)) line('l', style.bl, false, Math.max(0, x - 1), style.blc); if (style.br && (!m || m.c2 === c)) line('r', style.br, false, x2 - 1, style.brc)
      // [feature:cellformat:else]
      // const line = (k: string, width: number, across: boolean, at_: number) => borders.push(<div key={key + k} className={s.fill} style={{ background: '#1b1b1b', ...(across ? { left: x - 1, width: wc + 1, top: at_ - (width > 1 ? 1 : 0), height: width } : { top: y - 1, height: hc + 1, left: at_ - (width > 1 ? 1 : 0), width }) }} />)
      // if (style.bt && (!m || m.r1 === r)) line('t', style.bt, true, Math.max(0, y - 1)); if (style.bb && (!m || m.r2 === r)) line('b', style.bb, true, y2 - 1)
      // if (style.bl && (!m || m.c1 === c)) line('l', style.bl, false, Math.max(0, x - 1)); if (style.br && (!m || m.c2 === c)) line('r', style.br, false, x2 - 1)
      // [/feature:cellformat]
    }
    // Linien der Tabelle liegen unter den eigenen der Zellen
    if (tl?.e) borders.unshift(...tableEdges(key, tl.e, style, { x, y, x2: ex[c + 1], y2: geo.top(r + 1) }, s.fill, m, r, c)) // [feature:tableformat]
    if (!first) return
    if ((style?.dd || style?.du) && w > 0 && h > 0) borders.push(<svg key={key + 'd'} className={s.fill} aria-hidden style={{ left: x, top: y }} width={w - 1} height={h - 1}>{diagonals(style).map((l, i) => <line key={i} {...l} />)}</svg>) // [feature:cellformat]
    const v = vals.get(key)
    // Fester Wert statt einer Formel, die sich nicht berechnen lässt: Ecke markiert, Formel beim Überfahren
    if (cell.x && w > 0 && h > 0) texts.push(<div key={key + 'x'} data-source="" title={sourceText(cell.x, lang)} className={s.source} style={{ left: x, top: y, width: w - 1, height: h - 1 }} />)
    const mark = cond ? condMarks(cond, { key, x, y, w, h, zoom, al: style?.al && sideOf(style, vals.get(key)), va: style?.va }, s.fill, fills, texts) : 0
    if (v == null || v === '' || ghost.has(key) || cond?.bare) return
    const head = flts.some(f => r === f.head && c >= f.c1 && c <= f.c2), btn = head ? filterSize(h, w, zoom) : 0
    if (turnOf(style)) {
      // Der Knopf des Filters steht darunter
      const room = h - 1 - (h > 3 * btn && btn ? btn + 4 : 0), b = turnedBlock(show(v, style!.nf, lang), zoom, style!, frame?.font, sheet.rows?.[r] || m ? room - 6 * zoom : null)
      const al_ = sideOf(style, v), va_ = style!.va ?? 'bottom', at_ = placeTurned({ w: w - 1, h: room }, b.w, b.h, b.rot, al_, va_, Math.round((3 + (style!.ind ?? 0) * INDENT) * zoom)), look = {
        lineHeight: b.lh + 'px', fontSize: glyphPx(zoom, style), fontFamily: family(style, frame?.font), color: isError(v) ? '#C4314B' : formatColor(v, style!.nf) ?? style!.c, fontWeight: style!.b ? 700 : undefined, fontStyle: style!.i ? 'italic' : undefined, textDecoration: decoration(style) }
      let body: React.ReactNode = b.lines.join('\n')
      // Schräger Text darf seitlich über die Zelle hinausragen, senkrechter nicht
      texts.push(<div key={key} data-turn={b.rot} className={s.fill} style={{ left: x, top: y, width: w - 1, height: room, clipPath: b.cols || Math.abs(b.rot) === 90 ? 'inset(0)' : 'inset(0 -2000px)' }}>
        {b.cols ? <div style={{ position: 'absolute', ...at_, width: b.w, height: b.h, display: 'flex', whiteSpace: 'pre', textAlign: 'center', alignItems: va_ === 'top' ? 'flex-start' : va_ === 'middle' ? 'center' : 'flex-end', ...look }}>{b.lines.map((l, i) => <div key={i} style={{ width: b.cols![i] }}>{l}</div>)}</div>
          : <div style={{ position: 'absolute', ...at_, width: b.w, height: b.h, transform: `rotate(${-b.rot}deg)`, whiteSpace: 'pre', fontVariantNumeric: 'tabular-nums', textAlign: turnedAlign(b.rot, al_, va_), ...look,
          }}>{body}</div>}
      </div>)
      return
    }
    const full = show(v, style?.nf, lang), al = sideOf(style, v)
    let cutHead = false
    // Überschriften enden vor dem Filterknopf und ragen nicht in die Nachbarzelle
    cutHead = head && g.tabs.on && !style?.wrap // [feature:tableformat]
    const ind = Math.round((style?.ind ?? 0) * INDENT * zoom) + (mark && al !== 'right' ? mark + 3 : 0), free = head && (cutHead || al !== 'left') && btn + 8 <= w && !(h > 2.5 * btn && style?.va) ? btn + 4 : 0
    let text = full.split('\n')[0], width = w, left = x, rows = 1, z = zoom
    if (style?.fit && !wraps(style)) { const need = measure(text, zoom, style, frame?.font) + 7 * zoom, room = w - 2 - ind - free; if (need > room) z = zoom * Math.max(.2, room / need * .98) }
    const lh = lineHeight(z, style)
    if (typeof v !== 'string') { if (!isError(v) && measure(text, z, style, frame?.font) > w - 5 - ind) text = '#'.repeat(Math.max(1, Math.floor((w - 6) / measure('#', zoom, style, frame?.font)))) }
    else if (wraps(style)) { const l = wrapped(full, w - 7 * zoom - ind, zoom, style, frame?.font); text = l.join('\n'); rows = l.length }
    else if (al === 'left' && !m && !style?.fit && !cutHead) {
      // Langer Text ragt in leere Nachbarzellen und überdeckt deren Linien
      let need = measure(text, zoom, style, frame?.font) + 8 + ind
      // [feature:tableformat]
      for (let n = c + 1; width < need && n < nCols && !has(r, n) && !(merges.list.length && merges.at(r, n)); n++) { if (!sheet.cells[keyOf(r, n)]?.s && !style?.bg && !look_c?.at(r, n)?.s && !look_t?.at(r, n)?.bg) fills.push(<div key={key + n} className={s.fill} style={{ left: ex[n] - 1, width: 1, top: y, height: h - 1, background: '#fff' }} />); width = ex[n + 1] - x }
      // [feature:tableformat:else]
      // for (let n = c + 1; width < need && n < nCols && !has(r, n) && !(merges.list.length && merges.at(r, n)); n++) { if (!sheet.cells[keyOf(r, n)]?.s && !style?.bg && !look_c?.at(r, n)?.s) fills.push(<div key={key + n} className={s.fill} style={{ left: ex[n] - 1, width: 1, top: y, height: h - 1, background: '#fff' }} />); width = ex[n + 1] - x }
      // [/feature:tableformat]
    }
    const tall = rows * lh, gap = dropPx(z, style) + (style?.va === 'top' ? 1 : style?.va === 'middle' ? (h - 1 - tall) / 2 : h - 2 - tall - Math.max(0, (rh - lh) / 2 - 2))
    texts.push(<div key={key} className={s.text} style={{
      // [feature:tablelinks]
      left, top: y, width: width - free, height: h - 1, lineHeight: lh + 'px', fontSize: glyphPx(z, style), fontFamily: family(style, frame?.font), textAlign: al, color: isError(v) ? '#C4314B' : formatColor(v, style?.nf) ?? style?.c ?? (cell.u ? '#0563C1' : undefined),
      // [feature:tablelinks:else]
      // left, top: y, width: width - free, height: h - 1, lineHeight: lh + 'px', fontSize: glyphPx(z, style), fontFamily: family(style, frame?.font), textAlign: al, color: isError(v) ? '#C4314B' : formatColor(v, style?.nf) ?? style?.c,
      // [/feature:tablelinks]
      padding: `${Math.max(0, Math.round(gap))}px ${Math.round(4 * zoom) + (al === 'right' ? ind : 0)}px 0 ${Math.round(3 * zoom) + (al === 'left' ? ind : 0)}px`, fontWeight: style?.b ? 700 : undefined, fontStyle: style?.i ? 'italic' : undefined,
      // [feature:tablelinks]
      textDecoration: decoration(style, !!cell.u),
      // [feature:tablelinks:else]
      // textDecoration: decoration(style),
      // [/feature:tablelinks]
    }}>
      {/* [feature:cellformat] */}
      {style?.al === 'justify' || style?.al === 'dist' || style?.ud ? <Inner text={text} full={typeof v === 'string' ? full : text} st={style} link={style?.u || !!cell.u} split={x => typeof v === 'string' ? wrapped(x, w - 7 * zoom - ind, zoom, style, frame?.font) : [x]} /> : text}
      {/* [feature:cellformat:else] */}
      {/* {text} */}
      {/* [/feature:cellformat] */}
    </div>)
  }
  /** Einige Spalten links vom Ausschnitt mitzeichnen: Deren Text kann hineinragen */
  const from = (c0: number) => Math.max(0, c0 - 6)
  const bandAt = (r0: number, r1: number, c0: number, c1: number): Band => {
    const name = [r0, r1, c0, c1].join(), busy = ghost.size > 0 && [...ghost.keys()].some(k => { const p = parseKey(k); return p.row >= r0 && p.row <= r1 }), old = busy ? undefined : drawn.bands.get(name)
    if (old) { drawn.bands.delete(name); drawn.bands.set(name, old); return old }
    const o = sketch(), top = geo.top(r0), end = geo.top(r1 + 1)
    for (let r = r0; r <= r1; r++) if (!offR.has(r)) o.marks.push(<div key={'r' + r} className={s.line} style={{ left: ex[c0], width: ex[c1 + 1] - ex[c0], top: geo.top(r + 1) - 1, height: 1 }} />)
    for (let c = c0; c <= c1; c++) if (!offCols.has(c)) o.marks.push(<div key={'c' + c} className={s.line} style={{ top, height: end - top, left: ex[c + 1] - 1, width: 1 }} />)
    for (let r = r0; r <= r1; r++) if (!offR.has(r)) for (let c = from(c0); c <= c1; c++) if (!offCols.has(c)) cellAt(o, r, c)
    const layer = (x: JSX.Element[]) => <div key={bandOf(r0)} className={s.band}>{x}</div>, x: Band = { marks: layer(o.marks), fills: layer(o.fills), borders: layer(o.borders), texts: layer(o.texts), extras: o.extras }
    if (!busy) { drawn.bands.set(name, x); if (drawn.bands.size > 80) drawn.bands.delete(drawn.bands.keys().next().value!) }
    return x
  }
  /** Ein Ausschnitt des Blatts in Blattkoordinaten; fixierte Zeilen und Spalten sind eigene Ausschnitte */
  const paint = (r0: number, r1: number, c0: number, c1: number) => {
    if (r1 < r0 || c1 < c0) return null
    const bands: Band[] = [], over = sketch(), links: JSX.Element[] = [], buttons: JSX.Element[] = []
    for (let r = r0; r <= r1; r = (bandOf(r) + 1) * BAND) { const end = Math.min(r1, (bandOf(r) + 1) * BAND - 1); if (geo.top(end + 1) > geo.top(r)) bands.push(bandAt(r, end, c0, c1)) }
    // Verbundene Zellen, die außerhalb beginnen und hereinreichen
    for (const m of merges.list) if ((m.r1 < r0 || m.c1 < from(c0) || offR.has(m.r1) || offCols.has(m.c1)) && m.r1 <= r1 && m.r2 >= r0 && m.c1 <= c1 && m.c2 >= c0) cellAt(over, m.r1, m.c1)
    for (const { key, c, x, y, w, h, m,
    } of [...bands.flatMap(b => b.extras), ...over.extras]) if (c >= c0 || m) {
      const note = !frame && sheet.comments?.[key], cell = sheet.cells[key]
      if (note) links.push(<CommentMark key={key + 'c'} x={x + w} y={y} zoom={zoom} done={note.done} />)
      if (!cell?.l) continue
      // Auf der freien Seite der Zelle: links neben Zahlen, sonst rechts
      const l = cell.l, v = vals.get(key), hint = linkNote?.(cell), size = Math.round(14 * Math.max(1, zoom)), left = (cell.s?.al ?? (typeof v === 'number' ? 'right' : 'left')) === 'right', label = [l.name || t('Verknüpfung'), l.mode === 'fixed' ? l.at ? t('Stand {at}', { at: new Date(l.at).toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB') }) : t('Bestimmter Stand') : t('Aktueller Wert'), hint?.text].filter(Boolean).join(' · ')
      links.push(<button key={key} type="button" tabIndex={-1} className={mergeClasses(s.link, touching && s.linkTouch)} style={{ left: left ? x + 2 : x + w - size - 3, top: y + (h - 1 - size) / 2, width: size, height: size, ...(hint ? { color: hint.tone } : {}) }} title={label} aria-label={label}
        onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); openLink?.(l) }}><Link16Regular style={{ width: '100%', height: '100%' }} /></button>)
    }
    const finds = found.flatMap(({ key, row, col }) => {
      if (row < r0 || row > r1 || col < c0 || col > c1 || offR.has(row) || offCols.has(col)) return []
      const m = merges.at(row, col), b = m && m.r1 === row && m.c1 === col ? m : { r2: row, c2: col }, left = ex[col], top = geo.top(row)
      return [<div key={key + 'f'} className={s.fill} style={{ left, top, width: ex[Math.min(b.c2 + 1, nCols)] - left - 1, height: geo.top(b.r2 + 1) - top - 1, zIndex: 1, boxShadow: 'inset 0 0 0 2px #F2B705', background: 'rgba(255, 214, 10, .28)' }} />]
    })
    for (const f of flts) if (f.head >= r0 && f.head <= r1) for (let c = Math.max(c0, f.c1); c <= Math.min(c1, f.c2); c++) {
      const on = !!f.hide[c], h = geo.height(f.head), size = filterSize(h, ex[c + 1] - ex[c], zoom), label = on ? t('Filter aktiv: Spalte {name}', { name: colName(c) }) : t('Filter: Spalte {name}', { name: colName(c) })
      // In schmalen Spalten nur mit hoher Überschrift: dort steht der Knopf unter dem Text
      const low = h > 2.5 * size
      if (size < 12 || !low && ex[c + 1] - ex[c] < size + 8) continue
      buttons.push(<button key={f.head + '-' + c} type="button" tabIndex={-1} data-filter={c} data-head={f.head} disabled={!write} className={mergeClasses(s.filter, on && s.filterOn, touching && s.linkTouch)} style={{ left: ex[c + 1] - size - 4, top: geo.top(f.head) + (low ? h - size - 5 : (h - 1 - size) / 2), width: size, height: size }} title={label} aria-label={label}
        onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); openFilter(f.head, c, e.currentTarget) }}>{on ? <Filter16Filled /> : <ChevronDown16Regular />}</button>)
    }
    const ghosts = [...ghost].flatMap(([k, x]) => {
      const p = parseKey(k), st_ = sheet.cells[k]?.s
      if (p.row < r0 || p.row > r1 || p.col < c0 || p.col > c1) return []
      const m = merges.at(p.row, p.col), top = geo.top(p.row), h = (m ? geo.top(m.r2 + 1) : geo.top(p.row + 1)) - top, w = (m ? ex[m.c2 + 1] : ex[p.col + 1]) - ex[p.col]
      return [<div key={k} data-ghost={k} className={mergeClasses(s.text, s.ghost)} style={{ left: ex[p.col], top, width: w - 1, height: h - 1, lineHeight: h - 1 + 'px', fontSize: sizePx(zoom, st_), textAlign: x.right ? 'right' : 'left', padding: `0 ${Math.round(4 * zoom)}px 0 ${Math.round(3 * zoom)}px` }}>{x.text}</div>]
    })
    const pane = (r: number, c: number) => r >= r0 && r <= Math.max(r1, r0) && c >= c0 && c <= c1
    return <>
      {bands.map(b => b.marks)}{finds}{over.marks}{bands.map(b => b.fills)}{over.fills}{bands.map(b => b.borders)}{over.borders}{bands.map(b => b.texts)}{over.texts}{links}{buttons}
      {frame?.hidden.map(c => c >= c0 && c <= c1 && r0 < frame.rows && <div key={'p' + c} className={s.fill} style={{ left: ex[c], width: ex[c + 1] - ex[c], top: geo.top(r0), height: geo.top(Math.min(r1 + 1, frame.rows)) - geo.top(r0), background: 'rgba(199,147,0,.12)' }} />)}
      {/* Was nicht zum Dokument gehört, ist abgedunkelt */}
      {frame && c1 >= frame.cols && <div className={s.fill} style={{ left: ex[Math.max(c0, frame.cols)], width: ex[c1 + 1] - ex[Math.max(c0, frame.cols)], top: geo.top(r0), height: geo.top(r1 + 1) - geo.top(r0), background: 'rgba(96,94,92,.12)' }} />}
      {frame && r1 >= frame.rows && c0 < frame.cols && <div className={s.fill} style={{ left: ex[c0], width: ex[Math.min(c1 + 1, frame.cols)] - ex[c0], top: geo.top(Math.max(r0, frame.rows)), height: geo.top(r1 + 1) - geo.top(Math.max(r0, frame.rows)), background: 'rgba(96,94,92,.12)' }} />}
      {!frame && printOn('officeprint') && printOn('xlsxprint') && <BreakLines sheet={sheet} r0={r0} r1={r1} c0={c0} c1={c1} x={c => ex[c]} y={geo.top} />} {/* [feature:officeprint] */}
      {!single && <div className={s.shade} style={rect(box)} />}
      {others.map(o => o.box && o.sheet === sheet.id && <div key={o.id} data-other={o.name} className={s.other} style={{ ...rect(merges.grow(o.box)), borderColor: o.color, ...(sizeOf(o.box) > 1 ? { backgroundColor: o.color + '14' } : {}) }} />)}
      <div className={s.sel} style={rect(box)} />
      {write && !edit && !mode && !pics.id && !sel.whole && !touching && featureOn('tablecellmove') && (r => [{ left: r.left - 4, top: r.top - 4, width: r.width + 8, height: 8 }, { left: r.left - 4, top: r.top + r.height - 4, width: Math.max(0, r.width - 4), height: 8 }, { left: r.left - 4, top: r.top + 4, width: 8, height: Math.max(0, r.height - 8) }, { left: r.left + r.width - 4, top: r.top + 4, width: 8, height: Math.max(0, r.height - 12) }].map((x, i) => <div key={'mv' + i} data-move="" className={s.mover} style={x} onPointerDown={startMove} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} />))(rect(box))} {/* [feature:tablecellmove] */}
      {!single && <div className={s.sel} style={{ ...rect(merges.at(a.row, a.col) ?? { r1: a.row, c1: a.col, r2: a.row, c2: a.col }), borderWidth: 1 }} />}
      {clip && clip.sheet === sheet.id && <div className={s.cut} style={rect(clip.box)} />}
      {mode && mode.k !== 'gap' && mode.from.s === sheet.id && (mode.k === 'total' ? mode.from.boxes : [{ r1: mode.from.row, r2: mode.from.row, c1: mode.from.col, c2: mode.from.col }]).map((b, i) => <div key={i} className={s.dashed} style={rect(b)} />)}
      {ghosts}
      {fill && <div className={s.dashed} style={rect(fill.box)} />}
      {goal && <div className={mergeClasses(s.goal, tip?.bad && s.goalBad)} style={rect(goal)} />}
      {edit && refs.map((x, i) => {
        if ((x.ref.sheet ?? home.name).toLowerCase() !== sheet.name.toLowerCase()) return null
        const b = boxOf(x.ref, MAX_ROWS - 1), p = rect(b), color = REF_LIGHT[x.n]
        return <div key={i} className={s.refBox} style={{ ...p, border: `2px dashed ${color}`, backgroundColor: color + '26' }}>
          {x.ref.a.row != null && [[0, 0], [0, 1], [1, 0], [1, 1]].map(([dx, dy]) => <div key={dx + '' + dy} className={mergeClasses(s.refDot, touching && s.refDotTouch)} style={{ background: color, [dx ? 'right' : 'left']: -3, [dy ? 'bottom' : 'top']: -3, cursor: dx === dy ? 'nwse-resize' : 'nesw-resize' }}
            onPointerDown={e => dragRef(i, b, !!dx, !!dy, e)} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} />)}
        </div>
      })}
      {!frame && <CheckLayer g={g} r0={r0} r1={r1} c0={c0} c1={c1} rect={rect} />}
      {!frame && <PicLayer g={g} r0={r0} r1={r1} c0={c0} c1={c1} through={!!mode || edit?.text[0] === '='} />}
      {/* [feature:tableformat] */}
      {!fill && !pics.id && <TableGrips g={g} r0={r0} r1={r1} c0={c0} c1={c1} />}
      {/* [/feature:tableformat] */}
      {write && !edit && !mode && !pics.id && sel.whole !== 'all' && (sel.whole === 'row' ? pane(box.r2, c0) && c0 >= fc : sel.whole === 'col' ? pane(r0, box.c2) && r0 >= fr : pane(box.r2, box.c2)) && (() => {
        const r = rect(box), half = touching ? 14 : 5, x = sel.whole === 'row' ? view.left + fw + (touching ? 24 : 14) : touching ? r.left + r.width / 2 : r.left + r.width - 1, y = sel.whole === 'col' ? view.top + fh + 14 : r.top + r.height - 1
        return <div data-fill="" className={mergeClasses(s.filler, touching && s.fillerTouch)} style={{ left: Math.max(0, x - half), top: y - (touching ? 4 : half) }} title={t('Ausfüllen: ziehen oder doppelklicken')} onPointerDown={e => { if (e.button === 0) dragFill(e) }} onClick={through} onDoubleClick={e => { e.stopPropagation(); fillDown() }} />
      })()}
      {touching && one && !edit && !mode && !pics.id && (['start', 'end'] as const).map(end => {
        const r = rect(box), p = end === 'start' ? { left: Math.max(-8, r.left - 16), top: Math.max(-8, r.top - 16) } : { left: r.left + r.width - 16, top: r.top + r.height - 16 }
        return !(end === 'start' && single) && (end === 'start' ? pane(box.r1, box.c1) : pane(box.r2, box.c2)) && <div key={end} className={s.knob} style={p} onClick={through} onPointerDown={e => {
          e.stopPropagation()
          const fix = end === 'start' ? { row: box.r2, col: box.c2 } : { row: box.r1, col: box.c1 }
          drag(f => select({ a: fix, f }, null))
        }} />
      })}
    </>
  }

  // ---------------- Köpfe ----------------

  const headFont = 12 * Math.max(1, zoom)
  /** Plus zum Einfügen. Spalten: neben der Kante, ein Strich zeigt die Stelle; die Kante selbst gehört über ihre ganze Höhe der Breite (ziehen,
   *  doppelklicken). Hinter der letzten Spalte links von der Kante. Zeilen: auf der Kante am äußeren Rand, rechts davon die Höhe. */
  const plus = (axis: 'row' | 'col', at_: number) => <div key="plus" data-plus="" className={s.plus} style={axis === 'row' ? { left: 1 + og.r, top: geo.top(at_) - 8 }  : { top: og.c + (hh - og.c - 16) / 2, left: at_ < nCols ? ex[at_] + 8 : ex[at_] - 25 }} title={axis === 'row' ? t('Zeilen einfügen: klicken oder ziehen') : t('Spalten einfügen: klicken oder ziehen')}
    onPointerDown={e => { if (e.button === 0) startGap(axis, at_, e) }} onClick={e => tapGap(axis, at_, e)} onDoubleClick={e => e.stopPropagation()}><Add16Filled />{axis === 'col' && <span className={s.plusLine} style={{ top: -(og.c + (hh - og.c - 16) / 2), height: hh, left: at_ < nCols ? -9 : 24 }} />}</div>
  const hover = (axis: 'row' | 'col', i: number, e: React.PointerEvent) => {
    if (!write || isTouch(e) || e.buttons || st.current.edit) return
    const r = e.currentTarget.getBoundingClientRect(), later = axis === 'row' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2, at_ = i + (later ? 1 : 0)
    if (edge?.axis !== axis || edge.at !== at_) set({ edge: { axis, at: at_ } })
  }
  // [feature:tableformat]
  /** Tabelle der aktiven Zelle, deren Überschriften nach oben hinausgerollt sind: Sie stehen dann in den Spaltenköpfen */
  const stuck = () => { const x = g.tabs.now, y = view.top + fh; return x && x.head >= fr && !offR.has(x.head) && geo.top(x.head + 1) <= y && geo.top(x.r2 + 1) > y ? x : null }
  const stick = stuck(); win.stick = stick?.name
  // [/feature:tableformat]
  // [feature:tableformat]
  const stuckHead = (c: number, x: NonNullable<ReturnType<typeof stuck>>) => {
    const name = show(vals.get(keyOf(x.head, c)), undefined, lang), f = flts.find(y => y.tab === x.name), on = !!f?.hide[c], wide = ex[c + 1] - ex[c] > 40
    return <span className={s.stuck} title={`${name} (${colName(c)})`}><span className={s.stuckText}>{name}</span>{f && wide && <button type="button" tabIndex={-1} disabled={!write} className={mergeClasses(s.stuckBtn, on && s.stuckOn)} aria-label={on ? t('Filter aktiv: Spalte {name}', { name }) : t('Filter: Spalte {name}', { name })} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); openFilter(x.head, c, e.currentTarget) }}>{on ? <Filter16Filled /> : <ChevronDown16Regular />}</button>}</span>
  }
  // [/feature:tableformat]
  const colHeads = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).filter(c => !offCols.has(c)).map(c => {
    const inSel = c >= box.c1 && c <= box.c2, full = inSel && (sel.whole === 'col' || sel.whole === 'all'), grip = touching ? full : true, priv = frame?.hidden.includes(c)
    return <div key={c} className={mergeClasses(s.head, inSel && s.headOn, full && s.headAll)} title={priv ? frame!.hint : undefined} style={{ left: ex[c], width: ex[c + 1] - ex[c], height: hh - og.c, top: og.c, ...(priv ? { boxShadow: 'inset 0 3px #c79300' } : {}) }} onPointerMove={e => hover('col', c, e)}
      onPointerDown={e => { if (!isTouch(e) && e.button === 0) pressHead('col', c, e.shiftKey, true) }} onClick={() => touch.current && pressHead('col', c, false, false)} onContextMenu={e => onContext(e, { axis: 'col', i: c })}>
      {/* [feature:tableformat] */}
      {stick && c >= stick.box.c1 && c <= stick.box.c2 ? stuckHead(c, stick) : colName(c)}{priv && <EyeOff16Regular style={{ marginLeft: 4, flexShrink: 0 }} />}
      {/* [feature:tableformat:else] */}
      {/* {colName(c)}{priv && <EyeOff16Regular style={{ marginLeft: 4, flexShrink: 0 }} />} */}
      {/* [/feature:tableformat] */}
      {write && grip && <div data-size="" className={s.sizer} style={touching ? { right: -2, width: 26, borderRight: `4px solid ${tokens.colorNeutralForegroundOnBrand}` } : { right: -5, width: 11 }} onPointerDown={e => resize('col', c, e)} onClick={e => e.stopPropagation()} onDoubleClick={e => { e.stopPropagation(); fit(c) }} />}
    </div>
  })
  const rowHeads = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).filter(r => !offR.has(r)).map(r => {
    const inSel = r >= box.r1 && r <= box.r2, full = inSel && (sel.whole === 'row' || sel.whole === 'all'), grip = touching ? full && r === box.r2 : true
    return <div key={r} className={mergeClasses(s.head, inSel && s.headOn, full && s.headAll, fltOn.some(f => r > f.head && r <= f.r2) && s.headFiltered)} style={{ top: geo.top(r), left: og.r, width: rw - og.r, height: geo.height(r) }} onPointerMove={e => hover('row', r, e)}
      onPointerDown={e => { e.stopPropagation(); if (!isTouch(e) && e.button === 0) pressHead('row', r, e.shiftKey, true) }} onClick={e => { e.stopPropagation(); if (touch.current) pressHead('row', r, false, false) }}
      onDoubleClick={e => e.stopPropagation()} onContextMenu={e => onContext(e, { axis: 'row', i: r })}>{r + 1}
      {write && grip && <div data-size="" className={mergeClasses(s.sizer, s.sizerRow)} style={touching ? { bottom: -8, height: 20, borderBottom: `4px solid ${tokens.colorBrandBackground}` } : { bottom: -3, height: 8 }} onPointerDown={e => resize('row', r, e)} onClick={e => e.stopPropagation()} onDoubleClick={e => { e.stopPropagation(); fitRow(r) }} />}
    </div>
  })
  /** Markierung an der Kante, hinter der etwas ausgeblendet ist. Sie liegt neben dem Griff für die Größe. */
  const folds = (axis: 'row' | 'col', from: number, to: number, end: number) => frame ? null : (sheet.hidden?.[axis] ?? []).filter(([x, z]) => x <= to + 1 && z >= from - 1 && !(to + 1 < end && x === to + 1) && (from < (axis === 'row' ? fr : fc) || x >= (axis === 'row' ? fr : fc))).map(([x, z]) => {
    const row = axis === 'row', n = z - x + 1, name = row ? n === 1 ? t('Ausgeblendet: Zeile {name}', { name: x + 1 }) : t('Ausgeblendet: Zeilen {a} bis {b}', { a: x + 1, b: z + 1 }) : n === 1 ? t('Ausgeblendet: Spalte {name}', { name: colName(x) }) : t('Ausgeblendet: Spalten {a} bis {b}', { a: colName(x), b: colName(z) })
    const edgeAt = row ? geo.top(Math.min(x, nRows)) : ex[Math.min(x, nCols)], stop = row ? geo.top(Math.min(to + 1, nRows)) : ex[Math.min(to + 1, nCols)], last = edgeAt > 0 && edgeAt >= stop, label = write ? name + ' · ' + (touching ? t('Antippen blendet ein') : t('Klicken blendet ein')) : name
    return <div key={'h' + x} style={{ display: 'contents' }}>
      <div className={s.foldLine} style={row ? { left: 0, width: rw, height: 3, top: Math.max(0, edgeAt - 2) } : { top: 0, height: hh, width: 3, left: Math.max(0, edgeAt - 2) }} />
      <button type="button" tabIndex={-1} data-fold={axis} disabled={!write} className={mergeClasses(s.fold, touching && s.foldTouch)} title={label} aria-label={label}
        style={row ? { left: 1, top: edgeAt ? last ? edgeAt - 15 : edgeAt - 7 : 0, width: 13, height: 14 } : { top: (hh - 16) / 2, left: last ? edgeAt - 20 : edgeAt + 6, width: 13, height: 16 }}
        onPointerDown={e => { e.stopPropagation(); touch.current = isTouch(e) }} onDoubleClick={e => e.stopPropagation()} onContextMenu={e => { e.stopPropagation(); e.preventDefault() }} onClick={e => { e.stopPropagation(); unhide(axis, [[x, z]]); focusGrid() }}>
        {row ? <ChevronUpDown16Filled /> : <ChevronUpDown16Filled style={{ transform: 'rotate(90deg)' }} />}</button>
    </div>
  })
  /** An dieser Kante steht schon die Markierung für Ausgeblendetes */
  const folded = (axis: 'row' | 'col', at_: number) => !frame && (sheet.hidden?.[axis] ?? []).some(([x, z]) => at_ >= x && at_ <= z + 1)
  const calm = write && !edit && !mode && !fill && !pics.id
  const rowPlus = (from: number, to: number) => calm && edge?.axis === 'row' && !folded('row', edge.at) && edge.at >= from && edge.at <= to + 1 ? plus('row', edge.at) : null, colPlus = (from: number, to: number) => calm && edge?.axis === 'col' && !folded('col', edge.at) && edge.at >= from && edge.at <= to + 1 ? plus('col', edge.at) : null
  const leave = () => { if (edge) set({ edge: null }) }
  const body = { width: rw + ex[nCols], height: yEnd }

  // ---------------- Rollen ----------------

  /** Etwas richtet sich nach dem Fenster und muss jedem Schritt folgen */
  const follows = useRef(false)
  const stock = () => { const x = spans(); return win.b0 > x.s0 || win.b1 < x.s1 }
  const later = (wait: number) => {
    window.clearTimeout(win.timer); cancelAnimationFrame(win.frame)
    const run = () => { win.frame = requestAnimationFrame(() => { if (!latest.current.stock()) return; win.more = true; flushSync(redraw); win.more = false }) }
    if (wait) win.timer = window.setTimeout(run, wait); else run()
  }
  // [feature:tableformat]
  const latest = useRef({ spans, stock, later, stuck }); latest.current = { spans, stock, later, stuck }
  // [feature:tableformat:else]
  // const latest = useRef({ spans, stock, later }); latest.current = { spans, stock, later }
  // [/feature:tableformat]
  useLayoutEffect(() => {
    onView.current = () => {
      const x = latest.current.spans(), far = Math.abs(view.top - win.top) > view.h
      win.down = view.top >= win.top; win.top = view.top
      // Im selben Bild fertig werden, sonst steht dort kurz nichts
      // [feature:tableformat]
      if (follows.current || latest.current.stuck()?.name !== win.stick || x.v0 < win.b0 || x.v1 > win.b1 || x.c0 < win.c0 || x.c1 > win.c1) flushSync(redraw)
      // [feature:tableformat:else]
      // if (follows.current || x.v0 < win.b0 || x.v1 > win.b1 || x.c0 < win.c0 || x.c1 > win.c1) flushSync(redraw)
      // [/feature:tableformat]
      // Beim Ziehen am Rollbalken wäre jeder Vorrat gleich wieder überholt
      if (latest.current.stock()) latest.current.later(far ? 90 : 0)
    }
    return () => { onView.current = null; window.clearTimeout(win.timer); cancelAnimationFrame(win.frame) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (stock()) later(0) })

  // ---------------- Oberste Ebene: rollt mit, liegt über fixierten Zeilen und Spalten ----------------

  const deep = (r: number, c: number) => ({ zIndex: r < fr || c < fc ? 5 : 2 })
  const place = (r: number, c: number, w: number) => {
    // Rechts neben der Zelle, sonst darunter; mit dem Finger darüber
    const m = merges.at(r, c), right = px((m?.c2 ?? c)) + ex[(m?.c2 ?? c) + 1] - ex[m?.c2 ?? c] + 10, low = py(r) + geo.height(r), max = view.left + view.w - rw - w - 8
    return touching ? { left: clamp(px(c), view.left + 8, Math.max(view.left + 8, max)), top: Math.max(view.top + 4, py(r) - 64) } : right <= max ? { left: right, top: clamp(py(r), view.top + 4, view.top + view.h - hh - 70) } : { left: Math.max(view.left + 8, max), top: Math.min(low + 8, view.top + view.h - hh - 70) }
  }
  /** Neben dem ausgefüllten Bereich, an seinem vorderen Ende: Die Vorschauwerte darin bleiben lesbar */
  const beside = ({ box: b, axis, dir }: FillTo, w: number, h: number) => {
    const l0 = view.left + (b.c1 < fc ? 0 : fw) + 4, t0 = view.top + (b.r1 < fr ? 0 : fh) + 4, l1 = view.left + view.w - rw - w - 8, t1 = view.top + view.h - hh - h - 8
    const l = px(b.c1), r = px(b.c2) + ex[b.c2 + 1] - ex[b.c2], top = py(b.r1), low = py(b.r2) + geo.height(b.r2), front = axis === 'row' && dir > 0 ? py(b.r2) : top, x = clamp(axis === 'col' && dir > 0 ? r - w : l, l0, Math.max(l0, l1)), y = clamp(front, t0, Math.max(t0, t1))
    const right = r + 10 <= l1 && { left: r + 10, top: y }, under = low + 8 <= t1 && { left: x, top: low + 8 }, left = l - w - 10 >= l0 && { left: l - w - 10, top: y }, over = top - h - 8 >= t0 && { left: x, top: top - h - 8 }
    // Mit dem Finger zuletzt darunter: Dort liegt die Hand
    return (touching ? right || left || over || under : right || under || left || over) || { left: Math.max(l0, l1), top: axis === 'row' && dir > 0 ? t0 : Math.max(t0, t1) }
  }
  const chip = calm && sums && sums.n > 1 && sel.whole !== 'row' && sel.whole !== 'all' && !after?.open && (() => {
    const value = totalFn === 'COUNT' ? String(sums.n) : g.plain(totalFn === 'SUM' ? sums.sum : sums.sum / sums.n), w = measure(value, 1) + 46, top = sel.whole ? view.top + fh + 4 : py(box.r1) - 25, right = px(box.c2) + ex[box.c2 + 1] - ex[box.c2], above = top >= view.top + (box.r1 < fr ? 0 : fh)
    // Schräg über der Ecke: Die Zellen direkt neben der Auswahl bleiben frei
    const left = right + 6
    // Am Handy nur, wo rechts Platz ist; sonst reicht die Summe in der Fußzeile, die sich ebenso antippen lässt
    if (touching && left > view.left + view.w - rw - w - 8) return null
    return <div data-total="" className={mergeClasses(s.chip, touching && s.chipTouch)} style={{ zIndex: box.r1 < fr || box.c2 < fc ? 5 : 2, left: clamp(left, view.left + 2, Math.max(view.left + 2, view.left + view.w - rw - w - 8)), top: above ? top : Math.max(py(box.r1), view.top + fh) + 2 }} title={t('{name} ablegen: auf die Zielzelle ziehen oder anklicken', { name: totalName(totalFn) })}
      onPointerDown={e => { if (e.button === 0) startTotal(e) }} onClick={tapTotal} onDoubleClick={e => e.stopPropagation()}><span style={{ color: tone.calc, fontWeight: 700 }}>{totalFn === 'SUM' ? 'Σ' : totalFn === 'AVERAGE' ? 'Ø' : '#'}</span>{value}</div>
  })()
  const am = merges.at(sel.a.row, sel.a.col), dr = (am?.r2 ?? sel.a.row) + 1, dc = (am?.c2 ?? sel.a.col) + 1
  // Das Zeichen zum Aufteilen liegt in einer leeren Zelle darunter oder rechts daneben und verdeckt so keinen Inhalt; ohne Platz führen Menüband und Kontextmenü zum selben Ergebnis
  const free = dr < nRows && !has(dr, sel.a.col) ? 'below' : dc < nCols && !has(sel.a.row, dc) ? 'right' : null
  const divide = free && !g.checks.arrow && calm && over && !touching && one && single && canSplit(sel.a) && <div data-split="" className={s.divide} style={{ ...(free === 'below'
    ? { left: px(sel.a.col) + (ex[dc] - ex[sel.a.col]) / 2 - 9, top: py(sel.a.row) + geo.top(dr) - geo.top(sel.a.row) + 2 }
    : { left: px(sel.a.col) + ex[dc] - ex[sel.a.col] + 8, top: py(sel.a.row) + (geo.top(dr) - geo.top(sel.a.row)) / 2 - 10 }), ...deep(sel.a.row, sel.a.col) }}
    title={t('Betrag aufteilen: über eine Zeile oder Spalte ziehen')} onPointerDown={e => { if (e.button === 0) startSplit(e) }} onClick={e => { e.stopPropagation() }} onDoubleClick={e => e.stopPropagation()}><ArrowSplit16Filled style={{ transform: 'rotate(90deg)' }} /></div>
  const touchPlus = calm && touching && (sel.whole === 'row' || sel.whole === 'col') && <div data-plus="" className={s.plusTouch} style={sel.whole === 'row' ? { width: 36, height: 12, left: view.left + 64, top: py(box.r2) + geo.height(box.r2) - 7 } : { width: 12, height: 36, top: view.top + 50, left: px(box.c2) + ex[box.c2 + 1] - ex[box.c2] - 7 }}
    onPointerDown={e => startGap(sel.whole as 'row' | 'col', sel.whole === 'row' ? box.r2 + 1 : box.c2 + 1, e)} onClick={e => tapGap(sel.whole as 'row' | 'col', sel.whole === 'row' ? box.r2 + 1 : box.c2 + 1, e)}><Add16Filled /></div>
  const areaOf = (b: Box) => ({ l: px(b.c1) - 1, t: py(b.r1), r: px(b.c2) + ex[b.c2 + 1] - ex[b.c2], b: py(b.r2) + geo.height(b.r2) })
  /** Wo die eigenen Griffe liegen: Dort steht kein Namensschild */
  const handles = () => { const { l, t: top, r, b } = areaOf(box), m = (l + r) / 2, around = (x: number, y: number, n: number) => ({ l: x - n, t: y - n, r: x + n, b: y + n }); return sel.whole ? [] : touching ? [around(r, b, 16), around(m, b, 16), ...(single ? [] : [around(l, top, 16)])] : [around(r, b, 5)] }
  const gapText = gap && (gap.axis === 'row' ? gap.n === 1 ? t('1 neue Zeile') : t('{n} neue Zeilen', { n: gap.n }) : gap.n === 1 ? t('1 neue Spalte') : t('{n} neue Spalten', { n: gap.n }))
  const series = after && after.sheet === sheet.id && !mode && !fill && !edit && after
  let atTotal = false
  atTotal = !!g.tabs.now && a.row === g.tabs.now.total // [feature:tableformat]
  follows.current = !!(edit || mode || fill || gap || series || pics.id || chip || touchPlus || sel.whole || others.length || st.current.talk || st.current.peek || g.checks.cur || atTotal || a.row < fr || a.col < fc)
  const corner = series && { row: Math.max(series.to.box.r2, series.src.r2), col: Math.max(series.to.box.c2, series.src.c2) }
  const seriesAt = corner && (() => { const r = grid.current!.getBoundingClientRect(); return { x: clamp(r.left + rw + px(corner.col) + ex[corner.col + 1] - ex[corner.col] - view.left + 8, 8, window.innerWidth - 268), y: clamp(r.top + hh + py(corner.row) - view.top, r.top + hh, r.bottom - 40) } })()
  const hintAt = hints || call ? field()?.getBoundingClientRect() : null
  const splitting = mode?.k === 'split' && !mode.drag

  return <>
    <div className={s.frame}>
      <div ref={grid} className={s.grid} style={st.current.paint ? { cursor: 'copy' } : mode && mode.k !== 'gap' ? { cursor: 'crosshair' } : undefined} data-tabster={OWN_TAB} tabIndex={-1} role="grid" aria-label={sheet.name} aria-rowcount={nRows} aria-colcount={nCols} onScroll={look} onKeyDown={onKey}
        {...pics.drop} onCopy={e => onCopy(e, false)} onCut={e => onCopy(e, true)} onPaste={onPaste}
        onMouseDown={e => { if (e.target !== cellRef.current || !st.current.edit) e.preventDefault() }}
        onPointerDownCapture={e => { touch.current = isTouch(e) }} onPointerLeave={() => { peekAt(null); if (edge || over) set({ edge: null, over: false }) }}>
        <div className={s.heads} style={{ width: rw + ex[nCols], height: hh, fontSize: headFont }} onPointerLeave={leave}>
          <div className={s.corner} style={{ width: rw, height: hh }} onClick={all} title={t('Alles markieren')}>{levels()}</div>
          {fc > 0 && <div className={mergeClasses(s.headFixed, s.edgeRight)} style={{ left: rw, width: fw, height: hh }}>{colHeads(0, fc - 1)}{colPlus(0, fc - 2)}{folds('col', 0, fc - 1, nCols)}{gutter('col', 0, fc - 1)}</div>}
          <div style={{ position: 'absolute', left: rw, top: 0, height: hh, width: ex[nCols] }}>{colHeads(c0, c1)}{colPlus(c0 - (fc ? 0 : 1), c1)}{folds('col', c0, c1, nCols)}{gutter('col', c0, c1)}</div>
        </div>
        <div style={{ position: 'relative', ...body, ...(splitting && touching ? { touchAction: 'none' } : {}) }}
          onPointerMove={e => {
            if (isTouch(e) || e.buttons) return
            const p = posAt(e.clientX, e.clientY), active = (q: Pos) => q.row === sel.a.row && q.col === sel.a.col
            // Auch auf dem Weg zum Zeichen daneben bleibt es stehen
            const here = !st.current.edit && (active(p) || over && (active(posAt(e.clientX - 28, e.clientY)) || active(posAt(e.clientX, e.clientY - 22))))
            if (mode?.k === 'total' && !mode.drag && !(e.target as HTMLElement).closest('[data-pick]')) aim(p)
            if (here !== over) set({ over: here })
            peekAt((e.target as HTMLElement).closest('[data-fill],[data-sum-chip]') ? null : p)
          }}
          onPointerDown={e => { if (e.target === cellRef.current && st.current.edit) return; if (isTouch(e) ? splitting : e.button === 0) press(posAt(e.clientX, e.clientY), e) }}
          onClick={e => { if (touch.current && !splitting && !(e.target === cellRef.current && st.current.edit)) tap(posAt(e.clientX, e.clientY)) }}
          onDoubleClick={e => { if (!touch.current && !st.current.edit && write && !mode) { const p = posAt(e.clientX, e.clientY); set({ sel: at(p.row, p.col) }); begin(textOf(p), false, false) } }}
          onContextMenu={e => onContext(e)}>
          {fr > 0 && <div className={s.fixed} style={{ top: hh, zIndex: 4 }}>
            <div className={mergeClasses(s.pane, s.edgeBottom)} style={{ left: rw, width: ex[nCols], height: fh }}>{paint(0, fr - 1, c0, c1)}</div>
            {fc > 0 && <div className={s.fixed} style={{ left: rw, width: 0, zIndex: 1 }}><div className={mergeClasses(s.pane, s.edgeBoth)} style={{ left: 0, width: fw, height: fh }}>{paint(0, fr - 1, 0, fc - 1)}</div></div>}
            <div className={s.fixed} style={{ left: 0, width: rw, zIndex: 2, fontSize: headFont }} onPointerLeave={leave}><div className={mergeClasses(s.headPane, s.edgeBottom)} style={{ width: rw, height: fh }}>{rowHeads(0, fr - 1)}{rowPlus(0, fr - 2)}{folds('row', 0, fr - 1, nRows)}{gutter('row', 0, fr - 1)}</div></div>
          </div>}
          {fc > 0 && <div className={s.fixed} style={{ left: rw, width: 0, zIndex: 3 }}><div className={mergeClasses(s.pane, s.edgeRight)} style={{ left: 0, width: fw, height: yEnd }}>{paint(r0, r1, 0, fc - 1)}</div></div>}
          <div className={s.rows} style={{ width: rw, height: yEnd, fontSize: headFont }} onPointerLeave={leave}>{rowHeads(r0, r1)}{rowPlus(r0 - (fr ? 0 : 1), r1)}{folds('row', r0, r1, nRows)}{gutter('row', r0, r1)}</div>
          <div style={{ position: 'absolute', left: rw, top: 0, width: ex[nCols], height: yEnd, overflow: 'hidden', zIndex: 0 }}>{paint(r0, r1, c0, c1)}</div>
          <div className={s.top} style={{ left: rw, width: 0, height: 0 }}>
            {gap && gap.n > 0 && <div data-gap="" className={s.gap} style={gap.axis === 'row' ? { backgroundColor: '#DEF3F7', left: view.left - rw, width: view.w, top: py(gap.at), height: gap.n * rh } : { top: view.top, height: view.h - hh, left: px(gap.at), width: gap.n * COL_W * zoom }} />}
            <NameFlags others={others} sheet={sheet.id} grid={grid} posAt={posAt} area={o => areaOf(merges.grow(o.box!))} seen={{ l: view.left + (touching ? 0 : -1), t: view.top, r: view.left + view.w - rw, b: view.top + view.h - hh }} avoid={handles()} level={o => deep(o.box!.r1, o.box!.c1)} width={n => Math.ceil(measure(n, 1) * 11 / 13) + 16} />
            {chip}{divide}{touchPlus}<PicFrame g={g} /><CheckMarks g={g} free={calm} />
            <TotalPick g={g} free={calm} /> {/* [feature:tableformat] */}
            {early != null && early !== '' && <div className={s.result} data-result="" style={{ left: ax, top: ay - 26 < view.top ? ay + geo.height(a.row) + 5 : ay - 25 }}>{show(early, look_.nf, lang)}</div>}
            {own && formula && <div className={s.under} style={{ ...editBox, ...deep(a.row, a.col) }}>{colored(REF_LIGHT)}</div>}
            <textarea ref={cellRef} className={mergeClasses(s.cell, !own && s.idle, own && formula ? s.over : undefined,
            )} rows={1} spellCheck={false} autoComplete="off" autoCapitalize="off" readOnly={!write} inputMode={touching ? 'none' : undefined} aria-label={keyOf(sel.a.row, sel.a.col) + (commentAt(sel.a) ? ' · ' + t('Kommentar') : '')} tabIndex={0}
              style={{ ...editBox, ...deep(a.row, a.col),
              }}
              value={own ? edit!.text : ''} onChange={e => typing(e.target.value, e.target, false)} onFocus={() => { const e = st.current.edit; if (e?.bar && !touch.current) set({ edit: { ...e, bar: false } }) }} onSelect={e => dropRef(e.currentTarget)} />
            {tip && tipAt && <div data-tip="" className={mergeClasses(s.tip, tip.bad && s.tipBad)} style={(w => tipBy ? beside(tipBy, w, tip.lines.length * 19 + 8) : place(tipAt.row, tipAt.col, w))(60 + Math.max(...tip.lines.map(x => measure(x, 1))))}>{tip.lines.map((x, i) => <div key={i} className={i ? s.tipMore : undefined}>{x}</div>)}</div>}
            {gap && gapText && gap.n > 0 && <div data-tip="" className={s.tip} style={gap.axis === 'row' ? { left: view.left + 12, top: Math.max(view.top + 4, py(gap.at) + gap.n * rh + (touching ? -70 : 6)) } : { top: view.top + 12, left: px(gap.at) + gap.n * COL_W * zoom + 8 }}>{gapText}</div>}
          </div>
        </div>
      </div>
      {!frame && <PicExtras g={g} />}
      {!frame && <CheckExtras g={g} />}{!frame && g.conds.ui && <CondExtras g={g} />}
      {st.current.remarks && <CommentsPanel g={g} />}
      {find.open && <SearchPanel find={find} n={hits.length} write={write} onChange={setFind} onStep={stepHit} onReplace={replace} onClose={closeFind} />}
      {mode && mode.k !== 'gap' && !mode.drag && <PickBar text={mode.k === 'total' ? t('Zielzelle wählen') : t('Zielzellen markieren')} fn={mode.k === 'total' ? mode.fn : undefined} onFn={fn => { setTotalFn(fn); if (mode.k === 'total') setMode({ ...mode, fn }); focusGrid() }} ready={mode.k === 'total' ? !!mode.to && !tip?.bad : !!parts} onApply={applyMode} onClose={() => { setMode(null); focusGrid() }} />}
    </div>
      <CommentCard g={g} />
      {g.special && <PasteDialog hints={{ all: t('Inhalt mit Formeln und Aussehen'), text: t('Was zu sehen ist, wie selbst getippt'), values: t('Ergebnisse statt Formeln, das Aussehen hier bleibt'), formats: t('Schrift, Farben, Rahmen und Zahlenformat, der Inhalt hier bleibt') }}
        onClose={() => { g.setSpecial(false); setTimeout(focusGrid) }} onOk={async x => { g.setSpecial(false); await g.pasteSpecial(x); setTimeout(focusGrid); return null }} />}
      {series && seriesAt && (series.open
        ? <SeriesList at={{ left: seriesAt.x, ...(seriesAt.y + series.options.length * (touching ? 44 : 30) + 12 > window.innerHeight ? { bottom: 12 } : { top: seriesAt.y }) }} options={series.options} pick={series.pick} next={x => previewOf(x, 2).map(v => show(v, sheet.cells[keyOf(series.src.r1, series.src.c1)]?.s?.nf, lang)).join(' · ')} onPick={i => swapSeries(i, false)} />
        : <Button data-series-open="" size="small" className={s.seriesBtn} style={{ left: seriesAt.x, top: seriesAt.y }} icon={<ChevronDown16Regular />} iconPosition="after" title={t('Andere Reihe wählen')} onMouseDown={e => e.preventDefault()} onClick={() => set({ after: { ...series, open: true } })}>{seriesName(series.options[series.pick])}</Button>)}
      {hints && hintAt && <div className={s.hints} style={{ left: Math.max(8, Math.min(hintAt.left, window.innerWidth - 440)), top: Math.min(hintAt.bottom + 4, window.innerHeight - hints.list.length * 30 - 16) }}>
        {hints.list.map((f, i) => { const en = englishName(f, lang); return <div key={f} className={mergeClasses(s.hint, i === hint && s.hintOn)} onMouseDown={e => e.preventDefault()} onClick={() => takeHint(f)}><b>{f}</b>{en && <span className={s.hintText}>{FUNCTION_HELP[en].text[lang]}</span>}</div> })}
      </div>}
      {!hints && call && hintAt && (() => {
        const h = FUNCTION_HELP[call.fn], now = argIndex(h.args[lang], call.arg)
        return <div data-call="" className={mergeClasses(s.hints, s.call)} style={{ left: Math.max(8, Math.min(hintAt.left, window.innerWidth - 440)), ...(hintAt.bottom + 70 > window.innerHeight ? { bottom: window.innerHeight - hintAt.top + 32 } : { top: hintAt.bottom + 6 }) }}>
          <div><b style={{ color: tone.calc }}>{functionName(call.fn, lang)}</b>({h.args[lang].map((x, i) => <span key={i}>{i > 0 && argSep()}<span className={i === now ? s.argNow : s.arg}>{x}</span></span>)})</div>
          <div className={s.hintText} style={{ marginLeft: 0 }}>{h.text[lang]}</div>
        </div>
      })()}
      {rowsUi}
      {g.formUi} {/* [feature:cellformat] */}
      {!frame && <CheckDrop g={g} />}
      {g.tabs.dialogs} {/* [feature:tableformat] */}
      <ContextMenu at={ctx.ctx?.at} onClose={ctx.close}>
        {write ? <>{editMenu}{lineMenu}<MenuDivider />
          {sel.whole === 'row' || sel.whole === 'col' ? <><MenuItem icon={sel.whole === 'row' ? <ArrowAutofitHeight20Regular /> : <ArrowAutofitWidth20Regular />} onClick={() => void g.askSize(sel.whole as 'row' | 'col')}>{sel.whole === 'row' ? t('Zeilenhöhe …') : t('Spaltenbreite …')}</MenuItem>
            <MenuItem icon={<ArrowFit20Regular />} onClick={act(() => g.autoSize(sel.whole as 'row' | 'col'))}>{sel.whole === 'row' ? t('Höhe an den Inhalt anpassen') : t('Breite an den Inhalt anpassen')}</MenuItem>{!frame && <><MenuDivider />{hideItems(sel.whole)}</>}<MenuDivider /></> : null}
          {sel.whole === 'all' && g.showAllItem && <>{g.showAllItem}<MenuDivider /></>}
          {one && !single && sums && sums.n > 1 && <MenuItem icon={<Autosum20Regular style={{ color: tone.calc }} />} onClick={act(() => startTotal())}>{t('Ergebnis ablegen')}</MenuItem>}
          {one && !single && <MenuItem icon={<ArrowAutofitHeight20Regular style={{ color: tone.insert }} />} onClick={act(fillSeries)}>{t('Reihe ausfüllen')}</MenuItem>}
          {one && single && canSplit(sel.a) && <MenuItem icon={<ArrowSplit20Regular style={{ color: tone.calc }} />} onClick={act(() => startSplit())}>{t('Betrag aufteilen')}</MenuItem>}
          {one && !single && <MenuItem icon={<TableCellsMerge20Regular style={{ color: tone.color }} />} onClick={act(() => g.merge())}>{t('Zellen verbinden')}</MenuItem>}
          {one && merges.list.some(m => m.r1 <= box.r2 && m.r2 >= box.r1 && m.c1 <= box.c2 && m.c2 >= box.c1) && <MenuItem icon={<TableCellsSplit20Regular style={{ color: tone.color }} />} onClick={act(g.unmerge)}>{t('Verbund auflösen')}</MenuItem>}
          {one && (!single || canSplit(sel.a)) && <MenuDivider />}
          {sel.whole !== 'row' && <><MenuItem icon={<TextSortAscending20Regular style={{ color: tone.number }} />} onClick={act(() => sortBy(false))}>{t('Aufsteigend sortieren')}</MenuItem>
            <MenuItem icon={<TextSortDescending20Regular style={{ color: tone.number }} />} onClick={act(() => sortBy(true))}>{t('Absteigend sortieren')}</MenuItem>
            <MenuDivider /></>}
          {ctx.ctx && sel.whole !== 'all' && <TableMenu g={g} />} {/* [feature:tableformat] */}
          {!frame && sel.whole !== 'all' && <><MenuItem icon={<TextBulletListSquareEdit20Regular style={{ color: tone.number }} />} onClick={() => g.checks.edit()}>{g.checks.cur && g.checks.cur.rule.k !== 'list' ? t('Eingaberegel …') : t('Auswahlliste …')}</MenuItem><MenuDivider /></>}
          {g.openFormat && <MenuItem icon={<TableSettings20Regular style={{ color: tone.color }} />} secondaryContent={mobile ? undefined : t('Strg+1')} onClick={act(() => g.openFormat!())}>{t('Zellen formatieren …')}</MenuItem>} {/* [feature:cellformat] */}
          <MenuItem icon={<Eraser20Regular />} secondaryContent={mobile ? undefined : t('Entf')} onClick={act(clearContent)}>{t('Inhalt löschen')}</MenuItem>
          <MenuItem icon={<TextClearFormatting20Regular style={{ color: tone.color }} />} onClick={act(clearFormat)}>{t('Formatierung entfernen')}</MenuItem>
          {commentMenu && <><MenuDivider />{commentMenu}</>}
          {/* [feature:tablelinks] */}
          {ctx.ctx && write && !frame && featureOn('tablelinks') && <MenuItem icon={hasLink() ? <LinkEdit20Regular /> : <Link20Regular />} secondaryContent={mobile ? undefined : t('Strg+K')} onClick={act(editLink)}>{hasLink() ? t('Link bearbeiten …') : t('Link einfügen …')}</MenuItem>}
          {ctx.ctx && write && !frame && featureOn('tablelinks') && hasLink() && <MenuItem icon={<LinkDismiss20Regular />} onClick={act(() => setLink(null))}>{t('Link entfernen')}</MenuItem>}
          {/* [/feature:tablelinks] */}
          {ctx.ctx && linkMenu?.()}
          {ctx.ctx && linked().length > 0 && <MenuItem icon={<LinkDismiss20Regular />} onClick={act(unlink)}>{t('Verknüpfung entfernen')}</MenuItem>}</>
          : <><MenuItem icon={<Copy20Regular />} onClick={() => copyButton(false)}>{t('Kopieren')}</MenuItem>{commentMenu}</>}
      </ContextMenu>
  </>
}

/** Namensfeld: zeigt die Auswahl; eine eingegebene Adresse springt dorthin. */
function Place({ value, className, onGo, onName, onLeave }: { value: string; className: string; onGo: (x: Selection) => void; /** Name eines Bereichs */ onName: (s: string) => void; onLeave: () => void }) {
  const [text, setText] = useState(value)
  return <Input className={className} style={{ backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke1}` }} value={text} aria-label={t('Zelle oder Bereich')} title={t('Zelle oder Bereich')} onChange={(_, d) => setText(d.value)} onFocus={e => e.currentTarget.select()} onBlur={() => setText(value)}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const x = readPlace(text); if (x) onGo(x); else onName(text) } else if (e.key === 'Escape') { setText(value); onLeave() } }} />
}
