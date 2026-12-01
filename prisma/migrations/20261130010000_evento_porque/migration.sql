-- El porque de la decision de acceso (30/11, motor-unico-decision-lpr): una columna que admite nulo,
-- sin valor por defecto ni relleno hacia atras. En Postgres es un cambio de catalogo: no reescribe la tabla.
ALTER TABLE "AccessEvent" ADD COLUMN "porque" JSONB;
