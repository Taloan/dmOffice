/** Leerzeichen an jedem Zeilenwechsel, auch vor einem öffnenden Absatz: Der Editor schreibt „Viele Grüße<div>Max</div>“. */
export const spaced = (html: string) => html.replace(/<br\s*\/?>|<\/?(div|p|li|h\d|tr|blockquote)(?=[\s>])[^>]*>/gi, m => ' ' + m)
