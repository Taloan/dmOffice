import { DmsAttachmentButton, DmsAttachmentMenuItem, DmsFiledHint } from '../dms/MailToDms'
import { HouseholdAttachmentButton, HouseholdAttachmentMenuItem } from '../household/ToHousehold' // [feature:household]
import {
  Avatar, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Link, MessageBar, MessageBarBody, Spinner, Text, Tooltip, makeStyles, tokens,
  Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Slider,
} from '@fluentui/react-components'
import {
  Attach16Regular, ArrowDownload16Regular, LockClosed16Regular,
  ShieldError20Regular, MailMultiple20Regular, ImageOff20Regular, ChevronDown20Regular, Eye20Regular, ZoomIn16Regular, ZoomOut16Regular, Open20Regular, ArrowDownload20Regular, Open16Regular, SaveArrowRight20Regular, SaveMultiple20Regular,
} from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { Addr, addrFull, api, featureOn, fmtSize, MailItem, Message, q } from '../api'
import { asLightMail } from './lightMail'
import { clearAll, peek, remember } from './messageCache'
// [feature:fraudshare]
import { REPORTED, fraudText, useFraudOn } from './fraud' // [feature:fraudshare]
import { FraudBox } from './FraudBox' // [feature:fraudbox]
// [/feature:fraudshare]
import { useApp } from '../App'
import { CategoryChips } from './Categories'
import { AliasHint } from './CatchallFolders'
import { InviteCard } from './InviteCard'
import { PhishBar, phishWarns } from './PhishBar'
import { checkTrust, TrustCheck } from './TrustOffer'
import { PgpBarView, usePgpSignature } from './Pgp'
import { CheckArea } from './CheckArea'
import { SpamWhy } from './SpamWhy'
import { SmartCard } from './SmartCard'
import { fmtLong } from '../shell/hooks'
import { useIsDark } from '../theme'
import { usePrefs } from '../prefs'
import { t } from '../i18n'
import { Viewer } from '../files/Viewer'
import { Item, Source, viewKind } from '../files/common'
import { OfficeEditor, officeMode, useOffice } from '../files/Office'
import { AttachHead, AttachRow } from './AttachSave'
import { attItem, pdfNoticeSeen, rememberPdfNotice, shownAtts, useAttActions } from './AttActions'
import { askConfirm, ContextMenu, useContextMenu } from '../shell/context'
import { AttChips } from './AttChips' // [feature:attpreview]
import { darkTextOnly, darkTextStyle, withoutImportantColor } from './darkText' // [feature:maildarktext]
import { SenderKey, senderKeyOn } from './SenderKey'
import { inPopup, pimMenus, useSenderMenu } from './SenderMenu'
import { useBodyMenu } from './BodyMenu'
import { PANE_EDGE, PaneNotice } from './PaneNotice'
import type { At } from '../shell/context'
import { cancelExpiry, ExpiryIcon, expiryOf, expiryText, useExpiries } from './ExpiryMenu'

