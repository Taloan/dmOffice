// Eigenes Mailfenster: Meldung und „Rückgängig“ im Hauptfenster, „Kein Betrug“ und das Angebot zum Absender
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { deletedForGood, mailHash, onFiled, readMailHash, sameMail, tellFiled, untilFound, type Filed } from '../src/mail/filedInWindow.ts'

const read = (p: string) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')
const mail = { item: { id: 1 }, to: 'junk', changed: true, text: 'x' } as unknown as Filed

test('Hauptfenster bekommt die Mail; ohne Hauptfenster bleibt es beim Schließen', () => {
  const main = {}, got: Filed[] = []
  assert.equal(tellFiled(main, mail), false)
  const off = onFiled(main, f => got.push(f))
  assert.equal(tellFiled(main, mail), true)
  assert.deepEqual(got, [mail])
  off()
  assert.equal(tellFiled(main, mail), false)
  assert.equal(tellFiled(null, mail), false)
  assert.equal(tellFiled(undefined, mail), false)
  assert.equal(tellFiled({ get __dmFiled() { throw new Error('anderes Fenster') } }, mail), false)
})

test('Das Mailfenster öffnet genau die angeklickte von mehreren Mails mit derselben Message-ID', () => {
  const m = { account: 'a b', messageId: '<x/1%@example.org>', folder: 'Archiv/2026 #1', uid: 42 }
  assert.deepEqual(readMailHash(mailHash(m)), m)
  assert.deepEqual(readMailHash('#/popup/mail/a/x%40example.org'), { account: 'a', messageId: 'x@example.org' })
  assert.equal(readMailHash('#/popup/mail/a'), null)
  assert.equal(readMailHash('#/popup/mail/a/%E0%A4%A'), null)
  const row = (subject: string, address: string) => ({ subject, from: { name: null, address } }) as unknown as Parameters<typeof sameMail>[0]
  assert.equal(sameMail(row('A', 'x@example.org'), row('A', 'x@example.org')), true)
  assert.equal(sameMail(row('A', 'x@example.org'), row('B', 'x@example.org')), false)
  assert.equal(sameMail(row('A', 'x@example.org'), row('A', 'y@example.org')), false)
})

