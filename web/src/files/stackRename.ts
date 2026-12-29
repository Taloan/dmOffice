/** Neue Namen für einen Fotostapel: Die vordere Datei bekommt den eingegebenen Namen, die übrigen denselben Stamm mit ihrer eigenen
 *  Endung – so bleiben JPG und RAW ein Stapel. Fotos anderer Orte im Stapel (dupe) bleiben, wie sie sind. */
interface Named { path: string; name: string; stack?: (Named & { dupe?: boolean })[] }
const dot = (name: string) => { const i = name.lastIndexOf('.'); return i < 0 ? name.length : i }

export function stackRename(i: Named, name: string): { from: string; to: string }[] {
  const at = (x: Named, to: string) => ({ from: x.path, to: x.path.slice(0, x.path.lastIndexOf('/') + 1) + to })
  const stem = name.slice(0, dot(name))
  return [at(i, name), ...(i.stack ?? []).filter(x => !x.dupe).map(x => at(x, stem + x.name.slice(dot(x.name))))].filter(m => m.from !== m.to)
}
