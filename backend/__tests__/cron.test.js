'use strict'
const http = require('http')
const request = require('supertest')

jest.mock('../src/lib/prisma', () => require('./__mocks__/prisma'))
jest.mock('../src/jobs/planReminders', () => ({
  sweepPendingPlanReminders: jest.fn(),
}))
jest.mock('../src/jobs/weeklyDigest', () => ({
  sweepWeeklyDigests: jest.fn(),
}))
jest.mock('../src/jobs/reengagementEmail', () => ({
  contarPublico: jest.fn(), enviarPrevia: jest.fn(), sweepReengagement: jest.fn(),
}))

const app = require('../src/server')
const { sweepPendingPlanReminders } = require('../src/jobs/planReminders')
const { sweepWeeklyDigests } = require('../src/jobs/weeklyDigest')
const { contarPublico, enviarPrevia, sweepReengagement } = require('../src/jobs/reengagementEmail')

const ENDPOINT = '/api/cron/plan-reminders'

describe('POST /api/cron/plan-reminders', () => {
  afterEach(() => {
    process.env.CRON_SECRET = 'test-cron-secret'
  })

  test('401 sem o header x-cron-secret', async () => {
    const res = await request(app).post(ENDPOINT)
    expect(res.status).toBe(401)
  })

  test('401 com segredo errado', async () => {
    const res = await request(app).post(ENDPOINT).set('x-cron-secret', 'segredo-errado')
    expect(res.status).toBe(401)
  })

  test('503 quando CRON_SECRET não está configurado no servidor', async () => {
    delete process.env.CRON_SECRET
    const res = await request(app).post(ENDPOINT).set('x-cron-secret', 'qualquer-coisa')
    expect(res.status).toBe(503)
  })

  test('200 e devolve as contagens com o segredo correto', async () => {
    sweepPendingPlanReminders.mockResolvedValue({ trialReminders: 2, renewalReminders: 1, errors: 0 })
    const res = await request(app).post(ENDPOINT).set('x-cron-secret', 'test-cron-secret')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ trialReminders: 2, renewalReminders: 1, errors: 0 })
    expect(res.body.ts).toBeDefined()
  })

  test('500 quando a varredura lança erro', async () => {
    sweepPendingPlanReminders.mockRejectedValue(new Error('DB fora do ar'))
    const res = await request(app).post(ENDPOINT).set('x-cron-secret', 'test-cron-secret')
    expect(res.status).toBe(500)
  })
})

describe('POST /api/cron/weekly-digest', () => {
  const URL = '/api/cron/weekly-digest'
  afterEach(() => { process.env.CRON_SECRET = 'test-cron-secret' })

  test('401 sem segredo ou com segredo errado, e nada é enviado', async () => {
    expect((await request(app).post(URL)).status).toBe(401)
    expect((await request(app).post(URL).set('x-cron-secret', 'errado')).status).toBe(401)
    expect(sweepWeeklyDigests).not.toHaveBeenCalled()
  })

  test('503 quando CRON_SECRET não está configurado', async () => {
    delete process.env.CRON_SECRET
    expect((await request(app).post(URL).set('x-cron-secret', 'x')).status).toBe(503)
  })

  test('200 com as contagens quando o segredo está certo', async () => {
    sweepWeeklyDigests.mockResolvedValue({ sent: 3, skipped: 2, errors: 0 })
    const res = await request(app).post(URL).set('x-cron-secret', 'test-cron-secret')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ sent: 3, skipped: 2, errors: 0 })
  })

  test('500 quando o envio lança erro', async () => {
    sweepWeeklyDigests.mockRejectedValue(new Error('DB fora do ar'))
    expect((await request(app).post(URL).set('x-cron-secret', 'test-cron-secret')).status).toBe(500)
  })
})

