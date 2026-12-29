const rateLimit = require('express-rate-limit')

const skip = () => process.env.NODE_ENV === 'test'

// Chave do limite: o usuário logado, senão o IP REAL do visitante. Pelo domínio (que passa por um Worker do Cloudflare),
// req.ip é o IP de saída do Worker e muda a cada requisição; req.clientIp (middleware/clientIp.js) traz o IP verdadeiro
// quando o Worker o envia com o segredo compartilhado, e senão cai em req.ip. Não ler CF-Connecting-IP direto:
// qualquer cliente pode forjar esse cabeçalho se o pedido não passar pelo Cloudflare.
const keyGenerator = (req) => req.userId || req.clientIp || req.ip

const opts = { standardHeaders: true, legacyHeaders: false, skip, keyGenerator }

// Limite geral de API: 200 req / 15 min por IP
const apiLimiter = rateLimit({
  ...opts,
  windowMs: 15 * 60 * 1000,
  max:      200,
  message:  { error: 'Muitas requisições. Tente novamente em 15 minutos.' },
})

// Login: 10 tentativas / 15 min por IP — aplicado SOMENTE ao POST /auth/login.
// Não usar skipSuccessfulRequests aqui: logins inválidos sempre falham e devem contar.
// Aplicar em rota estreita evita bloquear /auth/me e /auth/logout quando o limite estoura.
// max seguro por padrão (10) — só relaxa em development explícito para facilitar testes
// Antes: `=== 'production' ? 10 : 50` → NODE_ENV ausente caía no else (50), sem proteção
const loginLimiter = rateLimit({
  ...opts,
  windowMs: 15 * 60 * 1000,
  max:      process.env.NODE_ENV === 'development' ? 50 : 10,
  message:  { error: 'Muitas tentativas de login. Tente novamente em 15 minutos.' },
})

// Pedido que falhou por culpa do provedor de IA (sobrecarga, fora do ar, tempo esgotado) não gasta a cota de quem perguntou: a
// pessoa não recebeu nada, e a própria mensagem ("tente novamente") a empurrava para o limite por hora — ~8 tentativas com a IA
// sobrecarregada levaram a cota de 12 a 4 (QA N2-7). handleGroqError (routes/agent.js) marca res.locals.aiProviderFailed.
// Os demais erros (validação, plano) continuam contando: o limite existe para frear abuso.
// ATENÇÃO ao nome: no express-rate-limit, skipSuccessfulRequests devolve ao contador os pedidos para os quais requestWasSuccessful
// retorna TRUE — aqui "sucesso" quer dizer "o provedor falhou", justamente o que queremos devolver, e isso só acontece quando a
// resposta termina ('finish'). NÃO usar skipFailedRequests: ele também devolve quando o cliente cancela o pedido ('close' sem
// resposta) e em 'error' — a chamada ao Groq continua e o cancelamento recuperava a cota (teto de custo de 40/h deixava de valer).
const refundProviderFailures = {
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => !!res.locals?.aiProviderFailed,
}

// Agente IA: 40 mensagens / hora (limita custo de API)
const agentLimiter = rateLimit({
  ...opts,
  windowMs: 60 * 60 * 1000,
  max:      40,
  message:  { error: 'Limite de mensagens para a IA atingido. Tente novamente em 1 hora.' },
  ...refundProviderFailures,
})

// Transcrição de voz: 20 por hora por usuário — cada chamada envia áudio ao
// Groq (payload maior e mais custoso que uma mensagem de texto), por isso um
// balde separado do agentLimiter em vez de compartilhar a mesma cota.
const transcribeLimiter = rateLimit({
  ...opts,
  windowMs: 60 * 60 * 1000,
  max:      20,
  message:  { error: 'Limite de transcrições de voz atingido. Tente novamente em 1 hora.' },
  ...refundProviderFailures,
})

// Recuperação de senha: 3 tentativas / hora — reduzido de 5 para limitar spam de e-mail
const forgotPasswordLimiter = rateLimit({
  ...opts,
  windowMs: 60 * 60 * 1000,
  max:      3,
  message:  { error: 'Muitas tentativas de recuperação de senha. Tente novamente em 1 hora.' },
})

// Reset de senha: 10 tentativas / 15 min (anti brute-force de token)
const resetPasswordLimiter = rateLimit({
  ...opts,
  windowMs: 15 * 60 * 1000,
  max:      10,
  message:  { error: 'Muitas tentativas de redefinição de senha. Tente novamente em 15 minutos.' },
})

// Leituras do Início e das telas pesadas (resumo, painel, recap, stories, dica, lista, planilha, analisador): 120 req / min por
// usuário autenticado.
// Era 30, mas abrir o Início já usa de 6 a 8 desses pedidos e todos dividem o MESMO balde: poucas aberturas seguidas (recarregar a
// página, "Tentar de novo") esgotavam o minuto e o app ficava no "carregando" até o minuto virar (casos reais de 20 e 26/12, medidos
// no log do Cloud Run). 120 cobre ~15 aberturas por minuto e continua barrando loop de script.
// ATENÇÃO: o apiLimiter (200 pedidos / 15 min, por IP, antes do login) segue valendo por cima e ainda pode barrar quem abre o app
// muitas vezes seguidas na mesma rede; este ajuste alivia a rajada curta, não elimina o limite.
const dashboardLimiter = rateLimit({
  ...opts,
  windowMs:     60 * 1000,
  max:          120,
  message:      { error: 'Muitas requisições. Aguarde um momento.' },
})

