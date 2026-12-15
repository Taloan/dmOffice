// Virtuelle Bäume des Inventars in der Abschnittsleiste des Haushalts (Kennung hhitems, docs/inventar-konzept.md Entscheidung 8).
// Gleiche Technik wie die Bäume im DMS (shell/VirtualTree.tsx); die Bäume speichert jeder Benutzer für sich (prefs.invTrees).
import { Button, MenuDivider, MenuItem } from '@fluentui/react-components'
import { Add16Regular, Add20Regular, Delete20Regular, Rename20Regular } from '@fluentui/react-icons'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { usePrefs } from '../prefs'
import { ContextMenu, askConfirm, askText, useContextMenu } from '../shell/context'
import { useNavStyles } from '../shell/nav'
import { TreeDef, TreeEditDialog, TreeNav, TreePick, TreeStep, buildTree } from '../shell/VirtualTree'
import {
  INV_LEVELS, InvList, Meta, Place, defaultInvTrees, invCategoryItems, invCategoryName, invLevelLabel, invNewestFirst, invPaths, invUrl,
} from './inventory'
import { Household } from './model'

/** Gewählter Ordner samt Ebenen seines Baums (die Liste filtert damit) und Überschrift „Baum › Ordner“. */
export interface InvTreePick extends TreePick { levels: string[]; title: string }

export function useInvTrees(): { trees: TreeDef[]; save: (list: TreeDef[]) => void } {
  const { prefs, update } = usePrefs()
  return { trees: prefs.invTrees?.length ? prefs.invTrees : defaultInvTrees(), save: list => update({ invTrees: list }) }
}

export const treeTitle = (tree: TreeDef, path: TreeStep[]) => [tree.name, ...path.map(p => p.name)].join(' › ')

/** Ordner, die auch ohne Gegenstände erscheinen, damit sie sich umbenennen und löschen lassen: Orte und Kategorien der obersten Ebene. */
function emptyFolders(level: string, meta: Meta): TreeStep[][] {
  if (level === 'category') return invCategoryItems(meta.categories).map(c => [{ level, key: c.id, name: c.label }])
  if (level !== 'place') return []
  return meta.places.map(x => {
    const chain: TreeStep[] = []
    for (let p: Place | undefined = x; p && chain.length < 20; p = meta.places.find(a => a.id === p!.parent)) chain.unshift({ level, key: String(p.id), name: p.name })
    return chain
  })
}

/**
 * Abschnitt „Bäume“ unter dem Inventar; version: nach Änderungen im Inventar neu laden. Orte und Kategorien lassen sich über das
 * Kontextmenü ihres Ordners ändern; onChanged meldet das, onRevise passt den gewählten Ordner an.
 */
