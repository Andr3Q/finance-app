'use strict'
// Descadastro dos e-mails de divulgação (hoje só o de reativação; o resumo semanal tem opção própria em Configurações) — rota PÚBLICA (sem login), protegida pela assinatura do link.
//   GET  /api/unsubscribe?u=<id>&t=<assinatura>  → página com o botão "Confirmar" (GET nunca altera nada: antivírus e
//                                                   leitores de e-mail abrem links sozinhos e descadastrariam todo mundo)
//   POST /api/unsubscribe?u=<id>&t=<assinatura>  → grava marketingEmailOptOut = true. Serve ao botão da página e ao
//                                                   "descadastro com um clique" do Gmail/Apple Mail (List-Unsubscribe-Post).
// A resposta nunca devolve nome, e-mail nem qualquer dado da conta.

const express = require('express')
const prisma = require('../lib/prisma')
const { verificar } = require('../utils/unsubscribe')
const { reportError } = require('../lib/sentry')

const router = express.Router()

const CSS = 'body{margin:0;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;color:#1b2333}' +
  '.c{max-width:440px;margin:12vh auto;background:#fff;border-radius:16px;padding:32px 28px;text-align:center;box-shadow:0 2px 14px rgba(20,30,60,.08)}' +
  'h1{font-size:22px;margin:0 0 12px}p{font-size:15px;line-height:1.55;color:#4a5468;margin:0 0 20px}' +
  'button{background:#1C48FF;color:#fff;border:0;border-radius:12px;padding:14px 28px;font-size:15px;font-weight:700;cursor:pointer}' +
  'a{color:#1C48FF}'

function pagina(res, status, titulo, texto, extra = '') {
  res.status(status)
    .set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' })
    .send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<meta name="robots" content="noindex"><title>${titulo} — Nancy</title><style>${CSS}</style></head>` +
      `<body><div class="c"><h1>${titulo}</h1><p>${texto}</p>${extra}</div></body></html>`)
}

// Lê u e t da query (strings simples); qualquer outro formato vira "link inválido".
function lerLink(req) {
  const { u, t } = req.query
  if (typeof u !== 'string' || typeof t !== 'string') return null
  return verificar(u, t) ? { userId: u, assinatura: t } : null
}

const INVALIDO = ['Link inválido', 'Este link de cancelamento não é válido. Se quiser parar de receber nossos e-mails, escreva para contato@myfinancepro.com.br.']

router.get('/', (req, res) => {
  const link = lerLink(req)
  if (!link) return pagina(res, 400, ...INVALIDO)
  const action = `/api/unsubscribe?u=${encodeURIComponent(link.userId)}&t=${encodeURIComponent(link.assinatura)}`
  pagina(res, 200, 'Parar de receber e-mails de divulgação?',
    'Você deixa de receber e-mails de divulgação do Nancy, como o que você recebeu. Os avisos da sua conta (como recuperar a senha) continuam chegando, e o resumo semanal, se você ligou, você controla em Configurações.',
    `<form method="post" action="${action}"><button type="submit">Confirmar</button></form>`)
})

router.post('/', async (req, res) => {
  const link = lerLink(req)
  if (!link) return pagina(res, 400, ...INVALIDO)
  try {
    await prisma.user.updateMany({ where: { id: link.userId }, data: { marketingEmailOptOut: true } })
  } catch (err) {
    reportError(err, { tag: '[unsubscribe] gravar descadastro' })
    return pagina(res, 500, 'Algo deu errado', 'Não conseguimos registrar agora. Tente de novo em instantes.')
  }
  // Descadastro com um clique (o provedor de e-mail manda "List-Unsubscribe=One-Click" no corpo): só precisa de 200.
  if (req.body && req.body['List-Unsubscribe'] === 'One-Click') return res.status(200).type('text/plain').send('ok')
  pagina(res, 200, 'Pronto!', 'Você não vai mais receber e-mails de divulgação do Nancy como este. Os avisos da sua conta continuam chegando.')
})

module.exports = router
