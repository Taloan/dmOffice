import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { test } from 'node:test'
import {
  addGroup, addRule, defaultRibbon, fitRibbon, isRule, moveCommand, placeGroup, removeGroup, renameGroup, resolveRibbon, ribbonLookup, savedFrom, shownItems, stepCommand, stepGroup,
  type RibbonCmd, type RibbonGroupDef, type SavedLayout,
} from '../src/shell/ribbonLayout.ts'
import { allRibbonTables, ribbonGroups, ribbonTables, ribbonText } from '../src/shell/ribbonGroupTable.ts'

const defs: RibbonGroupDef[] = [
  { name: 'Neu', big: ['Neu'] },
  { name: 'Löschen', big: ['Löschen'], small: ['Archivieren', 'Junk~Kein Junk'], more: ['Vernichten'] },
  { name: 'Antworten', big: ['Antworten'], small: ['Weiterleiten'] },
]
const find = ribbonLookup([defs, []], s => s)
const cmd = (label: string, seg = 0, more = false): RibbonCmd => ({ id: label, label, seg, more })
const cmds = [cmd('Neu'), cmd('Antworten', 1), cmd('Weiterleiten', 1), cmd('Löschen', 2), cmd('Junk', 2), cmd('Archivieren', 2), cmd('Vernichten', 2), cmd('Plugin', 2)]
const shape = (s: { groups: { id: string; items: string[] }[] }) => s.groups.map(g => `${g.id}: ${g.items.join(', ')}`)
const all = (s: { groups: { items: string[] }[]; more: string[] }) => [...s.groups.flatMap(g => g.items.filter(x => !isRule(x))), ...s.more].sort()

test('Vorgabe: Gruppen in der Folge der Tabelle, Unbekanntes bei seinem Vorgänger', () => {
  const s = defaultRibbon(cmds, find)
  assert.deepEqual(shape(s), ['Neu: Neu', 'Löschen: Löschen, Archivieren, Junk, Plugin', 'Antworten: Antworten, Weiterleiten'])
  assert.deepEqual(s.more, ['Vernichten'])
  assert.equal(s.size['Löschen'], 'large'); assert.equal(s.size['Junk'], 'small')
  assert.deepEqual(all(s), cmds.map(c => c.id).sort())
})

test('Ein einzelner kleiner Befehl steht groß; wechselnde Beschriftung findet denselben Eintrag', () => {
  const s = defaultRibbon([cmd('Kein Junk')], find)
  assert.equal(s.size['Kein Junk'], 'large')
  assert.equal(find({ id: 'x', label: 'Kein Junk' })?.group, 'Löschen')
})

test('Einzelne Befehle bekommen keinen eigenen Abschnitt: Teams, Seite ohne „Bearbeiten“, einzelner Befehl ohne Ziel', () => {
  const look = ribbonLookup(ribbonTables('admin'), s => s), of = (...l: string[]) => shape(defaultRibbon(l.map((x, i) => cmd(x, i)), look))
  const teams = ['Speichern', 'Verwerfen', 'Neues Team', 'Bearbeiten', 'Mitglieder', 'Datenexport', 'Löschen', 'Aktualisieren']
  assert.deepEqual(of(...teams), ['Speichern: Speichern, Verwerfen', 'Neu: Neues Team', 'Bearbeiten: Bearbeiten, Mitglieder, Datenexport, Löschen', 'Anzeige: Aktualisieren'])
  assert.equal(defaultRibbon(teams.map(x => cmd(x)), look).size['Mitglieder'], 'small')
  assert.deepEqual(of('Neuer Benutzer', 'Löschen', 'Datenexport'), ['Neu: Neuer Benutzer', 'Bearbeiten: Löschen, Datenexport'])
  assert.deepEqual(of('Neuer Benutzer', 'Löschen'), ['Neu: Neuer Benutzer', 'Löschen: Löschen'])
  assert.deepEqual(of('Bearbeiten', 'Löschen', 'Endgültig löschen'), ['Bearbeiten: Bearbeiten', 'Löschen: Löschen, Endgültig löschen'])
})

test('Ältere Speicherform: Reihenfolge, „Mehr“ und Ausgeblendetes gelten weiter', () => {
  const s = resolveRibbon(cmds, find, { order: ['Weiterleiten', 'Antworten', 'Junk', 'Löschen', 'Neu'], hidden: ['Archivieren'], placement: { Neu: 'more', Vernichten: 'ribbon' } })
  assert.deepEqual(shape(s), ['Antworten: Weiterleiten, Antworten', 'Löschen: Junk, Löschen, Plugin, Vernichten'])
  assert.deepEqual([...s.more].sort(), ['Archivieren', 'Neu'])
  assert.deepEqual(all(s), cmds.map(c => c.id).sort())
})

