// Texteditor: Laden, Speichern und Konflikte (fileCore.ts). Getipptes geht auf keinem dieser Wege verloren.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createFile, type FileOptions, type FileView } from '../src/textedit/fileCore.ts'

const U8 = (s: string) => new TextEncoder().encode(s), str = (d: Uint8Array) => new TextDecoder().decode(d)
const http = (status: number) => Object.assign(new Error('HTTP ' + status), { status })
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms))
/** Tor: Eine Anfrage wartet, bis open gerufen wird */
const gate = () => { let open = () => {}; const p = new Promise<void>(r => { open = r }); return { p, open } }

function setup(first = 'alt', o: { manual?: boolean; discard?: boolean; times?: { after: number; every: number; retry: number } } = {}) {
  const s = {
    server: first, etag: 'e1', offline: false, text: null as string | null, hows: [] as unknown[], puts: [] as { text: string; explicit: boolean }[], errors: [] as string[], copies: [] as string[], lost: [] as string[], asked: 0,
    manual: o.manual ?? false, view: null as FileView | null, wait: null as Promise<void> | null, /** Mit diesem Status abweisen */ refuse: 0, /** Schreiben, aber die nächste Antwort geht verloren */ lose: false,
  }
  const opt: FileOptions<string | null, string> = {
    source: {
      name: 'a.txt', ablage: true,
      async read() { const w = s.wait; if (w) { s.wait = null; await w } if (s.offline) throw new TypeError('offline'); return { data: U8(s.server), etag: s.etag } },
      async write(d, etag, x) { const w = s.wait; if (w) { s.wait = null; await w } if (s.offline) throw new TypeError('offline'); if (s.refuse) throw http(s.refuse); if (etag !== s.etag) throw http(409); s.server = str(d); s.puts.push({ text: s.server, explicit: x.explicit }); s.etag = 'e' + (s.puts.length + 1); if (s.lose) { s.lose = false; throw new TypeError('offline') } return s.etag },
      async copy(d) { s.copies.push(str(d)); return 'a (Kopie).txt' },
    },
    now: () => s.text, same: (a, b) => a === b, bytes: x => ({ ok: true, data: U8(x ?? '') }),
    loaded: (d, how) => { s.text = str(d); s.hows.push(how) },
    manual: () => s.manual, onError: e => s.errors.push((e as Error).message), onCopied: () => {}, onUnfit: () => {}, onLost: why => s.lost.push(why),
    mayDiscard: async () => { s.asked++; return o.discard ?? false },
  }
  const file = createFile<string | null, string>(() => opt, v => { s.view = v }, o.times ?? { after: 20, every: 0, retry: 60000 })
  return { s, file, type: (x: string) => { s.text = x; file.changed() } }
}

test('Neu lesen, während des Ladens getippt: Es wird gefragt, der Text bleibt und wird danach gespeichert', async () => {
  const { s, file, type } = setup(); await file.load()
  const g = gate(); s.wait = g.p
  const load = file.load('latin1'); await tick(); type('alt und neu'); await tick(40)
  assert.deepEqual(s.puts, [], 'nicht in das Laden hinein speichern')
  g.open(); assert.equal(await load, false)
  assert.deepEqual([s.asked, s.text], [1, 'alt und neu'])
  await tick(60); assert.equal(s.server, 'alt und neu'); assert.equal(s.view!.state, 'saved')
  // Zugestimmt: Der geladene Stand ersetzt es
  const b = setup('alt', { discard: true }); await b.file.load(); const h = gate(); b.s.wait = h.p
  const again = b.file.load(); await tick(); b.type('weg'); h.open(); assert.equal(await again, true); assert.equal(b.s.text, 'alt')
  // Nichts getippt: keine Frage
  await b.file.load(); assert.equal(b.s.asked, 1)
})

test('Neu lesen scheitert am Netz: Der Editor behält Text und Zustand', async () => {
  const { s, file, type } = setup('alt', { manual: true }); await file.load(); type('neu')
  s.offline = true; assert.equal(await file.load(), false)
  assert.deepEqual([s.text, s.view!.ready, s.view!.error, s.view!.state, s.errors], ['neu', true, null, 'dirty', ['offline']])
  s.offline = false; assert.equal(await file.flush(true), true); assert.equal(s.server, 'neu')
})

