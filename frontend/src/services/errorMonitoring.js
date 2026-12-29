// ── Monitoramento de erros do navegador (Sentry) ────────────────────
// Só liga se VITE_SENTRY_DSN existir no build (sem ela o app funciona igual e o Sentry nem é baixado).
// O SDK é carregado DEPOIS que a tela abriu (import dinâmico): não entra no caminho da abertura do app.
// Erros dos primeiros instantes, antes do SDK chegar, quem cobre é o vigia de abertura (public/boot-guard.js).
//
// Privacidade (app financeiro, LGPD) — mesma regra do backend (backend/src/lib/sentry.js): nada de dado de gente sai.
// Sem usuário/IP, sem cookies, sem cabeçalhos (só o navegador, pra saber qual falha), sem corpo de requisição,
// sem query string nem #fragmento (links de redefinir senha e confirmar e-mail levam o token na URL),
// sem texto de console nem de cliques. Sobra: erro, pilha, caminho da página, ambiente e versão do deploy.
// Sem Replay (gravar a tela de um app financeiro está fora de questão) e sem rastreio de desempenho.

// Endereço sem ?query e sem #fragmento.
export function limparUrl(url) {
  if (typeof url !== 'string') return url
  return url.split('#')[0].split('?')[0]
}

// Separa os alertas: o mesmo build roda na homologação e na produção, então o ambiente vem do endereço aberto.
export function ambienteDoEndereco(hostname) {
  const h = String(hostname || '').toLowerCase()
  if (!h) return 'desconhecido'
  if (h === 'localhost' || h === '127.0.0.1' || h.endsWith('.local')) return 'development'
  if (h.includes('staging')) return 'staging'
  return 'production'
}

export function scrubEvent(event) {
  if (event.request) {
    const ua = event.request.headers?.['User-Agent']
    delete event.request.data
    delete event.request.cookies
    delete event.request.query_string
    event.request.headers = ua ? { 'User-Agent': ua } : undefined
    if (typeof event.request.url === 'string') event.request.url = limparUrl(event.request.url)
  }
  delete event.user
  return event
}

// Migalhas (o que aconteceu antes do erro): console e cliques podem repetir texto digitado ou valores; as de rede e de navegação perdem a query.
export function scrubBreadcrumb(breadcrumb) {
  if (breadcrumb.category === 'console' || breadcrumb.category?.startsWith('ui.')) return null
  if (breadcrumb.data) {
    const data = { ...breadcrumb.data }
    for (const campo of ['url', 'from', 'to']) {
      if (typeof data[campo] === 'string') data[campo] = limparUrl(data[campo])
    }
    breadcrumb.data = data
  }
  return breadcrumb
}

// Ruído que não é defeito nosso e gastaria a cota grátis (5 mil erros por mês).
export const IGNORAR_ERROS = [
  'ResizeObserver loop limit exceeded',
  'ResizeObserver loop completed with undelivered notifications',
  // Aba aberta antes de um deploy: o app já se recarrega sozinho (ErrorBoundary / lazyWithReload).
  /dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
  // Sem rede ou rede ruim do aparelho da pessoa.
  'Failed to fetch',
  'Load failed',
  'NetworkError when attempting to fetch resource',
  'Network Error',
  // Registro/atualização do Service Worker (o public/pwa-init.js de hoje já trata a falha; abas e builds antigos ainda mandam): com rede oscilando ou a página navegando, o Safari
  // ("Script …/sw.js load failed") e o Chrome ("Failed to register/update a ServiceWorker…") rejeitam a promessa. O app segue normal
  // e tenta de novo na próxima abertura; seria só ruído gastando a cota.
  /\/sw\.js load failed/i,
  /Failed to (register|update) a ServiceWorker/i,
]
// Erros que vêm de extensões do navegador, não do nosso código.
export const IGNORAR_URLS = [/^chrome-extension:\/\//i, /^moz-extension:\/\//i, /^safari-(web-)?extension:\/\//i, /^webkit-masked-url:/i]

// Trava de segurança: um erro em loop não pode esgotar a cota do mês numa sessão só.
export const MAX_EVENTOS_POR_SESSAO = 20
let enviados = 0
export function limitarPorSessao(event) {
  enviados += 1
  return enviados > MAX_EVENTOS_POR_SESSAO ? null : event
}

let sentryPromise = null
let carregando = false // true enquanto o arquivo do SDK está sendo baixado
// O build embrulha todo import dinâmico num ajudante do Vite que, se o download falha, dispara `vite:preloadError`; e o ouvinte de
// main.jsx responde recarregando a página (pensando em deploy novo). Para o monitoramento isso seria um erro: rede ruim ou extensão
// bloqueando o arquivo não pode recarregar a tela de quem está usando o app. O ouvinte pergunta aqui. (Sinalizador e não o nome do arquivo:
// o Safari não informa o arquivo na mensagem de erro.)
export function monitoramentoCarregando() { return carregando }
const pendentes = [] // erros de tela que aconteceram antes de o SDK terminar de carregar (no máximo 5)

function enviarErroDeTela(Sentry, error, info) {
  Sentry.captureException(error, {
    tags: { origem: 'ErrorBoundary' },
    contexts: info?.componentStack ? { react: { componentStack: info.componentStack } } : undefined,
  })
}

// Liga o monitoramento. Devolve uma promessa (true = ligou) que nunca rejeita: monitorar não pode derrubar o app.
export function initErrorMonitoring({
  dsn = import.meta.env.VITE_SENTRY_DSN,
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
  release = import.meta.env.VITE_APP_RELEASE,
} = {}) {
  if (!dsn) return Promise.resolve(false)
  if (!sentryPromise) {
    carregando = true
    sentryPromise = import('./sentryLazy.js')
      .then((Sentry) => {
        Sentry.init({
          dsn,
          environment: ambienteDoEndereco(hostname),
          release: release || undefined,
          sendDefaultPii: false,
          maxBreadcrumbs: 30,
          ignoreErrors: IGNORAR_ERROS,
          denyUrls: IGNORAR_URLS,
          beforeSend: (event) => limitarPorSessao(scrubEvent(event)),
          beforeBreadcrumb: scrubBreadcrumb,
          // Sem sessões de "saúde da versão" e sem migalhas de console/cliques (ver o topo do arquivo).
          integrations: (defaults) => [
            ...defaults.filter((i) => i.name !== 'BrowserSession' && i.name !== 'Breadcrumbs'),
            Sentry.breadcrumbsIntegration({ console: false, dom: false, fetch: true, history: true, xhr: true }),
          ],
        })
        while (pendentes.length) enviarErroDeTela(Sentry, ...pendentes.shift())
        return Sentry
      })
      .catch(() => null) // sem rede ou bloqueado por extensão: o app segue sem monitoramento
      .finally(() => { carregando = false })
  }
  return sentryPromise.then(Boolean)
}

// Chamado pelo ErrorBoundary: o React captura o erro de tela e ele nunca chegaria ao Sentry sozinho.
export function reportReactError(error, info) {
  try {
    if (!sentryPromise) {
      if (pendentes.length < 5) pendentes.push([error, info]) // sem DSN nunca é enviado: só ocupa 5 posições
      return
    }
    sentryPromise.then((Sentry) => { if (Sentry) enviarErroDeTela(Sentry, error, info) })
  } catch { /* o aviso nunca pode quebrar a tela de erro */ }
}

