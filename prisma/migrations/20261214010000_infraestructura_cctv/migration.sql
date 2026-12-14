-- CreateTable
CREATE TABLE "PuntoInstalacion" (
    "id" TEXT NOT NULL,
    "n" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'poste',
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "administracionId" TEXT,
    "nota" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PuntoInstalacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CamaraInstalada" (
    "id" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "puntoId" TEXT NOT NULL,
    "administracionId" TEXT,
    "deviceId" TEXT,
    "rumbo" INTEGER,
    "fov" INTEGER,
    "alcance" INTEGER,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "nota" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CamaraInstalada_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CajaConexion" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "material" TEXT NOT NULL DEFAULT 'metalica',
    "puntoId" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "administracionId" TEXT,
    "cabecera" BOOLEAN NOT NULL DEFAULT false,
    "nota" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CajaConexion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipoCaja" (
    "id" TEXT NOT NULL,
    "cajaId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "marca" TEXT,
    "modelo" TEXT,
    "puertos" INTEGER,
    "cantidad" INTEGER NOT NULL DEFAULT 1,
    "nota" TEXT,
    "orden" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EquipoCaja_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Enlace" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "administracionId" TEXT,
    "desdeTipo" TEXT NOT NULL,
    "desdeId" TEXT NOT NULL,
    "hastaTipo" TEXT NOT NULL,
    "hastaId" TEXT NOT NULL,
    "vertices" JSONB NOT NULL DEFAULT '[]',
    "nota" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Enlace_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PuntoInstalacion_n_key" ON "PuntoInstalacion"("n");

-- CreateIndex
CREATE INDEX "PuntoInstalacion_administracionId_idx" ON "PuntoInstalacion"("administracionId");

-- CreateIndex
CREATE UNIQUE INDEX "CamaraInstalada_numero_key" ON "CamaraInstalada"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "CamaraInstalada_deviceId_key" ON "CamaraInstalada"("deviceId");

-- CreateIndex
CREATE INDEX "CamaraInstalada_puntoId_idx" ON "CamaraInstalada"("puntoId");

-- CreateIndex
CREATE INDEX "CamaraInstalada_administracionId_idx" ON "CamaraInstalada"("administracionId");

-- CreateIndex
CREATE UNIQUE INDEX "CajaConexion_nombre_key" ON "CajaConexion"("nombre");

-- CreateIndex
CREATE INDEX "CajaConexion_puntoId_idx" ON "CajaConexion"("puntoId");

-- CreateIndex
CREATE INDEX "CajaConexion_administracionId_idx" ON "CajaConexion"("administracionId");

-- CreateIndex
CREATE INDEX "EquipoCaja_cajaId_idx" ON "EquipoCaja"("cajaId");

-- CreateIndex
CREATE INDEX "Enlace_desdeTipo_desdeId_idx" ON "Enlace"("desdeTipo", "desdeId");

-- CreateIndex
CREATE INDEX "Enlace_hastaTipo_hastaId_idx" ON "Enlace"("hastaTipo", "hastaId");

-- CreateIndex
CREATE INDEX "Enlace_administracionId_idx" ON "Enlace"("administracionId");

-- AddForeignKey
ALTER TABLE "PuntoInstalacion" ADD CONSTRAINT "PuntoInstalacion_administracionId_fkey" FOREIGN KEY ("administracionId") REFERENCES "Administracion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CamaraInstalada" ADD CONSTRAINT "CamaraInstalada_puntoId_fkey" FOREIGN KEY ("puntoId") REFERENCES "PuntoInstalacion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CamaraInstalada" ADD CONSTRAINT "CamaraInstalada_administracionId_fkey" FOREIGN KEY ("administracionId") REFERENCES "Administracion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CamaraInstalada" ADD CONSTRAINT "CamaraInstalada_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CajaConexion" ADD CONSTRAINT "CajaConexion_puntoId_fkey" FOREIGN KEY ("puntoId") REFERENCES "PuntoInstalacion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CajaConexion" ADD CONSTRAINT "CajaConexion_administracionId_fkey" FOREIGN KEY ("administracionId") REFERENCES "Administracion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipoCaja" ADD CONSTRAINT "EquipoCaja_cajaId_fkey" FOREIGN KEY ("cajaId") REFERENCES "CajaConexion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enlace" ADD CONSTRAINT "Enlace_administracionId_fkey" FOREIGN KEY ("administracionId") REFERENCES "Administracion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

