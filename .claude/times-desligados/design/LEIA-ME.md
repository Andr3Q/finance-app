# Time Design (conferir e especificar telas)

**Ligado:** `guardiao-do-desenho` (em `.claude/agents/`). Regras de design: [`DESIGN.md`](../../../DESIGN.md).
**Desligados aqui:** `designer-de-telas`, `ux`.

| Agente | Quando ligar |
|---|---|
| `designer-de-telas` | tela nova. Só especifica (estrutura, estados, textos, dados); não escreve código. Depende de ter o desenho legível. |
| `ux` | tela nova ou alterada, junto com o guardião: estados, toque, acessibilidade, texto e velocidade. |

## Ferramentas avaliadas (nenhuma instalada)
| Ferramenta | Veredito |
|---|---|
| Figma (MCP oficial) | só se os desenhos passarem a ficar no Figma |
| ui-ux-pro-max, taste-skill | pular: impõem um estilo que briga com o design system do Nancy |
| impeccable | talvez só os comandos de auditoria, com o `DESIGN.md` como referência fixa |
| emil-design-eng | depois, se houver vontade de mais animação (peso e velocidade percebida contam) |
| HyperFrames, Remotion | só se houver vídeo de divulgação; Remotion é grátis até 3 pessoas na empresa, acima disso paga licença |
| ffmpeg | instalar quando houver vídeo para converter ou comprimir (grátis) |
| Higgsfield | pular: o uso por MCP ou API consome créditos pagos |

Observação: o Claude Design avulso (claude.ai/design) tem data para fechar; o `DESIGN.md` registra o design system como o código é hoje.
