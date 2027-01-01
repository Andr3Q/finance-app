// ═══════════════════════════════════════════════════════
// 🏠 src/routes/budget.js — Contas Fixas Mensais
//
// Gerencia as contas fixas do usuário (aluguel, luz, etc.)
// e também permite atualizar o salário.
//
// Rotas (todas protegidas por JWT):
//   GET    /budget         → Lista todas as contas fixas
//   POST   /budget         → Adiciona nova conta fixa
//   PUT    /budget/:id     → Atualiza uma conta fixa
//   DELETE /budget/:id     → Remove uma conta fixa
//   POST   /budget/:id/pay → Marca uma conta fixa como paga este mês
//   PUT    /budget/salary  → Atualiza o salário mensal
// ═══════════════════════════════════════════════════════

const express        = require('express')
const prisma         = require('../lib/prisma')
const authMiddleware = require('../middleware/auth')

const { UUID_REGEX, MAX_AMOUNT, VALID_CATEGORIES } = require('../utils/constants')
const { parseDateInput, nowBrasilia, contasVigentesNoMes } = require('../utils/helpers')
const { reportError } = require('../lib/sentry')
const { payBudget } = require('../services/budgetPayment')

const router = express.Router()

// Prisma retorna Decimal como string — normaliza para number antes de enviar ao cliente
const normalizeBudget = (b) => ({ ...b, amount: Number(b.amount) })
const normalizeLimit  = (l) => ({ ...l, amount: Number(l.amount) })

router.use(authMiddleware)

// ── GET /budget ─────────────────────────────────────────
// Cada conta fixa vem com paidThisMonth — true quando já existe uma
// transação vinculada (budgetId) neste mês/ano, ver services/budgetPayment.js —
// e com vigenteNoMes — false quando o prazo final da conta já passou (ela continua na lista, para poder ser removida,
// mas não entra no total nem nas pendentes; ver contasVigentesNoMes).
router.get('/', async (req, res) => {
  try {
    const { month, year } = nowBrasilia()
    const [budgets, paidTxs] = await Promise.all([
      prisma.budget.findMany({ where: { userId: req.userId }, orderBy: { name: 'asc' } }),
      prisma.transaction.findMany({
        where:  { userId: req.userId, month, year, budgetId: { not: null } },
        select: { budgetId: true, amount: true, date: true },
      }),
    ])
    const paidByBudgetId = new Map(paidTxs.map(t => [t.budgetId, t]))
    res.json(budgets.map(b => {
      const paid = paidByBudgetId.get(b.id)
      return {
        ...normalizeBudget(b),
        vigenteNoMes:  contasVigentesNoMes([b], month, year).length === 1,
        paidThisMonth: !!paid,
        paidAmount:    paid ? Number(paid.amount) : null,
        paidDate:      paid ? paid.date : null,
      }
    }))
  } catch (error) {
    res.status(500).json({ error: 'Erro ao listar contas fixas.' })
  }
})

// ── POST /budget ────────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const { name, amount, dueDay, endDate } = req.body

    const parsedAmount = parseFloat(amount)
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({ error: 'Nome é obrigatório.' })
    }
    if (name.length > 100) {
      return res.status(400).json({ error: 'Nome deve ter no máximo 100 caracteres.' })
    }
    if (!isFinite(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ error: 'Valor deve ser maior que zero.' })
    }
    if (parsedAmount > MAX_AMOUNT) {
      return res.status(400).json({ error: 'Valor excede o limite permitido.' })
    }
    if (dueDay !== undefined && dueDay !== null) {
      const parsedDueDay = parseInt(dueDay, 10)
      if (!Number.isInteger(parsedDueDay) || parsedDueDay < 1 || parsedDueDay > 31) {
        return res.status(400).json({ error: 'Dia de vencimento deve ser entre 1 e 31.' })
      }
    }
    const parsedEndDate = (endDate !== undefined && endDate !== null) ? parseDateInput(endDate) : null
    if (endDate !== undefined && endDate !== null && !parsedEndDate) {
      return res.status(400).json({ error: 'Data de encerramento inválida.' })
    }

    // Plano efetivo já calculado pelo authMiddleware (considera planExpiresAt/trialEndsAt) — C-01
    const userData = await prisma.user.findUnique({
      where:  { id: req.userId },
      select: { _count: { select: { budgets: true } } }
    })
    if (req.userPlan === 'free' && userData._count.budgets >= 15) {
      return res.status(403).json({
        error: 'Limite de 15 contas fixas atingido no plano Gratuito.',
        limitReached: true,
        plan: 'free'
      })
    }
    if (req.userPlan === 'pro' && userData._count.budgets >= 35) {
      return res.status(403).json({
        error: 'Limite de 35 contas fixas atingido no plano Pro.',
        limitReached: true,
        plan: 'pro'
      })
    }

    const createData = { name: name.trim(), amount: parsedAmount, userId: req.userId }
    if (dueDay !== undefined && dueDay !== null) createData.dueDay = parseInt(dueDay, 10)
    if (parsedEndDate) createData.endDate = parsedEndDate

    const budget = await prisma.budget.create({ data: createData })
    res.status(201).json(normalizeBudget(budget))
  } catch (error) {
    res.status(500).json({ error: 'Erro ao criar conta fixa.' })
  }
})