test('Konflikt, „Anderen Stand laden“ scheitert, danach „Überschreiben“: Der eigene Stand steht in der Datei', async () => {
  const { s, file, type } = setup('alt', { manual: true }); await file.load(); type('meins')
  s.server = 'fremd'; s.etag = 'x1'
  assert.equal(await file.flush(true), false); assert.equal(s.view!.state, 'conflict')
  s.offline = true; await file.load(); assert.equal(s.view!.state, 'conflict'); assert.equal(s.text, 'meins')
  await file.overwrite(); assert.equal(s.view!.state, 'conflict', 'ohne Netz bleibt die Frage stehen')
  s.offline = false; await file.overwrite()
  assert.deepEqual([s.server, s.view!.state], ['meins', 'saved'])
})

test('Konflikt: Als Kopie speichern, dann den anderen Stand laden; scheitert das Laden, bleibt der eigene', async () => {
  const { s, file, type } = setup('alt', { manual: true }); await file.load(); type('meins')
  s.server = 'fremd'; s.etag = 'x1'; await file.flush(true)
  const read = gate(); s.wait = read.p; const run = file.saveCopy(); await tick(); s.offline = true; read.open(); await run
  assert.deepEqual([s.copies, s.text, s.view!.state], [['meins'], 'meins', 'conflict'])
  s.offline = false; await file.load(); assert.deepEqual([s.text, s.view!.state], ['fremd', 'saved'])
})

test('Eine gewählte Kodierung gilt für ein Laden, nicht für den nächsten Stand', async () => {
  const { s, file, type } = setup('alt', { manual: true }); await file.load(); await file.load('latin1')
  type('meins'); s.server = 'fremd'; s.etag = 'x1'; await file.flush(true); await file.load()
  assert.deepEqual(s.hows, [undefined, 'latin1', undefined])
})

test('Strg+S und weitergetippt: eine ausdrückliche Version, das Weitere wartet auf den nächsten Befehl', async () => {
  const { s, file, type } = setup('alt', { manual: true }); await file.load(); type('eins')
  let g = gate(); s.wait = g.p; const save = file.flush(true); await tick()
  type('eins zwei'); g.open()
  assert.equal(await save, false, 'nicht alles steht in der Datei: Wer danach schließen wollte, bleibt offen'); await tick(60)
  assert.deepEqual(s.puts, [{ text: 'eins', explicit: true }]); assert.equal(s.view!.state, 'dirty')
  // Mit automatischem Speichern folgt das Weitere von selbst, aber nicht als eigene Version
  s.manual = false; type('drei'); g = gate(); s.wait = g.p; const b = file.flush(true); await tick(); type('drei vier'); g.open(); await b; await tick(60)
  assert.deepEqual(s.puts.slice(1), [{ text: 'drei', explicit: true }, { text: 'drei vier', explicit: false }]); assert.equal(s.view!.state, 'saved')
  // Automatisch gespeichert, dann Strg+S ohne Änderung: wird eine eigene Version
  assert.equal(await file.flush(true), true); assert.deepEqual(s.puts.at(-1), { text: 'drei vier', explicit: true })
})

test('Automatisches Speichern und Schließen: Was währenddessen getippt wird, kommt mit', async () => {
  const { s, file, type } = setup(); await file.load(); type('eins')
  const g = gate(); s.wait = g.p; const close = file.flush(); await tick(); type('eins zwei'); g.open()
  assert.equal(await close, true); assert.equal(s.server, 'eins zwei')
})

test('Ohne Speichern geschlossen, während ein Speichern lief: Danach wird nichts mehr geschrieben, schon gar kein leerer Text', async () => {
  for (const manual of [true, false]) {
    const { s, file, type } = setup('alt', { manual }); await file.load(); type('eins')
    const g = gate(); s.wait = g.p; const save = file.flush(manual); await tick(); type('eins zwei')
    file.stop(); s.text = null; g.open(); await save; await tick(60)
    assert.equal(s.server, 'eins'); assert.equal(s.puts.length, 1)
  }
})

test('Neu lesen, während noch gespeichert wird: Auch was vor dem Lesen getippt wird, verschwindet nicht ohne Frage', async () => {
  const { s, file, type } = setup(); await file.load(); type('eins')
  const g = gate(); s.wait = g.p; const save = file.flush(); await tick()
  const load = file.load(); type('eins zwei'); g.open(); await save
  assert.equal(await load, false); assert.deepEqual([s.asked, s.text], [1, 'eins zwei'])
  await tick(60); assert.equal(s.server, 'eins zwei')
})

