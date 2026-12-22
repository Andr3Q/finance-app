// Escolhe o vídeo da splash pela orientação da tela: o do camaleão vertical (9:16, 720x1280, 3,9s, fundo branco) com a tela
// em pé (celular) e a abertura verde de sempre (16:9, 1600x900, 4,1s, fundo preto) com a tela deitada (desktop/tablet
// horizontal). SPLASH_MIN_MS (splashConfig.js) segue a duração de cada um. O vídeo vertical antigo (/splash-vertical.mp4)
// continua em public/, mas a abertura não o usa mais.
// Script externo (não inline) porque o CSP do backend só libera script-src 'self'.
(function () {
  var video = document.getElementById('app-splash-video')
  if (!video) return
  var portrait = window.matchMedia('(orientation: portrait)').matches
  video.src = portrait ? '/splash-camaleao.mp4' : '/splash.mp4'
})()
