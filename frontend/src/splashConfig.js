// Duração da splash de abertura (index.html) = duração do vídeo que /splash-init.js escolhe pela tela:
//  - celular (em pé e até 900px de largura): /splash-camaleao.mp4 (3,86s) → 3900 ms
//  - o resto (desktop, tablet horizontal, tela em pé e larga): a abertura verde (4,1s) → 4100 ms, o valor de sempre
// Se a splash esperasse mais do que o vídeo dura, o último quadro ficava parado e só depois aparecia a tela ("trava no
// final"). A contagem começa quando o app carrega e o vídeo só começa a tocar ~0,3s depois, então a splash sai nos últimos
// quadros e a transição de opacidade (.4s) cobre o resto. A mesma condição de /splash-init.js. Se trocar um dos vídeos,
// ajuste o valor dele e meça de novo.
// Compartilhada entre main.jsx (que remove a splash) e App.jsx (que atrasa o mount da tela de login pra quem já tem conta —
// senão o campo de senha entra no DOM ainda com a splash em cima, e o navegador dispara o preenchimento automático de senha
// antes da hora).
export const SPLASH_MS_CAMALEAO = 3900
export const SPLASH_MS_VERDE = 4100

// Calculada uma vez, quando o módulo carrega: main.jsx e App.jsx usam o mesmo valor. Sem matchMedia (ambiente sem tela)
// vale o maior, que era o único valor antes.
function escolherDuracao() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return SPLASH_MS_VERDE
  return window.matchMedia('(orientation: portrait) and (max-width: 900px)').matches ? SPLASH_MS_CAMALEAO : SPLASH_MS_VERDE
}

export const SPLASH_MIN_MS = escolherDuracao()
