'use strict'

// Privacidade do rastreio de erros: o que NUNCA pode sair para o Sentry (corpo, cookies, cabeçalhos, query, usuário).
// Estas funções rodam em todo erro enviado; sem SENTRY_DSN o Sentry nem é carregado, então o teste não depende dele.
const { scrubEvent, scrubBreadcrumb } = require('../src/lib/sentry')

describe('scrubEvent — nada de dado pessoal na requisição que falhou', () => {
  const evento = () => ({
    exception: { values: [{ type: 'Error', value: 'falha ao gravar' }] },
    tags: { rota: 'transactions' },
    extra: { tag: '[transactions] create', userId: 'u-123' },
    user: { id: 'u-123', email: 'maria@exemplo.com', ip_address: '200.1.2.3' },
    request: {
      method: 'POST',
      url: 'https://myfinancepro.com.br/api/auth/login?token=SEGREDO&utm_source=ig',
      query_string: 'token=SEGREDO&utm_source=ig',
      data: { email: 'maria@exemplo.com', password: 'senha-secreta', amount: 1234.56 },
      cookies: { token: 'jwt.da.sessao' },
      headers: { authorization: 'Bearer abc', cookie: 'token=jwt.da.sessao', 'user-agent': 'x' },
    },
  })

  it('remove corpo, cookies, cabeçalhos, query string e usuário', () => {
    const out = scrubEvent(evento())
    expect(out.request.data).toBeUndefined()
    expect(out.request.cookies).toBeUndefined()
    expect(out.request.headers).toBeUndefined()
    expect(out.request.query_string).toBeUndefined()
    expect(out.user).toBeUndefined()
  })

  it('tira a query da URL (tokens e utm), mas mantém método e caminho', () => {
    const out = scrubEvent(evento())
    expect(out.request.url).toBe('https://myfinancepro.com.br/api/auth/login')
    expect(out.request.method).toBe('POST')
  })

  it('mantém o que serve para achar o defeito: erro, tags e o contexto escolhido pelo código', () => {
    const out = scrubEvent(evento())
    expect(out.exception.values[0].value).toBe('falha ao gravar')
    expect(out.tags.rota).toBe('transactions')
    expect(out.extra).toEqual({ tag: '[transactions] create', userId: 'u-123' })
  })

  it('nada do texto pessoal sobrevive no evento inteiro', () => {
    const json = JSON.stringify(scrubEvent(evento()))
    for (const segredo of ['maria@exemplo.com', 'senha-secreta', 'jwt.da.sessao', 'SEGREDO', '200.1.2.3', 'Bearer']) {
      expect(json).not.toContain(segredo)
    }
  })

  it('aceita evento sem requisição (erro de tarefa agendada, por exemplo)', () => {
    expect(() => scrubEvent({ exception: { values: [] } })).not.toThrow()
  })
})

describe('scrubBreadcrumb — migalhas anteriores ao erro', () => {
  it('descarta as de console (podem repetir texto de erro com dado de pessoa)', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'erro com maria@exemplo.com' })).toBeNull()
  })

  it('mantém as demais e tira a query da URL', () => {
    const out = scrubBreadcrumb({ category: 'http', data: { url: 'https://api.exemplo.com/x?token=SEGREDO', method: 'GET' } })
    expect(out.data.url).toBe('https://api.exemplo.com/x')
    expect(out.data.method).toBe('GET')
  })

  it('migalha sem dados passa intacta', () => {
    const b = { category: 'query', message: 'SELECT 1' }
    expect(scrubBreadcrumb(b)).toBe(b)
  })
})
