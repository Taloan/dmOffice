// Mails mit eigenen Regeln für den Dunkelmodus: angezeigt wird immer die helle Fassung der Mail, das Abdunkeln
// übernimmt dmOffice. Sonst wirkt beides zugleich, und die Regeln der Mail greifen nur zum Teil (id-Angaben
// entfallen beim Bereinigen) – etwa schwarze Schrift auf schwarzem Grund. Nur die Anzeige, die Mail bleibt unverändert.

const styleElement = /<style\b[^>]*>[\s\S]*?<\/style>/gi
const schemeQuery = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi

/** Regeln für „dunkel“ treffen nie zu, Regeln für „hell“ immer. */
export const asLightMail = (html: string) =>
  html.replace(styleElement, block => block.replace(schemeQuery, (_, scheme: string) =>
    scheme.toLowerCase() === 'dark' ? '(max-width:0px)' : '(min-width:0px)'))
