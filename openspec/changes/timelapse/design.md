# Design

## Context

Ver `proposal.md` para el porqué. Lo que el código ya tiene y este diseño usa (leído en la rama `sst`):

- **Foto de ahora, por cualquier vía**: `/api/snapshot/[deviceId]` resuelve dirección, grabador,
  registro P2P de Dahua e ISUP de Hikvision, con go2rtc como último recurso.
- **Cuadro de un instante pasado, desde la grabación del equipo**: `captureViaRegistro` (Dahua por
  P2P), `GET /foto?instante=` de `hik-registro` (ISUP) y el corte por dirección de `lib/clip-nvr`.
  Es lo que ya usa la foto de un evento cuando el vivo no llega.
- **Capturas con reloj**: `capturas-programadas` (openspec `capturas-programadas-entrenamiento`): un
  proceso suelto marca el paso y llama a una ruta interna «vuelta» con `x-tracking-token`; las reglas
  viven en una librería sin base de datos, con pruebas.
- **Marca en video**: `lib/clip-editado` (apertura en negro con el logo, marca de agua, cierre) y
  `lib/intro-clip`, todo con ffmpeg y la tipografía del panel.
- **Almacenamiento**: MinIO en el mismo contenedor (`lib/s3`).

Restricciones medidas el 11/12/2026 en SST: 4 núcleos sin placa de video; cada compilación de la web
deja la carga en 10–18 y reinicia `omniaccess-web`; el contenedor tiene 32 GB libres de 64; el
almacenamiento `local-lvm` del nodo tiene 1.656 GB libres. Los operadores miran por internet.

Lo que NO está medido y este diseño no da por hecho: que un equipo Dahua o Hikvision devuelva por P2P
o ISUP la lista de fotos que guardó en su disco o SD, ni cómo se le activa la captura periódica por
esas vías. Por eso es una etapa aparte (ver Decisiones, 5).

## Goals / Non-Goals

**Goals:**
- Que el timelapse no dependa de la marca ni de la vía: una sola forma de pedir «la foto de ahora» y
  «la foto del instante T».
- Que un corte no deje agujeros: lo que faltó se recupera solo.
- Que armar un video no frene la recepción de eventos ni se pierda con un despliegue.
- Que el resultado se vea de la casa: misma apertura, marca y transiciones que los clips.

**Non-Goals:**
- Tiempo real: una foto puede sacarse unos segundos después de su instante.
- Codificar con placa de video (no hay).
- Un editor de video.

## Decisions

### 1. Dos preguntas, una interfaz: «foto de ahora» y «foto del instante»
Una librería `lib/timelapse-fotos` con `fotoAhora(camara)` y `fotoDelInstante(camara, ms)`, que
envuelven lo que ya existe y devuelven `{ jpeg, origen, via } | { falta, motivo }`. El timelapse no
conoce marcas. Agregar una marca es enseñarle esas dos funciones.
*Alternativa descartada*: que el worker hable con cada registro. Repetiría la elección de vía que ya
hace `/api/snapshot`, que es justo donde se esconden las diferencias.

### 2. Los instantes son una grilla fija; cada foto es una fila
Los instantes de un timelapse salen de su intervalo sobre el reloj (múltiplos del intervalo desde la
medianoche de Montevideo), no de «la última foto + intervalo». Así varias cámaras comparten instantes
(se pueden sincronizar) y un hueco es simplemente un instante sin fila. Tabla `TimelapseFoto`
(timelapse, cámara, instante, origen `vivo|equipo|grabacion`, estado `ok|hueco|irrecuperable`,
motivo, clave del objeto, bytes), única por (timelapse, cámara, instante).
*Alternativa descartada*: listar el cubo de MinIO para saber qué hay. No distingue «faltó» de «no
tocaba» y no guarda el motivo.

### 3. Un proceso propio, liviano: `timelapse-worker`
Marca el paso (cada 20 s) y llama a `/api/timelapse/vuelta` con `x-tracking-token`. La vuelta saca las
fotos que tocan (en paralelo acotado: 4 a la vez, 15 s de tope cada una) y recupera huecos (ver 4).
Es idempotente: una vuelta repetida no duplica fotos (la clave única lo impide).
*Por qué no en `dispatch-worker` o `vision-worker`*: se reinician por otros motivos y tienen su carga;
un timelapse que pierde fotos cada vez que se toca otra cosa no sirve.

