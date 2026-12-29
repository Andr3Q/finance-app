// Vigia de abertura (public/boot-guard.js) — lógica rodando de verdade no jsdom, com relógio falso.
// O comportamento em navegador real (bloqueio de arquivo, extensão escondendo a tela) está em e2e/tests/boot-guard.spec.js.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = fs.readFileSync(path.resolve(DIR, '../../public/boot-guard.js'), 'utf8')
const INDEX = fs.readFileSync(path.resolve(DIR, '../../index.html'), 'utf8')

const GUARD = '#nancy-boot-guard'
const RealBlob = globalThis.Blob
let beacon, reloads

function carrega({ blank = 1000, loader = 1000, tick = 100 } = {}) {
  delete window.__nancyBoot
  window.__nancyBootMs = { blank, loader, tick }
  // eslint-disable-next-line no-new-func
  new Function(SCRIPT)()
}
const avanca = (ms) => vi.advanceTimersByTime(ms)
const payload = (i = 0) => JSON.parse(beacon.mock.calls[i][1].__texto)

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = '<div id="root"></div>'
  sessionStorage.clear(); localStorage.clear()
  document.documentElement.setAttribute('data-theme', 'dark')
  window.history.pushState({}, '', '/login?utm_source=ig&fbclid=abc123&token=segredo')
  // jsdom não calcula layout: sem isto nada é "visível"
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 100, top: 0, left: 0, right: 100, bottom: 100 })
  // por padrão a tela está "vazia": em todo ponto só há a página
  document.elementFromPoint = vi.fn(() => document.body)
  // sendBeacon recebe um Blob; o jsdom não lê Blob de forma síncrona: o Blob de teste guarda o texto
  beacon = vi.fn(() => true)
  globalThis.Blob = class extends RealBlob { constructor(parts, o) { super(parts, o); this.__texto = parts.join('') } }
  navigator.sendBeacon = beacon
  reloads = 0
  const loc = window.location
  delete window.location
  window.location = { ...loc, pathname: '/login', href: 'http://localhost/login?utm_source=ig', reload: () => { reloads++ } }
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); globalThis.Blob = RealBlob; delete window.__nancyBoot; delete window.__nancyBootMs })

describe('vigia de abertura — tela vazia', () => {
  it('depois do tempo, mostra a mensagem com botão e código, e avisa o servidor com o mesmo código', () => {
    carrega()
    avanca(900)
    expect(document.querySelector(GUARD)).toBeNull() // ainda dentro do prazo
    avanca(400)
    const caixa = document.querySelector(GUARD)
    expect(caixa).not.toBeNull()
    expect(caixa.textContent).toContain('Não conseguimos abrir o Nancy')
    expect(caixa.textContent).toContain('bloqueador de anúncios')
    expect(document.querySelector('#nancy-boot-retry').textContent).toBe('Tentar de novo')
    const codigo = caixa.textContent.match(/Código do problema: ([A-Z0-9]{6})/)
    expect(codigo).not.toBeNull()

    expect(beacon).toHaveBeenCalledTimes(1)
    expect(beacon.mock.calls[0][0]).toBe('/api/client-log')
    expect(payload()).toMatchObject({ kind: 'blank', id: codigo[1], path: '/login', theme: 'dark', auto: false })
  })

  it('o aviso não leva query string nem dados da pessoa', () => {
    localStorage.setItem('nancy_has_account', '1')
    carrega(); avanca(1400)
    const p = payload()
    expect(JSON.stringify(p)).not.toMatch(/fbclid|utm_source|segredo/)
    expect(p.hasAccount).toBe(true) // só "sim/não": nunca o conteúdo do armazenamento
    expect(Object.keys(p).sort()).toEqual(['auto', 'build', 'errors', 'hasAccount', 'id', 'kind', 'ms', 'online', 'path', 'sw', 'theme', 'vh', 'vw'])
  })

  it('tela com conteúdo (qualquer elemento por cima da página) não gera aviso', () => {
    document.elementFromPoint = vi.fn(() => document.createElement('div'))
    carrega(); avanca(5000)
    expect(document.querySelector(GUARD)).toBeNull()
    expect(beacon).not.toHaveBeenCalled()
  })

  it('aba em segundo plano não conta tempo (o navegador atrasa o app de propósito)', () => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    carrega(); avanca(10000)
    expect(document.querySelector(GUARD)).toBeNull()
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    avanca(1400)
    expect(document.querySelector(GUARD)).not.toBeNull()
  })

  it('quando o app abre (mesmo tarde), a mensagem some sozinha', () => {
    carrega(); avanca(1400)
    expect(document.querySelector(GUARD)).not.toBeNull()
    document.elementFromPoint = vi.fn(() => document.createElement('main')) // o app apareceu
    avanca(300)
    expect(document.querySelector(GUARD)).toBeNull()
  })

  it('"Continuar esperando" fecha a mensagem e só avisa de novo depois de outro prazo', () => {
    carrega(); avanca(1400)
    document.querySelector('#nancy-boot-wait').click()
    expect(document.querySelector(GUARD)).toBeNull()
    avanca(600)
    expect(document.querySelector(GUARD)).toBeNull()
    avanca(800)
    expect(document.querySelector(GUARD)).not.toBeNull()
    expect(beacon).toHaveBeenCalledTimes(1) // o mesmo tipo de problema é avisado uma vez só por carregamento
  })
})

