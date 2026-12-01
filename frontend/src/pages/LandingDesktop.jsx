import { Link } from 'react-router-dom'
import DesktopAuthHero from '../components/auth/DesktopAuthHero.jsx'

// Boas-vindas no desktop (design "Nancy Desktop", tela 02): painel azul à esquerda, "Comece grátis." à direita.
export default function LandingDesktop() {
  return (
    <main className="dauth-split">
      <DesktopAuthHero variant="landing" />
      <section className="dauth-panel" aria-labelledby="dauth-welcome-title">
        <div className="dauth-panel-inner">
          <h2 id="dauth-welcome-title" className="dauth-title">Comece grátis.</h2>
          <p className="dauth-sub">Leva menos de 1 minuto. Sem cartão.</p>
          <Link to="/register" className="dauth-btn-primary">Criar conta grátis</Link>
          <Link to="/login" className="dauth-btn-secondary">Já tenho conta</Link>
          <p className="dauth-legal">
            Ao continuar você aceita os <Link to="/termos">Termos</Link> e a <Link to="/privacidade">Política de Privacidade</Link>.
          </p>
        </div>
      </section>
    </main>
  )
}
