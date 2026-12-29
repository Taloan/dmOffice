// Adressbereiche der Suchmaschinen und KI-Suchen aus den Listen ihrer Betreiber holen und nach DmOffice.Server/Core/searchbots.txt
// schreiben (Kennung searchbots). Vor einem Release ausführen; der Server selbst fragt nichts ab.
// Aufruf: node tools/suchmaschinen.mjs
import { writeFileSync } from 'node:fs'
import { isIP } from 'node:net'

const LISTS = [
  ['Google', 'https://developers.google.com/static/search/apis/ipranges/googlebot.json'],
  ['Google', 'https://developers.google.com/static/search/apis/ipranges/special-crawlers.json'],
  ['Bing', 'https://www.bing.com/toolbox/bingbot.json'],
  ['DuckDuckGo', 'https://duckduckgo.com/duckduckbot.json'],
  ['Apple', 'https://search.developer.apple.com/applebot.json'],
  ['OpenAI', 'https://openai.com/searchbot.json'],
  ['OpenAI', 'https://openai.com/gptbot.json'],
  ['OpenAI', 'https://openai.com/chatgpt-user.json'],
  ['Perplexity', 'https://www.perplexity.com/perplexitybot.json'],
  ['Perplexity', 'https://www.perplexity.com/perplexity-user.json'],
  ['Anthropic', 'https://claude.com/crawling/bots.json'],
  ['Mistral', 'https://mistral.ai/mistralai-index-ips.json'],
  ['Mistral', 'https://mistral.ai/mistralai-user-ips.json'],
]
// Größere Bereiche bleiben draußen: dort kann auch anderes stehen als der Suchroboter
const WIDEST = { 4: 20, 6: 48 }

const out = ['# Erzeugt von tools/suchmaschinen.mjs, nicht von Hand ändern. Stand ' + new Date().toISOString().slice(0, 10)]
const seen = new Set()
for (const [who, url] of LISTS) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  const nets = (await res.json()).prefixes.map(p => p.ipv4Prefix ?? p.ipv6Prefix).filter(Boolean)
  if (!nets.length) throw new Error(`${url}: leer`)
  out.push(`# ${who}: ${url}`)
  for (const n of nets) {
    const [ip, bits] = n.split('/')
    const v = isIP(ip)
    if (!v || !(+bits >= WIDEST[v])) { console.warn(`ausgelassen: ${who} ${n}`); continue }
    if (!seen.has(n)) { seen.add(n); out.push(n) }
  }
}
writeFileSync(new URL('../DmOffice.Server/Core/searchbots.txt', import.meta.url), out.join('\n') + '\n')
console.log(`${seen.size} Bereiche`)
