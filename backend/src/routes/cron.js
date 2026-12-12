// Rota exclusiva para gatilhos de jobs agendados (GitHub Actions cron).
// Protegida por x-cron-secret (segredo dedicado, nunca exposto ao browser —
// separado do MONITOR_SECRET porque tem um propósito diferente: disparar
// efeitos colaterais reais, como envio de e-mail em massa, não só ler dados).

const express = require('express')
const crypto  = require('crypto')
const { sweepPendingPlanReminders } = require('../jobs/planReminders')
const { sweepWeeklyDigests } = require('../jobs/weeklyDigest')
const { contarPublico, enviarPrevia, sweepReengagement } = require('../jobs/reengagementEmail')
const { reportError } = require('../lib/sentry')
const { withResponseTimeout } = require('../lib/responseTimeout')

const router = express.Router()

// Middleware: valida x-cron-secret com comparação em tempo constante
// (mesmo padrão de backend/src/routes/monitor.js)
router.use((req, res, next) => {
  const secret = process.env.CRON_SECRET
  if (!secret) return res.status(503).json({ error: 'CRON_SECRET não configurado.' })
  const provided = Buffer.from(req.headers['x-cron-secret'] || '')
  const expected = Buffer.from(secret)
  const valid = provided.length === expected.length &&
    crypto.timingSafeEqual(provided, expected)
  if (!valid) return res.status(401).json({ error: 'Não autorizado.' })
  next()
})

// POST /api/cron/plan-reminders
// Varredura diária de lembretes de vencimento (trial e renovação de plano
// pago) — cobre todos os usuários, não só quem abre o app.
router.post('/plan-reminders', async (req, res) => {
  try {
    const result = await sweepPendingPlanReminders()
    res.json({ ts: new Date().toISOString(), ...result })
  } catch (err) {
    reportError(err, { tag: '[cron] plan-reminders' })
    res.status(500).json({ error: 'Erro na varredura de lembretes.' })
  }
})

// POST /api/cron/weekly-digest
// Resumo semanal por e-mail (segunda-feira de manhã) — só para quem ligou "Relatório por e-mail" em Preferências.
router.post('/weekly-digest', async (req, res) => {
  try {
    const result = await sweepWeeklyDigests()
    res.json({ ts: new Date().toISOString(), ...result })
  } catch (err) {
    reportError(err, { tag: '[cron] weekly-digest' })
    res.status(500).json({ error: 'Erro no envio do resumo semanal.' })
  }
})

// POST /api/cron/reengagement  { modo: 'contagem' | 'previa' | 'enviar', to?, max? }
// E-mail único de reativação (disparo MANUAL pelo workflow "E-mail de reativação"; nenhum agendamento chama isto).
//   contagem → só números.  previa → um e-mail de teste para uma conta existente (`to`).
//   enviar → para as elegíveis, até o teto `max` (cumulativo da campanha). `alcance`: confirmados (padrão) | todos (inclui e-mail não confirmado).
// Janela de 285 s (o Cloud Run corta em 300 s): o limite global de 30 s derrubava a resposta no meio do envio e, com a CPU
// reduzida fora das requisições, o laço ficava parado. O job tem orçamento de 240 s e devolve `done: false` se não terminar.
router.post('/reengagement', withResponseTimeout(285_000), async (req, res) => {
  const { modo = 'contagem', to, max, alcance = 'confirmados' } = req.body || {}
  try {
    if (modo === 'contagem') return res.json({ ts: new Date().toISOString(), modo, ...(await contarPublico()) })

    if (modo === 'previa') {
      if (typeof to !== 'string' || !to.includes('@')) return res.status(400).json({ error: 'Informe o destinatário da prévia (to).' })
      const r = await enviarPrevia(to)
      if (!r.ok) return res.status(404).json({ error: 'Não há conta com esse e-mail para a prévia.' })
      return res.json({ ts: new Date().toISOString(), modo, ok: true })
    }

    if (modo === 'enviar') {
      const teto = Number(max)
      if (!Number.isInteger(teto) || teto < 1 || teto > 100000) return res.status(400).json({ error: 'Informe o teto de e-mails (max), um número inteiro maior que zero.' })
      if (alcance !== 'confirmados' && alcance !== 'todos') return res.status(400).json({ error: 'alcance inválido (use confirmados ou todos).' })
      const result = await sweepReengagement(new Date(), { max: teto, alcance, onError: (err, userId) => reportError(err, { tag: '[reengagement] envio', userId }) })
      return res.json({ ts: new Date().toISOString(), modo, max: teto, alcance, ...result })
    }

    return res.status(400).json({ error: 'modo inválido (use contagem, previa ou enviar).' })
  } catch (err) {
    reportError(err, { tag: '[cron] reengagement' })
    res.status(500).json({ error: 'Erro no envio da reativação.' })
  }
})

module.exports = router
