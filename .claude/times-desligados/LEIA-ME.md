# Times de agentes do Nancy

Este repositório é público: nada aqui tem segredo, dado pessoal ou detalhe de falha de segurança.

## Ligados e desligados
O Claude Code lê **todos** os arquivos de `.claude/agents/` e carrega a descrição de cada agente em toda sessão. Isso gasta contexto e limite de uso mesmo que ninguém chame o agente. Por isso só ficam ligados os que têm rotina:

| Pasta | Estado | Agentes |
|---|---|---|
| `.claude/agents/` | **ligados** | `revisor`, `guardiao-do-desenho` |
| `.claude/times-desligados/` | desligados (esta pasta; o Claude Code não lê) | os demais, por time |

## Os cinco times
| Time | O que faz | Agentes (desligados) | Detalhes |
|---|---|---|---|
| Construir | planejar, testar, revisar, entregar | `planejador`, `testador`, `release` (e o `revisor`, ligado) | [construir/](construir/LEIA-ME.md) |
| Design | conferir e especificar telas | `designer-de-telas`, `ux` (e o `guardiao-do-desenho`, ligado) | [design/](design/LEIA-ME.md) |
| Crescer | pesquisar mercado e escrever texto | `pesquisador-de-mercado`, `redator` | [crescer/](crescer/LEIA-ME.md) |
| Criar | montar posts com material real | `criador-de-posts` | [criar/](criar/LEIA-ME.md) |
| Operar | administrativo e rotina | `secretario` | [operar/](operar/LEIA-ME.md) |

## Como ligar e desligar
- **Ligar:** mover o arquivo para `.claude/agents/` (`git mv .claude/times-desligados/<time>/<agente>.md .claude/agents/`) e abrir uma sessão nova.
- **Desligar:** o caminho inverso.
- Ligue **um de cada vez** e só para uma tarefa real. Cada agente consome o limite de uso do plano; evite chamar vários ao mesmo tempo.
- Nenhuma ferramenta externa foi instalada ou conectada por causa destes times. Instalar ou conectar qualquer uma exige decisão do dono do projeto, uma de cada vez.

## Regras que valem para todos os times
1. O dono do projeto decide o que sobe. Nenhum agente mergeia, faz deploy ou publica sozinho.
2. Sem gasto novo (serviço, plano ou API paga) sem aprovação.
3. Skills e plugins de terceiros só entram depois de ler o repositório do autor (instalam código que roda na máquina de desenvolvimento).
4. Nunca escrever segredo, e-mail ou dado de usuário em texto, commit, PR ou conversa.
5. O desenho entregue pelo dono é a verdade; reproduzir, não reinterpretar.
