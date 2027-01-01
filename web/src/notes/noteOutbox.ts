// Text einer Notiz, der beim Verlassen des Editors nicht beim Server ankam: Er bleibt hier liegen und wird nachgesendet,
// bis er gespeichert ist - in der Notiz selbst oder, wenn sie ihn nicht mehr annimmt, als eigene Kopie. Nimmt der Server auch
// die Kopie nicht an, wird nicht weiter gesendet: Der Text bleibt liegen, bis die Person ihn sich geholt und entfernt hat.

/** Ausgang eines Speicherversuchs: angekommen, neuerer Stand auf dem Server, gerade nicht möglich (später noch einmal), abgelehnt. */
export type SendResult = 'ok' | 'stale' | 'wait' | 'refused'

/**
 * Was die Antwort des Servers für den Text bedeutet; null: gar keine Antwort.
 * Ohne Antwort, ohne Anmeldung (401), bei geschlossenem Tresor (423), gebremst (429) oder bei einem Fehler des Servers
 * kann derselbe Versuch später gelingen. Alles andere ändert sich durch Warten nicht.
 */
export const sendResult = (status: number | null): SendResult =>
  status === null || status === 401 || status === 423 || status === 429 || status >= 500 ? 'wait'
    : status < 300 ? 'ok' : status === 409 ? 'stale' : 'refused'

