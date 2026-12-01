#!/usr/bin/env node
// Confere se algum nome de classe/id do site é escondido pelas listas REAIS dos bloqueadores de anúncio (EasyList, AdGuard, lista
// brasileira...). Complementa o teste frontend/src/__tests__/nomesSeguros.test.js: aquele é offline e roda sempre; este baixa as
// listas atuais (elas mudam toda semana) e deve rodar antes de cada publicação:   npm run verificar:bloqueadores
//
// Por quê: as classes `ad-hero`, `ad-panel`... das telas de entrada do desktop eram escondidas pela EasyList, e quem usava
// bloqueador via uma página toda branca no lugar do login. Sem dependências: só Node 18+.
//
// Saída: 0 = nenhum nome do site é escondido · 1 = há nomes escondidos (lista no final) · 2 = não conseguiu baixar as listas.
const fs = require('fs')
const path = require('path')

const SRC = path.resolve(__dirname, '..', 'frontend', 'src')
const LISTAS = {
  'EasyList (padrão do uBlock, AdBlock, Adblock Plus, Brave)': 'https://easylist.to/easylist/easylist.txt',
  'EasyList Portugal/Brasil': 'https://easylist-downloads.adblockplus.org/easylistportuguese.txt',
  'AdGuard Base': 'https://filters.adtidy.org/extension/ublock/filters/2.txt',
  'AdGuard Mobile': 'https://filters.adtidy.org/extension/ublock/filters/11.txt',
  'Fanboy Annoyances': 'https://secure.fanboy.co.nz/fanboy-annoyance.txt',
}
// Escondido de propósito por listas de "bloquear aviso de cookies": sem o aviso o site apenas não liga a análise de uso (LGPD ok).
const ACEITOS = new Map([['ck-banner', 'aviso de cookies — listas anti-cookie o escondem; inofensivo']])

function arquivos(dir, saida = []) {
  for (const f of fs.readdirSync(dir)) {
    if (f === '__tests__' || f === 'node_modules') continue
    const p = path.join(dir, f)
    if (fs.statSync(p).isDirectory()) arquivos(p, saida)
    else if (/\.(css|jsx?)$/.test(f)) saida.push(p)
  }
  return saida
}

function nomesDoCodigo() {
  const classes = new Map(), ids = new Map()
  const guarda = (m, n, a) => { if (!m.has(n)) m.set(n, new Set()); m.get(n).add(path.relative(SRC, a)) }
  for (const arq of arquivos(SRC)) {
    const txt = fs.readFileSync(arq, 'utf8')
    if (arq.endsWith('.css')) {
      for (const m of txt.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) guarda(classes, m[1], arq)
      for (const m of txt.matchAll(/#([_a-zA-Z][\w-]*)/g)) guarda(ids, m[1], arq)
    } else {
      for (const m of txt.matchAll(/className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})/g))
        for (const t of (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)) if (/^-?[_a-zA-Z][\w-]*$/.test(t)) guarda(classes, t, arq)
      for (const m of txt.matchAll(/\bid\s*=\s*"([^"]+)"/g)) guarda(ids, m[1], arq)
    }
  }
  return { classes, ids }
}

// Regras GENÉRICAS de esconder (as que valem em qualquer site): `##.classe`, `###id`, `##tag.classe`, `##.a.b`.
// Regras com domínio na frente (`site.com##...`) só valem naquele site e não interessam.
function regrasGenericas(texto) {
  const simples = new Set(), compostas = []
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^##(?:[a-z0-9]+)?((?:[.#][A-Za-z_][\w-]*)+)$/i)
    if (!m) continue
    const partes = [...m[1].matchAll(/([.#])([A-Za-z_][\w-]*)/g)].map(x => x[1] + x[2])
    if (partes.length === 1) simples.add(partes[0])
    else compostas.push(partes)
  }
  return { simples, compostas }
}

async function baixar(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(60000) })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  return r.text()
}

;(async () => {
  const { classes, ids } = nomesDoCodigo()
  console.log(`Código: ${classes.size} classes e ${ids.size} ids em ${arquivos(SRC).length} arquivos.`)
  const achados = new Map() // '.nome' -> { onde, listas: Set }
  let baixadas = 0
  for (const [nome, url] of Object.entries(LISTAS)) {
    let texto
    try { texto = await baixar(url) } catch (e) { console.warn(`⚠️  Não consegui baixar "${nome}": ${e.message}`); continue }
    baixadas++
    const { simples, compostas } = regrasGenericas(texto)
    const registra = (chave, onde) => { if (!achados.has(chave)) achados.set(chave, { onde, listas: new Set() }); achados.get(chave).listas.add(nome) }
    for (const [n, onde] of classes) if (simples.has('.' + n)) registra('.' + n, onde)
    for (const [n, onde] of ids) if (simples.has('#' + n)) registra('#' + n, onde)
    // composta (.a.b): só esconde elementos que tenham TODAS as classes; avisa se todas existem no código
    for (const partes of compostas) if (partes.every(p => (p[0] === '.' ? classes : ids).has(p.slice(1)))) registra(partes.join(''), new Set(['(combinação de classes)']))
    console.log(`  ✔ ${nome}: ${simples.size} regras simples + ${compostas.length} combinadas`)
  }
  if (baixadas === 0) { console.error('❌ Nenhuma lista baixada (sem internet?). Nada foi verificado.'); process.exit(2) }

  const ruins = [...achados].filter(([k]) => !ACEITOS.has(k.slice(1)))
  const aceitos = [...achados].filter(([k]) => ACEITOS.has(k.slice(1)))
  for (const [k] of aceitos) console.log(`  ℹ️  ${k} é escondido, mas aceito: ${ACEITOS.get(k.slice(1))}`)
  if (!ruins.length) { console.log(`\n✅ Nenhum nome do site é escondido pelas ${baixadas} listas.`); return }
  console.log(`\n❌ ${ruins.length} nome(s) escondido(s) por bloqueadores — a página pode ficar em branco para quem usa um:`)
  for (const [k, v] of ruins) console.log(`   ${k}   ← ${[...v.onde].slice(0, 3).join(', ')}   [${[...v.listas].join('; ')}]`)
  console.log('\nTroque por um nome neutro (ex.: prefixo "dauth-" no lugar de "ad-").')
  process.exit(1)
})()