describe('vigia de abertura — abertura presa e carregando para sempre', () => {
  it('abertura (vídeo) ainda na tela depois do prazo = splash-stuck; recarrega sozinho UMA vez', () => {
    document.body.insertAdjacentHTML('afterbegin', '<div id="app-splash"></div>')
    carrega(); avanca(1400)
    expect(beacon).toHaveBeenCalledTimes(1)
    expect(payload()).toMatchObject({ kind: 'splash-stuck', auto: true })
    avanca(3500)
    expect(reloads).toBe(1) // limpou a cópia guardada e recarregou
    expect(sessionStorage.getItem('nancy:boot-heal')).toBe('1')
  })

  it('depois dessa recarga, se continua presa: mostra a mensagem em vez de recarregar de novo (sem laço)', () => {
    sessionStorage.setItem('nancy:boot-heal', '1')
    document.body.insertAdjacentHTML('afterbegin', '<div id="app-splash"></div>')
    carrega(); avanca(5000)
    expect(reloads).toBe(0)
    expect(document.querySelector(GUARD)).not.toBeNull()
    expect(document.querySelector(GUARD).textContent).toContain('Alguns arquivos do app não carregaram')
    expect(payload()).toMatchObject({ kind: 'splash-stuck', auto: false })
  })

  it('sem armazenamento (aba privada bloqueada) não recarrega sozinho: não dá para garantir "uma vez só"', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado') })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado') })
    document.body.insertAdjacentHTML('afterbegin', '<div id="app-splash"></div>')
    carrega(); avanca(5000)
    expect(reloads).toBe(0)
    expect(document.querySelector(GUARD)).not.toBeNull()
  })

  it('anel de carregando que nunca sai = loader-stuck', () => {
    document.body.insertAdjacentHTML('afterbegin', '<div class="app-loader"></div>')
    carrega({ loader: 2000 }); avanca(1500)
    expect(document.querySelector(GUARD)).toBeNull()
    avanca(800)
    expect(payload()).toMatchObject({ kind: 'loader-stuck', auto: false })
    expect(document.querySelector(GUARD)).not.toBeNull()
  })
})

