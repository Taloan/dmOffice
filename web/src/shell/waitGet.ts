// Abruf einer Warteabfrage (kehrt erst bei einer Änderung oder nach Ablauf zurück).
import { api } from '../api'
export const waitGet = <T>(url: string): Promise<T> => api.get<T>(url)
