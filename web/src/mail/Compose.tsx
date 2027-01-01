import {
  Button, Dropdown, Option, Text, Tooltip, makeStyles, tokens, Checkbox, Spinner, Link, Menu, MenuButton, MenuItem, MenuList, MenuPopover, MenuTrigger,
} from '@fluentui/react-components'
import { Clock20Regular, Send20Regular, Attach20Regular, Dismiss20Regular, Save20Regular, Dismiss16Regular, Important20Regular, WindowNew20Regular, Link16Regular, Attach16Regular, Cloud20Regular, Desktop20Regular, ImageMultiple20Regular, DocumentBulletList20Regular } from '@fluentui/react-icons'
import { StoredFilesDialog } from './StoredFilesDialog'
import { LINK_FROM, keepAttachments, linkedAtStart, storedAtStart, type StoredAttachment } from './composeAttachments'
import { DmsAttachDialog } from './DmsAttachDialog'
import { PickPhotoDialog } from '../files/PickPhotoDialog'
import { dropUpload, uploadChunked, uploadUsed } from '../files/chunked'
import { SendLaterMenu } from './Outbox'
import { fmtLong } from '../shell/hooks'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MessageRibbon, AttachSource, AttachAs } from './MessageRibbon'
import { gallerySource } from '../files/GalleryFolders'
import { ownSource, Item as FileItem } from '../files/common'
import { isDoc } from '../files/common' // [feature:dmdoc]
import { attUrlOf } from './AttActions' // [feature:dmdoc]
import { Account, addrFull, api, defaultAccount, Attachment, fmtSize, Message } from '../api'
import { useApp } from '../App'
import { usePrefs } from '../prefs'
import { RichEditor, RichEditorHandle } from '../shell/RichEditor'
import { featureOn } from '../api'
import { useSnippetShortcut } from './SnippetControls' // [feature:mailsnippets]
import { AddressInput } from './AddressInput'
import { badAddress } from './badAddress'
import { t } from '../i18n'
import { askConfirm, ContextMenu, useContextMenu } from '../shell/context'
import { PgpEncryptButton, PgpEncryptStatus, PgpReplyWarning, PgpSignButton, usePgpEncrypt, usePgpSign } from './Pgp'
import { SignaturePicker, putSignature, resolveSignature, useSignatures, type SignatureChoice } from './Signatures' // [feature:mailsignatures]
import { SenderPicker, SenderRejectedDialog, senderRejectedOf, type SenderRejected } from './SenderPicker' // [feature:catchalldomains]

/** Anhänge ab dieser Größe gehen in Stücken hoch (wie sendFiles in der Dateiablage). */
const CHUNKED_FROM = 4 * 1024 * 1024

export interface ComposeInit {
  account: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  html: string
  inReplyTo?: string
  references?: string[]
  replyFolder?: string
  replyUid?: number
  forwardFolder?: string
  forwardUid?: number
  forwardAttachments?: Attachment[]
  /** Konto der beantworteten oder weitergeleiteten Mail (replyUid, forwardUid), falls nicht das des Absenders */
  originalAccount?: string // [feature:mailreplyatt]
  /** Die ganze Mail als .eml anhaengen; Name fuer die Anzeige */
  forwardAsAttachment?: string
  // [feature:dmdoc]
  /** Anhänge der als .eml angehängten Mail (nur für den Hinweis) */
  forwardInside?: Attachment[]
  // [/feature:dmdoc]
  draftUid?: number
  /** Feste Kennung des Entwurfs (Message-ID): Speichern in einem zweiten Tab ersetzt denselben Entwurf statt einen weiteren anzulegen */
  draftId?: string
  // Beim Auskoppeln in ein eigenes Fenster: alles, was schon da ist
  files?: File[]
  /** Welche davon als Freigabelink gehen (fehlt: nach Größe) und die Dateien aus Ablage, Galerie und Dokumenten */
  linked?: File[]
  stored?: StoredAttachment[]
  important?: boolean
  receipt?: boolean
  /** OpenPGP-signieren; leer: Vorgabe des Kontos */
  sign?: boolean
  /** OpenPGP-verschlüsseln: aktiviert beim Antworten auf eine verschlüsselte Mail */
  encrypt?: boolean
  /** Antwort auf eine entschlüsselte Mail, deren Klartext im Zitat steht: Adresse ihres Absenders (für die Warnung PgpReplyWarning) */
  quotedEncryptedFrom?: string
  draftAccount?: string
  dirty?: boolean
  /** Antwort auf eine Mail an diesen Catchall-Alias (Mail/CatchallAliases.cs): darf sie als Absender nehmen; fromAlias: tut es gerade */
  alias?: string
  fromAlias?: boolean
  /** Antwortadresse (Reply-To), etwa aus den Einstellungen von Finanzen */
  replyTo?: string
}

/** Von aussen: beim Wegklicken als Entwurf sichern, beim Auskoppeln den Stand mitgeben. */
/** Gerade in den Postausgang gelegt: noch zurueckrufbar bis sendAt. */
export interface QueuedSend { id: number; sendAt: string; snapshot: ComposeInit }

export interface ComposeHandle {
  /** Ungesicherte Aenderungen still als Entwurf speichern. true: es wurde gespeichert. */
  /** Als Entwurf sichern: true = gesichert, false = nichts zu sichern, null = fehlgeschlagen (Meldung ist gezeigt) */
  flush(): Promise<boolean | null>
  /** Der ganze Stand, um im eigenen Fenster weiterzuschreiben. */
  snapshot(): ComposeInit
  // [feature:attpreview]
  /** Text an der letzten Einfügemarke einfügen (ohne eine: am Anfang). */
  insertText(text: string): void
  /** Bild verkleinert an der letzten Einfügemarke in den Text einbetten. */
  insertImage(name: string, url: string): void
  // [/feature:attpreview]
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Zitatkopf und Praefixe in der Sprache des Kontos (Einstellungen -> E-Mail-Konten)
const words = {
  de: { from: 'Von', sent: 'Gesendet', to: 'An', subject: 'Betreff', re: 'AW: ', fwd: 'WG: ', locale: 'de-DE' },
  en: { from: 'From', sent: 'Sent', to: 'To', subject: 'Subject', re: 'Re: ', fwd: 'Fwd: ', locale: 'en-US' },
}
const lang = (a: Account) => words[a.language === 'en' ? 'en' : 'de']
const prefixed = (subject: string, forward: boolean, a: Account) =>
  (forward ? /^\s*(wg|fw|fwd):/i : /^\s*(aw|re|antw):/i).test(subject) ? subject : (forward ? lang(a).fwd : lang(a).re) + subject

// Zitat fuer den Editor: die Mail ist zwar serverseitig bereinigt (keine Skripte), aber sie landet hier
// OHNE abschirmenden Rahmen direkt im App-DOM. Ein <style>-Block oder ein <form> aus der fremden Mail wuerde
// sonst die ganze Oberflaeche veraendern (Phishing-Optik). Darum vor dem Einfuegen entfernen.
function stripForQuote(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    doc.querySelectorAll('style,link,base,meta,script,form,input,button,select,textarea,iframe,object,embed').forEach(e => e.remove())
    doc.querySelectorAll('[class]').forEach(e => e.removeAttribute('class'))
    cleanEditorNodes(doc)
    return doc.body.innerHTML
  } catch { return '' }
}

