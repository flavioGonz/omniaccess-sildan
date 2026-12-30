-- Historial de cortes de los equipos que llaman al centro (P2P de Dahua e ISUP de Hikvision).
CREATE TABLE IF NOT EXISTS "CorteConexion" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "via" TEXT NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fin" TIMESTAMP(3),
    "segundos" INTEGER,
    "causa" TEXT NOT NULL,
    "ipAntes" TEXT,
    "ipDespues" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CorteConexion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CorteConexion_deviceId_inicio_idx" ON "CorteConexion"("deviceId", "inicio");
CREATE INDEX IF NOT EXISTS "CorteConexion_fin_idx" ON "CorteConexion"("fin");
