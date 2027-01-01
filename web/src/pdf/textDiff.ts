// [feature:pdfconvert]
// Vergleich zweier Wortfolgen. Wörter kommen als Zahlen herein (intern), die Rechenmenge ist begrenzt: Ist sie verbraucht, bleibt der Rest als
// größere Änderung stehen (coarse), damit der Vergleich nie hängt. Gezählt werden Schritte, nicht Zeit, sonst wäre das Ergebnis vom Rechner abhängig.

/** Abschnitt beider Folgen, Enden ausschließlich. soft: gleich nur nach Zusammenziehen (andere Leerzeichen), Wortzahlen können sich unterscheiden */
export interface Op { eq: boolean; a0: number; a1: number; b0: number; b1: number; soft?: boolean }
export interface DiffResult { ops: Op[]; coarse: boolean }

/** Zeichenketten → Zahlen; gleiche Zeichenkette gleiche Zahl */
export function interner() {
  const map = new Map<string, number>()
  return (list: string[]) => Int32Array.from(list, s => { let n = map.get(s); if (n === undefined) map.set(s, n = map.size); return n })
}

const MAX_D = 1000, EFFORT = 5e7
type Seq = ArrayLike<number>

function* steps(a: Seq, b: Seq, effort: number): Generator<void, DiffResult> {
  const hits: [number, number, number][] = []
  const todo: [number, number, number, number][] = [[0, a.length, 0, b.length]]
  const V = new Int32Array(2 * MAX_D + 5)
  let left = effort, coarse = false, trace: Int32Array | null = null
  while (todo.length) {
    yield
    let [a0, a1, b0, b1] = todo.pop()!
    let n = 0
    while (a0 + n < a1 && b0 + n < b1 && a[a0 + n] === b[b0 + n]) n++
    if (n) { hits.push([a0, b0, n]); a0 += n; b0 += n }
    n = 0
    while (a1 - n > a0 && b1 - n > b0 && a[a1 - n - 1] === b[b1 - n - 1]) n++
    if (n) { hits.push([a1 - n, b1 - n, n]); a1 -= n; b1 -= n }
    if (a0 === a1 || b0 === b1) continue
    const size = a1 - a0 + b1 - b0
    if (left <= 0) { coarse = true; continue }
    // Einmalige Wortgruppen als feste Punkte; einzelne Wörter erst, wenn der Rest für den genauen Weg zu groß ist (sonst Zufallstreffer)
    let list: [number, number][] = [], k = 0
    for (k of size > 64 ? size > 2 * MAX_D ? [8, 3, 1] : [8, 3] : []) { left -= size * 4; list = anchors(a, b, a0, a1, b0, b1, k); if (list.length) break }
    if (list.length) {
      let ca = a0, cb = b0, open: [number, number, number] | null = null
      for (const [i, j] of list) {
        if (open && i <= ca && j <= cb && i - j === open[0] - open[1]) { open[2] = i + k - open[0]; ca = i + k; cb = j + k; continue }
        if (i < ca || j < cb) continue
        todo.push([ca, i, cb, j])
        hits.push(open = [i, j, k]); ca = i + k; cb = j + k
      }
      todo.push([ca, a1, cb, b1])
      continue
    }
    // Myers vorwärts mit gespeichertem Weg; über der Grenze geht es vom weitesten Punkt aus weiter
    // Wörter ohne Gegenstück im anderen Abschnitt bleiben außen vor, sie kosten nur Schritte
    const ia = shared(a, a0, a1, b, b0, b1), ib = shared(b, b0, b1, a, a0, a1)
    if (!ia.length || !ib.length) continue
    const N = ia.length, M = ib.length, cap = Math.min(MAX_D, Math.max(16, Math.floor(Math.sqrt(left)))), off = MAX_D + 2
    trace ??= new Int32Array((MAX_D + 1) * (MAX_D + 2) / 2)
    V.fill(-1)
    let ex = -1, ey = 0, ed = 0, best = -1
    outer: for (let d = 0; d <= cap; d++) {
      const row = d * (d + 1) / 2
      trace.fill(-1, row, row + d + 1)
      const lo = d <= M ? -d : -M + ((d - M) & 1), hi = d <= N ? d : N - ((d - N) & 1)
      for (let q = lo; q <= hi; q += 2) {
        let x = d === 0 ? 0 : V[off + q - 1] < V[off + q + 1] ? V[off + q + 1] : V[off + q - 1] + 1, y = x - q
        while (x < N && y < M && a[ia[x]] === b[ib[y]]) { x++; y++; left-- }
        V[off + q] = x; trace[row + ((q + d) >> 1)] = x
        if (x === N && y === M) { ex = x; ey = y; ed = d; break outer }
        if (d === cap && x <= N && y <= M && x + y > best) { best = x + y; ex = x; ey = y; ed = d }
      }
      left -= d + 1
    }
    if (ex < 0) { coarse = true; continue }
    if (ex < N && ey < M) todo.push([ia[ex], a1, ib[ey], b1])
    for (let d = ed, x = ex, q = ex - ey; d >= 0; d--) {
      const get = (z: number) => z < 1 - d || z > d - 1 ? -1 : trace![(d - 1) * d / 2 + ((z + d - 1) >> 1)]
      const down = d > 0 && get(q - 1) < get(q + 1), from = d === 0 ? 0 : down ? get(q + 1) : get(q - 1) + 1
      for (let z = from; z < x; z++) hits.push([ia[z], ib[z - q], 1])
      if (d) { q += down ? 1 : -1; x = get(q) }
    }
  }
  hits.sort((p, q) => p[0] - q[0])
  const ops: Op[] = []
  let ca = 0, cb = 0
  for (const [i, j, n] of [...hits, [a.length, b.length, 0]]) {
    if (i > ca || j > cb) ops.push({ eq: false, a0: ca, a1: i, b0: cb, b1: j })
    const last = ops[ops.length - 1]
    if (n) { if (last?.eq) { last.a1 = i + n; last.b1 = j + n } else ops.push({ eq: true, a0: i, a1: i + n, b0: j, b1: j + n }) }
    ca = i + n; cb = j + n
  }
  return { ops, coarse }
}