/** HTML fuer den Editor im App-Dokument: Namen, IDs und feste oder absolute Positionen entfernen (bleibt im Textfluss). */
function cleanEditorNodes(doc: Document) {
  doc.body.querySelectorAll('[name],[id],[form],[popover]').forEach(e => ['name', 'id', 'form', 'popover'].forEach(a => e.removeAttribute(a)))
  doc.body.querySelectorAll<HTMLElement>('[style]').forEach(e => {
    // Der Browser liest die Angabe hier wie spaeter im Editor (auch mit Escapes); removeProperty schreibt das Attribut neu
    if (/^(fixed|absolute|sticky)$/i.test(e.style.position.trim())) e.style.removeProperty('position')
    const rest = (e.getAttribute('style') ?? '').replace(/position\s*:\s*(fixed|absolute|sticky)[^;]*;?/gi, '')
    if (rest.trim()) e.setAttribute('style', rest); else e.removeAttribute('style')
  })
}

/** Inhalt fuer den Editor (Entwurf, Zitat, ausgekoppelter Stand): ohne Stilbloecke, Formularelemente, Namen, IDs und feste Positionen. */
function cleanForEditor(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    doc.querySelectorAll('style,link,base,meta,script,form,input,button,select,textarea,iframe,object,embed').forEach(e => e.remove())
    cleanEditorNodes(doc)
    return doc.body.innerHTML
  } catch { return '' }
}