describe('vigia de abertura — carregando que demora (loader-stuck)', () => {
  const RETRY = '#nancy-boot-retry'
  const travado = () => {
    document.body.insertAdjacentHTML('afterbegin', '<div class="app-loader"><span>Carregando suas finanças…</span></div>')
    carrega({ loader: 1000 }); avanca(1400)
  }
  afterEach(() => { delete window.__nancyNet })

  it('a mensagem fala do servidor demorando (não de "arquivos que não carregaram")', () => {
    travado()
    const t = document.querySelector(GUARD).textContent
    expect(t).toContain('demorando para receber a resposta do servidor')
    expect(t).not.toContain('Alguns arquivos do app não carregaram')
  })

  it('o aviso diz o texto do carregando e o que a rede esperava (só rota e status)', () => {
    window.__nancyNet = {
      pending: { 3: { p: '/transactions/summary', t: Date.now() - 4000 } },
      last: [{ p: '/auth/me', s: 200, ms: 150 }, { p: '/transactions/dashboard', s: 429, ms: 80 }],
    }
    travado()
    const p = payload()
    expect(p.loader).toBe('Carregando suas finanças…')
    expect(p.net.pending).toEqual([{ p: '/transactions/summary', ms: expect.any(Number) }])
    expect(p.net.pending[0].ms).toBeGreaterThanOrEqual(4000)
    expect(p.net.last).toEqual([{ p: '/auth/me', s: 200, ms: 150 }, { p: '/transactions/dashboard', s: 429, ms: 80 }])
  })

  it('sem registro de rede e sem carregando, o aviso não ganha os campos novos', () => {
    carrega(); avanca(1400)
    const p = payload()
    expect(p.loader).toBeUndefined()
    expect(p.net).toBeUndefined()
  })

  it('"Tentar de novo" recarrega sem limpar a cópia do app (o app já abriu) e NÃO recarrega de novo em seguida', () => {
    const apaga = vi.fn(() => Promise.resolve(true))
    window.caches = { keys: () => Promise.resolve(['a']), delete: apaga }
    travado()
    document.querySelector(RETRY).click()
    expect(reloads).toBe(1)
    expect(apaga).not.toHaveBeenCalled()
    // ainda travado: o aviso volta, mas o botão dentro dos 30 s só fecha o aviso e dá mais um tempo
    avanca(1400)
    expect(document.querySelector(GUARD)).not.toBeNull()
    document.querySelector(RETRY).click()
    document.querySelector(RETRY) // (o aviso fecha)
    expect(reloads).toBe(1)
    expect(document.querySelector(GUARD)).toBeNull()
    delete window.caches
  })

  it('passados 30 s da última recarga, "Tentar de novo" recarrega outra vez', () => {
    travado()
    document.querySelector(RETRY).click()
    expect(reloads).toBe(1)
    avanca(31000)
    document.querySelector(RETRY).click()
    expect(reloads).toBe(2)
  })

  it('em tela vazia o botão continua limpando a cópia do app (comportamento de antes)', () => {
    const apaga = vi.fn(() => Promise.resolve(true))
    window.caches = { keys: () => Promise.resolve(['a']), delete: apaga }
    sessionStorage.setItem('nancy:boot-heal', '1')
    carrega(); avanca(1400)
    document.querySelector(RETRY).click()
    expect(sessionStorage.getItem('nancy:boot-heal')).toBe('2')
    delete window.caches
  })
})

describe('vigia de abertura — espera recomeça quando o app está bem', () => {
  const conteudo = () => { document.elementFromPoint = vi.fn(() => document.createElement('div')) }

  it('app aberto e em uso por muito tempo, depois um "carregando" normal de 1 tick: NÃO mostra o aviso nem avisa o servidor', () => {
    conteudo()
    carrega({ loader: 2000 })
    avanca(30000) // usando o app: tempo de sobra para passar do limite do "carregando"
    document.body.insertAdjacentHTML('afterbegin', '<div class="app-loader"></div>') // trocou de tela e a lista recarrega
    avanca(300)
    expect(document.querySelector(GUARD)).toBeNull()
    expect(beacon).not.toHaveBeenCalled()
    document.querySelector('.app-loader').remove() // carregou
    avanca(1000)
    expect(document.querySelector(GUARD)).toBeNull()
    expect(beacon).not.toHaveBeenCalled()
  })

  it('o "carregando" que de fato trava depois disso ainda é avisado (o aviso falso não gasta o único aviso do tipo)', () => {
    conteudo()
    carrega({ loader: 2000 })
    avanca(30000)
    document.body.insertAdjacentHTML('afterbegin', '<div class="app-loader"></div>')
    avanca(1500)
    expect(document.querySelector(GUARD)).toBeNull() // ainda dentro do prazo
    avanca(1000)
    expect(document.querySelector(GUARD)).not.toBeNull()
    expect(payload()).toMatchObject({ kind: 'loader-stuck' })
  })

  it('dois carregamentos curtos separados por tela boa não se somam', () => {
    conteudo()
    carrega({ loader: 2000 })
    for (let i = 0; i < 5; i++) {
      document.body.insertAdjacentHTML('afterbegin', '<div class="app-loader"></div>')
      avanca(1200) // 5 x 1,2 s = 6 s no total, mas nunca 2 s seguidos
      document.querySelector('.app-loader').remove()
      avanca(300)
    }
    expect(document.querySelector(GUARD)).toBeNull()
    expect(beacon).not.toHaveBeenCalled()
  })

  it('a abertura (vídeo) que passa para o "carregando" não soma os dois tempos: o "carregando" conta desde que apareceu', () => {
    carrega({ blank: 3000, loader: 2000 })
    document.body.insertAdjacentHTML('afterbegin', '<div id="app-splash"></div>')
    avanca(2500) // abertura ainda dentro do prazo (3 s)
    document.getElementById('app-splash').remove()
    document.body.insertAdjacentHTML('afterbegin', '<div class="app-loader"></div>')
    avanca(1000) // se somasse (3,5 s) já estouraria os 2 s do "carregando"
    expect(document.querySelector(GUARD)).toBeNull()
    avanca(1500)
    expect(document.querySelector(GUARD)).not.toBeNull()
  })
})

