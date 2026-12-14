-- Colas de operadores, etapa 2 (14/12/2026): el estado de cada operador.
CREATE TABLE IF NOT EXISTS "OperadorEstado" (
  "operador"   TEXT PRIMARY KEY,
  "estado"     TEXT NOT NULL DEFAULT 'DISPONIBLE',
  "motivo"     TEXT,
  "desde"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "latido"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "caido"      BOOLEAN NOT NULL DEFAULT false,
  "avisoPausa" TIMESTAMP(3)
);
