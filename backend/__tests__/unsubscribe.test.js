'use strict'
const request = require('supertest')

jest.mock('../src/lib/prisma', () => require('./__mocks__/prisma'))
jest.mock('../src/lib/sentry', () => ({ reportError: jest.fn(), initSentry: jest.fn() }))

const prisma = require('./__mocks__/prisma')
const app = require('../src/server')
const { assinar, verificar, linkDeDescadastro } = require('../src/utils/unsubscribe')

const ID = 'c5d4f2a7-0c9e-41a7-ae69-921f03206000'
const OUTRO = 'aaaaaaaa-0c9e-41a7-ae69-921f03206111'
const url = (u, t) => `/api/unsubscribe?u=${encodeURIComponent(u)}&t=${encodeURIComponent(t)}`

beforeEach(() => {
  prisma.user.updateMany.mockResolvedValue({ count: 1 })
})

describe('link de descadastro (assinatura)', () => {
  test('a assinatura da própria conta confere', () => {
    expect(verificar(ID, assinar(ID))).toBe(true)
  })

  test('a mesma conta sempre gera a mesma assinatura, e contas diferentes geram assinaturas diferentes', () => {
    expect(assinar(ID)).toBe(assinar(ID))
    expect(assinar(ID)).not.toBe(assinar(OUTRO))
  })

  test('assinatura de OUTRA conta não serve (ninguém descadastra um terceiro)', () => {
    expect(verificar(OUTRO, assinar(ID))).toBe(false)
  })

  test('assinatura adulterada, truncada, vazia ou de outro tipo é recusada sem lançar erro', () => {
    const ok = assinar(ID)
    expect(verificar(ID, ok.slice(0, -1) + (ok.endsWith('A') ? 'B' : 'A'))).toBe(false)
    expect(verificar(ID, ok.slice(0, -2))).toBe(false)
    expect(verificar(ID, ok + 'x')).toBe(false)
    expect(verificar(ID, '')).toBe(false)
    expect(verificar('', ok)).toBe(false)
    expect(verificar(undefined, ok)).toBe(false)
    expect(verificar(ID, undefined)).toBe(false)
    expect(verificar(ID, ['a', 'b'])).toBe(false)
    expect(verificar('x'.repeat(65), ok)).toBe(false)
  })

  test('a chave é derivada do JWT_SECRET: trocar o segredo invalida os links, e o JWT_SECRET puro não assina o descadastro', () => {
    const crypto = require('crypto')
    const antes = assinar(ID)
    // assinar direto com o JWT_SECRET (sem a derivação) NÃO pode produzir a assinatura do descadastro
    const direta = crypto.createHmac('sha256', process.env.JWT_SECRET).update(ID).digest('base64url')
    expect(verificar(ID, direta)).toBe(false)
    const original = process.env.JWT_SECRET
    process.env.JWT_SECRET = 'outro-segredo-completamente-diferente-do-original-123'
    try {
      expect(verificar(ID, antes)).toBe(false)
    } finally {
      process.env.JWT_SECRET = original
    }
  })

  test('sem JWT_SECRET não assina (nunca usa um valor fixo)', () => {
    const original = process.env.JWT_SECRET
    delete process.env.JWT_SECRET
    try {
      expect(() => assinar(ID)).toThrow(/JWT_SECRET/)
    } finally {
      process.env.JWT_SECRET = original
    }
  })

  test('o link usa o APP_URL (sem barra sobrando), leva u e t, e a assinatura confere', () => {
    process.env.APP_URL = 'https://app.exemplo.com.br/'
    try {
      const link = new URL(linkDeDescadastro(ID))
      expect(link.origin + link.pathname).toBe('https://app.exemplo.com.br/api/unsubscribe')
      expect(link.searchParams.get('u')).toBe(ID)
      expect(verificar(link.searchParams.get('u'), link.searchParams.get('t'))).toBe(true)
    } finally {
      delete process.env.APP_URL
    }
  })

  test('sem APP_URL o link usa o domínio próprio (nunca o endereço técnico run.app) e a assinatura confere', () => {
    const original = process.env.APP_URL
    delete process.env.APP_URL
    try {
      const link = new URL(linkDeDescadastro(ID))
      expect(link.origin + link.pathname).toBe('https://myfinancepro.com.br/api/unsubscribe')
      expect(link.href).not.toContain('run.app')
      expect(verificar(link.searchParams.get('u'), link.searchParams.get('t'))).toBe(true)
    } finally {
      if (original !== undefined) process.env.APP_URL = original
    }
  })
})