function quote(m: Message, a: Account): string {
  const w = lang(a)
  const date = new Date(m.date).toLocaleString(w.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  return `<br><div style="border-top:1px solid #b5c4df;padding-top:6px;margin-top:12px"><b>${w.from}:</b> ${esc(m.from ? addrFull(m.from) : '')}<br>` +
    `<b>${w.sent}:</b> ${esc(date)}<br><b>${w.to}:</b> ${esc(m.to.map(addrFull).join('; '))}<br>` +
    (m.cc.length ? `<b>Cc:</b> ${esc(m.cc.map(addrFull).join('; '))}<br>` : '') +
    `<b>${w.subject}:</b> ${esc(m.subject)}</div><br><blockquote style="margin:0 0 0 4px;padding-left:10px;border-left:3px solid #b5c4df">${stripForQuote(m.html)}</blockquote>`
}

const sig = (a: Account) => (a.signature ? `<br><div class="dm-signature">${a.signature}</div>` : '')
const fmt = (a: { name?: string | null; address: string }) => (a.name ? `"${a.name.replace(/"/g, '')}" <${a.address}>` : a.address)

export function replyOf(m: Message, account: Account, all: boolean): ComposeInit {
  const me = account.email.toLowerCase()
  const base = m.replyTo.length ? m.replyTo : m.from ? [m.from] : []
  const to = base.map(fmt)
  const cc = all ? [...m.to, ...m.cc].filter(a => a.address.toLowerCase() !== me && a.address.toLowerCase() !== m.alias && !base.some(b => b.address === a.address)).map(fmt) : []
  return {
    ...(m.alias && m.aliasReply ? { alias: m.alias, fromAlias: true } : {}),
    account: account.id, to, cc, bcc: [],
    subject: prefixed(m.subject, false, account),
    html: '<div><br></div>' + sig(account) + quote(m, account),
    encrypt: m.encrypted === 'ok', inReplyTo: m.messageId, references: [...m.references, ...(m.messageId ? [m.messageId] : [])],
    ...(m.encrypted === 'ok' && m.from?.address ? { quotedEncryptedFrom: m.from.address } : {}),
    replyFolder: m.folder, replyUid: m.uid,
    originalAccount: m.account, // [feature:mailreplyatt]
    ...(m.replyAccount && m.replyAccount !== account.id ? { account: m.replyAccount } : {}), // [feature:catchalldomains]
  }
}


/** Als Anlage weiterleiten: die Original-Mail haengt als .eml an, der Text bleibt leer. */
export function forwardAsAttachmentOf(m: Message, account: Account): ComposeInit {
  return {
    account: account.id, to: [], cc: [], bcc: [],
    subject: prefixed(m.subject, true, account),
    html: '<div><br></div>' + sig(account),
    encrypt: m.encrypted === 'ok', forwardFolder: m.folder, forwardUid: m.uid, forwardAsAttachment: (m.subject || 'Nachricht') + '.eml',
    originalAccount: m.account, // [feature:mailreplyatt]
    forwardInside: m.attachments, // [feature:dmdoc]
  }
}

export function forwardOf(m: Message, account: Account): ComposeInit {
  return {
    account: account.id, to: [], cc: [], bcc: [],
    subject: prefixed(m.subject, true, account),
    html: '<div><br></div>' + sig(account) + quote(m, account),
    encrypt: m.encrypted === 'ok', forwardFolder: m.folder, forwardUid: m.uid, forwardAttachments: m.attachments,
    originalAccount: m.account, // [feature:mailreplyatt]
  }
}

// [feature:mailreplyatt]
/** Anhänge, die sich mitschicken lassen: ohne die eingebetteten Bilder (die stehen schon im Zitat) */
export const realAttachments = (atts: Attachment[]) => atts.filter(a => !a.inline)

/** Mit Anhängen antworten: die Antwort, dazu die Anhänge der Ursprungsmail wie beim Weiterleiten (einzeln entfernbar) */
export function replyWithAttachmentsOf(m: Message, account: Account, all: boolean): ComposeInit {
  return { ...replyOf(m, account, all), forwardFolder: m.folder, forwardUid: m.uid, forwardAttachments: realAttachments(m.attachments) }
}
// [/feature:mailreplyatt]

const useStyles = makeStyles({
  root: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 },
  bar: { display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    // Handy: Knoepfe umbrechen statt aus dem Bild laufen
    '@media (max-width: 767px)': { flexWrap: 'wrap', padding: '6px 8px' } },
  // Auf dem Handy entbehrlich (Tastenkuerzel, eigenes Fenster)
  desktopOnly: { '@media (max-width: 767px)': { display: 'none' } },
  field: { display: 'flex', alignItems: 'center', gap: '8px', padding: '0 16px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, minHeight: '40px' },
  label: { width: '52px', color: tokens.colorNeutralForeground3, flexShrink: 0 },
  subject: { flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: '15px', color: tokens.colorNeutralForeground1, fontFamily: 'inherit', padding: '8px 0' },
  atts: { display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '8px 16px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  att: { display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 4px 3px 10px', borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}`, fontSize: '13px' },
  spacer: { flex: 1 },
  drop: { outline: `2px dashed ${tokens.colorBrandStroke1}`, outlineOffset: '-6px' },
})

export const Compose = forwardRef<ComposeHandle, {
  init: ComposeInit; accounts: Account[]; onClose: (sent: boolean, queued?: QueuedSend) => void
  /** In ein eigenes Fenster auskoppeln (nur im Hauptfenster) */
  onPopOut?: () => void
  /** Schmale Spalte (Anhang-Vorschau): Knöpfe umbrechen */
  narrow?: boolean // [feature:attpreview]
  /** Meldet ungesicherte Aenderungen nach aussen (z. B. fuer Rueckfrage vor neuem Entwurf) */
  onDirty?: (dirty: boolean) => void
  /** Nach dem Speichern eines Entwurfs */
  onSaved?: () => void
  /** Platz im Menüband (Reiter „Nachricht“): Formatieren, Anfügen und Kennzeichnen stehen dann dort statt im Fenster */
  ribbonSlot?: HTMLElement | null
}>(function Compose({ init, accounts, onClose, onDirty, onSaved, onPopOut, ribbonSlot,
  narrow, // [feature:attpreview]
}, ref) {
  const s = useStyles()
  const { notify, fail } = useApp()
  const { prefs } = usePrefs()
  const font = { fontFamily: prefs.composeFont || 'Aptos, Calibri, "Segoe UI", Arial, sans-serif', fontSize: prefs.composeSize || '11pt' }
  const [account, setAccount] = useState(init.account)
  const [to, setTo] = useState(init.to)
  const [cc, setCc] = useState(init.cc)
  const [bcc, setBcc] = useState(init.bcc)
  const [showCc, setShowCc] = useState(init.cc.length > 0 || init.bcc.length > 0)
  const [subject, setSubject] = useState(init.subject)
  const [files, setFiles] = useState<File[]>(init.files ?? [])
  // Als Freigabelink statt in der Mail (Vorgaben unter Freigabelinks); grosse Dateien stehen von selbst darauf
  const [linked, setLinked] = useState<File[]>(() => linkedAtStart(init))
  // Aus der eigenen Dateiablage: der Server haengt sie an oder legt den Link an
  const [stored, setStored] = useState<StoredAttachment[]>(() => storedAtStart(init))
  // Auswahl aus Dateien oder Galerie: als Anhang, als Link oder als Bild in den Text
  const [pickStored, setPickStored] = useState<false | AttachAs>(false)
  const [pickGallery, setPickGallery] = useState<false | AttachAs>(false)
  const [pickDms, setPickDms] = useState(false)
  const linkInput = useRef<HTMLInputElement>(null)
  const [fwd, setFwd] = useState<Attachment[]>(init.forwardAttachments ?? [])
  const [asAttachment, setAsAttachment] = useState(init.forwardAsAttachment)
  const [important, setImportant] = useState(init.important ?? false)
  const [receipt, setReceipt] = useState(init.receipt ?? false)
  const pgp = usePgpSign(account, init.sign)
  const enc = usePgpEncrypt(pgp.available, [...to, ...cc], bcc.length > 0, init.encrypt)
  const [fromAlias, setFromAlias] = useState(init.fromAlias ?? false)
  // [feature:catchalldomains]
  // Absender als Alias (Catchall-Alias oder Alias eines verwalteten Postfachs), gewählt unter „Von“ mit Eintippen und Filtern
  const [catchFrom, setCatchFrom] = useState<string | undefined>(init.fromAlias && init.alias ? init.alias : undefined)
  // Mailserver hat den Alias als Absender abgelehnt: Rückfrage; resend: nach dem Wechsel aufs Postfach gleich noch einmal senden
  const [rejected, setRejected] = useState<SenderRejected | null>(null)
  const [resend, setResend] = useState(false)
  // [/feature:catchalldomains]
  // Als Alias nur aus dem Postfach, in dem die Mail ankam
  const aliasSender = init.alias && fromAlias && account === init.account ? init.alias : undefined
  const showCatchall = init.alias && account === init.account
  // [feature:catchalldomains]
  const fromAddr = featureOn('catchalldomains') ? catchFrom : aliasSender
  // [feature:catchalldomains:else]
  // const fromAddr = aliasSender
  // [/feature:catchalldomains]
  // Bisherige Absenderwahl (Dropdown der Konten, „Als Alias senden“); mit catchalldomains ersetzt durch „Von“ mit Eintippen
  // [feature:catchalldomains]
  const oldFrom = !featureOn('catchalldomains')
  // [feature:catchalldomains:else]
  // const oldFrom = true
  // [/feature:catchalldomains]
  const [busy, setBusy] = useState(false)
  const [draftUid, setDraftUid] = useState(init.draftUid)
  // Konto, in dem der Entwurf draftUid gerade liegt
  const [draftAccount, setDraftAccount] = useState(init.draftAccount ?? init.account)
  // Stand fuer die naechste Anfrage, ohne auf das Neuzeichnen zu warten
  const draftRef = useRef({ uid: init.draftUid, account: init.draftAccount ?? init.account })
  // Kennung des Entwurfs: schon beim ersten Speichern fest, damit auch zwei gleichzeitige Anfragen denselben Entwurf meinen
  // [feature:maildiscard]
  // Schon einmal als Entwurf gespeichert
  const savedOnce = useRef(init.draftUid != null)
  // [/feature:maildiscard]
  const draftId = useRef(init.draftId || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''))
  const [dirty, setDirtyState] = useState(init.dirty ?? false)
  // Zählt Änderungen: was während des Speicherns dazukommt, bleibt ungesichert
  const edits = useRef(0)
  const setDirty = (on: boolean) => { if (on) edits.current++; setDirtyState(on) }
  const sending = useRef(false)
  useEffect(() => { onDirty?.(dirty) }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty?.(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [dragging, setDragging] = useState(false)
  const editor = useRef<RichEditorHandle>(null)
  // [feature:mailsnippets]
  const snippetContext = () => { const a = accounts.find(x => x.id === account); return { to: to[0], me: a?.displayName || a?.name, lang: a?.language ?? undefined } }
  const snippetPopup = useSnippetShortcut(editor, () => setDirty(true), featureOn('mailsnippets'), snippetContext)
  // [/feature:mailsnippets]
  const fileInput = useRef<HTMLInputElement>(null)
  const initialHtml = useRef(init.html ? cleanForEditor(init.html) : '<div><br></div>' + sig(accounts.find(a => a.id === init.account) ?? defaultAccount(accounts)!))
  // [feature:mailsignatures]
  // Signatur passend zum Absender (Alias vor Domain vor Konto); wechselt mit „Von“, bis von Hand eine gewählt ist.
  // Ein geöffneter Entwurf behält seine Signatur, bis Absender oder Auswahl wechseln.
  const sigs = useSignatures()
  const [sigChoice, setSigChoice] = useState<SignatureChoice>({ kind: 'auto' })
  const [sigShown, setSigShown] = useState<string | null>(null)
  const sigStart = useRef(init.draftUid != null || !!init.dirty)
  useEffect(() => {
    if (!featureOn('mailsignatures') || !sigs) return
    const acc = accounts.find(a => a.id === account)
    const hit = sigChoice.kind === 'sig' ? sigs.find(x => x.id === sigChoice.id) ?? null
      : sigChoice.kind === 'auto' ? resolveSignature(sigs, account, fromAddr) : null
    setSigShown(sigChoice.kind === 'none' ? '' : hit?.name ?? (acc?.signature ? null : ''))
    if (sigStart.current) { sigStart.current = false; return }
    putSignature(editor.current?.area(), sigChoice.kind === 'none' ? '' : hit?.html ?? acc?.signature ?? '')
  }, [sigs, account, fromAddr, sigChoice]) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:mailsignatures]
  const rootRef = useRef<HTMLDivElement>(null)
  const inRibbon = !!ribbonSlot
  // Antworten (Empfänger schon gesetzt): Einfügemarke gleich in die erste Textzeile, vor Signatur und Zitat
  useEffect(() => {
    if (init.to.length === 0) return
    // Etwas verzögert: der Klick auf „Antworten“ gibt den Fokus sonst an seinen Knopf zurück
    const h = window.setTimeout(() => editor.current?.focusStart(), 150)
    return () => window.clearTimeout(h)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Formatknöpfe im Menüband nur, solange die Einfügemarke im Text steht (wie in Outlook)
  const [inText, setInText] = useState(false)
  useEffect(() => {
    const on = (e: FocusEvent) => {
      const el = e.target as Node | null
      if (!el) return
      if (editor.current?.area()?.contains(el)) setInText(true)
      else if (rootRef.current?.contains(el)) setInText(false)
    }
    document.addEventListener('focusin', on)
    return () => document.removeEventListener('focusin', on)
  }, [])

  const form = async (when?: { sendAt?: string; delaySeconds?: number }) => {
    // replyUid/forwardUid/draftUid gehoeren zum Ursprungskonto. Liegt der Entwurf schon in einem
    // anderen Konto (Absender gewechselt und gespeichert), zaehlt fuer draftUid dieses Konto;
    // die Bezuege auf die Ursprungsmail passen dann nicht mehr und bleiben weg.
    const { uid: draftUid, account: draftAccount } = draftRef.current
    const moved = draftUid != null && draftAccount !== init.account
    // Mit bekanntem Konto der Ursprungsmail gehen Bezug und Anhänge auch nach dem Wechsel des Postfachs mit - sonst fielen sie still weg
    // [feature:mailreplyatt]
    const dropOriginal = moved && !(featureOn('mailreplyatt') && !!init.originalAccount)
    // [feature:mailreplyatt:else]
    // const dropOriginal = moved
    // [/feature:mailreplyatt]
    // Namen eindeutig machen - der Server erkennt die Link-Anhaenge an ihnen
    const seen = new Set<string>()
    const names = files.map(file => {
      const dot = file.name.lastIndexOf('.')
      const base = dot > 0 ? file.name.slice(0, dot) : file.name, ext = dot > 0 ? file.name.slice(dot) : ''
      let n = file.name, k = 2
      while (seen.has(n)) n = `${base} (${k++})${ext}`
      seen.add(n)
      return n
    })
    const f = new FormData()
    f.append('json', JSON.stringify({
      sourceAccount: moved ? draftAccount : init.account,
      to: to.join(', '), cc: cc.join(', '), bcc: bcc.join(', '), subject,
      // Standardschrift mitschicken - sonst sieht der Empfaenger die Schrift seines Programms
      html: `<div style="font-family:${font.fontFamily.replace(/"/g, "'")};font-size:${font.fontSize}">${editor.current?.html() ?? ''}</div>`,
      inReplyTo: init.inReplyTo, references: init.references ?? [],
      replyTo: init.replyTo,
      replyFolder: dropOriginal ? undefined : init.replyFolder, replyUid: dropOriginal ? undefined : init.replyUid,
      forwardFolder: dropOriginal ? undefined : init.forwardFolder, forwardUid: dropOriginal ? undefined : init.forwardUid,
      forwardAttachments: dropOriginal ? [] : fwd.map(a => a.index),
      forwardAsAttachment: !dropOriginal && !!asAttachment,
      originalAccount: init.originalAccount, // [feature:mailreplyatt]
      draftUid, draftId: draftId.current, highPriority: important, readReceipt: receipt, from: fromAddr, sign: pgp.available ? pgp.sign : undefined, encrypt: enc.value,
      sendAt: when?.sendAt, delaySeconds: when?.delaySeconds,
      filePaths: stored.filter(x => !x.link).map(x => x.path), linkPaths: stored.filter(x => x.link).map(x => x.path),
      linkUploads: names.filter((_, i) => linked.includes(files[i])),
    }))
    // Große Anhänge vorab in Stücken (wie in der Dateiablage), nie als ein großer Rumpf
    const ids: string[] = []
    try {
      for (let i = 0; i < files.length; i++) {
        if (files[i].size > CHUNKED_FROM) ids.push(await uploadChunked(files[i], names[i]))
        else f.append('files', files[i], names[i])
      }
    } catch (e) { ids.forEach(id => dropUpload(id)); throw e }
    ids.forEach(id => f.append('upload', id))
    return { body: f, ids }
  }
  /** Entwurf oder Mail an den Server; nicht verbrauchte Upload-Sitzungen danach wegräumen. */
  const post = async (url: string, when?: { sendAt?: string; delaySeconds?: number }) => {
    const { body, ids } = await form(when)
    try { const r = await api.form(url, body); ids.forEach(uploadUsed); return r }
    catch (e) { ids.forEach(id => dropUpload(id)); throw e }
  }

  const send = async (at?: Date) => {
    // Sperre gegen mehrfaches Senden (Strg+Enter, Doppelklick)
    if (sending.current) return
    if (docCheck.current) { notify(t('Anhänge werden noch geprüft'), undefined, 'info'); return } // [feature:dmdoc]
    if (!to.length && !cc.length && !bcc.length) { notify(t('Kein Empfänger'), undefined, 'warning'); return }
    const wrong = [...to, ...cc, ...bcc].filter(badAddress)
    if (wrong.length) { notify(t('Nicht gesendet'), t('Diese Empfänger haben keine vollständige Mailadresse: {list}', { list: wrong.join(', ') }), 'warning'); return }
    if (enc.problem) { notify(t('Nicht gesendet'), enc.problem, 'warning'); return }
    if (!subject.trim() && !await askConfirm('', t('Ohne Betreff senden?'))) return
    const text = editor.current?.text() ?? ''
    if (/anhang|angehängt|anbei|attach|enclosed/i.test(text.split(/Von:|From:/)[0]) && files.length + fwd.length + stored.length === 0 && !(asAttachment && init.forwardUid)
        && !await askConfirm('', t('Im Text ist von einem Anhang die Rede, es ist aber keiner dabei. Trotzdem senden?'))) return
    sending.current = true
    setBusy(true)
    try {
      // Laufendes Speichern abwarten, damit der Server den richtigen Entwurf ersetzt
      if (inFlight.current) await inFlight.current.catch(() => undefined)
      const snapshot: ComposeInit = {
        ...init, account, to, cc, bcc, subject, html: editor.current?.html() ?? '',
        forwardAttachments: fwd, forwardAsAttachment: asAttachment, ...keepAttachments(files, linked, stored), important, receipt, sign: pgp.choice, encrypt: enc.value, draftUid: draftRef.current.uid, draftAccount: draftRef.current.account, draftId: draftId.current, dirty: true,
        ...(featureOn('catchalldomains') ? { alias: catchFrom, fromAlias: !!catchFrom } : {}), // [feature:catchalldomains]
      }
      const delay = at ? undefined : Math.max(0, Math.min(30, prefs.sendDelay ?? 10))
      const r = await post(`/api/mail/${account}/send`, { sendAt: at?.toISOString(), delaySeconds: delay })
      if (r?.queued && at) { notify(t('mail|Geplant'), t('Geht raus: {when}', { when: fmtLong(r.sendAt) })); onClose(true); return }
      if (r?.queued) { onClose(true, { id: r.queued, sendAt: r.sendAt, snapshot }); return }
      // Gesendet, aber z. B. die Kopie in "Gesendet" hat nicht geklappt
      if (r?.warning) notify(t('Gesendet – mit Hinweis'), r.warning, 'warning')
      else notify(t('Gesendet'))
      onClose(true)
    } catch (e) {
      // [feature:catchalldomains]
      const rej = senderRejectedOf(e)
      if (rej) { setRejected(rej); return }
      // [/feature:catchalldomains]
      fail(e)
    } finally { sending.current = false; setBusy(false) }
  }
  // [feature:catchalldomains]
  // „Mit <Postfach> senden“ (always: „Für diese Domain immer so“ - Antworten der Domain künftig aus dem Postfach)
  const sendAsAccount = async (always: boolean) => {
    const info = rejected
    setRejected(null)
    if (!info) return
    if (always) try { await api.post('/api/mail/aliases/reply-from', { domain: info.domain, account: info.account }) } catch (e) { fail(e); return }
    setCatchFrom(undefined); setDirty(true); setResend(true)
  }
  useEffect(() => { if (resend && !catchFrom) { setResend(false); send() } }, [resend, catchFrom]) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:catchalldomains]

  // Immer nur ein Speichern zugleich: sonst legt jedes Speichern ohne bekannte Entwurfs-UID einen eigenen Entwurf an
  const [saving, setSaving] = useState(false)
  const inFlight = useRef<Promise<void> | null>(null)
  const saveDraft = async () => {
    const target = account, before = edits.current
    const r = await post(`/api/mail/${target}/draft`)
    draftRef.current = { uid: r.uid ?? undefined, account: target }
    savedOnce.current = true // [feature:maildiscard]
    if (r.draftId) draftId.current = r.draftId
    setDraftUid(r.uid ?? undefined)
    setDraftAccount(target)
    if (edits.current === before) setDirty(false)
    onSaved?.()
  }
  const runSave = () => {
    if (!inFlight.current) {
      setSaving(true)
      inFlight.current = saveDraft().finally(() => { inFlight.current = null; setSaving(false) })
    }
    return inFlight.current
  }
  const save = async (quiet = false) => {
    if (inFlight.current) return
    try {
      await runSave()
      if (!quiet) notify(t('Entwurf gespeichert'))
    } catch (e) { if (!quiet) fail(e) }
  }
  // Immer die aktuelle save-Funktion, sonst speichert der Timer veraltete Felder
  const saveRef = useRef(save)
  saveRef.current = save

  // Alle zwei Minuten als Entwurf sichern, wenn sich etwas geaendert hat (auch nach einem gescheiterten Speichern wieder)
  useEffect(() => {
    if (!dirty || saving) return
    const t = setTimeout(() => saveRef.current(true), 120000)
    return () => clearTimeout(t)
  }, [dirty, saving])

  useImperativeHandle(ref, () => ({
    flush: async () => {
      if (!dirty || sending.current) return false
      try {
        // Ein laufendes Speichern kennt die letzten Änderungen evtl. noch nicht: danach noch einmal
        if (inFlight.current) await inFlight.current.catch(() => undefined)
        await runSave()
        return true
      } catch (e) { fail(e); return null }
    },
    snapshot: () => ({
      ...init, account, to, cc, bcc, subject, html: editor.current?.html() ?? '',
      forwardAttachments: fwd, forwardAsAttachment: asAttachment, ...keepAttachments(files, linked, stored), important, receipt, sign: pgp.choice, encrypt: enc.value, draftUid, draftAccount, draftId: draftId.current, dirty, fromAlias,
      ...(featureOn('catchalldomains') ? { alias: catchFrom, fromAlias: !!catchFrom } : {}), // [feature:catchalldomains]
    }),
    // [feature:attpreview]
    insertText: text => {
      toCursor()
      editor.current?.insertHtml(esc(text).replace(/\r?\n/g, '<br>'))
      setDirty(true)
    },
    insertImage: (name, url) => { inlineImages([{ path: name, name }], () => url, toCursor) },
    // [/feature:attpreview]
  }))

  // [feature:attpreview]
  // Letzte Markierung im Text merken: wer in der Anhang-Vorschau etwas markiert, verliert sie im Schreibfeld
  const lastRange = useRef<Range | null>(null)
  useEffect(() => {
    const h = () => {
      const area = editor.current?.area(), sel = window.getSelection()
      if (area && sel?.rangeCount && area.contains(sel.getRangeAt(0).commonAncestorContainer)) lastRange.current = sel.getRangeAt(0).cloneRange()
    }
    document.addEventListener('selectionchange', h)
    return () => document.removeEventListener('selectionchange', h)
  }, [])
  const toCursor = () => {
    const area = editor.current?.area(), range = lastRange.current
    if (!area) return
    if (!range || !area.contains(range.commonAncestorContainer)) { editor.current?.focusStart(); return }
    area.focus({ preventScroll: true })
    const sel = window.getSelection()
    sel?.removeAllRanges(); sel?.addRange(range)
  }
  // [/feature:attpreview]

  // Seite verlassen oder neu laden mit ungesicherten Aenderungen: der Browser fragt nach
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // [feature:maildiscard]
  // Verwerfen: nach Rückfrage den gespeicherten Entwurf löschen und schließen
  const discard = async () => {
    const saved = draftRef.current.uid != null || savedOnce.current
    if ((saved || dirty) && !await askConfirm('', saved ? t('Entwurf verwerfen? Der gespeicherte Entwurf wird endgültig gelöscht.') : t('Verwerfen? Ungesicherte Änderungen gehen verloren.'))) return
    if (inFlight.current) await inFlight.current.catch(() => undefined)
    const { uid, account: acc } = draftRef.current
    if (saved) {
      try { await api.post(`/api/mail/${acc}/draft/discard`, { draftUid: uid ?? null, draftId: draftId.current ?? null }) } catch (e) { fail(e); return }
    }
    setDirty(false)
    onClose(false)
  }
  // [/feature:maildiscard]
  const close = async () => {
    if (dirty && !await askConfirm('', t('Verwerfen? Ungesicherte Änderungen gehen verloren.'))) return
    onClose(false)
  }

  // Bilder aus Galerie oder Dateien in den Text: verkleinert (lange Seite 1600 px) und als Teil der Mail eingebettet
  const inlineImages = async (items: { path: string; name: string }[], url: (i: { path: string; name: string }) => string, before?: () => void) => {
    for (const i of items) {
      try {
        const r = await fetch(url(i), { credentials: 'same-origin' })
        const blob = await r.blob()
        if (!r.ok || !blob.type.startsWith('image/')) { notify(t('„{name}“ ist kein Bild.', { name: i.name }), undefined, 'warning'); continue }
        // Als JPEG einbetten: Vorschaubilder kommen als WebP, das manche Mailprogramme (Outlook am PC) nicht anzeigen
        const bmp = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
        canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale))
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
        const src = canvas.toDataURL('image/jpeg', 0.85)
        before?.()
        editor.current?.insertHtml(`<img src="${src}" alt="${esc(i.name)}" style="max-width:100%">`)
      } catch (e) { fail(e) }
    }
    setDirty(true)
  }

  // [feature:dmdoc]
  /** Dokumente mit internen Spalten: vor dem Anfügen fragen, ob sie ohne diese Spalten mitgehen. null: abgebrochen */
  const checkDocs = async (list: File[]): Promise<File[] | null> => {
    if (!featureOn('dmdoc') || !list.some(f => isDoc(f.name))) return list
    try { return await (await import('../office/doc/outgoing')).outgoingFiles(list) } catch (e) { fail(e); return null }
  }
  const addFiles = (list: FileList | null) => { if (list) void checkDocs(Array.from(list)).then(x => x && putFiles(x)) }
  const addLinked = (list: FileList | null) => { if (list) void checkDocs(Array.from(list)).then(x => { if (x) { setFiles(f => [...f, ...x]); setLinked(l => [...l, ...x]); setDirty(true) } }) }
  /** Aus der Ablage: Ohne interne Spalten gehen Dokumente als fertige Dateien mit, alles andere hängt der Server an */
  const addStored = async (items: FileItem[], as: AttachAs) => {
    let rest = items
    if (featureOn('dmdoc') && items.some(i => isDoc(i.name))) try {
      const copies = await (await import('../office/doc/outgoing')).outgoing(items.filter(i => isDoc(i.name)).map(i => i.path))
      if (!copies) return
      rest = items.filter(i => !copies.some(c => c.path === i.path))
      const added = copies.map(c => c.file)
      setFiles(f => [...f, ...added])
      setLinked(l => [...l, ...added.filter(f => as === 'link' || f.size >= LINK_FROM)])
    } catch (e) { fail(e); return }
    setStored(l => [...l, ...rest.filter(i => !l.some(x => x.path === i.path)).map(i => ({ path: i.path, name: i.name, size: i.size, link: as === 'link' || i.size >= LINK_FROM }))])
    setDirty(true)
  }
  const docCheck = useRef<Promise<void> | null>(null)
  // Weiterleiten: Dokumente mit internen Spalten in den Anhängen der Mail, vor dem ersten Schreiben gefragt
  useEffect(() => {
    const { forwardFolder: folder, forwardUid: uid, forwardAttachments: list = [], forwardInside: inside = [] } = init
    if (!featureOn('dmdoc') || !folder || uid === undefined || ![...list, ...inside].some(a => isDoc(a.name))) return
    let live = true
    const url = (index: number) => attUrlOf({ account: init.originalAccount ?? init.account, folder, uid }, index)
    docCheck.current = (async () => {
      const { outgoingAttachments, internalAttachments } = await import('../office/doc/outgoing')
      if (inside.length) {
        const names = await internalAttachments(inside, url)
        if (names && live) notify(t('Enthält interne Spalten'), t('In der weitergeleiteten Mail gibt es Dokumente mit internen Spalten: {name}. Empfänger können diese Spalten sehen. Einzeln weitergeleitet, können die Dokumente ohne sie mitgehen.', { name: names }), 'warning')
        return
      }
      const made = await outgoingAttachments(list, url)
      if (!live) return
      // Abgebrochen: die Dokumente bleiben vorerst draußen, mitgehen kann nur, was entschieden ist
      const gone = new Set(made ? made.map(x => x.index) : list.filter(a => isDoc(a.name)).map(a => a.index))
      if (gone.size) { setFwd(l => l.filter(a => !gone.has(a.index))); setDirty(true) }
      if (made?.length) setFiles(f => [...f, ...made.map(x => x.file)])
    })().catch(fail).finally(() => { docCheck.current = null })
    return () => { live = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const putFiles = (added: File[]) => {
  // [feature:dmdoc:else]
  // const addFiles = (list: FileList | null) => {
  //   if (!list) return
  //   const added = Array.from(list)
  // [/feature:dmdoc]
    setFiles(f => [...f, ...added])
    setLinked(l => [...l, ...added.filter(f => f.size >= LINK_FROM)])
    setDirty(true)
  }

  // Was als Link geht, zaehlt nicht zur Groesse der Mail
  const total = files.filter(f => !linked.includes(f)).reduce((n, f) => n + f.size, 0) + fwd.reduce((n, a) => n + a.size, 0)
    + stored.filter(x => !x.link).reduce((n, x) => n + x.size, 0)
  // Rechtsklick auf einen Anhang des Entwurfs
  const attMenu = useContextMenu<() => void>()
  const attContext = (remove: () => void) => featureOn('pimmenus') ? (e: React.MouseEvent) => attMenu.open(e, remove) : undefined
  const linkToggle = (on: boolean, flip: () => void) => (
    <Tooltip content={on ? t('Wird als Link gesendet – klicken für Anhang') : t('Wird angehängt – klicken für Link')} relationship="label">
      <Button size="small" appearance={on ? 'primary' : 'transparent'} icon={on ? <Link16Regular /> : <Attach16Regular />} onClick={flip} />
    </Tooltip>
  )

  return (
    <div ref={rootRef} className={`${s.root} ${dragging ? s.drop : ''}`}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files) } }}
      onKeyDown={e => { if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); send() } }}>
      <div className={s.bar}
        style={narrow ? { flexWrap: 'wrap' } : undefined} // [feature:attpreview]
      >
        <Button appearance="primary" icon={busy ? <Spinner size="tiny" /> : <Send20Regular />} disabled={busy} onClick={() => send()}>{t('Senden')}</Button>
        <SendLaterMenu onPick={when => send(when)} trigger={<MenuButton icon={<Clock20Regular />} disabled={busy}>{t('Später senden')}</MenuButton>} />
        {!inRibbon && <><Menu>
          <MenuTrigger disableButtonEnhancement><Button icon={<Attach20Regular />}>{t('Anfügen')}</Button></MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<Desktop20Regular />} onClick={() => fileInput.current?.click()}>{t('Vom Computer')}</MenuItem>
              <MenuItem icon={<ImageMultiple20Regular />} onClick={() => setPickGallery('attach')}>{t('Aus der dmOffice-Galerie')}</MenuItem>
              {featureOn('filearea') && <MenuItem icon={<Cloud20Regular />} onClick={() => setPickStored('attach')}>{t('Aus den dmOffice-Dateien')}</MenuItem>}
              {featureOn('maildms') && featureOn('dms') && <MenuItem icon={<DocumentBulletList20Regular />} onClick={() => setPickDms(true)}>{t('Aus dem DMS')}</MenuItem>}
            </MenuList>
          </MenuPopover>
        </Menu>
        <Button icon={<Save20Regular />} disabled={saving} onClick={() => save()}>{t('Entwurf')}</Button>
        <Tooltip content={t('Wichtigkeit: hoch')} relationship="label">
          <Button appearance={important ? 'primary' : 'subtle'} icon={<Important20Regular />} onClick={() => setImportant(v => !v)} />
        </Tooltip>
        <Checkbox label={t('Lesebestätigung')} checked={receipt} onChange={(_, d) => setReceipt(!!d.checked)} />
        {enc.shown && <PgpEncryptButton state={enc} onChange={v => { enc.set(v); setDirty(true) }} />}
        {pgp.available && <PgpSignButton sign={pgp.sign} onChange={pgp.setSign} />}</>}
        <div className={s.spacer} />
        <Text size={200} className={s.desktopOnly} style={{ color: tokens.colorNeutralForeground3 }}>{t('Strg+Enter sendet')}</Text>
        {onPopOut && (
          <Tooltip content={t('In eigenem Fenster öffnen')} relationship="label">
            <Button appearance="subtle" className={s.desktopOnly} icon={<WindowNew20Regular />} onClick={onPopOut} />
          </Tooltip>
        )}
        <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={close} aria-label={t('Schließen')} />
      </div>
      <input ref={fileInput} type="file" multiple hidden onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
      {/* [feature:catchalldomains] */}
      {featureOn('catchalldomains') && <div className={s.field}>
        <span className={s.label}>{t('Von')}</span>
        <SenderPicker accounts={accounts} value={{ account, alias: catchFrom }}
          onChange={v => { if (v.account !== account) setAccount(v.account); setCatchFrom(v.alias); setDirty(true) }} />
      </div>}
      {rejected && <SenderRejectedDialog info={rejected} onAccount={sendAsAccount} onClose={() => setRejected(null)} />}
      {/* [/feature:catchalldomains] */}
      {/* [feature:mailsignatures] */}
      {featureOn('mailsignatures') && sigs && sigs.length > 0 && <div className={s.field}>
        <span className={s.label}>{t('Signatur')}</span>
        <SignaturePicker list={sigs} current={sigShown} onPick={c => { setSigChoice(c); setDirty(true) }} />
      </div>}
      {/* [/feature:mailsignatures] */}
      {accounts.length > 1 && oldFrom && (
        <div className={s.field}>
          <span className={s.label}>{t('Von')}</span>
          <Dropdown aria-label={t('Von')} value={(() => { const a = accounts.find(x => x.id === account); return a ? `${a.displayName || a.name} <${a.email}>` : '' })()}
            selectedOptions={[account]} onOptionSelect={(_, d) => { if (d.optionValue && d.optionValue !== account) { setAccount(d.optionValue); setDirty(true) } }} appearance="underline" style={{ minWidth: 'min(320px, 60vw)' }}>
            {accounts.map(a => <Option key={a.id} value={a.id}>{`${a.displayName || a.name} <${a.email}>`}</Option>)}
          </Dropdown>
        </div>
      )}
      {showCatchall && oldFrom && (
        <div className={s.field}>
          <span className={s.label} />
          <Checkbox checked={fromAlias} onChange={(_, d) => { setFromAlias(!!d.checked); setDirty(true) }}
            label={t('Als {a} senden', { a: init.alias ?? '' })} />
        </div>
      )}
      <div className={s.field}>
        <span className={s.label}>{t('An')}</span>
        <AddressInput fieldName={t('An')} value={to} onChange={v => { setTo(v); setDirty(true) }} autoFocus={to.length === 0} />
        {!showCc && <Link onClick={() => setShowCc(true)}>Cc/Bcc</Link>}
      </div>
      {showCc && (
        <>
          <div className={s.field}><span className={s.label}>Cc</span><AddressInput fieldName="Cc" value={cc} onChange={v => { setCc(v); setDirty(true) }} /></div>
          <div className={s.field}><span className={s.label}>Bcc</span><AddressInput fieldName="Bcc" value={bcc} onChange={v => { setBcc(v); setDirty(true) }} /></div>
        </>
      )}
      <div className={s.field}>
        <input className={s.subject} placeholder={t('Betreff')} value={subject} onChange={e => { setSubject(e.target.value); setDirty(true) }}
          // Tab springt in den Text, nicht durch die Formatleiste (wie in Outlook)
          onKeyDown={e => { if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); editor.current?.focus() } }} />
      </div>
      {(files.length > 0 || stored.length > 0 || fwd.length > 0 || !!asAttachment) && (
        <div className={s.atts}>
          {attMenu.ctx && <ContextMenu at={attMenu.ctx.at} onClose={attMenu.close}>
            <MenuItem icon={<Dismiss20Regular />} onClick={() => { const remove = attMenu.ctx!.data; attMenu.close(); remove(); setDirty(true) }}>{t('Entfernen')}</MenuItem>
          </ContextMenu>}
          {asAttachment && (
            <span className={s.att} onContextMenu={attContext(() => setAsAttachment(undefined))}>✉ {asAttachment}
              <Button size="small" appearance="transparent" icon={<Dismiss16Regular />} onClick={() => { setAsAttachment(undefined); setDirty(true) }} />
            </span>
          )}
          {fwd.map(a => (
            <span key={'f' + a.index} className={s.att} onContextMenu={attContext(() => setFwd(x => x.filter(y => y.index !== a.index)))}>{a.name} <Text size={200}>({fmtSize(a.size)})</Text>
              <Button size="small" appearance="transparent" icon={<Dismiss16Regular />} onClick={() => { setFwd(x => x.filter(y => y.index !== a.index)); setDirty(true) }} />
            </span>
          ))}
          {files.map((f, i) => (
            <span key={i} className={s.att} onContextMenu={attContext(() => { setFiles(x => x.filter(y => y !== f)); setLinked(l => l.filter(x => x !== f)) })}>{f.name} <Text size={200}>({fmtSize(f.size)})</Text>
              {linkToggle(linked.includes(f), () => { setLinked(l => l.includes(f) ? l.filter(x => x !== f) : [...l, f]); setDirty(true) })}
              <Button size="small" appearance="transparent" icon={<Dismiss16Regular />} onClick={() => { setFiles(x => x.filter((_, j) => j !== i)); setLinked(l => l.filter(x => x !== f)); setDirty(true) }} />
            </span>
          ))}
          {stored.map(x => (
            <span key={'s' + x.path} className={s.att} onContextMenu={attContext(() => setStored(l => l.filter(y => y.path !== x.path)))}>☁ {x.name} <Text size={200}>({fmtSize(x.size)})</Text>
              {!x.path.startsWith('ext:') && !x.path.startsWith('dms:') && linkToggle(x.link, () => { setStored(l => l.map(y => y.path === x.path ? { ...y, link: !y.link } : y)); setDirty(true) })}
              <Button size="small" appearance="transparent" icon={<Dismiss16Regular />} onClick={() => { setStored(l => l.filter(y => y.path !== x.path)); setDirty(true) }} />
            </span>
          ))}
          <Text size={200} style={{ alignSelf: 'center', color: total > 20e6 ? tokens.colorPaletteRedForeground1 : tokens.colorNeutralForeground3 }}>
            {total > 20e6
              ? t('zusammen {size} – viele Server nehmen nur bis 20 MB an', { size: fmtSize(total) })
              : t('zusammen {size}', { size: fmtSize(total) })}
          </Text>
        </div>
      )}
      {pickStored && <StoredFilesDialog action={pickStored === 'inline' ? t('Einfügen ({n})') : pickStored === 'link' ? t('Als Link ({n})') : undefined} onClose={() => setPickStored(false)} onPick={items => {
        const as = pickStored
        setPickStored(false)
        if (as === 'inline') { inlineImages(items, i => ownSource.thumb(i as FileItem, 1600)); return }
        // [feature:dmdoc]
        void addStored(items as FileItem[], as)
        // [feature:dmdoc:else]
        // setStored(l => [...l, ...items.filter(i => !l.some(x => x.path === i.path)).map(i => ({ path: i.path, name: i.name, size: i.size, link: as === 'link' || i.size >= LINK_FROM }))])
        // setDirty(true)
        // [/feature:dmdoc]
      }} />}
      {/* Fotos aus der Galerie: hängt der Server an, auch aus Galerie-Ordnern („ext:“ - die nie als Link, sie liegen nicht in der Ablage) */}
      {pickDms && <DmsAttachDialog onClose={() => setPickDms(false)} onPick={items => {
        setPickDms(false)
        setStored(l => [...l, ...items.filter(i => !l.some(x => x.path === i.path)).map(i => ({ ...i, link: false }))])
        setDirty(true)
      }} />}
      {pickGallery && <PickPhotoDialog title={t('Aus der dmOffice-Galerie')} onClose={() => setPickGallery(false)} onPickMany={items => {
        const as = pickGallery
        setPickGallery(false)
        if (as === 'inline') { inlineImages(items, i => gallerySource.thumb(i as FileItem, 1600)); return }
        // Fotos aus Galerie-Ordnern liegen nicht in der Ablage: nie als Link
        if (as === 'link' && items.some(i => i.path.startsWith('ext:'))) notify(t('Fotos aus externen Galerie-Ordnern gehen als Anhang mit, ein Link ist für sie nicht möglich.'), undefined, 'warning')
        setStored(l => [...l, ...items.filter(i => !l.some(x => x.path === i.path)).map(i => ({ path: i.path, name: i.name, size: i.size, link: !i.path.startsWith('ext:') && (as === 'link' || i.size >= LINK_FROM) }))])
        setDirty(true)
      }} />}
      {/* [feature:dmdoc] */}
      <input ref={linkInput} type="file" multiple hidden onChange={e => { addLinked(e.target.files); e.target.value = '' }} />
      {/* [feature:dmdoc:else] */}
      {/* <input ref={linkInput} type="file" multiple hidden onChange={e => { const l = e.target.files; if (l) { const added = Array.from(l); setFiles(f => [...f, ...added]); setLinked(x => [...x, ...added]); setDirty(true) } e.target.value = '' }} /> */}
      {/* [/feature:dmdoc] */}
      <RichEditor ref={editor} initial={initialHtml.current} onChange={() => {
        setDirty(true)
      }} areaStyle={font} toolbar={!inRibbon}
        lang={accounts.find(x => x.id === account)?.language === 'en' ? 'en' : 'de'} />
      <PgpReplyWarning from={init.quotedEncryptedFrom} recipients={[...to, ...cc, ...bcc]} />
      <PgpEncryptStatus state={enc} />
      {snippetPopup} {/* [feature:mailsnippets] */}
      {ribbonSlot && createPortal(<MessageRibbon editor={editor} active={inText} onChange={() => setDirty(true)}
        {...{ snippetContext }} // [feature:mailsnippets]
        aiSource={init.replyFolder && init.replyUid ? { account: init.account, folder: init.replyFolder, uid: init.replyUid } : undefined} // [feature:mailaireply]
        onAttach={(from: AttachSource, as: AttachAs) => {
          if (from === 'computer') { if (as === 'inline') editor.current?.pickImage(); else (as === 'link' ? linkInput : fileInput).current?.click() }
          else if (from === 'gallery') setPickGallery(as)
          else if (from === 'dms') setPickDms(true)
          else setPickStored(as)
        }}
        onSignature={(() => { const a = accounts.find(x => x.id === account); return a?.signature ? () => editor.current?.insertHtml(sig(a)) : undefined })()}
        important={important} onImportant={v => { setImportant(v); setDirty(true) }}
        receipt={receipt} onReceipt={v => { setReceipt(v); setDirty(true) }}
        pgp={pgp.available ? { sign: pgp.sign, onChange: pgp.setSign } : undefined}
        encrypt={enc.shown ? { on: enc.on, onChange: v => { enc.set(v); setDirty(true) } } : undefined}
        options={<>
        </>}
        onSave={() => save()}
        onDiscard={featureOn('maildiscard') ? discard : undefined} // [feature:maildiscard]
      />, ribbonSlot)}
    </div>
  )
})
