import { useState } from 'react'
import { Link } from 'react-router-dom'

// Formulário do Entrar do design "Nancy · Login com o Tom" — o MESMO no celular e no desktop (o tamanho dos campos muda no CSS,
// por `.tl-m` / `.tl-d`). É só a apresentação: estado, validação, envio, 2FA e redirecionamento continuam no Login, que passa
// tudo em `ctx`. Os ícones são os do desenho, traço a traço.
const Svg = ({ size = 20, stroke = '#9AA6BF', sw = 1.9, children }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const MailIcon = () => <Svg><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7l8 6 8-6" /></Svg>
const LockIcon = () => <Svg><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></Svg>
const EyeIcon = () => <Svg stroke="#5B6785"><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" /><circle cx="12" cy="12" r="3" /></Svg>
// o desenho só mostra o olho aberto; o fechado é o mesmo olho riscado
const EyeOffIcon = () => <Svg stroke="#5B6785"><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" /><circle cx="12" cy="12" r="3" /><path d="M4 4l16 16" /></Svg>
const ShieldIcon = () => <Svg size={16} stroke="#5B6785" sw={2}><path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.3-7.5 9.5-4.3-1.2-7.5-4.9-7.5-9.5V6z" /><path d="M9 12l2 2 4-4" /></Svg>

export function BackIcon({ size = 18, stroke = 'currentColor', sw = 2.2 }) {
  return <Svg size={size} stroke={stroke} sw={sw}><path d="M15 5l-7 7 7 7" /></Svg>
}

export default function TomLoginForm({ ctx, withLgpd = false }) {
  const { form, fieldErrs, serverErr, notice, loading, splashGone, handleChange, handleSubmit } = ctx
  const [showPass, setShowPass] = useState(false)
  return (
    <>
      {notice && <p className="tl-notice" role="status">{notice}</p>}

      {/* o formulário só entra depois da splash (senão o gerenciador de senhas abre por cima do vídeo) */}
      {splashGone && (
        <form className="tl-form" onSubmit={handleSubmit} noValidate>
          <label className="tl-label" htmlFor="f-email">E-mail</label>
          <div className={`tl-box${fieldErrs.email ? ' err' : ''}`}>
            <MailIcon />
            <input
              id="f-email" name="email" type="email" placeholder="voce@email.com"
              autoComplete="email" inputMode="email" value={form.email} onChange={handleChange}
              aria-invalid={fieldErrs.email ? 'true' : undefined}
            />
          </div>
          {fieldErrs.email && <span className="tl-err">{fieldErrs.email}</span>}

          <label className="tl-label tl-label--pass" htmlFor="f-pass">Senha</label>
          <div className={`tl-box tl-box--pass${fieldErrs.password ? ' err' : ''}`}>
            <LockIcon />
            <input
              id="f-pass" name="password" type={showPass ? 'text' : 'password'} placeholder="Sua senha"
              autoComplete="current-password" value={form.password} onChange={handleChange}
              aria-invalid={fieldErrs.password ? 'true' : undefined}
            />
            <button type="button" className="tl-eye" onClick={() => setShowPass(v => !v)} aria-label={showPass ? 'Ocultar senha' : 'Mostrar senha'}>
              {showPass ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
          {fieldErrs.password && <span className="tl-err">{fieldErrs.password}</span>}

          <Link to="/forgot-password" className="tl-forgot">Esqueci a senha</Link>
          {serverErr && <span className="tl-err tl-err--server" role="alert">{serverErr}</span>}

          <button type="submit" className="tl-submit" disabled={loading}>
            {loading ? <span className="auth-spinner" /> : 'Entrar'}
          </button>
        </form>
      )}

      <div className="tl-or" aria-hidden="true"><div /><span>ou</span><div /></div>
      <button type="button" className="tl-google" disabled title="Login com Google — em breve">Continuar com Google</button>
      <p className="tl-foot">Não tem conta? <Link to="/register">Criar conta</Link></p>

      {withLgpd && (
        <div className="tl-lgpd"><ShieldIcon /><span>Seus dados protegidos pela LGPD</span></div>
      )}
    </>
  )
}
