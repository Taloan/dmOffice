import { CSSProperties, useState } from 'react'
import { q } from '../api'
import { videoFrame } from '../files/common'
import { fileUrl, isVideo, Media, thumbUrl } from './api'

// Standbilder je Video nur einmal je Sitzung erzeugen - weitere Kacheln desselben Videos warten auf das Ergebnis
const made = new Map<string, Promise<boolean>>()

async function makeStill(journal: number, m: Media): Promise<boolean> {
  try {
    const blob = await videoFrame(fileUrl(journal, m))
    if (!blob) return false
    const r = await fetch('/api/journal/thumb?' + q({ journal, path: m.path }), { method: 'PUT', body: blob, credentials: 'same-origin' })
    return r.ok
  } catch { return false }
}

/**
 * Vorschaubild einer Datei im Tagebuch. Videos haben auf dem Server erst ein Standbild, wenn der Browser eins geliefert hat:
 * fehlt es, macht der Browser eins und gibt es dem Server; geht das nicht (etwa nur lesbar), zeigt die Kachel das Video selbst.
 */
export function JournalThumb({ journal, m, size, className, style, ariaHidden, onClick }: {
  journal: number; m: Media; size: number; className?: string; style?: CSSProperties; ariaHidden?: boolean; onClick?: () => void
}) {
  const [n, setN] = useState(0)
  const [asVideo, setAsVideo] = useState(false)
  if (asVideo) return <video src={fileUrl(journal, m) + '#t=0.5'} preload="metadata" muted playsInline className={className}
    style={{ ...style, objectFit: 'cover' }} aria-hidden={ariaHidden} onClick={onClick} />
  const failed = async () => {
    if (!isVideo(m)) return
    const key = journal + '|' + m.path
    if (n > 0) { setAsVideo(true); return }
    let p = made.get(key)
    if (!p) made.set(key, p = makeStill(journal, m))
    if (await p) setN(1)
    else setAsVideo(true)
  }
  return <img src={thumbUrl(journal, m, size) + (n ? `&n=${n}` : '')} alt="" aria-hidden={ariaHidden} className={className} style={style}
    loading="lazy" onError={failed} onClick={onClick} />
}
