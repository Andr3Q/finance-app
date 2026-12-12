'use strict'
// E-mail ÚNICO de reativação ("volte ao Nancy") para as contas com e-mail confirmado.
// Não roda sozinho: só quando alguém dispara o workflow "E-mail de reativação" (POST /api/cron/reengagement). Três modos:
//   contagem → só números (quantas contas entram, quantas ficam de fora e por quê). Não envia nada.
//   previa   → manda UM e-mail de teste, com "[PRÉVIA]" no assunto, para uma conta que já existe (não marca ninguém).
//   enviar   → manda para todas as elegíveis, até o TETO informado (o número aprovado antes, lido da contagem).
// Elegível = e-mail confirmado + não pediu para parar (marketingEmailOptOut) + ainda não recebeu (reengageEmailSentAt).
// Alcance 'todos' (explícito) também inclui as contas de e-mail não confirmado, para a 2ª fase, em lotes.
// Mesmo molde do resumo semanal: a reserva (reengageEmailSentAt) é gravada ANTES de enviar e de forma condicional,
// então duas execuções ao mesmo tempo não duplicam e, no pior caso (falha depois de enviar), a pessoa NÃO recebe duas vezes.

const prisma = require('../lib/prisma')
const { sendReengagementEmail } = require('../services/emailService')
const { linkDeDescadastro } = require('../utils/unsubscribe')

const PAGE = 200
// Uma chamada roda dentro de UMA requisição do Cloud Run (limite de 300 s) e a Resend aceita ~2 pedidos por segundo:
// cada chamada tem um orçamento de tempo e devolve `done: false` quando não deu para terminar (o workflow chama de novo).
const BUDGET_MS = 240_000
const PACE_MS   = 600
const MAX_CONSECUTIVE_ERRORS = 5 // falha sistêmica (cota da Resend, chave inválida): para em vez de martelar a API
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

const IMAGEM_DO_EMAIL = '/email/reativacao.jpg' // arquivo em frontend/public/email/ (servido pelo próprio app)

const ELEGIVEIS = { emailVerified: true, marketingEmailOptOut: false, reengageEmailSentAt: null }
// 2ª fase (só com alcance 'todos', sempre explícito): contas cujo e-mail NUNCA foi confirmado. O endereço pode estar digitado
// errado (devolução na Resend, que pede < 4% e pode pausar a conta inteira, inclusive os e-mails de senha e de login).
// Por isso o padrão continua sendo só os confirmados e o envio dessa fase é em lotes (o teto `max` é cumulativo).
const ELEGIVEIS_TODOS = { marketingEmailOptOut: false, reengageEmailSentAt: null }
const ALCANCES = { confirmados: ELEGIVEIS, todos: ELEGIVEIS_TODOS }

function urlDaImagem() {
  const base = (process.env.APP_URL || 'https://finance-app-1042158013294.southamerica-east1.run.app').replace(/\/+$/, '')
  return `${base}${IMAGEM_DO_EMAIL}`
}

// Só números, nunca e-mail nem nome.
async function contarPublico() {
  const total          = await prisma.user.count()
  const elegiveis      = await prisma.user.count({ where: ELEGIVEIS })
  const naoConfirmados = await prisma.user.count({ where: { emailVerified: false } })
  const descadastrados = await prisma.user.count({ where: { emailVerified: true, marketingEmailOptOut: true } })
  const jaEnviados     = await prisma.user.count({ where: { reengageEmailSentAt: { not: null } } })
  const elegiveisTodos = await prisma.user.count({ where: ELEGIVEIS_TODOS }) // inclui as de e-mail não confirmado (alcance "todos")
  return { total, elegiveis, naoConfirmados, descadastrados, jaEnviados, elegiveisTodos }
}

// A prévia só vai para uma conta que já existe (nunca para um endereço qualquer): o segredo do cron não vira "disparador de
// e-mail para qualquer um". Não marca reengageEmailSentAt, então a pessoa ainda recebe o e-mail de verdade depois.
async function enviarPrevia(to) {
  const email = String(to ?? '').trim().toLowerCase()
  if (!email) return { ok: false }
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true, email: true } })
  if (!user) return { ok: false }
  await sendReengagementEmail(user.email, user.name, { unsubscribeUrl: linkDeDescadastro(user.id), imageUrl: urlDaImagem(), preview: true })
  return { ok: true }
}

