// [feature:officeribbon]
// Gemeinsames Menüband der Office-Editoren: gleiche Reiter, gleiche Reihenfolge der Befehle, Breiten und Zusammenklappen
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { COMMANDS, commandLook } from '../src/office/ribbon/commands.ts'
import { BTN, cmdsOf, fold, FOLD, fontWidth, GAP, groupsOf, isShared, JOIN, joins, LAYOUT, type Measure, type Mod, MODS, officeTabs, openTab, rowsWidth, SHARED, shownGroups, SIZE_W, SPLIT, type TabId, tabLabel } from '../src/office/ribbon/layout.ts'

const all = () => true
const flat = (mod: Mod, tab: TabId) => groupsOf(mod, tab).flatMap(cmdsOf)
const tabsOf = (mod: Mod) => Object.keys(LAYOUT[mod]) as TabId[]

describe('Reiter', () => {
  it('überall dieselbe Folge, der vierte Platz gehört dem Modul', () => {
    assert.deepEqual(MODS.map(m => officeTabs(m, all).map(x => x[1].replace(/^\w+\|/, ''))), [
      ['Start', 'Einfügen', 'Layout', 'Verweise', 'Überprüfen', 'Ansicht'],
      ['Start', 'Einfügen', 'Layout', 'Daten', 'Überprüfen', 'Ansicht'],
    ])
  })
  it('Reiter zur Auswahl stehen hinten, ohne Auswahl fehlen sie', () => {
    assert.deepEqual(officeTabs('sheet', all, ['table']).at(-1), ['table', 'Tabellenentwurf'])
    for (const m of ['doc', 'sheet'] as const) assert.deepEqual(officeTabs(m, all, ['table', 'picture', 'chart', 'smartart']).slice(6).map(x => x[0]), ['table', 'picture', 'chart', 'smartart'])
    // Wird eine Kopf- oder Fußzeile bearbeitet, steht ihr Reiter vor denen zur Auswahl darin
    assert.deepEqual(officeTabs('doc', all, ['table', 'band']).slice(6), [['band', 'Kopf- und Fußzeile'], ['table', 'office|Tabelle']])
    // Mit der neuen Nummerierung stehen Aufzählung und Nummerierung samt Auswahl an der Stelle der zwei Knöpfe
    assert.deepEqual(shownGroups('doc', 'start', x => !['bullets', 'numbers', 'levels'].includes(x))[3].parts[0], [['lists', 'checks'], ['outdent', 'indent', 'spacing', 'paragraph']])
  })
  it('ein Reiter ohne Befehl entfällt; war er gewählt, gilt der erste', () => {
    const tabs = officeTabs('doc', id => id !== 'comments' && !flat('doc', 'review').includes(id))
    assert.ok(!tabs.some(x => x[0] === 'review'))
    assert.equal(openTab(tabs, 'review'), 'start'); assert.equal(openTab(tabs, 'view'), 'view'); assert.equal(openTab([], 'view'), 'start')
  })
})

