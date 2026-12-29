// [feature:fraudshare]
// Einstellungen → Junk-E-Mail → „dmOffice Fraud & Junk Prevention“ (Kennung fraudshare): Teilnahme des Benutzers, Status und die
// ausführliche Erläuterung (bewusste Ausnahme von „Einstellungen ohne Erklärtext“).
import { Button, Link, MessageBar, MessageBarBody, Spinner, Switch, Text, makeStyles, mergeClasses, tokens, useId } from '@fluentui/react-components'
import { ArrowClockwise16Regular, ArrowUpload20Regular, Checkmark16Regular, ChevronDown20Regular, Clock20Regular, Copy16Regular, Database20Regular, LockClosed20Regular, MailAlert20Regular, ShieldTask20Regular, SignOut20Regular } from '@fluentui/react-icons'
import { ReactElement, ReactNode, useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { lang, locale, t } from '../i18n'
import { copyText } from '../shell/browser'
import { WEBSITE } from '../shell/Help'
import { fmtStamp } from '../shell/hooks'
import { fraudStatus } from '../mail/fraud'

let desk = false // dmOffice Desktop

export interface FraudState { available: boolean; on: boolean; active: boolean; version: number | null; updated: string | null; outdated: boolean; blocked: boolean; entries: number; failed: boolean; id: string | null }

// Breite des Inhalts zählt, nicht die des Fensters: Neben der Seite stehen je nach Ansicht ein oder zwei Leisten
const WIDE = '@container (min-width: 760px)'

const useStyles = makeStyles({
  id: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 12px' },
  code: { fontFamily: tokens.fontFamilyMonospace, fontSize: '13px', overflowWrap: 'anywhere' },
  idRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' },
  page: { containerType: 'inline-size', width: '100%', maxWidth: '1100px', display: 'flex', flexDirection: 'column', gap: '16px', flexShrink: 0 },
  muted: { color: tokens.colorNeutralForeground3 },
  p: { margin: 0, lineHeight: '20px', maxWidth: '76ch' },
  off: { flexShrink: 0 },
  hero: {
    display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '12px', padding: '16px', borderRadius: '10px', backgroundColor: tokens.colorBrandBackground2, border: `1px solid ${tokens.colorBrandStroke2}`,
    [WIDE]: { flexDirection: 'row', alignItems: 'center', gap: '24px', padding: '20px 24px' },
  },
  // Teilnahme aktiv: ganzer Abschnitt grün - die Akzentfarbe wird nur hier durch Grün ersetzt (Fläche, Rahmen, Schild, Schalter)
  heroOn: {
    '--colorBrandBackground2': tokens.colorPaletteGreenBackground1, '--colorBrandStroke2': tokens.colorPaletteGreenBorder1,
    '--colorBrandForeground1': tokens.colorPaletteGreenForeground1, '--colorBrandForegroundLink': tokens.colorPaletteGreenBorderActive,
    '--colorBrandBackgroundPressed': tokens.colorPaletteGreenForeground2, '--colorCompoundBrandBackground': tokens.colorPaletteGreenBackground3,
    '--colorCompoundBrandBackgroundHover': tokens.colorPaletteGreenBackground3, '--colorCompoundBrandBackgroundPressed': tokens.colorPaletteGreenBackground3,
  },
  emblem: { flexShrink: 0, width: '56px', height: '61px', [WIDE]: { width: '92px', height: '100px' } },
  heroText: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 auto', minWidth: 0 },
  heroTitle: { margin: 0 },
  promise: { display: 'flex', alignItems: 'flex-start', gap: '10px', marginTop: '6px', padding: '10px 12px', borderRadius: '8px', maxWidth: '76ch', boxSizing: 'border-box', lineHeight: '20px', backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorBrandStroke2}` },
  promiseIcon: { flexShrink: 0, color: tokens.colorBrandForeground1 },
  toggle: { flexShrink: 0, marginLeft: '-8px', fontWeight: 600, '& label': { fontWeight: 600, whiteSpace: 'nowrap' }, [WIDE]: { marginLeft: 0 } },
  columns: {
    display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '16px', alignItems: 'start',
    [WIDE]: { gridTemplateColumns: 'minmax(0, 1fr) 272px', gridTemplateRows: 'auto 1fr' },
  },
  card: { backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: '8px', minWidth: 0 },
  cardTitle: { display: 'block', margin: 0 },
  icon: { flexShrink: 0, width: '36px', height: '36px', borderRadius: '8px', display: 'grid', placeItems: 'center', backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground1 },
  two: { display: 'flex', flexDirection: 'column', flex: '1 1 0', minWidth: 0, lineHeight: '20px' },
  db: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 24px', padding: '12px 16px', [WIDE]: { gridColumn: 1 } },
  dbName: { display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 auto' },
  facts: { display: 'flex', flexWrap: 'wrap', gap: '8px 24px', margin: 0, order: 3, flexBasis: '100%', '@container (min-width: 1000px)': { order: 0, flexBasis: 'auto' } },
  factName: { color: tokens.colorNeutralForeground3, fontSize: '12px', lineHeight: '16px' },
  factValue: { margin: 0, fontWeight: 600, lineHeight: '20px' },
  dbButton: { flexShrink: 0 },
  notes: { order: 4, flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: '4px', color: tokens.colorNeutralForeground2 },
  benefits: { padding: '16px', [WIDE]: { gridColumn: 2, gridRow: '1 / span 2' } },
  benefitList: { listStyleType: 'none', margin: '12px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '14px' },
  benefit: { display: 'flex', gap: '10px' },
  check: { flexShrink: 0, width: '22px', height: '22px', borderRadius: '50%', display: 'grid', placeItems: 'center', backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground1 },
  privacy: { overflow: 'hidden', [WIDE]: { gridColumn: 1 } },
  privacyTitle: { padding: '16px 16px 6px' },
  fold: { ':not(:last-child)': { borderBottom: `1px solid ${tokens.colorNeutralStroke2}` } },
  foldHead: {
    display: 'flex', alignItems: 'center', gap: '12px', width: '100%', padding: '10px 16px', border: 0, background: 'none', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover }, ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
  },
  chevron: { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  chevronOpen: { transform: 'rotate(180deg)' },
  foldBody: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '0 16px 14px', [WIDE]: { paddingLeft: '64px' } },
})

/** Stand für den Benutzer; undefined: wird geladen, null: hier nicht verfügbar (Kennung aus, vom Admin abgeschaltet). Wer teilnimmt, sieht die
 *  Seite auch nach dem Abschalten, damit sich die Teilnahme beenden lässt. */
export function useFraudState(): [FraudState | null | undefined, (s: FraudState) => void] {
  const [st, setSt] = useState<FraudState | null | undefined>(featureOn('fraudshare') ? undefined : null)
  const load = () => api.get<FraudState>('/api/settings/fraud').then(r => setSt(r.available || r.on ? r : null)).catch(() => setSt(s => s ?? null))
  useEffect(() => { if (featureOn('fraudshare')) load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Die Liste kommt einige Sekunden nach der ersten Teilnahme, die Kennung erst mit der ersten Meldung
  const wait = !!st?.active && !st.blocked && (st.version == null)
  useEffect(() => {
    if (!wait) return
    let left = 40
    const timer = setInterval(() => { if (left-- > 0) load(); else clearInterval(timer) }, 3000)
    return () => clearInterval(timer)
  }, [wait]) // eslint-disable-line react-hooks/exhaustive-deps
  return [st, setSt]
}

/** Kennung der Installation mit „Kopieren“ (hier in dmOffice Desktop, sonst in der Verwaltung bei den Spamlisten) */
export function InstallationId({ id }: { id: string | null }) {
  const s = useStyles()
  const { notify } = useApp()
  if (!id) return <Text>{t('Noch nicht vergeben')}</Text>
  return (
    <span className={s.id}>
      <span className={s.code}>{id}</span>
      <Button size="small" icon={<Copy16Regular />} onClick={() => { copyText(id).then(ok => notify(ok ? t('Kopiert') : t('Kopieren ging nicht'), undefined, ok ? 'success' : 'error')) }}>{t('Kopieren')}</Button>
    </span>
  )
}

/** Schild mit Brief: zeigt zugleich, ob die Teilnahme aktiviert ist */
function Emblem({ on, className }: { on: boolean; className?: string }) {
  const id = useId('dm-fraud')
  return (
    <svg className={className} viewBox="0 0 92 100" aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor={tokens.colorBrandForegroundLink} /><stop offset="1" stopColor={tokens.colorBrandBackgroundPressed} /></linearGradient></defs>
      <path d="M46 4 84 17v28c0 24-15 41-38 50C23 86 8 69 8 45V17z" fill={`url(#${id})`} />
      <rect x="24" y="32" width="44" height="31" rx="5" fill="#fff" />
      <path d="m25 36 21 14 21-14" fill="none" stroke="#6b21c8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      {on && <><circle cx="72" cy="74" r="15" fill="#107c10" stroke={tokens.colorBrandBackground2} strokeWidth="4" />
        <path d="m65 74 5 5 9-10" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></>}
    </svg>
  )
}

/** Aufklappbarer Bereich: Das Wichtigste steht immer da, der vollständige Text nach dem Aufklappen */
function Fold({ icon, title, short, children }: { icon: ReactElement; title: string; short: string; children: ReactNode }) {
  const s = useStyles()
  const [open, setOpen] = useState(false)
  const id = useId('dm-fold')
  return (
    <div className={s.fold}>
      <button type="button" className={s.foldHead} aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
        <span className={s.icon}>{icon}</span>
        <span className={s.two}><b>{title}</b><span className={s.muted}>{short}</span></span>
        <ChevronDown20Regular className={mergeClasses(s.chevron, open && s.chevronOpen)} />
      </button>
      <div id={id} hidden={!open} className={open ? s.foldBody : undefined}>{children}</div>
    </div>
  )
}

export function FraudSettings({ state: st, onChange }: { state: FraudState; onChange: (s: FraudState) => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const [busy, setBusy] = useState(false)
  const set = async (on: boolean) => {
    onChange({ ...st, on, active: on && st.available })
    try {
      const r = await api.put<FraudState>('/api/settings/fraud', { on })
      onChange(r)
      fraudStatus({ fraud: r.active })
      window.dispatchEvent(new Event('dmoffice:mailstatus'))
    } catch (e) { onChange(st); fail(e) }
  }
  const refresh = async () => {
    setBusy(true)
    try { onChange(await api.post<FraudState>('/api/settings/fraud/refresh', {})) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const fact = (label: string, value: ReactNode) => <div><dt className={s.factName}>{label}</dt><dd className={s.factValue}>{value}</dd></div>
  const none = t('Noch nicht geladen')
  const notes = [
    st.failed && t('Die Liste konnte zuletzt nicht geladen werden. dmOffice versucht es später erneut.'),
    st.outdated && t('Eine Liste, die älter als 7 Tage ist, wird erst nach der nächsten Aktualisierung wieder verwendet.'),
    st.blocked && t('Der Dienst nimmt von dieser Installation keine Meldungen an.'),
  ].filter(Boolean)
  const benefit = (title: string, text: string) => <li className={s.benefit}>
    <span className={s.check}><Checkmark16Regular /></span>
    <span className={s.two}><b>{title}</b><span className={s.muted}>{text}</span></span>
  </li>
  return (
    <div className={s.page}>
      <section className={mergeClasses(s.hero, st.active && s.heroOn)}>
        <Emblem on={st.active} className={s.emblem} />
        <div className={s.heroText}>
          <Text as="h3" size={500} weight="semibold" className={s.heroTitle}>{t('Gemeinsam gegen Spam, Phishing und Betrug')}</Text>
          <p className={s.p}>{t('dmOffice Fraud & Junk Prevention nutzt die Meldungen aller teilnehmenden Installationen, um verdächtige Mails früher zu erkennen. So können sich Benutzer gegenseitig vor bekannten Betrugsversuchen schützen.')}</p>
          <div className={s.promise}>
            <LockClosed20Regular className={s.promiseIcon} />
            <span><b>{desk ? t('Keine Mail verlässt dafür dieses Gerät.') : t('Keine Mail verlässt dafür den eigenen Server.')}</b>{' '}
              {desk ? t('dmOffice lädt die Erkennungsdatenbank regelmäßig herunter und prüft neue Mails direkt auf diesem Gerät.')
                : t('dmOffice lädt die Erkennungsdatenbank regelmäßig herunter und prüft neue Mails direkt auf dem eigenen Server.')}</span>
          </div>
        </div>
        <Switch className={s.toggle} label={st.on ? t('Teilnahme aktiviert') : t('Teilnahme deaktiviert')} checked={st.on} disabled={!st.available && !st.on} onChange={(_, d) => set(d.checked)} />
      </section>
      {!st.available && <MessageBar intent="info" className={s.off}><MessageBarBody>{t('Der Dienst ist auf diesem Server abgeschaltet.')}
        {st.on && <> {t('Du kannst deine Teilnahme trotzdem beenden. dmOffice nimmt deine Meldungen dann zurück.')}</>}</MessageBarBody></MessageBar>}
      <div className={s.columns}>
        {st.active && <section className={mergeClasses(s.card, s.db)}>
          <div className={s.dbName}>
            <span className={s.icon}><Database20Regular /></span>
            <b>{t('Erkennungsdatenbank')}</b>
          </div>
          <dl className={s.facts}>
            {fact(t('Version'), st.version ?? none)}
            {st.version != null && fact(t('Einträge'), st.entries.toLocaleString(locale))}
            {st.updated && fact(t('Letzte Aktualisierung'), fmtStamp(st.updated))}
          </dl>
          <Button className={s.dbButton} icon={busy ? <Spinner size="extra-tiny" /> : <ArrowClockwise16Regular />} disabled={busy} onClick={refresh}>{t('Jetzt aktualisieren')}</Button>
          {notes.length > 0 && <div className={s.notes} role="status">{notes.map(n => <Text key={n as string}>{n}</Text>)}</div>}
        </section>}
        <section className={mergeClasses(s.card, s.benefits)}>
          <Text as="h3" weight="semibold" className={s.cardTitle}>{t('Vorteile')}</Text>
          <ul className={s.benefitList}>
            {benefit(desk ? t('Prüfung auf diesem Gerät') : t('Prüfung auf dem eigenen Server'), t('Zur Analyse wird keine Mail an einen anderen Server gesendet.'))}
            {benefit(t('Warnung vor Betrug'), t('Stimmt der Inhalt einer neuen Mail mit gemeldeten Mails überein, kann dmOffice über der Mail vor Betrug warnen.'))}
            {benefit(t('Weniger Junk im Posteingang'), t('Mehrfach gemeldete Mails kann dmOffice nach Junk-E-Mail verschieben.'))}
            {benefit(t('Eigene Meldungen helfen mit'), t('Gemeldete Merkmale können andere teilnehmende Benutzer schützen.'))}
          </ul>
        </section>
        <section className={mergeClasses(s.card, s.privacy)}>
          <Text as="h3" weight="semibold" className={mergeClasses(s.cardTitle, s.privacyTitle)}>{t('Daten und Privatsphäre')}</Text>
          <Fold icon={<ArrowUpload20Regular />} title={t('Diese Daten werden geteilt')} short={t('Prüfsummen von Absenderdomains, Links, Telefonnummern, Textabschnitten und Anhängen')}>
            <p className={s.p}>{t('Übertragen werden Prüfsummen der Absenderdomain, der Domains in Links, der Telefonnummern, der Textabschnitte und der Anhänge. Bei „Als vertrauenswürdig einstufen“ sind es die Prüfsummen von Absenderdomain, Links und Telefonnummern, die von Textabschnitten und Anhängen nur, wenn sie bereits gemeldet wurden.')}</p>
            {/* [feature:fraudpairs] */}
            {featureOn('fraudpairs') && <p className={s.p}>{t('Weicht die Domain eines Links oder der Antwortadresse von einer bestätigten Absenderdomain ab, kann auch eine gemeinsame Prüfsumme beider Domains übertragen werden.')}</p>}
            {/* [/feature:fraudpairs] */}
            <p className={s.p}>{t('Dazu kommt je Prüfsumme die Zahl der Benutzer dieser Installation, die sie als Junk, Phishing oder vertrauenswürdig eingestuft haben. Welche Benutzer das sind, wird nicht übertragen.')}</p>
            <p className={s.p}><b>{t('Prüfsummen sind nicht vollständig anonym:')}</b> {t('Aus der Prüfsumme einer Domain oder Telefonnummer lässt sich der ursprüngliche Wert durch Ausprobieren ermitteln.')}
              {/* [feature:fraudpairs] */}
              {featureOn('fraudpairs') && <> {t('Das gilt auch für die gemeinsame Prüfsumme zweier Domains.')}</>}
              {/* [/feature:fraudpairs] */}
            </p>
          </Fold>
          <Fold icon={<LockClosed20Regular />} title={t('Das bleibt privat')} short={t('Mails, Betreffs, Namen, E-Mail-Adressen, Empfänger und Dateien')}>
            <p className={s.p}>{t('Mails, Betreffs, Namen, E-Mail-Adressen, Empfänger und Dateien werden nicht übertragen.')}</p>
          </Fold>
          <Fold icon={<ShieldTask20Regular />} title={t('So funktioniert die Erkennung')}
            short={desk ? t('Die Datenbank kommt auf dieses Gerät, nicht die Mail zur Datenbank') : t('Die Datenbank kommt zum Server, nicht die Mail zur Datenbank')}>
            <p className={s.p}>{desk
              ? t('dmOffice lädt die Liste der gemeldeten Prüfsummen herunter und vergleicht neue Mails auf diesem Gerät damit. Beim Prüfen werden keine Angaben zu den Mails übertragen.')
              : t('dmOffice lädt die Liste der gemeldeten Prüfsummen herunter und vergleicht neue Mails auf dem eigenen Server damit. Beim Prüfen werden keine Angaben zu den Mails übertragen.')}</p>
          </Fold>
          <Fold icon={<MailAlert20Regular />} title={t('Verdächtige Mails melden')} short={t('Automatisch wird nichts gemeldet')}>
            <p className={s.p}>{t('Im Menüband und im Kontextmenü kannst du unter „Melden“ Junk und Phishing melden. In den Hinweisen über der Mail kannst du Phishing auch direkt melden. Eine falsche Einstufung kann mit „Als vertrauenswürdig einstufen“ korrigiert werden. Das Verschieben nach Junk-E-Mail allein meldet nichts.')}</p>
            {/* [feature:fraudpairs] */}
            {featureOn('fraudpairs') && <p className={s.p}>{t('Als vertrauenswürdig eingestufte Mails können anderen Teilnehmern falsche Warnungen ersparen.')}</p>}
            {/* [/feature:fraudpairs] */}
          </Fold>
          <Fold icon={<Clock20Regular />} title={t('Speicherung und Datenschutz')} short={t('Meldungen und IP-Adressen werden nach 30 Tagen gelöscht, mit Ausnahmen')}>
            <p className={s.p}>{t('Die Meldungen gehen an dmOffice Cloud (cloud.dmoffice.de), einen Dienst des Anbieters von dmOffice. Der Server läuft bei Hetzner.')}</p>
            <div className={s.idRow}>
              <Link href={WEBSITE + (lang === 'de' ? '/impressum/' : '/en/legal-notice/')} target="_blank" rel="noopener noreferrer">{t('fraud|Impressum des Anbieters')}</Link>
              <Link href={WEBSITE + (lang === 'de' ? '/datenschutz/' : '/en/privacy-policy/')} target="_blank" rel="noopener noreferrer">{t('fraud|Datenschutzerklärung des Anbieters')}</Link>
            </div>
            <p className={s.p}>{t('Meldungen werden mit einer festen Kennung dieser dmOffice-Installation und ihrer IP-Adresse gespeichert. So lässt sich Missbrauch erkennen, und falsche Meldungen lassen sich entfernen.')}</p>
            <p className={s.p}>{t('Meldungen und IP-Adressen werden nach 30 Tagen gelöscht, Meldungen vertrauenswürdiger Installationen nach 180 Tagen. Zurückgenommene Meldungen wirken nicht mehr und werden spätestens 30 Tage nach der Meldung gelöscht.')}</p>
            <p className={s.p}>{t('Bis zu 180 Tage lang bleibt gespeichert, wie viele Meldungen einer Installation von vertrauenswürdigen oder bewährten Installationen bestätigt wurden und welchen vertrauenswürdige Installationen widersprochen haben. Die Kennung wird 180 Tage nach der letzten Meldung gelöscht. Bei gesperrten und vertrauenswürdigen Installationen bleibt sie dauerhaft gespeichert.')}</p>
            {desk && st.active && <div className={s.idRow}><Text weight="semibold">{t('Kennung der Installation')}</Text><InstallationId id={st.id} /></div>}
          </Fold>
          <Fold icon={<SignOut20Regular />} title={t('Teilnahme jederzeit beenden')} short={t('Eigene Meldungen werden dann zurückgenommen')}>
            <p className={s.p}>{t('Jeder Benutzer kann seine Teilnahme jederzeit beenden. dmOffice nimmt seine Meldungen dann zurück. Ist der Dienst nicht erreichbar, versucht dmOffice das bis zu 7 Tage lang erneut.')}</p>
          </Fold>
        </section>
      </div>
    </div>
  )
}
// [/feature:fraudshare]
