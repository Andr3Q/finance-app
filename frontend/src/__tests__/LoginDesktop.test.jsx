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

beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); setDesktop(true) })
afterEach(() => { delete window.matchMedia; document.getElementById('app-splash')?.remove() })

describe('Entrar no desktop (design "Nancy · Login com o Tom", 1440×900)', () => {
  it('usa o layout do desktop: painel azul com o Tom e o balão, formulário na folha branca', () => {
    const { container } = setup()
    expect(container.querySelector('.tl-d')).toBeInTheDocument()
    expect(container.querySelector('.tl-d-hero')).toBeInTheDocument()
    expect(container.querySelector('.dauth-split')).not.toBeInTheDocument() // o Cadastro e as outras telas seguem no painel de antes
    expect(container.querySelector('.lw-page')).not.toBeInTheDocument()
    expect(container.querySelector('.tl-m')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Seu dinheiro,\s*saudável\./)
    expect(screen.getByRole('img', { name: /Tom, o camaleão do Nancy/ })).toHaveAttribute('src', expect.stringMatching(/tom-galho.*\.webp$/))
    expect(screen.getByText(/Oi! Que bom/)).toBeInTheDocument()
    for (const p of ['Resumo em stories', 'Nancy IA com voz', 'Planilha IA', 'LGPD']) expect(screen.getByText(p)).toBeInTheDocument()
    expect(screen.getByText('Seus dados protegidos pela LGPD')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Bem-vindo de volta' })).toBeInTheDocument()
    expect(screen.getByText('Entre para ver como estão suas finanças.')).toBeInTheDocument()
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('placeholder', 'voce@email.com')
    expect(screen.getByLabelText('Senha')).toHaveAttribute('placeholder', 'Sua senha')
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'password')
    // o navegador preenche a senha GUARDADA (não oferece gerar uma nova)
    expect(screen.getByLabelText('Senha')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('autocomplete', 'email')
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeEnabled()
    expect(screen.getByText('ou')).toBeInTheDocument()
  })

  it('o olho mostra e esconde a senha', async () => {
    setup()
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'password')
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }))
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'text')
    await userEvent.click(screen.getByRole('button', { name: 'Ocultar senha' }))
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'password')
  })

  it('links: Voltar para o início, Esqueci a senha e Criar conta; Google ainda não existe (desabilitado)', () => {
    setup()
    expect(screen.getByRole('link', { name: 'Voltar' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: 'Esqueci a senha' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.getByRole('link', { name: 'Criar conta' })).toHaveAttribute('href', '/register')
    const google = screen.getByRole('button', { name: 'Continuar com Google' })
    expect(google).toBeDisabled()
    expect(google).toHaveAttribute('title', 'Login com Google — em breve')
  })

  it('campos vazios pedem para preencher (mensagem junto do campo) e não chamam o servidor', async () => {
    setup()
    expect(screen.queryByText('Informe seu e-mail')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(screen.getByText('Informe seu e-mail')).toBeInTheDocument()
    expect(screen.getByText('Informe sua senha')).toBeInTheDocument()
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('aria-invalid', 'true')
    expect(authAPI.login).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText('E-mail'), 'a')
    expect(screen.queryByText('Informe seu e-mail')).not.toBeInTheDocument() // digitar limpa o aviso do campo
  })

  it('e-mail inválido e senha curta têm o texto de sempre', async () => {
    setup()
    await userEvent.type(screen.getByLabelText('E-mail'), 'sem-arroba')
    await userEvent.type(screen.getByLabelText('Senha'), '1234')
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(screen.getByText('E-mail inválido')).toBeInTheDocument()
    expect(screen.getByText('Mínimo 8 caracteres')).toBeInTheDocument()
    expect(authAPI.login).not.toHaveBeenCalled()
  })

  it('login certo chama o servidor com o e-mail sem espaços e vai para o Início', async () => {
    authAPI.login.mockResolvedValue({ data: { user } })
    setup()
    await userEvent.type(screen.getByLabelText('E-mail'), '  ana@test.com ')
    await userEvent.type(screen.getByLabelText('Senha'), 'Senha@123')
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    await waitFor(() => expect(authAPI.login).toHaveBeenCalledWith({ email: 'ana@test.com', password: 'Senha@123' }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard'))
  })

  it('erro do servidor aparece como alerta', async () => {
    authAPI.login.mockRejectedValue({ response: { data: { error: 'E-mail ou senha incorretos.' } } })
    setup()
    await userEvent.type(screen.getByLabelText('E-mail'), 'ana@test.com')
    await userEvent.type(screen.getByLabelText('Senha'), 'Senha@123')
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('E-mail ou senha incorretos.')
  })

  it('enquanto envia, o botão fica desabilitado', async () => {
    authAPI.login.mockReturnValue(new Promise(() => {}))
    const { container } = setup()
    await userEvent.type(screen.getByLabelText('E-mail'), 'ana@test.com')
    await userEvent.type(screen.getByLabelText('Senha'), 'Senha@123')
    fireEvent.submit(container.querySelector('form'))
    await waitFor(() => expect(container.querySelector('.tl-submit')).toBeDisabled())
    expect(container.querySelector('.tl-submit .auth-spinner')).toBeInTheDocument()
  })

  it('aviso vindo de outra tela (ex.: conta excluída) aparece e some ao digitar', async () => {
    setup({}, [{ pathname: '/login', state: { notice: 'Sua conta foi excluída.' } }][0])
    expect(await screen.findByRole('status')).toHaveTextContent('Sua conta foi excluída.')
    await userEvent.type(screen.getByLabelText('E-mail'), 'a')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('conta com verificação em duas etapas cai na tela do código (a mesma nos dois tamanhos)', async () => {
    authAPI.login.mockResolvedValue({ data: { requires2FA: true, tempToken: 't1' } })
    const { container } = setup()
    await userEvent.type(screen.getByLabelText('E-mail'), 'ana@test.com')
    await userEvent.type(screen.getByLabelText('Senha'), 'Senha@123')
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    await waitFor(() => expect(container.querySelector('.lauth-2fa-screen')).toBeInTheDocument())
    expect(container.querySelector('.tl-d')).not.toBeInTheDocument()
  })

  it('com a abertura (splash) na tela não existe campo de senha — o gerenciador de senhas não abre por cima do vídeo', async () => {
    const splash = document.createElement('div'); splash.id = 'app-splash'; document.body.appendChild(splash)
    const { container } = setup()
    expect(container.querySelector('input[type="password"]')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Bem-vindo de volta' })).toBeInTheDocument()
  })

  it('o Entrar não troca de layout para Criar conta: cada rota tem o seu (RegisterDesktop.test.jsx)', () => {
    const { container } = setup({ isRegister: true }, '/register')
    expect(container.querySelector('.dauth-split')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Crie sua conta' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Bem-vindo de volta' })).not.toBeInTheDocument()
  })
})

describe('Entrar no celular (design "Nancy · Login com o Tom", 390×844)', () => {
  beforeEach(() => setDesktop(false))

  it('usa o layout do celular: título sobre o azul, o Tom com o balão e a folha branca com o formulário', () => {
    const { container } = setup()
    expect(container.querySelector('.tl-m')).toBeInTheDocument()
    expect(container.querySelector('.tl-m-sheet')).toBeInTheDocument()
    expect(container.querySelector('.tl-d')).not.toBeInTheDocument()
    expect(container.querySelector('.dauth-split')).not.toBeInTheDocument()
    expect(container.querySelector('.lw-page')).not.toBeInTheDocument() // o Cadastro do celular é que segue no lw-page
    expect(screen.getByRole('heading', { level: 1, name: 'Bem-vindo de volta' })).toBeInTheDocument()
    expect(screen.getByText('Entre para ver como estão suas finanças.')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Tom, o camaleão do Nancy/ })).toBeInTheDocument()
    expect(screen.getByText('Oi! Que bom te ver de novo.')).toBeInTheDocument()
    expect(screen.queryByText('Seus dados protegidos pela LGPD')).not.toBeInTheDocument() // só o desktop tem essa linha, como no desenho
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
