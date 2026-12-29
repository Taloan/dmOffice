import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { joined, messagesOf, returnedTexts, type Message } from './csharpMessages.ts'
import { translateServer } from '../src/i18n/serverText.ts'

// Der Server meldet deutsch, übersetzt wird im Browser (tError). Dieser Test liest die Meldungen aus dem C#-Quelltext und
// nennt jede, für die es keine englische Übersetzung gibt. Wechselnde Teile werden dabei durch X1, X2 … ersetzt.
// Fehlt eine: Eintrag in src/i18n/en/servermessages.ts oder in der Wortliste des Bereichs ergänzen.
// Texte aus Hilfsmethoden (return "…", switch, new("…")) zählen nur, wenn sie ein ganzer deutscher Satz sind.
const EN = join(import.meta.dirname, '../src/i18n/en')
const SERVER = join(import.meta.dirname, '../../DmOffice.Server')

/** Meldungen, die nie in die Oberfläche kommen: Datei -> Grund. */
const INTERNAL: Record<string, string> = {
  'Core/RestoreTool.cs': 'Befehl in der Konsole des Servers',
  'Dav/PhotoEngineProcess.cs': 'Start der Photo-Engine, steht nur im Protokoll',
  'Dav/NextcloudApi.cs': 'eigene Seite des Servers, keine Meldung der Oberfläche',
  'Mail/FraudClient.cs': 'Abruf im Hintergrund, steht nur im Protokoll', // [feature:fraudshare]
  'Mail/FraudShare.List.cs': 'Abruf im Hintergrund, steht nur im Protokoll', // [feature:fraudshare]
  'E2e.cs': 'beschädigter Umschlag, wird als „lässt sich nicht öffnen“ gemeldet',
  'Pim/CalendarModel.cs#Serie nicht ausrechenbar': 'wird im selben Aufruf abgefangen'
}
/** Texte aus Hilfsmethoden, die nicht über tError laufen: Datei -> Grund (Chat/Pukki*.cs prüft PukkiEnglishTests). */
const OWN_WAY: Record<string, string> = {
  'Coach/CoachChecks.cs': 'Antwort im Chat, übersetzt in PukkiEnglishMore.cs',
  'Coach/CoachNudges.cs': 'Nachricht im Chat, bisher nur deutsch',
  'Emergency/EmergencyApi.cs': 'beide Sprachen im Quelltext',
  'Emergency/EmergencyMail.cs': 'Fußzeile einer Mail, bisher nur deutsch',
  'Emergency/EmergencyService.cs': 'Antwort im Chat, übersetzt in PukkiEnglishMore.cs',
  'Pim/InternalInvites.cs': 'Nachricht im Chat, übersetzt in PukkiEnglishMore.cs',
  'Projects/ProjectNotify.cs': 'beide Sprachen im Quelltext'
}
const SENTENCE = /^(?:\p{Lu}|„)\S*(?:\s+\S+){2,}[.!?]$/su
const GERMAN = /[äöüß„]|\b(?:der|die|das|den|dem|ist|sind|nicht|kein\w*|bitte|wird|gibt|ein|eine|mit|hat|fehlt)\b/i
/** Kein Satz, sondern nur ein Name vor der Meldung eines anderen Programms („IMAP: …“) */
const BARE = /^[\w-]+: X1$/

const en: Record<string, string> = {}
for (const f of readdirSync(EN)) if (f.endsWith('.ts') && f !== 'index.ts')
  for (const dict of Object.values(await import(pathToFileURL(join(EN, f)).href))) Object.assign(en, dict)
const { servermessages } = await import(pathToFileURL(join(EN, 'servermessages.ts')).href)
const english = (s: string) => translateServer(s, en, servermessages)

/** Meldungen eines Quelltexts ohne Übersetzung, wechselnde Teile als {…}. */
function untranslated(source: string, read: (s: string) => Message[] = messagesOf): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = []
  for (const m of read(source)) {
    let n = 0
    const sample = joined(m.parts).map(p => p ?? `X${++n}`).join('')
    if (!/[ .]/.test(sample) || BARE.test(sample) || english(sample) !== sample) continue
    n = 0
    out.push({ line: m.line, text: joined(m.parts).map(p => p ?? `{${m.inserts[n++] ?? '…'}}`).join('') })
  }
  return out
}

