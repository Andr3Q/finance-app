// Escolhe o vídeo da splash pela tela:
//  - em pé e estreita (celular, até 900px de largura, o mesmo corte do layout do celular): o camaleão vertical (9:16, 720x1280,
//    3,9s, fundo branco);
//  - em pé e larga (monitor girado, janela de desktop mais alta que larga, iPad Pro em pé): a abertura verde vertical de sempre
//    (/splash-vertical.mp4, 1080x1920, 4,1s, fundo preto);
//  - deitada (desktop, tablet horizontal): a abertura verde de sempre (/splash.mp4, 1600x900, 4,1s, fundo preto).
// O desktop, portanto, abre exatamente como antes do camaleão. A condição do camaleão é a mesma de splashConfig.js (duração) e do
// @media em index.html (cores e encaixe).
// Script externo (não inline) porque o CSP do backend só libera script-src 'self'.
(function () {
  var video = document.getElementById('app-splash-video')
  if (!video) return
  var camaleao = window.matchMedia('(orientation: portrait) and (max-width: 900px)').matches
  var portrait = window.matchMedia('(orientation: portrait)').matches
  video.src = camaleao ? '/splash-camaleao.mp4' : portrait ? '/splash-vertical.mp4' : '/splash.mp4'
})()
