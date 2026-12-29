import { Button, Menu, MenuItem, MenuList, MenuPopover, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { Add20Regular, Delete20Regular, Rename20Regular, ArrowUp20Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { t } from '../i18n'
import { askConfirm, askText } from './context'
import { usePrefs } from '../prefs'
import { Folder24Regular } from '@fluentui/react-icons' // [feature:folderbm]
import { featureOn } from '../api' // [feature:folderbm]

export const MAX_BOOKMARKS = 5

// [feature:folderbm]
/** Ordner aus Dateibaum oder Liste in die Leiste ziehen: {"hash": "#/files/…", "name": "…"} */
export const DRAG_FOLDER = 'application/x-dmoffice-folder'
/** Lesezeichen auf einen Ordner: Adresse innerhalb von dmOffice statt Web-Adresse */
const isFolder = (url: string) => featureOn('folderbm') && url.startsWith('#/files/')
const folderPath = (url: string) => url.slice('#/files/'.length).split('/').map(p => { try { return decodeURIComponent(p) } catch { return p } }).join('/')
// [/feature:folderbm]

const useStyles = makeStyles({
  line: { width: '28px', height: '1px', backgroundColor: tokens.colorNeutralStroke2, margin: '6px 0' },
  zone: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', borderRadius: tokens.borderRadiusLarge, padding: '2px 0' },
  over: { outline: `2px dashed ${tokens.colorBrandStroke1}`, outlineOffset: '1px' },
  mark: {
    width: '36px', height: '36px', minWidth: '36px', borderRadius: tokens.borderRadiusLarge, padding: 0, fontWeight: 600, fontSize: '15px',
    color: tokens.colorBrandForeground1, backgroundColor: tokens.colorNeutralBackground1,
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover, color: tokens.colorBrandForeground1 },
  },
  add: { width: '36px', height: '28px', minWidth: '36px', color: tokens.colorNeutralForeground3 },
  // [feature:folderbm]
  folder: { position: 'relative', display: 'grid', placeItems: 'center', width: '24px', height: '24px' },
  folderLetter: { position: 'absolute', top: '7px', fontSize: '10px', fontWeight: 700, lineHeight: 1 },
  // [/feature:folderbm]
})

/** Nur Web-Adressen - kein javascript: oder data: aus einem gezogenen Link. */
function cleanUrl(raw: string): string | null {
  const text = raw.trim().split(/\r?\n/).find(l => l && !l.startsWith('#')) ?? ''
  try {
    const scheme = /^[a-z]+:\/\//i.test(text)
    const u = new URL(scheme ? text : 'https://' + text)
    // Ohne http(s):// nur, was nach einer Adresse aussieht (ein Punkt im Namen) - kein einzelnes Wort
    if (!scheme && !u.hostname.includes('.')) return null
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch { return null }
}

const nameOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }

/**
 * Eigene Lesezeichen unten in der Leiste (hoechstens fünf): einen Link hierher ziehen oder "+".
 * Rechtsklick: umbenennen, nach oben, entfernen. Gespeichert in den Einstellungen - auf jedem Geraet gleich.
 */
export function Bookmarks() {
  const s = useStyles()
  const { prefs, update } = usePrefs()
  const list = prefs.bookmarks ?? []
  const [over, setOver] = useState(false)
  const [menu, setMenu] = useState<{ i: number; x: number; y: number } | null>(null)
  const save = (next: { name: string; url: string }[]) => update({ bookmarks: next.slice(0, MAX_BOOKMARKS) })

  const add = (url: string, name?: string) => {
    if (list.length >= MAX_BOOKMARKS) { void askConfirm(t('Lesezeichen'), t('Höchstens {n} Lesezeichen – erst eines entfernen.', { n: MAX_BOOKMARKS }), t('OK')); return }
    if (list.some(b => b.url === url)) return
    save([...list, { url, name: (name?.trim() || nameOf(url)).slice(0, 60) }])
  }
  const letter = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '•').toUpperCase()
  // [feature:folderbm]
  const folders = featureOn('folderbm')
  const accepts = (types: readonly string[]) => (folders && types.includes(DRAG_FOLDER)) || types.includes('text/uri-list') || types.includes('text/plain')
  /** Gezogener Ordner: als Lesezeichen aufnehmen; false, wenn kein Ordner gezogen wurde */
  const dropFolder = (e: React.DragEvent) => {
    const raw = folders ? e.dataTransfer.getData(DRAG_FOLDER) : ''
    if (!raw) return false
    try {
      const f = JSON.parse(raw) as { hash?: unknown; name?: unknown }
      if (typeof f.hash === 'string' && isFolder(f.hash)) add(f.hash, typeof f.name === 'string' ? f.name : undefined)
    } catch { /* keine gültigen Ordnerangaben */ }
    return true
  }
  const tipOf = (b: { name: string; url: string }) => isFolder(b.url) ? `${b.name} – ${folderPath(b.url) || t('Meine Dateien')}` : `${b.name} – ${nameOf(b.url)}`
  const follow = (url: string) => { if (isFolder(url)) location.hash = url; else window.open(url, '_blank', 'noopener,noreferrer') }
  const markOf = (b: { name: string; url: string }) => isFolder(b.url)
    ? <span className={s.folder}><Folder24Regular /><span className={s.folderLetter}>{letter(b.name)}</span></span>
    : letter(b.name)
  const addTip = folders ? t('Lesezeichen hinzufügen – oder einen Link oder Ordner hierher ziehen') : t('Lesezeichen hinzufügen – oder einen Link hierher ziehen')
  // [feature:folderbm:else]
  // const accepts = (types: readonly string[]) => types.includes('text/uri-list') || types.includes('text/plain')
  // const dropFolder = (_e: React.DragEvent) => false
  // const tipOf = (b: { name: string; url: string }) => `${b.name} – ${nameOf(b.url)}`
  // const follow = (url: string) => { window.open(url, '_blank', 'noopener,noreferrer') }
  // const markOf = (b: { name: string; url: string }) => letter(b.name)
  // const addTip = t('Lesezeichen hinzufügen – oder einen Link hierher ziehen')
  // [/feature:folderbm]
  const ask = async () => {
    const raw = await askText(t('Lesezeichen hinzufügen'), 'https://', t('Adresse'), t('Weiter'))
    const url = raw ? cleanUrl(raw) : null
    if (!url) return
    add(url, await askText(t('Lesezeichen hinzufügen'), nameOf(url), t('Name'), t('Hinzufügen')) ?? undefined)
  }

  return (
    <div className={mergeClasses(s.zone, over && s.over)}
      onDragOver={e => { if (e.dataTransfer.types.includes('application/x-dmoffice-module')) return; if (accepts(e.dataTransfer.types)) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={e => {
        e.preventDefault()
        setOver(false)
        if (dropFolder(e)) return
        const url = cleanUrl(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'))
        if (url) {
          // Beim Ziehen aus dem Browser steht der Linktext oft in text/html
          const html = e.dataTransfer.getData('text/html')
          const text = html ? new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() : ''
          add(url, text && text !== url ? text : undefined)
        }
      }}>
      <div className={s.line} />
      {list.map((b, i) => (
        <Tooltip key={b.url} content={tipOf(b)} relationship="label" positioning="after">
          <Button appearance="subtle" className={s.mark} aria-label={b.name}
            onClick={() => follow(b.url)}
            onContextMenu={e => { e.preventDefault(); setMenu({ i, x: e.clientX, y: e.clientY }) }}>
            {markOf(b)}
          </Button>
        </Tooltip>
      ))}
      {list.length < MAX_BOOKMARKS && (
        <Tooltip content={addTip} relationship="label" positioning="after">
          <Button appearance="transparent" className={s.add} icon={<Add20Regular />} onClick={ask} aria-label={t('Lesezeichen hinzufügen')} />
        </Tooltip>
      )}
      {menu && (
        <Menu open onOpenChange={(_, d) => !d.open && setMenu(null)} positioning={{ autoSize: 'height', target: { getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0) } }}>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<Rename20Regular />} onClick={async () => {
                const i = menu.i
                const name = await askText(t('Umbenennen'), list[i].name)
                if (name?.trim()) save(list.map((b, j) => j === i ? { ...b, name: name.trim().slice(0, 60) } : b))
              }}>{t('Umbenennen')}</MenuItem>
              {menu.i > 0 && <MenuItem icon={<ArrowUp20Regular />} onClick={() => {
                const next = [...list];
                [next[menu.i - 1], next[menu.i]] = [next[menu.i], next[menu.i - 1]]
                save(next)
              }}>{t('Nach oben')}</MenuItem>}
              <MenuItem icon={<Delete20Regular />} onClick={() => save(list.filter((_, j) => j !== menu.i))}>{t('Entfernen')}</MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
    </div>
  )
}
