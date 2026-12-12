'use strict'
jest.mock('../src/lib/prisma', () => require('./__mocks__/prisma'))
jest.mock('../src/services/emailService', () => ({ sendReengagementEmail: jest.fn() }))

const prisma = require('./__mocks__/prisma')
const { sendReengagementEmail } = require('../src/services/emailService')
const { contarPublico, enviarPrevia, sweepReengagement, urlDaImagem, ELEGIVEIS, ELEGIVEIS_TODOS } = require('../src/jobs/reengagementEmail')
const { verificar } = require('../src/utils/unsubscribe')

const NOW = new Date('2026-12-14T13:00:00Z')
const user = (n, over = {}) => ({ id: `u${String(n).padStart(3, '0')}`, email: `pessoa${n}@x.com`, name: `Pessoa ${n}`, ...over })
const rodar = (opts = {}) => sweepReengagement(NOW, { max: 100, imageUrl: 'https://app/email/reativacao.jpg', paceMs: 0, ...opts })

beforeEach(() => {
  prisma.user.count.mockResolvedValue(0)              // ninguém recebeu ainda
  prisma.user.findMany.mockResolvedValue([])
  prisma.user.updateMany.mockResolvedValue({ count: 1 })
  prisma.user.findUnique.mockResolvedValue(null)
  sendReengagementEmail.mockResolvedValue(undefined)
})

describe('quem é elegível', () => {
  test('só e-mail confirmado, que não pediu para parar e que ainda não recebeu', () => {
    expect(ELEGIVEIS).toEqual({ emailVerified: true, marketingEmailOptOut: false, reengageEmailSentAt: null })
  })

  test('o envio busca só as elegíveis, em ordem de id, em páginas', async () => {
    await rodar()
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: ELEGIVEIS, orderBy: { id: 'asc' }, take: 200, select: { id: true, email: true, name: true },
    }))
  })

  test('a contagem devolve só números (nunca e-mail nem nome) e separa quem fica de fora', async () => {
    prisma.user.count
      .mockResolvedValueOnce(57)   // total
      .mockResolvedValueOnce(40)   // elegíveis
      .mockResolvedValueOnce(12)   // e-mail não confirmado
      .mockResolvedValueOnce(2)    // descadastrados
      .mockResolvedValueOnce(0)    // já enviados
      .mockResolvedValueOnce(52)   // elegíveis contando as de e-mail não confirmado
    const r = await contarPublico()
    expect(r).toEqual({ total: 57, elegiveis: 40, naoConfirmados: 12, descadastrados: 2, jaEnviados: 0, elegiveisTodos: 52 })
    expect(prisma.user.count).toHaveBeenNthCalledWith(6, { where: ELEGIVEIS_TODOS })
    expect(prisma.user.count).toHaveBeenNthCalledWith(2, { where: ELEGIVEIS })
    expect(prisma.user.count).toHaveBeenNthCalledWith(3, { where: { emailVerified: false } })
    expect(prisma.user.count).toHaveBeenNthCalledWith(4, { where: { emailVerified: true, marketingEmailOptOut: true } })
    expect(prisma.user.count).toHaveBeenNthCalledWith(5, { where: { reengageEmailSentAt: { not: null } } })
    expect(prisma.user.findMany).not.toHaveBeenCalled()
    expect(sendReengagementEmail).not.toHaveBeenCalled()
  })
})

