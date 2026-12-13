-- Videos de timelapse (13/12/2026): uno por cámara y rango, armado por timelapse-worker.js.
CREATE TABLE IF NOT EXISTS "TimelapseVideo" (
    "id" TEXT NOT NULL,
    "timelapseId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "desde" TIMESTAMP(3) NOT NULL,
    "hasta" TIMESTAMP(3) NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'COLA',
    "avance" INTEGER NOT NULL DEFAULT 0,
    "clave" TEXT,
    "bytes" INTEGER,
    "fotos" INTEGER,
    "segundos" DOUBLE PRECISION,
    "motivo" TEXT,
    "pedidoPor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TimelapseVideo_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TimelapseVideo_timelapseId_createdAt_idx" ON "TimelapseVideo"("timelapseId", "createdAt");
CREATE INDEX IF NOT EXISTS "TimelapseVideo_estado_createdAt_idx" ON "TimelapseVideo"("estado", "createdAt");
DO $$ BEGIN
    ALTER TABLE "TimelapseVideo" ADD CONSTRAINT "TimelapseVideo_timelapseId_fkey" FOREIGN KEY ("timelapseId") REFERENCES "Timelapse"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
