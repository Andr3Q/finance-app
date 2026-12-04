# Time Crescer (pesquisar mercado e escrever texto)

**Estado:** desligado.
**Agentes:** `pesquisador-de-mercado` (lê e pesquisa na web, responde com fontes), `redator` (escreve em português, sem prometer o que o app não faz).

## Ferramentas avaliadas (nenhuma instalada)
| Ferramenta | Veredito |
|---|---|
| Perplexity | pular: API paga; a busca com fonte do próprio Claude Code cobre |
| Claude in Chrome | só em perfil separado do Chrome, sem logins de administração (risco de prompt injection, que a Anthropic diz ser baixo, mas não zero) |
| Firecrawl | pular por ora: o WebFetch cobre site comum; ajuda só em site com muito JavaScript |
| Apify | pular: raspar redes sociais coleta dados pessoais (LGPD) e pode ferir termos das plataformas |
| last30days | **testar** (grátis, só leitura): ler o repositório antes |
| Gemini (vídeo) | depois, só para vídeo público; no plano grátis o Google usa os dados |
| humanizer | **testar** (grátis, um arquivo): confirmar em português, pois o catálogo é baseado em guia em inglês (inferência) |
| Metricool | depois: o plano grátis tem 1 marca e 20 posts por mês; conectar redes sociais cria mais uma conta a proteger |

## Cuidados
Texto de divulgação de um app financeiro: sem promessa de rendimento, sem comparação não comprovada, sem dado de usuário. Marcar o que precisa de revisão jurídica.