test('Entfernte Gruppe: Befehle gehen in die Nachbargruppe und kommen auch nach dem Laden nicht doppelt', () => {
  const first = resolveRibbon(cmds, find)
  const s = removeGroup(first, 'Löschen', first.groups.map(g => g.id))
  assert.deepEqual(shape(s), ['Neu: Neu, Löschen, Archivieren, Junk, Plugin', 'Antworten: Antworten, Weiterleiten'])
  const saved = JSON.parse(JSON.stringify(savedFrom(s, {}, true))) as SavedLayout
  const again = resolveRibbon(cmds, find, saved)
  assert.deepEqual(shape(again), shape(s))
  assert.deepEqual(all(again), cmds.map(c => c.id).sort())
  const only = resolveRibbon([cmd('Neu')], find)
  assert.deepEqual(removeGroup(only, 'Neu', ['Neu']).more, ['Neu'])
})

test('Neuer Befehl nach einer Anpassung steht bei seinen Nachbarn', () => {
  const saved = savedFrom(resolveRibbon(cmds.filter(c => c.id !== 'Archivieren' && c.id !== 'Neu'), find), {}, true)
  const s = resolveRibbon(cmds, find, saved)
  assert.deepEqual(shape(s), ['Neu: Neu', 'Löschen: Löschen, Archivieren, Junk, Plugin', 'Antworten: Antworten, Weiterleiten'])
})

test('Reiter ohne gespeicherte Gruppen behält seine ältere Reihenfolge', () => {
  const saved = savedFrom(resolveRibbon([cmd('Neu')], find), { order: ['Neu', 'Weiterleiten', 'Antworten'] }, false)
  const s = resolveRibbon([cmd('Antworten'), cmd('Weiterleiten')], find, saved)
  assert.deepEqual(s.groups.find(g => g.id === 'Antworten')?.items, ['Weiterleiten', 'Antworten'])
})

test('„Mehr“ am Rechner blendet am Handy nichts aus; früher Ausgeblendetes bleibt es', () => {
  // Das Handy kennt nur order und hidden
  const start = resolveRibbon(cmds, find, { hidden: ['Archivieren', 'Junk'] })
  const moved = moveCommand(start, 'Weiterleiten', null)
  const saved = JSON.parse(JSON.stringify(savedFrom(moved, { hidden: ['Archivieren', 'Junk'] }, false))) as SavedLayout
  assert.deepEqual(saved.hidden, ['Archivieren', 'Junk'])
  const s = resolveRibbon(cmds, find, saved)
  for (const id of ['Weiterleiten', 'Archivieren', 'Junk', 'Vernichten']) assert.ok(s.more.includes(id), id)
  // Zurück im Band: auch am Handy wieder da
  assert.deepEqual(savedFrom(moveCommand(s, 'Junk', 'Löschen'), saved, false).hidden, ['Archivieren'])
})

test('Gruppen und Trenner: anlegen, umbenennen, verschieben, Befehl hinein und zurück', () => {
  let s = resolveRibbon(cmds, find)
  const made = addGroup(s, 'Meine', '0', 'Neu')
  s = moveCommand(made.state, 'Weiterleiten', made.id)
  s = renameGroup(s, made.id, ' Wichtig ')
  assert.deepEqual(s.groups[1], { id: made.id, name: 'Wichtig', items: ['Weiterleiten'], tab: '0' })
  s = stepGroup(s, made.id, -1, s.groups.map(g => g.id))
  assert.equal(s.groups[0].id, made.id)
  assert.equal(placeGroup(s, made.id, undefined, 'Antworten').groups.at(-1)!.id, made.id)
  const rule = addRule(s, 'Löschen', 'Junk')
  assert.deepEqual(rule.state.groups.find(g => g.id === 'Löschen')!.items, ['Löschen', 'Archivieren', rule.id, 'Junk', 'Plugin'])
  assert.equal(moveCommand(rule.state, rule.id, null), rule.state)
  assert.equal(renameGroup(s, 'Neu', '').groups.find(g => g.id === 'Neu')!.name, undefined)
})

test('Schritt über den Rand geht in die Nachbargruppe', () => {
  const s = resolveRibbon(cmds, find), ids = s.groups.map(g => g.id), yes = () => true
  assert.deepEqual(shape(stepCommand(s, 'Neu', 1, yes, ids))[1], 'Löschen: Neu, Löschen, Archivieren, Junk, Plugin')
  assert.deepEqual(shape(stepCommand(s, 'Antworten', -1, yes, ids))[1], 'Löschen: Löschen, Archivieren, Junk, Plugin, Antworten')
  assert.equal(stepCommand(s, 'Neu', -1, yes, ids), s)
})

