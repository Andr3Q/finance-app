import { describe, test, expect, vi, beforeEach } from 'vitest'

// O SDK real nunca é carregado nestes testes: o que importa é COMO o app o configura e o que ele deixa sair.
const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  captureException: vi.fn(),
  breadcrumbsIntegration: vi.fn((opts) => ({ name: 'Breadcrumbs', opts })),
}))
vi.mock('@sentry/react', () => sentry)

const DSN = 'https://abc123@o1.ingest.us.sentry.io/42'

// Cada teste começa com o módulo "novo" (sem SDK carregado, contador zerado).
async function carregar() {
  vi.resetModules()
  return import('../services/errorMonitoring.js')
}

beforeEach(() => {
  sentry.init.mockClear()
  sentry.captureException.mockClear()
  sentry.breadcrumbsIntegration.mockClear()
})

describe('limparUrl — token na URL nunca sai', () => {
  test('tira query e fragmento (links de redefinir senha e confirmar e-mail levam token)', async () => {
    const { limparUrl } = await carregar()
    expect(limparUrl('https://myfinancepro.com.br/reset-password?token=SEGREDO#x')).toBe('https://myfinancepro.com.br/reset-password')
    expect(limparUrl('/confirmar-troca-email?token=SEGREDO')).toBe('/confirmar-troca-email')
    expect(limparUrl('/planos')).toBe('/planos')
  })
  test('valor que não é texto passa como está', async () => {
    const { limparUrl } = await carregar()
    expect(limparUrl(undefined)).toBeUndefined()
    expect(limparUrl(null)).toBeNull()
  })
})

describe('ambienteDoEndereco — homologação e produção não se misturam', () => {
  test.each([
    ['finance-app-staging-vzcnezphtq-rj.a.run.app', 'staging'],
    ['myfinancepro.com.br', 'production'],
    ['finance-app-1042158013294.southamerica-east1.run.app', 'production'],
    ['localhost', 'development'],
    ['127.0.0.1', 'development'],
    ['', 'desconhecido'],
    [undefined, 'desconhecido'],
  ])('%s → %s', async (host, esperado) => {
    const { ambienteDoEndereco } = await carregar()
    expect(ambienteDoEndereco(host)).toBe(esperado)
  })
})

describe('IGNORAR_ERROS — ruído que gastaria a cota grátis', () => {
  // Mesmo critério do Sentry: texto = "contém"; expressão regular = "casa".
  const ignorado = (lista, msg) => lista.some((p) => (p instanceof RegExp ? p.test(msg) : msg.includes(p)))

  test.each([
    // Medidos na homologação com o Safari (WebKit): o registro do Service Worker falha quando a rede oscila ou a página navega.
    ['Safari: registro do worker', 'Script https://finance-app-staging-vzcnezphtq-rj.a.run.app/sw.js load failed'],
    ['Chrome: registro do worker', "Failed to register a ServiceWorker for scope ('https://myfinancepro.com.br/') with script ('https://myfinancepro.com.br/sw.js'): A bad HTTP response code (503) was received when fetching the script."],
    ['Chrome: atualização do worker', "Failed to update a ServiceWorker for scope ('https://myfinancepro.com.br/') with script ('https://myfinancepro.com.br/sw.js'): Failed to fetch a worker script."],
  ])('ignora: %s', async (_nome, msg) => {
    const { IGNORAR_ERROS } = await carregar()
    expect(ignorado(IGNORAR_ERROS, msg)).toBe(true)
  })

  test.each([
    ['erro de código nosso', "TypeError: Cannot read properties of undefined (reading 'map')"],
    ['falha no worker em si (não só no download)', 'ServiceWorker script evaluation failed: ReferenceError: x is not defined'],
    ['outro "load failed" que não é do sw.js', 'Script https://myfinancepro.com.br/assets/app.js load failed'],
  ])('NÃO esconde: %s', async (_nome, msg) => {
    const { IGNORAR_ERROS } = await carregar()
    expect(ignorado(IGNORAR_ERROS, msg)).toBe(false)
  })
})

