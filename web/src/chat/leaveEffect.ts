/** Was die Rückfrage vor dem Verlassen oder Entfernen über einen Gruppenraum wissen muss. */
export interface OwnedSpace<K extends string = string> { kind: K; owner: string; mine: boolean }

/**
 * Was es für die Gruppe bedeutet, wenn jemand geht. kinds: Gruppenräume, die bei ihm liegen – der Server beendet deren
 * Freigabe, die anderen kommen dann auch an ihre eigenen Beiträge darin nicht mehr. last: Niemand bleibt, der Verlauf
 * wird endgültig gelöscht. unknown: Die Räume ließen sich nicht laden; die Rückfrage nennt die Folge dann allgemein.
 */
export interface LeaveEffect<K extends string = string> { kinds: K[]; last: boolean; unknown: boolean }

/**
 * Folgen für die Rückfrage. user: wer geht (null: ich selbst). spaces: Räume der Gruppe, null wenn nicht ladbar.
 * Bleibt niemand, gibt es keine anderen, die einen Zugriff verlieren – dann zählt nur der Verlauf.
 */
export function leaveEffect<K extends string>(members: { id: string }[], spaces: OwnedSpace<K>[] | null, user: string | null, me: string): LeaveEffect<K> {
  const who = user ?? me
  const last = !members.some(m => m.id !== who)
  if (last) return { kinds: [], last, unknown: false }
  if (!spaces) return { kinds: [], last, unknown: true }
  return { kinds: spaces.filter(x => (user == null ? x.mine : x.owner === user)).map(x => x.kind), last, unknown: false }
}
