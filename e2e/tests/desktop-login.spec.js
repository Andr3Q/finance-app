// @ts-nocheck
const { test, expect } = require('../helpers/test')
const { createMock } = require('../helpers/mockApi')

// ─────────────────────────────────────────────────────────────────
// Entrar com o Tom (design "Nancy · Login com o Tom"). Desktop 1440×900: painel azul de 56% (cresce até encostar 36px por baixo da
// folha branca), título de 54px (6vh), Tom no galho com o balão, formulário de 400px na folha de canto arredondado. Celular 390×844:
// título sobre o azul, Tom, e a folha branca que começa em 404px. O Cadastro e as outras telas de acesso não mudam.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1440, height: 900 } })

const USER = { id: 'u1', name: 'Ana E2E', email: 'ana@test.com', plan: 'pro', salary: 5000, onboardingComplete: true, emailVerified: true, isOnTrial: false }

async function open(page) {
  await page.goto('/login')
  await expect(page.locator('#app-splash')).toHaveCount(0, { timeout: 20000 }) // a abertura (≈4s) cobre a tela
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
}
const box = (page, sel) => page.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 } }, sel)

test.describe('Entrar desktop — medidas e visual do design', () => {
  test('painel azul com o Tom e o balão; folha branca de 400px que entra 36px por cima do azul', async ({ page }) => {
    await open(page)
    expect(await box(page, '.tl-d-hero')).toMatchObject({ x: 0, w: 842.4, h: 900 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '54px') // clamp(40px, 6vh, 64px) em 900px de altura
    await expect(page.locator('.tl-d-pills li')).toHaveText(['Resumo em stories', 'Nancy IA com voz', 'Planilha IA', 'LGPD'])
    await expect(page.locator('.dauth-split')).toHaveCount(0)
    const panel = await box(page, '.tl-d-panel')
    expect(panel.x).toBe(806.4) // 842,4 do azul − 36 da folha por cima
    await expect(page.locator('.tl-d-panel')).toHaveCSS('border-top-left-radius', '36px')
    const inner = await box(page, '.tl-d-inner')
    expect(inner.w).toBe(400)
    expect(inner.x).toBe(923.2) // (633,6 − 80 de margem) → 400 centralizados na folha
    // o Tom (imagem do desenho, 1400×879) carregou e o balão está inteiro à vista
    const tom = page.getByRole('img', { name: /Tom, o camaleão do Nancy/ })
    await expect(tom).toBeVisible()
    expect(await tom.evaluate(i => i.complete && i.naturalWidth)).toBe(1400)
    await expect(page.getByText(/Oi! Que bom/)).toBeVisible()
  })

  test('textos, campos de 54px, Entrar de 56px, Google de 54px (desabilitado, ainda não existe) e as cores do design', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('heading', { level: 2, name: 'Bem-vindo de volta' })).toHaveCSS('font-size', '36px')
    await expect(page.getByText('Entre para ver como estão suas finanças.')).toBeVisible()
    expect((await box(page, '.tl-box')).h).toBe(54)
    expect((await box(page, '.tl-box--pass')).h).toBe(54)
    await expect(page.locator('.tl-box').first()).toHaveCSS('background-color', 'rgb(245, 248, 255)')
    await expect(page.locator('.tl-box').first()).toHaveCSS('border-top-color', 'rgb(225, 232, 245)')
    expect((await box(page, '.tl-submit')).h).toBe(56)
    await expect(page.locator('.tl-submit')).toHaveCSS('background-color', 'rgb(21, 70, 255)')
    expect((await box(page, '.tl-google')).h).toBe(54)
    await expect(page.getByRole('button', { name: 'Continuar com Google' })).toBeDisabled()
    await expect(page.getByText('ou', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Criar conta' })).toHaveCSS('font-weight', '800')
    await expect(page.getByText('Seus dados protegidos pela LGPD')).toBeVisible()
  })

  test('nada sai da janela e a página não rola para o lado (1440 e 1024); em 1024 o balão não some atrás da folha', async ({ page }) => {
    await open(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
    await page.setViewportSize({ width: 1024, height: 768 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1024)
    const inner = await box(page, '.tl-d-inner')
    expect(inner.x + inner.w).toBeLessThanOrEqual(1024)
    expect(inner.w).toBeGreaterThan(300)
    const [bolha, folha] = [await box(page, '.tl-d-bubble'), await box(page, '.tl-d-panel')]
    expect(bolha.x + bolha.w).toBeLessThanOrEqual(folha.x) // o balão inteiro fica à esquerda da folha branca
  })

  test('no notebook (1299×616) os campos e o Entrar aparecem sem rolar', async ({ page }) => {
    await page.setViewportSize({ width: 1299, height: 616 })
    await open(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1299)
    const entrar = await box(page, '.tl-submit')
    expect(entrar.y + entrar.h).toBeLessThanOrEqual(616)
  })

  test('o olho mostra e esconde a senha', async ({ page }) => {
    await open(page)
    await expect(page.getByPlaceholder('Sua senha')).toHaveAttribute('type', 'password')
    await page.getByRole('button', { name: 'Mostrar senha' }).click()
    await expect(page.getByPlaceholder('Sua senha')).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: 'Ocultar senha' }).click()
    await expect(page.getByPlaceholder('Sua senha')).toHaveAttribute('type', 'password')
  })
})

test.describe('Entrar desktop — o formulário funciona', () => {
  test('campos vazios pedem para preencher e não chamam o servidor', async ({ page }) => {
    let chamou = false
    await page.route('**/api/auth/login', r => { chamou = true; r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }) })
    await open(page)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(page.getByText('Informe seu e-mail')).toBeVisible()
    await expect(page.getByText('Informe sua senha')).toBeVisible()
    await expect(page.locator('.tl-box').first()).toHaveCSS('border-top-color', 'rgb(214, 51, 74)')
    expect(chamou).toBe(false)
  })

  test('login certo leva ao Início', async ({ page }) => {
    const mock = createMock(page)
    mock.post('/api/auth/login', { token: 'jwt-test', user: USER })
    mock.get('/api/transactions/dashboard', { salary: 5000, totalExpenses: 0, currentBalance: 5000 })
    mock.get('/api/transactions', { data: [], total: 0 })
    mock.get('/api/budget', [])
    mock.get('/api/installments', [])
    mock.get('/api/goals', [])
    await open(page)
    await page.getByPlaceholder('voce@email.com').fill('ana@test.com')
    await page.getByPlaceholder('Sua senha').fill('Senha@123')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
  })

  test('senha errada mostra a mensagem do servidor', async ({ page }) => {
    const mock = createMock(page)
    mock.fail('/api/auth/login', 'E-mail ou senha incorretos.', 400)
    await open(page)
    await page.getByPlaceholder('voce@email.com').fill('errado@test.com')
    await page.getByPlaceholder('Sua senha').fill('SenhaErrada1')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText('E-mail ou senha incorretos.')
  })

  test('conta com duas etapas cai na tela do código', async ({ page }) => {
    const mock = createMock(page)
    mock.post('/api/auth/login', { requires2FA: true, tempToken: 'tmp' })
    await open(page)
    await page.getByPlaceholder('voce@email.com').fill('ana@test.com')
    await page.getByPlaceholder('Sua senha').fill('Senha@123')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(page.locator('.lauth-2fa-screen')).toBeVisible()
  })

  test('Voltar leva à Boas-vindas, Esqueci a senha à recuperação e Criar conta ao cadastro', async ({ page }) => {
    await open(page)
    await page.getByRole('link', { name: 'Esqueci a senha' }).click()
    await expect(page).toHaveURL(/\/forgot-password$/)
    await page.goBack()
    await page.getByRole('link', { name: 'Criar conta' }).click()
    await expect(page).toHaveURL(/\/register$/)
    await page.goBack()
    await page.getByRole('link', { name: 'Voltar' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 2, name: 'Comece grátis.' })).toBeVisible() // a Boas-vindas do desktop
  })
})

