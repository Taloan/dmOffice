// [feature:pdfconvert]
// Ergebnis der Texterkennung, Vertrag zwischen Server und Oberfläche.
// Alle Maße in Pixeln des gesendeten Bildes, Ursprung oben links; c = Sicherheit 0-100; b, p, l = Block, Absatz, Zeile.
export interface OcrWord { x: number; y: number; w: number; h: number; c: number; b: number; p: number; l: number; t: string }
export interface OcrPage { width: number; height: number; words: OcrWord[] }
// [/feature:pdfconvert]