function shared(s: Seq, from: number, to: number, other: Seq, o0: number, o1: number): number[] {
  const has = new Set<number>(), out: number[] = []
  for (let i = o0; i < o1; i++) has.add(other[i])
  for (let i = from; i < to; i++) if (has.has(s[i])) out.push(i)
  return out
}

/** Gruppen aus k Wörtern, die auf beiden Seiten genau einmal stehen, in gemeinsamer Reihenfolge (längste aufsteigende Folge) */
function anchors(a: Seq, b: Seq, a0: number, a1: number, b0: number, b1: number, k: number): [number, number][] {
  if (a1 - a0 < k || b1 - b0 < k) return []
  const hash = (s: Seq, i: number) => { let h = 7; for (let q = 0; q < k; q++) h = (Math.imul(h, 16777619) ^ s[i + q]) + (h >>> 13) | 0; return h }
  const once = (s: Seq, from: number, to: number) => { const m = new Map<number, number>(); for (let i = from; i + k <= to; i++) { const h = hash(s, i); m.set(h, m.has(h) ? -1 : i) } return m }
  const A = once(a, a0, a1), B = once(b, b0, b1), is: number[] = [], js: number[] = []
  for (const [h, i] of A) {
    const j = i < 0 ? undefined : B.get(h)
    if (j === undefined || j < 0) continue
    let q = 0
    while (q < k && a[i + q] === b[j + q]) q++
    if (q === k) { is.push(i); js.push(j) }
  }
  // Die Map liefert in Reihenfolge des ersten Auftretens, is ist also aufsteigend
  const tails: number[] = [], prev = new Int32Array(is.length)
  for (let n = 0; n < js.length; n++) {
    let lo = 0, hi = tails.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (js[tails[m]] < js[n]) lo = m + 1; else hi = m }
    prev[n] = lo ? tails[lo - 1] : -1; tails[lo] = n
  }
  const out: [number, number][] = []
  for (let n = tails.length ? tails[tails.length - 1] : -1; n >= 0; n = prev[n]) out.push([is[n], js[n]])
  return out.reverse()
}

