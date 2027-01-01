// [feature:doctrack]
// Schreiben im Modus „Änderungen nachverfolgen“ (Feld track am Dokument, trackChanges.ts): Aus Tippen, Einfügen und Löschen werden
// Änderungen. Das Plugin ändert eine Transaktion nicht, sondern ergänzt sie (appendTransaction) und bleibt damit auch für Eingaben
// aus Browser und Eingabemethoden richtig:
//   - Gelöschtes wird an dieselbe Stelle zurückgesetzt und als gelöscht markiert (Absatzmarken über das Feld trk). Text, den derselbe
//     Verfasser selbst eingefügt hat, verschwindet wirklich.
//   - Eingefügtes bekommt die Markierung „ins“; neu entstandene Absatzmarken (Eingabetaste) das Feld trk.
//   - Nicht verfolgt werden: Schritte aus Rückgängig und Wiederholen, Schritte anderer beim gemeinsamen Bearbeiten (kommen schon fertig an),
//     Reparaturen, Formatänderungen sowie das Löschen ganzer Blöcke ohne Text (rechnende Tabelle, Diagramm, Verzeichnis).
// Die angehängten Schritte stehen im selben Eintrag des Verlaufs und werden beim gemeinsamen Bearbeiten wie eigene Schritte gesendet.
import { Fragment, type Mark, type Node, type Slice } from 'prosemirror-model'
import { Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state'
import { isHistoryTransaction } from 'prosemirror-history'
import { Mapping, ReplaceStep, type StepMap } from 'prosemirror-transform'
import { type BlockTrack, joinAt, newTrackId, nowIso, type Track, TRACKED } from './trackChanges.ts'

export const trackKey = new PluginKey('doctrack')
/** Kennzeichnet, was das Plugin selbst angehängt hat */
export { TRACKED } from './trackChanges.ts'
/** Kennzeichen von Schritten anderer beim gemeinsamen Bearbeiten (together.ts: REMOTE) */
const REMOTE = 'dmRemote'
const BLOCK_ATOMS = new Set(['calc', 'chartfig', 'toc'])

export interface TrackOptions {
  /** Name des Verfassers; leer: unbekannt */
  by: () => string | undefined
  /** Zeitpunkt als ISO-Text (für Tests) */
  now?: () => string
}

const mine = (tr: Transaction) => tr.docChanged && !tr.getMeta(REMOTE) && !isHistoryTransaction(tr) && !tr.getMeta(TRACKED) && !tr.getMeta('appendedTransaction') && tr.getMeta('addToHistory') !== false
const hasAtom = (f: Fragment) => { let found = false; f.descendants(n => { if (BLOCK_ATOMS.has(n.type.name)) found = true; return !found }); return found }

export function trackPlugin(o: TrackOptions): Plugin {
  const now = o.now ?? nowIso
  return new Plugin({
    key: trackKey,
    appendTransaction(trs, oldState, newState) {
      if (!oldState.doc.attrs.track || !trs.some(mine)) return null
      const types = newState.schema.marks, me = o.by() ?? '', insT = types.ins, delT = types.del
      if (!insT || !delT) return null
      const list: { step: ReplaceStep; before: Node; own: boolean }[] = [], maps: StepMap[] = []
      for (const tr of trs) {
        const own = mine(tr)
        tr.steps.forEach((step, i) => { maps.push(step.getMap()); list.push({ step: step as ReplaceStep, before: tr.docs[i], own: own && step instanceof ReplaceStep }) })
      }
      const full = new Mapping(maps), nt = newState.tr
      nt.setMeta(TRACKED, true)

      /** Angaben für eine neue Änderung: die des Nachbarn desselben Verfassers, sonst neue */
      const trackFor = (type: Mark['type'], a: number, b: number): Track => {
        const near = (n: Node | null | undefined) => n?.marks.find(m => m.type === type && m.attrs.by === me)
        const m = near(nt.doc.resolve(a).nodeBefore) ?? near(nt.doc.resolve(b).nodeAfter)
        return m ? { id: m.attrs.id, by: m.attrs.by, at: m.attrs.at } : { id: newTrackId(), by: me, at: now() }
      }
      const markInline = (a: number, b: number, mark: Mark, skip?: Mark['type']) => {
        nt.doc.nodesBetween(a, b, (n, pos) => {
          if (!n.isInline) return true
          if (skip && n.marks.some(m => m.type === skip)) return false
          nt.addMark(Math.max(pos, a), Math.min(pos + n.nodeSize, b), mark)
          return false
        })
      }
      /** Absätze, deren Marke im Bereich liegt, als verfolgt kennzeichnen */
      const markBlocks = (a: number, b: number, k: 'ins' | 'del', t: Track, keep?: (trk: BlockTrack | null) => boolean) => {
        const at: number[] = []
        nt.doc.nodesBetween(a, b, (n, pos) => {
          if (!n.isTextblock) return true
          const e = pos + n.nodeSize - 1
          if (e >= a && e < b && !(keep && keep(n.attrs.trk))) at.push(pos)
          return false
        })
        for (const pos of at) nt.setNodeAttribute(pos, 'trk', { ...t, k })
      }
      let cursor: number | null = null

      for (let s = list.length - 1; s >= 0; s--) {
        const x = list[s]
        if (!x.own) continue
        const { from, to, slice } = x.step as ReplaceStep & { slice: Slice }
        const rest = full.slice(s + 1), steps0 = nt.steps.length
        const a0 = nt.mapping.map(rest.map(from, 1), 1), b0 = Math.max(a0, nt.mapping.map(rest.map(from + slice.size, -1), -1))
        const deleted = to > from ? x.before.slice(from, to) : null
        // 1. Gelöschtes zurücksetzen und als gelöscht markieren
        if (deleted && !hasAtom(deleted.content)) {
          const sizeBefore = nt.doc.content.size, k = nt.steps.length
          try { nt.replace(a0, a0, deleted) } catch { /* bleibt gelöscht */ }
          if (nt.steps.length > k) {
            const d = nt.doc.content.size - sizeBefore
            // Eigener, noch nicht angenommener Text und eigene Absatzmarken verschwinden wirklich
            const cuts: { from: number; to: number; join?: boolean; start?: number }[] = []
            nt.doc.nodesBetween(a0, a0 + d, (n, pos) => {
              if (n.isInline) {
                if (n.marks.some(m => m.type === insT && m.attrs.by === me)) cuts.push({ from: Math.max(pos, a0), to: Math.min(pos + n.nodeSize, a0 + d) })
                return false
              }
              const trk = n.isTextblock && n.attrs.trk as BlockTrack | null, e = pos + n.nodeSize - 1
              if (trk && trk.k === 'ins' && trk.by === me && e >= a0 && e < a0 + d) cuts.push({ from: e, to: e + 2, join: true, start: pos })
              return true
            })
            cuts.sort((p, q) => q.from - p.from)
            const k2 = nt.steps.length
            for (const c of cuts) { if (c.join) { if (!joinAt(nt, c.from)) nt.setNodeAttribute(c.start!, 'trk', null) } else nt.delete(c.from, c.to) }
            const end = nt.mapping.slice(k2).map(a0 + d, -1)
            if (end > a0) {
              const t = trackFor(delT, a0, end)
              markInline(a0, end, delT.create(t), delT)
              markBlocks(a0, end, 'del', t, trk => !!trk && trk.k === 'del')
            }
            const single = list.filter(y => y.own).length === 1 && !slice.size
            if (single) {
              const sel = oldState.selection
              cursor = sel.empty && sel.head === to ? a0 : Math.max(a0, end)
            }
          }
        }
        // 2. Eingefügtes markieren; Marken beim Einfügen mitgebrachter Änderungen fallen weg
        if (slice.size) {
          const m = nt.mapping.slice(steps0), a1 = m.map(a0, 1), b1 = Math.max(a1, m.map(b0, -1))
          if (b1 > a1) {
            nt.removeMark(a1, b1, delT); nt.removeMark(a1, b1, insT)
            const t = trackFor(insT, a1, b1)
            markInline(a1, b1, insT.create(t))
            markBlocks(a1, b1, 'ins', t)
          }
        }
      }
      if (!nt.docChanged) return null
      if (cursor !== null) nt.setSelection(TextSelection.near(nt.doc.resolve(Math.min(cursor, nt.doc.content.size)), -1))
      return nt
    },
  })
}
// [/feature:doctrack]
