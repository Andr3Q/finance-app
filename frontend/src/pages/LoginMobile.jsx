import { Link } from 'react-router-dom'
import NancyMark from '../components/ui/NancyMark.jsx'
import TomLoginForm, { BackIcon } from '../components/auth/TomLoginForm.jsx'
import tomGalho from '../assets/tom-galho.webp'

// Entrar no celular (design "Nancy · Login com o Tom", 390×844): título sobre o azul, o Tom acenando no galho com o balão, e a
// folha branca com o formulário por cima da ponta do galho. É só a apresentação — o estado e as regras continuam no Login, que
// passa tudo em `ctx`. O Cadastro do celular segue como estava.
export default function LoginMobile({ ctx }) {
  return (
    <div className="tl-m">
      <header className="tl-m-hero">
        <Link to="/" className="tl-m-back" aria-label="Voltar"><BackIcon size={20} stroke="#fff" sw={2.4} /></Link>
        <div className="tl-m-brand"><NancyMark size={30} /><span>nancy</span></div>
        <h1 className="tl-m-title">Bem-vindo de volta</h1>
        <p className="tl-m-sub">Entre para ver como estão suas finanças.</p>
        <div className="tl-bubble tl-m-bubble">Oi! Que bom te ver de novo.</div>
        <img className="tl-m-tom" src={tomGalho} width="1400" height="879" alt="Tom, o camaleão do Nancy, acenando em cima de um galho" />
      </header>
      <div className="tl-m-sheet">
        <TomLoginForm ctx={ctx} />
      </div>
    </div>
  )
}
