-- Timelapse (12/12/2026, openspec timelapse, etapa 1): los timelapses y sus fotos.
CREATE TABLE "Timelapse" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "camaras" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cadaSeg" INTEGER NOT NULL DEFAULT 300,
    "desde" TEXT,
    "hasta" TEXT,
    "dias" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6, 7]::INTEGER[],
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoPor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Timelapse_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TimelapseFoto" (
    "id" TEXT NOT NULL,
    "timelapseId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "instante" TIMESTAMP(3) NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'OK',
    "clave" TEXT,
    "bytes" INTEGER,
    "motivo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TimelapseFoto_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TimelapseFoto_timelapseId_deviceId_instante_key" ON "TimelapseFoto"("timelapseId", "deviceId", "instante");
CREATE INDEX "TimelapseFoto_timelapseId_instante_idx" ON "TimelapseFoto"("timelapseId", "instante");

ALTER TABLE "TimelapseFoto" ADD CONSTRAINT "TimelapseFoto_timelapseId_fkey" FOREIGN KEY ("timelapseId") REFERENCES "Timelapse"("id") ON DELETE CASCADE ON UPDATE CASCADE;
