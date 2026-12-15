// Inventar (Kennung hhitems): Sprung aus dem DMS-Dokumentdetail zu den Gegenständen, mit denen der Benutzer das Dokument verknüpft hat.
import { Link, Text, tokens } from '@fluentui/react-components'
import { Box16Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { t } from '../i18n'

interface Hit { household: number; householdName: string; item: number; name: string }

/** Ziel des Sprungs ins Inventar: Akte dieses Gegenstands im richtigen Haushalt. */
export const inventoryHash = (hid: number, item: number) => `#/household/inventory/${hid}/${item}`

/** „Im Inventar: …“ unter den Angaben eines Dokuments; ohne Verknüpfung nichts. */
export function InventoryOfDoc({ doc, tresor }: { doc: number; tresor: boolean }) {
  const [hits, setHits] = useState<Hit[]>([])
  useEffect(() => {
    setHits([])
    if (!featureOn('household') || !featureOn('hhitems')) return
    let live = true
    api.get<Hit[]>(`/api/household/inventory/dms/${doc}` + (tresor ? '?area=tresor' : '')).then(r => { if (live) setHits(r) }).catch(() => {})
    return () => { live = false }
  }, [doc, tresor])
  if (hits.length === 0) return null
  const several = new Set(hits.map(h => h.household)).size > 1
  return <Text size={200} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
    <Box16Regular style={{ color: tokens.colorNeutralForeground3 }} />
    <span>{t('Im Inventar:')}</span>
    {hits.map((h, i) => <span key={h.household + ':' + h.item}>
      <Link onClick={() => { location.hash = inventoryHash(h.household, h.item) }}>{several ? `${h.name} (${h.householdName})` : h.name}</Link>
      {i < hits.length - 1 && ','}
    </span>)}
  </Text>
}
