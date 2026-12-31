import { Button, MessageBarTitle, makeStyles } from '@fluentui/react-components'
import { PhishFinding } from '../api'
import { t } from '../i18n'
import { PaneNotice } from './PaneNotice'
import { FraudTold, fraudText, useFraudOn } from './fraud' // [feature:fraudshare]

const useStyles = makeStyles({
  list: { margin: '4px 0 0', paddingLeft: '18px' },
  advice: { marginTop: '4px' },
})

/** Ein Satz je Merkmal - die Domains kommen vom Server, der Wortlaut von hier */
export function phishText(f: PhishFinding,
  fraud?: FraudTold | null, // [feature:fraudshare]
): string {
  switch (f.kind) {
    case 'auth':
      return f.detail === 'dmarc'
        ? t('Die Absenderadresse ist vermutlich gefälscht: Der Mailserver konnte nicht bestätigen, dass die Mail wirklich von {domain} kommt.', { domain: f.domain ?? '' })
        : t('Die Mail kam nicht über einen Server, den {domain} für seine Mails angibt.', { domain: f.domain ?? '' })
    case 'link':
      return t('Ein Link zeigt „{shown}“ an, führt aber zu „{target}“.', { shown: f.shown ?? '', target: f.target ?? '' })
    case 'lookalike':
      if (f.detail === 'mixed') return t('Die Adresse {domain} mischt Buchstaben aus verschiedenen Alphabeten. So lassen sich bekannte Namen täuschend echt nachbauen.', { domain: f.domain ?? '' })
      return f.detail === 'sender'
        ? t('Die Absenderadresse gehört zu {domain}. Das sieht aus wie {like}, ist es aber nicht.', { domain: f.domain ?? '', like: f.like ?? '' })
        : t('Ein Link führt zu {domain}. Das sieht aus wie {like}, ist es aber nicht.', { domain: f.domain ?? '', like: f.like ?? '' })
    case 'virus':
      return t('Der Virenscanner hat in dieser Mail Schadsoftware gefunden ({name}). Die Anhänge sind gesperrt.', { name: f.detail ?? '' })
    case 'freemail-org':
      return f.detail === 'not-to-me'
        ? t('„{name}“ klingt nach einer Firma oder einem Dienst, schreibt aber von einem kostenlosen Postfach ({sender}). Die Mail ist dazu nicht an dich adressiert, sondern an jemand anderen – typisch für Massenversand.', { name: f.like ?? '', sender: f.domain ?? '' })
        : t('„{name}“ klingt nach einer Firma oder einem Dienst, schreibt aber von einem kostenlosen Postfach ({sender}).', { name: f.like ?? '', sender: f.domain ?? '' })
    case 'hosted':
      return f.shown
        ? t('Der Link „{shown}“ führt nicht auf die Website einer Firma, sondern zu gemietetem Speicherplatz bei einem Cloud-Anbieter ({target}). Dort legen Betrüger gern nachgemachte Anmeldeseiten ab.', { shown: f.shown, target: f.target ?? '' })
        : t('Ein Link führt nicht auf die Website einer Firma, sondern zu gemietetem Speicherplatz bei einem Cloud-Anbieter ({target}). Dort legen Betrüger gern nachgemachte Anmeldeseiten ab.', { target: f.target ?? '' })
    case 'myaddress':
      return t('In einem Link ({target}) steckt deine Adresse {address}, unleserlich gemacht. So erfährt der Absender, wer klickt, und kann deine Adresse auf seiner Seite schon eintragen.', { target: f.target ?? '', address: f.domain ?? '' })
    case 'pressure':
      return t('Die Mail droht mit einer Sperre und setzt dafür eine Frist. Mit solchem Zeitdruck wollen Betrüger erreichen, dass man klickt, ohne lange nachzudenken.')
    case 'newsender':
      if (f.detail) return t('Von {sender} (weitergeleitet über {service}) kam bisher keine Mail, und diese enthält einen Link zum Anmelden oder Bestätigen von Daten ({target}).', { sender: f.domain ?? '', service: f.detail, target: f.target ?? '' })
      return t('Von {sender} kam bisher keine Mail, und diese enthält einen Link zum Anmelden oder Bestätigen von Daten ({target}).', { sender: f.domain ?? '', target: f.target ?? '' })
    // [feature:phish23]
    case 'impersonate':
      // Keine Deutung, welche Behörde oder Marke gemeint ist
      return t('Absender und Name passen möglicherweise nicht zusammen.')
    case 'brandlogo':
      return t('Die Mail zeigt ein Bild von {target} und gibt sich als {name} aus, kommt aber von {sender}. Echte Logos lassen sich leicht in fremde Mails einbinden.', { target: f.target ?? '', name: f.like ?? '', sender: f.domain ?? '' })
    case 'redirect':
      return f.shown
        ? t('Der Link „{shown}“ führt über einen Weiterleitungsdienst ({target}). Wohin er am Ende führt, ist erst nach dem Klicken zu sehen.', { shown: f.shown, target: f.target ?? '' })
        : t('Ein Link führt über einen Weiterleitungsdienst ({target}). Wohin er am Ende führt, ist erst nach dem Klicken zu sehen.', { target: f.target ?? '' })
    case 'lure':
      return t('Die Mail verspricht Geld oder einen Gewinn, setzt eine Frist und bittet um Bankverbindung oder persönliche Daten. Auf diese Weise versuchen Betrüger, an Daten zu kommen.')
    case 'filler':
      return t('Unter dem sichtbaren Text folgen viele leere Zeilen und danach weiterer, fremder Inhalt. Damit sollen Spamfilter getäuscht werden.')
    // [/feature:phish23]
    // [feature:phishreplyto]
    case 'replyto':
      return t('Antworten auf diese Mail gehen an {target}, nicht an den Absender {sender}. Sicherer ist es, nicht auf diese Mail zu antworten.', { target: f.target ?? '', sender: f.domain ?? '' })
    // [/feature:phishreplyto]
    // [feature:mailtoself]
    case 'toself': return t('In „An“ steht nur die Adresse des Absenders.')
    // [/feature:mailtoself]
    // [feature:fraudshare]
    case 'fraudshare': return fraudText(fraud ?? { cls: 'phishing', count: 1, more: false })
    // [/feature:fraudshare]
  }
}

