// Eine Mail im eigenen Fenster (Doppelklick in der Liste, wie in Outlook): Lesen, Antworten, Weiterleiten, Loeschen.
// Adresse: #/popup/mail/<konto>/<message-id>/<ordner>/<nummer>; Ordner und Nummer sagen, welche von mehreren mit derselben Message-ID gemeint ist
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Spinner, Text, tokens } from '@fluentui/react-components'
import {
  ArrowForward20Regular, ArrowReply20Regular, ArrowReplyAll20Regular, Code20Regular, Delete20Regular, MoreHorizontal20Regular, Print20Regular,
  ShieldCheckmark20Regular, ShieldError20Regular, WeatherMoon20Regular,
  Attach20Regular, // [feature:mailreplyatt]
} from '@fluentui/react-icons'
import { ReactNode, useEffect, useRef, useState } from 'react'
import { Account, api, featureOn, MailItem, Message, q } from '../api'
import { Ribbon, RibbonButton, RibbonDivider, RibbonFrame, RibbonTabs } from '../shell/Ribbon'
import { useApp } from '../App'
import { askConfirm } from '../shell/context'
import { t } from '../i18n'
import { Compose, ComposeHandle, ComposeInit, forwardOf, replyOf,
  replyWithAttachmentsOf, // [feature:mailreplyatt]
} from './Compose'
import { ReadingPane } from './ReadingPane'
import { deletedForGood, mailHash, readMailHash, sameMail, tellFiled, untilFound } from './filedInWindow'
import { checkTrust, TrustOffer, type TrustOffered } from './TrustOffer'
import { addressEntry } from './SenderMenu'
import { useMailSource } from './MailSource'
import { junkSourceOn } from './MailSource' // [feature:junksource]
import { report, reportAs, reportChanged, reportedText, reportMenu, useFraudOn, type ReportAct } from './fraud' // [feature:fraudshare]
import { undoAllOn } from '../shell/undo' // [feature:fraudshare]
import { ExpiryMenuItems } from './ExpiryMenu'
import { useIsDark } from '../theme'
import { usePrefs } from '../prefs'
// [feature:attpreview]
import { AttPreview } from './AttPreview'
import { ComposeSlot } from './ComposeSlot'
import { usePreviewHost } from './previewHost'
// [/feature:attpreview]

export const isMailWindow = () => location.hash.startsWith('#/popup/mail/') || location.hash.startsWith('#/popup/compose/')

/** Angefangene Mail in ein eigenes Fenster: der Stand (auch angehaengte Dateien) geht direkt hinueber. */
export function openComposeWindow(state: ComposeInit): boolean {
  const key = Math.random().toString(36).slice(2)
  const handoff = ((window as any).__dmCompose ??= {}) as Record<string, ComposeInit>
  handoff[key] = state
  const w = Math.min(1000, screen.availWidth - 80), h = Math.min(860, screen.availHeight - 80)
  const win = window.open(`${location.pathname}#/popup/compose/${key}`, 'dm-compose-' + key, `popup,width=${w},height=${h}`)
  if (!win) delete handoff[key]
  return !!win
}

