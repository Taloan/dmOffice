// Aussehen des Blatts: derselbe Stil im Editor und im Druck. Das Blatt ist immer hell.
import { useIsDark } from '../../theme'
import { PAGE } from './plugins.ts'

// Je Aufgabe eine Farbe, gleich wie im Tabelleneditor
const LIGHT = { clip: '#B4560A', structure: '#1565C0', color: '#7A3FB8', insert: '#0B7680', calc: '#107C41', remove: '#C4314B' }
const DARK: typeof LIGHT = { clip: '#F2AE66', structure: '#7DB9FF', color: '#C9A0F5', insert: '#55CBD6', calc: '#63CF8D', remove: '#FF8F99' }
export type Tone = keyof typeof LIGHT
export const useTones = () => useIsDark() ? DARK : LIGHT

/** Spalten sind Farbtöne, Zeilen gehen von hell nach dunkel */
export const PALETTE = [
  '#F3F2F1', '#DCE9F9', '#D7F1F5', '#DFF6DD', '#FFF4CE', '#FBE3D6', '#FDE7E9', '#FBE0EE', '#EADCF4',
  '#D2D0CE', '#9DC3EE', '#8AD3DD', '#9FD89F', '#FDDC69', '#F4B183', '#F1A7AE', '#EFA6CC', '#C9A9E4',
  '#8A8886', '#1565C0', '#0F7B8F', '#107C41', '#C79300', '#D1550B', '#C4314B', '#BF2F7D', '#8764B8',
  '#1B1B1B', '#0B3A75', '#084C58', '#0B4A27', '#6B4E00', '#7A2F04', '#751D2B', '#6E1647', '#4A2F73',
]

