// @ts-nocheck
const { test, expect } = require('../helpers/test')
const { createMock } = require('../helpers/mockApi')

// ─────────────────────────────────────────────────────────────────
// Entrar no celular (design "Nancy · Login com o Tom", 390×844): título sobre o azul, o Tom com o balão e a folha branca que começa em
// 404px. O Cadastro do celular e o Entrar do desktop (desktop-login.spec.js) não mudam.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 390, height: 844 } })

const USER = { id: 'u1', name: 'Ana E2E', email: 'ana@test.com', plan: 'pro', salary: 5000, onboardingComplete: true, emailVerified: true, isOnTrial: false }
const box = (page, sel) => page.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 } }, sel)

test('folha branca a partir de 404px, campos de 50px, Entrar de 52px, Tom e balão à vista, sem rolar', async ({ page }) => {
  await page.goto('/login')
  await expect(page.locator('#app-splash')).toHaveCount(0, { timeout: 20000 })
  await expect(page.locator('.tl-m')).toBeVisible()
  await expect(page.locator('.dauth-split, .lw-page')).toHaveCount(0) // o desktop segue com o Entrar de antes (desktop-login.spec.js)
  expect(await box(page, '.tl-m-sheet')).toMatchObject({ x: 0, y: 404, w: 390, h: 440 })
  await expect(page.locator('.tl-m-sheet')).toHaveCSS('border-top-left-radius', '32px')
  expect((await box(page, '.tl-box')).h).toBe(50)
  expect((await box(page, '.tl-submit')).h).toBe(52)
  expect((await box(page, '.tl-google')).h).toBe(50)
  expect((await box(page, '.tl-m-bubble')).w).toBe(138) // 112 de texto + 2×13 de respiro: o balão quebra em 2 linhas, como no desenho
  await expect(page.getByRole('heading', { level: 1, name: 'Bem-vindo de volta' })).toHaveCSS('font-size', '28px')
  const tom = page.getByRole('img', { name: /Tom, o camaleão do Nancy/ })
  await expect(tom).toBeVisible()
  await expect.poll(() => tom.evaluate(i => i.complete && i.naturalWidth)).toBe(1400) // a imagem pode chegar depois da abertura
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([390, 844])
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
