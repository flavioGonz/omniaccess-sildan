-- Inicio del proyecto e hitos de un timelapse (13/12/2026).
ALTER TABLE "Timelapse" ADD COLUMN IF NOT EXISTS "inicio" TEXT;
ALTER TABLE "Timelapse" ADD COLUMN IF NOT EXISTS "hitos" JSONB;