test('Plugin: Beschriftungen aus der eigenen Sprachdatei finden ihre Gruppe', () => {
  const own: Record<string, string> = { 'Neue Seite': 'New page' }
  assert.equal(ribbonText('probe'), undefined)
  ribbonGroups('probe', [{ name: 'Neu', big: ['Neue Seite'] }], s => own[s] ?? s)
  const hit = ribbonLookup(ribbonTables('probe'), ribbonText('probe')!)
  assert.equal(hit({ id: 'New page', label: 'New page' })?.group, 'Neu')
  assert.equal(hit({ id: 'New page', label: 'New page' })?.size, 'large')
  ribbonGroups('probe', [])
})

test('Trenner nur zwischen sichtbaren Befehlen', () => {
  assert.deepEqual(shownItems(['|1', 'a', '|2', '|3', 'x', 'b', '|4'], id => id !== 'x'), ['a', '|2', 'b'])
})

test('Enge: erst groß zu klein von hinten, dann Gruppen als Knopf, dann nur Symbol, zuletzt bleibt das Schieben', () => {
  const w = [[100, 60, 50, 30], [200, 120, 60, 40], [80, 80, 50, 20]]
  assert.deepEqual(fitRibbon(w, 400), [0, 0, 0])
  assert.deepEqual(fitRibbon(w, 300), [0, 1, 0])
  assert.deepEqual(fitRibbon(w, 260), [1, 1, 0])
  assert.deepEqual(fitRibbon(w, 230), [1, 1, 2])
  assert.deepEqual(fitRibbon(w, 170), [1, 2, 2])
  assert.deepEqual(fitRibbon(w, 160), [2, 2, 2])
  assert.deepEqual(fitRibbon(w, 130), [2, 2, 3])
  assert.deepEqual(fitRibbon(w, 10), [3, 3, 3])
  assert.deepEqual(fitRibbon([], 10), [])
})

// --- Die Tabelle passt zum Quelltext ---
const files = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  if (n === 'node_modules' || n === 'dist' || n === 'server') return []
  const p = dir + '/' + n
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/ribbonGroupTable|i18n/.test(p) ? [p] : []
})
const source = [...files('src'), ...files('../plugins')].map(p => readFileSync(p, 'utf8')).join('\n').replace(/\u00AD|\\u00AD/g, '').replace(/t\("([^"']*)"\)/g, "t('$1')")

test('Jede Beschriftung der Tabelle gibt es, jeder Gruppenname ist übersetzt', () => {
  const en = readFileSync('src/i18n/en/ribbongroups.ts', 'utf8')
  const missing: string[] = []
  // Plugins melden ihre Tabellen selbst an (ribbonGroups in ihrem Quelltext)
  const plugins = files('../plugins').flatMap(p => [...readFileSync(p, 'utf8').matchAll(/^ribbonGroups\('(\w+)', (\[\n[\s\S]*?\n\])\)/gm)])
    .map(m => [m[1], new Function('return ' + m[2])()] as [string, RibbonGroupDef[]])
  // Der Release-Stand enthält nicht alle Plugins
  for (const [area, groups] of [...allRibbonTables(), ...plugins]) {
    const seen = new Map<string, string>()
    for (const g of groups) {
      if (!en.includes(`'ribbongroup|${g.name}'`)) missing.push(`${area}: Gruppenname ${g.name}`)
      for (const label of [...g.big ?? [], ...g.small ?? [], ...g.more ?? []].flatMap(x => x.split('~'))) {
        // Nur im vollen Stand: Im Release-Stand nennt die Tabelle auch Befehle nicht enthaltener Bereiche
        if ((seen.get(label) ?? g.name) !== g.name) missing.push(`${area}: doppelt ${label}`)
        seen.set(label, g.name)
      }
    }
  }
  assert.deepEqual(missing, [])
})

// [feature:fraudshare]
test('„Melden“ ist ein eigener Befehl neben „Junk“ und steht in „Löschen“', () => {
  for (const area of ['mail', 'mailwindow']) {
    const look = ribbonLookup(ribbonTables(area), s => s)
    for (const label of ['Junk', 'Kein Junk']) {
      const hit = look({ id: 'junk', label })
      assert.equal(hit?.group, 'Löschen', `${area}: ${label}`)
      assert.deepEqual(hit.aliases, ['Junk', 'Kein Junk'])
    }
    assert.equal(look({ id: 'report', label: 'Melden' })?.group, 'Löschen', area)
  }
})
// [/feature:fraudshare]

