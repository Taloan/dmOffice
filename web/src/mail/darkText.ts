// Mails, die nur schwarze oder dunkelgraue Schrift festlegen (üblich bei Outlook), im Dunkeln wie reine Text-Mails darstellen:
// helle Schrift auf dunklem Grund statt invertiert - invertierte Schrift wirkt deutlich dünner. Nur die Anzeige, die Mail bleibt unverändert.

const tag = /<[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">])*>/g
const attribute = /([^\s"'<>/=]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g
const styleBlock = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
/** Wählt eine Regel nur Links aus, darf sie jede Schriftfarbe haben: Links bekommen im Dunkeln ohnehin eine eigene. */
const linkSelector = /(?:^|[\s>+~])a(?:[.#][\w-]+)*(?::[\w-]+)*$|MsoHyperlink(?:Followed)?(?::[\w-]+)*$/i

/** Schwarz oder dunkles Grau - oder gar keine eigene Farbe. */
export function isDarkText(value: string): boolean {
  const v = value.replace(/!\s*important/i, '').trim().toLowerCase()
  if (['', 'black', 'windowtext', 'inherit', 'initial', 'unset', 'currentcolor', 'dimgray', 'dimgrey'].includes(v)) return true
  let rgb: number[]
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map(c => c + c).join('') : hex[1]
    rgb = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
  } else {
    const fn = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/.exec(v)
    if (!fn) return false
    rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])]
  }
  return Math.max(...rgb) <= 112 && Math.max(...rgb) - Math.min(...rgb) <= 24
}

const noBackground = (value: string) =>
  ['', 'none', 'transparent', 'inherit', 'initial', 'unset'].includes(value.replace(/!\s*important/i, '').trim().toLowerCase())

function declarationsFit(css: string, linksOnly: boolean): boolean {
  return css.split(';').every(d => {
    const colon = d.indexOf(':')
    if (colon < 0) return true
    const name = d.slice(0, colon).trim().toLowerCase()
    const value = d.slice(colon + 1)
    if (name === 'background' || name === 'background-color' || name === 'background-image') return noBackground(value)
    if (name === 'color' || name === '-webkit-text-fill-color') return linksOnly || isDarkText(value)
    return true
  })
}

function sheetFits(css: string): boolean {
  const text = css.replace(/\/\*[\s\S]*?\*\/|<!--|-->/g, '')
  if (/@import/i.test(text)) return false
  // Innerste Blöcke, auch innerhalb von @media
  return [...text.matchAll(/([^{}]*)\{([^{}]*)\}/g)].every(([, selectors, body]) =>
    declarationsFit(body, selectors.split(',').every(s => linkSelector.test(s.trim()))))
}

const decode = (v: string) => v.replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')

/** Die Mail legt keine Hintergründe fest und als Schriftfarbe nur Schwarz oder dunkles Grau. */
export function darkTextOnly(html: string): boolean {
  for (const [, css] of html.matchAll(styleBlock)) if (!sheetFits(css)) return false
  const link = /^<a[\s/>]/i
  for (const [element] of html.replace(styleBlock, '').matchAll(tag)) {
    const attributes = element.slice(1, -1).replace(/^[^\s/]+/, '')
    for (const [, rawName, a, b, c] of attributes.matchAll(attribute)) {
      const name = rawName.toLowerCase()
      const value = decode(a ?? b ?? c ?? '')
      if (name === 'bgcolor' || name === 'background') return false
      if (name === 'style' && !declarationsFit(value, link.test(element))) return false
      if (name === 'color' && /^<font[\s/>]/i.test(element) && !isDarkText(value)) return false
      if (name === 'text' && /^<body[\s/>]/i.test(element) && !isDarkText(value)) return false
    }
  }
  return true
}

/** Eigene Farben der Mail überstimmen; ein !important im style-Attribut stünde darüber und wird deshalb entfernt. */
export const withoutImportantColor = (html: string) =>
  html.replace(tag, element => element.replace(/((?:^|[;"'\s])(?:-webkit-text-fill-)?color\s*:[^;"'>]*?)\s*!\s*important/gi, '$1'))

export const darkTextStyle = '@media screen{html{color-scheme:dark;background:transparent}body{background:transparent;color:#e6e6e6!important}'
  + 'body *:not(mark){color:inherit!important;-webkit-text-fill-color:currentcolor!important}a[href],a[href] *{color:#6cb8f6!important}}'
