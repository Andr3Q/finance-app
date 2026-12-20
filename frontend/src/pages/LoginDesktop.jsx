import { Link } from 'react-router-dom'
import NancyMark from '../components/ui/NancyMark.jsx'
import TomLoginForm, { BackIcon } from '../components/auth/TomLoginForm.jsx'
import tomGalho from '../assets/tom-galho.webp'

const PILLS = ['Resumo em stories', 'Nancy IA com voz', 'Planilha IA', 'LGPD']

// Entrar no desktop (design "Nancy · Login com o Tom", 1440×900): painel azul à esquerda com o Tom no galho e o balão, formulário
// à direita numa folha branca de canto arredondado que entra 36px por cima do azul. É só a apresentação — o estado e as regras
// (validação, envio, 2FA, redirecionamento) continuam no Login, que passa tudo em `ctx`. O Cadastro e as outras telas de acesso
// seguem com o painel de antes (DesktopAuthHero).
export default function LoginDesktop({ ctx }) {
  return (
    <main className="tl-d">
      <section className="tl-d-hero">
        <div className="tl-d-brand"><NancyMark size={40} /><span>nancy</span></div>

        <div className="tl-d-copy">
          <h1 className="tl-d-headline">Seu dinheiro,<br /><span>saudável.</span></h1>
          <p className="tl-d-lead">Organize contas, crie metas, veja sua planilha se montar sozinha e converse com uma IA que entende suas finanças.</p>
          <ul className="tl-d-pills">
            {PILLS.map(p => <li key={p}>{p}</li>)}
          </ul>
        </div>

        <div className="tl-d-tom">
          <img src={tomGalho} width="1400" height="879" alt="Tom, o camaleão do Nancy, acenando em cima de um galho" />
          <div className="tl-bubble tl-d-bubble">Oi! Que bom<br />te ver de novo.</div>
        </div>
      </section>

      <section className="tl-d-panel" aria-labelledby="tl-d-title">
        <div className="tl-d-inner">
          <Link to="/" className="tl-back"><BackIcon />Voltar</Link>
          <h2 id="tl-d-title" className="tl-title">Bem-vindo de volta</h2>
          <p className="tl-sub">Entre para ver como estão suas finanças.</p>
          <TomLoginForm ctx={ctx} withLgpd />
        </div>
      </section>
    </main>
  )
}
