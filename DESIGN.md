# Nancy — Design system (como o app é hoje)

Este arquivo descreve **o que o código já faz**. Serve para qualquer tela nova (ou ajuste) nascer fiel ao Nancy 2. Os valores abaixo foram conferidos em `frontend/src/index.css` e nos hooks citados; se o código mudar, o código vale e este arquivo deve ser atualizado.

## 1. Fonte da verdade (nesta ordem)
1. **O desenho que o dono do projeto entregou** (print, protótipo ou captura de cada tela). É a referência final.
2. **Este arquivo.**
3. **O CSS e os componentes que já existem.**

Regras: reproduzir o desenho, não reinterpretar. Se o desenho mostra algo que o backend não suporta, **perguntar antes** (construir de verdade ou esconder), nunca fingir. Se o desenho tira algo que existe hoje, conferir se é só visual ou se perde função (ex.: um botão que só existia ali). Texto jurídico e regras reais do servidor valem mais que o texto do desenho; avisar a diferença.

## 2. Dois temas
- **Nancy 2 (atual): somente claro.** As telas redesenhadas chamam `useForcedLightTheme()` (`frontend/src/hooks/useTheme.js`), que impõe `data-theme="light"` sem apagar a preferência salva. Toda tela nova deve chamar o hook.
- **Legado escuro** (`:root` do início do `index.css`: fundo `#111111`, verde `#4ae2ac`): só telas antigas ainda o usam. Não usar em tela nova.

## 3. Tokens do celular (Nancy 2)
Declarados **na classe de cada tela** (`.home-page`, `.ex-page`, `.ntf-page`, `.fin-page`, `.pf-page`), não em um `:root` único. Telas novas repetem o bloco na sua própria casca.

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#F2F6FF` | fundo da tela |
| `--bg-card` | `#fff` | cartões e folhas |
| `--bdbd` | `#EDF2F8` | bordas e divisores |
| `--t1` | `#121A33` | texto principal |
| `--t2` | `#5B6784` | texto secundário |
| `--t3` | `#99A5BE` | texto de apoio, placeholders |
| azul da marca | `#1C48FF` | chapado, **nunca degradê** (`--ex-accent`) |
| verde de entrada | `#117953` | valores de entrada (`--ex-in`) |
| mint | `#3DE29F` | destaque da marca |

Fonte: **Sora** (`--fd`, `--fb`, `--fn`). Rótulos pequenos em monoespaçada do sistema (`--home-mono`, `--fin-mono`, `--ex-mono`: `ui-monospace, 'SF Mono', Menlo, Consolas`).

## 4. Tokens do desktop (≥ 901 px)
Declarados no `:root` do bloco "Nancy Desktop" do `index.css`, prefixo `--nd-*`.

| Token | Valor |
|---|---|
| `--nd-font` | Plus Jakarta Sans |
| `--nd-mono` | Geist Mono |
| `--nd-blue` | `#1546FF` |
| `--nd-mint` | `#3BE3A0` |
| `--nd-green` | `#12C985` |
| `--nd-bg` | `#F2F6FF` |
| `--nd-ink` | `#0A1330` |
| `--nd-muted` | `#5B6785` |
| `--nd-line` / `--nd-line-2` | `#E6ECF7` / `#E1E8F5` |
| `--nd-hint` | `#9AA6BF` |

Casca do desktop: menu lateral `--dsb-sidebar-w: 280px`, barra de cima `--dsb-topbar-h: 77px`. As fontes são hospedadas em `frontend/src/assets/fonts` (Sora, Plus Jakarta Sans, Geist Mono): não puxar fonte de CDN.

**Celular e desktop são árvores separadas.** `useIsDesktop()` (`frontend/src/hooks/useIsDesktop.js`) troca a árvore a partir de **901 px**, o mesmo corte do CSS. O celular segue Sora e `#1C48FF`; o desktop segue Plus Jakarta Sans e `#1546FF`. Não misturar.