// ── PUT /budget/salary ──────────────────────────────────
// Atualiza o salário — deve vir ANTES do /:id para não conflitar
router.put('/salary', async (req, res) => {
  try {
    const { salary } = req.body

    const parsed = parseFloat(salary)
    if (!isFinite(parsed) || parsed < 0) {
      return res.status(400).json({ error: 'Salário inválido.' })
    }
    if (parsed > 999_999_999.99) {
      return res.status(400).json({ error: 'Salário excede o limite permitido.' })
    }

    const user = await prisma.user.update({
      where: { id: req.userId },
      data:  { salary: parsed }
    })
    res.json({ salary: Number(user.salary) })
  } catch (error) {
    res.status(500).json({ error: 'Erro ao atualizar salário.' })
  }
})

// ── PUT /budget/:id ─────────────────────────────────────
router.put('/:id', async (req, res) => {
  const { id } = req.params
  if (!UUID_REGEX.test(id)) return res.status(400).json({ error: 'ID inválido.' })

  const { name, amount, dueDay, endDate } = req.body
  const updateData = {}

  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length === 0 || name.length > 100) {
      return res.status(400).json({ error: 'Nome inválido.' })
    }
    updateData.name = name.trim()
  }
  if (amount !== undefined) {
    const parsed = parseFloat(amount)
    if (!isFinite(parsed) || parsed <= 0) {
      return res.status(400).json({ error: 'Valor deve ser maior que zero.' })
    }
    if (parsed > MAX_AMOUNT) {
      return res.status(400).json({ error: 'Valor excede o limite permitido.' })
    }
    updateData.amount = parsed
  }
  if (dueDay !== undefined) {
    if (dueDay === null) {
      updateData.dueDay = null
    } else {
      const parsedDueDay = parseInt(dueDay, 10)
      if (!Number.isInteger(parsedDueDay) || parsedDueDay < 1 || parsedDueDay > 31) {
        return res.status(400).json({ error: 'Dia de vencimento deve ser entre 1 e 31.' })
      }
      updateData.dueDay = parsedDueDay
    }
  }

  if (endDate !== undefined) {
    if (endDate === null) {
      updateData.endDate = null
      updateData.endDateNotifSent = false  // resetar ao remover data
    } else {
      const parsedEndDate = parseDateInput(endDate)
      if (!parsedEndDate) {
        return res.status(400).json({ error: 'Data de encerramento inválida.' })
      }
      updateData.endDate = parsedEndDate
      updateData.endDateNotifSent = false  // resetar ao alterar data
    }
  }

  if (Object.keys(updateData).length === 0) {
    return res.status(400).json({ error: 'Nenhum campo para atualizar.' })
  }

  try {
    // update com userId na where = ownership check + update em 1 query (sem findFirst prévio)
    const budget = await prisma.budget.update({ where: { id, userId: req.userId }, data: updateData })
    res.json(normalizeBudget(budget))
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Conta fixa não encontrada.' })
    reportError(err, { tag: 'Erro ao atualizar conta fixa' })
    res.status(500).json({ error: 'Erro ao atualizar conta fixa.' })
  }
})

