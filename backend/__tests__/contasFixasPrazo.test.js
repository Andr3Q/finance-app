'use strict'
// Conta fixa com prazo final (parcela de boleto etc.): vale até o mês do prazo, inclusive; depois disso não é mais devida.
// Antes, o saldo do Início, o "Lançar agora", os resumos e os relatórios contavam TODA conta cadastrada; só a Planilha e o
// analisador de compra respeitavam o prazo. Aqui conferimos a regra única e cada lugar que a usa.
const request = require('supertest')
const jwt     = require('jsonwebtoken')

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

const prisma = require('./__mocks__/prisma')
const app    = require('../src/server')
const { computeFixedCostsStatus, contasVigentesNoMes, nowBrasilia, parseDateInput } = require('../src/utils/helpers')
const { computeMonthMetrics, shiftMonth } = require('../src/services/monthlyRecap')

const authHeader = () => ({ Cookie: `token=${jwt.sign({ userId: 'user-123' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}` })
const mockUser = (o = {}) => ({ id: 'user-123', plan: 'pro', salary: 5000, emailVerified: true, twoFactorEnabled: false, planExpiresAt: null, autoLaunchMonth: null, autoLaunchYear: null, ...o })

// último dia do mês (à meia-noite de Brasília, como a tela grava o prazo)
const fimDoMes = ({ month, year }) => parseDateInput(`${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`)

describe('contasVigentesNoMes — prazo final da conta fixa', () => {
  const sem   = { id: 'a', amount: 100, endDate: null }
  const nov   = { id: 'b', amount: 200, endDate: parseDateInput('2026-11-30') }
  const ilegivel = { id: 'c', amount: 300, endDate: 'não é data' }
  const ids = (lista) => lista.map(b => b.id)

  test('sem prazo final a conta vale sempre', () => {
    expect(ids(contasVigentesNoMes([sem], 1, 2030))).toEqual(['a'])
  })

  test('vale até o mês do prazo, inclusive, e some no mês seguinte', () => {
    expect(ids(contasVigentesNoMes([nov], 10, 2026))).toEqual(['b'])
    expect(ids(contasVigentesNoMes([nov], 11, 2026))).toEqual(['b']) // o próprio mês do prazo (30/11)
    expect(ids(contasVigentesNoMes([nov], 12, 2026))).toEqual([])
    expect(ids(contasVigentesNoMes([nov], 1, 2027))).toEqual([])     // virada de ano
  })

  test('prazo no dia 1º (meia-noite de Brasília) vale no mês anterior e naquele mês, e só deixa de valer no mês seguinte', () => {
    const dia1 = { id: 'd', amount: 1, endDate: parseDateInput('2027-01-01') }
    expect(ids(contasVigentesNoMes([dia1], 12, 2026))).toEqual(['d'])
    expect(ids(contasVigentesNoMes([dia1], 1, 2027))).toEqual(['d'])
    expect(ids(contasVigentesNoMes([dia1], 2, 2027))).toEqual([])
  })

  test('prazo ilegível: na dúvida a conta continua valendo (nunca some dinheiro reservado por engano)', () => {
    expect(ids(contasVigentesNoMes([ilegivel], 6, 2030))).toEqual(['c'])
  })
})

describe('computeFixedCostsStatus com mês e ano', () => {
  const ativa    = { id: 'ativa', amount: 1000, endDate: null }
  const encerrada = { id: 'fim',  amount: 400,  endDate: parseDateInput('2026-12-31') }

  test('em janeiro a conta que acabou em dezembro não é reservada nem contada', () => {
    const r = computeFixedCostsStatus({ budgets: [ativa, encerrada], transactions: [], month: 1, year: 2027 })
    expect(r).toEqual({ totalFixedCosts: 1000, fixedCount: 1, unpaidFixedCosts: 1000, unpaidBudgetIds: ['ativa'] })
  })

  test('em dezembro (mês do prazo) as duas ainda valem', () => {
    const r = computeFixedCostsStatus({ budgets: [ativa, encerrada], transactions: [], month: 12, year: 2026 })
    expect(r.totalFixedCosts).toBe(1400)
    expect(r.unpaidBudgetIds).toEqual(['ativa', 'fim'])
  })

  test('sem mês e ano o resultado é o de sempre (todas as contas)', () => {
    const r = computeFixedCostsStatus({ budgets: [ativa, encerrada], transactions: [] })
    expect(r.totalFixedCosts).toBe(1400)
    expect(r.fixedCount).toBe(2)
  })

  test('conta que acabou mas foi paga no mês do prazo continua paga (não vira pendente em mês nenhum)', () => {
    const paga = [{ budgetId: 'fim', amount: 400 }]
    const dez = computeFixedCostsStatus({ budgets: [encerrada], transactions: paga, month: 12, year: 2026 })
    expect(dez.unpaidFixedCosts).toBe(0)
    const jan = computeFixedCostsStatus({ budgets: [encerrada], transactions: [], month: 1, year: 2027 })
    expect(jan).toEqual({ totalFixedCosts: 0, fixedCount: 0, unpaidFixedCosts: 0, unpaidBudgetIds: [] })
  })
})

