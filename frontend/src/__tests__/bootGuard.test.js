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
