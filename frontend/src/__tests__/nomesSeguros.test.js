// Nomes de classe/id que bloqueadores de anúncio (uBlock, AdBlock, Adblock Plus, AdGuard, Brave) escondem.
//
// Por que existe: as telas de entrada do desktop usavam classes `ad-hero`, `ad-panel`, `ad-field`... ("ad" de "auth desktop").
// A EasyList — lista padrão de todos esses bloqueadores — manda esconder `.ad-hero`, `.ad-panel`, `.ad-field`, `.ad-label`,
// `.ad-title`, `.ad-tag`, `.ad-notice` e `.ad-code`. Resultado: em tela larga, com bloqueador ligado, a abertura (vídeo) aparecia
// e depois a página ficava TODA branca, sem login. No celular essas classes não eram usadas, então nunca apareceu nos nossos testes.
//
// Regra: nenhum pedaço (separado por - ou _) do nome pode ser uma palavra que as listas associam a anúncio. O nome pode até conter
// as letras "ad" (ex.: `add`, `admin`, `dauth`), só não pode ter "ad" como palavra inteira.
// A conferência contra as listas de verdade (que mudam toda semana) está em scripts/verificar-bloqueadores.cjs.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const PALAVRAS_DE_ANUNCIO = new Set([
  'ad', 'ads', 'adv', 'advert', 'adverts', 'advertisement', 'advertisements', 'advertising', 'adsense', 'adslot',
  'adsbox', 'adbox', 'adunit', 'sponsor', 'sponsors', 'sponsored', 'promoted',
])

export const pareceAnuncio = (nome) => nome.toLowerCase().split(/[-_]/).some(p => PALAVRAS_DE_ANUNCIO.has(p))

function arquivos(dir, saida = []) {
  for (const f of fs.readdirSync(dir)) {
    if (f === '__tests__' || f === 'node_modules') continue
    const p = path.join(dir, f)
    if (fs.statSync(p).isDirectory()) arquivos(p, saida)
    else if (/\.(css|jsx?)$/.test(f)) saida.push(p)
  }
  return saida
}

// Todos os nomes de classe e id declarados no código (CSS e JSX). Nomes montados por texto (`ad-${x}`) aparecem pelo pedaço fixo.
export function nomesDoCodigo() {
  const classes = new Map(), ids = new Map()
  const guarda = (mapa, nome, arq) => { if (!mapa.has(nome)) mapa.set(nome, new Set()); mapa.get(nome).add(path.relative(SRC, arq)) }
  for (const arq of arquivos(SRC)) {
    const txt = fs.readFileSync(arq, 'utf8')
    if (arq.endsWith('.css')) {
      for (const m of txt.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) guarda(classes, m[1], arq)
      for (const m of txt.matchAll(/#([_a-zA-Z][\w-]*)/g)) guarda(ids, m[1], arq)
    } else {
      for (const m of txt.matchAll(/className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})/g)) {
        const valor = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, ' ')
        for (const t of valor.split(/\s+/)) if (/^-?[_a-zA-Z][\w-]*$/.test(t)) guarda(classes, t, arq)
      }
      for (const m of txt.matchAll(/\bid\s*=\s*"([^"]+)"/g)) guarda(ids, m[1], arq)
    }
  }
  return { classes, ids }
}

describe('nomes de classe e id que bloqueadores de anúncio escondem', () => {
  const { classes, ids } = nomesDoCodigo()

  it('encontra o código (se isto falhar, o teste está lendo a pasta errada)', () => {
    expect(classes.size).toBeGreaterThan(1000)
    expect(ids.size).toBeGreaterThan(50)
  })

  it('nenhuma classe tem "ad", "ads", "advert", "sponsor"... como palavra', () => {
    const ruins = [...classes].filter(([nome]) => pareceAnuncio(nome)).map(([nome, arq]) => `.${nome}  (${[...arq].slice(0, 2).join(', ')})`)
    expect(ruins, `Bloqueadores de anúncio escondem estes nomes — troque por um nome neutro:\n${ruins.join('\n')}`).toEqual([])
  })

  it('nenhum id tem "ad", "ads", "advert", "sponsor"... como palavra', () => {
    const ruins = [...ids].filter(([nome]) => pareceAnuncio(nome)).map(([nome, arq]) => `#${nome}  (${[...arq].slice(0, 2).join(', ')})`)
    expect(ruins, `Bloqueadores de anúncio escondem estes nomes — troque por um nome neutro:\n${ruins.join('\n')}`).toEqual([])
  })

  it('nenhum atributo data-ad* (outro alvo das listas)', () => {
    const ruins = arquivos(SRC).filter(a => /\bdata-ad[-=]/.test(fs.readFileSync(a, 'utf8'))).map(a => path.relative(SRC, a))
    expect(ruins).toEqual([])
  })

  it('a regra pega os nomes que causaram o problema e deixa passar nomes normais', () => {
    for (const ruim of ['ad-hero', 'ad-panel', 'ad-field', 'ad-label', 'ad-title', 'ad-tag', 'ad-notice', 'ad-code', 'top-ad', 'ads', 'sponsor-box', 'ad_slot'])
      expect(pareceAnuncio(ruim), ruim).toBe(true)
    for (const bom of ['dauth-hero', 'add-btn', 'admin-panel', 'ck-banner', 'card', 'head-ad4', 'load-more', 'bread-crumb', 'shadow', 'adjust'])
      expect(pareceAnuncio(bom), bom).toBe(false)
  })
})
