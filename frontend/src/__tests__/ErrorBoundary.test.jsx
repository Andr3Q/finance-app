import { render, screen, fireEvent } from '@testing-library/react'
import ErrorBoundary from '../components/ui/ErrorBoundary.jsx'

// Suprime o log de erro que o React imprime no console para todo erro
// capturado por um Error Boundary — é ruído esperado nesses testes.
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sessionStorage.clear()
})
afterEach(() => {
  console.error.mockRestore()
})

function ThrowChunkError() {
  throw new Error('Failed to fetch dynamically imported module: /assets/Foo-abc123.js')
}

function ThrowGenericError() {
  throw new Error('bug qualquer de render, não relacionado a chunk')
}

describe('ErrorBoundary — guarda contra loop de reload em erro de chunk', () => {
  test('regressão: reload NÃO se repete depois que a página já recarregou uma vez (sessionStorage sobrevive ao reload, ao contrário de variável de módulo)', () => {
    // jsdom trava reload/assign/replace do window.location como
    // não-configuráveis — só dá pra trocar o objeto location inteiro.
    const reloadSpy = vi.fn()
    const originalLocation = window.location
    delete window.location
    window.location = { ...originalLocation, reload: reloadSpy }

    try {
      // 1º carregamento: erro de chunk → recarrega automaticamente 1x.
      const { unmount } = render(
        <ErrorBoundary><ThrowChunkError /></ErrorBoundary>
      )
      expect(reloadSpy).toHaveBeenCalledTimes(1)
      unmount()

      // Simula a página real recarregando: sessionStorage sobrevive (é
      // exatamente isso que falhava antes — uma variável de módulo `let`
      // voltaria a `false` aqui, permitindo reload de novo, infinitamente,
      // se o mesmo chunk continuasse quebrado no próximo carregamento).
      render(<ErrorBoundary><ThrowChunkError /></ErrorBoundary>)
      expect(reloadSpy).toHaveBeenCalledTimes(1) // continua 1, não foi de novo
      expect(screen.getByText(/algo deu errado/i)).toBeInTheDocument()
    } finally {
      window.location = originalLocation
    }
  })

  test('erro genérico (não é falha de chunk) nunca recarrega sozinho — só mostra a tela de erro', () => {
    // jsdom trava reload/assign/replace do window.location como
    // não-configuráveis — só dá pra trocar o objeto location inteiro.
    const reloadSpy = vi.fn()
    const originalLocation = window.location
    delete window.location
    window.location = { ...originalLocation, reload: reloadSpy }

    try {
      render(<ErrorBoundary><ThrowGenericError /></ErrorBoundary>)
      expect(reloadSpy).not.toHaveBeenCalled()
      expect(screen.getByText(/algo deu errado/i)).toBeInTheDocument()
    } finally {
      window.location = originalLocation
    }
  })

  test('sem erro nenhum, renderiza os filhos normalmente', () => {
    render(<ErrorBoundary><div>conteúdo normal</div></ErrorBoundary>)
    expect(screen.getByText('conteúdo normal')).toBeInTheDocument()
  })
})

// Vigia de abertura (public/boot-guard.js): o ErrorBoundary avisa o servidor e oferece "limpar e recarregar".
describe('ErrorBoundary — integração com o vigia de abertura', () => {
  afterEach(() => { delete window.__nancyBoot })

  test('erro de tela é avisado ao vigia (que manda ao servidor)', () => {
    window.__nancyBoot = { reportReactError: vi.fn(), heal: vi.fn() }
    render(<ErrorBoundary><ThrowGenericError /></ErrorBoundary>)
    expect(window.__nancyBoot.reportReactError).toHaveBeenCalledWith('bug qualquer de render, não relacionado a chunk')
  })

  test('com o vigia presente, aparece "Limpar dados do app e recarregar" e ele limpa de forma forte', () => {
    window.__nancyBoot = { reportReactError: vi.fn(), heal: vi.fn() }
    render(<ErrorBoundary><ThrowGenericError /></ErrorBoundary>)
    fireEvent.click(screen.getByRole('button', { name: /limpar dados do app e recarregar/i }))
    expect(window.__nancyBoot.heal).toHaveBeenCalledWith(true)
  })

  test('sem o vigia (arquivo bloqueado), a tela de erro continua igual e nada quebra', () => {
    expect(window.__nancyBoot).toBeUndefined()
    render(<ErrorBoundary><ThrowGenericError /></ErrorBoundary>)
    expect(screen.getByText(/algo deu errado/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Recarregar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /limpar dados/i })).not.toBeInTheDocument()
  })

  test('se o aviso ao vigia falhar, a tela de erro aparece do mesmo jeito', () => {
    window.__nancyBoot = { reportReactError: () => { throw new Error('vigia quebrado') }, heal: vi.fn() }
    render(<ErrorBoundary><ThrowGenericError /></ErrorBoundary>)
    expect(screen.getByText(/algo deu errado/i)).toBeInTheDocument()
  })
})
