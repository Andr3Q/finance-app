(function(){
  try{var t=localStorage.getItem('theme')||'dark';document.documentElement.setAttribute('data-theme',t);}catch(e){}
  // Durante a abertura o fundo da página tem que ter a cor do vídeo (preto na abertura verde, branco no camaleão do celular; ver index.html):
  // no iPhone o iOS deixa uma faixa embaixo sem cobrir (≈47px) e ali aparecia a cor do fundo do tema claro. main.jsx tira a
  // marca quando a abertura sai.
  document.documentElement.classList.add('is-splashing');
})();
