import { render, screen } from '@testing-library/react'
import ErrorBoundary from '../components/ui/ErrorBoundary.jsx'

// O React entrega ao ErrorBoundary o erro de tela e NÃO o relança: sem o aviso explícito o Sentry nunca saberia dele
// (a camada externa Sentry.ErrorBoundary que existia antes nunca recebia nada por isso).
const reportReactError = vi.hoisted(() => vi.fn())
vi.mock('../services/errorMonitoring.js', () => ({ reportReactError }))

beforeEach(() => {
  reportReactError.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sessionStorage.clear()
})
afterEach(() => { console.error.mockRestore() })

function Quebrado() { throw new Error('bug de render que o usuário vê como "Algo deu errado"') }

describe('ErrorBoundary → monitoramento de erros', () => {
  test('erro de tela é enviado ao monitoramento uma vez, com a pilha de componentes', () => {
    render(<ErrorBoundary><Quebrado /></ErrorBoundary>)
    expect(screen.getByText(/Algo deu errado/)).toBeInTheDocument()
    expect(reportReactError).toHaveBeenCalledTimes(1)
    const [erro, info] = reportReactError.mock.calls[0]
    expect(erro.message).toMatch(/bug de render/)
    expect(info.componentStack).toContain('Quebrado')
  })

  test('se o monitoramento falhar, a tela de erro aparece do mesmo jeito', () => {
    reportReactError.mockImplementationOnce(() => { throw new Error('monitoramento fora do ar') })
    render(<ErrorBoundary><Quebrado /></ErrorBoundary>)
    expect(screen.getByText(/Algo deu errado/)).toBeInTheDocument()
  })

  test('tela sem erro não envia nada', () => {
    render(<ErrorBoundary><p>tudo certo</p></ErrorBoundary>)
    expect(reportReactError).not.toHaveBeenCalled()
  })
})
