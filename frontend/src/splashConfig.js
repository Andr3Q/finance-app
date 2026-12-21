// Duração da splash de abertura (index.html) = duração do vídeo que /splash-init.js escolhe pela orientação da tela:
//  - em pé (celular):      /splash-camaleao.mp4            (3,86s) → 3900 ms
//  - deitada (desktop):    /splash-camaleao-desktop-v3.mp4 (3,0s)  → 3000 ms
// O vídeo do desktop termina em Tom + logo (não em fundo branco): se a splash esperasse mais do que o vídeo dura, o último
// quadro ficava parado e só depois aparecia a tela ("trava no final"). Por isso 3000, igual à duração do vídeo: a contagem
// começa quando o app carrega e o vídeo só começa a tocar ~0,3s depois (medido na página real, normal e com CPU 4x + 4G), então
// a splash sai nos últimos quadros e a transição de opacidade (.4s) cobre o resto. A mesma condição de /splash-init.js. Se
// trocar um dos vídeos, ajuste o valor da orientação dele e meça de novo.
// Compartilhada entre main.jsx (que remove a splash) e App.jsx (que atrasa o mount da tela de login pra quem já tem conta —
// senão o campo de senha entra no DOM ainda com a splash em cima, e o navegador dispara o preenchimento automático de senha
// antes da hora).
export const SPLASH_MS_PORTRAIT = 3900
export const SPLASH_MS_LANDSCAPE = 3000

// Calculada uma vez, quando o módulo carrega: main.jsx e App.jsx usam o mesmo valor. Sem matchMedia (ambiente sem tela)
// vale o maior, que era o único valor antes.
function escolherDuracao() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return SPLASH_MS_PORTRAIT
  return window.matchMedia('(orientation: portrait)').matches ? SPLASH_MS_PORTRAIT : SPLASH_MS_LANDSCAPE
}

export const SPLASH_MIN_MS = escolherDuracao()
