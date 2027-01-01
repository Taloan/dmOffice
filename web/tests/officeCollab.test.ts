import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Collab, readOps, rebase, splitOp } from '../src/office/collab.ts'
import { http, rng, Server as Base, Time } from './coedit.ts'
import { apply, type Op, readTable, type Table, writeTable } from '../src/office/table.ts'

const plain = (t: Table) => JSON.stringify(Object.entries(t.files ?? {}).sort()) + JSON.stringify(t.sheets.map(s => ({ id: s.id, images: Object.entries(s.images ?? {}).sort().map(([k, p]) => [k, Object.entries(p).sort()]), name: s.name, cols: Object.fromEntries(Object.entries(s.cols ?? {}).sort()), rows: Object.entries(s.rows ?? {}).sort(), merges: Object.entries(s.merges ?? {}).sort(), freeze: s.freeze && [s.freeze.r, s.freeze.c], filter: s.filter && [s.filter.r, s.filter.r2, s.filter.c1, s.filter.c2, Object.entries(s.filter.hide ?? {}).sort()], cells: Object.fromEntries(Object.entries(s.cells).sort().map(([k, c]) => [k, { f: c.f, v: c.v, l: c.l, s: c.s && Object.fromEntries(Object.entries(c.s).sort()) }])) })))
const start = (cells: Table['sheets'][0]['cells'] = {}): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'Eins', cells }, { id: 'z', name: 'Zwei', cells: {} }] })
class Server extends Base {
  constructor(time: Time, t: Table, loss = 0) { super(time, writeTable(t), loss) }
  outside(t: Table) { this.change(writeTable(t)) }
  /** Datei und alle Schritte danach */
  truth() { return this.steps.filter(x => x.seq > this.base).flatMap(x => readOps(JSON.parse(x.data!))).reduce(apply, readTable(this.copy, 'x')) }
}
const join = async (time: Time, server: Server, user: string, cut?: () => boolean, more: object = {}) => {
  for (;;) { const c = new Collab({ transport: server.net(user, cut), path: 'x.dmtable', sheetName: 'Eins', onChange: () => {}, clock: time, ...more })
    let done = 0; c.start().then(() => { done = 1 }, () => { done = 2 }); await time.run(60_000, () => done > 0); if (done === 1) return c }
}
const flush = async (time: Time, c: Collab) => { let ok: boolean | null = null; void c.flush().then(x => { ok = x }); assert.ok(await time.run(5000, () => ok !== null), 'Schließen hängt'); return ok }
const quiet = (server: Server, all: Collab[]) => () => all.every(c => c.status === 'live' && !c.unsent && !c.unsaved && (c as never as { seq: number }).seq === server.head)

