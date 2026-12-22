import splashInit from '../../public/splash-init.js?raw'

// A abertura tem três vídeos: o do camaleão (9:16) só no celular (tela em pé e até 900px de largura); o resto abre como sempre abriu:
// a abertura verde horizontal (16:9) com a tela deitada e a vertical com a tela em pé e larga (monitor girado, iPad Pro em pé). O vídeo
// errado aparece cortado no meio da tela (foi o achado na homologação: o vertical numa tela larga).
const run = () => new Function(splashInit)() // o script roda no <body>, direto na página

function montar({ portrait, estreita }) {
  document.body.innerHTML = '<div id="app-splash"><video id="app-splash-video"></video></div>'
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query === '(orientation: portrait)' ? portrait
      : query === '(orientation: portrait) and (max-width: 900px)' ? portrait && estreita
      : false,
  }))
}
const src = () => document.getElementById('app-splash-video').getAttribute('src')

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

describe('abertura — vídeo escolhido pela tela', () => {
  it('celular (em pé e estreita) usa o vídeo vertical do camaleão', () => {
    montar({ portrait: true, estreita: true })
    run()
    expect(src()).toBe('/splash-camaleao.mp4')
  })

  it('tela deitada (desktop, tablet horizontal, celular deitado) usa a abertura verde de sempre', () => {
    montar({ portrait: false, estreita: false })
    run()
    expect(src()).toBe('/splash.mp4')
    montar({ portrait: false, estreita: true }) // celular deitado: só o "em pé" troca para o camaleão
    run()
    expect(src()).toBe('/splash.mp4')
  })

  it('tela em pé e larga (monitor girado, janela de desktop mais alta que larga) usa a abertura verde vertical de sempre', () => {
    montar({ portrait: true, estreita: false })
    run()
    expect(src()).toBe('/splash-vertical.mp4')
  })

  it('sem o elemento de vídeo na página não quebra', () => {
    document.body.innerHTML = ''
    window.matchMedia = vi.fn().mockReturnValue({ matches: false })
    expect(() => run()).not.toThrow()
  })
})
