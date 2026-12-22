// A splash tem a duração do vídeo da tela (a mesma regra de /splash-init.js): camaleão no celular (3,86s) e abertura verde no
// resto (4,1s). Se esperar mais do que o vídeo dura, o último quadro fica parado antes de a tela aparecer — achado do André
// na homologação.
async function carregar({ portrait, estreita }) {
  vi.resetModules()
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query === '(orientation: portrait)' ? portrait
      : query === '(orientation: portrait) and (max-width: 900px)' ? portrait && estreita
      : false,
  }))
  return import('../splashConfig.js')
}

afterEach(() => { vi.restoreAllMocks(); vi.resetModules() })

describe('splash — duração pela tela', () => {
  it('celular (em pé e estreita) dura o vídeo do camaleão: 3900 ms', async () => {
    const { SPLASH_MIN_MS } = await carregar({ portrait: true, estreita: true })
    expect(SPLASH_MIN_MS).toBe(3900)
  })

  it('desktop (deitada) dura a abertura verde, que tem 4,1s: 4100 ms (o valor de sempre)', async () => {
    const { SPLASH_MIN_MS } = await carregar({ portrait: false, estreita: false })
    expect(SPLASH_MIN_MS).toBe(4100)
  })

  it('em pé e larga (monitor girado) também dura 4100 ms, como antes do camaleão', async () => {
    const { SPLASH_MIN_MS } = await carregar({ portrait: true, estreita: false })
    expect(SPLASH_MIN_MS).toBe(4100)
  })

  it('sem matchMedia vale o maior, 4100 (comportamento de antes do camaleão)', async () => {
    vi.resetModules()
    const original = window.matchMedia
    window.matchMedia = undefined
    try {
      const { SPLASH_MIN_MS } = await import('../splashConfig.js')
      expect(SPLASH_MIN_MS).toBe(4100)
    } finally { window.matchMedia = original }
  })
})
