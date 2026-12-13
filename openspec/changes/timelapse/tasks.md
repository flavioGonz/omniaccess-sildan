# Tasks

## 1. Antes de empezar

- [x] 1.1 Agrandar el disco del contenedor 106 en pve02 (`pct resize 106 rootfs +200G`), con el sí de Mauricio, y comprobar el espacio nuevo dentro del contenedor
- [ ] 1.2 Crear el cubo `timelapse` en MinIO y el ajuste `TIMELAPSE_TOPE_GB`

## 2. Datos y reglas (etapa 1)

- [x] 2.1 Modelos `Timelapse`, `TimelapseFoto` (única por timelapse, cámara e instante) y `TimelapseVideo` en `prisma/schema.prisma`, con su migración
- [ ] 2.2 `src/lib/timelapse.ts` sin base de datos: la grilla de instantes (intervalo, horario, días, zona de Montevideo), qué toca ahora, qué huecos reintentar y cuándo darlos por irrecuperables
- [ ] 2.3 Pruebas de esas reglas en `tests/` (grilla que cruza la medianoche, horario partido, pausa, espera creciente)
- [ ] 2.4 Permisos `timelapse.ver`, `timelapse.editar`, `timelapse.equipos` en el catálogo de permisos y en `lib/permisos-api`

## 3. Fotos (etapa 1)

- [ ] 3.1 `src/lib/timelapse-fotos.ts`: `fotoAhora` y `fotoDelInstante` sobre lo que ya existe (dirección, registro P2P, ISUP), devolviendo origen, vía o el motivo de la falta
- [ ] 3.2 Ruta interna `/api/timelapse/vuelta` (con `x-tracking-token`): saca las fotos que tocan, anota huecos con su motivo, recupera hasta 6 huecos por equipo desde la grabación
- [x] 3.3 `timelapse-worker.js` y su entrada en `ecosystem.config.json`; `node --check`
- [ ] 3.4 Pasada de espacio: borrar las fotos más viejas ya incluidas en un video al pasar el tope; frenar y avisar si no hay qué borrar
- [ ] 3.5 Medir en SST: una cámara por dirección, una Dahua por P2P y un canal Hikvision por ISUP sacando foto cada 5 minutos durante una hora; anotar tamaño, demora y fallas

## 4. Video de una cámara (etapa 1)

- [ ] 4.1 `src/lib/timelapse-plan.ts`: el plan de un video (fotos en orden, duración, fundido entre fotos, textos) con pruebas
- [ ] 4.2 El worker arma el video del plan con ffmpeg (prioridad baja, de a uno), con la apertura, la marca de agua y el cierre de `lib/clip-editado`, reloj y nombre en pantalla, e informa el avance
- [ ] 4.3 Rutas para pedir un video, ver la cola y su avance, ver, descargar y borrar; todas con sesión y permiso
- [ ] 4.4 Medir cuánto tarda y cuánto carga armar el video de un día de una cámara

## 5. Panel (etapa 1)

- [x] 5.1 Página `/admin/timelapse`: lista de timelapses con su estado, en la tabla del sistema, y entrada en el menú de Intrusión
- [x] 5.2 Cajón para crear y editar (cámaras, intervalo, horario, días, fin, video diario)
- [ ] 5.3 Ficha de un timelapse: por cámara, fotos, huecos, recuperadas y de dónde, próxima foto, espacio y último error; tira de miniaturas del día; lista de videos con su avance
- [x] 5.4 Estados de carga con el isotipo y esqueleto, sin píldoras; transiciones animadas
- [ ] 5.5 Revisar con los subagentes `oa-permisos`, `oa-verdad` y `oa-diseno`

## 6. Multicámara y diario (etapa 2)

- [ ] 6.1 Plan y armado del mosaico sincronizado (última foto conocida y marca «sin imagen nueva» cuando a una cámara le falta el instante)
- [ ] 6.2 Recorrido cámara por cámara con transición y nombre
- [ ] 6.3 Principal con miniaturas, con la principal rotando
- [ ] 6.4 Video diario automático a las 02:30, después del último intento de recuperar los huecos del día; aviso de «hay fotos nuevas de este día» y volver a armar
- [ ] 6.5 Medir el mosaico de 4 y de 9 cámaras de un día entero y fijar el máximo de cámaras con eso

