'use strict'

// Contrato com o SDK REAL da Resend (sem mock do pacote). Os outros testes de e-mail
// trocam o pacote inteiro por um falso, então uma atualização do `resend` passaria
// despercebida. Aqui o SDK de verdade roda e só a rede (fetch) é falsa: conferimos o
// que ele MANDARIA para a Resend e como ele devolve a resposta, sem enviar nada.

process.env.RESEND_API_KEY = 'chave-falsa-so-para-teste'
process.env.EMAIL_FROM = 'Nancy <noreply@exemplo.test>'
delete process.env.EMAIL_REPLY_TO

const realFetch = global.fetch
const fetchFalso = jest.fn()
global.fetch = fetchFalso
afterAll(() => { global.fetch = realFetch })

const { sendResetEmail, sendMonthlyReport } = require('../src/services/emailService')

const resposta = (status, corpo) => ({
  ok: status < 400,
  status,
  statusText: status < 400 ? 'OK' : 'Error',
  headers: new Headers({ 'content-type': 'application/json' }),
  text: async () => JSON.stringify(corpo),
  json: async () => corpo,
  clone() { return this },
})

const chamada = () => {
  const [url, init] = fetchFalso.mock.calls[0]
  return { url: String(url), init, corpo: JSON.parse(init.body) }
}

describe('emailService com o SDK real da Resend', () => {
  beforeEach(() => fetchFalso.mockReset())

  test('e-mail de senha: vai para a API da Resend com remetente, destinatário, assunto, HTML e Reply-To', async () => {
    fetchFalso.mockResolvedValue(resposta(200, { id: 'email-123' }))

    await expect(sendResetEmail('pessoa@exemplo.test', 'Pessoa', 'https://app.exemplo.test/reset?token=abc'))
      .resolves.toBeUndefined()

    const { url, init, corpo } = chamada()
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer chave-falsa-so-para-teste')
    expect(corpo.from).toBe('Nancy <noreply@exemplo.test>')
    expect(corpo.to).toBe('pessoa@exemplo.test')
    expect(corpo.subject).toEqual(expect.any(String))
    expect(corpo.html).toContain('https://app.exemplo.test/reset?token=abc')
    // `replyTo` (camelCase, como o emailService escreve) tem de virar `reply_to` no corpo enviado
    expect(corpo.reply_to).toBeTruthy()
  })

  test('relatório mensal: o PDF segue como anexo (nome e conteúdo em base64)', async () => {
    fetchFalso.mockResolvedValue(resposta(200, { id: 'email-456' }))
    const pdf = Buffer.from('%PDF-1.4 conteudo de teste')

    await sendMonthlyReport('pessoa@exemplo.test', 'Pessoa', 12, 2026, {
      salary: 1000, totalExpenses: 400, currentBalance: 600, unpaidFixedCosts: 0,
    }, pdf)

    const { corpo } = chamada()
    expect(corpo.attachments).toHaveLength(1)
    expect(corpo.attachments[0].filename).toBe('relatorio-dezembro-2026.pdf')
    expect(Buffer.from(corpo.attachments[0].content, 'base64').toString()).toBe('%PDF-1.4 conteudo de teste')
  })

  test('a Resend recusa o envio (ex.: 422): o app recebe o erro em vez de achar que o e-mail saiu', async () => {
    fetchFalso.mockResolvedValue(resposta(422, {
      name: 'validation_error',
      message: 'You can only send testing emails to your own email address.',
    }))

    await expect(sendResetEmail('pessoa@exemplo.test', 'Pessoa', 'https://app.exemplo.test/reset?token=abc'))
      .rejects.toThrow(/testing emails to your own email address/)
  })
})