describe('computeMonthMetrics — cada mês do histórico usa as contas que valiam naquele mês', () => {
  const budgets = [
    { id: 'aluguel', amount: 1500, endDate: null },
    { id: 'parcela', amount: 500,  endDate: parseDateInput('2026-11-30') },
  ]
  const saldo = (month, year) => computeMonthMetrics({ transactions: [], budgets, salary: 5000, month, year }).balance

  test('a parcela pesa até novembro e some a partir de dezembro', () => {
    expect(saldo(10, 2026)).toBe(5000 - 2000)
    expect(saldo(11, 2026)).toBe(5000 - 2000)
    expect(saldo(12, 2026)).toBe(5000 - 1500)
    expect(saldo(1, 2027)).toBe(5000 - 1500)
  })

  test('sem mês e ano mantém o comportamento antigo (todas as contas)', () => {
    expect(computeMonthMetrics({ transactions: [], budgets, salary: 5000 }).balance).toBe(5000 - 2000)
  })

  test('as contagens de contas pagas/total também ignoram a que acabou', () => {
    const m = computeMonthMetrics({ transactions: [{ type: 'expense', amount: 1500, category: 'fixed', budgetId: 'aluguel' }], budgets, salary: 5000, month: 1, year: 2027 })
    expect(m.fixedTotal).toBe(1)
    expect(m.fixedPaid).toBe(1)
    expect(m.unpaidFixedCosts).toBe(0)
  })
})

describe('rotas do Início e lançamento automático com conta de prazo encerrado', () => {
  const hoje = nowBrasilia()
  const mesPassado = shiftMonth(hoje, -1)
  const ativa     = { id: 'bud-ativa', name: 'Aluguel',  amount: 1000, endDate: null, dueDay: 5, userId: 'user-123' }
  const encerrada = { id: 'bud-fim',   name: 'Boleto TV', amount: 400,  endDate: fimDoMes(mesPassado), dueDay: 10, userId: 'user-123' }

  beforeEach(() => {
    prisma.user.findUnique.mockResolvedValue(mockUser())
    prisma.transaction.findMany.mockResolvedValue([])
    prisma.transaction.count.mockResolvedValue(0)
    prisma.categoryLimit.findMany.mockResolvedValue([])
    prisma.budget.findMany.mockResolvedValue([ativa, encerrada])
  })

  test('GET /summary: a conta encerrada não entra no saldo nem nas contas fixas', async () => {
    const res = await request(app).get('/api/transactions/summary').set(authHeader())
    expect(res.status).toBe(200)
    expect(res.body.totalFixedCosts).toBe(1000)
    expect(res.body.fixedCount).toBe(1)
    expect(res.body.unpaidFixedCosts).toBe(1000)
    expect(res.body.unpaidBudgetIds).toEqual(['bud-ativa'])
    expect(res.body.currentBalance).toBe(5000 - 1000)
    expect(res.body.autoLaunched).toBe(false)
  })

  test('GET /dashboard: mesmo resultado do summary; a lista de contas cadastradas continua inteira (dá para removê-la)', async () => {
    const res = await request(app).get('/api/transactions/dashboard').set(authHeader())
    expect(res.status).toBe(200)
    expect(res.body.summary.totalFixedCosts).toBe(1000)
    expect(res.body.summary.fixedCount).toBe(1)
    expect(res.body.summary.currentBalance).toBe(4000)
    expect(res.body.budgets.map(b => b.id)).toEqual(['bud-ativa', 'bud-fim'])
  })

  test('só a conta encerrada restou pendente: o aviso de lançar some (autoLaunched = true)', async () => {
    prisma.budget.findMany.mockResolvedValue([encerrada])
    const res = await request(app).get('/api/transactions/summary').set(authHeader())
    expect(res.body.unpaidFixedCosts).toBe(0)
    expect(res.body.autoLaunched).toBe(true)
    expect(res.body.currentBalance).toBe(5000)
  })

  test('POST /auto-launch: lança só a conta que vale no mês, nunca a encerrada', async () => {
    prisma.transaction.createMany.mockResolvedValue({ count: 1 })
    const res = await request(app).post('/api/transactions/auto-launch').set(authHeader())
    expect(res.status).toBe(200)
    expect(prisma.transaction.createMany).toHaveBeenCalledTimes(1)
    const { data } = prisma.transaction.createMany.mock.calls[0][0]
    expect(data.map(d => d.budgetId)).toEqual(['bud-ativa'])
  })

  test('POST /auto-launch: se todas as contas já acabaram, não cria nada e explica', async () => {
    prisma.budget.findMany.mockResolvedValue([encerrada])
    prisma.transaction.createMany.mockClear()
    const res = await request(app).post('/api/transactions/auto-launch').set(authHeader())
    expect(res.status).toBe(200)
    expect(res.body.alreadyLaunched).toBe(true)
    expect(res.body.message).toMatch(/prazo final/)
    expect(prisma.transaction.createMany).not.toHaveBeenCalled()
  })
})

