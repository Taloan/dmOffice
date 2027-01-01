// Was Word und LibreOffice neben dem Text in die Zwischenablage legen: Zeichen und Liste der Kommentare, Zeichen und Text der Fuß- und Endnoten.
// Word bricht Angaben mitten im Wort um („mso-element:⏎comment-list“): vor dem Vergleich fällt aller Leerraum weg.
const styleOf = (el: Element) => (el.getAttribute('style') ?? '').replace(/\s+/g, '').toLowerCase()

/** Zeichen „[AB1]“ und die Liste der Kommentare am Ende entfernen; der kommentierte Text bleibt. Liefert, ob etwas da war */
export function dropComments(root: Element): boolean {
  const list = [...root.querySelectorAll('div,span,a')].filter(x => /(?:^|;)mso-element:comment-list/.test(styleOf(x)) || /(?:^|\s)(?:MsoCommentReference|msocomanchor|msocomoff)(?:\s|$)/i.test(x.getAttribute('class') ?? ''))
  list.forEach(x => x.remove())
  return list.length > 0
}

/** Eine Note: Stelle im Text, ihr Text am Ende, Endnote oder Fußnote, sign das Zeichen, wie es dasteht, mark ein eigenes Zeichen statt der Nummer */
export interface NoteRest { ref: Element; body: Element; end: boolean; sign: string; mark: string | null }
/** Noten, deren Zeichen und Text beide da sind. Im Text am Ende fällt das vorangestellte Zeichen weg */
export function takeNotes(root: Element): NoteRest[] {
  const out: NoteRest[] = [], bodies = new Map<string, Element | null>()
  for (const ref of root.querySelectorAll('a[href]')) {
    const m = /#(?:_(ftn|edn)(\d{1,6})|(sdfootnote|sdendnote)(\d{1,6})sym)$/i.exec(ref.getAttribute('href')!)
    if (!m) continue
    const kind = (m[1] ?? m[3]).toLowerCase(), id = kind + (m[2] ?? m[4])
    if (!bodies.has(id)) bodies.set(id, root.querySelector(`div[id="${id}"]`))
    const body = bodies.get(id)
    if (!body || body.contains(ref)) continue
    const text = (ref.textContent ?? '').trim(), sign = text.replace(/^\[(.*)\]$/, '$1')
    out.push({ ref, body, end: kind === 'edn' || kind === 'sdendnote', sign: text, mark: sign && sign.length <= 10 && !/^[\p{L}\p{N}]+$/u.test(sign) ? sign : null })
  }
  for (const [id, body] of bodies) body?.querySelectorAll('a[href]').forEach(a => { if (new RegExp(`#(?:_${id.replace(/\d+$/, '')}ref${/\d+$/.exec(id)![0]}|${id}anc)$`, 'i').test(a.getAttribute('href')!)) a.remove() })
  return out
}
/** Die Listen, in denen Word die Texte der Noten sammelt */
export const noteLists = (root: Element): Element[] => [...root.querySelectorAll('div')].filter(x => /(?:^|;)mso-element:(?:foot|end)note-list/.test(styleOf(x)))
/** Listen auflösen: Die Trennlinie fällt weg, was noch darin steht, bleibt als Text */
export function dropNoteLists(lists: Element[]) {
  for (const x of lists) { for (const y of [...x.children]) if (y.tagName === 'BR' || y.tagName === 'HR') y.remove(); x.replaceWith(...x.childNodes) }
}
