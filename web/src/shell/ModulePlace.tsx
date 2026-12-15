// [feature:modulename]
// Kopfzeile: Name des geöffneten Bereichs, in Finanzen mit dem geöffneten Buch (Kennung modulename).

export function ModulePlace({ area, className }: { area: string; className: string }) {
  const place = (text: string) => <span className={`${className} dm-place`} title={text}>{text}</span>
  return place(area)
}

// [/feature:modulename]
