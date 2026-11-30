-- La correccion en sombra guarda lo que leyo OmniVision en la misma foto: la relectura se borra a
-- los dias y el veredicto tiene que poder explicarse despues.
ALTER TABLE "CorreccionSombra" ADD COLUMN "omniEstado" TEXT;
ALTER TABLE "CorreccionSombra" ADD COLUMN "omniPlate" TEXT;
ALTER TABLE "CorreccionSombra" ADD COLUMN "omniConfianza" DOUBLE PRECISION;
