// ── Sentry — inicializar antes de qualquer require de rota ──────────
// Require CONDICIONAL: @sentry/node v10 usa OpenTelemetry que patcha o
// sistema de módulos no load-time. Só carregamos quando SENTRY_DSN está
// definido — isso evita interferência com Jest (que nunca define SENTRY_DSN).
// Precisa ser um dos primeiros requires de server.js (antes de express e
// das rotas) pra instrumentação automática funcionar.

// Privacidade (app financeiro, LGPD): o Sentry anexa por conta própria dados da requisição que falhou. Aqui nada disso sai:
// sem corpo (senha, valores, e-mails), sem cookies (a sessão), sem cabeçalhos, sem query string (tokens/utm), sem usuário/IP.
// Sobra o que serve para achar o defeito: método, caminho, erro, pilha, e o contexto que o próprio código escolhe enviar.
function scrubEvent(event) {
  if (event.request) {
    delete event.request.data
    delete event.request.cookies
    delete event.request.headers
    delete event.request.query_string
    if (typeof event.request.url === 'string') event.request.url = event.request.url.split('?')[0]
  }
  delete event.user
  return event
}

// Migalhas (o que aconteceu antes do erro): as de console podem repetir texto de erro com dado de gente; as de rede perdem a query.
function scrubBreadcrumb(breadcrumb) {
  if (breadcrumb.category === 'console') return null
  if (breadcrumb.data && typeof breadcrumb.data.url === 'string') {
    breadcrumb.data = { ...breadcrumb.data, url: breadcrumb.data.url.split('?')[0] }
  }
  return breadcrumb
}

let Sentry = null
if (process.env.SENTRY_DSN) {
  Sentry = require('@sentry/node')
  Sentry.init({
    dsn:              process.env.SENTRY_DSN,
    // SENTRY_ENVIRONMENT separa produção de homologação nos alertas; K_REVISION é a revisão do Cloud Run (liga o erro ao deploy).
    environment:      process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'production',
    release:          process.env.K_REVISION || undefined,
    sendDefaultPii:   false,
    beforeSend:       scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
    tracesSampleRate: 0.1, // 10% das requisições (quota free: 10k/mês)
  })
}

// As rotas legadas (fora do domínio Goals) capturam o próprio erro em
// try/catch e respondem direto com res.status(...).json(...) — nunca
// chamam next(err), então nunca passavam pelo Sentry.setupExpressErrorHandler
// (server.js). Esse helper fecha essa lacuna sem precisar migrar as rotas
// pra arquitetura nova: chama no lugar de console.error cru no catch.
function reportError(err, context = {}) {
  console.error(context.tag || '[ERROR]', err.message)
  if (Sentry) Sentry.captureException(err, { extra: context })
}

module.exports = { Sentry, reportError, scrubEvent, scrubBreadcrumb }