/** Warnung bei einem starken Merkmal oder zwei schwachen, sonst ein Hinweis */
export function phishWarns(found: PhishFinding[]) {
  found = found.filter(f => f.kind !== 'toself') // nur ein Hinweis, zählt für die Warnung nicht mit // [feature:mailtoself]
  return found.some(f => f.strong) || found.length >= 2
}

/** Warnbalken ueber dem Inhalt der Mail. Nur ein Hinweis - die Mail wird weder verschoben noch gesperrt. */
export function PhishBar({ found, onJunk, onSafe,
  fraud, onPhishing, // [feature:fraudshare]
}: {
  found: PhishFinding[]; onJunk?: () => void; onSafe?: () => void
  // [feature:fraudshare]
  fraud?: FraudTold | null
  /** „Phishing melden“, nur bei Teilnahme */
  onPhishing?: () => void
  // [/feature:fraudshare]
}) {
  const s = useStyles()
  const fraudOn = useFraudOn() // [feature:fraudshare]
  if (found.length === 0) return null
  const warn = phishWarns(found)
  return (
    <PaneNotice below intent={warn ? 'warning' : 'info'} actions={(onJunk || onSafe
      || fraudOn && onPhishing // [feature:fraudshare]
    ) && <>
      {onSafe && <Button size="small" onClick={onSafe}>{t('Kein Betrug')}</Button>}
      {/* [feature:fraudshare] */}
      {fraudOn && onPhishing && <Button size="small" onClick={onPhishing}>{t('Phishing melden')}</Button>}
      {/* [/feature:fraudshare] */}
      {onJunk && <Button size="small" onClick={onJunk}>{t('Junk')}</Button>}
    </>}>
      <MessageBarTitle>{warn ? t('Vorsicht: Diese Mail könnte ein Betrugsversuch sein.') : t('Bei dieser Mail ist etwas ungewöhnlich.')}</MessageBarTitle>
      {/* [feature:fraudshare] */}
      <ul className={s.list}>{found.map((f, i) => <li key={i}>{phishText(f, fraud)}</li>)}</ul>
      {/* [feature:fraudshare:else] */}
      {/* <ul className={s.list}>{found.map((f, i) => <li key={i}>{phishText(f)}</li>)}</ul> */}
      {/* [/feature:fraudshare] */}
      <div className={s.advice}>{t('Im Zweifel keinen Link anklicken und keine Zugangsdaten eingeben. Die Website besser selbst im Browser aufrufen.')}</div>
    </PaneNotice>
  )
}
