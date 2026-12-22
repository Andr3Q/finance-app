import themeInit from '../../public/theme-init.js?raw'
import indexHtml from '../../index.html?raw'

const html = document.documentElement
const run = () => new Function(themeInit)() // o script roda no <head>, antes de tudo, direto na página

beforeEach(() => { html.className = ''; html.removeAttribute('data-theme'); localStorage.clear() })
afterEach(() => { vi.restoreAllMocks() })

// Achado do André (iPhone, produção): ao abrir o app aparecia uma faixa azul embaixo da abertura (≈47px) — o que a abertura
// não cobre mostra o fundo da página, que no celular/tema claro é azul (correção do "puxar a tela").
describe('abertura — fundo da cor do vídeo enquanto ele está na tela (preto na abertura verde, branco no camaleão do celular)', () => {
  it('theme-init.js marca a página como "em abertura" e aplica o tema salvo', () => {
    localStorage.setItem('theme', 'light')
    run()
    expect(html).toHaveClass('is-splashing')
    expect(html).toHaveAttribute('data-theme', 'light')
  })

  it('sem tema salvo vale o escuro, e a marca vale do mesmo jeito', () => {
    run()
    expect(html).toHaveClass('is-splashing')
    expect(html).toHaveAttribute('data-theme', 'dark')
  })

  it('armazenamento bloqueado (aba privada) não impede a marca', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado') })
    run()
    expect(html).toHaveClass('is-splashing')
  })

  const fundoDaPagina = (bloco) => bloco.match(/html\.is-splashing,\s*html\.is-splashing\[data-theme\]\s*\{\s*background:\s*(#[0-9a-f]{3,6})\s*!important;?\s*\}/i)?.[1]
  const retrato = indexHtml.match(/@media \(orientation: portrait\) and \(max-width: 900px\) \{[\s\S]*?\n      \}\n/)?.[0] ?? ''
  const semRetrato = indexHtml.replace(retrato, '')

  it('o CSS da abertura pinta o fundo de preto (abertura verde do desktop) sobre QUALQUER tema (mais específico que o tema claro)', () => {
    expect(retrato).not.toBe('')
    expect(fundoDaPagina(semRetrato)).toBe('#000')
  })

  it('no celular (em pé e até 900px, vídeo do camaleão, fundo branco) o fundo da página e da abertura é branco', () => {
    expect(fundoDaPagina(retrato)).toBe('#fff')
    expect(retrato).toMatch(/#app-splash\s*\{\s*background:\s*#fff;?\s*\}/)
  })
})