const randomOp = (t: Table, r: () => number, mark: number): Op[] => {
  const n = (k: number) => Math.floor(r() * k), s = t.sheets[n(t.sheets.length)], o = t.sheets[n(t.sheets.length)], key = () => 'ABCDEF'[n(6)] + (n(12) + 1), axis = r() < 0.7 ? 'row' as const : 'col' as const, name = /^\p{L}+$/u.test(o.name) ? o.name : `'${o.name}'`
  if (r() < 0.14) {
    const have = Object.entries(s.images ?? {}), [id, p] = have[n(have.length)] ?? [], y = r(), place = { r: n(12), c: n(6), x: n(50), y: n(20) }, size = { w: 10 + n(300), h: 10 + n(300) }
    if (!id || y < 0.3) { const f = 'file' + mark, data = 'ABCD'.repeat(1 + n(30)); return [{ t: 'image', s: s.id, c: { ['p' + mark + 'x']: { f, ...place, ...size, ...(r() < 0.3 ? { crop: [0.1, 0, 0.2, 0] as [number, number, number, number] } : {}) } } }, { t: 'file', id: f, name: 'a.png', mime: 'image/png', size: data.length, at: 0, data }] }
    if (y < 0.5) return [{ t: 'image', s: s.id, c: { [id]: place } }]
    if (y < 0.65) return [{ t: 'image', s: s.id, c: { [id]: size } }]
    if (y < 0.75) return [{ t: 'image', s: s.id, c: { [id]: { crop: null, alt: String(mark) } } }]
    if (y < 0.85) return [{ t: 'image', s: s.id, c: { ['p' + mark + 'y']: { ...p!, ...place } } }]
    return [{ t: 'image', s: s.id, c: { [id]: null } }]
  }
  if (r() < 0.16) {
    const y = n(8), k = key(), have = Object.entries(s.comments ?? {}), [at, q] = have[n(have.length)] ?? [], reply = { ['r' + mark]: { t: 'a' + mark, by: 'u' } }, put = (c: Record<string, unknown>) => [{ t: 'comment', s: s.id, c } as Op]
    if (y < 2) return [{ t: 'hide', s: s.id, axis, at: n(10), n: 1 + n(4), on: r() < 0.6 }]
    if (y === 2) return [{ t: 'state', s: s.id, v: r() < 0.5 ? null : 'hidden' }]
    if (!at || y === 3) return put({ [k]: { id: 'c' + mark + 'x', t: 't' + mark, by: 'u', ...(r() < 0.3 ? { note: true } : {}) } })
    return y === 4 ? put({ [at]: null }) : y === 5 ? put({ [at]: { t: 'n' + mark, done: r() < 0.5 ? true : null } }) : y === 6 && q?.r ? put({ [at]: { r: { [Object.keys(q.r)[0]]: null } } }) : put({ [at]: { r: reply } })
  }
  if (r() < 0.22) {
    const y = n(6), len = 2 + n(8), c1 = n(4)
    if (y === 0) return [{ t: 'height', s: s.id, c: { [n(10)]: r() < 0.3 ? null : 20 + n(80) } }]
    if (y === 1) return [{ t: 'freeze', s: s.id, r: n(4), c: n(3) }]
    if (y === 2) return [{ t: 'filter', s: s.id, f: r() < 0.3 ? null : { r: n(4), r2: 4 + n(6), c1, c2: c1 + n(3) } }]
    if (y === 3) return [{ t: 'rule', s: s.id, c: { [n(6)]: r() < 0.3 ? null : [String(mark), 'x'] } }]
    if (y === 4) return [{ t: 'merge', s: s.id, c: { [key()]: r() < 0.3 ? null : [1 + n(2), 2 + n(2)] } }]
    return [{ t: 'sort', s: s.id, r: n(5), c1, c2: c1 + n(4), from: Array.from({ length: len }, (_, i) => [r(), i]).sort((a, b) => a[0] - b[0]).map(q => q[1]), ...(r() < 0.5 ? { keep: true } : {}) }]
  }
  const x = r()
  if (x < 0.35) return [{ t: 'val', s: s.id, c: { [key()]: { v: mark }, [key()]: { f: `SUM(${name}!${key()}:${key()})+$A$1+${key()}` } } }]
  if (x < 0.42) return [{ t: 'val', s: s.id, c: { [key()]: null } }]
  if (x < 0.52) return [{ t: 'style', s: s.id, c: { [key()]: r() < 0.2 ? null : { [['b', 'i', 'u'][n(3)]]: r() < 0.7 } } }]
  if (x < 0.56) return [{ t: 'link', s: s.id, c: { [key()]: { k: 'dms', id: String(mark), mode: 'live' } } }]
  if (x < 0.6) return [{ t: 'width', s: s.id, c: { [n(6)]: r() < 0.3 ? null : 50 + n(100) } }]
  if (x < 0.77) return [{ t: 'ins', s: s.id, axis, at: n(8), n: 1 + n(3) }]
  if (x < 0.9) return [{ t: 'del', s: s.id, axis, at: n(8), n: 1 + n(3) }]
  if (x < 0.94) return [{ t: 'addSheet', at: n(3), sheet: { id: 'n' + mark, name: 'Neu', cells: { A1: { f: `${name}!A3` } } } }, { t: 'val', s: s.id, c: { B2: { f: 'Neu!A1' } } }]
  return x < 0.97 ? [{ t: 'renSheet', s: s.id, name: ['Eins', 'Zwei', 'Drei vier', 'Neu'][n(4)] }] : [{ t: 'delSheet', s: s.id }]
}

