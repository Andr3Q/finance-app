'use strict'

// ────────────────────────────────────────────────────────────────────
// seoPages.js — título, descrição e página oficial (canônica) de cada página PÚBLICA
//
// O app é uma SPA: todas as rotas devolvem o mesmo index.html, então o Google recebia o mesmo título e a mesma descrição em
// todas as páginas e nenhuma "página oficial" (cópias como "/?utm_source=…" eram tratadas como duplicatas sem canônica).
// Aqui o servidor troca só essas etiquetas do <head> para as páginas da lista abaixo. O resto do HTML não muda.
//
// Regras de segurança/robustez:
//  • A lista é FIXA. O endereço pedido só serve para ESCOLHER uma entrada da lista; nada dele é escrito no HTML.
//  • Se alguma etiqueta esperada não for encontrada no index.html, a página NÃO é alterada (cai no comportamento antigo).
//  • Rotas fora da lista (telas do app, rotas inexistentes) seguem exatamente como antes.
// ────────────────────────────────────────────────────────────────────
const fs     = require('fs')
const path   = require('path')
const logger = require('./logger')

// Domínio OFICIAL do site: fixo, de propósito. Não vem de APP_URL (que também serve para links de e-mail e pode mudar por outro
// motivo) nem do pedido (Host). Se APP_URL fosse trocada um dia, as canônicas não poderiam mudar em silêncio.
const CANONICAL_BASE = 'https://myfinancepro.com.br'

// title/description null = mantém o que o index.html já tem (home). Textos só com o que o app já afirma.
const PAGES = {
  '/':              { title: null, description: null },
  '/planos':        { title: 'Planos e preços — Nancy',
                      description: 'Compare os planos Grátis, Pro e Elite do Nancy. Comece grátis, sem prazo de validade, e faça upgrade quando quiser.' },
  '/register':      { title: 'Criar conta — Nancy',
                      description: 'Crie sua conta no Nancy e organize contas, metas e gastos com uma IA que entende suas finanças.' },
  '/login':         { title: 'Entrar — Nancy',
                      description: 'Entre na sua conta do Nancy para acompanhar gastos, metas e contas fixas em um só lugar.' },
  '/privacidade':   { title: 'Política de Privacidade — Nancy',
                      description: 'Saiba quais dados o Nancy coleta, como são usados e quais são os seus direitos, conforme a LGPD.' },
  '/termos':        { title: 'Termos de Uso — Nancy',
                      description: 'Regras de uso do Nancy: cadastro, planos e preços, pagamentos e renovação, cancelamento e reembolso.' },
  '/excluir-conta': { title: 'Excluir conta e dados — Nancy',
                      description: 'Veja como excluir sua conta do Nancy e apagar seus dados, pelo aplicativo ou por e-mail.' },
}

// Caminhos que o Express deve entregar a este módulo. "/index.html" é a mesma página da home (vira "/" na canônica).
const ROOT_PATHS  = ['/', '/index.html']
const OTHER_PATHS = Object.keys(PAGES).filter(p => p !== '/')

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Padrões das etiquetas do index.html (tolerantes a espaços e a "/>" ou ">").
const RE = {
  title:  /<title>[^<]*<\/title>/,
  desc:   /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
  ogUrl:  /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/,
  ogTit:  /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/,
  ogDesc: /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/,
  twTit:  /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/,
  twDesc: /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/,
  canon:  /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/,
}

// "/PLANOS", "/planos/" e "/index.html" caem na mesma entrada; a query string nunca chega aqui (req.path).
function normalizePath(p) {
  let k = String(p || '/').toLowerCase()
  if (k.length > 1) k = k.replace(/\/+$/, '')
  if (k === '/index.html' || k === '') k = '/'
  return k
}

// Devolve o HTML com as etiquetas da página, ou null se não der para aplicar com segurança.
function buildPageHtml(template, key, base = CANONICAL_BASE) {
  const page = PAGES[key]
  if (!page) return null
  const canonical = key === '/' ? `${base}/` : `${base}${key}`
  let html = template

  const swap = (re, text) => {
    if (html === null || !re.test(html)) { html = null; return }
    html = html.replace(re, () => text)
  }

  swap(RE.ogUrl, `<meta property="og:url"         content="${esc(canonical)}" />`)
  if (page.title) {
    swap(RE.title,  `<title>${esc(page.title)}</title>`)
    swap(RE.ogTit,  `<meta property="og:title"       content="${esc(page.title)}" />`)
    swap(RE.twTit,  `<meta name="twitter:title"       content="${esc(page.title)}" />`)
    swap(RE.ogDesc, `<meta property="og:description" content="${esc(page.description)}" />`)
    swap(RE.twDesc, `<meta name="twitter:description" content="${esc(page.description)}" />`)
  }
  // A descrição troca (ou fica) e a canônica entra logo depois dela (ou substitui a que já existir).
  const descTag = page.description
    ? `<meta name="description" content="${esc(page.description)}" />`
    : null
  const canonTag = `<link rel="canonical" href="${esc(canonical)}" />`
  if (html !== null && RE.canon.test(html)) {
    html = html.replace(RE.canon, () => canonTag)
    if (descTag) swap(RE.desc, descTag)
  } else if (html !== null) {
    if (!RE.desc.test(html)) return null
    html = html.replace(RE.desc, (m) => `${descTag || m}\n    ${canonTag}`)
  }
  return html
}

const NO_STORE = 'no-cache, no-store, must-revalidate'

const noStore = (res) => {
  res.setHeader('Cache-Control', NO_STORE)
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('Expires', '0')
}

// Middleware do Express. Mantém o cache que cada caminho já tinha: "/" vinha do express.static (max-age=0) e as demais
// páginas do catch-all da SPA (no-store).
//
// Modo seguro (não deu para ler o index.html ou faltam etiquetas): devolve a página como era antes. "/" volta ao
// express.static (next); as demais servem o index.html aqui mesmo, sem cache, igual ao catch-all. Não chamam next() porque o
// limitador da rota já contou o pedido e o do catch-all contaria de novo.
function createHandler(publicPath) {
  const indexFile = path.join(publicPath, 'index.html')
  let template = null // null = ainda não lido · false = não deu para ler (avisa uma vez só)
  const cache = new Map()
  return function seoPage(req, res, next) {
    const key = normalizePath(req.path)
    if (!PAGES[key]) return next()

    const semAlteracao = () => {
      if (key === '/') return next()
      noStore(res)
      return res.sendFile(indexFile)
    }

    if (template === null) {
      try {
        template = fs.readFileSync(indexFile, 'utf8')
      } catch (err) {
        template = false
        logger.warn({ msg: 'seoPages: index.html ilegível; páginas servidas sem alteração', err: err.message })
      }
    }
    if (template === false) return semAlteracao()

    let html = cache.get(key)
    if (html === undefined) {
      html = buildPageHtml(template, key)
      if (html === null) logger.warn({ msg: 'seoPages: etiquetas do index.html não encontradas; página servida sem alteração', key })
      cache.set(key, html)
    }
    if (html === null) return semAlteracao()

    if (key === '/') res.setHeader('Cache-Control', 'public, max-age=0')
    else noStore(res)
    return res.type('html').send(html)
  }
}

module.exports = { PAGES, ROOT_PATHS, OTHER_PATHS, CANONICAL_BASE, normalizePath, buildPageHtml, createHandler }
