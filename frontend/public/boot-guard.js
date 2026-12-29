// Vigia de abertura do Nancy.
//
// Por que existe: quando o site abria e a tela ficava vazia, presa na abertura (vídeo) ou carregando para sempre, a pessoa
// não via mensagem nenhuma e a gente não recebia nenhum aviso (o caso real: um bloqueador de anúncio escondia o login e a
// página ficava toda branca). Este arquivo roda ANTES do app, independe do React e faz três coisas:
//   1. anota os erros de abertura (arquivo que não carregou, erro de script, promessa rejeitada);
//   2. se, depois de alguns segundos, a tela continua vazia/presa, mostra uma mensagem com "Tentar de novo" e um código;
//   3. manda um aviso para /api/client-log (cai no log do servidor) e, se houver sinal de cópia ruim guardada no navegador,
//      limpa essa cópia e recarrega UMA vez sozinho.
// Se o app abrir normal (mesmo devagar), o aviso some sozinho. Script externo porque o CSP só libera script-src 'self'.
// ES5 de propósito (não passa pelo bundler) e tudo em try/catch: o vigia nunca pode ser a causa de um problema.
(function () {
  'use strict'
  if (window.__nancyBoot) return

  // Tempos (ms). Os testes encurtam com window.__nancyBootMs = { blank: 1500, loader: 1500, tick: 200 } antes de o script rodar.
  var cfg = window.__nancyBootMs || {}
  var T_BLANK = cfg.blank || 15000   // tela vazia ou abertura (vídeo) presa
  var T_LOADER = cfg.loader || 22000 // anel de "carregando" (a API pode levar até 15s para desistir)
  var TICK = cfg.tick || 1000

  var errors = []
  var visibleMs = 0
  var last = Date.now()
  var started = Date.now()
  var incident = ''
  var overlay = null
  var reported = {}
  var visto = null // último tipo de problema visto (para recomeçar a espera quando muda ou some)
  var curando = false // limpando a cópia e recarregando: não mostrar mensagem nem avisar de novo nesse meio tempo
  var HEAL_KEY = 'nancy:boot-heal'
  var RETRY_KEY = 'nancy:boot-retry-at' // quando o "Tentar de novo" do carregando recarregou a página pela última vez

  function short(v, n) { v = String(v == null ? '' : v); return v.length > n ? v.slice(0, n) : v }
  function pathOf(u) { try { return new URL(u, location.href).pathname } catch (e) { return '' } }
  function note(t, m, u) { if (errors.length < 10) errors.push({ t: t, m: short(m, 160), u: short(pathOf(u || ''), 100) }) }
  function store(get, k, v) {
    try { if (get) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); return true } catch (e) { return get ? null : false }
  }
  function newId() {
    var a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = ''
    for (var i = 0; i < 6; i++) s += a.charAt(Math.floor(Math.random() * a.length))
    return s
  }

  // 1. Anota erros. O "true" (fase de captura) é o que pega arquivo que não carregou: esse erro não sobe (bubble) na página.
  window.addEventListener('error', function (e) {
    try {
      var el = e.target
      if (el && el !== window && el.tagName) {
        // Só o que o app precisa para abrir: scripts, estilos e módulos. Pré-carga de fonte/imagem que falha não quebra nada.
        var rel = el.tagName === 'LINK' ? String(el.rel || '').toLowerCase() : ''
        if (el.tagName === 'SCRIPT' || rel === 'stylesheet' || rel === 'modulepreload') note('res', 'falha ao carregar ' + el.tagName.toLowerCase(), el.src || el.href)
      } else {
        note('js', e.message, e.filename)
      }
    } catch (x) {}
  }, true)
  window.addEventListener('unhandledrejection', function (e) {
    try { note('promise', e.reason && (e.reason.message || e.reason), '') } catch (x) {}
  })
  // O Vite avisa quando o arquivo de uma tela não carregou (aba aberta antes de um deploy, bloqueio, rede).
  window.addEventListener('vite:preloadError', function (e) {
    try { note('res', 'falha ao carregar tela', e && e.payload && (e.payload.message || '')) } catch (x) {}
  })

  // 2. Diagnóstico da tela.
  function visivel(el) {
    if (!el) return false
    var r = el.getBoundingClientRect()
    var cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'
  }
  function vazia() {
    // Nada pintado: em cinco pontos da janela, o que está por cima é só a página/#root (sem nenhum conteúdo).
    var root = document.getElementById('root')
    var pts = [[0.5, 0.5], [0.25, 0.3], [0.75, 0.3], [0.5, 0.8], [0.5, 0.2]]
    for (var i = 0; i < pts.length; i++) {
      var el = document.elementFromPoint(window.innerWidth * pts[i][0], window.innerHeight * pts[i][1])
      if (el && el !== document.documentElement && el !== document.body && el !== root) return false
    }
    return true
  }
  function diagnostico() {
    var splash = document.getElementById('app-splash')
    if (splash && visivel(splash)) return 'splash-stuck'                // o app não chegou a abrir (arquivo principal não carregou)
    if (visivel(document.querySelector('.app-loader'))) return 'loader-stuck' // carregando para sempre
    if (vazia()) return 'blank'                                         // abriu, mas nada aparece (extensão escondendo, erro mudo)
    return null
  }

  // O que o "carregando" estava esperando: o texto dele e os pedidos à API (feito por services/api.js em window.__nancyNet):
  // quais estavam pendentes e como terminaram os últimos (só rota e status, sem query nem dado da pessoa).
  function loaderLabel() {
    try { var l = document.querySelector('.app-loader'); return l ? short((l.textContent || '').replace(/\s+/g, ' ').trim(), 60) : '' } catch (e) { return '' }
  }
  function netSnapshot() {
    try {
      var n = window.__nancyNet
      if (!n) return null
      var now = Date.now(), pend = [], k
      for (k in n.pending) { if (pend.length < 6) pend.push({ p: short(n.pending[k].p, 60), ms: now - n.pending[k].t }) }
      var last = (n.last || []).slice(-6).map(function (x) { return { p: short(x.p, 60), s: x.s, ms: x.ms } })
      return { pending: pend, last: last }
    } catch (e) { return null }
  }

  // 3. Aviso ao servidor.
  function report(kind, extra) {
    try {
      var key = kind + (extra && extra.auto ? ':auto' : '')
      if (reported[key]) return
      reported[key] = true
      if (!incident) incident = newId()
      var main = document.querySelector('script[type="module"][src*="/assets/"]')
      var hasAccount = false
      try { hasAccount = localStorage.getItem('nancy_has_account') === '1' } catch (e) {}
      var dados = {
        kind: kind, id: incident, path: location.pathname, vw: window.innerWidth, vh: window.innerHeight,
        online: navigator.onLine, theme: document.documentElement.getAttribute('data-theme') || '', hasAccount: hasAccount,
        sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller), auto: !!(extra && extra.auto),
        build: main ? pathOf(main.src).split('/').pop() : '', ms: Date.now() - started, errors: errors,
      }
      var label = loaderLabel(), snap = netSnapshot()
      if (label) dados.loader = label
      if (snap) dados.net = snap
      var body = JSON.stringify(dados)
      var ok = false
      try { ok = navigator.sendBeacon && navigator.sendBeacon('/api/client-log', new Blob([body], { type: 'application/json' })) } catch (e) {}
      if (!ok && window.fetch) fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true, credentials: 'omit' }).catch(function () {})
    } catch (x) {}
  }

  // Limpa a cópia guardada pelo navegador (arquivos do app) e recarrega. Na 2ª tentativa também remove o service worker.
  function heal(forte) {
    var feito = false
    function recarrega() { if (feito) return; feito = true; try { location.reload() } catch (e) {} }
    var p = []
    try { if (window.caches && caches.keys) p.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k) })) })) } catch (e) {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        p.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
          return Promise.all(rs.map(function (r) { return forte ? r.unregister() : r.update() }))
        }))
      }
    } catch (e) {}
    Promise.all(p).then(recarrega, recarrega)
    setTimeout(recarrega, 3000)
  }

  // Mensagem na tela (por cima de tudo, no estilo do app).
  function remove() { if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); overlay = null }
  function el(tag, css, text) {
    var n = document.createElement(tag)
    if (css) n.style.cssText = css
    if (text) n.textContent = text
    return n
  }
  function show(kind) {
    if (overlay) return
    if (!incident) incident = newId()
    var temArquivo = false
    for (var i = 0; i < errors.length; i++) if (errors[i].t === 'res') temArquivo = true
    var motivo = kind === 'blank' && !temArquivo
      ? 'A página abriu, mas o conteúdo não apareceu. Isso costuma acontecer quando um bloqueador de anúncios ou outra extensão do navegador esconde partes do site. Desative-o para este site e tente de novo.'
      : kind === 'loader-stuck'
        ? 'O Nancy abriu, mas está demorando para receber a resposta do servidor. Aguarde alguns segundos; se continuar assim, toque em “Tentar de novo”.'
        : 'Alguns arquivos do app não carregaram (internet instável ou uma cópia antiga guardada no navegador). Toque em “Tentar de novo”.'

    overlay = el('div', 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#0b1020;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;')
    overlay.id = 'nancy-boot-guard'
    overlay.setAttribute('role', 'alert')
    var box = el('div', 'max-width:420px;text-align:center;line-height:1.5;')
    box.appendChild(el('h1', 'margin:0 0 12px;font-size:22px;font-weight:700;', 'Não conseguimos abrir o Nancy'))
    box.appendChild(el('p', 'margin:0 0 20px;font-size:15px;opacity:.85;', motivo))
    var btn = 'display:block;width:100%;box-sizing:border-box;margin:0 0 10px;padding:14px 16px;border-radius:12px;font-size:16px;font-weight:600;cursor:pointer;'
    var b1 = el('button', btn + 'border:0;background:#1C48FF;color:#fff;', 'Tentar de novo')
    b1.type = 'button'; b1.id = 'nancy-boot-retry'
    b1.onclick = function () {
      if (kind === 'loader-stuck') {
        // O app já abriu (só a resposta do servidor demora): não há cópia ruim para limpar. Recarregar em rajada (vários toques,
        // F5) só gasta mais do limite de pedidos e piora a espera. Depois de uma recarga, nos 30 s seguintes o botão só fecha
        // o aviso e dá mais um tempo de espera.
        var t = Number(store(true, RETRY_KEY) || 0)
        if (Date.now() - t < 30000) { remove(); visibleMs = 0; return }
        store(false, RETRY_KEY, String(Date.now()))
        try { location.reload() } catch (e) {}
        return
      }
      var n = Number(store(true, HEAL_KEY) || 0); store(false, HEAL_KEY, String(n + 1)); heal(n >= 1)
    }
    var b2 = el('button', btn + 'border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;', 'Continuar esperando')
    b2.type = 'button'; b2.id = 'nancy-boot-wait'
    b2.onclick = function () { remove(); visibleMs = 0 } // dá mais um tempo antes de avisar de novo
    box.appendChild(b1); box.appendChild(b2)
    box.appendChild(el('p', 'margin:14px 0 0;font-size:12px;opacity:.6;', 'Código do problema: ' + incident))
    overlay.appendChild(box)
    document.body.appendChild(overlay)
  }

  // Recarrega sozinho UMA vez, só quando há sinal de arquivo ruim/cópia velha (e nunca em laço).
  function autoCura(kind) {
    var sinal = kind === 'splash-stuck'
    for (var i = 0; i < errors.length; i++) if (errors[i].t === 'res') sinal = true
    if (!sinal || store(true, HEAL_KEY)) return false
    if (!store(false, HEAL_KEY, '1')) return false // sem armazenamento não dá para garantir "uma vez só": não recarrega
    report(kind, { auto: true })
    curando = true
    setTimeout(function () { curando = false }, 6000) // se a recarga não acontecer, volta a vigiar
    heal(false)
    return true
  }

  // Confere de tempos em tempos. Só conta o tempo com a aba visível (aba em segundo plano atrasa o app de propósito).
  setInterval(function () {
    try {
      var now = Date.now()
      if (!document.hidden) visibleMs += now - last
      last = now
      if (!document.body || curando) return
      if (overlay) { // já avisou: se o app abriu, tira o aviso
        overlay.style.display = 'none'
        var d = diagnostico()
        if (d) overlay.style.display = 'flex'; else remove()
        return
      }
      var kind = diagnostico()
      // A espera só vale para UM problema contínuo: com o app bem (nenhum diagnóstico) ou quando o problema muda (abertura → carregando),
      // o relógio recomeça. Sem isto, quem usava o app por mais de 22 s e voltava a uma tela que carrega (cache de 30 s vencido) via
      // "Não conseguimos abrir o Nancy" na hora, e o aviso falso gastava o único aviso permitido por tipo.
      if (!kind) { visibleMs = 0; visto = null; return }
      if (visto && kind !== visto) visibleMs = 0
      visto = kind
      if (visibleMs < (kind === 'loader-stuck' ? T_LOADER : T_BLANK)) return
      if (autoCura(kind)) return
      report(kind)
      show(kind)
    } catch (x) {}
  }, TICK)

  window.__nancyBoot = {
    // Para o ErrorBoundary do app: erro de tela capturado pelo React.
    reportReactError: function (message) { note('js', message, ''); report('react-error') },
    heal: heal,
    errors: errors,
  }
})()