describe('Gemeinsam bearbeiten: mehrere Geräte', () => {
  it('zufällige Schritte, Ausfälle, Neustarts: am Ende überall gleich', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed), time = new Time(r), server = new Server(time, start({ A1: { v: 1 }, B3: { f: 'A1*2' } }), seed % 4 * 0.08), off = [0, 0, 0, 0]
      const all = await Promise.resolve([0, 1, 2]).then(async l => { const out: Collab[] = []; for (const i of l) out.push(await join(time, server, 'u' + i % 2, () => time.now() < off[i])); return out })
      for (let i = 0; i < 120; i++) {
        const k = Math.floor(r() * all.length), c = all[k], x = r()
        if (x < 0.8) c.do(randomOp(c.table, r, seed * 1000 + i)); else if (x < 0.9) c.undo(); else if (x < 0.94) c.redo()
        else if (x < 0.97) off[k] = time.now() + r() * 60_000
        else if (x < 0.985) { server.down = true; time.after(r() * 20_000, () => { server.down = false }) }
        else if (all.length < 4) all.push(await join(time, server, 'u9', () => time.now() < off[3]))
        await time.run(r() < 0.5 ? 0 : r() * 400)
      }
      server.loss = 0
      assert.ok(await time.run(600_000, quiet(server, all)), `Lauf ${seed}: ${all.map(c => [c.status, c.unsent, c.unsaved])}`)
      const want = plain(readTable(server.text, 'x'))
      for (const c of all) { assert.equal(plain(c.table), want, `Lauf ${seed}`); c.close() }
      assert.equal(plain(server.truth()), want)
      const end = readTable(server.text, 'x')
      for (const q of end.sheets) for (const p of Object.values(q.images ?? {})) assert.ok(end.files?.[p.f] && !end.files[p.f].size, `Lauf ${seed}: Bild ohne Daten`)
      assert.equal(new Set(server.steps.map(x => x.user + x.key)).size, server.head)
    }
  })
  it('jeder fügt Zeilen ein, auch offline: nichts fehlt, nichts doppelt, Formeln bleiben bei ihrer Zeile', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed * 77), time = new Time(r), server = new Server(time, start({ A1: { v: 'Kopf' } }), 0.1), off = [0, 0, 0], all: Collab[] = [], marks: string[] = []
      for (const i of [0, 1, 2]) all.push(await join(time, server, 'u' + i, () => time.now() < off[i]))
      for (let i = 0; i < 60; i++) {
        const k = Math.floor(r() * 3), at = 1 + Math.floor(r() * 4), m = `m${seed}.${i}`
        if (r() < 0.08) off[k] = time.now() + r() * 40_000
        // Erst einfügen, dann in die neue Zeile schreiben: zwei offene Schritte, die aufeinander aufbauen
        all[k].do([{ t: 'ins', s: 's', axis: 'row', at, n: 1 }]); all[k].do([{ t: 'val', s: 's', c: { ['A' + (at + 1)]: { v: m } } }])
        all[k].do([{ t: 'val', s: 's', c: { ['B' + (at + 1)]: { f: `Eins!A${at + 1}` } } }, { t: 'val', s: 'z', c: { ['ABCDEFGHIJ'[i % 10] + (Math.floor(i / 10) + 1)]: { f: `Eins!A${at + 1}` } } }]); marks.push(m)
        if (i === 30) all[k].do([{ t: 'renSheet', s: 's', name: 'Haupt blatt' }]), all[k].do([{ t: 'renSheet', s: 's', name: 'Eins' }])
        await time.run(r() * 300)
      }
      server.loss = 0
      assert.ok(await time.run(600_000, quiet(server, all)))
      const [s, z] = all[0].table.sheets
      assert.deepEqual(Object.entries(s.cells).filter(([k]) => k[0] === 'A').map(([, c]) => c.v).sort(), ['Kopf', ...marks].sort(), `Lauf ${seed}`)
      for (const [k, c] of Object.entries(s.cells)) if (k[0] === 'B') assert.equal(c.f, `Eins!A${k.slice(1)}`)
      marks.forEach((m, i) => assert.equal(s.cells[z.cells['ABCDEFGHIJ'[i % 10] + (Math.floor(i / 10) + 1)].f!.slice(5)].v, m))
      for (const c of all) { assert.equal(plain(c.table), plain(all[0].table)); c.close() }
    }
  })
  it('Bilder: Daten gehen einmal und in Teilen hinaus, Verschieben sendet nur die Lage', async () => {
    const r = rng(9), time = new Time(r), server = new Server(time, start()), [a, b] = [await join(time, server, 'a'), await join(time, server, 'b')], data = 'ABCD'.repeat(400_000), settled = () => time.run(600_000, quiet(server, [a, b]))
    const pic = { f: 'bild1', r: 2, c: 1, x: 5, y: 6, w: 300, h: 200 }, file: Op = { t: 'file', id: 'bild1', name: 'a.jpg', mime: 'image/jpeg', size: data.length, at: 0, data }
    a.do([{ t: 'image', s: 's', c: { p001: pic } }, file]); assert.ok(await settled())
    assert.equal(b.table.files!.bild1.data, data); assert.equal(b.table.files!.bild1.size, undefined)
    assert.ok(server.steps.length >= 2 && server.steps.every(x => x.data!.length < 1_100_000))
    const n = server.steps.length
    a.do([{ t: 'image', s: 's', c: { p001: { r: 9, c: 0, x: 0, y: 0 } } }]); b.do([{ t: 'image', s: 's', c: { p001: { w: 150, h: 100 } } }])
    b.do([{ t: 'image', s: 'z', c: { p002: pic } }, file]); assert.ok(await settled())
    assert.ok(server.steps.slice(n).every(x => x.data!.length < 300), 'die Daten gehen nicht noch einmal hinaus')
    assert.deepEqual(a.table.sheets[0].images, { p001: { f: 'bild1', r: 9, c: 0, x: 0, y: 0, w: 150, h: 100 } })
    // Rückgängig fasst nicht an, was der andere inzwischen geändert hat
    a.undo(); assert.ok(await settled()); assert.deepEqual([a.table.sheets[0].images!.p001.r, a.table.sheets[0].images!.p001.w], [2, 150])
    // Einer löscht das letzte Bild, der andere fügt es gleichzeitig noch einmal ein: Die Daten bleiben
    b.do([{ t: 'image', s: 'z', c: { p002: null } }]); assert.ok(await settled())
    server.down = true; b.do([{ t: 'image', s: 's', c: { p003: { ...pic, r: 20 } } }]); await time.run(3000); server.down = false
    a.do([{ t: 'image', s: 's', c: { p001: null } }]); assert.ok(await settled())
    for (const c of [a, b]) { assert.deepEqual(Object.keys(c.table.sheets[0].images!), ['p003']); assert.equal(c.table.files!.bild1.data, data); c.close() }
    assert.equal(readTable(server.text, 'x').files!.bild1.data.length, data.length)
  })
  it('wer mitten in der Übertragung eines Bilds öffnet, bekommt es vollständig', async () => {
    const r = rng(3), time = new Time(r), server = new Server(time, start()), a = await join(time, server, 'a'), data = 'ABCD'.repeat(500_000)
    a.do([{ t: 'image', s: 's', c: { p001: { f: 'bild1', r: 2, c: 1, x: 5, y: 6, w: 300, h: 200 } } }, { t: 'file', id: 'bild1', name: 'a.jpg', mime: 'image/jpeg', size: data.length, at: 0, data }])
    assert.ok(await time.run(5000, () => server.steps.length >= 1)); server.down = true; await time.run(500)
    const part = server.truth(); assert.ok(part.files!.bild1.size! > part.files!.bild1.data.length)
    // Auch aus einer Datei, die in diesem Augenblick geschrieben wurde
    server.text = server.copy = writeTable(part); server.baseEtag = ++server.etag; server.base = server.head
    server.down = false; const b = await join(time, server, 'b')
    assert.ok(await time.run(600_000, quiet(server, [a, b])))
    for (const c of [a, b]) { assert.equal(c.table.files!.bild1.data, data); c.close() }
  })
  it('die Datei schreibt nur einer, höchstens einmal je Minute', async () => {
    const r = rng(5), time = new Time(r), server = new Server(time, start()), all = [await join(time, server, 'a'), await join(time, server, 'b')]
    for (let i = 0; i < 600; i++) { all[i % 2].do([{ t: 'val', s: 's', c: { ['A' + (i + 1)]: { v: i } } }]); await time.run(1000) }
    assert.ok(server.saves >= 9 && server.saves <= 12, String(server.saves))
    // Wer zuletzt geändert hat, ist fort, bevor er speichert: ein anderer übernimmt
    all[1].do([{ t: 'val', s: 's', c: { A1: { v: 'Ende' } } }]); await time.run(500); all[1].close()
    assert.ok(await time.run(120_000, () => readTable(server.text, 'x').sheets[0].cells.A1.v === 'Ende'))
    all[0].close()
  })
})

