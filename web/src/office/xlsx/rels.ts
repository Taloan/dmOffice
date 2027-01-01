// Verweise zwischen den Teilen einer Excel- oder Word-Datei (_rels)
import { attr, scan, xmlText } from './xml.ts'
import type { Zip } from './zip.ts'

/** target: Pfad in der Datei; href: Angabe unverändert, für Adressen nach außen */
export interface Rel { type: string; target: string; href: string; external: boolean }
export async function relations(zip: Zip, path: string): Promise<Map<string, Rel>> {
  const out = new Map<string, Rel>(), cut = path.lastIndexOf('/'), dir = path.slice(0, cut + 1), d = await zip.read(`${dir}_rels/${path.slice(cut + 1)}.rels`)
  if (d) scan(xmlText(d), { open(n, a) {
    if (n !== 'Relationship') return
    const href = attr(a, 'Target') ?? '', steps: string[] = []
    for (const p of (href[0] === '/' ? href : dir + href).split('/')) if (p === '..') steps.pop(); else if (p && p !== '.') steps.push(p)
    out.set(attr(a, 'Id') ?? '', { type: (attr(a, 'Type') ?? '').replace(/^.*\//, ''), target: steps.join('/'), href, external: attr(a, 'TargetMode') === 'External' })
  } })
  return out
}
