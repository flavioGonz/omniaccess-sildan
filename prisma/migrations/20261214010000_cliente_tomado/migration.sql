-- Colas de operadores, etapa 1 (14/12/2026): el cliente que un operador tiene tomado.
CREATE TABLE IF NOT EXISTS "ClienteTomado" (
  "clienteId" TEXT PRIMARY KEY,
  "operador"  TEXT NOT NULL,
  "desde"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actividad" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