describe('POST /api/cron/reengagement (e-mail único de reativação, disparo manual)', () => {
  const URL = '/api/cron/reengagement'
  const post = (corpo) => request(app).post(URL).set('x-cron-secret', 'test-cron-secret').send(corpo)
  afterEach(() => { process.env.CRON_SECRET = 'test-cron-secret' })

  test('401 sem segredo ou com segredo errado, e nada roda', async () => {
    expect((await request(app).post(URL).send({ modo: 'enviar', max: 10 })).status).toBe(401)
    expect((await request(app).post(URL).set('x-cron-secret', 'errado').send({ modo: 'enviar', max: 10 })).status).toBe(401)
    expect(sweepReengagement).not.toHaveBeenCalled()
    expect(contarPublico).not.toHaveBeenCalled()
  })

  test('503 quando CRON_SECRET não está configurado', async () => {
    delete process.env.CRON_SECRET
    expect((await request(app).post(URL).set('x-cron-secret', 'x').send({ modo: 'enviar', max: 10 })).status).toBe(503)
  })

  test('a resposta ganha janela de 285 s (e não os 30 s globais): o envio dura minutos e a conexão não pode ser cortada no meio', async () => {
    sweepReengagement.mockResolvedValue({ sent: 0, skipped: 0, errors: 0, done: true })
    const espiao = jest.spyOn(http.ServerResponse.prototype, 'setTimeout')
    await post({ modo: 'enviar', max: 10 })
    const janelas = espiao.mock.calls.map(c => c[0])
    expect(janelas).toContain(30000)                 // o limite global continua valendo para o resto do app...
    expect(janelas[janelas.length - 1]).toBe(285000) // ...e esta rota o sobrescreve por último (vale o último)
  })

  test('sem corpo ou sem modo, o padrão é a contagem (nunca envia)', async () => {
    contarPublico.mockResolvedValue({ total: 57, elegiveis: 40, naoConfirmados: 12, descadastrados: 2, jaEnviados: 0 })
    const res = await request(app).post(URL).set('x-cron-secret', 'test-cron-secret')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ modo: 'contagem', total: 57, elegiveis: 40, naoConfirmados: 12 })
    expect(sweepReengagement).not.toHaveBeenCalled()
    expect(enviarPrevia).not.toHaveBeenCalled()
  })

  test('prévia: 200 sem devolver o e-mail; sem destinatário 400; conta inexistente 404', async () => {
    enviarPrevia.mockResolvedValueOnce({ ok: true })
    const ok = await post({ modo: 'previa', to: 'dono@x.com' })
    expect(ok.status).toBe(200)
    expect(JSON.stringify(ok.body)).not.toContain('dono@x.com')
    expect(enviarPrevia).toHaveBeenCalledWith('dono@x.com')

    expect((await post({ modo: 'previa' })).status).toBe(400)
    expect((await post({ modo: 'previa', to: 'sem-arroba' })).status).toBe(400)
    expect((await post({ modo: 'previa', to: ['a@x.com'] })).status).toBe(400)

    enviarPrevia.mockResolvedValueOnce({ ok: false })
    const nao = await post({ modo: 'previa', to: 'ninguem@x.com' })
    expect(nao.status).toBe(404)
    expect(JSON.stringify(nao.body)).not.toContain('ninguem@x.com')
  })

  test('enviar: exige o teto (inteiro, de 1 a 100000) e repassa ao job', async () => {
    sweepReengagement.mockResolvedValue({ sent: 40, skipped: 0, errors: 0, done: true, limitReached: true })
    const res = await post({ modo: 'enviar', max: 40 })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ modo: 'enviar', max: 40, sent: 40, done: true })
    expect(sweepReengagement).toHaveBeenCalledWith(expect.any(Date), expect.objectContaining({ max: 40 }))
  })

  test('enviar: sem "alcance" é só quem tem e-mail confirmado; "todos" só vale quando pedido de forma explícita', async () => {
    sweepReengagement.mockResolvedValue({ sent: 0, skipped: 0, errors: 0, done: true })
    const padrao = await post({ modo: 'enviar', max: 9 })
    expect(padrao.body.alcance).toBe('confirmados')
    expect(sweepReengagement).toHaveBeenLastCalledWith(expect.any(Date), expect.objectContaining({ max: 9, alcance: 'confirmados' }))
    const todos = await post({ modo: 'enviar', max: 19, alcance: 'todos' })
    expect(todos.body).toMatchObject({ alcance: 'todos', max: 19 })
    expect(sweepReengagement).toHaveBeenLastCalledWith(expect.any(Date), expect.objectContaining({ max: 19, alcance: 'todos' }))
  })

  test.each([['TODOS'], ['qualquer'], [''], [1], [true], [null]])('enviar com alcance inválido (%p): 400 e NADA é enviado', async (alcance) => {
    const res = await post({ modo: 'enviar', max: 10, alcance })
    expect(res.status).toBe(400)
    expect(sweepReengagement).not.toHaveBeenCalled()
  })

  test.each([[undefined], [0], [-3], [1.5], ['abc'], [''], [100001], [null]])('enviar sem teto válido (%p): 400 e NADA é enviado', async (max) => {
    const res = await post({ modo: 'enviar', max })
    expect(res.status).toBe(400)
    expect(sweepReengagement).not.toHaveBeenCalled()
  })

  test('modo desconhecido: 400 e nada roda', async () => {
    const res = await post({ modo: 'tudo' })
    expect(res.status).toBe(400)
    expect(sweepReengagement).not.toHaveBeenCalled()
    expect(contarPublico).not.toHaveBeenCalled()
  })

  test('erro no job: 500 genérico, sem vazar a mensagem interna', async () => {
    sweepReengagement.mockRejectedValue(new Error('senha do banco: abc123'))
    const res = await post({ modo: 'enviar', max: 5 })
    expect(res.status).toBe(500)
    expect(JSON.stringify(res.body)).not.toContain('abc123')
  })
})
