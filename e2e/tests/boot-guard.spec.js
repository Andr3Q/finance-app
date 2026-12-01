// @ts-nocheck
const { test, expect } = require('../helpers/test')

// ─────────────────────────────────────────────────────────────────
// Vigia de abertura (frontend/public/boot-guard.js).
// Caso real que motivou: no desktop, um bloqueador de anúncio escondia o login inteiro (classes `ad-*` na EasyList) e a página
// ficava toda branca, sem mensagem e sem nenhum aviso para a gente. Aqui se simula o que pode dar errado na abertura e se confere
// que a pessoa SEMPRE vê uma mensagem com "Tentar de novo" + código, e que o aviso chega ao servidor (/api/client-log).
// Os tempos do vigia são encurtados (window.__nancyBootMs) para o teste não esperar 15 segundos.
// ─────────────────────────────────────────────────────────────────

test.use({ viewport: { width: 1440, height: 900 } })

const GUARD = '#nancy-boot-guard'

// 9 s: mais que a abertura em vídeo (4,1 s) + o tempo de o servidor de desenvolvimento montar o app, e bem menos que os 15 s reais.
async function prepara(page, { tempos = { blank: 9000, loader: 9000, tick: 250 } } = {}) {
  const avisos = []
  await page.addInitScript((t) => {
    window.__nancyBootMs = t
    try { localStorage.setItem('analytics-consent', 'accepted') } catch { /* sem armazenamento */ }
  }, tempos)
  // Em produção /app-config.js vem do servidor; no servidor de desenvolvimento dos testes não existe e daria 404 (um falso "arquivo que falhou").
  await page.route('**/app-config.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.__APP_CONFIG__ = {}' }))
  // sem sessão: a API responde "não autenticado"; o aviso de falha é gravado aqui
  await page.route('**/api/**', r => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"x"}' }))
  await page.route('**/api/client-log', r => {
    try { avisos.push(JSON.parse(r.request().postData() || '{}')) } catch { avisos.push({ invalido: true }) }
    return r.fulfill({ status: 204 })
  })
  return avisos
}

// O vigia só olha depois do tempo configurado, contado com a aba visível.
const esperaAviso = (page) => expect(page.locator(GUARD)).toBeVisible({ timeout: 30000 })
// App aberto de verdade: a abertura (vídeo) saiu e o título da tela está na tela.
const abriu = async (page) => {
  await expect(page.locator('#app-splash')).toHaveCount(0, { timeout: 30000 })
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20000 })
}

test('bloqueador escondendo o conteúdo (tela toda branca): mostra a mensagem, o código e avisa o servidor', async ({ page }) => {
  const avisos = await prepara(page)
  // o que a EasyList faz no desktop: esconde os blocos pelo nome da classe. Aqui escondemos o conteúdo da página inteira.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style')
      s.textContent = '#root > *:not(#nancy-boot-guard) { display: none !important; }'
      document.head.appendChild(s)
    })
  })
  await page.goto('/')
  await esperaAviso(page)
  await expect(page.locator(GUARD)).toContainText('Não conseguimos abrir o Nancy')
  await expect(page.locator(GUARD)).toContainText('bloqueador de anúncios') // dica certa para o caso sem arquivo faltando
  const codigo = (await page.locator(GUARD).textContent()).match(/Código do problema: ([A-Z0-9]{6})/)
  expect(codigo).not.toBeNull()

  await expect.poll(() => avisos.length, { timeout: 5000 }).toBeGreaterThan(0)
  expect(avisos[0].kind).toBe('blank')
  expect(avisos[0].id).toBe(codigo[1]) // o código que a pessoa vê é o que foi para o log
  expect(avisos[0].path).toBe('/')
  expect(avisos[0].vw).toBe(1440)
})