## 7. Fotos guardadas en el equipo (etapa 3)

- [ ] 7.1 Medir contra un Dahua real: lista de fotos guardadas por dirección y por P2P, y cómo se activa la captura periódica
- [ ] 7.2 Medir contra un Hikvision real: lo mismo por dirección y por ISUP
- [ ] 7.3 Escribir el resultado en `scripts/LEEME-dahua-tarjeta.md` y `scripts/hik-isup/LEEME.md`, y decidir con Mauricio qué vías se construyen
- [ ] 7.4 Buscar la foto guardada cerca del instante antes de ir a la grabación, en las vías que lo permitan
- [ ] 7.5 Botón «Activar la captura en el equipo» por cámara, con confirmación, permiso `timelapse.equipos`, registro de quién y cuándo, y cómo deshacerlo
- [ ] 7.6 Actualizar los PDF de los drivers Dahua y Hikvision (`scripts/docs-drivers/anexos.sh`, páginas y fecha en el catálogo)

## 8. Verificación de cada etapa

- [ ] 8.1 `npm run typecheck`, `npm run lint`, `npm run test:libs`, `node --check timelapse-worker.js`
- [ ] 8.2 Desplegar con `scripts/compilar-sin-corte.sh` hasta `BUILD_OK`; `pm2 start ecosystem.config.json --only timelapse-worker` y `pm2 save`
- [ ] 8.3 `/login` y `/admin/timelapse` en 200; todos los procesos en línea; siguen entrando eventos (filas de `Detection` de los últimos diez minutos)
- [ ] 8.4 Un timelapse real corriendo una hora: fotos por las tres vías, un corte provocado apagando el timelapse o esperando uno real, huecos recuperados, y el video de una cámara abierto y mirado


## Avance (12/12/2026)

Primera entrega de la etapa 1, desplegada en SST: característica `FUNC_TIMELAPSE` (apagada de fábrica), entrada
«Timelapse» en el menú Video, modelos `Timelapse` y `TimelapseFoto` (el de video queda para cuando se arme),
reglas en `lib-timelapse.js`, el proceso `timelapse-worker.js` y la página con lista, cajón y detalle por día.

Distinto de lo diseñado, a propósito y por ahora:
- La foto sale SIEMPRE del vivo de go2rtc (`lpr_<id>_hd`, y si no, el subflujo): una sola vía que ya cubre
  dirección, P2P e ISUP. `fotoDelInstante` (recuperar huecos de la grabación) no está hecho: los huecos se anotan.
- El worker habla directo con la base y el almacén; no existe `/api/timelapse/vuelta`.
- Permisos: `timelapse` (ver) y `timelapse.editar`. `timelapse.equipos` llega con la etapa 3.
- El menú es Video, no Intrusión (Mauricio, 12/12).
- El disco NO se agrandó (1.1 sigue pendiente de su sí): el tope queda en 10 GB y al llegar deja de sacar fotos.
- No hay pasada que borre fotos viejas (3.4): al llegar al tope frena y lo dice.

## Avance (13/12/2026)

- 1.1 hecho con el sí de Mauricio: el disco del contenedor 106 pasó de 64 a 264 GB (`df` adentro: 221 GB libres).
- Video de UNA cámara y UN día (4.2 y 4.3, en parte): modelo `TimelapseVideo`, `lib-timelapse-video.js` (ffmpeg con
  `nice -n 19` y dos hilos, reloj de cada foto quemado con un ASS, todo al tamaño de la primera foto, hasta 3000 fotos),
  cola de a uno en `timelapse-worker.js`, rutas `/api/timelapse/video` (pedir, listar, borrar) y `/archivo` (ver y
  descargar, con rangos), y la lista con el avance en la pantalla.
- Falta de la tarea 4: la apertura, la marca de agua y el cierre de `lib/clip-editado`, el fundido entre fotos, elegir
  un rango que no sea un día, y medir cuánto tarda un día entero real (4.4). Sigue sin recuperarse huecos de la grabación.