describe('Reihenfolge', () => {
  it('Start: Gruppen und Befehle', () => {
    const show = (m: Mod) => groupsOf(m, 'start').map(x => `${x.id}: ${cmdsOf(x).join(' ')}`)
    const clip = 'clip: paste cut copy pasteSpecial paint clear', font = 'font: font size grow shrink bold italic underline strike sup sub color '
    assert.deepEqual(show('doc'), [clip, font + 'marker', 'align: left center right justify', 'para: lists bullets numbers checks levels outdent indent spacing paragraph', 'templates: styles', 'find: find'])
    assert.deepEqual(show('sheet'), [clip, font + 'fill borders', 'align: left center right merge top middle bottom wrap', 'own: numberFormat currency percent lessDigits moreDigits sum', 'templates: conds tableStyles cellStyles', 'find: find'])
  })
  it('gemeinsame Befehle stehen in allen Modulen im selben Reiter und in derselben Folge', () => {
    for (const [i, a] of MODS.entries()) for (const b of MODS.slice(i + 1)) for (const tab of tabsOf(a)) {
      const other = new Set(tabsOf(b).flatMap(x => flat(b, x))), mine = new Set(flat(a, tab)), here = flat(a, tab).filter(x => commandLook(x) && other.has(x))
      assert.deepEqual(flat(b, tab).filter(x => commandLook(x) && mine.has(x)), here, `${a} und ${b}, ${tab}`)
    }
  })
  it('jeder Befehl steht je Modul nur einmal', () => {
    for (const m of MODS) { const list = tabsOf(m).filter(x => ['start', 'insert', 'layout', 'own', 'review', 'view'].includes(x)).flatMap(x => flat(m, x)); assert.deepEqual(list.filter((x, i) => list.indexOf(x) !== i), [], m) }
  })
  it('jeder gemeinsame Befehl hat einen Platz, und was mehrere Module haben, ist ein gemeinsamer Befehl', () => {
    const used = MODS.map(m => new Set(tabsOf(m).flatMap(x => flat(m, x)))), any = new Set(used.flatMap(x => [...x]))
    assert.deepEqual(Object.keys(COMMANDS).filter(x => !any.has(x)), [])
    assert.deepEqual([...any].filter(x => used.filter(u => u.has(x)).length > 1 && !commandLook(x)).sort(), ['rest', 'tableTools'])
  })
  it('in Zwischenablage, Schrift und Ausrichtung ist höchstens der letzte Befehl ein eigener', () => {
    for (const m of MODS) assert.deepEqual(groupsOf(m, 'start').filter(x => isShared(x.id)).flatMap(cmdsOf).filter(x => !commandLook(x)), m === 'slides' ? ['letters'] : [])
  })
  it('fehlt ein Befehl, rücken die übrigen nach, auch in den gemeinsamen Gruppen; leere Gruppen fehlen', () => {
    const has = (x: string) => !['paint', 'sup', 'levels', 'lists', 'styles', 'marker'].includes(x), got = shownGroups('doc', 'start', has)
    assert.deepEqual(got.map(x => x.id), ['clip', 'font', 'align', 'para', 'find'])
    assert.deepEqual(got[0].parts, ['paste', [['cut', 'copy', 'pasteSpecial'], ['clear']]])
    assert.deepEqual(got[1].parts[0][1], ['bold', 'italic', 'underline', 'strike', 'sub', 'color'])
    assert.deepEqual(got[3].parts[0][0], ['bullets', 'numbers', 'checks'])
    assert.deepEqual(shownGroups('doc', 'start', has, true)[0].parts[0][0], ['bold', 'italic', 'underline', 'strike', 'sub', 'color'])
    // Eine Reihe ohne Befehl bleibt leer stehen, die Gruppe behält ihre zweite
    assert.deepEqual(shownGroups('doc', 'start', x => !['cut', 'copy', 'pasteSpecial'].includes(x))[0].parts, ['paste', [[], ['paint', 'clear']]])
  })
  it('auf dem Handy steht die Schrift in allen Modulen vorn und nichts fehlt', () => {
    for (const m of MODS) { const phone = shownGroups(m, 'start', all, true), ids = phone.map(x => x.id); assert.deepEqual(ids.slice(0, 2), ['font', 'align']); assert.equal(ids.at(-1), 'clip'); assert.equal(cmdsOf(phone[0])[0], 'bold'); assert.deepEqual([...ids].sort(), groupsOf(m, 'start').map(x => x.id).sort()) }
  })
})

it('große Befehle heißen wie in der Tabelle', () => {
  const read = (f: string) => readFileSync(join(import.meta.dirname, '../src/office', f), 'utf8'), sheet = read('TableRibbon.tsx'), bare = (x: string) => x.replace(/^\w+\|/, '')
  const there = new Map([...sheet.matchAll(/big\(t\('([^']+)'\), (\w+24)Regular/g)].map(x => [x[2], bare(x[1])]).concat([...sheet.matchAll(/<(\w+24)Regular[^\n]*? label=\{t\('([^']+)'\)\}/g)].map(x => [x[1], bare(x[2])])) as [string, string][])
  const mine = [...read('ribbon/commands.ts').matchAll(/label: '([^']+)',(?: short: '[^']+',)? icon: (\w+24)Regular/g)].filter(x => there.has(x[2])).map(x => [bare(x[1]), there.get(x[2])])
  assert.ok(mine.length > 3, String(mine.length))
  // Im Reiter „Überprüfen“ heißt die Liste kurz „Kommentare“; „Diagramm bearbeiten“ hat das Symbol von „Diagramm“
  assert.deepEqual(mine.filter(([a, b]) => a !== b && a !== 'Kommentare' && !a.endsWith(' bearbeiten')), [])
})

describe('Breiten', () => {
  it('die Reihen passen in jedem Modul in die gemeinsame Breite', () => {
    const w = (id: string) => id === 'font' ? fontWidth() : id === 'size' ? SIZE_W : ['color', 'marker', 'fill'].includes(id) ? SPLIT : BTN
    for (const id of SHARED) for (const m of MODS) for (const p of groupsOf(m, 'start').find(x => x.id === id)!.parts) if (typeof p !== 'string') for (const row of p) assert.ok(row.reduce((n, x) => n + w(x) + GAP, -GAP) <= rowsWidth(id), `${m} ${id}`)
    assert.ok(fontWidth() >= 130)
  })
})

