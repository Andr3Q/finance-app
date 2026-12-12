'use strict'

// Imagens públicas que OUTROS sites precisam carregar (hoje: a imagem do e-mail de reativação, em /email).
// O helmet manda "Cross-Origin-Resource-Policy: same-origin" em tudo, o que faz alguns leitores de e-mail na web
// (os que abrem a imagem direto, sem passar por um proxy) bloquearem a figura. Só /email ganha "cross-origin";
// o resto do app continua fechado como antes.
function permitirEmbutir(_req, res, next) {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  next()
}

module.exports = { permitirEmbutir }