export function diffTokens(a: Seq, b: Seq, effort = EFFORT): DiffResult {
  const it = steps(a, b, effort)
  for (;;) { const r = it.next(); if (r.done) return r.value }
}
/** Wie diffTokens, gibt zwischendurch die Oberfläche frei und achtet auf den Abbruch */
export async function diffTokensAsync(a: Seq, b: Seq, o: { effort?: number; signal?: AbortSignal } = {}): Promise<DiffResult> {
  const it = steps(a, b, o.effort ?? EFFORT)
  for (let t = Date.now(); ;) {
    const r = it.next()
    if (r.done) return r.value
    if (Date.now() - t > 40) { await new Promise(ok => setTimeout(ok)); o.signal?.throwIfAborted(); t = Date.now() }
  }
}

/** Reine Einfügungen und Löschungen, die sich verschieben lassen, an die beste Grenze legen (score: Wert eines Beginns vor diesem Wort) */
export function slideOps(ops: Op[], a: Seq, b: Seq, score: (side: 0 | 1, i: number) => number): Op[] {
  for (let n = 1; n < ops.length - 1; n++) {
    const o = ops[n], p = ops[n - 1], q = ops[n + 1]
    if (o.eq || p.soft || q.soft || (o.a1 > o.a0 && o.b1 > o.b0)) continue
    const side = o.a1 > o.a0 ? 0 : 1, s = side ? b : a, from = side ? o.b0 : o.a0, to = side ? o.b1 : o.a1
    let best = 0, top = score(side, from)
    for (let d = -1; -d <= Math.min(200, p.a1 - p.a0) && s[from + d] === s[to + d]; d--) { const v = score(side, from + d); if (v > top) { top = v; best = d } }
    for (let d = 1; d <= Math.min(200, q.a1 - q.a0) && s[from + d - 1] === s[to + d - 1]; d++) { const v = score(side, from + d); if (v > top) { top = v; best = d } }
    if (!best) continue
    p.a1 += best; p.b1 += best; q.a0 += best; q.b0 += best
    o.a0 += best; o.a1 += best; o.b0 += best; o.b1 += best
  }
  return ops.filter(o => o.a1 > o.a0 || o.b1 > o.b0)
}