describe('vigia de abertura — erros anotados', () => {
  it('arquivo que não carregou entra no aviso (só o caminho, sem query) e muda a dica', () => {
    sessionStorage.setItem('nancy:boot-heal', '1') // a recarga automática (testada acima) já foi usada: aqui interessa a mensagem
    carrega()
    const s = document.createElement('script'); s.src = '/assets/index-abc.js?token=segredo'
    document.head.appendChild(s)
    s.dispatchEvent(new Event('error')) // erro de recurso: não "sobe", o vigia escuta na fase de captura
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', filename: 'http://x/assets/a.js?z=1' }))
    avanca(1400)
    const p = payload()
    expect(p.errors).toEqual([
      { t: 'res', m: 'falha ao carregar script', u: '/assets/index-abc.js' },
      { t: 'js', m: 'boom', u: '/assets/a.js' },
    ])
    expect(document.querySelector(GUARD).textContent).toContain('Alguns arquivos do app não carregaram')
    expect(document.querySelector(GUARD).textContent).not.toContain('bloqueador de anúncios')
  })

  it('só conta o que o app precisa para abrir: pré-carga de fonte que falha não vira erro (nem muda a dica)', () => {
    carrega()
    const fonte = document.createElement('link'); fonte.rel = 'preload'; fonte.href = '/assets/sora-latin-x.woff2'
    document.head.appendChild(fonte); fonte.dispatchEvent(new Event('error'))
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/assets/index-x.css?v=1'
    document.head.appendChild(css); css.dispatchEvent(new Event('error'))
    const mod = document.createElement('link'); mod.rel = 'modulepreload'; mod.href = '/assets/vendor-x.js'
    document.head.appendChild(mod); mod.dispatchEvent(new Event('error'))
    const img = document.createElement('img'); img.src = '/x.png'; document.body.appendChild(img); img.dispatchEvent(new Event('error'))
    sessionStorage.setItem('nancy:boot-heal', '1')
    avanca(1400)
    expect(payload().errors).toEqual([
      { t: 'res', m: 'falha ao carregar link', u: '/assets/index-x.css' },
      { t: 'res', m: 'falha ao carregar link', u: '/assets/vendor-x.js' },
    ])
  })

  it('guarda no máximo 10 erros e textos curtos', () => {
    carrega()
    for (let i = 0; i < 30; i++) window.dispatchEvent(new ErrorEvent('error', { message: 'x'.repeat(500) + i }))
    avanca(1400)
    expect(payload().errors).toHaveLength(10)
    expect(payload().errors[0].m).toHaveLength(160)
  })

  it('reportReactError (usado pelo ErrorBoundary) avisa o servidor com o tipo react-error', () => {
    carrega()
    window.__nancyBoot.reportReactError('Cannot read properties of undefined')
    expect(payload()).toMatchObject({ kind: 'react-error', errors: [{ t: 'js', m: 'Cannot read properties of undefined' }] })
  })
})

describe('vigia de abertura — o arquivo em si', () => {
  it('é ES5 (não passa pelo bundler): sem arrow function, let/const, template string nem classe', () => {
    const semComentarios = SCRIPT.replace(/\/\/.*$/gm, '')
    expect(semComentarios).not.toMatch(/=>/)
    expect(semComentarios).not.toMatch(/\b(let|const|class)\s/)
    expect(semComentarios).not.toMatch(/`/)
  })

  it('não usa innerHTML nem eval (texto só por textContent)', () => {
    expect(SCRIPT).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|\beval\(|document\.write/)
  })

  it('carregar duas vezes não duplica o vigia', () => {
    carrega()
    const primeiro = window.__nancyBoot
    // eslint-disable-next-line no-new-func
    new Function(SCRIPT)()
    expect(window.__nancyBoot).toBe(primeiro)
  })

  it('index.html carrega o vigia ANTES do app (módulo), por arquivo próprio (o CSP só libera script-src self)', () => {
    const guard = INDEX.indexOf('src="/boot-guard.js"')
    const app = INDEX.indexOf('type="module"')
    expect(guard).toBeGreaterThan(0)
    expect(app).toBeGreaterThan(guard)
    expect(INDEX).not.toMatch(/<script>[^<]/i) // nada de script inline (i: pega também <SCRIPT>)
  })
})