describe('Wenig Platz', () => {
  const groups: Measure[] = [['clip', 150], ['font', 326], ['align', 138], ['para', 138], ['own', 200], ['templates', 260], ['find', 56]].map(([id, full]) => ({ id: id as string, full: full as number, slim: 84 }))
  const total = groups.reduce((n, x) => n + x.full, 0), at = (room: number) => [...fold('start', groups, room)]
  it('klappt der Reihe nach, Schrift und Suchen nie', () => {
    assert.deepEqual(at(total), [])
    assert.deepEqual(at(total - 1), ['own']); assert.deepEqual(at(total - 117), ['own', 'para']); assert.deepEqual(at(0), FOLD)
  })
  it('danach passt es, oder alles ist geklappt', () => {
    for (let room = 0; room <= total; room += 7) { const shut = fold('start', groups, room), need = groups.reduce((n, x) => n + (shut.has(x.id) ? x.slim : x.full), 0); assert.ok(need <= room || shut.size === FOLD.length, String(room)) }
  })
  it('reicht auch das nicht, teilen sich Ausrichtung und Absatz einen Knopf; so bleibt bei 800 Pixeln „Suchen“ zu sehen', () => {
    // Gemessen im Browser: Breite als Knopf, die Trenner sind schon abgezogen
    const slim: Record<string, number> = { clip: 98.4, align: 77.8, para: 56, own: 56, templates: 56 }, real = groups.map(x => ({ ...x, slim: slim[x.id] ?? x.full })), room = 768 - 6 * 13, shut = fold('start', real, room)
    assert.deepEqual([...shut], FOLD); assert.ok(joins('start', real, shut, room))
    const rest = real.filter(x => x.id !== JOIN[0]); assert.ok(rest.reduce((n, x) => n + x.slim, 0) <= 768 - 5 * 13)
    assert.ok(!joins('start', real, fold('start', real, 860), 860)); assert.ok(!joins('start', rest, new Set(FOLD), 0)); assert.ok(!joins('insert', real, shut, 0))
  })
  it('ist nach dem Klappen der Vorlagen wieder Platz, geht auf, was davor geklappt ist: Kein Knopf steht neben einer leeren Fläche', () => {
    // Gemessen im Browser bei 1100 Pixeln: Tabelle (Zahl 196, Vorlagen mindestens 300) und ein Modul mit Absatz (104) und eigener Gruppe (201)
    const m = (list: [string, number][]): Measure[] => list.map(([id, full]) => ({ id, full, slim: 56 }))
    assert.deepEqual([...fold('start', m([['clip', 132], ['font', 326], ['align', 138], ['own', 196], ['templates', 300], ['find', 56]]), 1003)], ['templates'])
    assert.deepEqual([...fold('start', m([['clip', 132], ['font', 326], ['align', 138], ['para', 104], ['own', 201], ['templates', 260], ['find', 56]]), 990)], ['own', 'templates'])
    // Reicht der Platz nicht, bleibt alles geklappt
    assert.deepEqual([...fold('start', m([['clip', 132], ['font', 326], ['align', 138], ['own', 196], ['templates', 300], ['find', 56]]), 760)], ['own', 'templates', 'align'])
  })
  it('eine Gruppe, die als Knopf nicht schmaler ist, bleibt offen', () => assert.deepEqual([...fold('insert', [{ id: 'a', full: 300, slim: 84 }, { id: 'b', full: 200, slim: 84 }, { id: 'c', full: 60, slim: 84 }], 10)], ['b']))
})

it('jeder Name ist übersetzt', () => {
  const dir = join(import.meta.dirname, '../src/i18n/en'), src = readdirSync(dir).map(f => readFileSync(join(dir, f), 'utf8')).join('\n')
  const names = [...Object.values(COMMANDS).flatMap(x => ['none' in x ? x.none : '', 'short' in x ? x.short : '', x.label]), ...MODS.flatMap(m => tabsOf(m).flatMap(x => [tabLabel(m, x), ...groupsOf(m, x).map(y => y.name)])), ...MODS.map(m => tabLabel(m, 'own'))].filter(Boolean)
  const known = (k: string) => src.includes(`'${k}':`) || new RegExp(`^\\s*${k}:`, 'mu').test(src)
  assert.deepEqual([...new Set(names)].filter(k => !known(k) && !known(k.replace(/^\w+\|/, ''))), [])
})
// [/feature:officeribbon]