test.describe('Entrar no celular — design 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('folha branca a partir de 404px, campos de 50px, Entrar de 52px, Tom e balão à vista, sem rolar', async ({ page }) => {
    await page.goto('/login')
    await expect(page.locator('#app-splash')).toHaveCount(0, { timeout: 20000 })
    await expect(page.locator('.tl-m')).toBeVisible()
    await expect(page.locator('.dauth-split, .tl-d, .lw-page')).toHaveCount(0)
    expect(await box(page, '.tl-m-sheet')).toMatchObject({ x: 0, y: 404, w: 390, h: 440 })
    await expect(page.locator('.tl-m-sheet')).toHaveCSS('border-top-left-radius', '32px')
    expect((await box(page, '.tl-box')).h).toBe(50)
    expect((await box(page, '.tl-submit')).h).toBe(52)
    expect((await box(page, '.tl-google')).h).toBe(50)
    expect((await box(page, '.tl-m-bubble')).w).toBe(138) // 112 de texto + 2×13 de respiro: o balão quebra em 2 linhas, como no desenho
    await expect(page.getByRole('heading', { level: 1, name: 'Bem-vindo de volta' })).toHaveCSS('font-size', '28px')
    const tom = page.getByRole('img', { name: /Tom, o camaleão do Nancy/ })
    await expect(tom).toBeVisible()
    expect(await tom.evaluate(i => i.complete && i.naturalWidth)).toBe(1400)
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([390, 844])
    await expect(page.getByText('Seus dados protegidos pela LGPD')).toHaveCount(0) // só o desktop tem essa linha
  })

  test('em tela mais larga (430×932) a folha ocupa o resto e nada rola para o lado', async ({ page }) => {
    await page.setViewportSize({ width: 430, height: 932 })
    await page.goto('/login')
    await expect(page.locator('#app-splash')).toHaveCount(0, { timeout: 20000 })
    await expect(page.locator('.tl-m')).toBeVisible()
    const folha = await box(page, '.tl-m-sheet')
    expect(folha.y).toBe(404)
    expect(folha.y + folha.h).toBe(932)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(430)
  })

  test('login certo leva ao Início, e o olho mostra a senha', async ({ page }) => {
    const mock = createMock(page)
    mock.post('/api/auth/login', { token: 'jwt-test', user: USER })
    mock.get('/api/transactions/dashboard', { salary: 5000, totalExpenses: 0, currentBalance: 5000 })
    mock.get('/api/transactions', { data: [], total: 0 })
    mock.get('/api/budget', [])
    mock.get('/api/installments', [])
    mock.get('/api/goals', [])
    await page.goto('/login')
    await expect(page.locator('#app-splash')).toHaveCount(0, { timeout: 20000 })
    await page.getByPlaceholder('voce@email.com').fill('ana@test.com')
    await page.getByPlaceholder('Sua senha').fill('Senha@123')
    await page.getByRole('button', { name: 'Mostrar senha' }).click()
    await expect(page.getByPlaceholder('Sua senha')).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
  })

  test('o Criar conta do celular continua no layout de antes', async ({ page }) => {
    await page.goto('/register')
    await expect(page.locator('#app-splash')).toHaveCount(0, { timeout: 20000 })
    await expect(page.locator('.lw-page')).toBeVisible()
    await expect(page.locator('.tl-m')).toHaveCount(0)
  })
})
