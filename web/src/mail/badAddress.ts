/** Kärtchen ohne vollständige Mailadresse („anna“, „anna@“), etwa von Hand eingetippt */
export function badAddress(entry: string): boolean {
  const address = (entry.match(/<([^<>]*)>\s*$/)?.[1] ?? entry).trim()
  return !/^[^\s@]+(\s+[^\s@]+)*@[^\s@]+$/.test(address) && !/^".*"@[^\s@]+$/.test(address)
}
