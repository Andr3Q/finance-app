'use strict'

const mockSend = jest.fn()
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: mockSend },
  })),
}))

const E = require('../src/services/emailService')
const { sendResetEmail, sendReengagementEmail } = E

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


// Resend > Insights apontou: links e imagens em outro domínio que não o do remetente (o endereço técnico "*.run.app") e ausência
// de endereço de resposta. Valem para TODOS os e-mails do app, não só para a campanha.
describe('emailService — links no domínio próprio e endereço de resposta', () => {
  const DOMINIO = 'https://myfinancepro.com.br'
  const semana = { totalExpenses: 100, totalIncome: 300, topCategory: 'Mercado', transactionCount: 4, balance: 200 }
  // todos os e-mails que montam links a partir do endereço do site (os de confirmação/senha recebem o link pronto)
  const emails = {
    renovacao:   () => E.sendRenewalReminderEmail('a@x.com', 'Ana', 'pro', 3),
    boasVindas:  () => E.sendWelcomeEmail('a@x.com', 'Ana', new Date('2026-12-20T00:00:00Z')),
    fimDoTeste:  () => E.sendTrialExpiryEmail('a@x.com', 'Ana', 2),
    ativacao:    () => E.sendPlanActivationEmail('a@x.com', 'Ana', 'pro', new Date('2027-01-20T00:00:00Z')),
    indicacao:   () => E.sendReferralRewardEmail('a@x.com', 'Ana', 'Bia'),
    planoVencido: () => E.sendPlanExpiredEmail('a@x.com', 'Ana', true),
    resumo:      () => E.sendWeeklyDigest('a@x.com', 'Ana', semana),
    senhaTrocada: () => E.sendPasswordChangedAlert('a@x.com', 'Ana'),
    loginNovo:   () => E.sendNewIpLoginAlert('a@x.com', 'Ana', '203.0.113.7'),
    reativacao:  () => E.sendReengagementEmail('a@x.com', 'Ana', { unsubscribeUrl: 'https://descadastro.exemplo.test/u?x=1' }),
  }
  const enviado = () => mockSend.mock.calls[0][0]
  let appUrlOriginal, replyOriginal
  beforeEach(() => {
    mockSend.mockReset(); mockSend.mockResolvedValue({ data: { id: 'e1' }, error: null })
    appUrlOriginal = process.env.APP_URL; replyOriginal = process.env.EMAIL_REPLY_TO
    delete process.env.APP_URL; delete process.env.EMAIL_REPLY_TO
  })
  afterEach(() => {
    if (appUrlOriginal === undefined) delete process.env.APP_URL; else process.env.APP_URL = appUrlOriginal
    if (replyOriginal === undefined) delete process.env.EMAIL_REPLY_TO; else process.env.EMAIL_REPLY_TO = replyOriginal
  })

  test.each(Object.keys(emails))('%s: sem APP_URL, os links apontam para o domínio próprio e nunca para o endereço técnico (run.app)', async (nome) => {
    await emails[nome]()
    const { html } = enviado()
    expect(html).toContain(`href="${DOMINIO}`)
    expect(html).not.toContain('run.app')
    expect(enviado().text || '').not.toContain('run.app')
  })

  test.each(Object.keys(emails))('%s: APP_URL definida continua mandando (ex.: ambiente de teste)', async (nome) => {
    process.env.APP_URL = 'https://teste.exemplo.com.br/'
    await emails[nome]()
    expect(enviado().html).toContain('href="https://teste.exemplo.com.br')
    expect(enviado().html).not.toContain(DOMINIO)
  })

  test('nenhum trecho do e-mail cita o endereço técnico do servidor (o arquivo inteiro, para pegar e-mail novo)', () => {
    const fonte = require('fs').readFileSync(require('path').join(__dirname, '../src/services/emailService.js'), 'utf8')
    expect(fonte).not.toMatch(/run\.app/)
  })

  test('toda mensagem leva Reply-To do suporte (o remetente é noreply, mas o texto convida a responder)', async () => {
    for (const nome of Object.keys(emails)) {
      mockSend.mockClear()
      await emails[nome]()
      expect(enviado().replyTo).toBe('suportenancy@gmail.com')
    }
    mockSend.mockClear()
    await sendResetEmail('a@x.com', 'Ana', 'https://myfinancepro.com.br/reset?token=abc')
    expect(enviado().replyTo).toBe('suportenancy@gmail.com')
  })

  test('EMAIL_REPLY_TO troca o endereço de resposta sem mexer no código; vazio volta ao padrão', async () => {
    process.env.EMAIL_REPLY_TO = 'respostas@exemplo.com'
    await emails.boasVindas()
    expect(enviado().replyTo).toBe('respostas@exemplo.com')
    mockSend.mockClear()
    process.env.EMAIL_REPLY_TO = ''
    await emails.boasVindas()
    expect(enviado().replyTo).toBe('suportenancy@gmail.com')
  })

  test.each([['com espaços sobrando', '  respostas@exemplo.com  ', 'respostas@exemplo.com'], ['sem @', 'respostas.exemplo.com', 'suportenancy@gmail.com'], ['dois endereços', 'a@exemplo.com, b@exemplo.com', 'suportenancy@gmail.com'], ['só espaços', '   ', 'suportenancy@gmail.com']])(
    'EMAIL_REPLY_TO %s: aparado ou ignorado, nunca derruba o envio com um valor inválido', async (_nome, valor, esperado) => {
      process.env.EMAIL_REPLY_TO = valor
      await emails.boasVindas()
      expect(enviado().replyTo).toBe(esperado)
    })
})
