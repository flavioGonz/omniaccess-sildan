-- Colas de operadores, etapa 3 (14/12/2026): reparto automático y reofrecimiento.
ALTER TABLE "ClienteTomado" ADD COLUMN IF NOT EXISTS "auto" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClienteTomado" ADD COLUMN IF NOT EXISTS "visto" TIMESTAMP(3);
ALTER TABLE "ClienteTomado" ADD COLUMN IF NOT EXISTS "intentos" TEXT;