const useStyles = makeStyles({
  root: { flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground2 },
  head: { padding: `16px ${PANE_EDGE} 12px`, display: 'flex', flexDirection: 'column', gap: '10px' },
  meta2: { display: 'flex', flexDirection: 'column', gap: '8px', paddingBottom: '4px' },
  subject: { fontSize: '20px', fontWeight: 600, lineHeight: '26px', wordBreak: 'break-word' },
  sender: { display: 'flex', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' },
  meta: { flex: 1, minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '2px', overflowWrap: 'anywhere' },
  who: { borderRadius: tokens.borderRadiusSmall, ':hover': { textDecorationLine: 'underline' } },
  small: { fontSize: '12px', color: tokens.colorNeutralForeground3, wordBreak: 'break-word' },
  atts: { display: 'flex', flexWrap: 'wrap', gap: '8px', padding: `0 ${PANE_EDGE} 8px` },
  att: {
    display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', borderRadius: tokens.borderRadiusXLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`, maxWidth: '260px', color: tokens.colorNeutralForeground1, textDecoration: 'none',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  attName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '13px' },
  // Der Inhalt der Mail auf eigener Flaeche - klar getrennt von Kopf, Hinweisen und Anhaengen
  frameWrap: {
    margin: `0 ${PANE_EDGE} 16px`, padding: '16px 20px', flexGrow: 1, flexShrink: 0, borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke2}`, boxShadow: tokens.shadow4,
  },
  frame: { width: '100%', border: 'none', minHeight: '200px', display: 'block', backgroundColor: 'transparent' },
  muted: { color: tokens.colorNeutralForeground3 },
  hint: { margin: `0 ${PANE_EDGE} 8px`, flexShrink: 0 },
})

/** Einstellung „Als gelesen markieren“ (Sekunden; 0 = sofort, -1 = nie), einmal geholt; nach dem Speichern neu (Ereignis dmoffice:mailsettings) */
let readDelay: Promise<number> | null = null
let knownDelay: number | null = null
export function markReadDelay(): Promise<number> {
  const p: Promise<number> = readDelay ?? api.get('/api/settings/').then(r => {
    const d: number = typeof r?.markReadDelay === 'number' ? r.markReadDelay : 2
    knownDelay = d
    return d
  }).catch(() => { readDelay = null; return 2 })
  readDelay = p
  return p
}
window.addEventListener('dmoffice:mailsettings', () => { readDelay = null; knownDelay = null; markReadDelay() })

interface Props {
  item: MailItem
  onLoaded: (m: Message) => void
  /** Als gelesen markieren (nach der eingestellten Wartezeit): die Liste zeigt es sofort, die Anfrage läuft im Hintergrund.
   *  Ohne: hier selbst an den Server schicken (eigenes Fenster). */
  onMarkSeen?: (item: MailItem) => void
  /** Nachfassen-Leiste: „Antworten“ */
  onReply: (all: boolean) => void
  // [feature:mailreplyatt]
  /** „Mit Anhängen antworten“ im Rechtsklick-Menü des Mailtexts; ohne fehlt der Eintrag */
  onReplyAttachments?: () => void
  // [/feature:mailreplyatt]
  /** Klick in den Mailtext (eigener Rahmen) */
  onTouch?: () => void // [feature:mailconvactions]
  onAct: (what: any) => void
  /** „Kein Betrug“: Angebot „Diesem Absender immer vertrauen?“ erscheint über der Mailliste, nicht im Lesebereich (er würde den Text verschieben). */
  onTrustOffer?: (check: TrustCheck, onTrusted: () => void) => void
  /** Klick auf einen Kategorie-Badge nimmt die Kategorie von der Mail (wie in der Liste). */
  onRemoveCategory?: (key: string) => void
  /** Menü auf Absender und Empfängern (Kennung pimmenus): „Neue E-Mail“ und „E-Mails von …“; ohne fehlen die Einträge */
  onWriteTo?: (address: string, name?: string | null) => void
  onSenderMails?: (address: string) => void
  /** Rechtsklick auf freie Stellen des Mailtexts: das Menü der Mailliste; ohne eine kurze Auswahl */
  onMailMenu?: (at: At) => void
  /** Dunkelmodus: Mail umgefärbt (Vorgabe) oder in Original-Farben; umgeschaltet im Menüband (Ansicht). */
  invert?: boolean
  /** In der Unterhaltung: eine Karte unter anderen - ohne eigene Bildlaufleiste (Kennung mailthreads) */
  embedded?: boolean // [feature:mailthreads]
  // [feature:attpreview]
  /** Anhang in der Vorschau öffnen (Anhang links, Mail rechts) */
  onPreview?: (message: Message, index: number) => void
  /** Diese Ansicht ist die Mailspalte der Vorschau; Wert: der dort gezeigte Anhang */
  previewIndex?: number
  // [/feature:attpreview]
}

export function ReadingPane({ item, onLoaded, onMarkSeen, onReply, onAct, onTrustOffer, onRemoveCategory, invert = true, onWriteTo, onSenderMails,
  onMailMenu,
  onReplyAttachments, // [feature:mailreplyatt]
  onTouch, // [feature:mailconvactions]
  embedded, // [feature:mailthreads]
  onPreview, previewIndex, // [feature:attpreview]
}: Props) {
  const s = useStyles()
  const { fail, notify } = useApp()
  // Mailspalte der Anhang-Vorschau: nur Kopf, Warnungen, Anhänge zum Wechseln und Text
  // [feature:attpreview]
  const column = previewIndex != null
  /** Lässt sich der Anhang in der Vorschau öffnen? */
  const previewable = (it: Parameters<typeof viewKind>[0]) => !!(featureOn('attpreview') && onPreview && viewKind(it))
  // [feature:attpreview:else]
  // const column = false
  // const previewable = (_: Parameters<typeof viewKind>[0]) => false
  // [/feature:attpreview]
  const onMarkSeenRef = useRef(onMarkSeen); onMarkSeenRef.current = onMarkSeen
  const expiry = expiryOf(useExpiries(), item)
  const [unsubDone, setUnsubDone] = useState(false)
  // „Kein Betrug“ an der Phishing-Warnung: Angebot, den Absender als sicher einzutragen; danach verschwindet die Warnung
  const [safeDone, setSafeDone] = useState(false)
  const itemKey = `${item.account}/${item.folder}/${item.uid}`
  const keyNow = useRef(itemKey); keyNow.current = itemKey
  // Andere Mail: wieder oben anfangen (der Bereich bleibt derselbe und behielt sonst die Scrollposition der vorigen)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => { setSafeDone(false); rootRef.current?.scrollTo(0, 0) }, [item.account, item.folder, item.uid])
  // Anhänge in dmOffice ansehen: Bilder, PDF, Audio, Video, Text im Betrachter, Office-Dateien im Office-Server
  const [viewing, setViewing] = useState<{ items: Item[]; index: number } | null>(null)
  // PDFs können Schadcode enthalten: erst nach Rückfrage ansehen
  const [askPdf, setAskPdf] = useState<{ index: number; name: string; tab?: boolean } | null>(null)
  const [spamWhy, setSpamWhy] = useState(false)
  const fraudOn = useFraudOn() // [feature:fraudshare]
  const [officeAtt, setOfficeAtt] = useState<{ index: number; name: string } | null>(null)
  const office = useOffice()
  // Newsletter abmelden: One-Click oder Mail erledigt der Server, sonst den Link im Browser oeffnen
  const unsubscribe = async () => {
    if (!message) return
    // Nicht still abmelden: ein Klick kann eine Mail vom eigenen Konto ausloesen. Erst nachfragen.
    if (!await askConfirm('', t('Vom Newsletter abmelden? Dabei wird ggf. eine Abmeldung an den Absender gesendet.'))) return
    try {
      const r = await api.post(`/api/mail/${encodeURIComponent(message.account)}/unsubscribe`, { folder: message.folder, uid: message.uid })
      if (r.done) { setUnsubDone(true); notify(t('Vom Newsletter abgemeldet'), r.how === 'mail' ? t('Die Abmelde-Mail ist verschickt.') : undefined) }
      else if (r.url) window.open(r.url, '_blank', 'noopener,noreferrer')
    } catch (e) { fail(e) }
  }
  const dark = useIsDark()
  const { prefs, update } = usePrefs()
  // Zoom nur für den Mailtext (wie Outlook unten rechts); früher „Textgröße“ als Vorgabe
  const zoomPct = prefs.readZoom ?? (prefs.textSize === 'small' ? 90 : prefs.textSize === 'large' ? 115 : 100)
  const setZoom = (z: number) => update({ readZoom: Math.max(50, Math.min(250, Math.round(z / 10) * 10)) })
  const applyZoom = () => {
    const el = frame.current?.contentDocument?.documentElement
    if (el) { el.style.zoom = String(zoomPct / 100); fit() }
  }
  useEffect(() => { applyZoom() }, [zoomPct]) // eslint-disable-line react-hooks/exhaustive-deps
  // Zoom, mit dem der Mailtext zuerst gezeichnet wird; späteres Ändern geht über applyZoom, ohne den Rahmen neu zu laden
  const drawn = useRef({ doc: '', zoom: 100 })
  const [message, setMessage] = useState<Message | null>(null)
  useEffect(() => setUnsubDone(false), [message?.account, message?.folder, message?.uid])
  const [images, setImages] = useState(false)
  const [showAllTo, setShowAllTo] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const pim = pimMenus()
  const pgp = usePgpSignature(message)
  const who = useSenderMenu({ onWriteTo, onSenderMails, canPlan: !inPopup() })
  const fromTarget = (from: Addr) => ({ ...from, junk: featureOn('junklock') && !!message?.junk,
  })
  const body = useBodyMenu({
    frame, subject: message?.subject ?? '', junk: featureOn('junklock') && !!message?.junk, canPlan: !inPopup(),
    onAddress: who.openAt, onMailMenu, onReply, onPrint: () => printMail(), onDelete: () => onAct('delete'),
    onTouch, // [feature:mailconvactions]
    // Nur bei echten Anhängen (ohne eingebettete Bilder)
    onReplyAttachments: featureOn('mailreplyatt') && message?.attachments.some(a => !a.inline) ? onReplyAttachments : undefined, // [feature:mailreplyatt]
  })

  /** Drucken: Kopf (Betreff, Von, An, Cc, Datum, Anhänge) nur für den Ausdruck vor den Inhalt setzen, danach wieder weg. */
  const printMail = () => {
    const win = frame.current?.contentWindow, d = frame.current?.contentDocument
    if (!win || !d?.body || !message) return
    const esc = (v: string) => v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
    const row = (k: string, v: string) => v ? `<tr><td style="padding:1px 12px 1px 0;color:#555;vertical-align:top">${esc(k)}</td><td>${esc(v)}</td></tr>` : ''
    const head = d.createElement('div')
    head.style.cssText = 'font:13px Segoe UI,Arial,sans-serif;color:#000;background:#fff;border-bottom:1px solid #999;padding-bottom:8px;margin-bottom:12px'
    head.innerHTML = `<div style="font-size:17px;font-weight:600;margin-bottom:6px">${esc(message.subject || t('(ohne Betreff)'))}</div><table style="border-collapse:collapse">`
      + row(t('Von'), message.from ? addrFull(message.from) : '')
      + row(t('An'), message.to.map(addrFull).join(', '))
      + row(t('Cc'), message.cc.map(addrFull).join(', '))
      + row(t('Datum'), fmtLong(message.date))
      + row(t('Anhänge'), message.attachments.map(a => a.name).join(', '))
      + '</table>'
    d.body.insertBefore(head, d.body.firstChild)
    const done = () => { head.remove(); win.removeEventListener('afterprint', done) }
    win.addEventListener('afterprint', done)
    win.focus(); win.print()
    setTimeout(done, 60000)
  }
  // Menüband (Mehr → Drucken) druckt die angezeigte Mail
  useEffect(() => {
    if (column) return
    // In einer Unterhaltung sind mehrere Mails offen: nur die genannte druckt
    const h = (e: Event) => { const id = (e as CustomEvent<number | undefined>).detail; if (id == null || id === item.id) printMail() }
    window.addEventListener('dm-mail-print', h)
    return () => window.removeEventListener('dm-mail-print', h)
  })

  useEffect(() => { setImages(false); setShowAllTo(false) }, [item.id])

  useEffect(() => {
    let alive = true
    const url = `/api/mail/${item.account}/message?` + q({ folder: item.folder, uid: item.uid, images, markSeen: false })
    let loaded: Message | null = null
    // Schon vorgeladen (ohne entfernte Bilder): sofort zeigen
    const early = images ? null : peek(item)
    if (early) { loaded = early; setMessage(early); onLoaded(early) }
    else {
      setMessage(null)
      api.get<Message>(url).then(m => {
        if (!alive) return
        loaded = m
        if (!images) remember(item, m)
        setMessage(m)
        onLoaded(m)
      }).catch(e => alive && fail(e))
    }
    // Gelesen nach der eingestellten Wartezeit (Vorgabe 2 s, wie in Outlook - wer nur durchblättert, lässt sie ungelesen), sofort oder nie
    let t: ReturnType<typeof setTimeout> | undefined
    const mark = () => {
      if (!alive) return
      if (onMarkSeenRef.current) {
        onMarkSeenRef.current(item)
        if (loaded) { remember(item, { ...loaded, seen: true }); onLoaded({ ...loaded, seen: true }) }
        return
      }
      api.post(`/api/mail/${item.account}/flags`, { folder: item.folder, uids: [item.uid], seen: true })
        .then(() => { if (loaded) remember(item, { ...loaded, seen: true }); if (alive && loaded) onLoaded({ ...loaded, seen: true }) })
        .catch(() => {})
    }
    if (!item.seen) {
      const start = (d: number) => { if (d === 0) mark(); else if (d > 0) t = setTimeout(mark, d * 1000) }
      // Schon bekannt: ohne Umweg über ein Promise (sonst ein Bild später)
      if (knownDelay != null) start(knownDelay)
      else markReadDelay().then(start)
    }
    return () => { alive = false; if (t) clearTimeout(t) }
  }, [item.id, images]) // eslint-disable-line react-hooks/exhaustive-deps

  // [feature:fraudshare]
  // Gemeldet und hier geblieben (Junk-Ordner, „Als vertrauenswürdig einstufen“ im Posteingang): Hinweise mit dem neuen Stand zeigen
  useEffect(() => {
    let alive = true
    const h = (e: Event) => {
      const m = (e as CustomEvent<{ account: string; folder: string; uid: number }>).detail
      if (m.account !== item.account || m.folder !== item.folder || m.uid !== item.uid) return
      api.get<Message>(`/api/mail/${item.account}/message?` + q({ folder: item.folder, uid: item.uid, images, markSeen: false })).then(now => {
        if (!alive) return
        if (!images) remember(item, now)
        setMessage(now); onLoaded(now)
      }).catch(() => { /* inzwischen verschoben */ })
    }
    window.addEventListener(REPORTED, h)
    return () => { alive = false; window.removeEventListener(REPORTED, h) }
  }, [item.id, images]) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:fraudshare]

  // Hoehe des iframes an den Inhalt anpassen (gleiche Herkunft, keine Skripte darin)
  const fit = () => {
    const doc = frame.current?.contentDocument
    // Während das iframe neu lädt, gibt es noch kein documentElement
    if (!doc?.documentElement || !frame.current) return
    // Manche Mails setzen html/body auf 100 % Höhe mit eigenem Rollen (etwa Versandmeldungen) - dann wäre der Rahmen nur so hoch
    // wie vorher und die Mail rollte darin; direkt am Element und mit !important, damit es auch gegen !important der Mail gilt
    const root = doc.documentElement, body = doc.body
    for (const el of [root, body]) {
      if (!el) continue
      el.style.setProperty('height', 'auto', 'important')
      el.style.setProperty('min-height', '0', 'important')
      el.style.setProperty('max-height', 'none', 'important')
      el.style.setProperty('overflow', 'visible', 'important')
    }
    frame.current.style.height = Math.max(200, root.scrollHeight + 4, (body?.scrollHeight ?? 0) + 4) + 'px'
  }

  // Bilder dieses Absenders oder dieser Domain immer laden (Einstellungen -> Junk-E-Mail)
  const trust = async (entry: string) => {
    try { await api.post('/api/settings/trusted-images', { entry }); clearAll(); setImages(true) } catch (e) { fail(e) }
  }

  // Rechtsklick auf einen Anhang (Kennung ctxall): dieselben Aktionen wie Klick und Knöpfe
  const attMenu = useContextMenu<{ index: number; name: string; size: number; mime: string }>()
  // Hooks der Anhänge vor dem frühen Return, sonst ändert sich ihre Zahl, sobald die Mail geladen ist
  const { attCfg, attUrl, download, canSaveAs, saveAs, saveAtt, picker, attInfo, setAttInfo } = useAttActions(item, message ? shownAtts(message) : [])
  const [noMore, setNoMore] = useState(false)
  if (!message) return <Spinner style={{ margin: 'auto' }} />

  // Reine Text-Mails (Kennung mailplain): im Dunkeln nativ hell auf dunkel statt invertiert - invertierte Schrift wirkt deutlich dünner -
  // und mit begrenzter Zeilenlänge wie in gängigen Mailprogrammen
  // Ohne eigene Farben gestaltete HTML-Mails (nur Absätze, Fett, Listen …) gelten wie reine Text-Mails - auch sie werden nicht invertiert
  const checks = featureOn('mailtrackers')
  const plain = featureOn('mailplain') && (!!message.plain || !/(?:color\s*:|background|bgcolor|<font[^>]*color|<style)/i.test(message.html))
  const plainWidth = prefs.plainWidth ?? 110
  const plainStyle = plain
    ? (plainWidth > 0 ? `body{max-width:${plainWidth}ch}` : '') + (dark && invert ? '@media screen{html{color-scheme:dark;background:transparent}body{background:transparent;color:#e6e6e6}a{color:#6cb8f6}}' : '')
    : ''
  // [feature:maildarktext]
  const darkText = featureOn('maildarktext') && dark && invert && !plain && darkTextOnly(message.html)
  // [/feature:maildarktext]
  const darkStyle = dark && invert && !plain
    // invertiert, ohne eigenen Hintergrund: durch den durchsichtigen Rahmen scheint die Fläche der Oberfläche (mit ihrem Farbstich), kein neutrales Grau
    // (gleiches Farbschema wie die Oberfläche, sonst malt der Browser den Rahmen weiß; Links ohne eigene Farbe wie im hellen Schema)
    // Nur am Bildschirm: gedruckt wird immer mit den Farben der Mail, unabhängig vom Design der Oberfläche
    // Bilder zurückdrehen nur am äußersten Element: ein Bild in einem Element mit Hintergrundbild würde sonst doppelt zurückgedreht (wieder invertiert)
    ? '@media screen{html{color-scheme:dark;filter:invert(1) hue-rotate(180deg);background:transparent}body{background:transparent}:where(a){color:#0b5cad}:is(img,video,[style*="background-image"]):not(:is(img,video,[style*="background-image"]) *){filter:invert(1) hue-rotate(180deg)}}'
    : ''
  const html = asLightMail(message.html)
  // Karten gehören zur angezeigten Mail, nicht zur eben angeklickten Zeile
  const cardKey = `${message.account}/${message.folder}/${message.uid}`
  let doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank">
<style>body{margin:0;font-family:'Segoe UI',Calibri,Arial,sans-serif;font-size:14px;line-height:1.45;color:#242424;background:#fff;word-wrap:break-word;overflow-wrap:anywhere}
img{max-width:100%;height:auto}pre{white-space:pre-wrap}blockquote{margin-left:8px;padding-left:10px;border-left:3px solid #ccc}
img[data-remote-src]{display:inline-block;min-width:16px;min-height:16px;background:#f3f3f3}${darkStyle}${plainStyle}</style></head><body>${html}</body></html>`
  // [feature:maildarktext]
  // Nur dunkle Schrift (Kennung maildarktext): nicht invertieren, sondern helle Schrift auf dunklem Grund
  if (darkText) doc = doc.replace(darkStyle, darkTextStyle).replace(html, () => withoutImportantColor(html))
  // [/feature:maildarktext]
  // Gleich in der eingestellten Größe: Erst nach dem Laden gesetzt, sprang der Text sichtbar von 100 % auf den Zoom
  if (drawn.current.doc !== doc) drawn.current = { doc, zoom: zoomPct }
  doc = doc.replace('<html>', `<html style="zoom:${drawn.current.zoom / 100}">`)

  // [feature:fraudbox]
  /** Kasten „andere dmOffice-Benutzer“: Er nennt die Zahl und trägt die Knöpfe, die übrigen Hinweise dann nicht mehr */
  const box = featureOn('fraudbox') && fraudOn ? message.fraudBox : null
  // [/feature:fraudbox]
  /** Hinweise der Betrugswarnung */
  const phish = message.phish
    ?.filter(f => !box || f.kind !== 'fraudshare') // [feature:fraudbox]
  // [feature:fraudshare]
  // Zahl der Meldungen einmal: in der Betrugswarnung, sonst beim unsicheren Spamfilter bzw. in der Leiste im Junk-Ordner
  const reported = message.fraud &&
    !box && // [feature:fraudbox]
    !(message.phish?.some(f => f.kind === 'fraudshare') && !safeDone) ? ' ' + fraudText(message.fraud) : ''
  // [/feature:fraudshare]
  const recipients = [...message.to, ...message.cc]
  /** „An: …“ mit anklickbaren Empfängern, Wortlaut wie ohne Menü */
  const recipientLine = (list: typeof recipients) => {
    const [before, after = ''] = t('An: {recipients}', { recipients: '\u0001' }).split('\u0001')
    return <>{before}{list.map((a, i) => <span key={i}>{i > 0 && '; '}<span className={s.who} {...who.props({ ...a, recipient: true, junk: junkLock })}>{addrFull(a)}</span></span>)}{after}</>
  }
  // Der Kalenderteil einer Einladung steckt in der Karte - nicht noch einmal als "Teil 1" zeigen; echte .ics-Dateien bleiben
  /** Hinweis „Der Spamfilter ist unsicher“ */
  const spamUnsure = !message.junk && message.spam != null && message.spam >= 0.2 && message.spam < 0.9
  const junkLock = featureOn('junklock') && !!message.junk // [feature:junklock]
  const shownAttachments = shownAtts(message)
  type Att = (typeof shownAttachments)[number]
  // Zum Blättern im Betrachter: alles Ansehbare außer PDFs (die nur einzeln nach Rückfrage)
  const viewable = shownAttachments.filter(a => { const k = viewKind(attItem(a)); return k != null && k !== 'pdf' })
  const attSource: Source = {
    download: (i, inline) => attUrl(Number(i.path.slice(4)), !inline),
    thumb: i => attUrl(Number(i.path.slice(4)), false),
  }
  // Im Tab nur, was der Server zum Ansehen ausliefert (Bild, PDF, Audio, Video; kein SVG, kein Text) - alles andere käme als Download,
  // und das neue Fenster bliebe in der installierten App (PWA) leer
  const inTab = (it: Item) => ['image', 'pdf', 'audio', 'video'].includes(viewKind(it) ?? '') && !it.name.toLowerCase().endsWith('.svg')
  // In neuem Browser-Tab öffnen: dort zeigt der Browser PDFs, Bilder, Audio und Video mit seinem eigenen Betrachter (Suchen, Drucken, Speichern)
  const openTab = (a: Att) => {
    const it = attItem(a)
    if (!inTab(it)) { download(a); return }
    if (viewKind(it) === 'pdf' && !(attOn && pdfNoticeSeen())) setAskPdf({ index: a.index, name: a.name, tab: true })
    else window.open(attUrl(a.index, false), '_blank', 'noopener')
  }
  // Anhänge speichern (Kennung attsave)
  const attOn = featureOn('attsave')
  /** Anhang ansehen: in der Vorschau, sonst im Betrachter von dmOffice. */
  const view = (a: Att, all = false) => {
    // [feature:attpreview]
    if (featureOn('attpreview') && onPreview) { onPreview(message, a.index); return }
    // [/feature:attpreview]
    if (all) setViewing({ items: viewable.map(attItem), index: viewable.findIndex(v => v.index === a.index) })
    else setViewing({ items: [attItem(a)], index: 0 })
  }
  const openAtt = (a: Att) => {
    const it = attItem(a)
    // PDFs im Betrachter von dmOffice (Seiten als Bilder, mit Herunterladen und „In neuem Tab öffnen“); mit attsave nach einem
    // einmaligen Hinweis, sonst nach der Rückfrage. Ein neues Fenster bot in Vivaldi nur einen Download an.
    if (attOn && viewKind(it) === 'pdf' && pdfNoticeSeen()) { view(a); return }
    if (viewKind(it) === 'pdf') setAskPdf({ index: a.index, name: a.name })
    else if (viewKind(it)) view(a, true)
    else if (officeMode(it, office)) setOfficeAtt({ index: a.index, name: a.name })
    else download(a)
  }

  return (
    <div className={s.root} ref={rootRef}
      style={embedded ? { flex: 'none', overflowY: 'visible', backgroundColor: 'transparent' } : undefined} // [feature:mailthreads]
    >
      <div className={s.head}>
        {/* Prüfbereich rechts neben dem Betreff (mailtrackers): Signatur, Tracker-Schutz, DMS als Symbole statt Leisten */}
        {checks && !column ? <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <div className={s.subject} style={{ flex: 1, minWidth: 0 }}>{message.subject || t('(ohne Betreff)')}</div>
          <CheckArea message={message} pgp={senderKeyOn() ? undefined : pgp} />
        </div> : <div className={s.subject}>{message.subject || t('(ohne Betreff)')}</div>}
        {item.keywords?.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><CategoryChips keywords={item.keywords} onRemove={onRemoveCategory} /></div>}
        <div className={s.sender}>
          {pim && message.from
            ? <Avatar name={message.from.name || message.from.address} size={40} color="colorful" {...who.props(fromTarget(message.from))} aria-label={addrFull(message.from)} />
            : <Avatar name={message.from?.name || message.from?.address} size={40} color="colorful" />}
          <div className={s.meta}>
            <Text weight="semibold">{message.from && <SenderKey message={message} state={pgp} />}{message.from ? pim ? <span className={s.who} {...who.props(fromTarget(message.from))}>{addrFull(message.from)}</span> : addrFull(message.from) : t('(ohne Absender)')}</Text>
            <span className={s.small}>
              {pim ? recipientLine(showAllTo ? recipients : recipients.slice(0, 4))
                : t('An: {recipients}', { recipients: (showAllTo ? recipients : recipients.slice(0, 4)).map(addrFull).join('; ') })}
              {!showAllTo && recipients.length > 4 && <> <Link inline onClick={() => setShowAllTo(true)}>{t('+{n} weitere', { n: recipients.length - 4 })}</Link></>}
            </span>
            {message.alias && <AliasHint className={s.small} address={message.alias} state={message.aliasState} sender={message.from?.name} />}
            <span className={s.small}>{fmtLong(message.date)}</span>
          </div>
        </div>
      </div>

      {box && <FraudBox box={box} onAct={onAct} />} {/* [feature:fraudbox] */}
      {/* Nachfassen: fester Platz ganz oben; die Angabe kommt mit der Zeile der Liste, verschiebt also nichts nachträglich */}
      {expiry && !column && (
        <PaneNotice intent={expiry.kind === 'destroy' ? 'warning' : 'info'} icon={<ExpiryIcon />} actions={
          <Button size="small" onClick={() => cancelExpiry([item]).then(() => notify(t('Entfernen nach Zeit zurückgenommen'))).catch(fail)}>{t('mail|Zurücknehmen')}</Button>}>
          {expiryText(expiry)}
        </PaneNotice>
      )}
      {/* Phishing-Verdacht: Absenderpruefung, Linktext gegen Linkziel, aehnliche Domains, erstmaliger Absender */}
      {(message.encrypted === 'nokey' || message.encrypted === 'error') && (
        <PaneNotice intent="warning">{message.encrypted === 'nokey'
            ? t('Diese E-Mail ist verschlüsselt. In dmOffice ist kein passender privater Schlüssel hinterlegt.')
            : t('Diese E-Mail ist verschlüsselt und lässt sich nicht entschlüsseln. Sie ist beschädigt oder nicht gegen Veränderung geschützt.')}</PaneNotice>
      )}
      {message.pgp && !checks && !senderKeyOn() && <PgpBarView message={message} state={pgp} />}
      {phish && !safeDone && <PhishBar found={phish}
        // [feature:fraudshare]
        fraud={message.fraud}
        onPhishing={message.junk
          || box // [feature:fraudbox]
          ? undefined : () => onAct('report-phishing')}
        // [/feature:fraudshare]
        onJunk={message.junk
          || fraudOn && spamUnsure // [feature:fraudshare]
          || box // [feature:fraudbox]
          ? undefined : () => onAct('junk')}
        onSafe={message.junk || !featureOn('phishtrust') || !onTrustOffer
          || box // [feature:fraudbox]
          ? undefined : async () => {
          if (fraudOn) { onAct('report-good'); return } // [feature:fraudshare]
          const k = itemKey
          const done = () => { if (keyNow.current === k) setSafeDone(true) }
          try {
            // Die Warnung bleibt für diese Mail dauerhaft ausgeblendet; danach ggf. Angebot, den Absender als sicher einzutragen
            await api.post(`/api/mail/${encodeURIComponent(item.account)}/notphish`, { folder: item.folder, uid: item.uid })
            const c = await checkTrust(item.account, item.folder, item.uid)
            done()
            if (c.addressListed || (c.domainListed && !c.freemail)) notify(t('„{entry}“ ist bereits ein sicherer Absender.', { entry: c.addressListed ? c.address : '@' + c.domain }))
            else if (!c.verified) notify(t('Die Warnung wird für diese Mail nicht mehr angezeigt.'), t('Als sicherer Absender lassen sich nur Absender mit bestätigter Herkunft eintragen.'))
            else onTrustOffer(c, done)
          } catch (e) { fail(e) }
        }} />}
      {message.junk && (
        // Wie Outlook: in Junk keine Bilder und keine Links - erst "Kein Junk" gibt die Mail frei
        <PaneNotice intent="error" icon={<ShieldError20Regular />} actions={
          !box && // [feature:fraudbox]
          <Button size="small" onClick={() => onAct(
            fraudOn ? 'report-good' : // [feature:fraudshare]
            'notjunk')}>{t('Kein Junk')}</Button>}>
          {/* [feature:fraudbox] */}
          {box ? junkLock
            ? t('Junk-E-Mail: Bilder, Links und Anhänge sind gesperrt, ebenso Antworten, Weiterleiten und das Übernehmen in andere Bereiche.')
            : t('Junk-E-Mail: Bilder und Links sind gesperrt.') : null}
          {/* [/feature:fraudbox] */}
          {
            box ? null : // [feature:fraudbox]
            junkLock
            ? t('Junk-E-Mail: Bilder, Links und Anhänge sind gesperrt, ebenso Antworten, Weiterleiten und das Übernehmen in andere Bereiche. Mit „Kein Junk“ wird die Mail freigegeben.')
            : t('Junk-E-Mail: Bilder und Links sind gesperrt. Zum Freigeben die Mail als „Kein Junk“ in den Posteingang verschieben.')}
          {reported} {/* [feature:fraudshare] */}
        </PaneNotice>
      )}
      {spamUnsure && (
        <PaneNotice intent="warning" icon={<ShieldError20Regular />} actions={
          !box && // [feature:fraudbox]
          <>
          <Button size="small" onClick={() => {
            if (fraudOn) { onAct('report-good'); return } // [feature:fraudshare]
            onAct('notjunk'); setMessage(m => m && { ...m, spam: 0 })
          }}>{t('Kein Junk')}</Button>
          {fraudOn && (!phish?.length || safeDone) && <Button size="small" onClick={() => onAct('report-phishing')}>{t('Phishing melden')}</Button>} {/* [feature:fraudshare] */}
          <Button size="small" onClick={() => onAct('junk')}>{t('Junk')}</Button>
        </>}>
          {t('Der Spamfilter ist unsicher ({p} %).', { p: Math.round((message.spam ?? 0) * 100) })}
          {reported} {/* [feature:fraudshare] */}
          {' '}<Link onClick={() => setSpamWhy(true)}>{t('Warum?')}</Link>
        </PaneNotice>
      )}
      {message.unsubscribe && !message.junk && !column && (
        <PaneNotice intent={unsubDone ? 'success' : 'info'} icon={unsubDone ? undefined : <MailMultiple20Regular />}
          actions={!unsubDone && <Button size="small" onClick={unsubscribe}>{t('Vom Newsletter abmelden')}</Button>}>
          {unsubDone ? t('Vom Newsletter abgemeldet') : t('Diese Mail kommt von einer Verteilerliste.')}
        </PaneNotice>
      )}
      {message.hasRemoteImages && !message.imagesAllowed && !message.junk && (
        // Die Begruendung steht im Tooltip statt als langer Satz
        <PaneNotice icon={<ImageOff20Regular />} actions={
          <Menu positioning="below-end">
            <MenuTrigger disableButtonEnhancement><Button size="small" icon={<ChevronDown20Regular />} iconPosition="after">{t('Bilder anzeigen')}</Button></MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem onClick={() => setImages(true)}>{t('Nur diesmal')}</MenuItem>
                {message.from && <MenuItem onClick={() => trust(message.from!.address)}>{t('Immer für {who}', { who: message.from.address })}</MenuItem>}
                {message.from?.address.includes('@') && <MenuItem onClick={() => trust('@' + message.from!.address.split('@')[1])}>{t('Immer für {who}', { who: '@' + message.from.address.split('@')[1] })}</MenuItem>}
              </MenuList>
            </MenuPopover>
          </Menu>}>
          <Tooltip content={t('Bilder aus dem Internet wurden blockiert – sie verraten dem Absender, dass die Mail gelesen wurde.')} relationship="description">
            <span>{t('Externe Bilder blockiert')}</span>
          </Tooltip>
        </PaneNotice>
      )}
      {message.textOnly && (
        <PaneNotice>{t('Diese Mail ist zu umfangreich aufgebaut. Angezeigt wird nur ihr Text, ohne Bilder und Links.')}</PaneNotice>
      )}
      {!message.cached && (
        <PaneNotice>{t('Vom Server geladen – zu groß für die Datenbank, oder der Sync ist noch nicht so weit.')}</PaneNotice>
      )}

      {/* Lieferung oder Buchung (Paket, Flug, Hotel ...) */}
      {!junkLock && !column && <SmartCard key={cardKey} message={message} />}
      {/* Einladung (text/calendar): Zusagen / Mit Vorbehalt / Absagen */}
      {!junkLock && !column && message.attachments.some(a => /calendar|ics/i.test(a.mime) || /\.ics$/i.test(a.name)) && <InviteCard key={cardKey} message={message} />}
      {!checks && !column && <DmsFiledHint account={item.account} messageId={message.messageId} className={s.hint} />}
      {/* Junk: Anhänge nur mit Namen und Größe, ohne Öffnen, Herunterladen und Ablegen */}
      {/* [feature:junklock] */}
      {shownAttachments.length > 0 && junkLock && (
        <div className={s.atts}>
          {shownAttachments.map(a => (
            <div key={a.index} className={s.att} style={{ cursor: 'default', opacity: 0.7 }} title={t('Anhänge von Junk-Mails sind gesperrt.')}>
              <LockClosed16Regular />
              <div style={{ minWidth: 0 }}>
                <div className={s.attName}>{a.name}</div>
                <div className={s.small}>{fmtSize(a.size)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {/* [/feature:junklock] */}
      {/* [feature:attpreview] */}
      {column && shownAttachments.length > 0 && !junkLock && (
        <AttChips attachments={shownAttachments} current={previewIndex!} onPick={openAtt} onContext={pim ? (e, a) => attMenu.open(e, a) : undefined} />
      )}
      {/* [/feature:attpreview] */}
      {shownAttachments.length > 0 && attOn && !junkLock && !column && (
        // Ohne nowrap richtete sich die Breite nach dem längsten Namen, die Knöpfe lägen außerhalb des Lesebereichs
        <div className={s.atts} style={{ flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' }}>
          <AttachHead count={shownAttachments.length} onAll={() => saveAtt(shownAttachments.map(a => a.index))} info={attInfo} onClose={() => setAttInfo(null)} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {shownAttachments.map(a => {
              const it = attItem(a)
              const invText = null
              return <AttachRow key={a.index} name={a.name} target={attCfg.attachSaveTarget}
                sub={<>{fmtSize(a.size)}{invText}</>}
                onOpen={() => openAtt(a)} onSave={() => saveAtt([a.index])} onSaveOther={() => saveAtt([a.index], attCfg.attachSaveTarget === 'ablage' ? 'browser' : 'ablage')}
                onSaveAs={canSaveAs ? () => saveAs(a) : undefined} onOpenTab={viewKind(it) ? () => openTab(a) : undefined}
                onPreview={previewable(it) ? () => openAtt(a) : undefined} // [feature:attpreview]
                onContext={featureOn('ctxall') ? e => attMenu.open(e, a) : undefined}
                extra={<><DmsAttachmentMenuItem mail={item} index={a.index} name={a.name} onDone={() => {}} />
                  {/* [feature:household] */}
                  <HouseholdAttachmentMenuItem mail={item} index={a.index} />
                  {/* [/feature:household] */}
                </>} />
            })}
          </div>
        </div>
      )}
      {shownAttachments.length > 0 && !attOn && !junkLock && !column && (
        <div className={s.atts}>
          {shownAttachments.map(a => {
            const it = attItem(a)
            const how = viewKind(it) ? 'view' : officeMode(it, office) ? 'office' : 'download'
            return (
              <div key={a.index} className={s.att} role="button" tabIndex={0} onClick={() => openAtt(a)} onKeyDown={e => { if (e.key === 'Enter') openAtt(a) }}
                onContextMenu={featureOn('ctxall') ? e => attMenu.open(e, a) : undefined}
                title={how === 'download' ? t('{name} – herunterladen', { name: a.name }) : t('{name} – ansehen', { name: a.name })}>
                <Attach16Regular />
                <div style={{ minWidth: 0 }}>
                  <div className={s.attName}>{a.name}</div>
                  <div className={s.small}>{fmtSize(a.size)}</div>
                </div>
                {inTab(it) && <a href={attUrl(a.index, false)} target="_blank" rel="noopener" onClick={e => { e.stopPropagation(); if (viewKind(it) === 'pdf') { e.preventDefault(); openTab(a) } }}
                  title={t('In neuem Tab öffnen')} aria-label={t('{name} – in neuem Tab öffnen', { name: a.name })} style={{ display: 'inline-flex', color: 'inherit' }}>
                  <Open16Regular />
                </a>}
                <a href={attUrl(a.index)} download={a.name} onClick={e => { e.stopPropagation(); notify(t('„{name}“ ist im Download-Ordner gespeichert.', { name: a.name })) }}
                  title={t('Herunterladen')} aria-label={t('{name} – herunterladen', { name: a.name })} style={{ display: 'inline-flex', color: 'inherit' }}>
                  <ArrowDownload16Regular />
                </a>
                <DmsAttachmentButton mail={item} index={a.index} name={a.name} />
                {/* [feature:household] */}
                <HouseholdAttachmentButton mail={item} index={a.index} />
                {/* [/feature:household] */}
              </div>
            )
          })}
        </div>
      )}

      {picker}
      {who.node}
      {body.node}
      {attMenu.ctx && (() => {
        const a = attMenu.ctx.data, it = attItem(a as Att)
        return (
          <ContextMenu at={attMenu.ctx.at} onClose={attMenu.close}>
            <MenuItem icon={previewable(it) ? <Eye20Regular /> : <Open20Regular />} onClick={() => { attMenu.close(); openAtt(a as Att) }}>
              {previewable(it) ? t('Vorschau') : viewKind(it) || officeMode(it, office) ? t('Öffnen') : t('Herunterladen')}</MenuItem>
            {viewKind(it) && <MenuItem icon={<Open20Regular />} onClick={() => { attMenu.close(); openTab(a as Att) }}>{t('In neuem Tab öffnen')}</MenuItem>}
            {(viewKind(it) || officeMode(it, office)) && <MenuItem icon={<ArrowDownload20Regular />} onClick={() => { attMenu.close(); download(a) }}>{t('Herunterladen')}</MenuItem>}
            {canSaveAs && <MenuItem icon={<SaveArrowRight20Regular />} onClick={() => { attMenu.close(); saveAs(a) }}>{t('Speichern unter …')}</MenuItem>}
            {pim && attOn && shownAttachments.length > 1 && <MenuItem icon={<SaveMultiple20Regular />} onClick={() => { attMenu.close(); saveAtt(shownAttachments.map(x => x.index)) }}>{t('Alle speichern')}</MenuItem>}
            <DmsAttachmentMenuItem mail={item} index={a.index} name={a.name} onDone={attMenu.close} />
            {/* [feature:household] */}
            <HouseholdAttachmentMenuItem mail={item} index={a.index} onDone={attMenu.close} />
            {/* [/feature:household] */}
          </ContextMenu>
        )
      })()}
      {viewing && viewing.items[viewing.index] && <Viewer items={viewing.items} index={viewing.index} source={attSource} onIndex={i => setViewing({ ...viewing, index: i })}
        onClose={() => setViewing(null)} onDownload={i => download({ index: Number(i.path.slice(4)), name: i.name })} />}
      {spamWhy && <SpamWhy item={item} onClose={() => setSpamWhy(false)} />}
      {askPdf && attOn && <Dialog open onOpenChange={(_, d) => { if (!d.open) setAskPdf(null) }}>
        <DialogSurface style={{ maxWidth: 440 }}>
          <DialogBody>
            <DialogTitle>{t('PDF aus einer Mail öffnen?')}</DialogTitle>
            <DialogContent>
              {((message.phish && phishWarns(message.phish)) || (message.spam != null && message.spam >= 0.2)) && <MessageBar intent="error" style={{ marginBottom: 8 }}><MessageBarBody>
                {t('Diese Mail ist verdächtig. Öffne den Anhang besser nicht.')}</MessageBarBody></MessageBar>}
              <div>{t('PDFs können Schadcode enthalten. Öffne „{name}“ nur, wenn du den Absender kennst und den Anhang erwartet hast.', { name: askPdf.name })}</div>
              <Checkbox style={{ marginTop: 8 }} label={t('Diesen Hinweis nicht mehr anzeigen')} checked={noMore} onChange={(_, d) => setNoMore(!!d.checked)} />
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => {
                const a = askPdf; setAskPdf(null); if (noMore) rememberPdfNotice()
                if (a.tab) window.open(attUrl(a.index, false), '_blank', 'noopener')
                else view(shownAttachments.find(x => x.index === a.index)!)
              }}>{t('Öffnen')}</Button>
              <Button onClick={() => setAskPdf(null)}>{t('Abbrechen')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>}
      {askPdf && !attOn && <Dialog open onOpenChange={(_, d) => { if (!d.open) setAskPdf(null) }}>
        <DialogSurface style={{ maxWidth: 460 }}>
          <DialogBody>
            <DialogTitle>{t('PDF aus einer Mail öffnen?')}</DialogTitle>
            <DialogContent>
              {((message.phish && phishWarns(message.phish)) || (message.spam != null && message.spam >= 0.2)) && <MessageBar intent="error" style={{ marginBottom: 8 }}><MessageBarBody>
                {t('Diese Mail ist verdächtig. Öffne den Anhang besser nicht.')}</MessageBarBody></MessageBar>}
              {t('PDFs können Schadcode enthalten. Öffne „{name}“ nur, wenn du den Absender kennst und den Anhang erwartet hast.', { name: askPdf.name })}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => {
                const a = askPdf; setAskPdf(null)
                if (a.tab) window.open(attUrl(a.index, false), '_blank', 'noopener')
                else view(shownAttachments.find(x => x.index === a.index)!)
              }}>{askPdf.tab ? t('In neuem Tab öffnen') : t('Ansehen')}</Button>
              {!askPdf.tab && <Button onClick={() => { const a = askPdf; setAskPdf(null); window.open(attUrl(a.index, false), '_blank', 'noopener') }}>{t('In neuem Tab öffnen')}</Button>}
              {canSaveAs && <Button onClick={() => { const a = askPdf; setAskPdf(null); saveAs(a) }}>{t('Speichern unter …')}</Button>}
              <Button onClick={() => { const a = askPdf; setAskPdf(null); download(a) }}>{t('Herunterladen')}</Button>
              <Button appearance="subtle" onClick={() => setAskPdf(null)}>{t('Abbrechen')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>}
      {officeAtt && <OfficeEditor name={officeAtt.name} onClose={() => setOfficeAtt(null)}
        open={() => api.post<{ path: string }>(`/api/mail/${item.account}/part/office`, { folder: item.folder, uid: item.uid, index: officeAtt.index })
          .then(r => api.post('/api/office/open', { path: r.path, view: true }))} />}
      <div className={s.frameWrap} onPointerEnter={body.attach}>
        <iframe ref={frame} className={s.frame} title={t('mail|Inhalt')} srcDoc={doc} onLoad={() => { applyZoom(); body.attach(); fit(); setTimeout(fit, 300); setTimeout(fit, 1500) }}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals" />
      </div>
      {/* Zoom des Mailtexts, unten rechts, bleibt beim Rollen stehen */}
      {!column && <div style={{ position: 'sticky', bottom: 0, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 2, padding: '2px 8px', marginTop: 'auto',
        backgroundColor: tokens.colorNeutralBackground2, borderTop: `1px solid ${tokens.colorNeutralStroke2}`, flexShrink: 0 }}>
        <Button size="small" appearance="subtle" icon={<ZoomOut16Regular />} aria-label={t('Verkleinern')} disabled={zoomPct <= 50} onClick={() => setZoom(zoomPct - 10)} />
        <Slider size="small" min={50} max={250} step={10} value={zoomPct} style={{ width: 140 }} aria-label={t('Zoom des Mailtexts')} onChange={(_, d) => setZoom(d.value)} />
        <Button size="small" appearance="subtle" icon={<ZoomIn16Regular />} aria-label={t('Vergrößern')} disabled={zoomPct >= 250} onClick={() => setZoom(zoomPct + 10)} />
        <Button size="small" appearance="subtle" style={{ minWidth: 52 }} title={t('Auf 100 % zurücksetzen')} onClick={() => setZoom(100)}>{zoomPct} %</Button>
      </div>}
    </div>
  )
}
