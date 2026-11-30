-- Con que se entra a la web de un equipo desde OmniAccess, cuando no es lo de su ficha (puerto, usuario, clave).
CREATE TABLE "AccesoWebEquipo" (
    "deviceId" TEXT NOT NULL,
    "puerto" INTEGER,
    "usuario" TEXT,
    "clave" TEXT,
    "aFicha" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccesoWebEquipo_pkey" PRIMARY KEY ("deviceId")
);

ALTER TABLE "AccesoWebEquipo" ADD CONSTRAINT "AccesoWebEquipo_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;
