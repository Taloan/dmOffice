import { createContext, useContext } from 'react'
import type { Me } from './api'

export interface AppCtx {
  me: Me
  notify: (title: string, body?: string, intent?: 'success' | 'error' | 'info' | 'warning') => void
  fail: (e: unknown) => void
  refreshMe: () => void
  /** Meldung mit „Rückgängig“ direkt nach einer Aktion */
  undoable: (title: string, undo: () => Promise<void>, area?: string) => void
}

// Eigene Datei: Fenster ohne die ganze App brauchen nur diesen Kontext
const Ctx = createContext<AppCtx>(null as any)
export const useApp = () => useContext(Ctx)
export const AppProvider = Ctx.Provider
