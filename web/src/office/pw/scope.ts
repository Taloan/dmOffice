// [feature:officepw]
// Wofür ein festgelegtes Passwort gilt

/** own: Offen ist eine .dmdoc oder .dmtable. Sie bleibt unverschlüsselt, das Passwort gilt nur für daraus erzeugte Office-Dateien und nur, bis der Editor geschlossen wird */
export const passwordScope = (own: boolean, t: (s: string) => string) => own
  ? t('Das Passwort gilt nur für Word-, Excel- und OpenDocument-Dateien, die du in dieser Sitzung speicherst oder herunterlädst. Ohne das Passwort lassen sie sich nicht mehr öffnen. Die dmOffice-Datei selbst ist nicht geschützt.')
  : t('Die Datei wird beim Speichern und Herunterladen mit diesem Passwort verschlüsselt. Ohne das Passwort lässt sie sich nicht mehr öffnen.')
// [/feature:officepw]
