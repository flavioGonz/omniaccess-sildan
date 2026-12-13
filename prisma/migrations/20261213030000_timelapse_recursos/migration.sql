-- Audios y logos que se suben para los videos de timelapse (13/12/2026).
CREATE TABLE IF NOT EXISTS "TimelapseRecurso" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "creadoPor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TimelapseRecurso_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TimelapseRecurso_tipo_createdAt_idx" ON "TimelapseRecurso"("tipo", "createdAt");
