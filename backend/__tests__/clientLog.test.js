'use strict'
// POST /api/client-log — aviso de falha de abertura vindo do navegador (vigia de abertura, boot-guard.js).
const request = require('supertest')

jest.mock('../src/lib/prisma', () => require('./__mocks__/prisma'))

const app    = require('../src/server')
const logger = require('../src/lib/logger')

const URL = '/api/client-log'
const valido = (extra = {}) => ({ kind: 'blank', id: 'K7Q2XD', path: '/login', vw: 1600, vh: 900, online: true, theme: 'dark', hasAccount: true, sw: true, ms: 15200, errors: [], ...extra })

describe('POST /api/client-log', () => {
  let warn
  beforeEach(() => { warn = jest.spyOn(logger, 'warn').mockImplementation(() => {}) })
  afterEach(() => { warn.mockRestore() })

  test('204 sem login e registra o aviso no log com o incidente', async () => {
    const res = await request(app).post(URL).set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Chrome/130').send(valido())
    expect(res.status).toBe(204)
    expect(warn).toHaveBeenCalledTimes(1)
    const reg = warn.mock.calls[0][0]
    expect(reg).toMatchObject({ msg: 'client_boot_failure', kind: 'blank', incident: 'K7Q2XD', path: '/login', viewport: '1600x900', online: true, hasAccount: true, serviceWorker: true, elapsedMs: 15200 })
    expect(reg.ua).toContain('Chrome/130')
  })

  test('o caminho vai SEM query string e SEM hash (utm, fbclid e tokens não vão para o log)', async () => {
    await request(app).post(URL).send(valido({ path: '/?utm_source=ig&fbclid=PAZXh0bg&token=segredo#x' }))
    expect(warn.mock.calls[0][0].path).toBe('/')
    expect(JSON.stringify(warn.mock.calls[0][0])).not.toMatch(/fbclid|segredo|utm_source/)
  })

  test('o endereço dos arquivos que falharam também vai sem query string', async () => {
    await request(app).post(URL).send(valido({ errors: [{ t: 'res', m: 'falha ao carregar script', u: '/assets/index-abc.js?token=segredo' }] }))
    expect(warn.mock.calls[0][0].errors).toEqual([{ t: 'res', m: 'falha ao carregar script', u: '/assets/index-abc.js' }])
  })

  test.each([
    ['sem corpo', undefined],
    ['corpo que é lista', [1, 2]],
    ['tipo desconhecido', { kind: 'hackeado' }],
    ['tipo ausente', { path: '/' }],
    ['tipo que não é texto', { kind: { $ne: 1 } }],
  ])('400 e nada no log: %s', async (_nome, corpo) => {
    const req = request(app).post(URL)
    const res = corpo === undefined ? await req : await req.send(corpo)
    expect(res.status).toBe(400)
    expect(warn).not.toHaveBeenCalled()
  })

  test('aceita cada tipo de falha previsto', async () => {
    for (const kind of ['blank', 'splash-stuck', 'loader-stuck', 'script-error', 'react-error']) {
      const res = await request(app).post(URL).send(valido({ kind }))
      expect(res.status).toBe(204)
    }
    expect(warn).toHaveBeenCalledTimes(5)
  })

  test('textos longos são cortados e quebras de linha viram espaço (sem forjar linhas no log)', async () => {
    await request(app).post(URL).send(valido({ id: 'A'.repeat(500), theme: 'x'.repeat(100), errors: [{ t: 'js', m: 'linha1\nlinha2\r\n{"msg":"falso"}' + 'z'.repeat(500), u: '/a' }] }))
    const reg = warn.mock.calls[0][0]
    expect(reg.incident).toHaveLength(12)
    expect(reg.theme).toHaveLength(10)
    expect(reg.errors[0].m.length).toBeLessThanOrEqual(160)
    expect(reg.errors[0].m).not.toMatch(/[\r\n]/)
  })

  test('no máximo 10 erros e só os de tipo conhecido; campos desconhecidos são ignorados', async () => {
    const errors = Array.from({ length: 30 }, (_, i) => ({ t: i % 2 ? 'js' : 'res', m: 'e' + i, u: '/x' }))
    errors.push({ t: 'outro', m: 'não vale' }, null, 'texto')
    await request(app).post(URL).send(valido({ errors, senha: '123456', email: 'a@b.com', cookie: 'sessao=abc' }))
    const reg = warn.mock.calls[0][0]
    expect(reg.errors).toHaveLength(10)
    const json = JSON.stringify(reg)
    expect(json).not.toMatch(/123456|a@b\.com|sessao=abc/)
    expect(Object.keys(reg)).not.toContain('senha')
  })

  test('"carregando" travado: grava o texto do carregando e o que a rede esperava (só rota e status, com limites)', async () => {
    const net = {
      pending: [{ p: '/transactions/summary?month=12&email=a@b.com', ms: 41000 }],
      last: [{ p: '/auth/me', s: 200, ms: 180 }, { p: '/transactions/dashboard', s: 429, ms: 90 }],
    }
    await request(app).post(URL).send(valido({ kind: 'loader-stuck', loader: 'Carregando suas finanças…', net }))
    const reg = warn.mock.calls[0][0]
    expect(reg.loader).toBe('Carregando suas finanças…')
    expect(reg.net).toEqual({
      pending: [{ p: '/transactions/summary', ms: 41000 }], // a query (que poderia ter dado pessoal) é cortada
      last: [{ p: '/auth/me', s: 200, ms: 180 }, { p: '/transactions/dashboard', s: 429, ms: 90 }],
    })
    expect(JSON.stringify(reg)).not.toMatch(/a@b\.com|month=12/)
  })

  test('"net" mal formado ou enorme não derruba: no máximo 6 itens por lista, textos cortados, lixo ignorado', async () => {
    const lixo = Array.from({ length: 20 }, (_, i) => ({ p: '/x' + i + 'y'.repeat(200), s: 99999, ms: -5 }))
    await request(app).post(URL).send(valido({ loader: 'z'.repeat(500), net: { pending: lixo, last: [...lixo, null, 'texto', 7] } }))
    const reg = warn.mock.calls[0][0]
    expect(reg.loader).toHaveLength(60)
    expect(reg.net.pending).toHaveLength(6)
    expect(reg.net.last).toHaveLength(6)
    expect(reg.net.pending[0].p.length).toBeLessThanOrEqual(60)
    expect(reg.net.last[0].s).toBe(999)
    expect(reg.net.last[0].ms).toBe(0)
    for (const net of ['texto', 5, [1, 2], null]) {
      warn.mockClear()
      const r = await request(app).post(URL).send(valido({ net }))
      expect(r.status).toBe(204)
      expect(warn.mock.calls[0][0].net).toBeUndefined()
    }
  })

  test('números absurdos ou de tipo errado não derrubam nem entram no log', async () => {
    const res = await request(app).post(URL).send(valido({ vw: 'grande', vh: null, ms: -50, online: 'sim', hasAccount: 1 }))
    expect(res.status).toBe(204)
    const reg = warn.mock.calls[0][0]
    expect(reg.viewport).toBeUndefined()
    expect(reg.online).toBeUndefined()
    expect(reg.hasAccount).toBeUndefined()
    expect(reg.elapsedMs).toBe(0)
  })

  test('corpo acima do limite global (10 KB) é recusado, sem ir para o log', async () => {
    const res = await request(app).post(URL).send(valido({ errors: [{ t: 'js', m: 'x'.repeat(20000), u: '/a' }] }))
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(warn).not.toHaveBeenCalled()
  })

  test('GET não existe nesta rota (só POST)', async () => {
    const res = await request(app).get(URL)
    expect(res.status).toBe(404)
  })
})
