import { Button, mergeClasses } from '@fluentui/react-components'
import { Add16Regular, Circle20Filled, FolderLink20Regular, Folder20Regular, Globe20Regular, Image20Regular, ImageEdit20Regular, ImageMultiple20Regular, People20Regular, Sparkle20Regular, Star20Regular, Video20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { t } from '../i18n'
import { pressable, useNavStyles } from '../shell/nav'
import { AlbumInfo, albumName } from './Albums'
import type { GalleryNavCounts } from './GalleryTimeline'

/**
 * Linke Spalte der Galerie (Kennung gallerynav): oben die Funktionsordner, darunter Alben, Personen, Orte und die Quellen.
 * Auswahl als Schlüssel: all, recent, edited, fav, video, src:own, src:ext:Kennung (filtern die Zeitleiste), album:Kennung,
 * people, person:Kennung, atlas.
 */
export type GalleryNavKey = string

interface Source { id: string; mount: string; mountName?: string; path: string; available?: boolean }

const albumIcon = (a: AlbumInfo) => a.kind === 'quick' ? <Circle20Filled /> : a.kind === 'smart' ? <Sparkle20Regular /> : a.shared || !a.mine ? <People20Regular /> : <ImageMultiple20Regular />

export function GalleryNav({ sel, counts, albums,
  stamp, onPick, onNewAlbum, onAlbumMenu }: {
  sel: GalleryNavKey
  counts: GalleryNavCounts | null
  albums: AlbumInfo[]
  /** Ändert sich, wenn die Galerie-Ordner neu geladen werden sollen */
  stamp: unknown
  onPick: (key: GalleryNavKey) => void
  onNewAlbum: () => void
  onAlbumMenu?: (e: React.MouseEvent, id: number) => void
}) {
  const nv = useNavStyles()
  const [sources, setSources] = useState<Source[]>([])
  useEffect(() => {
    let gone = false
    api.get<{ sources: Source[]; mounts: { id: string; name: string }[] }>('/api/gallery/sources').then(d => {
      if (gone) return
      setSources(d.sources.map(x => ({ ...x, mountName: x.mountName ?? d.mounts.find(m => m.id === x.mount)?.name ?? x.mount })))
    }).catch(() => { if (!gone) setSources([]) })
    return () => { gone = true }
  }, [stamp])

  const row = (key: GalleryNavKey, icon: React.ReactNode, label: string, count?: number, extra?: { title?: string; onContextMenu?: (e: React.MouseEvent) => void }) => (
    <div key={key} className={mergeClasses(nv.row, sel === key && nv.active)} onClick={() => onPick(key)} {...pressable(() => onPick(key))}
      title={extra?.title} onContextMenu={extra?.onContextMenu} aria-current={sel === key ? 'true' : undefined}>
      {icon}<span className={nv.name}>{label}</span><span className={nv.count}>{count ? count.toLocaleString() : ''}</span>
    </div>
  )
  const sourceName = (x: Source) => (x.mountName ?? x.mount) + (x.path ? ' › ' + x.path.split('/').join(' › ') : '')

  return <>
    {row('all', <Image20Regular />, t('Alle Fotos'), counts?.all)}
    {row('recent', <Sparkle20Regular />, t('Zuletzt hinzugefügt'), counts?.recent,
      { title: t('Fotos und Videos, die in den letzten {n} Tagen in die Galerie gekommen sind', { n: counts?.days ?? 30 }) })}
    {row('edited', <ImageEdit20Regular />, t('Bearbeitet'), counts?.edited, { title: t('Fotos mit gespeicherter Bildbearbeitung') })}
    {row('fav', <Star20Regular />, t('Favoriten'), counts?.fav)}
    {row('video', <Video20Regular />, t('Videos'), counts?.video)}

    <div className={nv.section}><span style={{ flex: 1 }}>{t('Alben')}</span>
      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={onNewAlbum} aria-label={t('Neues Album')} title={t('Neues Album')} />
    </div>
    {albums.map(a => row('album:' + a.id, albumIcon(a), albumName(a) + (!a.mine && a.ownerName ? ` · ${a.ownerName}` : ''), a.count,
      { title: albumName(a), onContextMenu: onAlbumMenu && (e => { e.preventDefault(); onAlbumMenu(e, a.id) }) }))}


    <div className={nv.section}>{t('Orte')}</div>
    {row('atlas', <Globe20Regular />, t('Atlas'))}

    <div className={nv.section}>{t('Galerie-Ordner')}</div>
    {/* Ohne Ablage (dmOffice Desktop) nur die Galerie-Ordner */}
    {featureOn('filearea') && row('src:own', <Folder20Regular />, t('Eigene Ablage'), counts?.sources.own)}
    {sources.map(x => row('src:ext:' + x.id, <FolderLink20Regular />, sourceName(x), counts?.sources['ext:' + x.id],
      { title: sourceName(x) + (x.available === false ? ' – ' + t('nicht erreichbar') : '') }))}
  </>
}
