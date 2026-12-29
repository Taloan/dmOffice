import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { deletePath, deleteTarget, mealBody, movedBody, resaveBody, ruleAt, ruleChange } from '../src/calendar/series.ts'
import type { CalEvent } from '../src/api.ts'

const occurrence = {
  id: '1/a.ics/2027-03-01T09:00:00Z', calendar: 1, uri: 'a.ics', etag: 'x', title: 'Serie', start: '2027-03-01T10:00:00Z', end: '2027-03-01T11:00:00Z',
  allDay: false, recurring: true, rRule: 'FREQ=WEEKLY', recurrenceId: '2027-03-01T09:00:00Z', busy: true, categories: [], reminder: 15,
} as CalEvent

describe('Kalender: Serien speichern', () => {
  it('frei/beschäftigt und anderer Kalender nennen das Vorkommen und benachrichtigen niemanden', () => {
    for (const change of [{ busy: false }, { moveTo: 2 }]) {
      const body = resaveBody(occurrence, change)
      assert.equal(body.instance, '2027-03-01T09:00:00Z')
      assert.equal(body.start, occurrence.start)
      assert.equal(body.notify, false)
      assert.equal(body.scope, 'series')
    }
    assert.equal(resaveBody(occurrence, { busy: false }).busy, false)
    assert.equal(resaveBody(occurrence, { moveTo: 2 }).busy, true)
    assert.equal(resaveBody(occurrence, { moveTo: 2 }).moveTo, 2)
  })
  it('ausgeschnitten und eingefügt: nur dieses Vorkommen oder die ganze Serie, wie gewählt', () => {
    const at = { calendar: 7, title: 'Serie', start: '2027-03-02T10:00:00Z' }
    for (const scope of ['instance', 'series'] as const) {
      const body = movedBody(occurrence, at, scope, false)
      assert.deepEqual([body.scope, body.instance, body.rRule, body.calendar, body.start, body.notify], [scope, '2027-03-01T09:00:00Z', null, 1, at.start, false])
    }
    // Der Kalender fragt beim Einfügen einer Serie nach, bevor er sie verschiebt
    const view = readFileSync(new URL('../src/calendar/CalendarView.tsx', import.meta.url), 'utf8')
    const paste = view.slice(view.indexOf('const pasteAt ='), view.indexOf('// Verknüpfungen mit E-Mail'))
    assert.match(paste, /clip\.cut && e\.recurring \? await askScope\(/)
    assert.match(paste, /move: clip\.cut \? scope : undefined/)
  })
  it('unveränderte Wiederholung wird nicht mitgeschickt', () => {
    assert.deepEqual(ruleChange('series', '', ''), { rRule: null })
    // Die Serie behält die Regel, die im Dialog steht
    assert.deepEqual(ruleChange('series', 'FREQ=WEEKLY', 'FREQ=WEEKLY'), { rRule: null, keepRule: true })
    assert.deepEqual(ruleChange('instance', 'FREQ=WEEKLY', ''), { rRule: null })
  })
  it('ein anderer Tag ändert die angezeigte Wiederholung, soweit sie vom Tag abhängt', () => {
    const monday = new Date(2027, 0, 4), tuesday = new Date(2027, 0, 12)
    assert.equal(ruleAt('FREQ=WEEKLY;BYDAY=MO', monday, tuesday), 'FREQ=WEEKLY;BYDAY=TU')
    assert.equal(ruleAt('FREQ=MONTHLY;BYMONTHDAY=4', monday, tuesday), 'FREQ=MONTHLY;BYMONTHDAY=12')
    for (const rule of ['', 'FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'FREQ=MONTHLY;BYDAY=1MO']) assert.equal(ruleAt(rule, monday, tuesday), rule)
  })
  it('gewählte und entfernte Wiederholung wird geschickt', () => {
    assert.deepEqual(ruleChange('series', '', 'FREQ=DAILY'), { rRule: 'FREQ=DAILY' })
    assert.deepEqual(ruleChange('series', 'FREQ=WEEKLY', ''), { rRule: '', dropRule: true })
  })
})

describe('Kalender: Termin löschen', () => {
  it('nennt das Vorkommen, bei der ganzen Serie nicht', () => {
    assert.equal(deleteTarget(occurrence, 'series'), null)
    assert.equal(deleteTarget(occurrence, 'instance'), '2027-03-01T09:00:00Z')
    assert.equal(deletePath(1, 'a b.ics', deleteTarget(occurrence, 'instance')), '/api/pim/events/1/a%20b.ics?instance=2027-03-01T09%3A00%3A00Z')
    assert.equal(deletePath(1, 'a.ics', null), '/api/pim/events/1/a.ics')
  })
  it('mehrere Termine in einer Datei: ohne Wiederholung trifft es immer nur den gemeinten', () => {
    assert.equal(deleteTarget({ recurring: false, recurrenceId: '2027-03-01T09:00:00Z' }, 'series'), '2027-03-01T09:00:00Z')
    assert.equal(deleteTarget({ recurring: false }, 'series'), null)
  })
  it('„Nur diesen“ ohne Kennung löscht nie die ganze Serie', () => {
    assert.throws(() => deleteTarget({ recurring: true }, 'instance'), /nicht einzeln löschen/)
    assert.equal(deleteTarget({ recurring: true }, 'series'), null)
  })
})

describe('Essensplan', () => {
  const meals = ['Frühstück', 'Mittagessen', 'Abendessen']
  const meal = { ...occurrence, location: 'Garten', description: 'Grillkohle mitbringen', categories: ['Abendessen', 'Gäste'], recipe: 'r1' } as CalEvent
  it('verschieben lässt Ort, Beschreibung, Erinnerung und weitere Kategorien stehen', () => {
    const body = mealBody(meal, meals, { meal: 'Mittagessen', start: '2027-03-02T12:00:00Z', end: '2027-03-02T13:00:00Z' })
    assert.deepEqual([body.location, body.description, body.reminder, body.recipe, body.title], ['Garten', 'Grillkohle mitbringen', 15, 'r1', 'Serie'])
    assert.deepEqual(body.categories, ['Mittagessen', 'Gäste'])
    assert.deepEqual([body.start, body.instance], ['2027-03-02T12:00:00Z', '2027-03-01T09:00:00Z'])
  })
  it('schickt mit, ob nur dieses Essen oder die ganze Serie gemeint ist', () => {
    assert.equal(mealBody(meal, meals, { meal: 'Abendessen' }, 'instance').scope, 'instance')
    assert.equal(mealBody(meal, meals, { meal: 'Abendessen' }, 'series').scope, 'series')
  })
  it('bearbeiten ändert nur Titel und Rezept', () => {
    const body = mealBody(meal, meals, { meal: 'Abendessen', title: 'Pizza', recipe: '' })
    assert.deepEqual([body.title, body.recipe, body.start, body.location, body.reminder], ['Pizza', '', meal.start, 'Garten', 15])
  })
})
