// public/pwa-init.js — registra o service worker e pede atualização. Caso real do Sentry (28/12, iPhone/Safari): o navegador recusou
// a atualização ("Cannot update a null/nonexistent service worker registration") e o erro virou promessa rejeitada sem tratamento.
import { describe, it, expect, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = fs.readFileSync(path.resolve(DIR, '../../public/pwa-init.js'), 'utf8')

const orig = Object.getOwnPropertyDescriptor(Navigator.prototype, 'serviceWorker')
afterEach(() => {
  if (orig) Object.defineProperty(Navigator.prototype, 'serviceWorker', orig); else delete Navigator.prototype.serviceWorker
  vi.restoreAllMocks()
})

function roda(sw) {
  Object.defineProperty(Navigator.prototype, 'serviceWorker', { configurable: true, get: () => sw })
  // eslint-disable-next-line no-new-func
  new Function(SCRIPT)()
  window.dispatchEvent(new Event('load'))
}
const espera = () => new Promise((r) => setTimeout(r, 20))

describe('pwa-init.js', () => {
  it('registra /sw.js e pede atualização', async () => {
    const update = vi.fn(() => Promise.resolve())
    const register = vi.fn(() => Promise.resolve({ update }))
    roda({ register, addEventListener: () => {} })
    await espera()
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('atualização recusada pelo navegador não vira erro solto (promessa rejeitada sem tratamento)', async () => {
    const soltos = []
    const escuta = (e) => { soltos.push(e.reason); e.preventDefault() }
    process.on('unhandledRejection', escuta)
    try {
      roda({ register: () => Promise.resolve({ update: () => Promise.reject(new TypeError('Cannot update a null/nonexistent service worker registration')) }), addEventListener: () => {} })
      await espera()
    } finally { process.off('unhandledRejection', escuta) }
    expect(soltos).toEqual([])
  })

  it('registro recusado (ex.: modo privado) também não vira erro solto', async () => {
    const soltos = []
    const escuta = (e) => { soltos.push(e.reason); e.preventDefault() }
    process.on('unhandledRejection', escuta)
    try {
      roda({ register: () => Promise.reject(new Error('SecurityError')), addEventListener: () => {} })
      await espera()
    } finally { process.off('unhandledRejection', escuta) }
    expect(soltos).toEqual([])
  })
})
