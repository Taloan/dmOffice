// Speichern der Domains der Catchall-Aliase (CatchallDomainsPage.tsx): Der Server nimmt immer die ganze Liste entgegen. Zwei schnelle
// Änderungen gehen deshalb nacheinander hinaus, jede auf dem zuletzt vom Server bestätigten Stand. Angezeigt wird dieser Stand mit den noch
// offenen Änderungen; scheitert eine, fällt nur sie weg. Ohne Oberfläche (tests/siteSaver.test.ts).
import type { AliasSite, AliasState } from '../mail/AliasDialog'

type Edit = (list: AliasSite[]) => AliasSite[]
export interface SiteSaver { load(): Promise<void>; save(edit: Edit): Promise<boolean> }

export function siteSaver(o: {
  get(): Promise<AliasState>; put(list: AliasSite[]): Promise<AliasState>; list(st: AliasState): AliasSite[]
  show(st: AliasState): void; fail(e: unknown): void; saved(): void
}): SiteSaver {
  let known: AliasState | null = null, open: Edit[] = [], tail: Promise<unknown> = Promise.resolve(), loads = 0, saves = 0, missed = false
  const draw = () => { if (known) o.show(open.length ? { ...known, sites: open.reduce((l, e) => e(l), o.list(known)) } : known) }
  // Wurde während des Ladens gespeichert, zeigt die Antwort womöglich den Stand davor: nicht anzeigen, sondern neu laden
  const load = async (quiet = false): Promise<void> => {
    const at = ++loads, before = saves
    try {
      const st = await o.get()
      if (at !== loads) return
      if (open.length) missed = true
      else if (before !== saves) await load(quiet)
      else { known = st; draw() }
    } catch (e) { if (!quiet) o.fail(e) }
  }
  const run = async (edit: Edit) => {
    let ok = false
    try { known = await o.put(edit(o.list(known!))); ok = true } catch (e) { o.fail(e) }
    open = open.filter(e => e !== edit); saves++
    draw()
    if (ok) o.saved()
    if (!open.length && (missed || !ok)) { missed = false; await load(true) }
    return ok
  }
  return {
    load: () => load(),
    save(edit) {
      if (!known) return Promise.resolve(false)
      open.push(edit); draw()
      const done = tail.then(() => run(edit))
      tail = done
      return done
    },
  }
}