describe('scrubEvent — privacidade (LGPD)', () => {
  const eventoSujo = () => ({
    message: 'falhou',
    user: { id: 'u1', email: 'pessoa@exemplo.com', ip_address: '203.0.113.7' },
    request: {
      url: 'https://myfinancepro.com.br/reset-password?token=SEGREDO-DA-URL#frag',
      query_string: 'token=SEGREDO-DA-URL',
      cookies: { token: 'SEGREDO-DO-COOKIE' },
      data: { password: 'SEGREDO-DA-SENHA' },
      headers: {
        'User-Agent': 'Mozilla/5.0 (teste)',
        Referer: 'https://myfinancepro.com.br/x?token=SEGREDO-DO-REFERER',
        Cookie: 'token=SEGREDO-DO-COOKIE',
      },
    },
  })

  test('nenhum segredo, usuário, cookie ou query sobra no evento', async () => {
    const { scrubEvent } = await carregar()
    const limpo = scrubEvent(eventoSujo())
    const texto = JSON.stringify(limpo)
    expect(texto).not.toMatch(/SEGREDO/)
    expect(texto).not.toMatch(/pessoa@exemplo|203\.0\.113/)
    expect(limpo.user).toBeUndefined()
    expect(limpo.request.url).toBe('https://myfinancepro.com.br/reset-password')
  })

  test('mantém só o navegador (User-Agent): é o que ajuda a achar a falha', async () => {
    const { scrubEvent } = await carregar()
    expect(scrubEvent(eventoSujo()).request.headers).toEqual({ 'User-Agent': 'Mozilla/5.0 (teste)' })
  })

  test('evento sem request não quebra', async () => {
    const { scrubEvent } = await carregar()
    expect(scrubEvent({ message: 'x', user: { id: 1 } })).toEqual({ message: 'x' })
  })
})

describe('scrubBreadcrumb — o que aconteceu antes do erro', () => {
  test('descarta console e cliques/digitação (podem repetir valores e textos de gente)', async () => {
    const { scrubBreadcrumb } = await carregar()
    expect(scrubBreadcrumb({ category: 'console', message: 'saldo 1234,56' })).toBeNull()
    expect(scrubBreadcrumb({ category: 'ui.click', message: 'button Pagar R$ 99,90' })).toBeNull()
    expect(scrubBreadcrumb({ category: 'ui.input', message: 'input' })).toBeNull()
  })
  test('rede e navegação perdem a query e o fragmento', async () => {
    const { scrubBreadcrumb } = await carregar()
    const rede = scrubBreadcrumb({ category: 'fetch', data: { url: '/api/transactions?month=2026-12&q=mercado', status_code: 200 } })
    expect(rede.data).toEqual({ url: '/api/transactions', status_code: 200 })
    const nav = scrubBreadcrumb({ category: 'navigation', data: { from: '/a?x=1', to: '/reset-password?token=SEGREDO#y' } })
    expect(nav.data).toEqual({ from: '/a', to: '/reset-password' })
  })
})

describe('limitarPorSessao — erro em loop não esgota a cota do mês', () => {
  test('deixa passar os 20 primeiros e descarta o resto', async () => {
    const { limitarPorSessao, MAX_EVENTOS_POR_SESSAO } = await carregar()
    expect(MAX_EVENTOS_POR_SESSAO).toBe(20)
    for (let i = 1; i <= 20; i++) expect(limitarPorSessao({ n: i })).toEqual({ n: i })
    expect(limitarPorSessao({ n: 21 })).toBeNull()
    expect(limitarPorSessao({ n: 22 })).toBeNull()
  })
})

