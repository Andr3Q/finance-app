'use strict'
/**
 * Etiquetas de SEO das páginas públicas (título, descrição, canônica e Open Graph) — backend/src/lib/seoPages.js.
 * Usa o index.html REAL do frontend como modelo: se alguém mexer nas etiquetas dele, estes testes avisam.
 */
const fs      = require('fs')
const os      = require('os')
const path    = require('path')
const express = require('express')
const request = require('supertest')

const seo = require('../src/lib/seoPages')
const { staticLimiter } = require('../src/middleware/rateLimiter')

const FRONT_INDEX = path.join(__dirname, '../../frontend/index.html')
const ROBOTS      = path.join(__dirname, '../../frontend/public/robots.txt')
const BASE        = 'https://myfinancepro.com.br'
const real        = fs.readFileSync(FRONT_INDEX, 'utf8')

let dir
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-pages-'))
  fs.writeFileSync(path.join(dir, 'index.html'), real)
})
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }) })

// App de teste: só as rotas do módulo + um "resto" que responde 404 (prova que o módulo não intercepta o que não é dele).
function makeApp(publicPath) {
  const app = express()
  app.use(staticLimiter) // o app real tem limitador nas páginas; aqui é o mesmo (ele se desliga em NODE_ENV=test)
  const h = seo.createHandler(publicPath)
  app.get(seo.ROOT_PATHS, h)
  app.get(seo.OTHER_PATHS, h)
  app.use((req, res) => res.status(404).send('RESTO-DO-APP'))
  return app
}

const count = (text, re) => (text.match(re) || []).length
const grab  = (text, re) => (text.match(re) || [])[1]

describe('páginas públicas: etiquetas próprias', () => {
  const app = () => makeApp(dir)

  test.each(Object.keys(seo.PAGES).filter(k => k !== '/'))('%s tem título, descrição, canônica e Open Graph próprios', async (key) => {
    const page = seo.PAGES[key]
    const res = await request(app()).get(key)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(grab(res.text, /<title>([^<]*)<\/title>/)).toBe(page.title)
    expect(grab(res.text, /<meta name="description" content="([^"]*)"/)).toBe(page.description)
    expect(count(res.text, /<link rel="canonical"/g)).toBe(1)
    expect(grab(res.text, /<link rel="canonical" href="([^"]*)"/)).toBe(`${BASE}${key}`)
    expect(grab(res.text, /property="og:url"\s+content="([^"]*)"/)).toBe(`${BASE}${key}`)
    expect(grab(res.text, /property="og:title"\s+content="([^"]*)"/)).toBe(page.title)
    expect(grab(res.text, /property="og:description"\s+content="([^"]*)"/)).toBe(page.description)
    expect(grab(res.text, /name="twitter:title"\s+content="([^"]*)"/)).toBe(page.title)
    expect(grab(res.text, /name="twitter:description"\s+content="([^"]*)"/)).toBe(page.description)
  })

  test('a home mantém título e descrição de antes e ganha só a canônica e o og:url do domínio próprio', async () => {
    const res = await request(app()).get('/')
    expect(res.status).toBe(200)
    expect(grab(res.text, /<title>([^<]*)<\/title>/)).toBe(grab(real, /<title>([^<]*)<\/title>/))
    expect(grab(res.text, /<meta name="description" content="([^"]*)"/)).toBe(grab(real, /<meta name="description" content="([^"]*)"/))
    expect(grab(res.text, /<link rel="canonical" href="([^"]*)"/)).toBe(`${BASE}/`)
    expect(grab(res.text, /property="og:url"\s+content="([^"]*)"/)).toBe(`${BASE}/`)
    expect(count(res.text, /<link rel="canonical"/g)).toBe(1)
  })

  test('o resto do HTML não muda: raiz do app, scripts e links ficam iguais', async () => {
    const res = await request(app()).get('/planos')
    expect(res.text).toContain('<div id="root"')
    expect(count(res.text, /<script/g)).toBe(count(real, /<script/g))
    expect(count(res.text, /<link /g)).toBe(count(real, /<link /g) + 1) // só a canônica a mais
    expect(count(res.text, /<meta /g)).toBe(count(real, /<meta /g))
  })

  test.each([
    ['/PLANOS', '/planos'],
    ['/planos/', '/planos'],
    ['/planos?utm_source=AppAgg.com&utm_medium=referral', '/planos'],
    ['/Privacidade/', '/privacidade'],
    ['/index.html', '/'],
    ['/?from=AppAgg.com&utm_campaign=AppAgg.com', '/'],
  ])('variação %s aponta para a canônica %s', async (pedido, canonica) => {
    const res = await request(app()).get(pedido)
    expect(res.status).toBe(200)
    const esperado = canonica === '/' ? `${BASE}/` : `${BASE}${canonica}`
    expect(grab(res.text, /<link rel="canonical" href="([^"]*)"/)).toBe(esperado)
  })

  test('HEAD também funciona (sem corpo)', async () => {
    const res = await request(app()).head('/planos')
    expect(res.status).toBe(200)
  })
})