describe('envio', () => {
  test('manda para cada elegível com o link de descadastro ASSINADO da própria conta e a imagem', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1), user(2)])
    const r = await rodar()
    expect(r).toEqual({ sent: 2, skipped: 0, errors: 0, done: true })
    expect(sendReengagementEmail).toHaveBeenCalledTimes(2)
    const [para, nome, opcoes] = sendReengagementEmail.mock.calls[0]
    expect([para, nome]).toEqual(['pessoa1@x.com', 'Pessoa 1'])
    expect(opcoes.imageUrl).toBe('https://app/email/reativacao.jpg')
    const link = new URL(opcoes.unsubscribeUrl)
    expect(link.searchParams.get('u')).toBe('u001')
    expect(verificar('u001', link.searchParams.get('t'))).toBe(true)
    // o link de uma conta não descadastra a outra
    const link2 = new URL(sendReengagementEmail.mock.calls[1][2].unsubscribeUrl)
    expect(verificar('u001', link2.searchParams.get('t'))).toBe(false)
  })

  test('reserva o envio ANTES de mandar, de forma condicional (duas execuções ao mesmo tempo não duplicam)', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1)])
    const ordem = []
    prisma.user.updateMany.mockImplementation(async () => { ordem.push('reserva'); return { count: 1 } })
    sendReengagementEmail.mockImplementation(async () => { ordem.push('envio') })
    await rodar()
    expect(ordem).toEqual(['reserva', 'envio'])
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u001', ...ELEGIVEIS }, data: { reengageEmailSentAt: NOW } })
  })

  test('se outra execução já reservou (ou a pessoa se descadastrou nesse meio tempo), não manda', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1)])
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 })
    const r = await rodar()
    expect(r).toEqual({ sent: 0, skipped: 1, errors: 0, done: true })
    expect(sendReengagementEmail).not.toHaveBeenCalled()
  })

  test('a Resend RECUSOU o envio: devolve a reserva (tenta de novo depois) e conta o erro', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1)])
    sendReengagementEmail.mockRejectedValueOnce(new Error('Resend rejeitou o envio: cota'))
    const erros = []
    const r = await rodar({ onError: (err, id) => erros.push([err.message, id]) })
    expect(r).toMatchObject({ sent: 0, errors: 1 })
    expect(prisma.user.updateMany).toHaveBeenLastCalledWith({ where: { id: 'u001', reengageEmailSentAt: NOW }, data: { reengageEmailSentAt: null } })
    expect(erros).toEqual([['Resend rejeitou o envio: cota', 'u001']])
  })

  test('qualquer OUTRO erro (ex.: tempo esgotado) mantém a reserva: nunca manda duas vezes', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1)])
    sendReengagementEmail.mockRejectedValueOnce(new Error('timeout'))
    await rodar()
    // só a reserva foi gravada; nenhuma devolução
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1)
  })

  test('um erro numa conta não impede as seguintes', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1), user(2), user(3)])
    sendReengagementEmail.mockRejectedValueOnce(new Error('Resend rejeitou o envio: endereço inválido'))
    const r = await rodar()
    expect(r).toMatchObject({ sent: 2, errors: 1, done: true })
  })

  test('5 erros seguidos (cota, chave inválida): para em vez de martelar a API', async () => {
    prisma.user.findMany.mockResolvedValueOnce(Array.from({ length: 8 }, (_, i) => user(i + 1)))
    sendReengagementEmail.mockRejectedValue(new Error('Resend rejeitou o envio: sem cota'))
    const r = await rodar()
    expect(r).toMatchObject({ sent: 0, errors: 5, done: false, aborted: 'erros seguidos' })
    expect(sendReengagementEmail).toHaveBeenCalledTimes(5)
  })

  test('sem tempo na chamada: devolve done=false para o workflow chamar de novo', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1), user(2)])
    const r = await rodar({ budgetMs: -1 })
    expect(r).toEqual({ sent: 0, skipped: 0, errors: 0, done: false })
    expect(sendReengagementEmail).not.toHaveBeenCalled()
  })

  test('espaça os envios (ritmo da Resend) e não espera por quem foi pulado', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1), user(2), user(3)])
    prisma.user.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 })
    const sleepFn = jest.fn().mockResolvedValue(undefined)
    await rodar({ paceMs: 600, sleepFn })
    expect(sleepFn).toHaveBeenCalledTimes(2)
    expect(sleepFn).toHaveBeenCalledWith(600)
  })

  test('várias páginas: continua do último id da página anterior', async () => {
    const pagina1 = Array.from({ length: 200 }, (_, i) => user(i))
    prisma.user.findMany.mockResolvedValueOnce(pagina1).mockResolvedValueOnce([user(500)])
    const r = await rodar({ max: 1000 })
    expect(r.sent).toBe(201)
    expect(prisma.user.findMany.mock.calls[1][0].where).toEqual({ ...ELEGIVEIS, id: { gt: 'u199' } })
  })
})

