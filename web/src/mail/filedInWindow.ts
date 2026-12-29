// Eine Mail im eigenen Fenster gelöscht oder nach Junk gelegt: Das Fenster schließt sich, Meldung und „Rückgängig“ zeigt das Hauptfenster.
import type { MailItem } from '../api'

export interface Filed {
  item: MailItem
  to: 'trash' | 'junk'
  /** Mit dem Klick neu gemeldet: „Rückgängig“ nimmt auch die Meldung zurück */
  changed?: boolean
  /** Meldung neben „Rückgängig“ */
  text?: string
}

/** Löscht der Server die Mail endgültig, statt sie in den Papierkorb zu legen? Im Papierkorb und in Postfächern ohne Papierkorb. */
export const deletedForGood = (folders: { path: string; special: string | null }[], folder: string) => {
  const trash = folders.find(f => f.special === 'trash')
  return !trash || trash.path === folder
}

/** Eine verschobene Mail am neuen Platz suchen, bis der Abgleich sie dort eingetragen hat. null: nicht mehr nötig (wanted) oder nach
 *  etwa zwei Minuten nicht gefunden. Ohne Anmeldung oder Zugriff (401, 403) endet die Suche gleich mit dem Fehler. */
export async function untilFound<T>(find: () => Promise<T>, wanted: () => boolean, wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))): Promise<T | null> {
  for (let ms = 500, waited = 0; wanted() && waited < 120000; waited += ms, ms = Math.min(ms * 1.5, 10000)) {
    const row = await find().catch(e => { if ([401, 403].includes(e?.status)) throw e; return null })
    if (!wanted()) break
    if (row) return row
    await wait(ms)
  }
  return null
}

type MailAt = Pick<MailItem, 'account' | 'messageId' | 'folder' | 'uid'>
/** Adresse des Mailfensters */
export const mailHash = (m: MailAt) => `#/popup/mail/${[m.account, m.messageId ?? '', m.folder, String(m.uid)].map(encodeURIComponent).join('/')}`
/** Auch die frühere Form ohne Ordner und Nummer */
export function readMailHash(hash: string): { account: string; messageId: string; folder?: string; uid?: number } | null {
  const m = hash.match(/^#\/popup\/mail\/([^/]+)\/([^/]+)(?:\/([^/]+)\/(\d+))?$/)
  if (!m) return null
  try { return { account: decodeURIComponent(m[1]), messageId: decodeURIComponent(m[2]), ...(m[3] ? { folder: decodeURIComponent(m[3]), uid: Number(m[4]) } : {}) } } catch { return null }
}
/** Dieselbe Mail an anderer Stelle? Die Message-ID allein reicht nicht, sie kann doppelt vorkommen. */
export const sameMail = (a: Pick<MailItem, 'subject' | 'from'>, b: Pick<MailItem, 'subject' | 'from'>) => a.subject === b.subject && (a.from?.address ?? '') === (b.from?.address ?? '')

type Opener = { __dmFiled?: (f: Filed) => void } | null | undefined

/** false: kein Hauptfenster mit E-Mail offen */
export function tellFiled(opener: unknown, f: Filed): boolean {
  try {
    const show = (opener as Opener)?.__dmFiled
    if (!show) return false
    show(f)
    return true
  } catch { return false }
}

/** Das Hauptfenster nimmt solche Mails an; gibt die Abmeldung zurück. */
export function onFiled(win: unknown, show: (f: Filed) => void): () => void {
  const w = win as NonNullable<Opener>
  w.__dmFiled = show
  return () => { if (w.__dmFiled === show) delete w.__dmFiled }
}
