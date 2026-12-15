import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { defaultLayout, gridOf, groupRef, isGroup, keysOf, move, moveGroup, rename, resolve, setIcon, ungroup } from '../src/shell/navgroups.ts'
import type { NavEntry } from '../src/shell/navgroups.ts'

/** Kleine Hilfe im Stil von expect(...).toEqual(...) */
const expect = (actual: unknown) => ({
  toEqual: (want: unknown) => assert.deepEqual(actual, want),
  toBe: (want: unknown) => assert.equal(actual, want),
  toBeTruthy: () => assert.ok(actual),
  toBeUndefined: () => assert.equal(actual, undefined),
  toHaveLength: (n: number) => assert.equal((actual as unknown[]).length, n),
})

const ORDER = ['dashboard', 'mail', 'chat', 'calendar', 'contacts', 'tasks', 'notes', 'journal', 'coach', 'gallery', 'audio', 'dms', 'finance', 'extra', 'files', 'crm', 'website']
const names = (l: NavEntry[]) => l.map(e => isGroup(e) ? `${e.id}[${e.items.join(',')}]` : e)

describe('Vorgabe', () => {
  it('gruppiert Office und Persönlich, der Rest bleibt einzeln', () => {
    // Gruppen stehen dort, wo ihr erstes Mitglied stand; die Mitglieder in der Reihenfolge der Gruppe
    expect(names(defaultLayout(ORDER))).toEqual([
      'dashboard', 'office[mail,calendar,contacts,notes,tasks,dms]', 'chat', 'personal[coach,journal,gallery,audio]', 'finance', 'extra', 'files', 'crm', 'website',
    ])
  })
  it('behält die eigene Reihenfolge der Bereiche', () => {
    const own = ['files', 'chat', 'mail', 'dashboard', 'gallery', 'calendar']
    expect(names(defaultLayout(own))).toEqual(['files', 'chat', 'office[mail,calendar]', 'dashboard', 'personal[gallery]'])
  })
})

describe('Anzeige (resolve)', () => {
  const all = () => true
  it('zeigt eine Gruppe mit einem sichtbaren Mitglied einzeln und blendet leere aus', () => {
    const vis = (k: string) => !['mail', 'calendar', 'contacts', 'tasks', 'dms', 'coach', 'journal', 'audio'].includes(k)
    const r = resolve(undefined, ORDER, vis)
    expect(names(r)).toEqual(['dashboard', 'notes', 'chat', 'gallery', 'finance', 'extra', 'files', 'crm', 'website'])
  })
  it('hängt neue Bereiche hinten an und lässt Unbekannte weg', () => {
    const stored: NavEntry[] = ['files', { id: 'x', name: 'Mein', items: ['mail', 'gibtsnicht', 'chat'] }]
    const r = resolve(stored, ORDER, all)
    expect(names(r).slice(0, 2)).toEqual(['files', 'x[mail,chat]'])
    expect(keysOf(r).sort()).toEqual([...ORDER].sort())
  })
  it('zeigt jeden Bereich höchstens einmal', () => {
    const r = resolve(['mail', { id: 'g', items: ['mail', 'chat'] }, 'chat'], ORDER, all)
    expect(keysOf(r).filter(k => k === 'mail')).toHaveLength(1)
    expect(keysOf(r).filter(k => k === 'chat')).toHaveLength(1)
  })
})