describe('teto de segurança (o número aprovado antes do envio)', () => {
  // Banco de mentira que lembra as reservas: reservar soma 1, devolver a reserva (data null) subtrai 1; count devolve o total.
  function reservasNoBanco(inicial = 0) {
    let n = inicial
    prisma.user.updateMany.mockImplementation(async ({ data }) => { n += data.reengageEmailSentAt === null ? -1 : 1; return { count: 1 } })
    prisma.user.count.mockImplementation(async () => n)
    return () => n
  }

  test('nunca manda mais e-mails do que o teto', async () => {
    const total = reservasNoBanco(0)
    prisma.user.findMany.mockResolvedValueOnce([user(1), user(2), user(3)])
    const r = await rodar({ max: 2 })
    expect(r).toMatchObject({ sent: 2, done: true, limitReached: true })
    expect(sendReengagementEmail).toHaveBeenCalledTimes(2)
    expect(total()).toBe(2) // a 3ª reserva foi devolvida
  })

  test('o teto vale para a campanha inteira: desconta o que já foi enviado em chamadas anteriores', async () => {
    const total = reservasNoBanco(1)
    prisma.user.findMany.mockResolvedValueOnce([user(2), user(3), user(4)])
    const r = await rodar({ max: 2 })
    expect(r.sent).toBe(1)
    expect(r.limitReached).toBe(true)
    expect(total()).toBe(2)
    expect(prisma.user.count).toHaveBeenCalledWith({ where: { reengageEmailSentAt: { not: null } } })
  })

  test('teto já atingido: não busca ninguém nem manda nada', async () => {
    prisma.user.count.mockResolvedValue(40)
    const r = await rodar({ max: 40 })
    expect(r).toEqual({ sent: 0, skipped: 0, errors: 0, done: true, limitReached: true })
    expect(prisma.user.findMany).not.toHaveBeenCalled()
    expect(sendReengagementEmail).not.toHaveBeenCalled()
  })

  test('conta criada depois da contagem aprovada fica de fora quando o teto acaba', async () => {
    reservasNoBanco(0)
    prisma.user.findMany.mockResolvedValueOnce([user(1), user(2), user(3)]) // 3 elegíveis, mas só 2 aprovadas
    await rodar({ max: 2 })
    const destinos = sendReengagementEmail.mock.calls.map(c => c[0])
    expect(destinos).toEqual(['pessoa1@x.com', 'pessoa2@x.com'])
  })

  test('duas execuções ao mesmo tempo: o total do banco (com a reserva da outra) passa do teto → devolve a própria reserva e para ANTES de enviar', async () => {
    // começa com 0 reservas (confere o início), mas logo depois de reservar o banco já mostra 6: a outra execução também reservou
    prisma.user.count.mockResolvedValueOnce(0).mockResolvedValue(6)
    prisma.user.findMany.mockResolvedValueOnce([user(1), user(2)])
    const r = await rodar({ max: 5 })
    expect(r).toMatchObject({ sent: 0, limitReached: true })
    expect(sendReengagementEmail).not.toHaveBeenCalled()
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(2)
    expect(prisma.user.updateMany.mock.calls[1][0]).toEqual({ where: { id: 'u001', reengageEmailSentAt: NOW }, data: { reengageEmailSentAt: null } })
  })
})