/** Trennt die Wortgrenze vor s[i] zwei Zahlen? „1 | 12,00“, „1. | 200“, „5 | -3“, „5 - | 3“: Fehlt sie auf der anderen Seite, steht dort ein anderer Wert */
function parts(s: string[], i: number, other: string): boolean {
  const l = (s[i - 1].length < 2 ? s[i - 2] ?? '' : '') + s[i - 1], r = s[i].length < 2 ? s[i] + (s[i + 1] ?? '') : s[i]
  return /\p{N}[.,]?$/u.test(l) && /^\p{N}/u.test(s[i]) || /\p{N}$/u.test(l) && /^[-−+]\p{N}/u.test(r) && s[i].length > 1 ||
    /^[-−+]\p{N}/u.test(other) && /^[-−+]$/.test(s[i - 1]) && /\p{N}$/u.test(s[i - 2] ?? '')
}
/** Lücken, deren Wörter ohne Leerzeichen gleich lauten („Hel lo“ und „Hello“), vorn und hinten als gleich abtrennen; Ziffern dürfen dabei nicht zu einer anderen Zahl wandern. gap: steht vor dem Wort ein Zwischenraum? */
export function softenOps(ops: Op[], a: string[], b: string[], gap: (side: 0 | 1, i: number) => boolean = () => true): Op[] {
  const out: Op[] = [], split = (side: 0 | 1, i: number, other: string) => gap(side, i) && parts(side ? b : a, i, other)
  for (const o of ops) {
    if (o.eq || o.a0 === o.a1 || o.b0 === o.b1) { out.push(o); continue }
    let { a0, a1, b0, b1 } = o
    const run = (dir: 1 | -1) => {
      let i = 0, j = 0, x = '', y = '', ka = 0, kb = 0
      const na = a1 - a0, nb = b1 - b0
      for (;;) {
        if (x === y) {
          ka = i; kb = j
          if (i >= na || j >= nb) break
          x = a[dir > 0 ? a0 + i : a1 - 1 - i]; y = b[dir > 0 ? b0 + j : b1 - 1 - j]; i++; j++
          continue
        }
        const [s, l] = x.length < y.length ? [x, y] : [y, x]
        if (x.length === y.length || !(dir > 0 ? l.startsWith(s) : l.endsWith(s))) break
        if (x.length < y.length) { if (i >= na || split(0, dir > 0 ? a0 + i : a1 - i, b[dir > 0 ? b0 + j - 1 : b1 - j])) break; const t = a[dir > 0 ? a0 + i : a1 - 1 - i]; x = dir > 0 ? x + t : t + x; i++ }
        else { if (j >= nb || split(1, dir > 0 ? b0 + j : b1 - j, a[dir > 0 ? a0 + i - 1 : a1 - i])) break; const t = b[dir > 0 ? b0 + j : b1 - 1 - j]; y = dir > 0 ? y + t : t + y; j++ }
        // Gemeinsamen Teil abschneiden, damit lange Lücken nicht quadratisch werden
        const n = Math.min(x.length, y.length)
        if (dir > 0 ? x.slice(0, n) === y.slice(0, n) : x.slice(x.length - n) === y.slice(y.length - n)) { x = dir > 0 ? x.slice(n) : x.slice(0, x.length - n); y = dir > 0 ? y.slice(n) : y.slice(0, y.length - n) } else break
      }
      return [ka, kb]
    }
    const [pa, pb] = run(1)
    if (pa) { out.push({ eq: true, soft: true, a0, a1: a0 + pa, b0, b1: b0 + pb }); a0 += pa; b0 += pb }
    const [sa, sb] = run(-1)
    if (a1 - sa > a0 || b1 - sb > b0) out.push({ eq: false, a0, a1: a1 - sa, b0, b1: b1 - sb })
    if (sa) out.push({ eq: true, soft: true, a0: a1 - sa, a1, b0: b1 - sb, b1 })
  }
  return out
}

/** Kurze gleiche Stücke zwischen zwei mindestens so großen Änderungen in diese aufnehmen, damit eine lesbare Änderung entsteht */
export function tidyOps(ops: Op[], a: string[], b: string[], keep = 4): Op[] {
  const sum = (s: string[], from: number, to: number) => { let n = 0; for (let i = from; i < to; i++) n += s[i].length; return n }
  const big = (o: Op) => Math.max(sum(a, o.a0, o.a1), sum(b, o.b0, o.b1))
  let list = ops
  for (let pass = 0; pass < 4; pass++) {
    const out: Op[] = [], w: number[] = []
    for (let n = 0; n < list.length; n++) {
      const o = list[n], prev = out[out.length - 1], next = list[n + 1]
      if (o.eq && prev && !prev.eq && next && !next.eq && o.a1 - o.a0 <= keep && o.b1 - o.b0 <= keep) {
        const mine = sum(a, o.a0, o.a1)
        if (mine <= w[w.length - 1] && mine <= big(next)) { prev.a1 = next.a1; prev.b1 = next.b1; w[w.length - 1] += mine + big(next); n++; continue }
      }
      if (prev && prev.eq === o.eq && !prev.soft && !o.soft) { prev.a1 = o.a1; prev.b1 = o.b1; w[w.length - 1] += o.eq ? 0 : big(o) } else { out.push({ ...o }); w.push(o.eq ? 0 : big(o)) }
    }
    const done = out.length === list.length
    list = out
    if (done) break
  }
  return list
}
// [/feature:pdfconvert]
