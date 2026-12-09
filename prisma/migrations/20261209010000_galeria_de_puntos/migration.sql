-- La galería de las garitas y las cámaras del mapa (9/12): fotos y videos de cada punto.
CREATE TABLE "GaleriaItem" (
    "id" TEXT NOT NULL,
    "clase" TEXT NOT NULL,
    "puntoId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "archivo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "ancho" INTEGER,
    "alto" INTEGER,
    "duracion" DOUBLE PRECISION,
    "nota" TEXT,
    "subidoPor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GaleriaItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GaleriaItem_clase_puntoId_idx" ON "GaleriaItem"("clase", "puntoId");