describe('Gemeinsam bearbeiten: Rückgängig', () => {
  const two = async () => { const time = new Time(rng(3)), server = new Server(time, start({ A1: { v: 1 }, A5: { v: 5 } })); return { time, server, a: await join(time, server, 'a'), b: await join(time, server, 'b') } }
  it('nur die eigenen Änderungen, an der verschobenen Stelle', async () => {
    const { time, a, b } = await two()
    a.do([{ t: 'val', s: 's', c: { A1: { v: 2 }, A5: { v: 50 } } }]); await time.run(2000)
    b.do([{ t: 'ins', s: 's', axis: 'row', at: 1, n: 1 }]); b.do([{ t: 'val', s: 's', c: { A1: { v: 99 } } }]); await time.run(2000)
    a.undo(); await time.run(2000)
    // A5 steht jetzt in A6 und geht zurück; A1 hat inzwischen b geändert und bleibt
    for (const c of [a, b]) assert.deepEqual([c.table.sheets[0].cells.A6.v, c.table.sheets[0].cells.A1.v], [5, 99])
    a.redo(); await time.run(2000); for (const c of [a, b]) assert.deepEqual([c.table.sheets[0].cells.A6.v, c.table.sheets[0].cells.A1.v], [50, 99])
    b.undo(); b.undo(); await time.run(2000); assert.equal(a.table.sheets[0].cells.A5.v, 50); assert.equal(a.table.sheets[0].cells.A1.v, 2)
    a.close(); b.close()
  })
  it('Aussehen: nur die eigene Angabe', async () => {
    const { time, a, b } = await two()
    a.do([{ t: 'style', s: 's', c: { A1: { b: true, c: '#111111' } } }]); await time.run(2000); b.do([{ t: 'style', s: 's', c: { A1: { c: '#222222' } } }]); await time.run(2000)
    a.undo(); await time.run(2000); assert.deepEqual(b.table.sheets[0].cells.A1.s, { c: '#222222' }); a.close(); b.close()
  })
})

