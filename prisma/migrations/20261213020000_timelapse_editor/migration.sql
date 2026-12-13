-- Editor de video del timelapse (13/12/2026): tamaño y exclusión de cada foto, opciones y tamaño de cada video.
ALTER TABLE "TimelapseFoto" ADD COLUMN IF NOT EXISTS "ancho" INTEGER;
ALTER TABLE "TimelapseFoto" ADD COLUMN IF NOT EXISTS "alto" INTEGER;
ALTER TABLE "TimelapseFoto" ADD COLUMN IF NOT EXISTS "excluida" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TimelapseVideo" ADD COLUMN IF NOT EXISTS "opciones" JSONB;
ALTER TABLE "TimelapseVideo" ADD COLUMN IF NOT EXISTS "ancho" INTEGER;
ALTER TABLE "TimelapseVideo" ADD COLUMN IF NOT EXISTS "alto" INTEGER;
