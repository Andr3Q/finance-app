// ═══════════════════════════════════════════════════════
// 🚀 src/server.js — Ponto de Entrada do Backend
// ═══════════════════════════════════════════════════════

// Ignora SIGPIPE globalmente — libpq (Prisma) e subprocessos nativos (trivy, npm)
// podem gerar SIGPIPE em conexões TCP/pipes quebrados. Sem este handler o processo morre.
process.on('SIGPIPE', () => {})

// Monorepo: tenta .env no CWD (docker-compose / produção); se não encontrar,
// busca na raiz do projeto (desenvolvimento direto via `npm run dev:backend`)
const path = require('path')
require('dotenv').config()
if (!process.env.DATABASE_URL) {
  require('dotenv').config({ path: path.resolve(__dirname, '../../.env') })
}

// ── Sentry — inicializar antes de qualquer require de rota ──────────
// (comentário completo do motivo em lib/sentry.js — precisa rodar aqui em
// cima, antes de express/rotas, pra instrumentação automática funcionar)
const { Sentry } = require('./lib/sentry')

// ── Validação de variáveis obrigatórias na inicialização ─
const REQUIRED_ENV = ['JWT_SECRET', 'DATABASE_URL']
const missing = REQUIRED_ENV.filter(k => !process.env[k])
if (missing.length) {
  console.error(`[FATAL] Variáveis de ambiente ausentes: ${missing.join(', ')}`)
  process.exit(1)
}

const express      = require('express')
const cors         = require('cors')
const helmet       = require('helmet')
const compression  = require('compression')
const cookieParser = require('cookie-parser')
const crypto       = require('crypto')

const { apiLimiter, staticLimiter } = require('./middleware/rateLimiter')
const { clientIpMiddleware } = require('./middleware/clientIp')
const { staticAssets } = require('./middleware/staticAssets')
const { permitirEmbutir } = require('./middleware/publicImage')
const { stagingGate, gateDeniedLimiter } = require('./middleware/stagingGate')
const authRoutes          = require('./routes/auth')
const transactionRoutes   = require('./routes/transactions')
const budgetRoutes        = require('./routes/budget')
const reportRoutes        = require('./routes/reports')
const notificationRoutes  = require('./routes/notifications')
const agentRoutes         = require('./routes/agent')
const goalRoutes          = require('./interfaces/http/routes/goals')
const installmentRoutes   = require('./routes/installments')
const sheetRoutes         = require('./routes/sheet')
const analyzerRoutes      = require('./routes/analyzer')
const paymentRoutes       = require('./routes/payments')
const twoFactorRoutes     = require('./routes/twoFactor')
const monitorRoutes       = require('./routes/monitor')
const clientLogRoutes     = require('./routes/clientLog')
const adminRoutes         = require('./routes/admin')
const cronRoutes          = require('./routes/cron')
const unsubscribeRoutes   = require('./routes/unsubscribe')
const errorHandler        = require('./interfaces/http/middlewares/errorHandler')

// ── Logger estruturado (pino) ───────────────────────────
const logger = require('./lib/logger')
const seoPages = require('./lib/seoPages')


const app        = express()
const PORT       = process.env.PORT || 3001
const isProd     = process.env.NODE_ENV === 'production'
const publicPath = path.join(__dirname, '../public')

// Cloud Run senta atrás de um proxy — necessário para o rate-limit
// identificar IPs corretamente pelo X-Forwarded-For
app.set('trust proxy', 1)

// IP real do visitante (req.clientIp): vem do Worker do Cloudflare com segredo; senão cai em req.ip. Antes dos limitadores.
app.use(clientIpMiddleware)

// ── Request ID — rastreamento de logs por requisição ───
// Cada request recebe um UUID único. Retornado no header X-Request-Id
// para correlacionar erros do frontend com logs do Cloud Run.
app.use((req, res, next) => {
  const id = crypto.randomUUID()
  req.id = id
  res.setHeader('X-Request-Id', id)
  next()
})

// ── Request logging estruturado ─────────────────────────
// Registra cada resposta com método, path, status e latência.
// Em produção o JSON vai para Cloud Run → GCP Log Explorer.
app.use((req, res, next) => {
  const start = Date.now()
  res.on('finish', () => {
    logger.info({ method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start, reqId: req.id })
  })
  next()
})

// ── Compressão ──────────────────────────────────────────
app.use(compression())

