// Virtuelle Bäume wie im DMS (Kennung hhitems): Ordner entstehen aus den Angaben der Einträge, nicht aus einem Speicherort.
// Jeder Baum ist eine frei gewählte Folge von Ebenen; ein Eintrag mit mehreren Werten einer Ebene steht unter jedem davon.
// Darstellung und Bearbeiten-Dialog entsprechen den Bäumen im DMS (dms/DmsView.tsx: treeHeads, treeRows, TreeDialog).
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Text, mergeClasses,
} from '@fluentui/react-components'
import { ChevronDown16Regular, ChevronRight16Regular, Delete20Regular, Folder20Regular, Settings20Regular, TextBulletListTree20Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { t } from '../i18n'
import { pressable, useNavStyles } from './nav'

/** Ein Schritt im Pfad: Ebene und Wert (null = ohne Angabe). */
export interface TreeStep { level: string; key: string | null; name: string }
export interface TreeNode extends TreeStep { count: number; children: TreeNode[] }
export interface TreeDef { name: string; levels: string[] }

const stepId = (s: { level: string; key: string | null }) => `${s.level}:${s.key ?? ''}`
export const pathId = (path: { level: string; key: string | null }[]) => path.map(stepId).join('/')

/**
 * Baum aus Einträgen: paths liefert je Eintrag alle Pfade, unter denen er steht (etwa je Exemplar oder je Tag einen).
 * Gezählt wird jeder Eintrag je Ordner einmal; sortiert nach Name, „ohne Angabe“ (key null) zuletzt, Zeiträume absteigend.
 * empty: Ordner, die auch ohne Einträge erscheinen (Anzahl 0).
 */
export function buildTree<T>(rows: T[], id: (r: T) => string | number, paths: (r: T) => TreeStep[][], newestFirst: (level: string) => boolean = () => false,
  empty: TreeStep[][] = []): TreeNode[] {
  interface Raw { step: TreeStep; ids: Set<string | number>; kids: Map<string, Raw> }
  const root = new Map<string, Raw>()
  const add = (path: TreeStep[], entry?: string | number) => {
    let level = root
    for (const step of path) {
      const k = stepId(step)
      let n = level.get(k)
      if (!n) { n = { step, ids: new Set(), kids: new Map() }; level.set(k, n) }
      if (entry !== undefined) n.ids.add(entry)
      level = n.kids
    }
  }
  for (const r of rows) for (const path of paths(r)) add(path, id(r))
  for (const path of empty) add(path)
  const out = (m: Map<string, Raw>): TreeNode[] => [...m.values()]
    .sort((a, b) => (a.step.key === null ? 1 : 0) - (b.step.key === null ? 1 : 0)
      || (newestFirst(a.step.level) ? (b.step.key ?? '').localeCompare(a.step.key ?? '') : a.step.name.localeCompare(b.step.name, undefined, { numeric: true })))
    .map(n => ({ ...n.step, count: n.ids.size, children: out(n.kids) }))
  return out(root)
}

/** Passt ein Eintrag zum Ordner? Jeder Schritt des Ordnerpfads muss in einem Pfad des Eintrags vorkommen (Reihenfolge wie im Baum). */
export function inPath(paths: TreeStep[][], folder: { level: string; key: string | null }[]): boolean {
  return paths.some(p => folder.every((f, i) => p[i] && p[i].level === f.level && p[i].key === f.key))
}

/** Gewählter Ordner: Baum (Index) und Pfad; leerer Pfad = ganzer Baum. */
export interface TreePick { tree: number; path: TreeStep[] }

/**
 * Bäume in der Abschnittsleiste: Köpfe mit Zahnrad (Baum bearbeiten), aufklappbare Ordner mit Anzahl.
 * openKey: unter diesem Schlüssel merkt sich der Browser, was aufgeklappt ist. onFolderMenu: Rechtsklick auf einen Ordner.
 */
export function TreeNav({ trees, nodes, active, onPick, onEdit, onFolderMenu, openKey, depth = 0 }: {
  trees: TreeDef[]; nodes: (i: number) => TreeNode[] | null; active: TreePick | null; onPick: (p: TreePick) => void
  onEdit: (i: number) => void; onFolderMenu?: (e: React.MouseEvent, path: TreeStep[]) => void; openKey: string; depth?: number
}) {
  const nv = useNavStyles()
  const [open, setOpenState] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(openKey) ?? '[]') as string[]) } catch { return new Set() }
  })
  const toggle = (id: string) => setOpenState(o => {
    const x = new Set(o)
    if (x.has(id)) x.delete(id); else x.add(id)
    try { localStorage.setItem(openKey, JSON.stringify([...x])) } catch { /* nur Komfort */ }
    return x
  })
  const isActive = (i: number, path: TreeStep[]) => !!active && active.tree === i && pathId(active.path) === pathId(path)

  const rows = (i: number, list: TreeNode[], path: TreeStep[], d: number): React.ReactNode[] => list.flatMap(n => {
    const p = [...path, { level: n.level, key: n.key, name: n.name }]
    const id = `${i}|${pathId(p)}`
    const has = n.children.length > 0
    const shown = has && open.has(id)
    return [
      <div key={id} className={mergeClasses(nv.row, isActive(i, p) && nv.active)} style={{ paddingLeft: 8 + d * 14 }}
        onClick={() => onPick({ tree: i, path: p })} {...pressable(() => onPick({ tree: i, path: p }))}
        onContextMenu={onFolderMenu && (e => onFolderMenu(e, p))}>
        <span onClick={has ? e => { e.stopPropagation(); toggle(id) } : undefined} style={{ display: 'inline-flex', width: 16, flexShrink: 0 }}>
          {has && (shown ? <ChevronDown16Regular /> : <ChevronRight16Regular />)}
        </span>
        <Folder20Regular />
        <span className={nv.name} title={n.name}>{n.name}</span>
        <span className={nv.count}>{n.count}</span>
      </div>,
      ...(shown ? rows(i, n.children, p, d + 1) : []),
    ]
  })

  return <>{trees.map((tr, i) => {
    const id = `tree-${i}`
    const shown = open.has(id)
    const list = shown ? nodes(i) : null
    return [
      <div key={id} className={mergeClasses(nv.row, isActive(i, []) && nv.active)} style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => { if (!shown) toggle(id); onPick({ tree: i, path: [] }) }}
        onContextMenu={e => { e.preventDefault(); onEdit(i) }}>
        <span onClick={e => { e.stopPropagation(); toggle(id) }} style={{ display: 'inline-flex', width: 16, flexShrink: 0 }}>
          {shown ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
        </span>
        <TextBulletListTree20Regular />
        <span className={nv.name} title={tr.name}>{tr.name}</span>
        <Button className="dm-more" appearance="transparent" size="small" icon={<Settings20Regular />} aria-label={t('Baum bearbeiten')}
          onClick={e => { e.stopPropagation(); onEdit(i) }} />
      </div>,
      ...(shown && list ? rows(i, list, [], depth + 1) : []),
    ]
  })}</>
}