describe('o que NÃO é página pública segue como antes', () => {
  test.each(['/dashboard', '/transactions', '/settings', '/forgot-password', '/rota-que-nao-existe', '/wp-admin/css/'])(
    '%s não é interceptada pelo módulo', async (rota) => {
      const res = await request(makeApp(dir)).get(rota)
      expect(res.status).toBe(404)
      expect(res.text).toBe('RESTO-DO-APP')
    })
})

describe('segurança: nada do pedido vai para o HTML', () => {
  test('texto malicioso na query ou no caminho não aparece na página', async () => {
    const app = makeApp(dir)
    const r1 = await request(app).get('/planos?x=%22%3E%3Cscript%3Ealert(1)%3C/script%3E')
    expect(r1.status).toBe(200)
    expect(r1.text).not.toContain('alert(1)')
    const r2 = await request(app).get('/planos/%22%3E%3Cscript%3Ealert(2)%3C/script%3E')
    expect(r2.status).toBe(404) // fora da lista: segue para o resto do app
    expect(r2.text).toBe('RESTO-DO-APP')
  })

  test('buildPageHtml escapa o texto que entra nos atributos', () => {
    const original = seo.PAGES['/planos']
    seo.PAGES['/planos'] = { title: 'A "b" <c> & d', description: 'x"y<z>&' }
    try {
      const html = seo.buildPageHtml(real, '/planos')
      expect(html).toContain('<title>A &quot;b&quot; &lt;c&gt; &amp; d</title>')
      expect(html).not.toContain('<c>')
      expect(html).toContain('content="x&quot;y&lt;z&gt;&amp;"')
    } finally {
      seo.PAGES['/planos'] = original
    }
  })

  test('o domínio oficial é fixo: não muda com APP_URL nem com o Host do pedido', async () => {
    const antes = process.env.APP_URL
    process.env.APP_URL = 'https://finance-app-teste.run.app'
    try {
      const res = await request(makeApp(dir)).get('/planos').set('Host', 'finance-app-teste.run.app')
      expect(res.status).toBe(200)
      expect(grab(res.text, /<link rel="canonical" href="([^"]*)"/)).toBe(`${BASE}/planos`)
      expect(grab(res.text, /property="og:url"\s+content="([^"]*)"/)).toBe(`${BASE}/planos`)
      expect(res.text).not.toMatch(/run\.app/)
    } finally {
      if (antes === undefined) delete process.env.APP_URL
      else process.env.APP_URL = antes
    }
  })

  test('o domínio padrão é o de produção; só quem chama a função direto (teste) pode trocá-lo', () => {
    expect(seo.CANONICAL_BASE).toBe(BASE)
    const html = seo.buildPageHtml(real, '/planos', 'https://exemplo.test')
    expect(grab(html, /<link rel="canonical" href="([^"]*)"/)).toBe('https://exemplo.test/planos')
  })
})

describe('cache (igual ao de antes)', () => {
  test('"/" mantém max-age=0 e as demais páginas ficam sem cache', async () => {
    const app = makeApp(dir)
    expect((await request(app).get('/')).headers['cache-control']).toBe('public, max-age=0')
    const planos = await request(app).get('/planos')
    expect(planos.headers['cache-control']).toMatch(/no-store/)
    expect(planos.headers['pragma']).toBe('no-cache')
    expect(planos.headers['expires']).toBe('0')
  })
})