export function InventoryTrees({ h, version, active, onPick, onChanged, onRevise }: {
  h: Household; version: number; active: InvTreePick | null; onPick: (p: InvTreePick) => void
  onChanged: () => void; onRevise: (f: (p: InvTreePick) => InvTreePick | null) => void
}) {
  const nv = useNavStyles()
  const { fail } = useApp()
  const cm = useContextMenu<TreeStep>()
  const { trees, save } = useInvTrees()
  const [data, setData] = useState<{ list: InvList; meta: Meta } | null>(null)
  const [editing, setEditing] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    Promise.all([api.get<InvList>(invUrl(h.id) + '?status=all'), api.get<Meta>(invUrl(h.id) + '/meta')])
      .then(([list, meta]) => { if (live) setData({ list, meta }) }).catch(() => { /* Bäume bleiben leer */ })
    return () => { live = false }
  }, [h.id, version])
  const ctx = useMemo(() => data && { places: data.meta.places, categories: data.meta.categories, members: h.members }, [data, h.members])
  const nodes = useMemo(() => trees.map(tr => data && ctx
    ? buildTree(data.list.items, r => r.item.id, r => invPaths(r, tr.levels, ctx), invNewestFirst, emptyFolders(tr.levels[0], data.meta)) : null), [trees, data, ctx])

  const same = (a: TreeStep, b: TreeStep) => a.level === b.level && a.key === b.key
  const renamed = (step: TreeStep, name: string) => onRevise(a => {
    if (!a.path.some(x => same(x, step))) return a
    const path = a.path.map(x => same(x, step) ? { ...x, name } : x)
    return { ...a, path, title: treeTitle(trees[a.tree], path) }
  })
  // Der gewählte Ordner fällt weg: wieder das ganze Inventar zeigen
  const removed = (step: TreeStep) => onRevise(a => a.path.some(x => same(x, step)) ? null : a)

  /** Änderung am Server nach frischem Stand der Orte und Kategorien. */
  const change = async (f: (meta: Meta) => Promise<unknown>) => {
    try { await f(await api.get<Meta>(invUrl(h.id) + '/meta')); onChanged() } catch (e) { fail(e) }
  }
  const placeUrl = (id: string) => `${invUrl(h.id)}/places/${id}`
  const addPlace = async (step: TreeStep) => {
    const name = await askText(t('Neuer Unterort'), '', t('Name'), t('Anlegen'))
    if (name?.trim()) await change(() => api.post(`${invUrl(h.id)}/places`, { name, parent: Number(step.key) }))
  }
  const rename = async (step: TreeStep) => {
    const place = step.level === 'place'
    const name = (await askText(place ? t('Ort umbenennen') : t('Kategorie umbenennen'), step.name, t('Name'), t('Umbenennen')))?.trim()
    if (!name || name === step.name) return
    await change(async meta => {
      if (place) await api.put(placeUrl(step.key!), { name, parent: meta.places.find(p => String(p.id) === step.key)?.parent ?? null })
      else await api.put(`/api/household/${h.id}/settings`, { categories: meta.categories.map(c => c.id === step.key ? { ...c, name } : c), all: true })
      renamed(step, name)
    })
  }
  const remove = async (step: TreeStep) => {
    const place = step.level === 'place'
    const cats = data?.meta.categories ?? []
    const name = place ? step.name : invCategoryName(cats, step.key)
    const text = place ? t('„{name}“ löschen? Unterorte und Gegenstände rücken eine Ebene nach oben. Das lässt sich nicht rückgängig machen.', { name })
      : cats.find(c => c.id === step.key)?.inventoryOnly ? t('„{name}“ löschen? Gegenstände mit dieser Kategorie stehen dann ohne Kategorie da. Das lässt sich nicht rückgängig machen.', { name })
        : t('„{name}“ löschen? Buchungen mit dieser Kategorie zeigen dann „Unbekannt“, Gegenstände im Inventar stehen ohne Kategorie da.', { name })
    if (!await askConfirm(place ? t('Ort löschen') : t('Kategorie löschen'), text, t('Löschen'))) return
    await change(async meta => {
      if (place) await api.del(placeUrl(step.key!))
      else await api.put(`/api/household/${h.id}/settings`, { categories: meta.categories.filter(c => c.id !== step.key), all: true })
      removed(step)
    })
  }
  const menu = (e: React.MouseEvent, path: TreeStep[]) => {
    const step = path[path.length - 1]
    // „Ohne Ort“, „Ohne Kategorie“ und die übrigen Ebenen haben nichts zu ändern
    if ((step.level === 'place' || step.level === 'category') && step.key !== null) cm.open(e, step)
  }
  const target = cm.ctx?.data

  return <>
    <div className={nv.section}>
      <span style={{ flex: 1 }}>{t('Inventar-Bäume')}</span>
      <Button appearance="transparent" size="small" icon={<Add16Regular />} aria-label={t('Neuer Baum')} title={t('Neuer Baum')} onClick={() => setEditing(null)} />
    </div>
    <TreeNav trees={trees} nodes={i => nodes[i]} openKey={`dmoffice.household.inventory.trees.${h.id}`}
      active={active} onEdit={setEditing} onFolderMenu={menu}
      onPick={p => onPick({ ...p, levels: trees[p.tree].levels, title: treeTitle(trees[p.tree], p.path) })} />
    {editing !== undefined && <TreeEditDialog trees={trees} index={editing} levels={INV_LEVELS} label={invLevelLabel} initial={['category']}
      hint={t('Die Ordner ergeben sich aus den Angaben der Gegenstände und ihrer Exemplare. Ein Gegenstand mit mehreren Exemplaren kann in mehreren Ordnern stehen. Ausgeschiedene Exemplare erscheinen nur in Bäumen mit der Ebene Status.')}
      onSave={list => { save(list); setEditing(undefined) }} onClose={() => setEditing(undefined)} />}
    <ContextMenu at={cm.ctx?.at} onClose={cm.close}>
      {target?.level === 'place' && <MenuItem icon={<Add20Regular />} onClick={() => addPlace(target)}>{t('Neuer Unterort')}</MenuItem>}
      <MenuItem icon={<Rename20Regular />} onClick={() => target && rename(target)}>{t('Umbenennen')}</MenuItem>
      <MenuDivider />
      {/* „Sonstiges“ nimmt die Differenz auf und bleibt */}
      <MenuItem icon={<Delete20Regular />} disabled={target?.level === 'category' && target.key === 'other'}
        onClick={() => target && remove(target)}>{t('Löschen')}</MenuItem>
    </ContextMenu>
  </>
}