const indents = Array.from({ length: 8 }, (_, i) => `.dm-doc [data-indent="${i + 1}"]{margin-left:${(i + 1) * 36}px}`).join('')
export const TEXT_CSS = `
.dm-doc{font-family:Arial,"Helvetica Neue",Helvetica,sans-serif;font-size:11pt;line-height:1.45;color:#1b1b1b;overflow-wrap:anywhere;white-space:pre-wrap;font-variant-ligatures:none;tab-size:4}
/* Fett ist immer gleich fett: Der Browser machte daraus in Überschriften und Tabellenköpfen sonst Stufe 900 */
.dm-doc strong{font-weight:700}
.dm-doc>*:last-child{margin-bottom:0}
/* [feature:doclevels] */
.dm-doc ol[data-multi]{list-style:none;padding-left:2.6em}.dm-doc ol[data-multi]>li{counter-increment:dm-l;position:relative}
.dm-doc ol[data-multi]>li::before{content:counters(dm-l,'.') '.';position:absolute;left:-2.8em;width:2.5em;text-align:right;white-space:nowrap}
.dm-doc[data-headnum] [data-hn]::before{content:attr(data-hn) ' '}
/* [/feature:doclevels] */
/* [feature:doccomments] */
.dm-doc span[data-comment]{background:#fff1b8;border-bottom:1px solid #e0b400;cursor:pointer}
@media print{.dm-doc span[data-comment]{background:none;border:none}}
/* [/feature:doccomments] */
/* [feature:doctrack] */
.dm-doc [data-ins]{color:var(--dm-tc,#0F6CBD);text-decoration:underline;text-decoration-thickness:1px}
.dm-doc [data-del]{color:var(--dm-tc,#B3261E);text-decoration:line-through}
.dm-doc [data-trk]::after{content:'\\00b6';font-size:.85em;color:#0F6CBD;opacity:.8}.dm-doc [data-trk=del]::after{color:#B3261E;text-decoration:line-through}
/* [/feature:doctrack] */
/* [feature:docfootnote] */
.dm-doc{counter-reset:dm-fn}.dm-doc sup[data-fn]{counter-increment:dm-fn;cursor:pointer;color:#1565c0}.dm-doc sup[data-fn]::after{content:counter(dm-fn)}
.dm-notes{margin-top:2em;padding-top:.5em;border-top:1px solid #8a8886;font-size:.85em;color:#323130}.dm-notes-h{font-weight:600;margin-bottom:.3em}.dm-notes>[data-n]{cursor:pointer;margin:.15em 0}
/* [/feature:docfootnote] */
/* [feature:docchart] */
.dm-doc .dm-fig{margin:.6em 0;max-width:100%;overflow:auto;line-height:0;break-inside:avoid}.dm-doc .dm-fig.ProseMirror-selectednode{outline:2px solid #1565c0}
/* [/feature:docchart] */
/* [feature:doctoc] */
.dm-doc [data-toc]{margin:0 0 10pt}.dm-doc [data-toc]>div{display:flex;align-items:baseline;gap:6px;padding:1px 0;cursor:pointer}.dm-doc [data-toc]>div>span:first-child{min-width:0;overflow:hidden}.dm-doc [data-toc]>div:has(>span[data-p])>span:first-child{flex:1;white-space:nowrap}.dm-doc [data-toc]>div:has(>span[data-p])>span:first-child::after{content:' ${'.'.repeat(400)}';color:#8a8886}.dm-doc [data-toc] span[data-h]::before{content:attr(data-h) ' '}.dm-doc [data-toc] [data-l="2"]{padding-left:18px}.dm-doc [data-toc] [data-l="3"]{padding-left:36px}.dm-doc [data-toc] [data-l="4"]{padding-left:54px}.dm-doc [data-toc]>div:hover{text-decoration:underline}
/* [/feature:doctoc] */
.dm-doc p,.dm-doc h1,.dm-doc h2,.dm-doc h3,.dm-doc h4,.dm-doc ul,.dm-doc ol,.dm-doc blockquote,.dm-doc hr{margin:0 0 8pt;padding:0}
.dm-doc h1,.dm-doc h2,.dm-doc h3,.dm-doc h4{font-weight:600;line-height:1.25;break-after:avoid}
.dm-doc h1{font-size:19pt;padding-top:10pt;color:#0b3a75}.dm-doc h2{font-size:15pt;padding-top:8pt;color:#0b3a75}
.dm-doc h3{font-size:12.5pt;padding-top:6pt}.dm-doc h4{font-size:11pt;padding-top:4pt;color:#484644}
.dm-doc h1[data-title]{font-size:26pt;padding-top:0;margin-bottom:12pt;letter-spacing:-.01em;color:#1b1b1b}
.dm-doc ul,.dm-doc ol{padding-left:26px}.dm-doc li>p,.dm-doc li>div>p{margin-bottom:3pt}.dm-doc li>ul,.dm-doc li>ol,.dm-doc li>div>ul,.dm-doc li>div>ol{margin-bottom:0}
.dm-doc ul[data-check]{list-style:none;padding-left:0}.dm-doc ul[data-check]>li{display:flex;gap:9px}.dm-doc ul[data-check]>li>div{flex:1;min-width:0}
.dm-doc ul[data-check]>li[data-done="1"]>div>p:first-child{color:#8a8886;text-decoration:line-through}
.dm-check{flex:none;width:16px;height:16px;margin-top:2.5px;border:1.5px solid #616161;border-radius:4px;box-sizing:border-box;position:relative;cursor:pointer;print-color-adjust:exact;-webkit-print-color-adjust:exact}
.dm-check::before{content:"";position:absolute;inset:-12px -8px -12px -12px}
[data-done="1"]>.dm-check{background:#107c41;border-color:#107c41}
[data-done="1"]>.dm-check::after{content:"";position:absolute;left:3.5px;top:.5px;width:4px;height:8px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.dm-doc blockquote{border-left:3px solid #9dc3ee;padding:1px 0 1px 14px;color:#484644}.dm-doc blockquote>:last-child{margin-bottom:0}
.dm-doc hr{border:none;border-top:1px solid #c8c6c4;margin:8pt 0 12pt}
.dm-doc a{color:#1565c0;text-decoration:underline;text-underline-offset:2px}
.dm-doc sup,.dm-doc sub{line-height:0}
/* Leere Zeilen behalten im Druck ihre Höhe */
.dm-doc :is(p,h1,h2,h3,h4,li>p):empty{min-height:1.45em}
.dm-doc .tableWrapper{overflow-x:auto;margin:0 0 10pt}
.dm-doc table{border-collapse:collapse;table-layout:fixed;width:100%;overflow:hidden}.dm-doc>table{margin:0 0 10pt}
.dm-doc td,.dm-doc th{border:1px solid #bdbbb8;padding:5px 8px;vertical-align:top;position:relative;min-width:30px;box-sizing:border-box;text-align:left}
.dm-doc th{font-weight:600;background:#f3f2f1}.dm-doc td>:last-child,.dm-doc th>:last-child{margin-bottom:0}
.dm-doc .dm-calc{margin:0 0 10pt;overflow:visible;font-variant-numeric:tabular-nums}.dm-doc .dm-calc td{height:calc(1.45em + 10px);padding:4px 6px;min-width:0;print-color-adjust:exact;-webkit-print-color-adjust:exact}
.dm-doc td[style*=background]{print-color-adjust:exact;-webkit-print-color-adjust:exact}
.dm-doc tr{break-inside:avoid}.dm-doc img{max-width:100%;max-height:var(--dm-text-h,${PAGE.h - 2 * PAGE.m}px)}
${indents}`