test('Meldungen des Servers haben eine englische Übersetzung', () => {
  const missing: string[] = []
  let seen = 0
  for (const f of readdirSync(SERVER, { recursive: true, encoding: 'utf8' })) {
    const file = f.replaceAll('\\', '/')
    if (!file.endsWith('.cs') || /^(bin|obj)\//.test(file) || INTERNAL[file]) continue
    const source = readFileSync(join(SERVER, f), 'utf8')
    seen += messagesOf(source).length
    for (const m of untranslated(source)) if (!INTERNAL[`${file}#${m.text}`]) missing.push(`${file}:${m.line} ${m.text}`)
  }
  assert.ok(seen > 500, `nur ${seen} Meldungen gelesen`)
  assert.deepEqual(missing, [])
})

/** Deutsche Sätze aus Hilfsmethoden. */
const returned = (source: string) => returnedTexts(source).filter(m => {
  const text = joined(m.parts).map(p => p ?? 'X').join('')
  return SENTENCE.test(text) && GERMAN.test(text)
})

test('Sätze aus Hilfsmethoden haben eine englische Übersetzung', () => {
  const missing: string[] = []
  let seen = 0
  for (const f of readdirSync(SERVER, { recursive: true, encoding: 'utf8' })) {
    const file = f.replaceAll('\\', '/')
    if (!file.endsWith('.cs') || /^(bin|obj|Chat\/Pukki)/.test(file) || INTERNAL[file] || OWN_WAY[file]) continue
    const source = readFileSync(join(SERVER, f), 'utf8')
    seen += returned(source).length
    for (const m of untranslated(source, returned)) missing.push(`${file}:${m.line} ${m.text}`)
  }
  assert.ok(seen > 100, `nur ${seen} Sätze gelesen`)
  assert.deepEqual(missing, [])
})

test('Sätze aus return, switch und new fallen auf, Wörter und Englisches nicht', () => {
  const found = (s: string) => untranslated(s, returned).map(m => m.text)
  assert.deepEqual(found('if (leer) return "Der Blaubär ist nicht da.";'), ['Der Blaubär ist nicht da.'])
  assert.deepEqual(found('code switch { 1 => "Der Blaubär lehnt ab.", _ => $"Der Blaubär antwortet mit {n}." }'), ['Der Blaubär lehnt ab.', 'Der Blaubär antwortet mit {n}.'])
  assert.deepEqual(found('static Exception No() => new("Der Blaubär lässt sich nicht öffnen.");'), ['Der Blaubär lässt sich nicht öffnen.'])
  assert.deepEqual(found('return ok ? null : "Bitte den Blaubär wählen.";'), ['Bitte den Blaubär wählen.'])
  assert.deepEqual(found('return "blaubär"; x => "Blaubär"; return "The bear is not here.";'), [])
})

test('Meldungen aus x ? "a" : "b" sind nicht vertauscht', () => {
  const pairs = {
    'Eigene SFTP-Ordner sind nicht freigeschaltet.': 'Own SFTP folders are not enabled.',
    'Eigene WebDAV-Ordner sind nicht freigeschaltet.': 'Own WebDAV folders are not enabled.',
    'Das Ziel des Files-Backups ist noch nicht vollständig eingerichtet.': 'The target of the Files backup is not fully set up yet.',
    'Im Storage Extender ist kein Ziel eingerichtet und eingeschaltet.': 'No target is set up and switched on in the Storage Extender.',
    'Zu viele Uploads auf einmal. Bitte später noch einmal.': 'Too many uploads at once. Please try again later.'
  }
  for (const [de, to] of Object.entries(pairs)) assert.equal(english(de), to)
})

test('Fachbegriffe stehen auf beiden Seiten derselben Meldung', () => {
  // Vertauschte Nachbarn verraten sich an Namen, die nur auf einer Seite stehen
  const names = ['SFTP', 'WebDAV', 'IMAP', 'SMTP', 'Storage Extender', 'AbuseIPDB', 'Microsoft', 'OneDrive', 'pCloud', 'Garmin', 'FinTS', 'IBAN', 'ZIP', 'PDF', 'CSV', 'TAN', 'PIN']
  const has = (s: string, n: string) => new RegExp(`(?<![A-Za-z])${n}(?![a-z])`).test(s)
  const wrong = Object.entries<string>(servermessages).flatMap(([de, to]) => names.filter(n => has(de, n) !== has(to, n)).map(n => `${n}: ${de} => ${to}`))
  assert.deepEqual(wrong, [])
})

test('Meldung der Bank: Hinweis und Text der Bank', () => {
  assert.equal(english('Regel „Werbung“: Ungültiger Ausdruck an Stelle 3: Es fehlt eine schließende Klammer „)“'), 'Rule “Werbung”: Invalid expression at position 3: A closing bracket “)” is missing')
})

test('Muster haben auf beiden Seiten dieselben Platzhalter', () => {
  const names = (s: string) => [...s.matchAll(/\{([a-z]+)\}/g)].map(m => m[1]).sort().join()
  assert.deepEqual(Object.entries<string>(servermessages).filter(([de, to]) => names(de) !== names(to)), [])
})

test('eine neue Meldung ohne Übersetzung fällt auf, auch zusammengesetzt', () => {
  const found = (s: string) => untranslated(s).map(m => m.text)
  assert.deepEqual(found('return Results.Json(new { error = "Der Blaubär ist nicht da." }, statusCode: 404);'), ['Der Blaubär ist nicht da.'])
  assert.deepEqual(found('throw new ArgumentException($"Höchstens {Max("a", 3)} Blaubären je {x}.");'), ['Höchstens {Max("a", 3)} Blaubären je {x}.'])
  assert.deepEqual(found('throw new IOException(what + ": der Blaubär " + "ist voll.");'), ['{what}: der Blaubär ist voll.'])
  assert.deepEqual(found('new { error = leer ? "Bitte Blaubär wählen." : "Passwort falsch." }'), ['Bitte Blaubär wählen.'])
  assert.deepEqual(found('error = ex.Message ?? "Der Blaubär fehlt.";'), ['Der Blaubär fehlt.'])
  assert.deepEqual(found('// throw new Exception("Der Blaubär fehlt.");\nif (error == "Der Blaubär fehlt.") return;'), [])
})

test('wechselnde Teile bleiben stehen, bekannte Meldungen darin werden übersetzt', () => {
  const dict = {
    'Passwort falsch.': 'Wrong password.', 'server|Lesen': 'Reading', 'Ordner fehlt': 'Folder missing', 'Version verworfen': 'version discarded',
    '„{name}“ gibt es schon.': '“{name}” already exists.'
  }
  const templates = {
    'Höchstens {a} Felder.': 'At most {a} fields.', 'Höchstens {a} eigene Felder.': 'At most {a} fields of your own.',
    'Gespeichert, nicht verschickt: {error}': 'Saved, not sent: {error}', '{what}: der Speicher ist voll.': '{what}: the storage is full.',
    '„{a}“ passt nicht zu „{b}“.': '“{a}” does not match “{b}”.'
  }
  const tr = (s: string) => translateServer(s, dict, templates)
  assert.equal(tr('Höchstens 20 Felder.'), 'At most 20 fields.')
  assert.equal(tr('Höchstens 20 eigene Felder.'), 'At most 20 fields of your own.')
  assert.equal(tr('Gespeichert, nicht verschickt: Passwort falsch.'), 'Saved, not sent: Wrong password.')
  assert.equal(tr('Lesen: der Speicher ist voll.'), 'Reading: the storage is full.')
  assert.equal(tr('„Lesen“ passt nicht zu „a$&b“.'), '“Lesen” does not match “a$&b”.')
  assert.equal(tr('Ordner fehlt: Passwort falsch.'), 'Folder missing: Wrong password.')
  assert.equal(tr('Einkauf: Version verworfen'), 'Einkauf: version discarded')
  assert.equal(tr('„Einkauf“ gibt es schon.'), '“Einkauf” already exists.')
  assert.equal(tr('Etwas ganz anderes.'), 'Etwas ganz anderes.')
})

test('tError benutzt diese Übersetzung', () => {
  const index = join(EN, '../index.ts')
  assert.ok(existsSync(index) && readFileSync(index, 'utf8').includes('return translateServer(message, en, servermessages)'))
})