// ── Segurança: Headers HTTP ─────────────────────────────
// Sentry do NAVEGADOR (frontend/src/services/errorMonitoring.js): o SDK envia os erros ao endereço de envio da NOSSA conta.
// Liberamos o endereço EXATO (o<id-da-organização>), nunca *.sentry.io: num XSS futuro o atacante não consegue mandar dados
// para a conta dele, só para a nossa. Mesma lógica do comentário sobre o Groq mais abaixo (auditoria de 2026-10-21).
// O endereço não é segredo (aparece em todo DSN do bundle público); a chave do DSN é que vai no build (VITE_SENTRY_DSN).
const SENTRY_INGEST_HOST = 'o4511462638092288.ingest.us.sentry.io'

app.use(helmet({
  // CSP: restringe de onde scripts, estilos e conexões podem vir
  contentSecurityPolicy: {
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   ["'self'", 'https://static.cloudflareinsights.com'],
      styleSrc:    ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      imgSrc:      ["'self'", 'data:', 'blob:'],
      fontSrc:     ["'self'", 'data:', 'https://fonts.gstatic.com'],
      // api.groq.com é chamado só pelo backend (SDK Node, nunca pelo navegador) —
      // tê-lo aqui não tem função legítima e, num cenário de XSS futuro, seria o
      // único destino de connect-src que aceita exfiltração autenticada com uma
      // chave do próprio atacante (achado de auditoria de segurança, 2026-10-21).
      connectSrc:  ["'self'", 'https://static.cloudflareinsights.com', `https://${SENTRY_INGEST_HOST}`],
      objectSrc:   ["'none'"],
      frameAncestors: ["'none'"],
      baseUri:     ["'self'"],
      formAction:  ["'self'"],
    },
  },
  // HSTS: força HTTPS por 1 ano — browser nunca faz downgrade para HTTP
  hsts: {
    maxAge:            31536000,
    includeSubDomains: true,
  },
  crossOriginEmbedderPolicy: false,  // necessário para Vite assets
}))

// Bloqueia APIs de hardware desnecessárias — reduz superfície de ataque.
// ⚠️ ATENÇÃO: microphone=(self) é obrigatório, NUNCA troque para microphone=().
// O AgentChat grava áudio (MediaRecorder) para registro de transações por voz,
// transcrito via Whisper/Groq em POST /api/agent/transcribe — allowlist vazia
// bloqueia essa função por completo mesmo com o usuário concedendo permissão
// no navegador, porque este header tem prioridade sobre a concessão manual do
// usuário. Já causou um incidente em produção (2026-08) por exatamente isso.
// Protegido por teste em __tests__/security.test.js — rode-o antes de alterar.
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()')
  next()
})

// Portão da homologação: só age com STAGING_GATE_KEY definida (nunca em produção). Antes de TUDO que serve conteúdo.
app.use(gateDeniedLimiter, stagingGate())

// Imagens do cabeçalho dos e-mails (frontend/public/email/, ver services/emailBanners.js). O helmet manda
// Cross-Origin-Resource-Policy: same-origin em tudo, e com isso o navegador e alguns leitores de e-mail recusam a imagem quando ela é
// aberta de fora do site (o cabeçalho aparece quebrado). A exceção é só para esta pasta, que é pública (arte do cabeçalho, sem dado de
// ninguém); o resto continua same-origin. Protegido em security.test.js.
app.use('/email', (req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  next()
})

