// [feature:tableformat]
// Design der Mappe schreiben: Tabellen- und Zellvorlagen nennen ihre Farben nur als „Akzent 1“, deshalb braucht Excel sie in der Datei.
const NAMES = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'], ORDER = [1, 0, 3, 2, 4, 5, 6, 7, 8, 9, 10, 11]
/** colors: zwölf Farben (RRGGBB) in der Reihenfolge der Farbnummern: hell 1, dunkel 1, hell 2, dunkel 2, Akzente, Link, besuchter Link */
export function themeXml(colors: string[]): string {
  const ph = '<a:schemeClr val="phClr"/>', fill = `<a:solidFill>${ph}</a:solidFill>`, line = (w: number) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`, effect = '<a:effectStyle><a:effectLst/></a:effectStyle>', font = (n: string) => `<a:latin typeface="${n}"/><a:ea typeface=""/><a:cs typeface=""/>`
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">${
    ORDER.map(i => `<a:${NAMES[i]}><a:srgbClr val="${colors[i].toUpperCase()}"/></a:${NAMES[i]}>`).join('')}</a:clrScheme><a:fontScheme name="Office"><a:majorFont>${font('Segoe UI')}</a:majorFont><a:minorFont>${font('Segoe UI')}</a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
}
// [/feature:tableformat]
