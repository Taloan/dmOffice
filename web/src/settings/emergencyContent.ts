// Was ein Notfallpaket gewährt, in der Sprache der Oberfläche - der Server liefert die Teile (parts), „content“ ist die deutsche Fassung.
import { t } from '../i18n'

export type ContentPart = { kind: 'folders'; names: string[] } | { kind: 'text' } | { kind: 'files'; count: number } | { kind: 'account' } | { kind: 'admin' }

const list = (x: string[]) => x.length <= 1 ? x.join('') : t('{a} und {b}', { a: x.slice(0, -1).join(', '), b: x[x.length - 1] })

/** Lesbarer Umfang, etwa „die Ordner „Verträge“ und „Versicherungen“ (lesen) und das ganze Konto“. */
export function contentText(parts: ContentPart[] | undefined, fallback: string): string {
  if (!parts) return fallback
  if (parts.length === 0) return t('nichts')
  return list(parts.map(p => {
    switch (p.kind) {
      case 'folders': return t(p.names.length === 1 ? 'den Ordner {names} (lesen)' : 'die Ordner {names} (lesen)', { names: list(p.names.map(n => t('„{name}“', { name: n }))) })
      case 'text': return t('den Notfalltext')
      case 'files': return p.count === 1 ? t('eine Datei') : t('{n} Dateien', { n: p.count })
      case 'account': return t('das ganze Konto')
      case 'admin': return t('Verwaltungsrechte')
    }
  }))
}