/** Name und bis zu vier Ebenen eines Baums; index null = neuer Baum. Wie der Dialog „Baum bearbeiten“ im DMS. */
export function TreeEditDialog({ trees, index, levels: all, label, initial, hint, onSave, onClose }: {
  trees: TreeDef[]; index: number | null; levels: string[]; label: (l: string) => string; initial: string[]; hint?: string
  onSave: (list: TreeDef[]) => void; onClose: () => void
}) {
  const [name, setName] = useState(index !== null ? trees[index].name : '')
  const [levels, setLevels] = useState<string[]>(index !== null ? trees[index].levels : initial)
  const setLevel = (i: number, v: string) => setLevels(l => (v ? [...l.slice(0, i), v, ...l.slice(i + 1)] : l.slice(0, i)).filter((x, j, a) => a.indexOf(x) === j))
  const save = () => {
    const tree = { name: name.trim(), levels }
    onSave(index === null ? [...trees, tree] : trees.map((x, i) => i === index ? tree : x))
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{index === null ? t('Neuer Baum') : t('Baum bearbeiten')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Field label={t('Name')} required><Input value={name} onChange={(_, d) => setName(d.value)} /></Field>
            {[0, 1, 2, 3].filter(i => i <= levels.length).map(i => (
              <Field key={i} label={t('Ebene {n}', { n: i + 1 })}>
                <Dropdown value={levels[i] ? label(levels[i]) : ''} placeholder={t('(keine)')} selectedOptions={[levels[i] ?? '']} onOptionSelect={(_, d) => setLevel(i, d.optionValue ?? '')}>
                  {i > 0 && <Option value="">{t('(keine)')}</Option>}
                  {all.filter(l => l === levels[i] || !levels.includes(l)).map(l => <Option key={l} value={l}>{label(l)}</Option>)}
                </Dropdown>
              </Field>
            ))}
            {hint && <Text size={200}>{hint}</Text>}
          </DialogContent>
          <DialogActions>
            {index !== null && <Button icon={<Delete20Regular />} onClick={() => onSave(trees.filter((_, i) => i !== index))}>{t('Löschen')}</Button>}
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={!name.trim() || levels.length === 0} onClick={save}>{t('Speichern')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