describe('initErrorMonitoring', () => {
  test('sem DSN: não liga e o SDK nem é carregado', async () => {
    const { initErrorMonitoring } = await carregar()
    expect(await initErrorMonitoring({ dsn: '', hostname: 'myfinancepro.com.br' })).toBe(false)
    expect(await initErrorMonitoring({ dsn: undefined })).toBe(false)
    expect(sentry.init).not.toHaveBeenCalled()
  })

  test('com DSN: liga uma vez só, mesmo chamado de novo', async () => {
    const { initErrorMonitoring } = await carregar()
    expect(await initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br', release: 'abc1234' })).toBe(true)
    await initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })
    expect(sentry.init).toHaveBeenCalledTimes(1)
  })

  test('configuração: ambiente do endereço, versão do deploy, sem PII, sem desempenho, sem Replay', async () => {
    const { initErrorMonitoring } = await carregar()
    await initErrorMonitoring({ dsn: DSN, hostname: 'finance-app-staging-vzcnezphtq-rj.a.run.app', release: 'abc1234' })
    const cfg = sentry.init.mock.calls[0][0]
    expect(cfg.dsn).toBe(DSN)
    expect(cfg.environment).toBe('staging')
    expect(cfg.release).toBe('abc1234')
    expect(cfg.sendDefaultPii).toBe(false)
    expect(cfg).not.toHaveProperty('tracesSampleRate')
    expect(cfg).not.toHaveProperty('replaysSessionSampleRate')
    expect(cfg).not.toHaveProperty('replaysOnErrorSampleRate')
    expect(cfg.ignoreErrors.some((e) => String(e).includes('ResizeObserver'))).toBe(true)
    expect(cfg.denyUrls.some((r) => r.test('chrome-extension://abc/x.js'))).toBe(true)
  })

  test('release vazio vira "sem versão" (nunca string vazia)', async () => {
    const { initErrorMonitoring } = await carregar()
    await initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br', release: '' })
    expect(sentry.init.mock.calls[0][0].release).toBeUndefined()
  })

  test('antes de enviar, o evento passa pela limpeza de privacidade', async () => {
    const { initErrorMonitoring } = await carregar()
    await initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })
    const { beforeSend, beforeBreadcrumb } = sentry.init.mock.calls[0][0]
    const saiu = beforeSend({ user: { id: 1 }, request: { url: '/reset-password?token=SEGREDO', cookies: { a: 'b' } } })
    expect(JSON.stringify(saiu)).not.toMatch(/SEGREDO|"user"|cookies/)
    expect(beforeBreadcrumb({ category: 'console', message: 'x' })).toBeNull()
  })

  test('integrações: sem sessões de saúde e sem migalhas de console/cliques', async () => {
    const { initErrorMonitoring } = await carregar()
    await initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })
    const { integrations } = sentry.init.mock.calls[0][0]
    const padrao = [{ name: 'InboundFilters' }, { name: 'Breadcrumbs' }, { name: 'BrowserSession' }, { name: 'GlobalHandlers' }]
    const final = integrations(padrao)
    expect(final.map((i) => i.name)).toEqual(['InboundFilters', 'GlobalHandlers', 'Breadcrumbs'])
    expect(sentry.breadcrumbsIntegration).toHaveBeenCalledWith(expect.objectContaining({ console: false, dom: false }))
  })

  test('monitoramentoCarregando: verdadeiro só enquanto o arquivo do SDK baixa (o ouvinte de preloadError não pode recarregar a tela por causa dele)', async () => {
    const { initErrorMonitoring, monitoramentoCarregando } = await carregar()
    expect(monitoramentoCarregando()).toBe(false)
    const ligando = initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })
    expect(monitoramentoCarregando()).toBe(true)
    await ligando
    expect(monitoramentoCarregando()).toBe(false)
  })

  test('sem DSN o sinalizador nunca fica ligado', async () => {
    const { initErrorMonitoring, monitoramentoCarregando } = await carregar()
    await initErrorMonitoring({ dsn: '' })
    expect(monitoramentoCarregando()).toBe(false)
  })

  test('SDK bloqueado ou sem rede: o sinalizador também desliga', async () => {
    vi.resetModules()
    vi.doMock('@sentry/react', () => { throw new Error('bloqueado') })
    const { initErrorMonitoring, monitoramentoCarregando } = await import('../services/errorMonitoring.js')
    const ligando = initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })
    expect(monitoramentoCarregando()).toBe(true)
    await ligando
    expect(monitoramentoCarregando()).toBe(false)
    vi.doMock('@sentry/react', () => sentry)
  })

  test('SDK bloqueado ou sem rede: a promessa não rejeita e o app segue', async () => {
    vi.resetModules()
    vi.doMock('@sentry/react', () => { throw new Error('bloqueado por extensão') })
    const { initErrorMonitoring, reportReactError } = await import('../services/errorMonitoring.js')
    await expect(initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })).resolves.toBe(false)
    expect(() => reportReactError(new Error('x'), {})).not.toThrow()
    vi.doMock('@sentry/react', () => sentry) // devolve o mock de sempre aos testes seguintes
  })
})

describe('reportReactError — erro de tela chega ao Sentry', () => {
  test('depois de ligado: envia o erro com a origem e a pilha de componentes', async () => {
    const { initErrorMonitoring, reportReactError } = await carregar()
    await initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })
    const erro = new Error('quebrou ao desenhar')
    reportReactError(erro, { componentStack: '\n    at Painel\n    at App' })
    await vi.waitFor(() => expect(sentry.captureException).toHaveBeenCalledTimes(1))
    const [enviado, opcoes] = sentry.captureException.mock.calls[0]
    expect(enviado).toBe(erro)
    expect(opcoes.tags).toEqual({ origem: 'ErrorBoundary' })
    expect(opcoes.contexts.react.componentStack).toContain('at Painel')
  })

  test('antes de o SDK carregar: guarda (no máximo 5) e envia assim que ligar', async () => {
    const { initErrorMonitoring, reportReactError } = await carregar()
    for (let i = 1; i <= 8; i++) reportReactError(new Error('cedo ' + i), {})
    expect(sentry.captureException).not.toHaveBeenCalled()
    await initErrorMonitoring({ dsn: DSN, hostname: 'myfinancepro.com.br' })
    expect(sentry.captureException).toHaveBeenCalledTimes(5)
  })

  test('sem DSN nada é enviado e nada quebra', async () => {
    const { initErrorMonitoring, reportReactError } = await carregar()
    await initErrorMonitoring({ dsn: '' })
    expect(() => reportReactError(new Error('x'), {})).not.toThrow()
    expect(sentry.captureException).not.toHaveBeenCalled()
  })
})