test('Junk, Junk melden, Phishing melden und Löschen melden sich vor dem Schließen im Hauptfenster', () => {
  const act = read('mail/MailWindow.tsx').match(/const act = async[\s\S]*?\n  }\n/)![0]
  const closes = [...act.matchAll(/window\.close\(\)/g)].map(m => act.slice(0, m.index).split('\n').slice(-4).join('\n'))
  assert.equal(closes.length, 2)
  for (const c of closes) assert.match(c, /tellFiled\(window\.opener/)
  assert.match(act, /to: 'trash'/)
  assert.match(read('mail/MailView.tsx'), /onFiled\(window/)
})

test('„Kein Betrug“ auch im eigenen Fenster, das Angebot geht mit „Rückgängig“', () => {
  const win = read('mail/MailWindow.tsx'), view = read('mail/MailView.tsx')
  assert.match(win, /onTrustOffer=\{/)
  assert.match(win, /<TrustOffer check=/)
  assert.match(win, /undoable\(reportedText[^\n]*\n\s*setTrustOffer\(null\)/)
  assert.equal(view.match(/setTrustOffer\(withoutOffer\(/g)?.length, 2)
  // Jedes Angebot, zu dem es ein „Rückgängig“ gibt, kennt seine Mail
  assert.equal(view.match(/setTrustOffer\(\{ check: tc[^}]*mail: /g)?.length, 2)
})

test('Rückgängig zu einer Mail gehört zu E-Mail, auch wenn das Hauptfenster einen anderen Bereich zeigt', async () => {
  // undo.tsx ohne Oberfläche laden: nur die Liste der Schritte zählt hier
  const g = globalThis as Record<string, unknown>, old = { window: g.window, location: g.location }
  let changed = () => {}, snap = () => ({ steps: [] as { label: string }[], shown: null as { label: string } | null })
  g.window = { addEventListener: (_: string, f: () => void) => { changed = f }, setTimeout: () => 0 }
  g.location = { hash: '#/calendar' }
  try {
    const js = ts.transpileModule(read('shell/undo.tsx'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    const m = { exports: {} as Record<string, any> }
    const stub = new Proxy({}, { get: (_, k) => k === 'useSyncExternalStore' ? (_s: unknown, get: typeof snap) => { snap = get } : k === 'makeStyles' ? () => () => ({}) : k === 'tokens' ? {} : () => {} })
    new Function('require', 'module', 'exports', js)(() => stub, m, m.exports)
    const { pushUndo, undoStep, useUndoSteps } = m.exports
    useUndoSteps()
    const ran: string[] = []
    pushUndo('Termin', async () => { ran.push('Termin') })
    pushUndo('Mail', async () => { ran.push('Mail') }, 'mail')
    assert.deepEqual(snap().steps.map(s => s.label), ['Termin'])
    assert.equal(snap().shown?.label, 'Termin') // Die Leiste des offenen Bereichs bleibt stehen
    await undoStep() // Strg+Z im Kalender
    assert.deepEqual(ran, ['Termin'])
    ;(g.location as { hash: string }).hash = '#/mail'
    changed()
    assert.deepEqual(snap().steps.map(s => s.label), ['Mail'])
    await undoStep()
    assert.deepEqual(ran, ['Termin', 'Mail'])
  } finally { Object.assign(g, old) }
  assert.match(read('App.tsx'), /pushUndo\(title, undo, area\)/)
  assert.match(read('mail/MailView.tsx').match(/const offerMoveBack = [\s\S]*?\n  }\n/)![0], /\}, 'mail'\)/)
})

test('Verschobene Mail im offenen Fenster: suchen, bis sie am neuen Platz steht; bis dahin keine Befehle', async () => {
  let tries = 0
  const waits: number[] = [], wait = async (ms: number) => { waits.push(ms) }
  const find = async () => { if (++tries < 4) throw new Error('404'); return { uid: 9 } }
  assert.deepEqual(await untilFound(find, () => true, wait), { uid: 9 })
  assert.equal(waits.length, 3)
  // Inzwischen wieder zurückgeholt oder Fenster zu: Der alte Fund zählt nicht mehr
  let on = true
  assert.equal(await untilFound(async () => { on = false; return { uid: 9 } }, () => on, wait), null)

  const win = read('mail/MailWindow.tsx'), act = win.match(/const act = async[\s\S]*?\n  }\n/)![0]
  assert.match(act, /if \(!item \|\| moving\) return/)
  assert.match(act, /if \(moves\) follow\(item, inbox\)/)
  assert.match(act, /move-back`[^\n]*\n\s*if \(moves\) follow\(item, item\.folder\)/)
  assert.match(act, /if \(from\?\.inJunk\) follow\(item, from\.inbox\)/)
  assert.equal(win.match(/disabled=\{moving\}|disabled: moving/g)?.length, 5)
})

test('Kopfleiste auf schmalen Anzeigen: Version nur unter Hilfe, Knöpfe nie unter 28 px', () => {
  const css = read('global.css'), narrow = css.slice(css.indexOf('@media (max-width: 767px) {\n  .dm-titlebar'))
  assert.match(narrow, /\.dm-release \{ display: none; \}/)
  assert.match(narrow, /> button \{ flex-shrink: 10000; min-width: 28px; \}/)
  const shell = read('shell/Shell.tsx')
  assert.match(shell, /mergeClasses\(s\.release, 'dm-release'\)/)
  assert.match(shell, /mergeClasses\(s\.topButton, 'dm-account'\)/)
  assert.match(shell, /<HelpMenu [^>]*release=\{version\.release\}/)
  assert.match(read('shell/Help.tsx'), /dmOffice \{release && <span[^>]*>v\{release\}/)
})

test('Die Suche nach einer verschobenen Mail endet nach etwa zwei Minuten, ohne Anmeldung sofort', async () => {
  let waited = 0
  assert.equal(await untilFound(async () => null, () => true, async ms => { waited += ms }), null)
  assert.ok(waited >= 120000 && waited < 135000, String(waited))
  let tries = 0
  await assert.rejects(untilFound(async () => { tries++; throw Object.assign(new Error('Nicht angemeldet'), { status: 401 }) }, () => true, async () => {}), /Nicht angemeldet/)
  assert.equal(tries, 1)
  // Danach sind die Befehle wieder frei
  assert.match(read('mail/MailWindow.tsx').match(/const follow = async[\s\S]*?\n  }\n/)![0], /setMoving\(false\)\n  }\n$/)
})

test('Endgültiges Löschen fragt im Mailfenster wie im Hauptfenster nach', () => {
  const folders = [{ path: 'INBOX', special: 'inbox' }, { path: 'Papierkorb', special: 'trash' }]
  assert.equal(deletedForGood(folders, 'INBOX'), false)
  assert.equal(deletedForGood(folders, 'Papierkorb'), true)
  assert.equal(deletedForGood(folders.slice(0, 1), 'INBOX'), true)
  const act = read('mail/MailWindow.tsx').match(/const act = async[\s\S]*?\n  }\n/)![0], ask = "t('1 Mail endgültig löschen? Das lässt sich nicht rückgängig machen.')"
  assert.ok(act.includes(ask) && read('mail/MailView.tsx').includes(ask))
  assert.ok(act.indexOf('deletedForGood(') < act.indexOf('`/api/mail/${item.account}/${what}`'))
})
