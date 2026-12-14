# Tareas

## 1. Tomar con peso y cliente pegado (hecha el 14/12)
- [x] 1.1 Tabla `ClienteTomado` y migración
- [x] 1.2 Reglas puras y pruebas (`lib/casos-cliente-reglas.ts`)
- [x] 1.3 Tomar, repartir lo nuevo, soltar y liberar (`lib/casos-cliente.ts`)
- [x] 1.4 `tomarGestion`, `pasarGestion` y `ackAlarms` respetan al dueño
- [x] 1.5 La consola: dueño en cada fila, filtros «Míos» y «Sin dueño», bloqueo de lo ajeno, aviso a los demás, sin sonido para lo ajeno
- [x] 1.6 Desplegar, crear la tabla y medir
- [ ] 1.7 Probar con dos sesiones reales (no se pudo desde una sesión de Claude)

## 2. Estados del operador y colas (hecha el 14/12, salvo 2.4)
- [x] 2.1 Estado disponible / en pausa (con motivo) / desconectado, con latido desde todo el panel (`OperadorEstado`)
- [x] 2.2 Al pausarse o desconectarse, lo suyo vuelve a la cola general y los demás reciben el aviso
- [x] 2.3 La consola: barra de estado y compañeros, filtros «Míos», «Sin dueño» y «De otros», aviso rojo sin nadie disponible
- [x] 2.5 Pausa con tope (15 min, `CASOS_PAUSA_MAX_MIN`) y aviso a los administradores; los administradores entran sin recibir
- [ ] 2.4 Lo mismo en la bandeja de eventos y en la alerta global
- [ ] 2.6 Probar con dos sesiones reales

## 3. Reparto automático y red de seguridad
- [ ] 3.1 Proceso de reparto al guardarse la detección
- [ ] 3.2 Reofrecer lo que nadie abre y escalar lo que envejece
- [ ] 3.3 Aviso al supervisor si no queda nadie disponible

## 4. Tablero de supervisor y métricas
- [ ] 4.1 Tablero en vivo y reasignación
- [ ] 4.2 Tiempos hasta tomar y hasta resolver, por operador y por cliente

## 5. Verificación
- [ ] 5.1 Medir en producción, etapa por etapa, que ningún evento queda sin dueño más de lo configurado
