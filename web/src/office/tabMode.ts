// [feature:tableformat]
// Schalter tableformat für alles, was keine Oberfläche hat (auch der Thread zum Umwandeln). Ohne Angabe aus: Dateien werden dann gelesen, gezeigt und geschrieben wie bisher.
let ask: () => boolean = () => false
export const tableFormat = (): boolean => ask()
export const useTableFormat = (on: () => boolean): void => { ask = on }
// [/feature:tableformat]