async function enviarParaUsuario(user, now, imageUrl, max, filtro) {
  const reservou = await prisma.user.updateMany({ where: { id: user.id, ...filtro }, data: { reengageEmailSentAt: now } })
  if (!reservou || reservou.count !== 1) return 'skipped'
  // TETO conferido DEPOIS de reservar e contra o total do banco, não contra um contador local da execução: duas execuções
  // ao mesmo tempo enxergam a reserva uma da outra, e quem passar do teto devolve a sua e para. No pior caso as duas
  // devolvem (sobra uma conta sem e-mail), nunca passa do número aprovado.
  const reservadas = await prisma.user.count({ where: { reengageEmailSentAt: { not: null } } })
  if (reservadas > max) {
    await prisma.user.updateMany({ where: { id: user.id, reengageEmailSentAt: now }, data: { reengageEmailSentAt: null } })
    return 'teto'
  }
  try {
    await sendReengagementEmail(user.email, user.name, { unsubscribeUrl: linkDeDescadastro(user.id), imageUrl })
  } catch (err) {
    // A Resend RECUSOU o envio (cota, remetente, chave): o e-mail não saiu, então devolve a reserva para tentar de novo na
    // próxima chamada. Qualquer outro erro (ex.: tempo esgotado depois de enviar) mantém a reserva: pior caso é a pessoa
    // não receber, nunca receber duas vezes.
    if (/^Resend rejeitou/.test(String(err?.message))) {
      await prisma.user.updateMany({ where: { id: user.id, reengageEmailSentAt: now }, data: { reengageEmailSentAt: null } }).catch(() => {})
    }
    throw err
  }
  return 'sent'
}

async function sweepReengagement(now = new Date(), { max, alcance = 'confirmados', imageUrl = urlDaImagem(), budgetMs = BUDGET_MS, paceMs = PACE_MS, sleepFn = sleep, onError = () => {} } = {}) {
  const filtro = ALCANCES[alcance]
  if (!filtro) throw new Error(`sweepReengagement: alcance inválido (${String(alcance)})`)
  const result = { sent: 0, skipped: 0, errors: 0, done: true }
  // TETO: no máximo `max` e-mails da campanha inteira (somando as chamadas anteriores). Se alguém criar conta depois da
  // contagem aprovada, ela fica de fora em vez de receber um e-mail que ninguém aprovou. A conferência de verdade é a de
  // dentro de enviarParaUsuario (depois de cada reserva); esta só evita nem começar quando o teto já foi atingido.
  const jaReservadas = await prisma.user.count({ where: { reengageEmailSentAt: { not: null } } })
  if (jaReservadas >= max) { result.limitReached = true; return result }

  const started = Date.now()
  let consecutiveErrors = 0
  let cursor = null

  for (;;) {
    const users = await prisma.user.findMany({
      where:   { ...filtro, ...(cursor ? { id: { gt: cursor } } : {}) },
      select:  { id: true, email: true, name: true },
      orderBy: { id: 'asc' },
      take:    PAGE,
    })
    if (!users.length) break

    for (const user of users) {
      if (Date.now() - started > budgetMs) { result.done = false; return result } // sem tempo: a próxima chamada continua
      try {
        const r = await enviarParaUsuario(user, now, imageUrl, max, filtro)
        consecutiveErrors = 0
        if (r === 'teto') { result.limitReached = true; return result }
        if (r === 'sent') { result.sent++; if (paceMs > 0) await sleepFn(paceMs) }
        else result.skipped++
      } catch (err) {
        result.errors++
        consecutiveErrors++
        onError(err, user.id)
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) { result.done = false; result.aborted = 'erros seguidos'; return result }
      }
    }
    cursor = users[users.length - 1].id
    if (users.length < PAGE) break
  }
  return result
}

module.exports = { contarPublico, enviarPrevia, sweepReengagement, urlDaImagem, IMAGEM_DO_EMAIL, ELEGIVEIS, ELEGIVEIS_TODOS }
