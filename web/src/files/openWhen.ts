/**
 * Muss eine über die Adresse geöffnete Datei noch warten? Solange die Freigaben nicht geladen sind, weiß die Seite nicht, ob die Datei nur zum
 * Ansehen geteilt ist, und böte das Bearbeiten an. Dateien ganz oben in der Ablage gehören immer dem Benutzer.
 */
export const waitsForShares = (path: string, sharesRead: boolean) => !sharesRead && path.includes('/')
