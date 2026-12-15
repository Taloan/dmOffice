import { Link } from '@fluentui/react-components'

/**
 * Text mit einem Verweis: der Teil in [eckigen Klammern] wird ein Link auf href (etwa „#/settings/junk/lists“). So bleibt der
 * ganze Satz ein Text zum Übersetzen; die englische Fassung setzt die Klammern um ihre eigenen Worte.
 */
export function LinkedText({ text, href }: { text: string; href: string }) {
  const m = /^([\s\S]*?)\[([^\]]+)\]([\s\S]*)$/.exec(text)
  if (!m) return <>{text}</>
  return <>{m[1]}<Link href={href} inline>{m[2]}</Link>{m[3]}</>
}
