// „dmOffice Fraud & Junk Prevention“ (Kennung fraudshare: mail/fraud.tsx, settings/FraudSettings.tsx, admin/SpamListsAdmin.tsx)
export const fraudshare: Record<string, string> = {
  // Befehle
  'Melden': 'Report',
  'Phishing melden': 'Report phishing',
  'Junk melden': 'Report junk',
  'Als vertrauenswürdig einstufen': 'Mark as trustworthy',
  // Rückmeldung
  'Als Phishing gemeldet': 'Reported as phishing',
  'Als Junk gemeldet': 'Reported as junk',
  'Als vertrauenswürdig eingestuft': 'Marked as trustworthy',
  'Als vertrauenswürdig eingestuft.': 'Marked as trustworthy.',
  // [feature:fraudbox]
  // Kasten „andere dmOffice-Benutzer“
  '{n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Phishing gemeldet.': '{n} other dmOffice users have reported emails with the same features as phishing.',
  '{n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Junk gemeldet.': '{n} other dmOffice users have reported emails with the same features as junk.',
  'Mehr als {n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Phishing gemeldet.': 'More than {n} other dmOffice users have reported emails with the same features as phishing.',
  'Mehr als {n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Junk gemeldet.': 'More than {n} other dmOffice users have reported emails with the same features as junk.',
  'Ein anderer dmOffice-Benutzer hat eine Mail mit gleichen Merkmalen als Phishing gemeldet.': 'Another dmOffice user has reported an email with the same features as phishing.',
  'Ein anderer dmOffice-Benutzer hat eine Mail mit gleichen Merkmalen als Junk gemeldet.': 'Another dmOffice user has reported an email with the same features as junk.',
  'Du hast eine Mail mit gleichen Merkmalen als Phishing gemeldet.': 'You have reported an email with the same features as phishing.',
  'Du hast eine Mail mit gleichen Merkmalen als Junk gemeldet.': 'You have reported an email with the same features as junk.',
  'Mails mit gleichen Merkmalen wurden bereits als Phishing gemeldet.': 'Emails with the same features have already been reported as phishing.',
  'Mails mit gleichen Merkmalen wurden bereits als Junk gemeldet.': 'Emails with the same features have already been reported as junk.',
  'Du hast diese Einstufung bestätigt.': 'You have confirmed this rating.',
  'Junk-E-Mail: Bilder, Links und Anhänge sind gesperrt, ebenso Antworten, Weiterleiten und das Übernehmen in andere Bereiche.':
    'Junk email: images, links and attachments are blocked, as are replying, forwarding and transferring to other areas.',
  'Junk-E-Mail: Bilder und Links sind gesperrt.': 'Junk email: images and links are blocked.',
  // [/feature:fraudbox]
  // Zahl der Meldungen
  'Merkmale dieser Mail wurden bereits als Phishing gemeldet.': 'Features of this email have already been reported as phishing.',
  'Merkmale dieser Mail wurden von {n} dmOffice-Benutzern als Phishing gemeldet.': 'Features of this email have been reported as phishing by {n} dmOffice users.',
  'Merkmale dieser Mail wurden von mehr als {n} dmOffice-Benutzern als Phishing gemeldet.': 'Features of this email have been reported as phishing by more than {n} dmOffice users.',
  'Merkmale dieser Mail wurden bereits als Junk gemeldet.': 'Features of this email have already been reported as junk.',
  'Merkmale dieser Mail wurden von {n} dmOffice-Benutzern als Junk gemeldet.': 'Features of this email have been reported as junk by {n} dmOffice users.',
  'Merkmale dieser Mail wurden von mehr als {n} dmOffice-Benutzern als Junk gemeldet.': 'Features of this email have been reported as junk by more than {n} dmOffice users.',
  // „Warum?“
  'Darum gilt die Mail als Junk ({p} %).': 'That is why the email counts as junk ({p} %).',
  'Darum gilt die Mail mindestens als unsicher ({p} %).': 'That is why the email is at least uncertain ({p} %).',
  'Absenderdomain': 'Sender domain',
  'Domain in einem Link': 'Domain in a link',
  '{n} Domains in Links': '{n} domains in links',
  'Telefonnummer': 'Phone number',
  '{n} Telefonnummern': '{n} phone numbers',
  'Textabschnitt': 'Text passage',
  '{n} Textabschnitte': '{n} text passages',
  '{what}: bereits als Phishing gemeldet': '{what}: already reported as phishing',
  '{what}: von {n} dmOffice-Benutzern als Phishing gemeldet': '{what}: reported as phishing by {n} dmOffice users',
  '{what}: von mehr als {n} dmOffice-Benutzern als Phishing gemeldet': '{what}: reported as phishing by more than {n} dmOffice users',
  '{what}: bereits als Junk gemeldet': '{what}: already reported as junk',
  '{what}: von {n} dmOffice-Benutzern als Junk gemeldet': '{what}: reported as junk by {n} dmOffice users',
  '{what}: von mehr als {n} dmOffice-Benutzern als Junk gemeldet': '{what}: reported as junk by more than {n} dmOffice users',
  // Einstellungen
  'Gemeinsam gegen Spam, Phishing und Betrug': 'Together against spam, phishing and fraud',
  'dmOffice Fraud & Junk Prevention nutzt die Meldungen aller teilnehmenden Installationen, um verdächtige Mails früher zu erkennen. So können sich Benutzer gegenseitig vor bekannten Betrugsversuchen schützen.':
    'dmOffice Fraud & Junk Prevention uses the reports of all participating installations to detect suspicious emails earlier. This lets users protect each other from known fraud attempts.',
  'Keine Mail verlässt dafür den eigenen Server.': 'No email leaves your own server for this.',
  'dmOffice lädt die Erkennungsdatenbank regelmäßig herunter und prüft neue Mails direkt auf dem eigenen Server.': 'dmOffice downloads the detection database regularly and checks new emails directly on your own server.',
  'Keine Mail verlässt dafür dieses Gerät.': 'No email leaves this device for this.',
  'dmOffice lädt die Erkennungsdatenbank regelmäßig herunter und prüft neue Mails direkt auf diesem Gerät.': 'dmOffice downloads the detection database regularly and checks new emails directly on this device.',
  'Teilnahme aktiviert': 'Participation enabled',
  'Teilnahme deaktiviert': 'Participation disabled',
  'Erkennungsdatenbank': 'Detection database',
  'Letzte Aktualisierung': 'Last update',
  'Noch nicht geladen': 'Not loaded yet',
  'Die Liste konnte zuletzt nicht geladen werden. dmOffice versucht es später erneut.': 'The list could not be loaded last time. dmOffice will try again later.',
  'Eine Liste, die älter als 7 Tage ist, wird erst nach der nächsten Aktualisierung wieder verwendet.': 'A list older than 7 days is not used again until the next update.',
  'Kennung der Installation': 'Installation ID',
  'Noch nicht vergeben': 'Not assigned yet',
  'Der Dienst nimmt von dieser Installation keine Meldungen an.': 'The service does not accept reports from this installation.',
  'Vorteile': 'Benefits',
  'Prüfung auf dem eigenen Server': 'Checked on your own server',
  'Prüfung auf diesem Gerät': 'Checked on this device',
  'Zur Analyse wird keine Mail an einen anderen Server gesendet.': 'No email is sent to another server for analysis.',
  'Warnung vor Betrug': 'Fraud warnings',
  'Stimmt der Inhalt einer neuen Mail mit gemeldeten Mails überein, kann dmOffice über der Mail vor Betrug warnen.': 'If the content of a new email matches reported emails, dmOffice can warn of fraud above the email.',
  'Weniger Junk im Posteingang': 'Less junk in the inbox',
  'Mehrfach gemeldete Mails kann dmOffice nach Junk-E-Mail verschieben.': 'dmOffice can move emails that have been reported several times to Junk Email.',
  'Eigene Meldungen helfen mit': 'Your reports help',
  'Gemeldete Merkmale können andere teilnehmende Benutzer schützen.': 'Reported features can protect other participating users.',
  'Daten und Privatsphäre': 'Data and privacy',
  'Diese Daten werden geteilt': 'This data is shared',
  'Prüfsummen von Absenderdomains, Links, Telefonnummern, Textabschnitten und Anhängen': 'Checksums of sender domains, links, phone numbers, text passages and attachments',
  'Übertragen werden Prüfsummen der Absenderdomain, der Domains in Links, der Telefonnummern, der Textabschnitte und der Anhänge. Bei „Als vertrauenswürdig einstufen“ sind es die Prüfsummen von Absenderdomain, Links und Telefonnummern, die von Textabschnitten und Anhängen nur, wenn sie bereits gemeldet wurden.':
    'Checksums of the sender domain, the domains in links, phone numbers, text passages and attachments are transferred. For “Mark as trustworthy” these are the checksums of the sender domain, links and phone numbers; those of text passages and attachments are included only if they have already been reported.',
  // [feature:fraudpairs]
  'Weicht die Domain eines Links oder der Antwortadresse von einer bestätigten Absenderdomain ab, kann auch eine gemeinsame Prüfsumme beider Domains übertragen werden.':
    'If the domain of a link or of the reply address differs from a confirmed sender domain, a joint checksum of both domains can be transferred as well.',
  'Das gilt auch für die gemeinsame Prüfsumme zweier Domains.': 'This also applies to the joint checksum of two domains.',
  'Als vertrauenswürdig eingestufte Mails können anderen Teilnehmern falsche Warnungen ersparen.': 'Emails marked as trustworthy can spare other participants false warnings.',
  // [/feature:fraudpairs]
  'Dazu kommt je Prüfsumme die Zahl der Benutzer dieser Installation, die sie als Junk, Phishing oder vertrauenswürdig eingestuft haben. Welche Benutzer das sind, wird nicht übertragen.':
    'Each checksum comes with the number of users of this installation who classified it as junk, phishing or trustworthy. Which users these are is not transferred.',
  'Prüfsummen sind nicht vollständig anonym:': 'Checksums are not fully anonymous:',
  'Aus der Prüfsumme einer Domain oder Telefonnummer lässt sich der ursprüngliche Wert durch Ausprobieren ermitteln.': 'The original value behind the checksum of a domain or phone number can be found by trial and error.',
  'Das bleibt privat': 'This stays private',
  'Mails, Betreffs, Namen, E-Mail-Adressen, Empfänger und Dateien': 'Emails, subjects, names, email addresses, recipients and files',
  'Mails, Betreffs, Namen, E-Mail-Adressen, Empfänger und Dateien werden nicht übertragen.': 'Emails, subjects, names, email addresses, recipients and files are not transferred.',
  'So funktioniert die Erkennung': 'How detection works',
  'Die Datenbank kommt zum Server, nicht die Mail zur Datenbank': 'The database comes to the server, not the email to the database',
  'Die Datenbank kommt auf dieses Gerät, nicht die Mail zur Datenbank': 'The database comes to this device, not the email to the database',
  'dmOffice lädt die Liste der gemeldeten Prüfsummen herunter und vergleicht neue Mails auf dem eigenen Server damit. Beim Prüfen werden keine Angaben zu den Mails übertragen.':
    'dmOffice downloads the list of reported checksums and compares new emails with it on your own server. No information about the emails is transferred during the check.',
  'dmOffice lädt die Liste der gemeldeten Prüfsummen herunter und vergleicht neue Mails auf diesem Gerät damit. Beim Prüfen werden keine Angaben zu den Mails übertragen.':
    'dmOffice downloads the list of reported checksums and compares new emails with it on this device. No information about the emails is transferred during the check.',
  'Verdächtige Mails melden': 'Reporting suspicious emails',
  'Automatisch wird nichts gemeldet': 'Nothing is reported automatically',
  'Im Menüband und im Kontextmenü kannst du unter „Melden“ Junk und Phishing melden. In den Hinweisen über der Mail kannst du Phishing auch direkt melden. Eine falsche Einstufung kann mit „Als vertrauenswürdig einstufen“ korrigiert werden. Das Verschieben nach Junk-E-Mail allein meldet nichts.':
    'You can report junk and phishing under “Report” in the ribbon and the context menu. You can also report phishing directly in the notices above the email. A wrong classification can be corrected with “Mark as trustworthy”. Moving an email to Junk Email does not report anything by itself.',
  'Speicherung und Datenschutz': 'Storage and data protection',
  'Meldungen und IP-Adressen werden nach 30 Tagen gelöscht, mit Ausnahmen': 'Reports and IP addresses are deleted after 30 days, with exceptions',
  'Die Meldungen gehen an dmOffice Cloud (cloud.dmoffice.de), einen Dienst des Anbieters von dmOffice. Der Server läuft bei Hetzner.':
    'The reports go to dmOffice Cloud (cloud.dmoffice.de), a service of the provider of dmOffice. The server is hosted by Hetzner.',
  'fraud|Impressum des Anbieters': 'Legal notice of the provider',
  'fraud|Datenschutzerklärung des Anbieters': 'Privacy policy of the provider',
  'Meldungen werden mit einer festen Kennung dieser dmOffice-Installation und ihrer IP-Adresse gespeichert. So lässt sich Missbrauch erkennen, und falsche Meldungen lassen sich entfernen.':
    'Reports are stored with a fixed ID of this dmOffice installation and its IP address. This makes it possible to detect abuse and remove false reports.',
  'Meldungen und IP-Adressen werden nach 30 Tagen gelöscht, Meldungen vertrauenswürdiger Installationen nach 180 Tagen. Zurückgenommene Meldungen wirken nicht mehr und werden spätestens 30 Tage nach der Meldung gelöscht.':
    'Reports and IP addresses are deleted after 30 days, reports from trusted installations after 180 days. Withdrawn reports no longer have any effect and are deleted no later than 30 days after the report.',
  'Bis zu 180 Tage lang bleibt gespeichert, wie viele Meldungen einer Installation von vertrauenswürdigen oder bewährten Installationen bestätigt wurden und welchen vertrauenswürdige Installationen widersprochen haben. Die Kennung wird 180 Tage nach der letzten Meldung gelöscht. Bei gesperrten und vertrauenswürdigen Installationen bleibt sie dauerhaft gespeichert.':
    'How many reports of an installation were confirmed by trusted or proven installations, and which of them trusted installations contradicted, is kept for up to 180 days. The ID is deleted 180 days after the last report. For blocked and trusted installations it is kept permanently.',
  'Teilnahme jederzeit beenden': 'End participation at any time',
  'Eigene Meldungen werden dann zurückgenommen': 'Your own reports are then withdrawn',
  'Jeder Benutzer kann seine Teilnahme jederzeit beenden. dmOffice nimmt seine Meldungen dann zurück. Ist der Dienst nicht erreichbar, versucht dmOffice das bis zu 7 Tage lang erneut.':
    'Every user can end their participation at any time. dmOffice then withdraws their reports. If the service cannot be reached, dmOffice keeps trying for up to 7 days.',
  // Verwaltung und Suche
  'Benutzer können an dmOffice Fraud & Junk Prevention teilnehmen': 'Users can take part in dmOffice Fraud & Junk Prevention',
  'Der Dienst ist auf diesem Server abgeschaltet.': 'The service is turned off on this server.',
  'Du kannst deine Teilnahme trotzdem beenden. dmOffice nimmt deine Meldungen dann zurück.': 'You can still end your participation. dmOffice will then withdraw your reports.',
}