describe('consultas que alimentam o histórico e os resumos trazem o prazo final (senão a conta encerrada volta a pesar em silêncio)', () => {
  const hoje = nowBrasilia()
  const mesPassado = shiftMonth(hoje, -1)
  const ativa     = { id: 'bud-ativa', name: 'Aluguel',  amount: 1000, endDate: null }
  const encerrada = { id: 'bud-fim',   name: 'Boleto TV', amount: 400,  endDate: fimDoMes(mesPassado) }

  beforeEach(() => {
    prisma.user.findUnique.mockResolvedValue(mockUser())
    prisma.transaction.findMany.mockResolvedValue([])
    prisma.goal.findMany.mockResolvedValue([])
    prisma.budget.findMany.mockResolvedValue([ativa, encerrada])
  })

  test('GET /monthly-history: pede o endDate e cada mês usa as contas que valiam nele', async () => {
    const res = await request(app).get('/api/transactions/monthly-history?months=2').set(authHeader())
    expect(res.status).toBe(200)
    const select = prisma.budget.findMany.mock.calls.at(-1)[0].select
    expect(select.endDate).toBe(true)
    // mês passado: as duas contas valiam (o prazo é o último dia dele) → 5000 - 1400; mês atual: só o aluguel → 5000 - 1000
    expect(res.body.map(m => m.saved)).toEqual([3600, 4000])
  })

  test('GET /monthly-recap: pede o endDate e conta só as contas do mês', async () => {
    const res = await request(app).get('/api/transactions/monthly-recap?offset=0').set(authHeader())
    expect(res.status).toBe(200)
    expect(prisma.budget.findMany.mock.calls.at(-1)[0].select.endDate).toBe(true)
    expect(res.body.fixedTotal).toBe(1)
  })
})

describe('pacote dos stories (SQL único) também respeita o prazo final', () => {
  const { buildStoriesBundle, loadStoriesRows } = require('../src/services/storiesBundle')

  test('a consulta SQL traz o endDate das contas', async () => {
    let texto = ''
    const fakePrisma = { $queryRaw: async (strings) => { texto = strings.join('?'); return [{ user: null }] } }
    await loadStoriesRows(fakePrisma, 'user-123', 2025)
    expect(texto).toMatch(/"endDate"[^]*FROM "Budget"/)
  })

  test('com o prazo vindo do SQL (texto ISO), a conta encerrada sai do resumo do mês', () => {
    const now = { month: 1, year: 2027 }
    const row = {
      user: { salary: 5000, autoLaunchMonth: null, autoLaunchYear: null },
      budgets: [
        { id: 'a', amount: 1000, endDate: null },
        { id: 'b', amount: 400,  endDate: '2026-12-31T03:00:00.000Z' },
      ],
      goals: [], transactions: [],
    }
    const bundle = buildStoriesBundle({ userId: 'user-123', row, now })
    expect(bundle.resumo[0].fixedTotal).toBe(1) // janeiro de 2027: só a conta sem prazo
    expect(bundle.resumo[1].fixedTotal).toBe(2) // dezembro de 2026: as duas ainda valiam
  })
})

