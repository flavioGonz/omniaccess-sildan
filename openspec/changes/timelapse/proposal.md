# Proposal

## Why

Hoy OmniAccess muestra el instante (el vivo, el evento, el clip de unos segundos), pero no puede
contar lo que pasó en un lugar a lo largo de un día, una semana o una obra entera. Un timelapse lo
cuenta en un minuto, y es algo que se le entrega al cliente: tiene que impresionar, con la misma
marca, intro y cuidado que ya tienen los clips de los eventos.

Tiene que servir con cualquier marca y por cualquier vía (directa, P2P de Dahua, ISUP de Hikvision),
y no puede quedar con agujeros cada vez que se corta la conexión con un sitio: lo que faltó se
recupera después, del disco del grabador o de la micro SD de la cámara.

## What Changes

- **Sección nueva «Timelapse»** en el panel. Un timelapse tiene nombre, una o varias cámaras
  (equipos o canales de grabador), cada cuánto saca foto, en qué horas y días, y hasta cuándo.
- **OmniAccess saca las fotos.** Cada foto se pide por la vía que tenga ese equipo: su dirección, el
  registro P2P de Dahua o el túnel ISUP de Hikvision. Se guarda la de alta calidad, con su instante.
- **Recupera lo que faltó.** Cuando una foto no se pudo sacar (sitio sin conexión, equipo caído), el
  hueco queda anotado y se rellena solo cuando el equipo vuelve: primero con una foto que el equipo
  haya guardado en su disco o SD cerca de ese instante; si no hay, con el cuadro de su grabación en
  ese instante. Cada foto dice de dónde salió.
- **Captura programada en el equipo, opcional y con permiso.** Por cámara, se puede pedir que
  OmniAccess le active al equipo la captura periódica en su disco o SD. Es un cambio en la
  configuración de un equipo de un cliente: se hace sólo con una confirmación explícita, cámara por
  cámara, y se puede deshacer.
- **Arma el video.** De una cámara, o de varias con el mismo reloj en tres disposiciones: mosaico
  sincronizado, recorrido cámara por cámara, y una principal con las demás en miniatura. Con la
  apertura y el cierre de la marca, fecha y hora en pantalla, nombre de cada cámara y transiciones.
  Se arma solo cada día y también a pedido, para el rango que se elija.
- **Se ve qué está haciendo.** Por timelapse y por cámara: cuántas fotos tiene, cuántas faltan,
  cuántas se recuperaron y de dónde, la próxima foto, lo que ocupa, y por qué una cámara no está
  dando foto.
- **Cuida el espacio y el servidor.** Un tope de espacio para las fotos, con lo más viejo que se va
  primero (los videos ya armados quedan). Los videos se arman de a uno y con prioridad baja: recibir
  eventos va siempre primero.
- **Roles y permisos.** Ver timelapses, crearlos y editarlos, y activar la captura en un equipo son
  tres permisos distintos.

No hay cambios **BREAKING**.

Procesos PM2: uno nuevo, `timelapse-worker` (se agrega a `ecosystem.config.json`), y `omniaccess-web`
(se recompila con `scripts/compilar-sin-corte.sh`). No se tocan `omniaccess-webhooks`,
`dahua-registro` ni `hik-registro` salvo en la etapa de «fotos guardadas en el equipo», que les agrega
una consulta nueva y pide reiniciarlos (el de Dahua corta el P2P unos segundos).
Páginas a verificar: `/admin/timelapse`, la ficha de un timelapse y `/login`.

## Capabilities

### New Capabilities

- `timelapse-captura`: programar y sacar las fotos de un timelapse por cualquier vía, saber qué
  faltó y recuperarlo del almacenamiento del equipo, y cuidar el espacio que ocupan.
- `timelapse-video`: armar el video de una o varias cámaras con la marca, cada día y a pedido, y
  entregarlo.

### Modified Capabilities

Ninguna. `openspec/specs/` está vacío.

## Impact

- **Datos**: tablas nuevas para los timelapses, sus fotos (una fila por foto: cámara, instante,
  origen, tamaño) y sus videos. Migración con `prisma migrate deploy`.
- **Almacenamiento**: fotos y videos en MinIO (cubo propio). Antes de empezar se agranda el disco del
  contenedor: hoy tiene 32 GB libres de 64, y el almacenamiento del nodo tiene 1,6 TB libres.
- **Servidor**: sacar fotos es liviano. Armar un video usa CPU: 4 núcleos sin placa de video, así que
  va de a uno, con prioridad baja y de madrugada los diarios.
- **Equipos de clientes**: por defecto no se les cambia nada. La captura en el equipo es opcional.
- **Drivers**: el documento PDF de Dahua y el de Hikvision ganan una sección de timelapse.

## Out of scope

- Video continuo acelerado sacado entero de la grabación (un timelapse es de fotos espaciadas).
- Detección o análisis sobre las fotos (OmniVision no interviene).
- Envío automático del video por WhatsApp o correo: se descarga y se comparte a mano, como los clips.
- Edición del video (música, títulos libres, recortes) más allá de las disposiciones y la marca.
- Otras instancias: el cambio se hace en la rama `sst`.