// ── POST /budget/:id/pay ────────────────────────────────
// Marca uma conta fixa como paga este mês, criando a transação vinculada
// (budgetId). Mesma lógica usada pela ferramenta de IA pay_fixed_bill — ver
// services/budgetPayment.js. auto-launch ("Lançar agora") pula contas que já
// têm transação vinculada no mês, então esse caminho e o automático nunca
// mais duplicam a mesma conta.
router.post('/:id/pay', async (req, res) => {
  const { id } = req.params
  if (!UUID_REGEX.test(id)) return res.status(400).json({ error: 'ID inválido.' })

  const { amount, date } = req.body
  if (amount !== undefined && amount !== null) {
    const parsed = parseFloat(amount)
    if (!isFinite(parsed) || parsed <= 0) return res.status(400).json({ error: 'Valor deve ser maior que zero.' })
  }

  try {
    const result = await payBudget({
      userId:        req.userId,
      budgetId:      id,
      amount:        (amount !== undefined && amount !== null) ? parseFloat(amount) : null,
      dateStr:       date ?? null,
      effectivePlan: req.userPlan,
    })
    if (!result.ok) {
      const body = { error: result.error }
      if (result.limitReached) { body.limitReached = true; body.plan = result.plan }
      if (result.alreadyPaid)  body.alreadyPaid = true
      return res.status(result.status).json(body)
    }
    res.status(201).json({
      message:     `${result.budget.name} marcada como paga.`,
      transaction: { ...result.transaction, amount: Number(result.transaction.amount) },
    })
  } catch (error) {
    reportError(error, { tag: 'Erro ao pagar conta fixa' })
    res.status(500).json({ error: 'Erro ao registrar pagamento da conta fixa.' })
  }
})

// ── DELETE /budget/:id ──────────────────────────────────
router.delete('/:id', async (req, res) => {
  const { id } = req.params
  if (!UUID_REGEX.test(id)) return res.status(400).json({ error: 'ID inválido.' })
  try {
    // deleteMany com userId = ownership check em 1 query (sem findFirst prévio)
    const result = await prisma.budget.deleteMany({ where: { id, userId: req.userId } })
    if (result.count === 0) return res.status(404).json({ error: 'Conta fixa não encontrada.' })
    res.json({ message: 'Conta fixa removida.' })
  } catch (error) {
    reportError(error, { tag: 'Erro ao remover conta fixa' })
    res.status(500).json({ error: 'Erro ao remover conta fixa.' })
  }
})

// ── GET /budget/category-limits ────────────────────────
// Lista todos os limites por categoria do usuário
router.get('/category-limits', async (req, res) => {
  try {
    const limits = await prisma.categoryLimit.findMany({ where: { userId: req.userId } })
    res.json(limits.map(normalizeLimit))
  } catch (error) {
    res.status(500).json({ error: 'Erro ao listar limites.' })
  }
})

// ── POST /budget/category-limits ───────────────────────
// Cria ou atualiza o limite de uma categoria (upsert)
router.post('/category-limits', async (req, res) => {
  try {
    const { category, amount } = req.body
    if (!category || amount === undefined || amount === null) {
      return res.status(400).json({ error: 'Categoria e valor são obrigatórios.' })
    }
    if (!VALID_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Categoria inválida.' })
    }
    const parsedCatAmount = parseFloat(amount)
    if (!isFinite(parsedCatAmount) || parsedCatAmount <= 0) {
      return res.status(400).json({ error: 'Valor deve ser maior que zero.' })
    }
    if (parsedCatAmount > MAX_AMOUNT) {
      return res.status(400).json({ error: 'Valor excede o limite permitido.' })
    }

    // Limites por categoria são exclusivos do plano Pro/Elite.
    // Plano efetivo já calculado pelo authMiddleware (considera planExpiresAt/trialEndsAt) — C-01
    if (req.userPlan === 'free') {
      return res.status(403).json({
        error: 'Limites por categoria são exclusivos do plano Pro.',
        limitReached: true,
        plan: 'free'
      })
    }
    // upsert = cria se não existe, atualiza se já existe
    const limit = await prisma.categoryLimit.upsert({
      where:  { userId_category: { userId: req.userId, category } },
      update: { amount: parsedCatAmount },
      create: { category, amount: parsedCatAmount, userId: req.userId }
    })
    res.json(normalizeLimit(limit))
  } catch (error) {
    res.status(500).json({ error: 'Erro ao salvar limite.' })
  }
})

// ── DELETE /budget/category-limits/:category ────────────
// Remove o limite de uma categoria
router.delete('/category-limits/:category', async (req, res) => {
  try {
    if (!VALID_CATEGORIES.includes(req.params.category)) {
      return res.status(400).json({ error: 'Categoria inválida.' })
    }
    await prisma.categoryLimit.deleteMany({
      where: { userId: req.userId, category: req.params.category }
    })
    res.json({ message: 'Limite removido.' })
  } catch (error) {
    res.status(500).json({ error: 'Erro ao remover limite.' })
  }
})

module.exports = router
