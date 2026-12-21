// Escolhe o vídeo da splash pela orientação da tela: o do camaleão vertical (9:16, 720x1280) com a tela em pé (celular) e o
// horizontal (16:9, 1280x720, 3,2s) com a tela deitada (desktop/tablet horizontal). Os dois têm fundo branco puro; o horizontal
// é mais curto (3,2s contra 3,86s) e fica parado no último quadro até SPLASH_MIN_MS, então esse valor vale pros dois. Os vídeos antigos (/splash-vertical.mp4 e /splash.mp4) continuam em
// public/, mas a abertura não os usa mais.
// Script externo (não inline) porque o CSP do backend só libera script-src 'self'.
(function () {
  var video = document.getElementById('app-splash-video')
  if (!video) return
  var portrait = window.matchMedia('(orientation: portrait)').matches
  video.src = portrait ? '/splash-camaleao.mp4' : '/splash-camaleao-desktop.mp4'
})()
