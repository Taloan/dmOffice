// [feature:contacttree]
// Strukturbaum der Kontakte unter den Adressbüchern (Kennung contacttree): Ordner entstehen aus den Angaben der Kontakte.
// Technik und Dialog wie bei den Bäumen im DMS (shell/VirtualTree.tsx); gerechnet wird im Browser aus der geladenen Liste.
import { Button } from '@fluentui/react-components'
import { Add16Regular } from '@fluentui/react-icons'
import { useMemo, useState } from 'react'
import { Contact, featureOn } from '../api'
import { t } from '../i18n'
import { usePrefs } from '../prefs'
import { useNavStyles } from '../shell/nav'
import { TreeDef, TreeEditDialog, TreeNav, TreePick, TreeStep, buildTree, inPath } from '../shell/VirtualTree'

/** Gewählter Ordner samt den Ebenen seines Baums (die Kontaktliste filtert damit). */
export interface ContactTreePick extends TreePick { levels: string[] }

/** Ebenen, aus denen sich ein Baum zusammensetzt; Tags nur mit contacttags. */
export const contactLevels = () => ['tag', 'city', 'org', 'country', 'letter'].filter(l => l !== 'tag' || featureOn('contacttags'))
export const contactLevelLabel = (l: string): string => ({
  tag: t('Tags'), city: t('Ort'), org: t('Firma'), country: t('Land'), letter: t('Anfangsbuchstabe'),
} as Record<string, string>)[l] ?? l
export const defaultContactTrees = (): TreeDef[] => contactLevels().map(l => ({ name: contactLevelLabel(l), levels: [l] }))

const norm = (s: string) => s.trim().toLocaleLowerCase()
const firstLetter = (c: Contact) => {
  const s = (c.displayName || c.org || '').trim()
  let ch = ''
  try { for (const x of new Intl.Segmenter().segment(s)) { ch = x.segment; break } } catch { ch = Array.from(s)[0] ?? '' }
  ch = ch.toLocaleUpperCase()
  return /\p{L}/u.test(ch) ? ch : '#'
}

/** Ordner einer Ebene, unter denen der Kontakt steht (mehrere bei Tags, Orten und Ländern; „Ohne …“ bei fehlender Angabe). */
function stepsOf(c: Contact, level: string): TreeStep[] {
  const many = (values: string[], none: string): TreeStep[] => {
    const seen = new Map<string, string>()
    for (const v of values) { const k = norm(v ?? ''); if (k && !seen.has(k)) seen.set(k, v.trim()) }
    return seen.size ? [...seen].map(([key, name]) => ({ level, key, name })) : [{ level, key: null, name: none }]
  }
  if (level === 'tag') return many(c.categories ?? [], t('Ohne Tag'))
  if (level === 'city') return many((c.addresses ?? []).map(a => a.city), t('Ohne Ort'))
  if (level === 'country') return many((c.addresses ?? []).map(a => a.country), t('Ohne Land'))
  if (level === 'org') return many([c.org ?? ''], t('Ohne Firma'))
  const l = firstLetter(c)
  return [{ level, key: l, name: l }]
}

/** Alle Pfade, unter denen ein Kontakt in einem Baum mit diesen Ebenen steht. */
export function contactPaths(c: Contact, levels: string[]): TreeStep[][] {
  let out: TreeStep[][] = [[]]
  for (const l of levels) { const s = stepsOf(c, l); out = out.flatMap(p => s.map(x => [...p, x])) }
  return out
}

/** Passt der Kontakt zum gewählten Ordner? */
export const contactInTree = (c: Contact, pick: ContactTreePick) => inPath(contactPaths(c, pick.levels), pick.path)

export function useContactTrees(): { trees: TreeDef[]; save: (list: TreeDef[]) => void } {
  const { prefs, update } = usePrefs()
  const own = (prefs.contactTrees ?? []).filter(tr => tr.levels.every(l => contactLevels().includes(l)))
  return { trees: own.length ? own : defaultContactTrees(), save: list => update({ contactTrees: list }) }
}

/** Abschnitt „Bäume“ unter den Adressbüchern; contacts: die Kontakte des gewählten Adressbuchs bzw. aller. */
export function ContactTrees({ contacts, active, onPick }: { contacts: Contact[] | null; active: ContactTreePick | null; onPick: (p: ContactTreePick | null) => void }) {
  const nv = useNavStyles()
  const { trees, save } = useContactTrees()
  const [editing, setEditing] = useState<number | null | undefined>(undefined)
  const nodes = useMemo(() => trees.map(tr => contacts ? buildTree(contacts, c => c.id, c => contactPaths(c, tr.levels)) : null), [trees, contacts])
  return <>
    <div className={nv.section}>
      <span style={{ flex: 1 }}>{t('Bäume')}</span>
      <Button appearance="transparent" size="small" icon={<Add16Regular />} aria-label={t('Neuer Baum')} title={t('Neuer Baum')} onClick={() => setEditing(null)} />
    </div>
    <TreeNav trees={trees} nodes={i => nodes[i]} openKey="dmoffice.contacts.trees" active={active} onEdit={setEditing}
      onPick={p => {
        // Erneuter Klick auf den gewählten Ordner hebt den Filter auf
        if (active && active.tree === p.tree && active.path.length === p.path.length && active.path.every((s, i) => s.level === p.path[i].level && s.key === p.path[i].key)) onPick(null)
        else onPick({ ...p, levels: trees[p.tree].levels })
      }} />
    {editing !== undefined && <TreeEditDialog trees={trees} index={editing} levels={contactLevels()} label={contactLevelLabel} initial={[contactLevels()[0]]}
      onSave={list => { save(list); onPick(null); setEditing(undefined) }} onClose={() => setEditing(undefined)} />}
  </>
}
// [/feature:contacttree]
