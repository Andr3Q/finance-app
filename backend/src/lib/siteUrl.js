'use strict'

// Endereço público do site usado em LINKS e IMAGENS de e-mail. O remetente é @myfinancepro.com.br: link ou imagem em OUTRO
// domínio (o endereço técnico do Cloud Run, "*.run.app") é sinal de spam para os provedores de e-mail, e a Resend avisa nos
// "Insights" de cada envio. A variável APP_URL, quando definida, continua mandando; sem ela vale o domínio próprio.
// Também define para onde a pessoa volta depois de pagar (back_urls em routes/payments.js); o webhook de pagamento NÃO usa isto.
const DOMINIO_PADRAO = 'https://myfinancepro.com.br'

function urlDoSiteParaEmail() {
  return String(process.env.APP_URL || DOMINIO_PADRAO).replace(/\/+$/, '')
}

module.exports = { urlDoSiteParaEmail, DOMINIO_PADRAO }
