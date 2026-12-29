// Gruppen im Menüband (Kennung ribbongroups): reine Rechnung ohne React - Einteilung in Gruppen, gespeicherte Anpassungen
// (auch die ältere Form mit order/hidden/placement), Änderungen aus „Menüband anpassen“ und die Stufen bei wenig Platz.

export type RibbonSize = 'large' | 'small'

/**
 * Vorgabe je Gruppe (ribbonGroupTable.ts): deutscher Name und die Befehle darin nach Kennung oder deutscher Beschriftung.
 * `big` steht groß, `small` klein (bis zu drei untereinander), `more` klein, aber zunächst im Menü „Mehr“.
 * Wechselt die Beschriftung mit dem Zustand, stehen beide Texte mit „~“ in einem Eintrag: „Erledigt~Nicht erledigt“.
 * `into`: Bleibt der Gruppe nur ein Befehl, steht er in dieser Gruppe, damit nicht jeder Knopf einen eigenen Abschnitt bekommt.
 */
export type RibbonGroupDef = { name: string; into?: string; big?: string[]; small?: string[]; more?: string[] }

/** Ein Befehl in der Reihenfolge des Bereichs; `seg` zählt die Trenner davor, `more` steht von Haus aus in „Mehr“. */
export type RibbonCmd = { id: string; label: string; more?: boolean; seg: number }

/** Gruppe in der gespeicherten Anpassung. Ohne `name` gilt der übersetzte Name der Vorgabe (`id`). Trenner stehen als „|…“ in items. */
export type SavedGroup = { id: string; name?: string; items: string[]; tab?: string }
export type SavedLayout = {
  order?: string[]; hidden?: string[]; placement?: Record<string, 'ribbon' | 'more'>
  groups?: SavedGroup[]; size?: Record<string, RibbonSize>
}

/** Vollständige Einteilung; items können Kennungen enthalten, die es gerade nicht gibt (sie behalten ihren Platz). */
export type RibbonState = { groups: SavedGroup[]; more: string[]; size: Record<string, RibbonSize> }

export const isRule = (id: string) => id.startsWith('|')
/** Vergleichsform einer Beschriftung: ohne weiche Trennstriche */
export const plain = (s: string) => s.replace(/­/g, '')

type Hit = { group: string; into?: string; order?: number; size: RibbonSize; more: boolean; rank: number; aliases: string[] }

/** Nachschlagen in den Vorgaben; frühere Tabellen gehen vor (Bereich, zuletzt allgemein); die des Bereichs gibt auch die Folge der Gruppen vor. */
export function ribbonLookup(tables: RibbonGroupDef[][], t: (s: string) => string): (cmd: { id: string; label: string }) => Hit | undefined {
  const map = new Map<string, Hit>()
  tables.forEach((defs, k) => defs.forEach((def, place) => {
    let rank = k * 1000
    for (const [list, size, more] of [[def.big, 'large', false], [def.small, 'small', false], [def.more, 'small', true]] as [string[] | undefined, RibbonSize, boolean][])
      for (const entry of list ?? []) {
        const names = entry.split('~')
        const hit: Hit = { group: def.name, into: def.into, order: k < tables.length - 1 ? place : undefined, size, more, rank: rank++, aliases: names.map(n => plain(t(n))) }
        for (const n of names) for (const key of [n, plain(t(n))]) if (!map.has(key)) map.set(key, hit)
      }
  }))
  return cmd => map.get(cmd.id) ?? map.get(plain(cmd.label))
}

