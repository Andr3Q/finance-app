import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Login from '../pages/Login.jsx'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async (importActual) => {
  const actual = await importActual()
  return { ...actual, useNavigate: () => mockNavigate }
})
vi.mock('../services/api.js', () => ({
  authAPI: { login: vi.fn(), register: vi.fn(), twoFAVerifyLogin: vi.fn(), twoFAUseBackupCode: vi.fn() },
}))
vi.mock('../services/analytics.js', () => ({ analytics: { identify: vi.fn(), track: vi.fn() } }))
import { authAPI } from '../services/api.js'

const setDesktop = (is) => { window.matchMedia = vi.fn(() => ({ matches: is, addEventListener() {}, removeEventListener() {} })) }
function setup(props = {}, entry = '/login') {
  return render(<MemoryRouter initialEntries={[entry]}><Login {...props} /></MemoryRouter>)
}
const user = { id: 'u1', name: 'Ana', plan: 'pro' }

beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); setDesktop(false) })
afterEach(() => { delete window.matchMedia; document.getElementById('app-splash')?.remove() })

describe('Entrar no celular (design "Nancy · Login com o Tom", 390×844)', () => {
  it('usa o layout do celular: título sobre o azul, o Tom com o balão e a folha branca com o formulário', () => {
    const { container } = setup()
    expect(container.querySelector('.tl-m')).toBeInTheDocument()
    expect(container.querySelector('.tl-m-sheet')).toBeInTheDocument()
    expect(container.querySelector('.dauth-split')).not.toBeInTheDocument() // o desktop segue com o Entrar de antes (LoginDesktop.test.jsx)
    expect(container.querySelector('.lw-page')).not.toBeInTheDocument() // o Cadastro do celular é que segue no lw-page
    expect(screen.getByRole('heading', { level: 1, name: 'Bem-vindo de volta' })).toBeInTheDocument()
    expect(screen.getByText('Entre para ver como estão suas finanças.')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Tom, o camaleão do Nancy/ })).toBeInTheDocument()
    expect(screen.getByText('Oi! Que bom te ver de novo.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Voltar' })).toHaveAttribute('href', '/')
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('placeholder', 'voce@email.com')
    expect(screen.getByLabelText('Senha')).toHaveAttribute('placeholder', 'Sua senha')
    expect(screen.getByLabelText('Senha')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByRole('link', { name: 'Esqueci a senha' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.getByRole('link', { name: 'Criar conta' })).toHaveAttribute('href', '/register')
    expect(screen.getByRole('button', { name: 'Continuar com Google' })).toBeDisabled()
  })

  it('o olho mostra e esconde a senha', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }))
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'text')
    await userEvent.click(screen.getByRole('button', { name: 'Ocultar senha' }))
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'password')
  })

  it('login certo chama o servidor e vai para o Início; erro do servidor aparece como alerta', async () => {
    authAPI.login.mockRejectedValueOnce({ response: { data: { error: 'E-mail ou senha incorretos.' } } })
    setup()
    await userEvent.type(screen.getByLabelText('E-mail'), 'ana@test.com')
    await userEvent.type(screen.getByLabelText('Senha'), 'Senha@123')
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('E-mail ou senha incorretos.')
    authAPI.login.mockResolvedValueOnce({ data: { user } })
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    await waitFor(() => expect(authAPI.login).toHaveBeenLastCalledWith({ email: 'ana@test.com', password: 'Senha@123' }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard'))
  })

  it('campos vazios pedem para preencher e não chamam o servidor', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(screen.getByText('Informe seu e-mail')).toBeInTheDocument()
    expect(screen.getByText('Informe sua senha')).toBeInTheDocument()
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('aria-invalid', 'true')
    expect(authAPI.login).not.toHaveBeenCalled()
  })

  it('enquanto envia, o botão fica desabilitado e mostra o indicador', async () => {
    authAPI.login.mockReturnValue(new Promise(() => {}))
    const { container } = setup()
    await userEvent.type(screen.getByLabelText('E-mail'), 'ana@test.com')
    await userEvent.type(screen.getByLabelText('Senha'), 'Senha@123')
    fireEvent.submit(container.querySelector('form'))
    await waitFor(() => expect(container.querySelector('.tl-submit')).toBeDisabled())
    expect(container.querySelector('.tl-submit .auth-spinner')).toBeInTheDocument()
  })

  it('aviso vindo de outra tela aparece dentro da folha e some ao digitar', async () => {
    setup({}, { pathname: '/login', state: { notice: 'Sua conta foi excluída.' } })
    expect(await screen.findByRole('status')).toHaveTextContent('Sua conta foi excluída.')
    await userEvent.type(screen.getByLabelText('E-mail'), 'a')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('com a abertura (splash) na tela não existe campo de senha', () => {
    const splash = document.createElement('div'); splash.id = 'app-splash'; document.body.appendChild(splash)
    const { container } = setup()
    expect(container.querySelector('input[type="password"]')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Bem-vindo de volta' })).toBeInTheDocument()
  })

  it('o Criar conta do celular continua no layout de antes', () => {
    const { container } = setup({ isRegister: true }, '/register')
    expect(container.querySelector('.lw-page')).toBeInTheDocument()
    expect(container.querySelector('.tl-m')).not.toBeInTheDocument()
  })
})
