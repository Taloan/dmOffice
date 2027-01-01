import { tokens } from '@fluentui/react-components'
import { DocumentText20Regular, DocumentText48Regular, Table20Regular, Table48Regular } from '@fluentui/react-icons'

/**
 * Dateisymbol der eigenen Formate: das gewohnte Symbol für Tabelle bzw. Dokument, unten rechts das dmOffice-Zeichen. Nur so unterscheiden
 * sich .dmtable und .xlsx gleichen Namens in einer Liste. „pdf“ steht im Kopf des PDF-Editors, gezeichnet wie das Dateisymbol unter Windows
 * (FileTypeIcons/bauen.py). Das Symbol ist hinter dem Zeichen ausgespart, damit es auf jedem Grund passt.
 */
export function DmFileIcon({ kind, size = 20 }: { kind: 'sheet' | 'doc' | 'pdf' | 'slides'; size?: number }) {
  const clip = 'polygon(0 0, 100% 0, 100% 43%, 43% 43%, 43% 100%, 0 100%)'
  const Icon = kind === 'sheet' ? size > 32 ? Table48Regular : Table20Regular : size > 32 ? DocumentText48Regular : DocumentText20Regular
  const color = kind === 'sheet' ? tokens.colorPaletteGreenForeground1 : tokens.colorPaletteBlueBorderActive
  return <span data-dmfile={kind} aria-hidden style={{ position: 'relative', display: 'inline-block', flexShrink: 0, width: size, height: size, lineHeight: 0 }}>
    {kind === 'pdf' ? <PdfSheet size={size} clip={clip} /> : <Icon color={color} style={{ width: size, height: size, clipPath: clip }} />}
    <svg viewBox="0 0 10 10" style={{ position: 'absolute', right: 0, bottom: 0, width: '51%', height: '51%' }}>
      <rect width="10" height="10" rx="2.6" fill="#7B1DD3" /><path d="M2.6 2.3h2.4a2.6 2.6 0 0 1 2.6 2.6v.2a2.6 2.6 0 0 1-2.6 2.6H2.6z" fill="#fff" />
    </svg>
  </span>
}

/** Blatt in Rot mit dem Schild „PDF“; die Schrift ist gezeichnet und damit unabhängig von Schriften */
const PdfSheet = ({ size, clip }: { size: number; clip: string }) => <svg viewBox="0 0 20 20" style={{ width: size, height: size, clipPath: clip }}>
  <g fill="none" stroke="#C4314B" strokeWidth="1.15" strokeLinejoin="round" strokeLinecap="round">
    <path d="M6 2.1h5l5 5v9a1.8 1.8 0 0 1-1.8 1.8H6a1.8 1.8 0 0 1-1.8-1.8V3.9A1.8 1.8 0 0 1 6 2.1z" /><path d="M11 2.3v3.4A1.4 1.4 0 0 0 12.4 7.1H16" />
  </g>
  <rect x=".3" y="3.5" width="10.3" height="4.7" rx=".9" fill="#C4314B" />
  <path d="M1.7 7.1V4.6h1a.8.8 0 0 1 0 1.6h-1M4.8 4.6h.6a1.25 1.25 0 0 1 0 2.5h-.6zM9.4 4.6H7.9v2.5M7.9 5.9h1.2" fill="none" stroke="#fff" strokeWidth=".8" strokeLinejoin="round" strokeLinecap="round" />
</svg>
