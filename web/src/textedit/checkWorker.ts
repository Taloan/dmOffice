// Eigener Thread für die Formatprüfung und das Formatieren großer Dateien (checkGuard.ts). Der Text wird nur gelesen, nie ausgeführt.
import { yamlLanguage } from '@codemirror/lang-yaml'
import { runCheck, type YamlParser } from './check.ts'
import { formatText } from './format.ts'
import type { LangId } from './kinds.ts'

let held = ''
const post = (m: unknown) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m)
self.onmessage = (e: MessageEvent<{ id: number; text?: string; lang: LangId; unit?: string | null }>) => {
  const { id, text, lang, unit } = e.data
  if (text !== undefined) held = text
  if (unit !== undefined) post({ id, done: formatText(lang, held, unit) })
  else post({ id, list: runCheck(lang, held, yamlLanguage.parser as unknown as YamlParser) })
}
post({ ready: true })
