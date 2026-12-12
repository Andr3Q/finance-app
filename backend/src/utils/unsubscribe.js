'use strict'
// Link de "parar de receber" dos e-mails de lembrete/divulgação.
// Sem login (a pessoa clica no e-mail): o link leva o id da conta e uma assinatura HMAC que só o servidor sabe
// gerar. A chave é DERIVADA do JWT_SECRET com um rótulo próprio, então a assinatura do descadastro nunca serve
// como outra coisa (nem o contrário). Não expira: descadastrar é inofensivo e o link precisa valer para sempre.

const crypto = require('crypto')

const APP_URL_PADRAO = 'https://finance-app-1042158013294.southamerica-east1.run.app'

function chave() {
  const segredo = process.env.JWT_SECRET
  if (!segredo) throw new Error('JWT_SECRET não definida — necessária para assinar o link de descadastro.')
  return crypto.createHmac('sha256', segredo).update('nancy:unsubscribe:v1').digest()
}

function assinar(userId) {
  return crypto.createHmac('sha256', chave()).update(String(userId)).digest('base64url')
}

// Comparação em tempo constante; qualquer coisa fora do formato esperado é recusada sem lançar erro.
function verificar(userId, assinatura) {
  if (typeof userId !== 'string' || typeof assinatura !== 'string' || !userId || userId.length > 64) return false
  const esperado = Buffer.from(assinar(userId))
  const recebido = Buffer.from(assinatura)
  return esperado.length === recebido.length && crypto.timingSafeEqual(esperado, recebido)
}

function linkDeDescadastro(userId) {
  const base = (process.env.APP_URL || APP_URL_PADRAO).replace(/\/+$/, '')
  return `${base}/api/unsubscribe?u=${encodeURIComponent(userId)}&t=${assinar(userId)}`
}

module.exports = { assinar, verificar, linkDeDescadastro }
