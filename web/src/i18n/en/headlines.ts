// Schlagzeilen (Kennung headlines, headlines/HeadlinesView.tsx)
export const headlines: Record<string, string> = {
  'Schlagzeilen': 'Headlines',
  'Alle Schlagzeilen': 'All headlines',
  'Quellen': 'Sources',
  'Quelle': 'Source',
  'Schlagzeile': 'Headline',
  'Zeit': 'Time',
  'Quelle hinzufügen': 'Add source',
  'Quelle umbenennen': 'Rename source',
  'Quelle entfernen': 'Remove source',
  '„{name}“ nicht mehr abonnieren? Die Schlagzeilen dieser Quelle erscheinen dann nicht mehr.': 'Unsubscribe from “{name}”? Headlines from this source will no longer appear.',
  '„{name}“ ist abonniert.': 'Subscribed to “{name}”.',
  'Leseansicht': 'Reader view',
  'Original öffnen': 'Open original',
  'Werbefilter': 'Ad filter',
  'Ist die Einstellung aktiviert, entfernt die Leseansicht Bilder und Links von Adressen, die in den Filterlisten des GateKeepers stehen.':
    'When this setting is enabled, the reader view removes images and links from addresses listed in the GateKeeper filter lists.',
  'Der Werbefilter verwendet die Filterlisten des GateKeepers. Auf diesem Server sind keine Filterlisten eingerichtet.':
    'The ad filter uses the GateKeeper filter lists. No filter lists are set up on this server.',
  'Noch keine Quellen': 'No sources yet',
  'Über „Quelle hinzufügen“ kannst du einen Vorschlag wählen oder die Adresse einer Nachrichtenseite oder eines Feeds eintragen.':
    'With “Add source” you can pick a suggestion or enter the address of a news site or feed.',
  'Schlagzeilen durchsuchen': 'Search headlines',
  '1 Schlagzeile': '1 headline',
  '{n} Schlagzeilen': '{n} headlines',
  'Eine Quelle ist nicht erreichbar.': 'One source cannot be reached.',
  '{n} Quellen sind nicht erreichbar.': '{n} sources cannot be reached.',
  'Diese Seite enthält keinen lesbaren Artikeltext. Über „Original öffnen“ lässt sich die Seite im Browser anzeigen.':
    'This page contains no readable article text. Use “Open original” to show the page in the browser.',
  'Der Werbefilter hat {n} Elemente entfernt.': 'The ad filter removed {n} elements.',
  'Adresse': 'Address',
  'Die Adresse eines RSS- oder Atom-Feeds oder einer Nachrichtenseite. Bei einer Nachrichtenseite übernimmt dmOffice den Feed, den die Seite angibt.':
    'The address of an RSS or Atom feed or of a news site. For a news site, dmOffice uses the feed that the site provides.',
  'Vorschläge': 'Suggestions',
  'Hinzufügen': 'Add',
  // Meldungen des Servers
  'Diesen Vorschlag gibt es nicht.': 'This suggestion does not exist.',
  'Diese Quelle ist schon abonniert.': 'You are already subscribed to this source.',
  'Bitte eine Adresse mit http:// oder https:// angeben.': 'Please enter an address starting with http:// or https://.',
  'Unter dieser Adresse liegt kein RSS- oder Atom-Feed.': 'There is no RSS or Atom feed at this address.',
  'Die Quelle antwortet nicht.': 'The source does not respond.',
  'Der Inhalt ist zu groß.': 'The content is too large.',
  'Diese Adresse ist keine Webseite und lässt sich nur im Original öffnen.': 'This address is not a web page and can only be opened as the original.',
  'Diese Seite ist zu umfangreich aufgebaut und lässt sich nur im Original öffnen.': 'The layout of this page is too complex. It can only be opened as the original.',
  'Diese Adresse ist nicht erlaubt.': 'This address is not allowed.',
  'Die Quelle ist nicht erreichbar.': 'The source cannot be reached.',
  'Die Adresse ist nicht abrufbar, Statuscode': 'The address cannot be retrieved, status code',
  'Es lassen sich höchstens 100 Quellen abonnieren.': 'You can subscribe to at most 100 sources.',
  'Zu viele Artikel auf einmal.': 'Too many articles at once.',
  // Stichwörter, Bewertungen, Vorschaubilder
  'Aussortiert': 'Filtered out',
  'Passt': 'Relevant',
  'Passt nicht': 'Not relevant',
  'Mehr davon': 'More like this',
  'Bewertung entfernen': 'Remove rating',
  'Als passend bewertet': 'Rated as relevant',
  'Als unpassend bewertet': 'Rated as not relevant',
  'Noch nicht bewertet': 'Not rated yet',
  'Bewertet: {p} passend, {n} unpassend': 'Rated: {p} relevant, {n} not relevant',
  'Dafür: {words}': 'For: {words}',
  'Dagegen: {words}': 'Against: {words}',
  'Geschätzte Übereinstimmung: {p} %': 'Estimated relevance: {p} %',
  'Vermutlich unpassend ({p} %)': 'Probably not relevant ({p} %)',
  'Kein gewünschtes Stichwort': 'No wanted keyword',
  'Stichwort „{word}“': 'Keyword “{word}”',
  'Stichwörter': 'Keywords',
  'Stichwörter für alle Quellen': 'Keywords for all sources',
  'Stichwörter für „{name}“': 'Keywords for “{name}”',
  'Einschließen': 'Include',
  'Nach „Aussortiert“ verschoben.': 'Moved to “Filtered out”.',
  '{n} Schlagzeilen nach „Aussortiert“ verschoben.': '{n} headlines moved to “Filtered out”.',
  'Die Schlagzeile passt. Aus den Bewertungen lernt dmOffice, welche Schlagzeilen passen.':
    'The headline is relevant. dmOffice learns from the ratings which headlines are relevant.',
  'Die Schlagzeile passt nicht und kommt nach „Aussortiert“. Aus den Bewertungen lernt dmOffice, welche Schlagzeilen passen.':
    'The headline is not relevant and moves to “Filtered out”. dmOffice learns from the ratings which headlines are relevant.',
  'Diese Stichwörter gelten für alle Quellen. Jede Quelle kann zusätzlich eigene Stichwörter haben.':
    'These keywords apply to all sources. Each source can have its own keywords in addition.',
  'Diese Stichwörter gelten nur für „{name}“, zusätzlich zu den Stichwörtern für alle Quellen.':
    'These keywords apply only to “{name}”, in addition to the keywords for all sources.',
  'Ein Stichwort je Zeile. Groß- und Kleinschreibung spielt keine Rolle, gesucht wird nach ganzen Wörtern. Mit * am Ende findet ein Stichwort auch längere Wörter, etwa Bahn* auch Bahnstrecke.':
    'One keyword per line. Upper and lower case do not matter, whole words are matched. With * at the end, a keyword also finds longer words, for example rail* also finds railway.',
  'Ist die Liste leer, erscheinen alle Schlagzeilen. Sonst erscheinen nur Schlagzeilen, deren Titel oder Anriss mindestens eines dieser Stichwörter enthält; die übrigen kommen nach „Aussortiert“.':
    'If the list is empty, all headlines appear. Otherwise only headlines whose title or teaser contains at least one of these keywords appear; the others move to “Filtered out”.',
  'Schlagzeilen, deren Titel oder Anriss eines dieser Stichwörter enthält, kommen nach „Aussortiert“.':
    'Headlines whose title or teaser contains one of these keywords move to “Filtered out”.',
  'Hier erscheinen Schlagzeilen, die eines der Stichwörter zum Ausschließen enthalten, als unpassend bewertet sind oder nach den bisherigen Bewertungen vermutlich nicht passen.':
    'This shows headlines that contain one of the keywords to exclude, are rated as not relevant or are probably not relevant according to the ratings so far.',
  'Sind mindestens zwei Schlagzeilen als passend und zwei als unpassend bewertet, schätzt dmOffice, wie gut die übrigen passen.':
    'Once at least two headlines are rated as relevant and two as not relevant, dmOffice estimates how relevant the others are.',
  'dmOffice schätzt aus den Bewertungen, wie gut die übrigen Schlagzeilen passen. Klar unpassende kommen nach „Aussortiert“.':
    'dmOffice uses the ratings to estimate how relevant the other headlines are. Clearly irrelevant ones move to “Filtered out”.',
}
