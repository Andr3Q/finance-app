'use strict'

const mockSend = jest.fn()
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: mockSend },
  })),
}))

const { sendResetEmail, sendReengagementEmail } = require('../src/services/emailService')

// Regressão do incidente real: EMAIL_FROM apontando pro domínio de sandbox da
// Resend (onboarding@resend.dev) fazia a API rejeitar o envio pra qualquer
// destinatário que não fosse o dono da conta — mas o SDK da Resend não lança
// exceção nesse caso, só resolve com { data: null, error: {...} }. Sem checar
// esse campo, o app respondia "e-mail enviado" com sucesso mesmo o envio tendo
// sido rejeitado de ponta a ponta.
describe('emailService — propagação de erro da Resend', () => {
  beforeEach(() => mockSend.mockReset())

  test('Resend aceita o envio (error: null): resolve normalmente', async () => {
    mockSend.mockResolvedValue({ data: { id: 'email-123' }, error: null })

    await expect(sendResetEmail('user@example.com', 'Usuário', 'https://app/reset?token=abc'))
      .resolves.toBeUndefined()
  })

  test('Resend rejeita o envio (error preenchido, sem lançar exceção): lança erro', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: { name: 'validation_error', message: 'You can only send testing emails to your own email address.' },
    })

    await expect(sendResetEmail('user@example.com', 'Usuário', 'https://app/reset?token=abc'))
      .rejects.toThrow(/testing emails to your own email address/)
  })
})

describe('emailService — e-mail de reativação (divulgação, com descadastro)', () => {
  const LINK = 'https://app.exemplo.com.br/api/unsubscribe?u=abc&t=xyz'
  beforeEach(() => { mockSend.mockReset(); mockSend.mockResolvedValue({ data: { id: 'e1' }, error: null }) })
  const enviado = () => mockSend.mock.calls[0][0]

  test('leva o link de descadastro no rodapé, no texto simples e nos cabeçalhos List-Unsubscribe (um clique)', async () => {
    await sendReengagementEmail('ana@x.com', 'Ana Souza', { unsubscribeUrl: LINK })
    const m = enviado()
    expect(m.to).toBe('ana@x.com')
    expect(m.subject).toBe('Sentimos sua falta no Nancy')
    // dentro do HTML o & do link vira &amp; (escape correto de atributo; o leitor de e-mail abre o link normal)
    expect(m.html).toContain('href="https://app.exemplo.com.br/api/unsubscribe?u=abc&amp;t=xyz"')
    expect(m.html).toContain('Parar de receber')
    expect(m.text).toContain(LINK)
    expect(m.headers).toEqual({ 'List-Unsubscribe': `<${LINK}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' })
  })

  test('cumprimenta pelo primeiro nome; sem nome, só "Olá!"', async () => {
    await sendReengagementEmail('ana@x.com', '  Ana Souza ', { unsubscribeUrl: LINK })
    expect(enviado().html).toContain('Olá, Ana!')
    expect(enviado().html).not.toContain('Souza')
    expect(enviado().text.startsWith('Olá, Ana!')).toBe(true)
    mockSend.mockClear()
    await sendReengagementEmail('x@x.com', '', { unsubscribeUrl: LINK })
    expect(enviado().html).toContain('Olá!')
    expect(enviado().html).not.toContain('Olá, ')
  })

  test('escapa o nome e os links (nome com HTML não vira HTML no e-mail)', async () => {
    await sendReengagementEmail('x@x.com', '<img src=x onerror=alert(1)>', { unsubscribeUrl: 'https://a.com/x?u="><script>1</script>' })
    const { html } = enviado()
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<script>1')
    expect(html).toContain('&lt;img')
  })

  test('a imagem do topo só entra quando foi informada; clicar nela abre o app e o texto alternativo diz o recado (leitor sem imagens)', async () => {
    process.env.APP_URL = 'https://app.exemplo.com.br'
    try {
      await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK, imageUrl: 'https://app.exemplo.com.br/email/reativacao.jpg' })
    } finally { delete process.env.APP_URL }
    const { html } = enviado()
    expect(html).toContain('<img src="https://app.exemplo.com.br/email/reativacao.jpg"')
    expect(html).toContain('<a href="https://app.exemplo.com.br" style="display:block;text-decoration:none;"><img src="https://app.exemplo.com.br/email/reativacao.jpg"')
    expect(html).toMatch(/alt="Nancy\. Sentimos sua falta\./)
    expect(html).not.toContain('alt="Nancy"')
    mockSend.mockClear()
    await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK })
    expect(enviado().html).not.toContain('<img')
  })

  test('a prévia marca o assunto com [PRÉVIA]', async () => {
    await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK, preview: true })
    expect(enviado().subject).toBe('[PRÉVIA] Sentimos sua falta no Nancy')
  })

  test('sem link de descadastro não envia (divulgação nunca sai sem ele)', async () => {
    await expect(sendReengagementEmail('a@x.com', 'Ana', {})).rejects.toThrow(/unsubscribeUrl/)
    await expect(sendReengagementEmail('a@x.com', 'Ana')).rejects.toThrow(/unsubscribeUrl/)
    expect(mockSend).not.toHaveBeenCalled()
  })

  test('não promete rendimento, desconto nem valor', async () => {
    await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK })
    expect(enviado().text).not.toMatch(/R\$|%|grátis|gratuito|desconto|rende|rendimento|promo/i)
  })

  test('não vende o que o plano gratuito não tem (a maioria das contas é gratuita): sem IA, limites por categoria, lembretes nem "metas" no plural', async () => {
    await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK })
    const { text, html } = enviado()
    for (const t of [text, html]) {
      expect(t).not.toMatch(/Nancy IA|por voz|limites? por categoria|lembretes? de|metas de/i)
    }
  })

  test('só cita o que o app tem: cada recurso do texto existe como tela no App.jsx', async () => {
    await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK })
    const { text } = enviado()
    const app = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/src/App.jsx'), 'utf8')
    const recursos = [
      [/Lance o que você gastou/, '/transactions'],
      [/Acompanhe as contas do mês/, '/contas-do-mes'],
      [/Crie uma meta para 2027/, '/goals'],
    ]
    for (const [trecho, rota] of recursos) {
      expect(text).toMatch(trecho)
      expect(app).toContain(`path="${rota}"`)
    }
  })

  test('os dois endereços de suporte aparecem como link de e-mail e no texto simples', async () => {
    await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK })
    const { html, text } = enviado()
    for (const endereco of ['contato@myfinancepro.com.br', 'suportenancy@gmail.com']) {
      expect(html).toContain(`href="mailto:${endereco}"`)
      expect(text).toContain(endereco)
    }
  })

  test('o botão do e-mail e o de baixo levam ao app; o texto simples traz o mesmo endereço', async () => {
    process.env.APP_URL = 'https://app.exemplo.com.br/'
    try { await sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK }) } finally { delete process.env.APP_URL }
    expect(enviado().html).toMatch(/<a href="https:\/\/app\.exemplo\.com\.br"[^>]*>Voltar para o Nancy<\/a>/)
    expect(enviado().text).toContain('Voltar para o Nancy: https://app.exemplo.com.br')
  })

  test('Resend recusa o envio: propaga o erro', async () => {
    mockSend.mockResolvedValue({ data: null, error: { name: 'validation_error', message: 'cota diária excedida' } })
    await expect(sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: LINK })).rejects.toThrow(/Resend rejeitou o envio: cota diária excedida/)
  })
})
