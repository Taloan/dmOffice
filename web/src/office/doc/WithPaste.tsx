// [feature:officeribbon]
// „Inhalte einfügen …“ im Menüband des Dokuments. Der Dialog hängt nicht am Knopf, denn eine zusammengeklappte Gruppe schließt sich mit dem Klick.
import type { Command } from 'prosemirror-state'
import { type ReactNode, useState } from 'react'
import { t } from '../../i18n'
import { PASTE_BLOCKED } from '../words.ts'
import { type ClipData, readClipboard } from '../clipIn.ts'
import { parseTsv, toTsv } from '../grid.ts'
import { PasteDialog } from '../PasteDialog'
import { type PasteWish, turnRows } from '../pasteSpecial.ts'
import { MAX_TURNED, prepareHtml } from './pasteSpecial.ts'

const NONE = () => t('In der Zwischenablage ist nichts zum Einfügen.')
/** paste: der gewöhnliche Knopf „Einfügen“, er nimmt auch Bilder */
export function WithPaste({ run, focus, paste, children }: { run: (c: Command) => void; focus: () => void; paste?: () => void; children: (open: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false), close = () => { setOpen(false); setTimeout(focus) }
  const ok = async ({ kind, swap }: PasteWish): Promise<string | null> => {
    if (kind === 'all' && !swap && paste) { setOpen(false); paste(); return null }
    let d: ClipData
    try { d = await readClipboard(navigator.clipboard) } catch { return t(PASTE_BLOCKED) }
    let html = '', text = ''
    if (kind === 'text') {
      if (!d.text) return NONE()
      if (swap && !d.text.includes('\t')) return t('In der Zwischenablage ist keine Tabelle.')
      text = swap ? toTsv(turnRows(parseTsv(d.text), '')) : d.text
    } else if (d.html) {
      const x = prepareHtml(d.html, kind === 'values', swap)
      if ('no' in x) return x.no === 'none' ? t('In der Zwischenablage ist keine Tabelle.') : t('Getauscht hätte die Tabelle zu viele Spalten. Möglich sind bis zu {n}.', { n: MAX_TURNED })
      html = x.html
    } else if (!d.text) return NONE()
    else if (swap) return t('In der Zwischenablage ist keine Tabelle.')
    else text = d.text
    run((_s, _d, v) => !!v && (html ? v.pasteHTML(html) : v.pasteText(text)))
    close()
    return null
  }
  return <>{children(() => setOpen(true))}
    {open && <PasteDialog hints={{ all: t('Mit Formatierung, Tabellen rechnen weiter'), text: t('Ohne Formatierung, wie Strg+Umschalt+V'), values: t('Rechnende Tabellen kommen ohne Formeln an') }} onOk={ok} onClose={close} />}</>
}
// [/feature:officeribbon]