## 5. Medidas que já estão no código
- Margem lateral das telas do celular: **18 px** (medida nos desenhos; `.fin-body`).
- Cartão (`.fin-card`): raio **24 px**, padding 16 px, borda 1 px `--bdbd`. Topo da folha branca (`.fin-body`): raio **26 px** nos cantos de cima.
- Raios mais usados no CSS: 12, 20, 10, 16, 14 e 18 px. Antes de inventar um valor novo, procure o mais próximo já usado.
- Transição padrão do legado: `0.25s cubic-bezier(0.4, 0, 0.2, 1)`.

## 6. Nomes de classe (um prefixo por tela)
Cada tela tem seu prefixo, para o CSS não vazar. Os mais usados hoje: `home-`, `ex-` (Extrato e Metas), `fin-` (Finanças e casca das telas internas), `ntf-`, `pf-` (Perfil), `dp-` (Dados pessoais), `sc-` (Segurança), `pr-` (Preferências), `bm-` (Balanço), `pl-` (Planos), `pg-` (Pagamentos), `rf-` (Indique), `dd-` (Meus dados), `ia-` (Instalar), `lg-` (Legais), `nf-` (404), `ntx-` (Nova transação), `nia-` (Nancy IA), `gls-` (folhas), `sb-` (interruptor). Desktop: `nds-` (casca), `ndh-` (Início), `ndx-` (Extrato), `ndsv-` (stories), `ndp-` (Planilha), `dauth-` (acesso).

**Proibido:** nome de classe ou id que bloqueador de anúncio esconde (`ad-*`, `ads-`, `banner`, `sponsor`, `promo`…). Já causou tela branca para quem usa bloqueador. Depois de mexer em CSS: `npm run verificar:bloqueadores`.

## 7. Ícones e marca
- `frontend/src/components/layout/ProtoIcon.jsx` (ícones do desenho) e `ProtoCategoryIcon.jsx` (categorias).
- `frontend/src/components/ui/NancyMark.jsx` (logo), `NancyGlyphs.jsx`, `icons.jsx`.
- **Sem emoji nem símbolos tipo "✦" no código de interface**: o teste `frontend/src/__tests__/noEmoji.test.js` barra. Use `ProtoIcon`.

## 8. Estados que toda tela precisa ter
Vazio · carregando · erro (com "tentar de novo") · sem internet · recurso do plano bloqueado (a rota responde `403` com `limitReached: true`; **403 sem isso desloga o usuário**) · valores ocultos (olho do Início) · mês sem movimento · texto longo e valor grande (R$ 1.234.567,89) sem quebrar o layout.

## 9. Como medir e conferir
- O protótipo do desenho usa `content-box`; o app usa `border-box`. Ao copiar uma medida, **some padding e borda** (ex.: `width:248px; padding:16px` mede 280).
- Meça o desenho em pixels (cor e posição), não a olho. As capturas do desktop têm cerca de 1,55× o tamanho de 1440×900.
- Compare **lado a lado**: recorte do desenho na mesma largura × captura da tela real. Diferença de 1–2 px é recorte.
- Na captura automática, **espere a splash sair** (`#app-splash`, ~5 s) antes de medir ou clicar.
- Janelas de conferência: celular 393×852; desktop 1440×900 **e** 1299×616 (a janela real de um notebook comum: tudo numa linha e responsivo).
- O viewport padrão do E2E é desktop (1280). Specs que testam o celular precisam fixar `test.use({ viewport: { width: 393, height: 852 } })`.

## 10. Velocidade faz parte do design
O app tem que parecer **instantâneo no celular**. Meça em celular simulado (CPU 4–6× mais lenta + rede 4G), não no computador. Evite re-render a 60×/s (barras de progresso por CSS), consultas em cascata ao carregar a tela e animação que atrasa a ação. Animação só quando ajuda a entender; respeitar `prefers-reduced-motion`.

## 11. Checklist para tela nova
1. Tenho o desenho (print/protótipo) e sei se ele é a fonte final?
2. A tela promete algo que o backend ainda não faz? Se sim, perguntei?
3. Chamei `useForcedLightTheme()` e copiei o bloco de tokens da casca?
4. Classes com prefixo próprio e fora da lista de bloqueadores?
5. Árvore do desktop com `useIsDesktop()` (se o desenho do desktop existe)?
6. Os 8 estados da seção 8?
7. Teste Vitest da página, E2E com viewport fixado, e conferência lado a lado com o desenho?
8. Medi a velocidade em celular simulado?