describe('alcance (2ª fase: contas de e-mail não confirmado, só quando pedido)', () => {
  test('os filtros: confirmados exige e-mail confirmado; todos NÃO exige, mas continua respeitando descadastro e quem já recebeu', () => {
    expect(ELEGIVEIS).toEqual({ emailVerified: true, marketingEmailOptOut: false, reengageEmailSentAt: null })
    expect(ELEGIVEIS_TODOS).toEqual({ marketingEmailOptOut: false, reengageEmailSentAt: null })
  })

  test('sem alcance é "confirmados": busca e reserva só com e-mail confirmado', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1)])
    await rodar()
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual(ELEGIVEIS)
    expect(prisma.user.updateMany.mock.calls[0][0].where).toEqual({ id: 'u001', ...ELEGIVEIS })
  })

  test('alcance "todos": busca e reserva sem exigir e-mail confirmado (e continua barrando descadastrados e já enviados)', async () => {
    prisma.user.findMany.mockResolvedValueOnce([user(1)])
    const r = await rodar({ alcance: 'todos' })
    expect(r.sent).toBe(1)
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual(ELEGIVEIS_TODOS)
    expect(prisma.user.findMany.mock.calls[0][0].where).not.toHaveProperty('emailVerified')
    expect(prisma.user.updateMany.mock.calls[0][0].where).toEqual({ id: 'u001', ...ELEGIVEIS_TODOS })
    expect(prisma.user.updateMany.mock.calls[0][0].where).toMatchObject({ marketingEmailOptOut: false, reengageEmailSentAt: null })
  })

  test('o teto é cumulativo também no alcance "todos" (lotes: 9 já enviados + teto 19 = só mais 10)', async () => {
    let n = 9
    prisma.user.updateMany.mockImplementation(async ({ data }) => { n += data.reengageEmailSentAt === null ? -1 : 1; return { count: 1 } })
    prisma.user.count.mockImplementation(async () => n)
    prisma.user.findMany.mockResolvedValueOnce(Array.from({ length: 15 }, (_, i) => user(i + 1)))
    const r = await rodar({ alcance: 'todos', max: 19 })
    expect(r).toMatchObject({ sent: 10, limitReached: true })
    expect(n).toBe(19)
  })

  test.each([['TODOS'], ['qualquer'], [''], [null], [1]])('alcance inválido (%p): erro antes de tocar no banco ou enviar', async (alcance) => {
    await expect(rodar({ alcance })).rejects.toThrow(/alcance inválido/)
    expect(prisma.user.count).not.toHaveBeenCalled()
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
    expect(sendReengagementEmail).not.toHaveBeenCalled()
  })
})

describe('prévia', () => {
  test('manda UM e-mail de teste para uma conta que existe, com o assunto de prévia e o link da própria conta', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u777', name: 'Dono', email: 'dono@x.com' })
    const r = await enviarPrevia('  Dono@X.com ')
    expect(r).toEqual({ ok: true })
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'dono@x.com' }, select: { id: true, name: true, email: true } })
    expect(sendReengagementEmail).toHaveBeenCalledTimes(1)
    const [para, nome, opcoes] = sendReengagementEmail.mock.calls[0]
    expect([para, nome]).toEqual(['dono@x.com', 'Dono'])
    expect(opcoes.preview).toBe(true)
    expect(new URL(opcoes.unsubscribeUrl).searchParams.get('u')).toBe('u777')
    expect(opcoes.imageUrl).toBe(urlDaImagem())
  })

  test('não marca ninguém como enviado (a pessoa ainda recebe o e-mail de verdade)', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u777', name: 'Dono', email: 'dono@x.com' })
    await enviarPrevia('dono@x.com')
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  test('endereço que não é de nenhuma conta: não envia (o segredo do cron não manda e-mail para qualquer um)', async () => {
    const r = await enviarPrevia('desconhecido@x.com')
    expect(r).toEqual({ ok: false })
    expect(sendReengagementEmail).not.toHaveBeenCalled()
  })

  test.each([[''], ['   '], [undefined], [null]])('destinatário vazio (%p): não busca nem envia', async (to) => {
    expect(await enviarPrevia(to)).toEqual({ ok: false })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(sendReengagementEmail).not.toHaveBeenCalled()
  })

  test('a imagem é servida pelo próprio app, no APP_URL', () => {
    process.env.APP_URL = 'https://app.exemplo.com.br/'
    try { expect(urlDaImagem()).toBe('https://app.exemplo.com.br/email/reativacao.jpg') } finally { delete process.env.APP_URL }
  })
})
