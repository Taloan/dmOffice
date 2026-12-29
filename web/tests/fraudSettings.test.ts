// [feature:fraudshare]
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fraudshare } from '../src/i18n/en/fraudshare.ts'

test('Fraud & Junk Prevention: Die Erläuterung nennt, was sich aus Prüfsummen ermitteln lässt, und alle Fristen', () => {
  const source = readFileSync(new URL('../src/settings/FraudSettings.tsx', import.meta.url), 'utf8')
  const text = (start: string) => { const de = [...source.matchAll(/t\('([^']*)'\)/g)].map(m => m[1]).find(x => x.startsWith(start)) ?? ''; assert.ok(fraudshare[de], start); return [de, fraudshare[de]] }
  const trial = text('Aus der Prüfsumme')
  assert.match(trial[0], /einer Domain oder Telefonnummer lässt sich der ursprüngliche Wert durch Ausprobieren ermitteln\./)
  assert.match(trial[1], /can be found by trial and error/)
  text('Prüfsummen sind nicht vollständig anonym')
  text('Übertragen werden Prüfsummen'); text('Dazu kommt je Prüfsumme'); text('Meldungen werden mit einer festen Kennung')
  // Vor der Teilnahme steht da, wer die Meldungen bekommt
  const to = text('Die Meldungen gehen an')
  for (const x of to) assert.match(x, /dmOffice Cloud \(cloud\.dmoffice\.de\).*Hetzner/)
  text('fraud|Impressum'); text('fraud|Datenschutzerklärung')
  assert.match(source, /\/impressum\/.*\/en\/legal-notice\//); assert.match(source, /\/datenschutz\/.*\/en\/privacy-policy\//)
  // [feature:fraudpairs]
  text('Weicht die Domain eines Links'); text('Das gilt auch für die gemeinsame Prüfsumme'); text('Als vertrauenswürdig eingestufte Mails')
  // [/feature:fraudpairs]
  const terms = text('Meldungen und IP-Adressen werden nach 30 Tagen gelöscht, Meldungen vertrauenswürdiger')
  assert.match(terms[0], /Zurückgenommene Meldungen wirken nicht mehr und werden spätestens 30 Tage nach der Meldung gelöscht\./)
  assert.match(terms[1], /Withdrawn reports .* deleted no later than 30 days after the report\./)
  const kept = text('Bis zu 180 Tage lang')
  assert.match(kept[0], /von vertrauenswürdigen oder bewährten Installationen bestätigt.*Die Kennung wird 180 Tage nach der letzten Meldung gelöscht\. Bei gesperrten und vertrauenswürdigen Installationen bleibt sie dauerhaft gespeichert\./)
  assert.match(kept[1], /confirmed by trusted or proven installations.*deleted 180 days after the last report/)
})

test('Fraud & Junk Prevention: Vom Admin abgeschaltet lässt sich die Teilnahme noch beenden, aber nicht beginnen', () => {
  const source = readFileSync(new URL('../src/settings/FraudSettings.tsx', import.meta.url), 'utf8')
  assert.match(source, /setSt\(r\.available \|\| r\.on \? r : null\)/)
  assert.match(source, /disabled=\{!st\.available && !st\.on\}/)
  assert.ok(fraudshare['Du kannst deine Teilnahme trotzdem beenden. dmOffice nimmt deine Meldungen dann zurück.'])
})
// [/feature:fraudshare]
