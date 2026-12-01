-- La correccion por prefijo, en sombra (28/11): lo que el sistema HABRIA corregido, sin tocar el evento.
CREATE TABLE "CorreccionSombra" (
    "id" TEXT NOT NULL,
    "eventoId" TEXT NOT NULL,
    "cuando" TIMESTAMP(3) NOT NULL,
    "deviceId" TEXT,
    "leida" TEXT NOT NULL,
    "sugerida" TEXT NOT NULL,
    "costo" DOUBLE PRECISION NOT NULL,
    "motivo" TEXT NOT NULL,
    "padron" BOOLEAN NOT NULL DEFAULT false,
    "lecturas" INTEGER NOT NULL DEFAULT 0,
    "veredicto" TEXT,
    "revisadaPor" TEXT,
    "revisadaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CorreccionSombra_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CorreccionSombra_eventoId_key" ON "CorreccionSombra"("eventoId");
CREATE INDEX "CorreccionSombra_cuando_idx" ON "CorreccionSombra"("cuando");
CREATE INDEX "CorreccionSombra_veredicto_cuando_idx" ON "CorreccionSombra"("veredicto", "cuando");