const VOID = /^(area|br|col|hr|img|input|source|wbr)$/i
/** Ein Block ohne die Unterschiede der Schreibweise: <br /> wie <br>, <p /> wie <p></p>, Zeichen statt ihrer Umschreibung. */
const plainBlock = (html: string) => html
  .replace(/<([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*?)\s*\/>/gi, (_, tag: string, rest: string) => VOID.test(tag) ? `<${tag}${rest}>` : `<${tag}${rest}></${tag}>`)
  .replace(/&nbsp;|&#160;|&#xa0;/gi, '\u00a0').replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/[ \t\r\n]+/g, ' ').trim()

/**
 * Steht in der Notiz schon, was gesendet wurde? Dann ist der „neuere Stand“ der eigene, dessen Antwort ausblieb.
 * Verglichen wird der ganze Inhalt; nur die Schreibweise darf abweichen. Im Zweifel ungleich: dann entsteht eine Kopie.
 */
export const sameBlocks = (mine: string[], theirs: string[]): boolean =>
  mine.map(plainBlock).join('') === theirs.map(plainBlock).join('')

/** Was aus dem Text wurde: wartet auf den Server, wartet auf den geschlossenen Tresor, in der Notiz gespeichert, als Kopie gesichert (Notiz inzwischen geändert bzw. nicht mehr beschreibbar), nirgends unterzubringen. */
export type Outcome = 'waiting' | 'locked' | 'saved' | 'copiedStale' | 'copiedRefused' | 'stuck'

export interface PendingNote {
  /** Adresse der Notizen (eigene oder die eines Tresors) und Nummer der Notiz */
  base: string
  id: number
  /** Die Anfrage, wie der Editor sie abgeschickt hat; null: nur noch als Kopie sichern */
  body: string | null
  /** Der ganze Inhalt für die Kopie */
  blocks: string[]
  text: string
  /** Ordner für die Kopie; geht das dort nicht, kommt sie zu den eigenen Notizen */
  folder: string | null
  /** kept: Der Text liegt auch auf dem Gerät und überdauert das Beenden */
  done: (how: Outcome, kept: boolean) => void
}

interface Entry extends PendingNote {
  /** Warum nur noch die Kopie bleibt */
  why?: 'stale' | 'refused'
  /** Schon angelegte, noch leere Kopie: beim nächsten Versuch keine zweite anlegen */
  copyId?: number
  /** Schon gemeldet: jede Lage nur einmal, nicht bei jedem Versuch */
  told?: Set<Outcome>
  /** Stand der Notiz schon mit dem Text verglichen: er weicht ab (oder die Notiz ist nicht mehr zu lesen) */
  compared?: boolean
  /** Vom Server endgültig abgelehnt, auch als Kopie: kein weiterer Versuch */
  stuck?: boolean
  /** Eintrag auf diesem Gerät (noteKeep.ts) und ob er dort wirklich liegt */
  key?: string
  kept?: boolean
}

/** Ablage auf diesem Gerät: put liefert false, wenn der Text dort nicht liegt */
export interface NoteStore {
  newKey: () => string
  put: (key: string, p: PendingNote & { why?: 'stale' | 'refused'; stuck?: boolean }) => boolean
  drop: (key: string) => void
}

/** Ein Text, den der Server nirgends annimmt: zum Sichern von Hand */
export type StuckNote = Pick<Entry, 'base' | 'id' | 'blocks' | 'text' | 'kept'>

/** Eine Anfrage an den Server (GET ohne Inhalt); ohne Antwort wirft sie. */
export type NoteRequest = (method: 'GET' | 'POST' | 'PUT', url: string, body: string) => Promise<{ status: number; data: any }>

/**
 * onSize: wie viele Texte liegen (n) und wie viele davon noch gesendet werden (open).
 * asSent: bringt Blöcke vom Server in die Schreibweise, in der der Editor seine eigenen schickt.
 * store: legt die Texte zusätzlich auf dem Gerät ab, bis sie angekommen sind.
 */
export function createNoteOutbox(request: NoteRequest, onSize: (n: number, open: number) => void = () => {}, asSent: (blocks: string[]) => string[] = b => b, store?: NoteStore) {
  const items: Entry[] = []
  const sized = () => onSize(items.length, items.filter(p => !p.stuck).length)
  const keep = (p: Entry) => { if (store) p.kept = store.put(p.key ??= store.newKey(), p) }
  const forget = (p: Entry) => { if (store && p.key) store.drop(p.key) }
  let run: Promise<void> = Promise.resolve()

  /** Letzte Antwort (null: keine): entscheidet, ob ein wartender Text auch die übrigen aufhält */
  let last: number | null = null
  const ask = async (method: 'GET' | 'POST' | 'PUT', url: string, body: string) => {
    try { const r = await request(method, url, body); last = r.status; return r } catch { last = null; return { status: null, data: null } }
  }

  const copy = async (p: Entry): Promise<SendResult | 'same'> => {
    // Neuerer Stand gemeldet: Ist es der eigene Text (nur die Antwort blieb aus), braucht es keine Kopie
    if (p.why === 'stale' && !p.compared && p.copyId === undefined) {
      const r = await ask('GET', `${p.base}/${p.id}`, '')
      const got = sendResult(r.status)
      if (got === 'wait') return 'wait'
      p.compared = true
      if (got === 'ok' && Array.isArray(r.data?.blocks) && r.data.blocks.every((b: unknown) => typeof b === 'string') && sameBlocks(p.blocks, asSent(r.data.blocks))) return 'same'
    }
    if (p.copyId === undefined) {
      let r = await ask('POST', p.base, JSON.stringify({ folder: p.folder }))
      // Im Ordner der Notiz nicht erlaubt (nur lesbar geteilt, Ordner weg): zu den eigenen Notizen
      if (p.folder !== null && sendResult(r.status) !== 'ok' && sendResult(r.status) !== 'wait') r = await ask('POST', p.base, JSON.stringify({ folder: null }))
      const made = sendResult(r.status)
      if (made !== 'ok') return made === 'wait' ? 'wait' : 'refused'
      if (typeof r.data?.id !== 'number') return 'refused'
      p.copyId = r.data.id
    }
    const r = await ask('PUT', `${p.base}/${p.copyId}/content`, JSON.stringify({ blocks: p.blocks.map(html => ({ html })), plain: p.text }))
    const put = sendResult(r.status)
    return put === 'ok' || put === 'wait' ? put : 'refused'
  }

  const tell = (p: Entry, how: Outcome) => { if (!(p.told ??= new Set()).has(how)) { p.told.add(how); p.done(how, !!p.kept) } }

  /**
   * Ein Durchgang in der Reihenfolge des Eingangs. Ohne Antwort, ohne Anmeldung oder gebremst endet er: die übrigen kämen auch nicht an.
   * Ein geschlossener Tresor hält nur seine eigenen Texte auf, ein Fehler des Servers nur den einer Notiz.
   */
  const pass = async () => {
    const held = new Set<string>()
    for (const p of [...items]) {
      // Spätere Texte derselben Notiz überholen den wartenden nicht
      if (p.stuck || held.has(p.base) || held.has(`${p.base}/${p.id}`)) continue
      let r: SendResult | 'same' = 'stale'
      if (p.body !== null) {
        r = sendResult((await ask('PUT', `${p.base}/${p.id}/content`, p.body)).status)
        if (r === 'stale' || r === 'refused') { p.body = null; p.why = r; keep(p) }
      }
      if (p.body === null) r = await copy(p)
      const inNote = r === 'same' || (p.body !== null && r === 'ok')
      if (r === 'same') r = 'ok'
      if (r === 'wait') {
        if (last === 423) { held.add(p.base); tell(p, 'locked'); continue }
        tell(p, 'waiting')
        if (last === null || last < 500) return
        held.add(`${p.base}/${p.id}`)
        continue
      }
      // Warten ändert an der Ablehnung nichts: liegen lassen, nicht weiter anfragen
      if (r !== 'ok') { p.stuck = true; keep(p); sized(); tell(p, 'stuck'); continue }
      items.splice(items.indexOf(p), 1)
      forget(p)
      sized()
      // Still gespeichert, wenn vorher nichts gemeldet wurde: das ist der gewöhnliche Lauf
      if (!inNote) p.done(p.why === 'refused' ? 'copiedRefused' : 'copiedStale', false)
      else if (p.told) p.done('saved', false)
    }
  }

  const flush = () => (run = run.then(pass, pass))

  return {
    /**
     * Nimmt einen Text auf und versucht es gleich. first: wie der Versuch des Editors ausging -
     * bei neuerem Stand oder Ablehnung bleibt nur die Kopie. key: Eintrag, unter dem der Text schon auf dem Gerät liegt.
     */
    add(p: PendingNote, first?: SendResult, key?: string) {
      const e: Entry = { ...p, key }
      if (first === 'stale' || first === 'refused') { e.body = null; e.why = first }
      keep(e)
      items.push(e)
      sized()
      return flush()
    },
    /** Texte vom letzten Mal, die noch auf dem Gerät liegen, wieder aufnehmen und nachsenden */
    resume(l: { key: string; note: PendingNote & { why?: 'stale' | 'refused'; stuck?: boolean } }[]) {
      for (const { key, note } of l) {
        const { base, id, body, blocks, text, folder, done, why, stuck } = note
        // told: Auch was gleich im ersten Versuch ankommt, wird gemeldet - die Person hat die Notiz zuletzt ohne diesen Text gesehen
        const e: Entry = { base, id, body, blocks, text, folder, done, why, stuck, key, told: new Set() }
        keep(e)
        items.push(e)
      }
      if (l.length) sized()
      return flush()
    },
    flush,
    /** Liegt für diese Notiz noch Text hier? */
    has: (base: string, id: number) => items.some(p => p.base === base && p.id === id),
    /** Liegt für diese Adresse noch Text, der dorthin gesendet wird? */
    holds: (base: string) => items.some(p => p.base === base && !p.stuck),
    /** Texte, die der Server nirgends annimmt, in der Reihenfolge des Eingangs */
    stuck: (): StuckNote[] => items.filter(p => p.stuck),
    /** Einen solchen Text entfernen - die Person hat ihn gesichert oder will ihn nicht mehr. */
    drop(p: StuckNote) {
      const i = items.findIndex(x => x === p && x.stuck)
      if (i < 0) return
      forget(items[i])
      items.splice(i, 1)
      sized()
    },
    get size() { return items.length },
  }
}
