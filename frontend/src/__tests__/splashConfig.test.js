// A splash tem a duração do vídeo da orientação da tela (a mesma regra de /splash-init.js): camaleão em pé (3,86s) e abertura
// verde deitada (4,1s). Se esperar mais do que o vídeo dura, o último quadro fica parado antes de a tela aparecer — achado do
// André na homologação (com o vídeo do camaleão de 3,0s no desktop, que saiu).
async function carregar(portrait) {
  vi.resetModules()
  window.matchMedia = vi.fn().mockImplementation((query) => ({ matches: query === '(orientation: portrait)' ? portrait : false }))
  return import('../splashConfig.js')
}

afterEach(() => { vi.restoreAllMocks(); vi.resetModules() })

describe('splash — duração pela orientação da tela', () => {
  it('em pé (celular) dura o vídeo vertical: 3900 ms', async () => {
    const { SPLASH_MIN_MS } = await carregar(true)
    expect(SPLASH_MIN_MS).toBe(3900)
  })

  it('deitada (desktop) dura a abertura verde, que tem 4,1s: 4100 ms (o valor de sempre)', async () => {
    const { SPLASH_MIN_MS } = await carregar(false)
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
