// Die Threads des Texteditors (findWorker.ts, checkWorker.ts) in Node: derselbe Code, nur das Drumherum des Browsers ist nachgestellt
import { Worker } from 'node:worker_threads'
import type { GuardWorker } from '../src/textedit/workerHost.ts'

export function realWorker(file: 'findWorker.ts' | 'checkWorker.ts', log: string[] = []): GuardWorker {
  const url = new URL('../src/textedit/' + file, import.meta.url).href
  const code = `const { parentPort } = require('node:worker_threads'); globalThis.self = { postMessage: (m, move) => parentPort.postMessage(m, move) }
    parentPort.on('message', data => self.onmessage({ data })); import(${JSON.stringify(url)})`
  const w = new Worker(code, { eval: true, execArgv: ['--experimental-strip-types', '--no-warnings'] }), map = new Map<unknown, (m: unknown) => void>()
  w.unref()
  return {
    postMessage: m => { log.push('frage'); w.postMessage(m) },
    terminate: () => { log.push('beendet'); void w.terminate() },
    addEventListener: (type, f) => { const g = (m: unknown) => f({ data: m }); map.set(f, g); w.on(type, g) },
    removeEventListener: (type, f) => { const g = map.get(f); if (g) w.off(type, g) },
  }
}
