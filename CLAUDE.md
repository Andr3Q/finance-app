# Nancy — regras da casa (para o Claude Code)

Nancy é um app de finanças pessoais **em produção**, com usuários reais e cobrança real. Toda mudança é tratada como mudança de produção. **Este repositório é público: nada de segredo, dado pessoal ou detalhe de falha de segurança aqui, em commit, PR ou issue.**

## Leia primeiro
- `ARCHITECTURE.md` e `CONTEXTO_PROJETO.md` (podem estar defasados; **o código manda**).
- Idioma: português do Brasil. Atualizações curtas e simples; avisar antes de ações longas.

## Ambientes
| Ambiente | Branch | Onde |
|---|---|---|
| Produção | `main` | Cloud Run `finance-app` (deploy automático por `deploy.yml`, com rollback automático) |
| Homologação | `develop` | Cloud Run `finance-app-staging` (deploy manual por `deploy-staging.yml`) |
| Local | qualquer | `npm run dev:backend` e `npm run dev:frontend` |

Antes de publicar uma branch na homologação, confira que ela contém a `main`; branch velha desfaz correções que já estão em produção.

## Regras inegociáveis
1. **Nada vai para produção sem o "pode subir" explícito do dono do projeto.** Um "ok" solto não é aprovação.
2. **Homologação primeiro.** CI verde, conferido, antes de todo merge.
3. **Um PR ou deploy em andamento por vez.**
4. **Nunca escrever** chaves, tokens, senhas, URLs de banco, e-mails ou dados de usuários em código, commit, PR, issue ou conversa. Cite só o nome da variável.
5. **Sem gasto novo** (serviço, plano ou API paga) sem aprovação.
6. **Não afirmar o que não foi verificado**, no chat, no commit ou no PR.
7. Mudança de banco: migração aditiva e backup antes.

## Como testar
- Backend: `cd backend && npm test` (Jest). Frontend: `cd frontend && npm run test:run` (Vitest).
- E2E: **somente** por `scripts/e2e-ci.sh`, que usa a mesma imagem da CI (o Chrome do sistema não é a CI). Para push grande, rodar 3 vezes seguidas com `--repeat-each=3`. Saída 0 = ok; 3 = passou só na repetição (instável, conta como falha).
- Depois de um deploy: `scripts/smoke-test.sh <url> [production]` (só leitura).
- Toda rodada de teste deixa o caminho limpo (os scripts já limpam).

## Armadilhas do domínio (conferir em toda mudança)
- **Dinheiro:** duas casas decimais, arredondamento e sinal (saldo negativo precisa aparecer com o sinal).
- **Datas:** o mês do usuário é o de Brasília (`America/Sao_Paulo`); o servidor roda em UTC. Cuidado nas últimas horas do mês.
- **Escopo por usuário:** toda consulta filtra por `userId` (há uma guarda em `backend/src/lib/prisma.js`).
- **Plano:** limites do plano gratuito valem **no servidor**, não só na tela.
- **Aparelho compartilhado:** cache e armazenamento local nunca podem assumir uma única conta no mesmo navegador.
- **Rotas protegidas:** sempre responder com erro claro (401/403) e nunca devolver dado de outra conta.

## Fluxo de release (resumo)
`develop` → PR para `main` → 4 checks obrigatórios (Jest, Vitest, Build, E2E) → aprovação do dono → merge → `deploy.yml` → `scripts/smoke-test.sh <url> production`. Rollback: Actions → "CD — Deploy para Cloud Run" → modo `rollback`.

## Time Construir (agentes em `.claude/agents/`)
Ordem de trabalho: **planejador** (plano, só lê) → implementação (Claude principal) → **testador** (testes pelos scripts oficiais) → **revisor** (segunda opinião sem ver a conclusão de quem fez) → **release** (PR, CI e smoke; **não** mergeia nem sobe sozinho).
Cada agente gasta o limite de uso do plano: chamar em sequência, não vários ao mesmo tempo; o `revisor` entra em PR, não a cada ajuste pequeno.
