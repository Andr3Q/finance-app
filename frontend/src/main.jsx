import React    from 'react'
import ReactDOM from 'react-dom/client'
import App      from './App.jsx'
import ErrorBoundary from './components/ui/ErrorBoundary.jsx'
import { initAnalytics } from './services/analytics.js'
import { initErrorMonitoring, monitoramentoCarregando } from './services/errorMonitoring.js'
import { hasConsent } from './components/features/CookieBanner.jsx'
import { SPLASH_MIN_MS } from './splashConfig.js'
import { handlePreloadError } from './utils/lazyWithReload.js'
import { startStoriesEarly } from './services/storiesData.js'
import './utils/androidApp.js' // detecta o app Android da Play Store já na primeira carga (ver o arquivo)
import './index.css'

// ── Sentry — erros de JavaScript no navegador ───────────────────────
// Só liga se VITE_SENTRY_DSN estiver no build, e só depois que a tela abriu (não pesa na abertura).
// Privacidade, ambiente e filtros: src/services/errorMonitoring.js.
const ligarMonitoramento = () => setTimeout(() => initErrorMonitoring(), 0)
if (document.readyState === 'complete') ligarMonitoramento()
else window.addEventListener('load', ligarMonitoramento, { once: true })

// Vite avisa quando o pré-carregamento de um arquivo de tela falha (aba aberta antes de um deploy): recarrega uma vez pra pegar a versão nova.
// Exceção: o arquivo do monitoramento (Sentry) não é uma tela — se ele falhar, não recarrega (ver errorMonitoring.js).
window.addEventListener('vite:preloadError', (e) => handlePreloadError(e, monitoramentoCarregando))

// Só inicializa analytics se o usuário já deu consentimento (LGPD Art. 5º)
if (hasConsent()) initAnalytics()


// Os resumos dos stories começam a ser buscados já na abertura (durante a splash), não depois de o Início carregar:
// o banco leva alguns segundos e a pessoa não pode ver "Montando seu resumo…" ao tocar no círculo.
startStoriesEarly()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* O ErrorBoundary mostra a tela de erro e também avisa o Sentry (componentDidCatch).
        A camada externa Sentry.ErrorBoundary que existia aqui nunca recebia nada: este boundary captura primeiro. */}
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
)

// Remove o splash de abertura (vídeo definido em index.html) depois que o app
// monta. SPLASH_MIN_MS = duração do vídeo, pra ele rodar até o fim mesmo em
// conexões muito rápidas.
const splash = document.getElementById('app-splash')
if (splash) {
  setTimeout(() => {
    splash.classList.add('splash-hide')
    window.__nancySplashGone = true // quem espera a splash sair (formulário de login) é liberado — ver hooks/useSplashGone.js
    window.dispatchEvent(new Event('nancy:splash-gone'))
    setTimeout(() => {
      splash.remove() // espera a transição de opacidade (.4s) terminar
      document.documentElement.classList.remove('is-splashing') // o fundo da página volta ao do tema (theme-init.js)
    }, 450)
  }, SPLASH_MIN_MS)
} else {
  document.documentElement.classList.remove('is-splashing')
}
