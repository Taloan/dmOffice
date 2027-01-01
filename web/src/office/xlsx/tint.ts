// [feature:tableformat]
/** Farbe des Designs aufhellen (t > 0) oder abdunkeln wie Excel: Helligkeit in 240 Stufen, Farbton und Sättigung bleiben. hex: RRGGBB */
export function tint(hex: string, t: number): string {
  const int = Math.trunc, M = 240, R = 255, [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  const text = (l: number[]) => '#' + l.map(v => Math.max(0, Math.min(R, v)).toString(16).padStart(2, '0')).join('').toUpperCase()
  if (!t) return text([r, g, b])
  if (!d) { const x = Math.round(t < 0 ? r * (1 + t) : r + (R - r) * t); return text([x, x, x]) }
  const l = int(((mx + mn) * M + R) / (2 * R)), s = l <= M / 2 ? int((d * M + int((mx + mn) / 2)) / (mx + mn)) : int((d * M + int((2 * R - mx - mn) / 2)) / (2 * R - mx - mn))
  const part = (x: number) => int(((mx - x) * (M / 6) + int(d / 2)) / d), h = ((r === mx ? part(b) - part(g) : g === mx ? M / 3 + part(r) - part(b) : 2 * M / 3 + part(g) - part(r)) + M) % M
  const L = int(t < 0 ? l * (1 + t) : l * (1 - t) + (M - M * (1 - t)))
  const hi = L <= M / 2 ? int((L * (M + s) + M / 2) / M) : L + s - int((L * s + M / 2) / M), lo = 2 * L - hi
  return text([h + M / 3, h, h - M / 3].map(x => {
    const y = (x + M) % M, v = y < M / 6 ? lo + int(((hi - lo) * y + M / 12) / (M / 6)) : y < M / 2 ? hi : y < M * 2 / 3 ? lo + int(((hi - lo) * (M * 2 / 3 - y) + M / 12) / (M / 6)) : lo
    return int((v * R + M / 2) / M)
  }))
}
// [/feature:tableformat]
