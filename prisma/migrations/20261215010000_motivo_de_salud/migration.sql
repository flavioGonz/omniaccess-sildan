-- Por qué no contestó un equipo en cada muestra de salud (15/12): conexión, credenciales o estado.
-- Una columna que admite vacío: no reescribe la tabla ni toca las muestras que ya están.
ALTER TABLE "DeviceHealthSample" ADD COLUMN "motivo" TEXT;
