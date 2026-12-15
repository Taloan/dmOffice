import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildStories, buildTopics, shortSource, similar, stems } from '../src/headlines/stories.ts'

const item = (title: string, at: string, category?: string) => ({ title, at, category })

describe('Schlagzeilen nach Themen', () => {
  it('ähnliche Titel', () => {
    assert.ok(similar(stems('Landtag wählt neuen Ministerpräsidenten'), stems('Ministerpräsident im Landtag gewählt: die Reaktionen')))
    assert.ok(!similar(stems('Landtag wählt neuen Ministerpräsidenten'), stems('Pokalabend: Favorit scheitert nach Verlängerung')))
    // ein gemeinsames Wort reicht nicht
    assert.ok(!similar(stems('Landtag beschließt Haushalt'), stems('Landtag Bayern: Feuerwehr übt Großeinsatz')))
  })

  it('Geschichten: neueste Meldung vorn, ähnliche darunter', () => {
    const s = buildStories([
      item('Ministerpräsident im Landtag gewählt: Reaktionen', '2026-12-08T20:00:00Z'),
      item('Landtag wählt neuen Ministerpräsidenten', '2026-12-08T22:00:00Z'),
      item('Neue Akku-Generation lädt in zwölf Minuten', '2026-12-08T21:00:00Z'),
    ])
    assert.equal(s.length, 2)
    assert.equal(s[0].lead.title, 'Landtag wählt neuen Ministerpräsidenten')
    assert.deepEqual(s[0].more.map(m => m.title), ['Ministerpräsident im Landtag gewählt: Reaktionen'])
  })

  it('Rubriken: aus dem Feed, sonst „Weitere“ am Ende', () => {
    const t = buildTopics([
      item('Pokalabend: Favorit scheitert', '2026-12-08T20:00:00Z', 'sport'),
      item('Skirennfahrerin gibt Comeback bekannt', '2026-12-08T19:00:00Z', 'Sport'),
      item('Ohne Rubrik', '2026-12-08T18:00:00Z'),
      item('Browser-Update schließt Lücke', '2026-12-08T17:00:00Z', 'Technik'),
    ], 'Weitere')
    assert.deepEqual(t.map(x => [x.name, x.count]), [['Sport', 2], ['Technik', 1], ['Weitere', 1]])
  })
})

describe('Kurzer Quellenname', () => {
  it('schneidet Werbezeilen ab', () => {
    assert.equal(shortSource('tagesschau.de - die erste Adresse für Nachrichten und Information'), 'tagesschau.de')
    assert.equal(shortSource('heise online – IT-News'), 'heise online')
    assert.equal(shortSource('Spiegel | Politik'), 'Spiegel')
    assert.equal(shortSource('ZDFheute'), 'ZDFheute')
    // Bindestrich im Namen bleibt, zu kurzer Kopf ebenfalls
    assert.equal(shortSource('Rhein-Zeitung'), 'Rhein-Zeitung')
    assert.equal(shortSource('n - tv Nachrichten'), 'n - tv Nachrichten')
    assert.equal(shortSource('Ein sehr langer Feedname ohne jeden Trenner darin'), 'Ein sehr langer Feedname ohne j…')
  })
})