### 4. Recuperar huecos: de a poco, primero lo barato
Por equipo que volvió: hasta 6 huecos por vuelta, del más nuevo al más viejo (el día de hoy primero:
es el que entra en el video de esta noche). Orden: foto guardada en el equipo a ±medio intervalo (si
la etapa 3 está hecha y el equipo la tiene) → cuadro de la grabación → `irrecuperable` con el motivo
que dio el equipo. Un hueco se reintenta con espera creciente y se da por irrecuperable a los 7 días
o cuando el equipo dice que no tiene ese momento.
*Riesgo conocido*: una cámara que graba por evento no tiene el instante pedido (ya pasó con el clip).
Ahí la respuesta honesta es `irrecuperable: el equipo no grabó ese momento`.

### 5. Etapas, porque una parte no está medida
- **Etapa 1 — captura y video de una cámara.** Fotos en vivo por las tres vías, huecos anotados,
  recuperación desde la grabación, video de una cámara con marca, sección del panel, permisos.
- **Etapa 2 — multicámara.** Mosaico, recorrido y principal con miniaturas; video diario automático.
- **Etapa 3 — fotos guardadas en el equipo.** Primero se MIDE contra un Dahua y un Hikvision reales
  (lista de fotos por P2P, por ISUP y por dirección; cómo se activa la captura periódica). Recién con
  eso se construye la búsqueda y el botón de activar. Si una vía no lo permite, queda escrito en el
  documento del driver y esa vía sigue con la grabación.
Cada etapa se despliega y se mide antes de empezar la siguiente.

### 6. El video lo arma el worker, no la web
La web arma el **plan** (qué fotos en qué orden, disposición, textos, duración) en una librería con
pruebas; el worker pide el siguiente trabajo, baja las fotos a un directorio temporal, corre ffmpeg con
`nice -n 15` y de a uno, sube el MP4 e informa el avance. Un despliegue reinicia la web y el video
sigue armándose.
- Entrada: las fotos se escalan una vez a la medida de salida (1080p; mosaico: celdas) con `sharp`, y
  ffmpeg las toma como secuencia. Salida H.264 `yuv420p`, `+faststart`: se reproduce en cualquier lado.
- Fluidez: con pocas fotos por segundo de video, un fundido corto entre fotos consecutivas en vez de
  saltos (lo que hace que «impresione»); con muchas, directo.
- Reloj en pantalla y nombre de cámara con `drawtext` y la tipografía del panel; apertura, marca de
  agua y cierre reutilizando `lib/clip-editado`.
- Los diarios se encolan a las 02:30 de Montevideo, después de un último intento de recuperar los
  huecos del día.
*Alternativa descartada*: armar en la ruta de la web. Un video de varios minutos moriría en cada
despliegue, y hoy hubo once.

### 7. Espacio
Cubo `timelapse` en MinIO: `fotos/<timelapse>/<cámara>/<AAAA-MM-DD>/<HHMMSS>.jpg` y `videos/…`.
Ajuste `TIMELAPSE_TOPE_GB` (por defecto 150 después de agrandar el disco). Una pasada por hora borra
las fotos más viejas que ya están en un video hasta volver bajo el tope; si no hay qué borrar, los
timelapses se frenan y la sección lo dice. Las fotos se guardan como llegan (sin recomprimir): son
el original del que se puede rehacer cualquier video.
Antes de la etapa 1: `pct resize 106 rootfs +200G` en el nodo (en caliente; hay 1.656 GB libres en
`local-lvm`). Es un cambio en Proxmox: se hace con el sí de Mauricio, que ya eligió agrandar.

### 8. Permisos
`timelapse.ver`, `timelapse.editar`, `timelapse.equipos` (activar la captura en un equipo). Rutas con
`getSession` + `permisosDeSesion` y su entrada en `lib/permisos-api`. Fotos y videos se sirven por
ruta con sesión, nunca con enlace público.

## Risks / Trade-offs

- **CPU al armar videos** → de a uno, prioridad baja, diarios de madrugada; un mosaico de un día
  entero se mide en la etapa 2 antes de ofrecerlo sin límite de cámaras.
- **Ancho de banda del sitio**: una foto de alta calidad por P2P cada pocos minutos por cámara suma al
  tráfico de un sitio que ya manda video → intervalo mínimo de 1 minuto y aviso al elegir muchos
  canales del mismo equipo. La recuperación va de a poco (decisión 4).
- **Cámaras que graban por evento** → huecos irrecuperables; se muestran como tales.
- **Hora del equipo distinta a la del servidor** → el cuadro «del instante» sale corrido; se usa la
  hora que el registro ya lee del equipo para corregir, y la foto guarda el instante pedido.
- **Disco del nodo**: el almacenamiento `local` de pve02 está al 94 % (1 GB libre). No lo usa este
  cambio, pero conviene mirarlo antes de agrandar nada.
- **Etapa 3 puede no ser posible por alguna vía** → queda dicho en el documento del driver.
