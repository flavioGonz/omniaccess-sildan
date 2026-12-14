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

## 3. Reparto automático y red de seguridad (hecha el 14/12; el reparto y el Telegram vienen apagados)
- [x] 3.1 El reparto corre en el vigía cada 10 s, haya o no una consola abierta (`lib-colas.js`)
- [x] 3.2 Lo de un cliente tomado va a quien lo tiene; lo de quien se desconectó vuelve a la cola (también sin consolas abiertas)
- [x] 3.3 Reparto automático por cliente al disponible con menos carga (`CASOS_REPARTO=auto`, apagado de fábrica)
- [x] 3.4 Reofrecer lo asignado que nadie abrió (`CASOS_REOFRECER_SEG`, 60 s) y acuse de «lo vi» desde la consola
- [x] 3.5 Avisar lo que tiene alguien en la imagen y espera sin dueño entre 3 y 60 min (`CASOS_ESCALAR_MIN`): en pantalla y por Telegram, apagado de fábrica (`CASOS_ESCALAR`)
- [x] 3.6 Interruptores para administradores en la consola
- [ ] 3.7 Prender el reparto con operadores reales y medir

## 4. Tablero de supervisor y métricas
- [ ] 4.1 Tablero en vivo y reasignación
- [ ] 4.2 Tiempos hasta tomar y hasta resolver, por operador y por cliente

## 5. Verificación
- [ ] 5.1 Medir en producción, etapa por etapa, que ningún evento queda sin dueño más de lo configurado
