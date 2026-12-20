// Define o vídeo da splash: o do camaleão (9:16, fundo branco), o mesmo em qualquer tela. Antes havia dois vídeos escolhidos
// pela orientação (/splash-vertical.mp4 e /splash.mp4); eles continuam em public/ mas a abertura não os usa mais.
// Script externo (não inline) porque o CSP do backend só libera script-src 'self'.
(function () {
  var video = document.getElementById('app-splash-video')
  if (!video) return
  video.src = '/splash-camaleao.mp4'
})()
