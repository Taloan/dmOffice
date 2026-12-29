// Alle Tabellen laufen über die gemeinsamen Bausteine (shell/Table.tsx). Eine neue Ausnahme muss hier begründet eingetragen werden.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const web = fileURLToPath(new URL('..', import.meta.url))
const walk = (dir: string): string[] => existsSync(dir)
  ? readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : [])
  : []
const plugins = join(web, '..', 'plugins')
const files = [join(web, 'src'), ...(existsSync(plugins) ? readdirSync(plugins).map(p => join(plugins, p, 'web', 'src')) : [])]
  .flatMap(walk).map(path => ({ name: relative(join(web, 'src'), path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

const lineOf = (text: string, at: number) => text.slice(0, at).split('\n').length

/** Tabellen, die keine Ansicht mit Einträgen sind */
const noFrame: Record<string, string> = {
  'admin/StorageAdmin.tsx': 'Faktenliste (Angabe und Wert) ohne Kopf',
  'mail/ReadingPane.tsx': 'Kopfangaben im Ausdruck einer Mail',
  '../../plugins/website/web/src/richtext.tsx': 'Tabellen im Inhalt, den der Benutzer schreibt',
  '../../plugins/website/web/src/downloads.tsx': 'Kurzliste in der Kachel (PlainTable), alle Zeilen ohne eigenen Bildlauf sichtbar',
  '../../plugins/website/web/src/dashboard.tsx': 'Kurzliste im Widget mit höchstens acht Zeilen; „Alle anzeigen“ öffnet die volle Tabelle im TableFrame',
}

test('jede Tabelle steht in einem TableFrame', () => {
  const bad: string[] = []
  for (const { name, text } of files) {
    if (noFrame[name]) continue
    // Ein Wortzeichen davor: Typangabe wie useState<Table>, kein Element
    for (const m of text.matchAll(/(?<!\w)<(Table|table)[\s>]/g)) {
      const before = text.slice(0, m.index)
      const open = (before.match(/<TableFrame[\s>]/g)?.length ?? 0) - (before.match(/<\/TableFrame>/g)?.length ?? 0)
      if (open < 1) bad.push(`${name}:${lineOf(text, m.index)}`)
    }
  }
  assert.deepEqual(bad, [])
})

test('eigene Spaltenraster stehen in einem TableFrame', () => {
  const parts = ['shell/GridColumns.tsx', 'files/FileColumns.tsx'] // die Bausteine für die Köpfe selbst
  const bad = files.filter(f => !parts.includes(f.name) && /useGridColumns\(|<ColHead|dm-thead|\.\.\.tableHeadLook/.test(f.text) && !f.text.includes('<TableFrame')).map(f => f.name)
  assert.deepEqual(bad, [])
})

/** Alle Elemente <Name …> mit dem Text ihrer Eigenschaften */
function elements(text: string, tag: string) {
  const found: { props: string; line: number }[] = []
  for (const m of text.matchAll(new RegExp(`<${tag}(?=\\s)`, 'g'))) {
    let i = m.index + m[0].length, depth = 0
    for (; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}') depth--
      else if (text[i] === '>' && depth === 0) break
    }
    found.push({ props: text.slice(m.index, i), line: lineOf(text, m.index) })
  }
  return found
}

/** Listen, deren Einträge sich nicht öffnen oder bearbeiten lassen */
const noOpen: Record<string, string> = {
  'security.proxies': 'nur bestätigen und entfernen',
  'security.blocks': 'nur freigeben',
  'security.allow': 'nur entfernen',
  'security.events': 'Protokoll',
  'gatekeeper.counts': 'Zähler', 'mail.pgpkeys': 'Aktionen in der Zeile, keine Ansicht zum Öffnen',
  'mount.search.stand': 'Angaben zum Stand',
  mailown: 'nur entfernen',
  users: 'einzelne Aktionen, kein Dialog zum Benutzer',
  'backup-stands': 'Liste der Versionen',
  'finance-transfers': 'nur löschen',
  'website.stats.pagehistory': 'Zahlen je Tag oder Monat',
  'finance-log': 'Protokoll',
  'household.bank': 'Auswahl zeigt die Umsätze darunter',
  'household.banklink': 'Mehrfachauswahl im Dialog',
  'household.members': 'nur entfernen',
  'household.merchants': 'Kategorie wird in der Zeile gewählt',
  'gatekeeper.rules': 'Aktionen im Menüband, kein Dialog zur Regel',
  'gatekeeper.hits': 'nur erlauben',
  'gatekeeper.days': 'Zahlen je Tag',
  'lens-shots': 'Auswahl zeigt Vorher und Nachher darunter',
  'mailserver-log': 'Protokoll',
  'verein.runs': 'nur zurücknehmen',
  'mail.unsubscribed': 'Protokoll',
  'account.sessions': 'nur abmelden',
  'account.log': 'Protokoll',
  'website.downloads': 'Statistik',
  'website.updates': 'Statistik',
  'verein.kasse.report': 'Auswertung',
  'verein.kasse.entries': 'nur neu und korrigieren',
  'verein.kasse.categories': 'Bereich wird in der Zeile gewählt',
}

for (const [tag, open] of [['AdminTable', 'onRowOpen'], ['ExplorerTable', 'onRowOpen'], ['Grid', 'onOpen']]) {
  test(`${tag}: Hinweis für die leere Liste und Öffnen per Doppelklick`, () => {
    const bad: string[] = []
    for (const { name, text } of files) {
      // Grid heißt auch anderes; gemeint ist die Tabelle aus Finanzen
      if (tag === 'Grid') continue
      for (const e of elements(text, tag)) {
        if (/\{\.\.\.grid\}/.test(e.props)) continue // Eigenschaften kommen vom Aufrufer, Typ verlangt empty
        const id = /\bid="([^"]+)"/.exec(e.props)?.[1] ?? ''
        if (!/\bempty=/.test(e.props)) bad.push(`${name}:${e.line} ${id} ohne empty`)
        if (!new RegExp(`\\b${open}=`).test(e.props) && !noOpen[id]) bad.push(`${name}:${e.line} ${id} ohne ${open}`)
      }
    }
    assert.deepEqual(bad, [])
  })
}

// Fluent-Bausteine verlieren angehängte Klassen, wenn davor eine makeStyles-Klasse im selben Text steht: mergeClasses verwenden
test('Rahmenklassen werden nicht an makeStyles-Klassen angehängt', () => {
  const bad: string[] = []
  for (const { name, text } of files) {
    for (const m of text.matchAll(/<[A-Z][A-Za-z]*\s[^<>]*?className=\{`[^`]*\$\{[^`]*[\s}]dm-[^`]*`/g)) bad.push(`${name}:${lineOf(text, m.index)}`)
  }
  assert.deepEqual(bad, [])
})
