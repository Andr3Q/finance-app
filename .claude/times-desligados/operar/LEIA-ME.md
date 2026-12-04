# Time Operar (administrativo e rotina)

**Estado:** desligado.
**Agente:** `secretario` (só rascunha e resume; nunca envia).

A operação técnica do Nancy (backup semanal automático, vigia, alertas) já roda na esteira do repositório `nancy-sre`. Este time cobre só o administrativo.

## Ferramentas avaliadas (nenhuma instalada ou conectada)
| Ferramenta | Veredito |
|---|---|
| Notion | só se a equipe usa Notion de verdade para o projeto; o backlog está no GitHub |
| Gmail | depois: exige autorização do dono no claude.ai; tem dados de clientes (suporte, pedidos de LGPD): só rascunho, nunca enviar |
| Google Calendar | depois: mesma autorização; risco baixo, valor baixo |
| Slack | pular, a menos que a equipe use |
| Zapier | pular: poder amplo demais (permissões da conta toda) e o GitHub Actions grátis já cobre |
| caveman | pular: só encurta a saída; o ganho medido por terceiros na sessão inteira é pequeno e piora a leitura |
| find-skills | pular: risco de prompt injection e instalação silenciosa apontados por auditores; skill só entra depois de ler |
| Node.js | já em uso (versão 22 na CI e na imagem de produção) |
| Ollama | não: a máquina de desenvolvimento tem pouca memória e disco para modelos locais úteis |

## Cuidados
Nunca copiar dado de cliente para fora do lugar onde ele está. Ligar Gmail, Calendar ou Notion exige decisão do dono, uma ferramenta por vez, começando só por leitura.