describe('Gemeinsam bearbeiten: Änderung von außen und Rechte', () => {
  const setup = async () => { const time = new Time(rng(9)), server = new Server(time, start({ A1: { v: 1 } })), a = await join(time, server, 'a'), b = await join(time, server, 'b'); return { time, server, a, b } }
  const v = (c: { table: Table }) => c.table.sheets[0].cells.A1?.v
  it('nichts offen: lädt einfach neu', async () => {
    const { time, server, a, b } = await setup()
    server.outside(start({ A1: { v: 'Drive' } })); await time.run(30_000)
    for (const c of [a, b]) { assert.equal(c.status, 'live'); assert.equal(v(c), 'Drive'); c.close() }
  })
  it('offene Schritte: beide sehen die Frage, gemeinsamer Stand bleibt', async () => {
    const { time, server, a, b } = await setup()
    a.do([{ t: 'val', s: 's', c: { A1: { v: 'gemeinsam' } } }]); await time.run(1000); server.outside(start({ A1: { v: 'Drive' } })); server.ring(); await time.run(5000)
    for (const c of [a, b]) { assert.equal(c.status, 'conflict'); assert.ok(c.shared); assert.equal(v(c), 'gemeinsam') }
    assert.equal(v({ table: readTable(server.text, 'x') }), 'Drive')
    // Solange nicht entschieden ist, nimmt die Tabelle nichts an, was später verloren ginge
    a.do([{ t: 'val', s: 's', c: { A1: { v: 'x' } } }]); assert.equal(v(a), 'gemeinsam')
    // Ein drittes Gerät öffnet erst jetzt und sieht dasselbe
    const c = await join(time, server, 'c'); assert.equal(c.status, 'conflict'); assert.equal(v(c), 'gemeinsam')
    let done = false; void c.useShared().then(() => { done = true }); await time.run(5000, () => done)
    assert.equal(v({ table: readTable(server.text, 'x') }), 'gemeinsam'); assert.equal(c.status, 'live')
    // Die anderen entscheiden ebenfalls, auf einem überholten Stand: Sie bekommen den neuen gezeigt
    done = false; void a.useFile().then(() => { done = true }); await time.run(5000, () => done); done = false; void a.useFile().then(() => { done = true }); await time.run(5000, () => done)
    assert.equal(a.status, 'live'); assert.equal(v(a), 'gemeinsam')
    // Wer nichts tut, arbeitet nach der Entscheidung der anderen von selbst weiter
    await time.run(12_000); assert.equal(b.status, 'live'); b.do([{ t: 'val', s: 's', c: { A1: { v: 'weiter' } } }]); await time.run(2000); assert.equal(v(a), 'weiter'); for (const x of [a, b, c]) x.close()
  })
  it('offline geändert, Datei inzwischen eine andere: fragt, sendet nie blind', async () => {
    for (const keep of ['file', 'shared'] as const) {
      const time = new Time(rng(4)), server = new Server(time, start({ A1: { v: 1 } })); let cut = false
      const a = await join(time, server, 'a', () => cut), b = await join(time, server, 'b')
      cut = true; a.do([{ t: 'val', s: 's', c: { A1: { v: 'unterwegs' } } }]); await time.run(5000); assert.equal(a.status, 'offline'); assert.equal(v(a), 'unterwegs'); assert.equal(await flush(time, a), false)
      server.outside(start({ A1: { v: 'Drive' } })); server.ring(); await time.run(5000); b.do([{ t: 'val', s: 's', c: { B1: { v: 'danach' } } }]); await time.run(1000)
      cut = false; assert.ok(await time.run(60_000, () => a.status === 'conflict')); assert.equal(a.shared, false); assert.equal(v(b), 'Drive')
      let done = false; void (keep === 'file' ? a.useFile() : a.useShared()).then(() => { done = true }); assert.ok(await time.run(5000, () => done))
      assert.equal(v(a), keep === 'file' ? 'Drive' : 'unterwegs'); if (keep === 'file') assert.equal(a.table.sheets[0].cells.B1.v, 'danach')
      await time.run(30_000); assert.equal(plain(a.table), plain(b.table)); a.close(); b.close()
    }
  })
  it('lange offline, Schritte beim Server schon gekürzt', async () => {
    const time = new Time(rng(6)), server = new Server(time, start()); server.keep = 0; let cut = false
    const a = await join(time, server, 'a', () => cut), b = await join(time, server, 'b')
    cut = true; await time.run(1000); b.do([{ t: 'val', s: 's', c: { A1: { v: 'b' } } }]); await time.run(200_000); assert.equal(server.saves, 1)
    cut = false; await time.run(60_000); assert.equal(a.status, 'live'); assert.equal(v(a), 'b'); a.close(); b.close()
  })
  it('Recht entzogen: offene Änderung bleibt sichtbar und geht nicht hinaus', async () => {
    const { time, server, a, b } = await setup()
    server.writes = false; a.do([{ t: 'val', s: 's', c: { A1: { v: 'zu spät' } } }]); await time.run(3000)
    assert.equal(a.canEdit, false); assert.ok(a.unsent); assert.equal(v(a), 'zu spät'); assert.equal(server.head, 0); assert.equal(await flush(time, a), false)
    server.writes = true; server.ring(); assert.ok(await time.run(60_000, () => !a.unsent)); assert.equal(v(b) === 'zu spät' || await time.run(1000, () => v(b) === 'zu spät'), true); a.close(); b.close()
  })
  it('Schließen schreibt alles', async () => {
    const { time, server, a, b } = await setup()
    a.do([{ t: 'val', s: 's', c: { A1: { v: 'fertig' } } }]); assert.equal(await flush(time, a), true); assert.equal(v({ table: readTable(server.text, 'x') }), 'fertig'); a.close(); b.close()
  })
})

