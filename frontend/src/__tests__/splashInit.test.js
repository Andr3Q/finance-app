import splashInit from '../../public/splash-init.js?raw'

// A abertura tem dois vídeos do camaleão: o vertical (9:16) com a tela em pé e o horizontal (16:9) com a tela deitada.
// O vídeo errado aparece cortado no meio da tela (foi o achado na homologação: o vertical numa tela larga).
const run = () => new Function(splashInit)() // o script roda no <body>, direto na página

function montar(portrait) {
  document.body.innerHTML = '<div id="app-splash"><video id="app-splash-video"></video></div>'
  window.matchMedia = vi.fn().mockImplementation((query) => ({ matches: query === '(orientation: portrait)' ? portrait : false }))
}
const src = () => document.getElementById('app-splash-video').getAttribute('src')

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

describe('abertura — vídeo escolhido pela orientação da tela', () => {
  it('tela em pé (celular) usa o vídeo vertical do camaleão', () => {
    montar(true)
    run()
    expect(src()).toBe('/splash-camaleao.mp4')
  })

  it('tela deitada (desktop, tablet horizontal) usa o vídeo horizontal do camaleão', () => {
    montar(false)
    run()
    expect(src()).toBe('/splash-camaleao-desktop-v2.mp4')
  })

  it('sem o elemento de vídeo na página não quebra', () => {
    document.body.innerHTML = ''
    window.matchMedia = vi.fn().mockReturnValue({ matches: false })
    expect(() => run()).not.toThrow()
  })
})