// Gravações e exportações do Início (criar, editar e excluir lançamento, lançamento automático, importar CSV, exportar a planilha):
// 30 req / min por usuário, o teto de sempre dessas rotas. Têm balde PRÓPRIO, separado das leituras acima, para que o aumento das
// leituras não afrouxe rota mais pesada e para que uma rajada de leituras não impeça de salvar um lançamento.
const dashboardWriteLimiter = rateLimit({
  ...opts,
  windowMs:     60 * 1000,
  max:          30,
  message:      { error: 'Muitas requisições. Aguarde um momento.' },
})

// Metas: 120 por minuto por IP, aplicado ANTES da autenticação (protege também a consulta ao banco que o middleware de auth faz).
// Teto folgado: o app faz poucas chamadas de metas por minuto, e o apiLimiter global (200 / 15 min) já é bem mais apertado.
const goalsLimiter = rateLimit({
  ...opts,
  windowMs: 60 * 1000,
  max:      120,
  message:  { error: 'Muitas requisições. Aguarde um momento.' },
})

// Páginas e arquivos que o próprio Express serve (a SPA e o sw.js): teto folgado por IP, só para barrar inundação (a Cloudflare absorve o grosso).
// Um usuário normal faz poucas navegações por minuto; 600 deixa folga mesmo para muitos usuários atrás do mesmo IP.
const staticLimiter = rateLimit({
  ...opts,
  windowMs: 60 * 1000,
  max:      600,
  message:  'Muitas requisições. Aguarde um momento.',
})

// Portão da homologação (POST /__gate): 10 tentativas de senha a cada 15 min por IP. Conta todas, é força bruta.
const gateLimiter = rateLimit({
  ...opts,
  windowMs: 15 * 60 * 1000,
  max:      10,
  message:  'Muitas tentativas. Tente novamente em 15 minutos.',
})

// Aviso de falha de abertura vindo do navegador (POST /api/client-log, sem login): 10 por minuto por IP — uma falha real manda
// 1 a 3 avisos; o teto só barra quem tentar inundar o log.
const clientLogLimiter = rateLimit({
  ...opts,
  windowMs: 60 * 1000,
  max:      10,
  message:  { error: 'Muitos avisos. Aguarde um momento.' },
})

// Fechamento mensal: 5 por hora (envia e-mail + gera PDF — operação custosa)
const reportLimiter = rateLimit({
  ...opts,
  windowMs:     60 * 60 * 1000,
  max:          5,
  message:      { error: 'Limite de fechamentos mensais atingido. Tente novamente em 1 hora.' },
})

// Registro de conta: 5 por hora por IP
const registerLimiter = rateLimit({
  ...opts,
  windowMs: 60 * 60 * 1000,
  max:      5,
  message:  { error: 'Muitas tentativas de cadastro. Tente novamente em 1 hora.' },
})

// Criação de preferência de pagamento: 10 por 15 min por usuário autenticado
// Evita que alguém crie preferências em loop gerando custo desnecessário no MP
const paymentLimiter = rateLimit({
  ...opts,
  windowMs:     15 * 60 * 1000,
  max:          10,
  message:      { error: 'Muitas tentativas de pagamento. Tente novamente em 15 minutos.' },
})

// Webhook do MP: limite alto por IP — o MP reenvia com retentativas progressivas
// NÃO usar paymentLimiter aqui: 10 req/15min bloquearia entregas legítimas do MP
// keyGenerator cai no IP (sem JWT nessa rota), o que é correto para chamadas externas
const webhookLimiter = rateLimit({
  ...opts,
  windowMs:     15 * 60 * 1000,
  max:          500,
  message:      { error: 'Muitas requisições.' },
})

// 2FA: 10 tentativas / 15 min por IP — TOTP tem 10^6 possibilidades, impede brute-force
const twoFALimiter = rateLimit({
  ...opts,
  windowMs: 15 * 60 * 1000,
  max:      10,
  message:  { error: 'Muitas tentativas de verificação. Tente novamente em 15 minutos.' },
})

// Export de dados: 10 por hora por usuário (CSV, PDF e JSON da tela "Meus dados") — cada chamada faz 6 joins pesados
const exportLimiter = rateLimit({
  ...opts,
  windowMs:     60 * 60 * 1000,
  max:          10,
  message:      { error: 'Limite de exportações atingido. Tente novamente em 1 hora.' },
})

// Verificação de e-mail: 3 reenvios / hora por usuário
const verifyEmailLimiter = rateLimit({
  ...opts,
  windowMs:     60 * 60 * 1000,
  max:          3,
  message:      { error: 'Muitas tentativas de reenvio. Tente novamente em 1 hora.' },
})

// Foto de perfil: 20 trocas / hora por usuário — cada chamada grava até ~48 KB no banco
const avatarLimiter = rateLimit({
  ...opts,
  windowMs:     60 * 60 * 1000,
  max:          20,
  message:      { error: 'Muitas trocas de foto. Tente novamente em 1 hora.' },
})

// Baixar o PDF de um mês já fechado: 30 por hora por usuário (gera o PDF na hora; sem e-mail, bem mais leve que fechar)
const reportDownloadLimiter = rateLimit({
  ...opts,
  windowMs:     60 * 60 * 1000,
  max:          30,
  message:      { error: 'Muitos downloads de relatório. Tente novamente em 1 hora.' },
})

module.exports = {
  keyGenerator,
  apiLimiter,
  loginLimiter,
  registerLimiter,
  agentLimiter,
  transcribeLimiter,
  forgotPasswordLimiter,
  resetPasswordLimiter,
  dashboardLimiter,
  dashboardWriteLimiter,
  goalsLimiter,
  staticLimiter,
  gateLimiter,
  clientLogLimiter,
  reportLimiter,
  paymentLimiter,
  webhookLimiter,
  twoFALimiter,
  exportLimiter,
  verifyEmailLimiter,
  avatarLimiter,
  reportDownloadLimiter,
}