describe('Gemeinsam bearbeiten: Schritte', () => {
  it('lesen: Aussehen nur geprüft', () => {
    const bad = 'url(https://example.org/p.png)'
    assert.deepEqual(readOps([{ t: 'style', s: 's', c: { A1: { bg: bad, b: true }, A2: { bg: bad, c: 'expression(alert(1))', ff: 'javascript:alert(1)' }, A3: null, A4: { bg: null, c: '#C4314B', al: 'right' } } }]),
      [{ t: 'style', s: 's', c: { A1: { b: true }, A3: null, A4: { bg: null, c: '#C4314B', al: 'right' } } }])
    assert.deepEqual(readOps([{ t: 'style', s: 's', c: { A1: { bg: bad } } }]), [])
    assert.deepEqual(readOps([{ t: 'addSheet', at: 0, sheet: { id: 'n', name: 'N', cells: { A1: { v: 1, s: { bg: bad, i: true } }, A2: { v: 2, s: { bg: bad } }, A3: { v: 3, s: { bg: '#DCE9F9' } } } } }]),
      [{ t: 'addSheet', at: 0, sheet: { id: 'n', name: 'N', cells: { A1: { v: 1, s: { i: true } }, A2: { v: 2 }, A3: { v: 3, s: { bg: '#DCE9F9' } } } } }])
  })
  it('lesen: Ungültiges fällt weg', () => {
    assert.deepEqual(readOps([null, 5, { t: 'val', s: 's', c: { A1: { v: 1, x: 2 }, __proto__: { v: 1 }, 'a1': { v: 1 }, B2: 5, C3: null } }, { t: 'ins', s: 's', axis: 'row', at: -1, n: 1 }, { t: 'del', s: 's', axis: 'x', at: 1, n: 1 }, { t: 'ins', s: 's', axis: 'row', at: 1, n: 1e9 }, { t: 'neu' }, { t: 'addSheet', at: 0, sheet: { id: 'n', name: 'N', cells: { A1: { f: '1' }, böse: {} } } }]),
      [{ t: 'val', s: 's', c: { A1: { v: 1 }, C3: null } }, { t: 'addSheet', at: 0, sheet: { id: 'n', name: 'N', cells: { A1: { f: '1' } } } }]); assert.deepEqual(readOps('x'), [])
  })
  it('große Schritte teilen: gleiches Ergebnis', () => {
    const cells = Object.fromEntries(Array.from({ length: 500 }, (_, i) => ['A' + (i + 1), i % 3 ? { v: 'Text ' + i, s: { b: true } } : { f: 'B' + (i + 1), l: { k: 'dms', id: String(i), mode: 'live' as const } }])), t = start()
    for (const op of [{ t: 'addSheet', at: 1, sheet: { id: 'n', name: 'Groß', cells, cols: { 0: 99 } } }, { t: 'val', s: 's', c: Object.fromEntries(Object.entries(cells).map(([k, c]) => [k, c.f ? { f: c.f } : { v: c.v }])) }] as Op[]) {
      const parts = splitOp(op, 2000); assert.ok(parts.length > 5); assert.ok(parts.every(x => JSON.stringify(x).length <= 2000)); assert.equal(plain(parts.reduce(apply, t)), plain(apply(t, op)))
    }
  })
  it('gleichnamige neue Blätter: Formeln meinen das eigene', () => {
    const t = start(), other: Op = { t: 'addSheet', at: 2, sheet: { id: 'x', name: 'Neu', cells: {} } }, mine: Op[] = [{ t: 'addSheet', at: 2, sheet: { id: 'y', name: 'Neu', cells: {} } }, { t: 'val', s: 's', c: { A1: { f: 'Neu!A1' } } }]
    const r = [other, ...rebase(t, [mine], other).groups[0]].reduce(apply, t), own = r.sheets.find(s => s.id === 'y')!.name
    assert.notEqual(own, 'Neu'); assert.equal(r.sheets[0].cells.A1.f, `'${own}'!A1`)
  })
})

