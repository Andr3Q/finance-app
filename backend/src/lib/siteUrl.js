'use strict'

// Endereço público do site usado em LINKS e IMAGENS de e-mail. O remetente é @myfinancepro.com.br: link ou imagem em OUTRO
// domínio (o endereço técnico do Cloud Run, "*.run.app") é sinal de spam para os provedores de e-mail, e a Resend avisa nos
// "Insights" de cada envio. A variável APP_URL, quando definida, continua mandando; sem ela vale o domínio próprio.
// NÃO é usada em pagamentos: routes/payments.js tem a própria constante (o Mercado Pago usa o retorno e o aviso de pagamento dali).
const DOMINIO_PADRAO = 'https://myfinancepro.com.br'

function urlDoSiteParaEmail() {
  return String(process.env.APP_URL || DOMINIO_PADRAO).replace(/\/+$/, '')
}

module.exports = { urlDoSiteParaEmail, DOMINIO_PADRAO }
