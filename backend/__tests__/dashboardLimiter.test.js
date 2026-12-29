'use strict'
const express = require('express')
const fs = require('fs')
const path = require('path')
const { dashboardLimiter, dashboardWriteLimiter, reportDownloadLimiter } = require('../src/middleware/rateLimiter')

// O balde das rotas de leitura do Início (resumo, painel, recap, stories, lista...) é compartilhado: abrir o Início gasta de 6 a 8
// pedidos dele. Com teto de 30 por minuto, poucas aberturas seguidas (F5, "Tentar de novo") travavam o app no "carregando"
// (casos reais de 20 e 26/12). O teto agora é 120 por minuto por usuário; cada usuário tem o próprio balde.
// Nos testes o limiter fica desligado (skip lê NODE_ENV a cada pedido): aqui ele é ligado só durante cada teste.
let seq = 0
let server, base, prevEnv

function start() {
  const app = express()
  app.use((req, res, next) => { req.userId = req.headers['x-user']; next() })
  app.get('/leitura', dashboardLimiter, (req, res) => res.json({ ok: true }))
  app.post('/gravacao', dashboardWriteLimiter, (req, res) => res.json({ ok: true }))
  app.get('/pdf', reportDownloadLimiter, (req, res) => res.json({ ok: true }))
  return new Promise(resolve => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; resolve() }) })
}
const get = (user) => fetch(`${base}/leitura`, { headers: { 'x-user': user } })

beforeEach(() => { prevEnv = process.env.NODE_ENV; process.env.NODE_ENV = 'production' })
afterEach(async () => { process.env.NODE_ENV = prevEnv; if (server) await new Promise(r => server.close(r)); server = null })

describe('limite das rotas de leitura do Início (dashboardLimiter)', () => {
  test('o teto é de 120 por minuto', async () => {
    await start()
    const r = await get(`teto-${++seq}`)
    expect(Number(r.headers.get('ratelimit-limit'))).toBe(120)
    expect(Number(r.headers.get('ratelimit-remaining'))).toBe(119)
  })

  test('dez aberturas seguidas do Início (8 pedidos cada) passam; o 121º pedido do minuto é barrado com 429 e mensagem clara', async () => {
    await start()
    const user = `rajada-${++seq}`
    let barrados = 0
    for (let i = 0; i < 80; i++) { const r = await get(user); if (r.status === 429) barrados++ }
    expect(barrados).toBe(0)
    for (let i = 0; i < 40; i++) { const r = await get(user); if (r.status === 429) barrados++ }
    expect(barrados).toBe(0) // 120 pedidos: ainda cabe
    const r = await get(user)
    expect(r.status).toBe(429)
    expect((await r.json()).error).toBe('Muitas requisições. Aguarde um momento.')
  })

  test('o balde é por usuário: quem estourou não atrapalha outra conta', async () => {
    await start()
    const a = `a-${++seq}`; const b = `b-${++seq}`
    for (let i = 0; i < 121; i++) await get(a)
    expect((await get(a)).status).toBe(429)
    expect((await get(b)).status).toBe(200)
  })
})

describe('gravação, exportação e PDF mantêm o teto de sempre (o aumento é só das leituras)', () => {
  const post = (user) => fetch(`${base}/gravacao`, { method: 'POST', headers: { 'x-user': user } })

  test('gravação/exportação do Início: 30 por minuto, em balde próprio', async () => {
    await start()
    const r = await post(`grav-${++seq}`)
    expect(Number(r.headers.get('ratelimit-limit'))).toBe(30)
  })

  test('uma rajada de leituras não esgota o balde de gravação (dá para salvar um lançamento) e vice-versa', async () => {
    await start()
    const user = `baldes-${++seq}`
    for (let i = 0; i < 121; i++) await get(user)
    expect((await get(user)).status).toBe(429)
    expect((await post(user)).status).toBe(200)
    const outro = `baldes-${++seq}`
    for (let i = 0; i < 31; i++) await post(outro)
    expect((await post(outro)).status).toBe(429)
    expect((await get(outro)).status).toBe(200)
  })

  test('download do PDF do relatório: 30 por hora (não pode subir junto com o das leituras)', async () => {
    await start()
    const r = await fetch(`${base}/pdf`, { headers: { 'x-user': `pdf-${++seq}` } })
    expect(Number(r.headers.get('ratelimit-limit'))).toBe(30)
    expect(r.headers.get('ratelimit-policy')).toMatch(/3600/)
  })

  test('as rotas certas usam cada limitador (gravar/importar/exportar = gravação; ler = leitura)', () => {
    const src = (f) => fs.readFileSync(path.join(__dirname, '../src/routes', f), 'utf8')
    const t = src('transactions.js'); const sh = src('sheet.js')
    for (const r of ["router.post('/', ", "router.put('/:id', ", "router.delete('/:id', ", "router.post('/auto-launch', ", "router.post('/import', "]) expect(t).toContain(r + 'dashboardWriteLimiter')
    for (const r of ["router.get('/summary', ", "router.get('/dashboard', ", "router.get('/monthly-history', ", "router.get('/', "]) expect(t).toContain(r + 'dashboardLimiter')
    expect(sh).toContain("router.get('/export', dashboardWriteLimiter")
    expect(sh).toContain("router.get('/', dashboardLimiter")
  })
})