// Sitemap dinâmico — ANTES do express.static (arquivo estático removido do frontend/public)
app.get('/sitemap.xml', (req, res) => {
  const BASE = process.env.APP_URL || 'https://myfinancepro.com.br'
  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=86400')
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${BASE}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>${BASE}/planos</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>
  <url><loc>${BASE}/register</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>${BASE}/login</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>
  <url><loc>${BASE}/privacidade</loc><changefreq>monthly</changefreq><priority>0.4</priority></url>
  <url><loc>${BASE}/termos</loc><changefreq>monthly</changefreq><priority>0.4</priority></url>
</urlset>`)
})

// /favicon.ico: o navegador usa os <link rel="icon"> do index.html, mas leitores de feed, prévias de link e crawlers pedem este
// caminho direto. Sem a rota ele caía no catch-all do SPA e devolvia a página do app (HTML, 200) no lugar de um ícone.
app.get('/favicon.ico', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400')
  res.redirect(301, '/icon-192.png')
})

// ── Arquivos estáticos com CORS aberto ──────────────────
// Vite gera <script type="module" crossorigin> — o browser exige
// Access-Control-Allow-Origin mesmo em same-origin. Solução: cors(*)
// nos assets (são arquivos públicos, sem credenciais). Arquivo inexistente = 404 (middleware/staticAssets.js).
if (isProd) {
  app.use('/assets', staticAssets(path.join(publicPath, 'assets')))

  app.get('/sw.js', staticLimiter, (req, res) => {
    res.setHeader('Content-Type', 'application/javascript')
    res.setHeader('Service-Worker-Allowed', '/')
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
    res.sendFile(path.join(publicPath, 'sw.js'))
  })

  // Runtime config para o frontend — chave PostHog como env var (não baked na imagem)
  // Deve vir antes do express.static para o Express interceptar antes de procurar arquivo
  app.get('/app-config.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.send(`window.__APP_CONFIG__=${JSON.stringify({
      posthogKey:  process.env.POSTHOG_KEY  || '',
      posthogHost: process.env.POSTHOG_HOST || 'https://us.i.posthog.com',
    })};`)
  })

  // Páginas públicas (home, planos, termos…): título, descrição e página oficial (canônica) próprios para o Google.
  // Antes do express.static, que serviria o index.html puro em "/". Rotas fora da lista seguem como antes.
  // "/" e "/index.html" mantêm o cache e a ausência de limitador que já tinham; as demais passam pelo mesmo limitador do catch-all.
  const seoPageHandler = seoPages.createHandler(publicPath)
  app.get(seoPages.ROOT_PATHS, seoPageHandler)
  app.get(seoPages.OTHER_PATHS, staticLimiter, seoPageHandler)

  // Imagens/vídeos não têm hash no nome (diferente de /assets) — cache curto
  // em vez de "immutable" pra uma troca de arquivo (ex: trocar o vídeo da
  // splash) propagar em minutos, não ficar presa a um TTL longo. Ainda assim
  // evita rebaixar 1,9-2,3MB de vídeo do Cloud Run a cada abertura do app
  // (custo de egress + cada acesso pode acordar o container escalado a
  // zero) — antes, esse express.static devolvia max-age=0 pra tudo.
  const LONG_CACHE_EXT = /\.(?:png|jpe?g|svg|webp|ico|mp4|webm)$/i
  // Imagem do e-mail de reativação: precisa poder ser embutida por leitores de e-mail (ver middleware/publicImage.js)
  app.use('/email', permitirEmbutir)
  app.use(express.static(publicPath, {
    maxAge: 0,
    setHeaders(res, filePath) {
      if (LONG_CACHE_EXT.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate')
      }
    },
  }))
}

// ── CORS restrito apenas para rotas de API ──────────────
// Configura via ALLOWED_ORIGINS no .env (vírgula separada)
// Ex: ALLOWED_ORIGINS=https://app.exemplo.com,https://outro.com
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean)

const devOrigins = ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173']

app.use('/api/', cors({
  origin: (origin, callback) => {
    // Requests sem Origin = same-origin (browser nunca envia Origin em same-origin)
    if (!origin) return callback(null, true)
    const allowed = isProd ? allowedOrigins : devOrigins
    if (allowed.includes(origin)) return callback(null, true)
    // Origem fora da lista = 403 limpo (e não 500): é a 2ª camada contra CSRF, junto do cookie SameSite=Strict. Vale também para POST
    // do mesmo site, porque o navegador manda Origin em todo POST: só passam as origens de ALLOWED_ORIGINS.
    const err = new Error('CORS: origem não permitida')
    err.code = 'CORS_ORIGIN'
    callback(err)
  },
  credentials: true,
}))

// ── Cookies + Body + Rate limit ────────────────────────
app.use(cookieParser())
// Foto de perfil (JPEG 256x256 em base64, até ~64 KB + invólucro) precisa de um teto maior que o global; vem ANTES
// do parser de 10kb, que então só pula este corpo (já lido). Qualquer outra rota segue com 10kb.
app.use('/api/auth/avatar', express.json({ limit: '80kb' }))
// Chat da IA: até 10 mensagens de contexto (cada uma limitada a 2000 caracteres pelo servidor) + a pergunta — passa de 10kb.
app.use('/api/agent/chat', express.json({ limit: '32kb' }))
app.use(express.json({ limit: '10kb' }))
app.use(express.urlencoded({ extended: true, limit: '10kb' }))
app.use('/api/', apiLimiter)

// Previne cache de respostas de API em proxies/CDNs — dados financeiros nunca devem
// ser servidos de cache (um proxy poderia retornar dados de outro usuário)
app.use('/api/', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

// ── Timeout por requisição (30s) ────────────────────────
// DEVE ficar antes das rotas — registrar depois das rotas não tem efeito.
app.use((req, res, next) => {
  res.setTimeout(30000, () => {
    if (!res.headersSent) res.status(503).json({ error: 'Tempo de resposta esgotado.' })
  })
  next()
})

// ── Rotas da API ────────────────────────────────────────
// 2FA deve ser registrado ANTES de /api/auth (prefixo mais específico primeiro)
app.use('/api/auth/2fa',     twoFactorRoutes)
app.use('/api/auth',          authRoutes)
app.use('/api/transactions',  transactionRoutes)
app.use('/api/budget',        budgetRoutes)
app.use('/api/reports',       reportRoutes)
app.use('/api/notifications', notificationRoutes)
// agentLimiter agora é montado dentro do próprio router (agent.js), depois
// do authMiddleware — ver comentário lá. Montá-lo aqui rodava antes da
// autenticação, e o limite de "40/hora por usuário" nunca existiu de fato
// (sempre caía em req.ip). Achado de auditoria de segurança, 2026-10-21.
app.use('/api/agent',        agentRoutes)
app.use('/api/goals',        goalRoutes)
app.use('/api/installments', installmentRoutes)
app.use('/api/sheet',        sheetRoutes)
app.use('/api/analyzer',     analyzerRoutes)
app.use('/api/payments',     paymentRoutes)
app.use('/api/monitor',     monitorRoutes)
app.use('/api/client-log', clientLogRoutes)
app.use('/api/admin',       adminRoutes)
app.use('/api/cron',        cronRoutes)
// Descadastro dos e-mails de lembrete/divulgação: pública, protegida pela assinatura do link (sem login).
app.use('/api/unsubscribe', unsubscribeRoutes)

// ── Health endpoints (antes do SPA catch-all) ───────────
// Cliente DEDICADO ao health check — completamente separado do pool principal.
// Isso evita que $disconnect() ou lentidão no health afetem rotas reais.
const { PrismaClient: PrismaHealthClient } = require('@prisma/client')
const _hcUrl = (() => {
  const base = process.env.DATABASE_URL || ''
  if (!base) return base
  try {
    const u = new URL(base)
    if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '1')
    if (!u.searchParams.has('connect_timeout'))  u.searchParams.set('connect_timeout',  '8')
    if (!u.searchParams.has('pool_timeout'))      u.searchParams.set('pool_timeout',     '8')
    return u.toString()
  } catch { return base }
})()
const prismaHealth = new PrismaHealthClient({
  log: [{ emit: 'event', level: 'error' }],
  datasources: { db: { url: _hcUrl } },
})
prismaHealth.$on('error', () => {})  // suprime logs duplicados do cliente de health

// /ping — resposta imediata sem tocar no banco (mede latência do servidor)
app.get('/ping', apiLimiter, (req, res) => {
  res.json({ status: 'ok', ts: Date.now() })
})

// Cache do health check — atualizado em background pelo keepalive (15s)
// TTL de 30s: /health quase nunca toca no banco durante um request
const _health = { ts: 0, ok: true, db_ms: 0 }
let _healthFailStreak = 0

async function tryPing(timeoutMs = 8000) {
  await Promise.race([
    prismaHealth.$queryRaw`SELECT 1`,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
  ])
}

async function refreshHealth() {
  const t0 = Date.now()
  try {
    await tryPing()
    _healthFailStreak = 0
    Object.assign(_health, { ts: Date.now(), ok: true, db_ms: Date.now() - t0 })
  } catch (err) {
    _healthFailStreak++
    // Marca degraded só após 3 falhas consecutivas — reconexões transitórias são normais
    const ok = _healthFailStreak < 3
    Object.assign(_health, { ts: Date.now(), ok, db_ms: Date.now() - t0 })
    if (!ok) logger.error({ msg: '[HEALTH] DB indisponível', streak: _healthFailStreak, err: err.message })
  }
}

// /health — serve do cache em memória; query real só se keepalive parou há >30s
app.get('/health', apiLimiter, async (req, res) => {
  const now = Date.now()

  if (now - _health.ts < 30_000 && _health.ts > 0) {
    const status = _health.ok ? 'ok' : 'degraded'
    if (!_health.ok) return res.status(503).json({ status, db_ms: _health.db_ms, cached: true })
    return res.json({ status, db_ms: _health.db_ms, cached: true })
  }

  // Fallback: cache expirou (keepalive falhou por >30s) — query direta
  await refreshHealth()
  const status = _health.ok ? 'ok' : 'degraded'
  if (!_health.ok) return res.status(503).json({ status, db_ms: _health.db_ms })
  res.json({ status, db_ms: _health.db_ms })
})

// ── Sentry error handler — captura todas as exceções não tratadas ───
// Deve ficar ANTES do handler de domínio para enviar o erro ao Sentry
// antes de formatar a resposta HTTP.
if (Sentry) Sentry.setupExpressErrorHandler(app)

// ── ErrorHandler de domínio (AppError → resposta HTTP) ──
// Intercept domain errors before the global handler.
app.use(errorHandler)

// ── Handler de Erros Global ─────────────────────────────
// Inclui tratamento de erros Prisma para retornar status HTTP correto
// em vez de sempre retornar 500.
app.use((err, req, res, _next) => {
  if (err.code === 'CORS_ORIGIN') {
    logger.warn({ msg: 'Origem bloqueada pelo CORS', method: req.method, path: req.path, origin: req.headers.origin })
    return res.status(403).json({ error: 'Origem não permitida.' })
  }
  // Unique constraint (ex: e-mail duplicado)
  if (err.code === 'P2002') {
    return res.status(409).json({ error: 'Recurso já existe.' })
  }
  // Record not found (ex: update/delete de ID inexistente)
  if (err.code === 'P2025') {
    return res.status(404).json({ error: 'Recurso não encontrado.' })
  }
  // Foreign key constraint violation
  if (err.code === 'P2003') {
    return res.status(400).json({ error: 'Referência inválida.' })
  }
  // Connection pool timeout
  if (err.code === 'P2024') {
    return res.status(503).json({ error: 'Serviço temporariamente indisponível.' })
  }

  const reqId     = req.id || '-'
  const statusCode = err.status || 500
  logger.error({ msg: 'Exceção não tratada', reqId, method: req.method, path: req.path, err: err.message })

  res.status(statusCode).json({ error: 'Erro interno do servidor.' })
})

// ── API 404 — deve vir antes do SPA catch-all ──────────
// Sem este handler, uma rota GET inexistente em /api/* retornaria
// o index.html do React em vez de um JSON de erro.
app.use('/api/', (req, res) => {
  res.status(404).json({ error: 'Rota não encontrada.' })
})

// ── SPA catch-all (depois de todas as rotas de API) ─────
if (isProd) {
  app.get('*', staticLimiter, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')
    res.sendFile(path.join(publicPath, 'index.html'))
  })
}

// Exporta o app para uso em testes (supertest) sem chamar listen
module.exports = app

if (require.main === module || process.env.NODE_ENV !== 'test') {
const server = app.listen(PORT, '0.0.0.0', () => {
  logger.info({ msg: `Backend rodando em http://localhost:${PORT}`, port: PORT })
  logger.info({ msg: `Ambiente: ${isProd ? 'PRODUÇÃO' : 'desenvolvimento'}`, isProd })
  if (isProd && allowedOrigins.length === 0) {
    logger.warn({ msg: 'ALLOWED_ORIGINS não configurado — CORS bloqueará todas as origens em produção!' })
  }
  // Conecta e aquece o cache do health imediatamente
  prismaHealth.$connect()
    .then(() => refreshHealth())
    .catch(() => {})

  // Keepalive a cada 15s: mantém pool vivo E garante cache do health sempre fresco
  // (intervalo 15s < TTL 30s → /health nunca faz query durante um request HTTP)
  if (isProd) {
    setInterval(refreshHealth, 15_000)
  }

})

// ── Graceful shutdown ───────────────────────────────────
const shutdown = (signal) => {
  logger.info({ msg: 'Encerrando servidor...', signal })
  server.close(async () => {
    await prismaHealth.$disconnect()
    logger.info({ msg: 'Servidor encerrado.' })
    process.exit(0)
  })
  setTimeout(() => { logger.error({ msg: 'Forçando encerramento — timeout atingido.' }); process.exit(1) }, 15000)
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT',  () => shutdown('SIGINT'))
} // end if (require.main === module || process.env.NODE_ENV !== 'test')
