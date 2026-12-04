# Time Construir (planejar, testar, revisar, entregar)

**Ligado:** `revisor` (em `.claude/agents/`).
**Desligados aqui:** `planejador`, `testador`, `release`.

## Por que desligados
O Claude Code lê **todos** os arquivos de `.claude/agents/` e carrega a descrição de cada agente em toda sessão, mesmo que ninguém chame o agente. Isso gasta contexto e limite de uso. Esta pasta não é lida.

## Como ligar e desligar
- **Ligar:** `git mv .claude/times-desligados/construir/<agente>.md .claude/agents/` e abrir uma sessão nova.
- **Desligar:** o caminho inverso.
- Ligue **um de cada vez** e só para uma tarefa real. Cada agente consome o limite de uso do plano.

| Agente | Quando ligar |
|---|---|
| `planejador` | mudança grande: vários arquivos, banco, cobrança, login, dinheiro ou datas. Em mudança pequena é cerimônia. |
| `testador` | quando o log do E2E (cerca de 13 min) estiver poluindo a conversa principal. Roda só pelos scripts oficiais. |
| `release` | é um checklist de entrega. A trava real de merge e deploy está em `.claude/settings.json` e na proteção da `main`. |

## Ferramentas avaliadas (nenhuma instalada)
| Ferramenta | Veredito |
|---|---|
| GitHub CLI (`gh`) | já em uso |
| Playwright | já em uso (testes E2E e agente de QA) |
| Superpowers | grátis, no marketplace oficial; testar numa branch se quiser mais disciplina de planejamento e TDD |
| gstack | pular: repete o que já existe e instala por script |
| graphify | depois: já existem o mapa da arquitetura e o levantamento das funções |
| Vercel | não se aplica (o Nancy roda no Cloud Run) |
| Codex (OpenAI) | pular por ora: exige conta paga e envia código a terceiros |
| Claude HUD | só se a barra de status funcionar no editor usado |