describe('Ziehen (move)', () => {
  const base = (): NavEntry[] => ['dashboard', 'chat', { id: 'office', items: ['mail', 'calendar', 'dms'] }, 'files']

  it('ein Symbol auf ein anderes: neue Gruppe', () => {
    const r = move(base(), 'files', 'chat', 'onto')
    expect(names(r.layout)).toEqual(['dashboard', `${r.created}[chat,files]`, 'office[mail,calendar,dms]'])
    expect(r.created).toBeTruthy()
  })
  it('auf eine Gruppe: wird aufgenommen', () => {
    expect(names(move(base(), 'files', groupRef('office'), 'onto').layout)).toEqual(['dashboard', 'chat', 'office[mail,calendar,dms,files]'])
  })
  it('aus einer Gruppe auf ein einzelnes Symbol: neue Gruppe, die alte behält ihren Rest', () => {
    const r = move(base(), 'dms', 'files', 'onto')
    expect(names(r.layout)).toEqual(['dashboard', 'chat', 'office[mail,calendar]', `${r.created}[files,dms]`])
  })
  it('aus einer Gruppe in eine andere', () => {
    const l: NavEntry[] = [{ id: 'a', items: ['mail', 'chat'] }, { id: 'b', items: ['files', 'dms'] }]
    expect(names(move(l, 'mail', groupRef('b'), 'onto').layout)).toEqual(['chat', 'b[files,dms,mail]'])
  })
  it('einzeln auf die Liste: davor, danach oder ans Ende', () => {
    expect(names(move(base(), 'calendar', 'chat', 'before').layout)).toEqual(['dashboard', 'calendar', 'chat', 'office[mail,dms]', 'files'])
    expect(names(move(base(), 'calendar', 'files', 'after').layout)).toEqual(['dashboard', 'chat', 'office[mail,dms]', 'files', 'calendar'])
    expect(names(move(base(), 'mail', 'end', 'after').layout)).toEqual(['dashboard', 'chat', 'office[calendar,dms]', 'files', 'mail'])
  })
  it('vor oder nach einer Gruppe einsortieren, ohne sie aufzunehmen', () => {
    expect(names(move(base(), 'files', groupRef('office'), 'before').layout)).toEqual(['dashboard', 'chat', 'files', 'office[mail,calendar,dms]'])
  })
  it('innerhalb einer Gruppe umordnen', () => {
    expect(names(move(base(), 'dms', 'mail', 'before').layout)).toEqual(['dashboard', 'chat', 'office[dms,mail,calendar]', 'files'])
  })
  it('das vorletzte Mitglied herausgezogen: die Gruppe zerfällt, nichts geht verloren', () => {
    const l: NavEntry[] = ['dashboard', { id: 'g', items: ['mail', 'chat'] }, 'files']
    const r = move(l, 'mail', 'end', 'after').layout
    expect(names(r)).toEqual(['dashboard', 'chat', 'files', 'mail'])
  })
  it('auf sich selbst oder die eigene Gruppe gezogen: nichts', () => {
    expect(move(base(), 'mail', 'mail', 'onto').layout).toEqual(base())
    expect(move(base(), 'mail', groupRef('office'), 'onto').layout).toEqual(base())
  })
  it('behält alle Bereiche genau einmal', () => {
    let l = base()
    for (const [k, t, z] of [['files', 'chat', 'onto'], ['mail', 'dashboard', 'onto'], ['dms', 'end', 'after']] as const) l = move(l, k, t, z).layout
    const keys = keysOf(l)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.sort()).toEqual(['calendar', 'chat', 'dashboard', 'dms', 'files', 'mail'])
  })
})

describe('Gruppe verwalten', () => {
  it('eine ganze Gruppe verschieben', () => {
    const l: NavEntry[] = ['a', { id: 'g', items: ['b', 'c'] }, 'd', { id: 'h', items: ['e', 'f'] }]
    expect(names(moveGroup(l, 'g', 'd', 'after'))).toEqual(['a', 'd', 'g[b,c]', 'h[e,f]'])
    expect(names(moveGroup(l, 'h', 'a', 'before'))).toEqual(['h[e,f]', 'a', 'g[b,c]', 'd'])
    expect(names(moveGroup(l, 'g', groupRef('h'), 'after'))).toEqual(['a', 'd', 'h[e,f]', 'g[b,c]'])
  })
  it('auflösen stellt die Bereiche einzeln an die Stelle', () => {
    expect(names(ungroup(['a', { id: 'g', items: ['b', 'c'] }, 'd'], 'g'))).toEqual(['a', 'b', 'c', 'd'])
  })
  it('umbenennen; leerer Name = Vorgabe', () => {
    const l = rename([{ id: 'g', items: ['b', 'c'] }], 'g', '  Arbeit ')
    expect((l[0] as { name?: string }).name).toBe('Arbeit')
    expect((rename(l, 'g', '  ')[0] as { name?: string }).name).toBeUndefined()
  })
  it('Fenster möglichst quadratisch', () => {
    expect(gridOf(2)).toEqual({ cols: 2, rows: 1 })
    expect(gridOf(4)).toEqual({ cols: 2, rows: 2 })
    expect(gridOf(6)).toEqual({ cols: 3, rows: 2 })
    expect(gridOf(7)).toEqual({ cols: 3, rows: 3 })
    expect(gridOf(10)).toEqual({ cols: 4, rows: 3 })
  })
})

describe('Symbol der Gruppe', () => {
  it('setzen, leeren und beim Herausziehen des Symbol-Mitglieds zurücknehmen', () => {
    const l: NavEntry[] = [{ id: 'g', items: ['a', 'b', 'c'] }]
    const s = setIcon(l, 'g', 'b')
    expect((s[0] as { icon?: string }).icon).toBe('b')
    expect((setIcon(s, 'g', '')[0] as { icon?: string }).icon).toBeUndefined()
    expect((move(s, 'b', 'end', 'after').layout[0] as { icon?: string }).icon).toBeUndefined()
  })
})