/** Vorgabe ohne Anpassung: Gruppen in der Reihenfolge ihres ersten Befehls, darin erst die großen, dann die kleinen. */
export function defaultRibbon(cmds: RibbonCmd[], find: ReturnType<typeof ribbonLookup>): RibbonState {
  const groups: SavedGroup[] = [], more: string[] = [], size: Record<string, RibbonSize> = {}
  const rank = new Map<string, number>(), order = new Map<string, number>()
  let last: { group: string; seg: number } | undefined
  for (const c of cmds) {
    const hit = find(c)
    // Nicht eingeteilt: zur Gruppe des Vorgängers aus demselben Abschnitt, sonst eine Gruppe ohne Namen
    const group = hit?.group ?? (last && last.seg === c.seg ? last.group : `:${c.seg}`)
    if (hit?.order !== undefined) order.set(group, hit.order)
    size[c.id] = hit?.size ?? (c.more ? 'small' : 'large')
    rank.set(c.id, hit?.rank ?? 1e6)
    if (hit ? hit.more : c.more) { more.push(c.id); continue }
    last = { group, seg: c.seg }
    const g = groups.find(x => x.id === group)
    if (g) g.items.push(c.id)
    else groups.push({ id: group, items: [c.id] })
  }
  // Einzelne Befehle zusammenlegen: in die genannte Gruppe, wenn es sie gibt oder mehrere dorthin gehören; dort stehen sie hinten, in der Folge der Seite
  const lone = groups.flatMap(g => { const c = g.items.length === 1 && cmds.find(x => x.id === g.items[0]), into = c ? find(c)?.into : undefined; return into ? [{ g, into }] : [] })
  for (const { g, into } of lone) {
    const to = groups.find(x => x.id === into)
    if (to || lone.filter(x => x.into === into).length > 1) rank.set(g.items[0], 1e5)
    if (to) { to.items.push(...g.items); groups.splice(groups.indexOf(g), 1) }
    else if (rank.get(g.items[0]) === 1e5) g.id = into
  }
  for (const g of groups) {
    const at = new Map(g.items.map((id, i) => [id, i]))
    g.items.sort((a, b) => rank.get(a)! - rank.get(b)! || at.get(a)! - at.get(b)!)
    // Ein einzelner Befehl füllt seine Gruppe
    if (g.items.length === 1) size[g.items[0]] = 'large'
  }
  const listed = groups.filter(g => order.has(g.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  return { groups: groups.map(g => order.has(g.id) ? listed.shift()! : g), more, size }
}

/** Gespeicherte Anpassung auf die vorhandenen Befehle anwenden. */
export function resolveRibbon(cmds: RibbonCmd[], find: ReturnType<typeof ribbonLookup>, saved: SavedLayout = {}): RibbonState {
  const def = defaultRibbon(cmds, find)
  const size = { ...def.size, ...saved.size }
  const defMore = new Set(def.more)
  const hidden = new Set(saved.hidden)
  const inMore = (id: string) => (saved.placement?.[id] ?? (hidden.has(id) || defMore.has(id) ? 'more' : 'ribbon')) === 'more'
  const at = new Map((saved.order ?? []).map((id, i) => [id, i]))
  const byOrder = (a: string, b: string) => (at.get(a) ?? 1e6) - (at.get(b) ?? 1e6)
  const more = cmds.map(c => c.id).filter(inMore).sort(byOrder)

  if (saved.groups) {
    const groups = saved.groups.map(g => ({ ...g, items: g.items.filter(id => isRule(id) || !inMore(id)) }))
    const known = new Set(groups.flatMap(g => g.items))
    // Reiter, der noch keine Gruppen kennt: seine ältere Reihenfolge gilt weiter
    if (!cmds.some(c => known.has(c.id))) {
      for (const g of resolveRibbon(cmds, find, { ...saved, groups: undefined }).groups) {
        const same = groups.find(x => x.id === g.id)
        if (same) same.items.push(...g.items)
        else groups.push(g)
      }
      return { groups, more, size }
    }
    // Neue Befehle hinter ihren Nachbarn aus der Vorgabe, neue Gruppen hinter die davor
    def.groups.forEach((d, i) => d.items.forEach((id, j) => {
      if (known.has(id) || inMore(id)) return
      let g = groups.find(x => x.id === d.id)
      if (!g) {
        const before = def.groups.slice(0, i).map(x => groups.findIndex(y => y.id === x.id)).filter(n => n >= 0)
        groups.splice(before.length ? Math.max(...before) + 1 : i ? groups.length : 0, 0, g = { id: d.id, items: [] })
      }
      const prev = d.items.slice(0, j).reverse().find(x => g!.items.includes(x))
      g.items.splice(prev ? g.items.indexOf(prev) + 1 : 0, 0, id)
      known.add(id)
    }))
    // Aus „Mehr“ geholt, ohne dass eine Gruppe genannt ist
    for (const id of def.more) if (!inMore(id) && !known.has(id)) putHome(groups, cmds, find, id)
    return { groups, more, size }
  }

  const groups = def.groups.map(g => ({ ...g, items: g.items.filter(id => !inMore(id)) }))
  for (const id of def.more) if (!inMore(id)) putHome(groups, cmds, find, id)
  if (saved.order?.length) {
    // Ältere Form: eine Reihenfolge über alles. Sie gilt in jeder Gruppe; Gruppen folgen ihrem ersten Befehl.
    for (const g of groups) g.items.sort(byOrder)
    const first = (g: SavedGroup) => Math.min(...g.items.map(id => at.get(id) ?? 1e6))
    groups.sort((a, b) => first(a) - first(b))
  }
  return { groups: groups.filter(g => g.items.length), more, size }
}

function putHome(groups: SavedGroup[], cmds: RibbonCmd[], find: ReturnType<typeof ribbonLookup>, id: string) {
  const c = cmds.find(x => x.id === id)!
  const hit = find(c), want = hit?.group ?? `:${c.seg}`
  const g = groups.find(x => x.id === want) ?? groups.find(x => x.id === hit?.into)
  if (g) g.items.push(id)
  else groups.push({ id: want, items: [id] })
}

/** Zum Speichern; order geht mit, damit auch das Handy und ältere Stände die Reihenfolge kennen. hidden führt nur früher
 *  Ausgeblendetes fort: „Mehr“ (placement) gibt es am Handy nicht, dort bleiben diese Befehle im Band. */
export function savedFrom(state: RibbonState, before: SavedLayout, model: boolean): SavedLayout {
  const shown = state.groups.flatMap(g => g.items.filter(id => !isRule(id)))
  const placement: Record<string, 'ribbon' | 'more'> = { ...before.placement }
  for (const id of shown) placement[id] = 'ribbon'
  for (const id of state.more) placement[id] = 'more'
  const all = [...shown, ...state.more]
  return {
    order: [...all, ...(before.order ?? []).filter(id => !all.includes(id))],
    ...(model ? {} : { hidden: (before.hidden ?? []).filter(id => placement[id] !== 'ribbon') }),
    placement, groups: state.groups, size: state.size,
  }
}

// --- Änderungen ---

const without = (state: RibbonState, id: string): RibbonState =>
  ({ ...state, groups: state.groups.map(g => g.items.includes(id) ? { ...g, items: g.items.filter(x => x !== id) } : g), more: state.more.filter(x => x !== id) })

/** Befehl oder Trenner in eine Gruppe (oder „Mehr“, to = null) vor `before` setzen; ohne `before` ans Ende. */
export function moveCommand(state: RibbonState, id: string, to: string | null, before?: string): RibbonState {
  if (id === before) return state
  if (to === null && isRule(id)) return state
  const s = without(state, id)
  const put = (items: string[]) => {
    const i = before === undefined ? -1 : items.indexOf(before)
    return i < 0 ? [...items, id] : [...items.slice(0, i), id, ...items.slice(i)]
  }
  if (to === null) return { ...s, more: put(s.more) }
  return s.groups.some(g => g.id === to) ? { ...s, groups: s.groups.map(g => g.id === to ? { ...g, items: put(g.items) } : g) } : state
}

/** Eins vor oder zurück unter den gerade sichtbaren Einträgen; am Rand der Gruppe weiter in die Nachbargruppe. */
export function stepCommand(state: RibbonState, id: string, offset: 1 | -1, visible: (id: string) => boolean, groupIds: string[]): RibbonState {
  const g = state.groups.find(x => x.items.includes(id))
  const list = (g?.items ?? state.more).filter(x => x === id || visible(x))
  const i = list.indexOf(id) + offset
  if (i >= 0 && i < list.length) return moveCommand(state, id, g?.id ?? null, offset < 0 ? list[i] : list[i + 1])
  if (!g) return state
  const next = groupIds[groupIds.indexOf(g.id) + offset]
  if (next === undefined) return state
  return moveCommand(state, id, next, offset > 0 ? state.groups.find(x => x.id === next)!.items.find(visible) : undefined)
}

/** Gruppe um eins unter den sichtbaren verschieben. */
export function stepGroup(state: RibbonState, id: string, offset: 1 | -1, groupIds: string[]): RibbonState {
  const other = groupIds[groupIds.indexOf(id) + offset]
  return other === undefined ? state : offset < 0 ? placeGroup(state, id, other) : placeGroup(state, id, groupIds[groupIds.indexOf(id) + 2], other)
}

/** Gruppe vor `before` stellen, sonst hinter `after`, sonst ans Ende. */
export function placeGroup(state: RibbonState, id: string, before?: string, after?: string): RibbonState {
  const g = state.groups.find(x => x.id === id)
  if (!g || id === before) return state
  const rest = state.groups.filter(x => x.id !== id)
  const i = before !== undefined ? rest.findIndex(x => x.id === before) : after !== undefined ? rest.findIndex(x => x.id === after) + 1 : rest.length
  return { ...state, groups: [...rest.slice(0, i), g, ...rest.slice(i)] }
}

export function addGroup(state: RibbonState, name: string, tab: string, after?: string): { state: RibbonState; id: string } {
  let n = 1
  while (state.groups.some(g => g.id === `+${n}`)) n++
  const id = `+${n}`
  const i = after === undefined ? -1 : state.groups.findIndex(g => g.id === after)
  const g: SavedGroup = { id, name, items: [], tab }
  return { id, state: { ...state, groups: i < 0 ? [...state.groups, g] : [...state.groups.slice(0, i + 1), g, ...state.groups.slice(i + 1)] } }
}

/** Leerer Name: wieder der Name der Vorgabe (eigene Gruppen: ohne Namen). */
export const renameGroup = (state: RibbonState, id: string, name: string): RibbonState => ({
  ...state, groups: state.groups.map(g => { if (g.id !== id) return g; const { name: _, ...rest } = g; return name.trim() ? { ...rest, name: name.trim() } : rest }),
})

/** Gruppe entfernen; ihre Befehle gehen in die Nachbargruppe (davor, sonst dahinter), ohne Nachbar nach „Mehr“. */
export function removeGroup(state: RibbonState, id: string, groupIds: string[]): RibbonState {
  const g = state.groups.find(x => x.id === id)
  if (!g) return state
  const items = g.items.filter(x => !isRule(x))
  const i = groupIds.indexOf(id)
  const to = groupIds[i - 1] ?? groupIds[i + 1]
  const groups = state.groups.filter(x => x.id !== id)
  if (!to) return { ...state, groups, more: [...state.more, ...items] }
  return { ...state, groups: groups.map(x => x.id !== to ? x : { ...x, items: i > 0 ? [...x.items, ...items] : [...items, ...x.items] }) }
}

/** Trenner vor `before` oder ans Ende der Gruppe. */
export function addRule(state: RibbonState, group: string, before?: string): { state: RibbonState; id: string } {
  const all = state.groups.flatMap(g => g.items)
  let n = 1
  while (all.includes(`|${n}`)) n++
  const id = `|${n}`
  return { id, state: moveCommand({ ...state, groups: state.groups.map(g => g.id === group ? { ...g, items: [...g.items, id] } : g) }, id, group, before) }
}
export const removeRule = (state: RibbonState, id: string) => without(state, id)

/** Sichtbare Einträge einer Gruppe: vorhandene Befehle, Trenner nur zwischen zwei Befehlen. */
export function shownItems(items: string[], visible: (id: string) => boolean): string[] {
  const list = items.filter(id => isRule(id) || visible(id))
  return list.filter((id, i) => !isRule(id) || (i > 0 && !isRule(list[i - 1]) && list.slice(i + 1).some(x => !isRule(x))))
}

// --- Enge ---

/**
 * Stufe je Gruppe, damit alles in `avail` passt: 0 = wie eingestellt, 1 = große Befehle klein, 2 = Gruppe als ein Knopf mit Klappe,
 * 3 = dieser Knopf nur als Symbol. `widths` nennt je Gruppe die Breite in jeder Stufe. Jede Stufe geht von hinten nach vorn;
 * was nichts spart, bleibt stehen. Reicht auch das nicht, bleibt das Schieben.
 */
export function fitRibbon(widths: number[][], avail: number): number[] {
  const level = widths.map(() => 0)
  let total = widths.reduce((n, w) => n + w[0], 0)
  for (let k = 1; k < (widths[0]?.length ?? 0); k++) for (let i = widths.length - 1; i >= 0; i--) {
    if (total <= avail) return level
    const save = widths[i][level[i]] - widths[i][k]
    if (save <= 0.5) continue
    level[i] = k
    total -= save
  }
  return level
}
