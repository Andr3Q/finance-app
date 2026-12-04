# Time Criar (fazer os posts)

**Estado:** desligado.
**Agente:** `criador-de-posts` (monta o post a partir de material **real**: capturas do app, cores do `DESIGN.md`, logo original, texto do `redator`).

## Por que material real
Imagem gerada por IA pode redesenhar o logo e fugir do design. A regra do projeto é reproduzir os arquivos originais, não aproximar. Para posts do Nancy, o mais fiel é: captura da tela na homologação (Playwright), os tokens do `DESIGN.md` e o logo de `frontend/src/components/ui/NancyMark.jsx` e dos arquivos de ícone.

## Ferramentas avaliadas (nenhuma instalada)
| Ferramenta | Veredito |
|---|---|
| GPT Image | pular: pago por imagem; risco de redesenhar a marca |
| Nano Banana (Gemini Image) | só à mão no AI Studio, sem automação; sem dado de usuário |
| ElevenLabs | pular: o plano grátis não tem licença comercial |
| Puppeteer | não instalar: o servidor MCP oficial está arquivado; o Playwright do projeto faz o mesmo |
| Google Drive | conector do claude.ai, só quando pedido (enxerga o Drive inteiro; só altera arquivos criados por ele) |
| Granola | depois |
| Whisper | pular: o app já transcreve voz pelo provedor atual; whisper.cpp local é grátis se precisar |
| Python | já instalado na máquina de desenvolvimento (Pillow); outras bibliotecas só sob demanda |

## Cuidados
Sem promessa de rendimento. Sem captura de tela com dados reais de usuários. Texto marcado com [REVISAR] passa pelo dono antes de publicar.