describe('GET /api/unsubscribe — só mostra a confirmação, nunca altera nada', () => {
  test('link válido: 200, página com o botão Confirmar que faz POST para o mesmo link; nada é gravado', async () => {
    const res = await request(app).get(url(ID, assinar(ID)))
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(res.text).toContain('Confirmar')
    expect(res.text).toMatch(/<form method="post" action="\/api\/unsubscribe\?u=/)
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  test('a página não é guardada em cache nem indexada, e não mostra dado nenhum da conta', async () => {
    const res = await request(app).get(url(ID, assinar(ID)))
    expect(res.headers['cache-control']).toMatch(/no-store/)
    expect(res.headers['x-robots-tag']).toMatch(/noindex/)
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(prisma.user.findFirst).not.toHaveBeenCalled()
  })

  test.each([
    ['sem parâmetros', '/api/unsubscribe'],
    ['assinatura errada', url(ID, 'assinatura-errada')],
    ['assinatura de outra conta', url(OUTRO, assinar(ID))],
    ['parâmetro repetido (array)', `/api/unsubscribe?u=${ID}&u=${OUTRO}&t=${assinar(ID)}`],
    ['só o id', `/api/unsubscribe?u=${ID}`],
  ])('link inválido (%s): 400, sem botão de confirmar', async (_nome, caminho) => {
    const res = await request(app).get(caminho)
    expect(res.status).toBe(400)
    expect(res.text).toContain('Link inválido')
    expect(res.text).not.toContain('Confirmar')
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })

  test('não reflete o que veio na URL na página (sem XSS por parâmetro)', async () => {
    const res = await request(app).get('/api/unsubscribe?u=%3Cscript%3Ealert(1)%3C/script%3E&t=%22%3E%3Cimg%20src=x%3E')
    expect(res.status).toBe(400)
    expect(res.text).not.toContain('<script>alert')
    expect(res.text).not.toContain('<img src=x>')
  })
})

describe('POST /api/unsubscribe — grava o descadastro', () => {
  test('link válido: marca marketingEmailOptOut só nessa conta e confirma na página', async () => {
    const res = await request(app).post(url(ID, assinar(ID)))
    expect(res.status).toBe(200)
    expect(res.text).toContain('Pronto')
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1)
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: ID }, data: { marketingEmailOptOut: true } })
  })

  test('descadastro de um clique do Gmail/Apple Mail (corpo List-Unsubscribe=One-Click, sem Origin): 200 simples', async () => {
    const res = await request(app).post(url(ID, assinar(ID))).type('form').send('List-Unsubscribe=One-Click')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/plain/)
    expect(res.text).toBe('ok')
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: ID }, data: { marketingEmailOptOut: true } })
  })

  test('fazer de novo é inofensivo (continua 200)', async () => {
    prisma.user.updateMany.mockResolvedValue({ count: 0 })
    const res = await request(app).post(url(ID, assinar(ID)))
    expect(res.status).toBe(200)
  })

  test.each([
    ['assinatura errada', url(ID, 'assinatura-errada')],
    ['assinatura de outra conta', url(OUTRO, assinar(ID))],
    ['sem parâmetros', '/api/unsubscribe'],
  ])('link inválido (%s): 400 e NADA é gravado', async (_nome, caminho) => {
    const res = await request(app).post(caminho)
    expect(res.status).toBe(400)
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })

  test('não vale pelo corpo: id e assinatura precisam estar no link', async () => {
    const res = await request(app).post('/api/unsubscribe').type('form').send({ u: ID, t: assinar(ID) })
    expect(res.status).toBe(400)
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })

  test('falha ao gravar: 500 e NÃO diz que deu certo (nem o one-click devolve "ok")', async () => {
    prisma.user.updateMany.mockRejectedValue(new Error('banco fora do ar'))
    const res = await request(app).post(url(ID, assinar(ID))).type('form').send('List-Unsubscribe=One-Click')
    expect(res.status).toBe(500)
    expect(res.text).not.toBe('ok')
    expect(res.text).not.toContain('Pronto')
  })

  test('de uma origem estranha o navegador é barrado pelo CORS do /api (403), sem gravar', async () => {
    const res = await request(app).post(url(ID, assinar(ID))).set('Origin', 'https://site-malicioso.example')
    expect(res.status).toBe(403)
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })
})
