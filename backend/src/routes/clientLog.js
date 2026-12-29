'use strict'

// ────────────────────────────────────────────────────────────────────
// POST /api/client-log — o navegador avisa que a ABERTURA do site falhou
// (tela branca, abertura presa, carregando para sempre, erro de tela).
//
// Por que existe: quando o site quebrava no aparelho de alguém (ex.: bloqueador de anúncio escondendo o login), o servidor não
// ficava sabendo de nada — não havia log nenhum para investigar. O vigia de abertura (frontend/public/boot-guard.js) manda este
// aviso e ele cai no log do Cloud Run, onde se acha por:  jsonPayload.msg="client_boot_failure"  (e por incident = o "Código do
// problema" que a pessoa vê na tela).
//
// Sem login (a falha acontece antes de a pessoa entrar). Por isso: corpo pequeno, só campos conhecidos, textos cortados, sem
// cookie e sem dado pessoal — o caminho vem SEM query string (que pode ter e-mail/token) e o IP não é gravado aqui.
// ────────────────────────────────────────────────────────────────────
const express = require('express')
const logger = require('../lib/logger')
const { clientLogLimiter } = require('../middleware/rateLimiter')

const router = express.Router()

const KINDS = new Set(['blank', 'splash-stuck', 'loader-stuck', 'script-error', 'react-error'])
const ERROR_TYPES = new Set(['res', 'js', 'promise'])

// Texto curto e seguro: só string, sem caracteres de controle (quebra de linha em log), com tamanho máximo.
const semControle = (s) => Array.from(s, (ch) => { const c = ch.charCodeAt(0); return c < 32 || c === 127 ? ' ' : ch }).join('')
const txt = (v, max) => (typeof v === 'string' ? semControle(v).trim().slice(0, max) : undefined)
const int = (v, min, max) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined)
// Só o caminho (/login), nunca a query (?utm=…&fbclid=…&token=…) nem o #hash.
const caminho = (v) => { const t = txt(v, 200); return t ? t.split(/[?#]/)[0] : undefined }

router.post('/', clientLogLimiter, (req, res) => {
  const b = req.body
  if (!b || typeof b !== 'object' || Array.isArray(b) || !KINDS.has(b.kind)) {
    return res.status(400).json({ error: 'Aviso inválido.' })
  }

  const errors = (Array.isArray(b.errors) ? b.errors : []).slice(0, 10)
    .filter((e) => e && typeof e === 'object' && ERROR_TYPES.has(e.t))
    .map((e) => ({ t: e.t, m: txt(e.m, 160), u: caminho(e.u) }))

  // O que o "carregando" esperava (vem de frontend/src/services/api.js): pedidos pendentes e últimos resultados. Só rota e status.
  const rota = (v) => { const t = caminho(v); return t ? t.slice(0, 60) : undefined }
  const lista = (v) => (Array.isArray(v) ? v.slice(0, 6) : []).filter((x) => x && typeof x === 'object')
  const net = b.net && typeof b.net === 'object' && !Array.isArray(b.net)
    ? {
      pending: lista(b.net.pending).map((x) => ({ p: rota(x.p), ms: int(x.ms, 0, 3600000) })),
      last: lista(b.net.last).map((x) => ({ p: rota(x.p), s: int(x.s, 0, 999), ms: int(x.ms, 0, 3600000) })),
    }
    : undefined

  logger.warn({
    msg: 'client_boot_failure',
    kind: b.kind,
    incident: txt(b.id, 12),
    path: caminho(b.path),
    ua: txt(req.headers['user-agent'], 200),
    viewport: int(b.vw, 0, 20000) !== undefined && int(b.vh, 0, 20000) !== undefined ? `${int(b.vw, 0, 20000)}x${int(b.vh, 0, 20000)}` : undefined,
    online: typeof b.online === 'boolean' ? b.online : undefined,
    theme: txt(b.theme, 10),
    hasAccount: typeof b.hasAccount === 'boolean' ? b.hasAccount : undefined,
    serviceWorker: typeof b.sw === 'boolean' ? b.sw : undefined,
    auto: typeof b.auto === 'boolean' ? b.auto : undefined,
    build: txt(b.build, 60),
    elapsedMs: int(b.ms, 0, 3600000),
    loader: txt(b.loader, 60),
    net,
    errors,
    reqId: req.id,
  })

  return res.status(204).end()
})

module.exports = router
