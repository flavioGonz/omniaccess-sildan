-- Número de inventario de cada equipo y el resultado del censo del parque (3/12).
ALTER TABLE "Device" ADD COLUMN "numero" INTEGER,
ADD COLUMN "claveEstado" TEXT,
ADD COLUMN "claveVista" TIMESTAMP(3),
ADD COLUMN "censo" JSONB;

CREATE UNIQUE INDEX "Device_numero_key" ON "Device"("numero");