export const EDIT_CSS = TEXT_CSS + `
.dm-doc{outline:none;min-height:100%;caret-color:#1b1b1b}
.dm-doc ::selection{background:#b9d7f7}
.dm-doc hr{cursor:pointer;background-clip:content-box}.dm-doc hr.ProseMirror-selectednode{border-top-color:#1565c0;box-shadow:0 0 0 1px #1565c0}
.dm-doc a{cursor:text}.dm-doc[contenteditable=false] a{cursor:pointer}
.dm-doc [data-page-break]{height:0;margin:0 0 8pt;border-top:1px dashed #8a8886;position:relative}
.dm-doc [data-page-break].ProseMirror-selectednode{border-top:2px solid #1565c0}
.dm-doc .dm-gap{display:block;user-select:none;-webkit-user-select:none;pointer-events:none;width:100%}.dm-doc tr.dm-gap{display:table-row}
.dm-doc .dm-gap:not(.dm-again) td{border:none;padding:0}
.dm-doc .dm-image{display:inline-block;position:relative;max-width:100%;line-height:0;vertical-align:bottom}
.dm-doc .dm-image img{display:block;max-width:100%;width:auto}.dm-doc .dm-image[style*=width] img{width:100%;height:auto;max-height:none}
.dm-doc .dm-missing{min-width:120px;min-height:60px;border:1px dashed #8a8886;line-height:1.3;padding:8px;color:#616161}
.dm-doc .dm-on{outline:2px solid #1565c0;outline-offset:1px}
.dm-handle{display:none;position:absolute;width:12px;height:12px;background:#fff;border:2px solid #1565c0;border-radius:50%;box-sizing:border-box;touch-action:none;z-index:1}
.dm-handle::before{content:"";position:absolute;inset:-14px}
.dm-doc:not([contenteditable=false]) .dm-on .dm-handle{display:block}
.dm-nw{left:-7px;top:-7px;cursor:nwse-resize}.dm-se{right:-7px;bottom:-7px;cursor:nwse-resize}.dm-ne{right:-7px;top:-7px;cursor:nesw-resize}.dm-sw{left:-7px;bottom:-7px;cursor:nesw-resize}
/* Ohne Seiten: breite Tabellen lassen sich seitlich schieben */
.dm-flow .dm-calcbox{overflow-x:auto}.dm-flow .dm-doc .dm-calc{max-width:none!important}.dm-calcbox{user-select:none;-webkit-user-select:none}.dm-calcbox.ProseMirror-selectednode>.dm-calc{outline:2px solid #1565c0;outline-offset:2px}
.dm-doc:not([contenteditable=false]) .dm-calc td{cursor:cell}.dm-doc:not([contenteditable=false]) .dm-calc:hover{outline:1px solid #9dc3ee;outline-offset:2px}
.dm-doc .dm-priv{background-image:repeating-linear-gradient(135deg,rgba(199,147,0,.07) 0 5px,rgba(199,147,0,.17) 5px 10px)}.dm-doc .dm-calc>colgroup+*>tr:first-child>.dm-priv{box-shadow:inset 0 3px #c79300}
.dm-picking .dm-doc .dm-calc{outline:2px solid #107c41!important;outline-offset:2px}.dm-picking .dm-doc .dm-calc td{cursor:pointer}.dm-picking .dm-doc .dm-calc td:hover{background-color:#cdeedb!important}
.dm-value{background:#e3f2e9;border-radius:3px;box-shadow:0 0 0 1px #e3f2e9;cursor:pointer;white-space:pre-wrap}.dm-value.ProseMirror-selectednode{box-shadow:0 0 0 2px #107c41}
.dm-value.dm-lost{background:#fde7e9;box-shadow:0 0 0 1px #f1a7ae;color:#a4262c}
.dm-peer{position:relative;margin:0 -1px;border-left:2px solid;pointer-events:none;user-select:none;-webkit-user-select:none}
.dm-peer-name{position:absolute;z-index:1;left:-2px;bottom:100%;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;border-radius:4px;color:#fff;font:600 11px/18px "Segoe UI",system-ui,sans-serif;letter-spacing:normal;text-indent:0;text-align:left;pointer-events:none;animation:dm-peer 2.4s forwards}
@keyframes dm-peer{0%,85%{opacity:1}100%{opacity:0}}
.dm-calcbox{position:relative}.dm-calcpeer{position:absolute;box-sizing:border-box;border:2px solid;pointer-events:none}
.dm-hit{background:#ffe58a}.dm-hit-now{background:#ff9d45}
.dm-doc .selectedCell::after{content:"";position:absolute;inset:0;background:rgba(21,101,192,.16);pointer-events:none}
.dm-doc .column-resize-handle{position:absolute;right:-2px;top:0;bottom:0;width:4px;background:#1565c0;pointer-events:none;z-index:2}
.dm-doc.resize-cursor{cursor:col-resize}
.dm-doc .dm-empty::before{content:attr(data-hint);color:#8a8886;float:left;height:0;pointer-events:none}
.ProseMirror-gapcursor{display:none;pointer-events:none;position:absolute}.ProseMirror-gapcursor::after{content:"";display:block;position:absolute;top:-2px;width:20px;border-top:1.5px solid #1b1b1b}
.ProseMirror-focused .ProseMirror-gapcursor{display:block}.ProseMirror-hideselection *::selection{background:transparent}.ProseMirror-hideselection{caret-color:transparent}
img.ProseMirror-separator{display:inline!important;border:none!important;margin:0!important;width:0!important;height:0!important}`