test('aviso não leva a query string (utm, fbclid) nem dados da pessoa', async ({ page }) => {
  const avisos = await prepara(page)
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style'); s.textContent = '#root > *:not(#nancy-boot-guard) { display: none !important; }'; document.head.appendChild(s)
    })
  })
  await page.goto('/?utm_source=ig&utm_medium=social&fbclid=PAZXh0bgNhZW0&email=a@b.com')
  await esperaAviso(page)
  await expect.poll(() => avisos.length, { timeout: 5000 }).toBeGreaterThan(0)
  const json = JSON.stringify(avisos[0])
  expect(avisos[0].path).toBe('/')
  expect(json).not.toMatch(/fbclid|utm_|a@b\.com/)
})

test('arquivo principal do app bloqueado (abertura presa para sempre): mostra a mensagem e avisa "splash-stuck"', async ({ page }) => {
  const avisos = await prepara(page)
  // sem o arquivo principal o app nunca abre e a abertura (vídeo) nunca sai — antes: tela preta eterna e muda
  await page.route('**/src/main.jsx*', r => r.abort('blockedbyclient'))
  // o primeiro aviso recarrega sozinho UMA vez (arquivo que falhou = sinal de cópia ruim) — a 2ª vez fica a mensagem
  await page.goto('/')
  await esperaAviso(page)
  await expect(page.locator(GUARD)).toContainText('Não conseguimos abrir o Nancy')
  await expect(page.locator(GUARD)).toContainText('Alguns arquivos do app não carregaram')
  await expect.poll(() => avisos.some(a => a.kind === 'splash-stuck'), { timeout: 8000 }).toBe(true)
  const a = avisos.find(x => x.kind === 'splash-stuck')
  expect(a.errors.some(e => e.t === 'res')).toBe(true) // anotou qual arquivo falhou
})

test('arquivo de uma tela que nunca responde (carregando para sempre): mostra a mensagem com "loader-stuck"', async ({ page }) => {
  const avisos = await prepara(page)
  await page.route('**/src/pages/Landing*.jsx*', () => { /* nunca responde */ })
  await page.goto('/')
  await esperaAviso(page)
  await expect.poll(() => avisos.some(a => a.kind === 'loader-stuck'), { timeout: 8000 }).toBe(true)
})

test('"Continuar esperando" fecha a mensagem; se o app abrir depois, ela não volta', async ({ page }) => {
  await prepara(page)
  let libera
  const preso = new Promise(r => { libera = r })
  await page.route('**/src/pages/Landing*.jsx*', async r => { await preso; return r.continue() })
  await page.goto('/')
  await esperaAviso(page)
  await page.locator('#nancy-boot-wait').click()
  await expect(page.locator(GUARD)).toHaveCount(0)
  libera() // a rede "voltou": a tela carrega
  await abriu(page)
  await page.waitForTimeout(2500) // passa de vários ciclos do vigia
  await expect(page.locator(GUARD)).toHaveCount(0)
})

test('app lento mas que abre: a mensagem aparece e SOME sozinha quando o app abre', async ({ page }) => {
  await prepara(page)
  let libera
  const preso = new Promise(r => { libera = r })
  await page.route('**/src/pages/Landing*.jsx*', async r => { await preso; return r.continue() })
  await page.goto('/')
  await esperaAviso(page)
  libera()
  await expect(page.locator(GUARD)).toHaveCount(0, { timeout: 15000 })
  await abriu(page)
})

test('abertura normal: o vigia não aparece e nada é enviado ao servidor', async ({ page }) => {
  const avisos = await prepara(page)
  await page.goto('/')
  await abriu(page)
  await page.waitForTimeout(11000) // bem além dos tempos encurtados do vigia (9 s)
  await expect(page.locator(GUARD)).toHaveCount(0)
  expect(avisos).toHaveLength(0)
})

test('o vigia nunca recarrega em laço: no máximo UMA recarga automática por aba', async ({ page }) => {
  await prepara(page)
  await page.route('**/src/main.jsx*', r => r.abort('blockedbyclient'))
  let cargas = 0
  page.on('load', () => { cargas++ })
  await page.goto('/')
  await esperaAviso(page)
  await page.waitForTimeout(3000)
  expect(cargas).toBeLessThanOrEqual(2) // a original + a recarga automática
})
