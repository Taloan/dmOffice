import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { englishNumber, translateDetail, translateNumbers } from '../src/i18n/detail.ts'
import { app } from '../src/i18n/en/app.ts'
import { server } from '../src/i18n/en/server.ts'
import { lenscorr } from '../src/i18n/en/lenscorr.ts'

const en = { ...app, ...lenscorr }
const tr = (s: string) => translateDetail(s, en)

test('Zahlen in englischer Schreibweise', () => {
  assert.equal(englishNumber('1.234'), '1,234')
  assert.equal(englishNumber('1.234.567'), '1,234,567')
  assert.equal(englishNumber('1,5'), '1.5')
  assert.equal(englishNumber('42'), '42')
})

test('Zahlen als Platzhalter, Teile an Komma und Punkt', () => {
  assert.equal(tr('3 Ordner, 1.234 Fotos und Videos, 2 überwacht'), '3 folders, 1,234 photos and videos, 2 watched')
  assert.equal(tr('1 Ordner, 1 Fotos und Videos'), '1 folder, 1 photo or video')
  assert.equal(tr('4 Datenbanken, alles in Ordnung'), '4 databases, everything OK')
  assert.equal(tr('4 Datenbanken, 1 Index neu aufgebaut, alles in Ordnung'), '4 databases, 1 index rebuilt, everything OK')
  assert.equal(tr('24 Dateien am Ziel'), '24 files at the destination')
  assert.equal(tr('angehalten · 2 überwachte Ordner'), 'paused · 2 watched folders')
  assert.equal(tr('ausgeschaltet · 1.200 von 1.500 Inhalten am Ziel, 300 offen'), 'switched off · 1,200 of 1,500 items at the destination, 300 pending')
})

test('Fehlermeldung mit wechselnder Zahl', () => {
  assert.equal(translateNumbers('Speicher voll – das Kontingent von 500 MB ist ausgeschöpft', server), 'Storage full – the quota of 500 MB has been used up')
  assert.equal(translateNumbers('Die Datei 12.txt fehlt', server), undefined)
})

test('Muster mit wechselndem Text', () => {
  assert.equal(tr('Fotos 2024, Urlaub angefordert – startet gleich'), 'Fotos 2024, Urlaub requested – starting shortly')
  assert.equal(tr('12 Fotos noch nicht ausgelesen – gerade /mnt/fotos (Vorschauen)'), '12 photos not read yet – currently /mnt/fotos (previews)')
  assert.equal(tr('Abgleich Urlaub: 3 von 1.000 am neuen Ziel gefunden, 2 aus dem Index entfernt'), 'Matching Urlaub: 3 of 1,000 found at the new location, 2 removed from the index')
  assert.equal(tr('Abgleich Urlaub: 3 von 1.000 am neuen Ziel gefunden'), 'Matching Urlaub: 3 of 1,000 found at the new location')
  assert.equal(tr('Abgleich Urlaub'), 'Matching Urlaub')
  assert.equal(tr('/mnt/fotos: Vorschaubilder 1.200'), '/mnt/fotos: thumbnails 1,200')
  assert.equal(tr('prüft „Archiv“: 5.000 Einträge'), 'checking “Archiv”: 5,000 entries')
  assert.equal(tr('Beschädigt: Mail, Notizen – Verwaltung → Dateien → Datenbanken'), 'Damaged: Mail, Notizen – Admin → Files → Databases')
})

test('Ergebnisse aus Feature-Wörterbüchern', () => {
  assert.equal(tr('Objektivkorrektur bei 8 Fotos eingetragen'), 'Lens correction added to 8 photos')
  assert.equal(tr('Objektivkorrektur bei 1 Foto eingetragen, 2 Vorschaubilder nicht erneuert'), 'Lens correction added to 1 photo, 2 previews not renewed')
})

test('Unbekanntes und schon Englisches bleiben', () => {
  assert.equal(tr('IMG_1234.jpg'), 'IMG_1234.jpg')
  assert.equal(tr('Lens correction added to 8 photos'), 'Lens correction added to 8 photos')
  assert.equal(tr('anna@example.org'), 'anna@example.org')
  assert.equal(tr(''), '')
})

test('Datenbank aus dem Backup ersetzt: die Teile der Meldung sind übersetzt', () => {
  const s = (x: string) => translateDetail(x, server)
  assert.equal(s('Aus dem Stand ersetzt. Die bisherige Datei liegt als ab12.db.beschaedigt-20261223-101500 daneben.'),
    'Replaced from the backup. The previous file is kept next to it as ab12.db.beschaedigt-20261223-101500.')
  assert.match(s('3 Dateien, die nach dem Stand dazukamen, liegen im Ordner „Nach Wiederherstellung gefunden“.'), /^Files added after the backup: 3\./)
  // Der Wortlaut des Servers und der Schlüssel gehören zusammen
  const cs = new URL('../../DmOffice.Server/Core/DbRescue.cs', import.meta.url)
  const parts = [...readFileSync(cs, 'utf8').matchAll(/parts\.Add\(\$"([^"]+)"\)/g)].map(m => m[1].replace('{S3Mirror.RescueFolder}', 'Ordner').replace(/\{[^}]+\}/g, '30'))
  assert.equal(parts.length, 3)
  for (const p of parts) assert.notEqual(s(p), p)
})
