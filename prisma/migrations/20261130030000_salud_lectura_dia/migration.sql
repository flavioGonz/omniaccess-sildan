-- La salud de lectura de cada lectora, por dia y franja (dia / noche).
CREATE TABLE "SaludLecturaDia" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "dia" TEXT NOT NULL,
    "franja" TEXT NOT NULL,
    "capturas" INTEGER NOT NULL DEFAULT 0,
    "dobles" INTEGER NOT NULL DEFAULT 0,
    "sinLectura" INTEGER NOT NULL DEFAULT 0,
    "completadas" INTEGER NOT NULL DEFAULT 0,
    "comparadas" INTEGER NOT NULL DEFAULT 0,
    "acuerdo" INTEGER NOT NULL DEFAULT 0,
    "fallaCamara" INTEGER NOT NULL DEFAULT 0,
    "fallaOmni" INTEGER NOT NULL DEFAULT 0,
    "corregidasMano" INTEGER NOT NULL DEFAULT 0,
    "corregidasOmni" INTEGER NOT NULL DEFAULT 0,
    "confianzaSuma" INTEGER NOT NULL DEFAULT 0,
    "confianzaN" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaludLecturaDia_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaludLecturaDia_deviceId_dia_franja_key" ON "SaludLecturaDia"("deviceId", "dia", "franja");
CREATE INDEX "SaludLecturaDia_dia_idx" ON "SaludLecturaDia"("dia");