describe('modo seguro: sem as etiquetas esperadas a página é servida como antes', () => {
  const semOg = '<!DOCTYPE html><html><head><title>x</title><meta name="description" content="y" /></head><body><div id="root"></div></body></html>'

  test('modelo sem as etiquetas do Open Graph → buildPageHtml devolve null', () => {
    expect(seo.buildPageHtml(semOg, '/planos')).toBeNull()
  })

  test('páginas fora da raiz: servem o index.html sem alteração e sem cache, sem passar a vez (não conta o limitador 2 vezes)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-pages-sem-'))
    try {
      fs.writeFileSync(path.join(tmp, 'index.html'), semOg)
      const res = await request(makeApp(tmp)).get('/planos')
      expect(res.status).toBe(200)
      expect(res.text).toBe(semOg)
      expect(res.text).not.toBe('RESTO-DO-APP')
      expect(res.headers['cache-control']).toMatch(/no-store/)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  test('raiz: devolve a vez ao express.static, como antes', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-pages-sem-'))
    try {
      fs.writeFileSync(path.join(tmp, 'index.html'), semOg)
      const res = await request(makeApp(tmp)).get('/')
      expect(res.status).toBe(404)
      expect(res.text).toBe('RESTO-DO-APP')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  test('index.html ilegível: raiz passa a vez, demais páginas dão o mesmo erro do catch-all, e o aviso sai UMA vez só', async () => {
    const logger = require('../src/lib/logger')
    const aviso = jest.spyOn(logger, 'warn').mockImplementation(() => {})
    const vazio = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-pages-vazio-'))
    try {
      const app = makeApp(vazio)
      expect((await request(app).get('/')).text).toBe('RESTO-DO-APP')
      expect((await request(app).get('/planos')).status).toBe(404) // sendFile não acha o arquivo → erro 404 do Express
      expect((await request(app).get('/termos')).status).toBe(404)
      expect((await request(app).get('/login')).status).toBe(404)
      expect(aviso).toHaveBeenCalledTimes(1)
    } finally {
      aviso.mockRestore()
      fs.rmSync(vazio, { recursive: true, force: true })
    }
  })

  test('chave fora da lista → null', () => {
    expect(seo.buildPageHtml(real, '/dashboard')).toBeNull()
  })
})

describe('ligação no servidor (guarda sobre o código de server.js)', () => {
  // O server.js real só liga isto em produção e, em teste, ele abriria uma porta de rede; por isso estes guardas leem o código.
  const src = fs.readFileSync(path.join(__dirname, '../src/server.js'), 'utf8')
  const pos = (s) => { const i = src.indexOf(s); expect({ s, achou: i >= 0 }).toEqual({ s, achou: true }); return i }

  test('as páginas públicas vêm ANTES do express.static (que serviria o index.html puro em "/") e do catch-all', () => {
    const raiz = pos('app.get(seoPages.ROOT_PATHS')
    expect(raiz).toBeLessThan(pos('app.use(express.static(publicPath'))
    expect(raiz).toBeLessThan(pos("app.get('*', staticLimiter"))
  })

  test('vêm depois do portão da homologação', () => {
    expect(pos('stagingGate()')).toBeLessThan(pos('app.get(seoPages.ROOT_PATHS'))
  })

  test('as páginas fora da raiz passam pelo mesmo limitador do catch-all; a raiz segue sem limitador, como antes', () => {
    expect(src).toContain('app.get(seoPages.OTHER_PATHS, staticLimiter, seoPageHandler)')
    expect(src).toMatch(/app\.get\(seoPages\.ROOT_PATHS, seoPageHandler\)/)
  })

  test('toda página do sitemap tem etiqueta própria (nenhuma fica sem canônica)', () => {
    const doSitemap = [...src.matchAll(/<loc>\$\{BASE\}([^<]*)<\/loc>/g)].map(m => m[1] || '/')
    expect(doSitemap.length).toBeGreaterThanOrEqual(6)
    for (const p of doSitemap) expect({ p, tem: !!seo.PAGES[p] }).toEqual({ p, tem: true })
  })
})

describe('guardas contra regressão', () => {
  const comTexto = Object.entries(seo.PAGES).filter(([, p]) => p.title)

  test('títulos e descrições são únicos, e não repetem os da home', () => {
    const titulos = comTexto.map(([, p]) => p.title)
    const descricoes = comTexto.map(([, p]) => p.description)
    expect(new Set(titulos).size).toBe(titulos.length)
    expect(new Set(descricoes).size).toBe(descricoes.length)
    expect(titulos).not.toContain(grab(real, /<title>([^<]*)<\/title>/))
    expect(descricoes).not.toContain(grab(real, /<meta name="description" content="([^"]*)"/))
  })

  test('tamanhos que o Google exibe sem cortar: título até 60, descrição até 160', () => {
    for (const [key, p] of comTexto) {
      expect({ key, n: p.title.length <= 60 }).toEqual({ key, n: true })
      expect({ key, n: p.description.length <= 160 }).toEqual({ key, n: true })
    }
  })

  test('nenhum endereço do Cloud Run no index.html nem no robots.txt (a página oficial é o domínio próprio)', () => {
    expect(real).not.toMatch(/run\.app/)
    const robots = fs.readFileSync(ROBOTS, 'utf8')
    expect(robots).not.toMatch(/run\.app/)
    expect(robots).toMatch(/^Sitemap: https:\/\/myfinancepro\.com\.br\/sitemap\.xml$/m)
  })

  test('as rotas públicas do robots.txt (Allow) têm etiqueta própria', () => {
    const robots = fs.readFileSync(ROBOTS, 'utf8')
    const permitidas = [...robots.matchAll(/^Allow: (\/\S*)$/gm)].map(m => m[1]).filter(p => p !== '/')
    for (const p of permitidas) expect(seo.PAGES[p]).toBeDefined()
  })
})
