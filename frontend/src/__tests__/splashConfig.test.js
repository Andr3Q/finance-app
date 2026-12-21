// A splash tem a duração do vídeo da orientação da tela (a mesma regra de /splash-init.js). Se esperar mais do que o vídeo
// dura, o último quadro (Tom + logo no desktop) fica parado antes de a tela aparecer — achado do André na homologação.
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

  it('deitada (desktop) dura o vídeo horizontal, que tem 3,0s: 3000 ms, sem deixar o último quadro parado', async () => {
    const { SPLASH_MIN_MS } = await carregar(false)
    expect(SPLASH_MIN_MS).toBe(3000)
    expect(SPLASH_MIN_MS).toBeLessThan(3900) // antes era 3900 e o último quadro (Tom + logo) ficava ~0,9s parado
  })

  it('sem matchMedia vale o maior (comportamento de antes)', async () => {
    vi.resetModules()
    const original = window.matchMedia
    window.matchMedia = undefined
    try {
      const { SPLASH_MIN_MS } = await import('../splashConfig.js')
      expect(SPLASH_MIN_MS).toBe(3900)
    } finally { window.matchMedia = original }
  })
})