test('Änderung zurückgenommen, während sie gespeichert wird: Der Stand gilt als offen und kommt noch in die Datei', async () => {
  const { s, file, type } = setup(); await file.load(); type('eins')
  const g = gate(); s.wait = g.p; const save = file.flush(); await tick(); type('alt')
  assert.equal(file.dirty(), true, 'sonst schlösse sich der Editor ohne Rückfrage'); g.open()
  assert.equal(await save, true); assert.equal(s.server, 'alt')
})

test('Schließen gleich nach Strg+S mit weiterem Text: Der Rest wird gespeichert, statt dass ein Fehler gemeldet wird', async () => {
  const { s, file, type } = setup(); await file.load(); type('eins')
  const g = gate(); s.wait = g.p; void file.flush(true); await tick(); type('eins zwei'); const close = file.flush(); g.open()
  assert.equal(await close, true); assert.deepEqual(s.puts, [{ text: 'eins', explicit: true }, { text: 'eins zwei', explicit: false }])
})

test('Abgelehntes Speichern, dann die Änderung zurückgenommen: Es ist nichts mehr offen', async () => {
  const { s, file, type } = setup('alt', { manual: true }); await file.load(); type('neu')
  s.refuse = 423; await file.flush(true); assert.equal(s.view!.state, 'error')
  type('alt'); assert.equal(s.view!.state, 'saved'); assert.equal(file.dirty(), false)
})

test('Konflikt: Zwei Antworten kurz nacheinander, es gilt die erste', async () => {
  const { s, file, type } = setup('alt', { manual: true }); await file.load(); type('meins')
  s.server = 'fremd'; s.etag = 'x1'; await file.flush(true)
  const g = gate(); s.wait = g.p; const one = file.overwrite(), two = file.saveCopy(); g.open(); await one; type('meins und mehr'); await two
  assert.deepEqual([s.server, s.text, s.copies], ['meins', 'meins und mehr', []])
})

test('Strg+S, wenn die Antwort auf das automatische Speichern verloren ging: Es wird trotzdem eine eigene Version', async () => {
  const { s, file, type } = setup(); await file.load(); type('neu')
  s.lose = true; await file.flush(); assert.equal(s.server, 'neu'); assert.equal(await file.flush(true), true)
  assert.deepEqual(s.puts.map(x => x.explicit), [false, true])
})

test('Schreibrecht weg oder Datei gelöscht: kein neuer Versuch von selbst, die Kopie enthält alles', async () => {
  for (const [status, why] of [[403, 'right'], [404, 'gone']] as const) {
    const { s, file, type } = setup('alt', { times: { after: 10, every: 0, retry: 10 } }); await file.load()
    s.refuse = status; type('meins'); await tick(80)
    assert.deepEqual([s.lost, s.errors, s.view!.state, file.dirty(), file.lost()], [[why], [], 'error', true, why])
    assert.equal(await file.keepCopy(), true); assert.deepEqual(s.copies, ['meins']); assert.equal(file.dirty(), true, 'in der Datei steht es weiter nicht')
    s.refuse = 0; assert.equal(await file.flush(true), true); assert.deepEqual([s.server, file.lost()], ['meins', null])
  }
})

test('Aus einem anderen Fenster mitgenommener Text: Steht in der Datei inzwischen ein anderer Stand, ist es ein Konflikt', async () => {
  const { s, file } = setup('fremd'); s.etag = 'x1'; await file.load()
  s.text = 'mein Text'; file.basedOn('e1')
  assert.equal(s.view!.state, 'conflict'); await tick(60)
  assert.equal(await file.flush(true), false); assert.deepEqual([s.server, s.puts], ['fremd', []], 'nichts überschrieben')
  await file.overwrite(); assert.equal(s.server, 'mein Text')
  // Derselbe Stand: eine gewöhnliche Änderung, die von selbst gespeichert wird
  const b = setup('alt'); await b.file.load(); b.s.text = 'neu'; b.file.basedOn('e1')
  assert.equal(b.s.view!.state, 'dirty'); await tick(60); assert.equal(b.s.server, 'neu')
  // In der Datei steht schon derselbe Text: nichts offen
  const c = setup('gleich'); await c.file.load(); c.file.basedOn('e0'); assert.equal(c.s.view!.state, 'saved')
})
