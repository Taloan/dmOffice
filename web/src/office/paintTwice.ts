// „Format übertragen“ im Menüband, in allen Office-Editoren gleich: ein Klick gilt einmal, ein Doppelklick mehrmals, Esc beendet.
import { useRef } from 'react'
import { t } from '../i18n'
import { keyTip } from './keyTip.ts'
import { KEYS } from './words.ts'

/** So schnell nacheinander gilt ein zweiter Klick als Doppelklick */
const DOUBLE = 500
/** Bei jedem Klick auf den Knopf aufrufen; wahr: Es war der zweite eines Doppelklicks */
export function useTwice(): () => boolean {
  const at = useRef(-DOUBLE)
  return () => { const now = performance.now(), twice = now - at.current < DOUBLE; at.current = now; return twice }
}
export const paintHint = () => `${keyTip(KEYS.paint)}. ${t('Doppelklick: mehrmals, Esc beendet')}`
