-- E-mail único de reativação ("volte ao Nancy") + descadastro dos e-mails de lembrete/divulgação.
-- Aditiva e sem reescrever a tabela: uma coluna com valor padrão constante (false) e uma nula.
--   marketingEmailOptOut: a pessoa pediu para parar de receber (link do próprio e-mail). Todas as contas
--                         existentes entram com false.
--   reengageEmailSentAt:  reserva do envio do e-mail de reativação (null = ainda não enviado).
ALTER TABLE "User" ADD COLUMN "marketingEmailOptOut" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "reengageEmailSentAt" TIMESTAMP(3);
