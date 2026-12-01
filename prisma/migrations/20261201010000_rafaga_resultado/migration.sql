-- En qué terminó cada ráfaga del seguimiento (1/12): la tasa de las interiores deja de contar como
-- falla la ráfaga sin ninguna chapa a la vista y la que sólo releyó un estacionado.
-- Sin valor por defecto a propósito: NULL marca las filas anteriores, que se siguen contando como antes.
ALTER TABLE "TrackingCamaraMuestra" ADD COLUMN "vacias" INTEGER;
ALTER TABLE "TrackingCamaraMuestra" ADD COLUMN "releidas" INTEGER;
ALTER TABLE "TrackingCamaraMuestra" ADD COLUMN "utiles" INTEGER;
ALTER TABLE "TrackingCamaraMuestra" ADD COLUMN "fallidas" INTEGER;
