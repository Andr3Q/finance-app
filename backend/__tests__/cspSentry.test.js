'use strict'
// Política de segurança (CSP) e o Sentry do navegador: o app só pode enviar erros ao endereço da NOSSA conta.
const fs      = require('fs')
const path    = require('path')
const request = require('supertest')
jest.mock('../src/lib/prisma', () => require('./__mocks__/prisma'))
jest.mock('../src/services/emailService', () => {
  const fn = () => jest.fn().mockResolvedValue(true)
  return {
    sendEmail: fn(), sendWelcomeEmail: fn(), sendVerificationEmail: fn(),
    sendResetEmail: fn(), sendRenewalReminderEmail: fn(), sendTrialExpiryEmail: fn(),
    sendReferralRewardEmail: fn(), sendWeeklyDigest: fn(), sendPlanExpiredEmail: fn(),
    sendMonthlyReport: fn(), sendPlanActivationEmail: fn(),
  }
})
jest.mock('../src/services/pushService', () => ({ sendPushToUser: jest.fn().mockResolvedValue(true) }))

const app = require('../src/server')

const INGEST = 'https://o4511462638092288.ingest.us.sentry.io'

async function connectSrc() {
  const res = await request(app).get('/api/auth/me')
  const csp = res.headers['content-security-policy'] || ''
  const diretiva = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src')) || ''
  return diretiva.split(/\s+/).slice(1)
}

describe('CSP connect-src — Sentry do navegador', () => {
  test('libera o endereço exato de envio do Sentry da nossa conta', async () => {
    expect(await connectSrc()).toContain(INGEST)
  })

  test('continua liberando o próprio site e o Cloudflare Insights, e nada além do que precisamos', async () => {
    const fontes = await connectSrc()
    expect([...fontes].sort()).toEqual(["'self'", 'https://static.cloudflareinsights.com', INGEST].sort())
  })

  test('nunca vira curinga: sem * e sem *.sentry.io (um XSS poderia mandar dados para a conta de outra pessoa)', async () => {
    const fontes = await connectSrc()
    for (const f of fontes) {
      expect(f).not.toBe('*')
      expect(f).not.toMatch(/\*/)
      expect(f).not.toBe('https://sentry.io')
      expect(f).not.toBe('https://us.sentry.io')
    }
  })

  test('as outras diretivas não foram afrouxadas (script-src continua só do próprio site e do Cloudflare)', async () => {
    const res = await request(app).get('/api/auth/me')
    const csp = res.headers['content-security-policy']
    expect(csp).toMatch(/script-src 'self' https:\/\/static\.cloudflareinsights\.com(;|$)/)
    expect(csp).not.toMatch(/script-src[^;]*sentry/)
  })
})

// O endereço do Sentry mora em 3 lugares: CSP (server.js) e a checagem do DSN nos 2 deploys. Se um mudar e os outros não, o deploy
// diria "Sentry do navegador ligado" e o navegador bloquearia todo envio (só um aviso no console de cada pessoa). Este teste amarra os 3.
describe('o mesmo endereço do Sentry na CSP e nos deploys', () => {
  const raiz     = path.join(__dirname, '..', '..')
  const servidor = fs.readFileSync(path.join(raiz, 'backend/src/server.js'), 'utf8')
  const host     = (servidor.match(/SENTRY_INGEST_HOST = '([^']+)'/) || [])[1]

  test('o endereço lido do server.js é o mesmo que o teste de CSP espera', () => {
    expect(host).toBeDefined()
    expect(`https://${host}`).toBe(INGEST)
  })

  test.each(['deploy.yml', 'deploy-staging.yml'])('%s só liga o Sentry do navegador com DSN desse endereço (e de nenhum outro)', (arquivo) => {
    const yml   = fs.readFileSync(path.join(raiz, '.github/workflows', arquivo), 'utf8')
    const linha = yml.split('\n').find((l) => l.includes('"$VITE_SENTRY_DSN" =~'))
    expect(linha).toBeDefined()
    // a linha do workflow é uma regex com os pontos escapados (\.): tira as barras invertidas e confere o endereço exato
    expect(linha.split('\\').join('')).toContain('@' + host + '/')
    expect(linha).not.toContain('[A-Za-z0-9.-]+') // a versão antiga aceitava qualquer endereço do Sentry
  })
})