describe('Gemeinsam bearbeiten: Sortieren, Filtern, Verbinden', () => {
  const two = async (cells: Table['sheets'][0]['cells']) => { const time = new Time(rng(8)), server = new Server(time, start(cells)); return { time, server, a: await join(time, server, 'a'), b: await join(time, server, 'b') } }
  it('alle Schritte kommen unverändert an, unvollständige Sortierung nicht', () => {
    const ops: Op[] = [{ t: 'height', s: 's', c: { 3: 40, 4: null } }, { t: 'freeze', s: 's', r: 1, c: 0 }, { t: 'filter', s: 's', f: { r: 0, r2: 9, c1: 0, c2: 2 } }, { t: 'filter', s: 's', f: null }, { t: 'rule', s: 's', c: { 1: ['x'], 2: null } }, { t: 'merge', s: 's', c: { A1: [2, 3], B9: null } }, { t: 'sort', s: 's', r: 1, c1: 0, c2: 2, from: [2, 0, 1], keep: true },
      { t: 'addSheet', at: 1, sheet: { id: 'q', name: 'Q', cells: { A1: { v: 1 } }, rows: { 2: 50 }, freeze: { r: 1, c: 1 }, filter: { r: 0, r2: 4, c1: 0, c2: 1, hide: { 0: ['a'] } }, merges: { C3: [1, 2] } } }]
    assert.deepEqual(readOps(JSON.parse(JSON.stringify(ops))), ops)
    for (const from of [[0, 0, 1], [1, 2, 3], [], [0, 1.5]]) assert.deepEqual(readOps([{ t: 'sort', s: 's', r: 1, c1: 0, c2: 2, from }]), [])
    assert.deepEqual(readOps([{ t: 'merge', s: 's', c: { A1: [1, 1] } }, { t: 'filter', s: 's', f: { r: 5, r2: 1, c1: 0, c2: 0 } }]), [])
  })
  it('einer sortiert, der andere schreibt gleichzeitig: der Wert bleibt bei seiner Zeile, Rückgängig stellt nur die Reihenfolge her', async () => {
    const { time, server, a, b } = await two({ A1: { v: 'C' }, A2: { v: 'A' }, A3: { v: 'B' } })
    a.do([{ t: 'sort', s: 's', r: 0, c1: 0, c2: 1, from: [1, 2, 0] }]); b.do([{ t: 'val', s: 's', c: { B1: { v: 'zu C' } } }])
    assert.ok(await time.run(90_000, quiet(server, [a, b])))
    for (const c of [a, b]) assert.deepEqual(['A1', 'A2', 'A3', 'B3'].map(k => c.table.sheets[0].cells[k].v), ['A', 'B', 'C', 'zu C'])
    a.undo(); await time.run(2000)
    for (const c of [a, b]) assert.deepEqual(['A1', 'A2', 'A3', 'B1'].map(k => c.table.sheets[0].cells[k].v), ['C', 'A', 'B', 'zu C'])
    a.close(); b.close()
  })
  it('Rückgängig lässt Filter und Fixierung, die ein anderer danach gesetzt hat', async () => {
    const { time, a, b } = await two({ A1: { v: 1 } })
    a.do([{ t: 'freeze', s: 's', r: 1, c: 0 }]); await time.run(2000); b.do([{ t: 'freeze', s: 's', r: 2, c: 1 }]); await time.run(2000)
    a.undo(); await time.run(2000)
    for (const c of [a, b]) assert.deepEqual(c.table.sheets[0].freeze, { r: 2, c: 1 })
    a.close(); b.close()
  })
})