/** Verfassen im eigenen Fenster; schliesst sich nach dem Senden oder Verwerfen. */
function ComposeWindow() {
  // null: noch nicht geladen
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [init] = useState<ComposeInit | null>(() => {
    const key = location.hash.replace('#/popup/compose/', '')
    try {
      const handoff = (window.opener as any)?.__dmCompose as Record<string, ComposeInit> | undefined
      const s = handoff?.[key]
      if (handoff) delete handoff[key]
      return s ?? null
    } catch { return null }
  })
  const ref = useRef<ComposeHandle>(null)
  // Eigenes Fenster: Menüband mit dem Reiter „Nachricht“ wie im Hauptfenster
  const [ribbonSlot, setRibbonSlot] = useState<HTMLDivElement | null>(null)
  const messageRibbon = featureOn('mailribbon') && window.innerWidth >= 768
  useEffect(() => { api.get<Account[]>('/api/mail/accounts').then(setAccounts).catch(() => setAccounts([])) }, [])
  useEffect(() => { document.title = init?.subject || t('Neue E-Mail') }, [init])
  if (!init) return <div style={{ padding: 40, textAlign: 'center', color: tokens.colorNeutralForeground3 }}><Text>{t('Diese Mail wurde nicht gefunden.')}</Text></div>
  if (!accounts) return <Spinner style={{ marginTop: 60 }} />
  if (!accounts.length) return <div style={{ padding: 40, textAlign: 'center', color: tokens.colorNeutralForeground3 }}><Text>{t('Kein Mailkonto eingerichtet.')}</Text></div>
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: tokens.colorNeutralBackground1 }}>
      {messageRibbon && <RibbonFrame area="mailcompose" tabs={<RibbonTabs tabs={[['message', t('Nachricht')]]} value="message" onChange={() => {}} />}>
        <Ribbon><div ref={setRibbonSlot} style={{ display: 'contents' }} /></Ribbon>
      </RibbonFrame>}
      <Compose ref={ref} init={init} accounts={accounts} onSaved={tellOpener} ribbonSlot={messageRibbon ? ribbonSlot : null} onClose={(_, queued) => {
        // Zurueckrufen geht im Hauptfenster weiter, dieses Fenster schliesst sich
        try { if (queued) (window.opener as any)?.__dmUndo?.(queued) } catch { /* Hauptfenster zu */ }
        tellOpener(); window.close()
      }} />
    </div>
  )
}

/** Mail in einem eigenen Fenster oeffnen; ohne Message-ID geht das nicht (dann false). */
export function openMailWindow(item: MailItem): boolean {
  if (!item.messageId) return false
  const url = location.pathname + mailHash(item)
  const w = Math.min(1100, screen.availWidth - 80), h = Math.min(900, screen.availHeight - 80)
  return !!window.open(url, 'dm-mail-' + item.id, `popup,width=${w},height=${h}`)
}

/** Dem Hauptfenster Bescheid geben, dass sich etwas geaendert hat (Liste und Zaehler neu laden). */
const tellOpener = () => { try { const o = window.opener as (Window & typeof globalThis) | null; o?.dispatchEvent(new o.Event('dmoffice:mailstatus')) } catch { /* anderes Fenster */ } }

export function MailWindow() {
  if (location.hash.startsWith('#/popup/compose/')) return <ComposeWindow />
  return <ReadWindow />
}

