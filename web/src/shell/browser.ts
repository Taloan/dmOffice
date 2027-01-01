// Ersatz fuer Browser-Funktionen, die es nur unter HTTPS gibt (navigator.clipboard,
// crypto.randomUUID). dmOffice laeuft im eigenen Netz oft unter http://<ip>:<port>.

/** Codes und Passwörter in die Zwischenablage: in dmOffice Desktop so, dass sie in keinen Verlauf der Zwischenablage kommen. */
export async function copySecret(text: string): Promise<boolean> {
  return copyText(text)
}

/** Von Hand markierte Codes und Passwörter ebenso kopieren (onCopy ihres Rahmens); im Browser bleibt das normale Kopieren. */
export function onCopySecret(e: { defaultPrevented: boolean; preventDefault(): void }) {
}

/** Text in die Zwischenablage. true, wenn es geklappt hat. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* weiter mit dem alten Weg */ }
  // Ohne HTTPS: Kopieren auslösen und den Text im copy-Ereignis selbst setzen - klappt auch, wenn ein Fokus-Rahmen
  // (Dialog, Menü) das Markieren im Textfeld verhindert
  let set = false
  const onCopy = (e: ClipboardEvent) => { if (!e.clipboardData) return; e.clipboardData.setData('text/plain', text); e.preventDefault(); set = true }
  document.addEventListener('copy', onCopy, true)
  try { if (document.execCommand('copy') && set) return true } catch { /* weiter */ } finally { document.removeEventListener('copy', onCopy, true) }
  // Sonst: unsichtbares Textfeld markieren und kopieren
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.opacity = '0'
  document.body.appendChild(area)
  const selection = document.getSelection()
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  area.focus()
  area.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { ok = false }
  area.remove()
  if (previous && selection) { selection.removeAllRanges(); selection.addRange(previous) }
  return ok
}

/** Zufaellige Kennung, 32 Hexzeichen - wie Guid.ToString("N") im Server. */
export function newId(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

/** Text als Datei herunterladen. */
export function saveText(name: string, text: string) {
  saveBlob(name, new Blob([text], { type: 'text/plain;charset=utf-8' }))
}

/** Geladenen Inhalt als Datei an den Browser geben (Download-Ordner). */
export function saveBlob(name: string, data: Blob) {
  const url = URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Datei vom Server herunterladen statt in einem neuen Tab öffnen (in der PWA bliebe sonst ein leeres App-Fenster).
 * Den Namen nennt der Server (Content-Disposition). */
export function saveUrl(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.setAttribute('download', '')
  document.body.appendChild(a)
  a.click()
  a.remove()
}