function ReadWindow() {
  const { fail, notify } = useApp()
  const mailSource = useMailSource()
  const [item, setItem] = useState<MailItem | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [compose, setCompose] = useState<ComposeInit | null>(null)
  const [error, setError] = useState('')
  // Nach „Kein Betrug“: Angebot „Diesem Absender immer vertrauen?“ wie im Hauptfenster
  const [trustOffer, setTrustOffer] = useState<TrustOffered | null>(null)
  // Die Leiste „Rückgängig“ steht über dem Angebot, nicht darauf (shell/undo.tsx)
  const [offerBox, setOfferBox] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!offerBox) return
    const root = document.documentElement, ro = new ResizeObserver(() => root.style.setProperty('--dm-undo-lift', `${offerBox.offsetHeight}px`))
    ro.observe(offerBox)
    return () => { ro.disconnect(); root.style.removeProperty('--dm-undo-lift') }
  }, [offerBox])
  const dark = useIsDark()
  const [invert, setInvert] = useState(true)
  const { prefs } = usePrefs()
  const composeRef = useRef<ComposeHandle>(null)
  // [feature:attpreview]
  const pv = usePreviewHost(composeRef, compose)
  const composeBox = (node: ReactNode) => <ComposeSlot into={pv.slot}>{node}</ComposeSlot>
  // [feature:attpreview:else]
  // const composeBox = (node: ReactNode) => node
  // [/feature:attpreview]

  useEffect(() => {
    const m = readMailHash(location.hash)
    if (!m) { setError(t('Diese Mail wurde nicht gefunden.')); return }
    api.get<MailItem>(`/api/mail/${encodeURIComponent(m.account)}/find?` + q({ messageId: m.messageId, at: m.folder, uid: m.uid }))
      .then(setItem).catch(e => setError(e instanceof Error ? e.message : String(e)))
    api.get<Account[]>('/api/mail/accounts').then(setAccounts).catch(() => {})
  }, [])
  useEffect(() => { document.title = message?.subject || item?.subject || 'dmOffice' }, [message, item])

  const account = accounts.find(a => a.id === item?.account)
  const junkLock = featureOn('junklock') && !!message?.junk // [feature:junklock]
  // [feature:fraudshare]
  const fraudOn = useFraudOn()
  const { undoable } = useApp()
  // [/feature:fraudshare]
  // Verschoben und das Fenster bleibt offen: Ordner und Nummer der Mail gelten nicht mehr. Bis die neuen da sind, sind die Befehle gesperrt
  const [moving, setMoving] = useState(false)
  const search = useRef(0)
  useEffect(() => () => { search.current++ }, [])
  const follow = async (i: MailItem, folder: string) => {
    const mine = ++search.current
    setMoving(true)
    const subject = i.subject, from = i.from?.address ?? ''
    // Liegt dort schon eine andere Mail mit derselben Message-ID, weiter warten; nach etwa zehn Sekunden gilt sie doch (Betreff erst nach dem Entschlüsseln bekannt)
    let tries = 0
    const row = await untilFound(async () => {
      const found = await api.get<MailItem>(`/api/mail/${i.account}/find?` + q({ messageId: i.messageId ?? '', folder, subject, from }))
      return sameMail(found, i) || ++tries > 6 ? found : null
    }, () => search.current === mine).catch((e: unknown) => { if (search.current === mine) { setMoving(false); fail(e) } })
    if (search.current !== mine || row === undefined) return
    // Am Ziel nicht aufgetaucht: Es gilt der Platz, an dem die Mail jetzt steht
    const at = row ?? await api.get<MailItem>(`/api/mail/${i.account}/find?` + q({ messageId: i.messageId ?? '', at: i.folder, uid: i.uid, subject, from })).catch(() => null)
    if (search.current !== mine) return
    if (at) { setItem(at); history.replaceState(null, '', mailHash(at)) } else fail(new Error(t('Diese Mail wurde nicht gefunden.')))
    setMoving(false)
  }
  /** Liegt die Mail im Junk-Ordner, und wo ist der Posteingang? Der Ordner entscheidet, nicht message.junk: Das ist auch bei hohem Spamwert im Posteingang gesetzt */
  const placeOf = async (i: MailItem) => {
    const folders = await api.get<{ path: string; special: string | null }[]>(`/api/mail/${i.account}/folders`).catch(() => null)
    return { inJunk: folders ? folders.find(f => f.path === i.folder)?.special === 'junk' : !!message?.junk, inbox: folders?.find(f => f.special === 'inbox')?.path ?? 'INBOX' }
  }
  const act = async (what: 'delete' | 'junk' | 'notjunk'
    | ReportAct // [feature:fraudshare]
  ) => {
    if (!item || moving) return
    // [feature:fraudshare]
    const as = reportAs(what)
    if (as) {
      try {
        // Aus dem Junk-Ordner kommt eine vertrauenswürdige Mail in den Posteingang, von dort holt „Rückgängig“ sie zurück
        const { inJunk, inbox } = await placeOf(item)
        const moves = as === 'good' && inJunk
        const now = moves ? inbox : item.folder
        // Vor dem Verschieben prüfen lassen, ob sich der Absender als sicher eintragen ließe
        const trust = as === 'good' ? await checkTrust(item.account, item.folder, item.uid).catch(() => null) : null
        const r = await report(item, as)
        tellOpener()
        if (moves) follow(item, inbox)
        if (trust) setTrustOffer({ check: trust, lead: t('Als vertrauenswürdig eingestuft.') })
        // Im Junk-Ordner bleibt die Mail liegen und das Fenster offen
        if (as !== 'good' && !inJunk) { tellFiled(window.opener, { item, to: 'junk', changed: r.changed, text: reportedText(as, r.reported) }); window.close() }
        else if (undoAllOn() && item.messageId && (moves || r.changed)) undoable(reportedText(as, r.reported), async () => {
          setTrustOffer(null)
          try {
            await api.post(`/api/mail/${item.account}/move-back`, { folder: now, target: item.folder, messageIds: [item.messageId], reported: r.changed ? [item.messageId] : undefined, spam: item.spam })
            if (moves) follow(item, item.folder)
            reportChanged(item)
          } finally { tellOpener() }
        })
        else notify(reportedText(as, r.reported))
      } catch (e) { fail(e) }
      return
    }
    // [/feature:fraudshare]
    try {
      if (what === 'delete' && deletedForGood(await api.get<{ path: string; special: string | null }[]>(`/api/mail/${item.account}/folders`), item.folder)
        && !await askConfirm('', t('1 Mail endgültig löschen? Das lässt sich nicht rückgängig machen.'), t('Endgültig löschen'))) return
      const from = what === 'notjunk' ? await placeOf(item) : null
      const r = await api.post<{ moved?: boolean }>(`/api/mail/${item.account}/${what}`, { folder: item.folder, uids: [item.uid] })
      tellOpener()
      if (from?.inJunk) follow(item, from.inbox)
      if (what === 'notjunk') notify(t('Als „Kein Junk“ gelernt'))
      else {
        if (what === 'junk') tellFiled(window.opener, { item, to: 'junk', text: t('Als Junk gelernt') })
        else if (r?.moved) tellFiled(window.opener, { item, to: 'trash' })
        window.close()
      }
    } catch (e) { fail(e) }
  }

  // [feature:attpreview]
  const reply = (all: boolean) => { if (message && account && !junkLock) setCompose(replyOf(message, account, all)) }
  const forward = () => { if (message && account && !junkLock) setCompose(forwardOf(message, account)) }
  // [/feature:attpreview]

  const writeTo = (address: string, name?: string | null) => { if (account) setCompose({ account: account.id, to: [addressEntry(address, name)], cc: [], bcc: [], subject: '', html: '' }) }

  if (error) return <div style={{ padding: 40, textAlign: 'center', color: tokens.colorNeutralForeground3 }}><Text>{error}</Text></div>
  if (!item) return <Spinner style={{ marginTop: 60 }} />
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: tokens.colorNeutralBackground1 }}>
      {!compose && (
        // Menüband wie im Hauptfenster: alle Befehle zur Mail stehen hier, nicht im Lesebereich
        <RibbonFrame area="mailwindow" tabs={<RibbonTabs tabs={[['start', t('ribbon|Start')]]} value="start" onChange={() => {}} />}>
          <Ribbon>
            {/* Standardantwort (Einstellungen -> Verfassen) steht vorne */}
            {(prefs.replyAll ? [true, false] : [false, true]).map(all => (
              <RibbonButton key={String(all)} icon={all ? <ArrowReplyAll20Regular /> : <ArrowReply20Regular />} label={all ? t('Allen antworten') : t('Antworten')}
                disabled={!message || !account || junkLock} onClick={() => message && account && setCompose(replyOf(message, account, all))} />
            ))}
            {/* [feature:mailreplyatt] */}
            {/* Nur bei echten Anhängen (ohne eingebettete Bilder) */}
            {featureOn('mailreplyatt') && message?.attachments.some(a => !a.inline) && (
              <RibbonButton icon={<Attach20Regular />} label={t('Mit Anhängen antworten')} disabled={!account || junkLock}
                onClick={() => account && setCompose(replyWithAttachmentsOf(message, account, false))} />
            )}
            {/* [/feature:mailreplyatt] */}
            <RibbonButton icon={<ArrowForward20Regular />} label={t('Weiterleiten')} disabled={!message || !account || junkLock}
              onClick={() => message && account && setCompose(forwardOf(message, account))} />
            <RibbonDivider />
            <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={moving} onClick={() => act('delete')} />
            {message?.junk
              ? <RibbonButton icon={<ShieldCheckmark20Regular />} label={t('Kein Junk')} previousLabels={[t('Junk')]} disabled={moving} onClick={() => act('notjunk')} />
              : <RibbonButton icon={<ShieldError20Regular />} label={t('Junk')} previousLabels={[t('Kein Junk')]} disabled={moving} onClick={() => act('junk')} />}
            {fraudOn && reportMenu({ mail: item, disabled: moving, onAct: act })} {/* [feature:fraudshare] */}
            <RibbonDivider />
            <RibbonButton icon={<Print20Regular />} label={t('Drucken')} disabled={!message} onClick={() => window.dispatchEvent(new Event('dm-mail-print'))} />
            {dark && <RibbonButton icon={<WeatherMoon20Regular />} label={t('Dunkel darstellen')} pressed={invert} onClick={() => setInvert(v => !v)} />}
            <Menu>
              <MenuTrigger disableButtonEnhancement><RibbonButton icon={<MoreHorizontal20Regular />} label={t('Mehr')} disabled={moving} /></MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {/* [feature:junksource] */}
                  <MenuItem icon={<Code20Regular />} disabled={junkLock && !junkSourceOn()} onClick={() => mailSource.open(item, junkLock)}>{t('Quelltext (.eml)')}</MenuItem>
                  {/* [feature:junksource:else] */}
                  {/* <MenuItem icon={<Code20Regular />} disabled={junkLock} onClick={() => mailSource.open(item)}>{t('Quelltext (.eml)')}</MenuItem> */}
                  {/* [/feature:junksource] */}
                  {featureOn('mailexpiry') && <MenuDivider />}
                  <ExpiryMenuItems targets={[item]} onError={fail}
                    onDone={w => { tellOpener(); notify(w === 'set' ? t('Entfernen nach Zeit eingeplant') : t('Entfernen nach Zeit zurückgenommen')) }} />
                </MenuList>
              </MenuPopover>
            </Menu>
          </Ribbon>
        </RibbonFrame>
      )}
      {compose && account ? (
        composeBox(
          <Compose ref={composeRef} init={compose} accounts={accounts}
            narrow={!!pv.preview} // [feature:attpreview]
            onClose={sent => { setCompose(null); if (sent) { tellOpener(); window.close() } }} />
        )
      ) : (
        <ReadingPane item={item}
          onPreview={(msg, i) => pv.open(item, msg, i)} // [feature:attpreview]
          onLoaded={m => { setMessage(m); if (!item.seen) tellOpener() }}
          onReply={all => message && account && !junkLock && setCompose(replyOf(message, account, all))}
          onReplyAttachments={() => message && account && !junkLock && setCompose(replyWithAttachmentsOf(message, account, false))} // [feature:mailreplyatt]
          onAct={act}
          onWriteTo={writeTo}
          onTrustOffer={(check, onTrusted) => setTrustOffer({ check, lead: t('Diese Mail ist kein Betrug.'), onTrusted })}
          invert={invert}
          onRemoveCategory={async key => {
            if (moving) return
            setItem(i => i && { ...i, keywords: (i.keywords ?? []).filter(k => k !== key) })
            try { await api.post(`/api/mail/${item.account}/category`, { folder: item.folder, uids: [item.uid], key, on: false }); tellOpener() }
            catch (e) { fail(e) }
          }} />
      )}
      {/* Unter der Mail: So verschiebt das Angebot nichts */}
      <div ref={setOfferBox}>
        {trustOffer && !compose && <TrustOffer check={trustOffer.check} lead={trustOffer.lead} onTrusted={trustOffer.onTrusted} onClose={() => setTrustOffer(null)} />}
      </div>
      {/* [feature:attpreview] */}
      {pv.preview && (
        <AttPreview preview={pv.preview} onIndex={index => pv.setPreview(p => p && { ...p, index })} onClose={pv.close}
          composing={!!compose} slotRef={pv.setSlot} junk={junkLock}
          onReply={all => reply(all)} onForward={forward}
          onInsertText={text => pv.insert(h => h.insertText(text), () => reply(false))}
          onInsertImage={(name, url) => pv.insert(h => h.insertImage(name, url), () => reply(false))}
          mail={<ReadingPane item={pv.preview.item} previewIndex={pv.preview.index} onLoaded={() => {}} onReply={reply} invert={invert}
            onPreview={(msg, i) => pv.open(item, msg, i)} onAct={what => { pv.close(); act(what) }} />} />
      )}
      {/* [/feature:attpreview] */}
      {mailSource.element}
    </div>
  )
}
