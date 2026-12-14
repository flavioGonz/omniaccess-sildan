# Design

## Context

La motivación está en proposal.md (Why) y los requisitos en las tres specs de `infraestructura-cctv/`.

Estado actual del código que condiciona el enfoque:

- **Infraestructura** (cambio `mapa-infraestructura-cctv`, desplegado en el lab): tablas `PuntoInstalacion`, `CamaraInstalada`, `CajaConexion`, `EquipoCaja` (con `cantidad`) y `Enlace` (extremos polimórficos `caja|camara|punto`). Hay acciones chicas en `app/actions/infraestructura.ts`, el hook `useInfraestructura`, `lib/infraestructura.ts` con `recorrido()` (BFS hasta la cabecera) y `metrosTramo()`, y los cajones `DrawerPunto` y `SeccionCaja`/`DrawerCaja`, armados como formularios.
- **Estado en vivo:** `DeviceHealthSample { deviceId, ts, reachable, latencyMs }`, una muestra por minuto que escribe `lib/device-health.ts`.
- **Consumo:** `/api/cctv-flow` lee go2rtc `/api/streams` y empareja cada flujo con su equipo por el nombre del flujo (`nvrch-<deviceId>-<canal>` y el de cámara). Da los bytes acumulados que entraron, y `CctvFlow.tsx` saca el caudal por diferencia entre dos refrescos. Un flujo sin espectadores ni motor que lo use no está abierto y no tiene bytes.
- **Interfaz:** ya están `framer-motion`, `Cajon` (Radix, admite `modal={false}`), los tokens de estado `bien/aviso/mal/quieto` y la regla de diseño de un solo azul de acción. La skill de diseño del proyecto manda: los tonos son estado, no decoración.
- **Nombres:** `TopologyNode` y `/api/topology` son del diagrama lógico de Consumo CCTV. Lo nuevo se llama `topologia` y vive bajo `/api/infraestructura/` para no confundirse.

## Goals / Non-Goals

**Goals:**

- Que editar un poste o una caja se sienta como tocar el objeto, no como llenar un formulario.
- Que cada boca tenga una sola verdad en la base: una cámara, un extremo de tramo o un patch.
- Que el árbol y sus mediciones salgan de lógica pura y probada (`lib/topologia.ts`), no de la pantalla.
- Que la ilustración sea liviana: SVG en línea, sin imágenes ni librerías nuevas.

**Non-Goals:**

- Un editor de diagramas libre: el árbol no se acomoda a mano.
- Mediciones que no sean video de cámaras, o que requieran hablar con los switches.
- Rehacer el mapa (`BarrioMap`): sólo cambian los cajones que abre y una entrada de menú.

## Decisions

### 1. Bocas: una tabla de ocupación, no columnas en el equipo

```
EquipoCaja   + puertosRj45 Int @default(0) · puertosFibra Int @default(0)
PuertoEquipo id · equipoId → EquipoCaja (Cascade) · clase ("rj45"|"fibra") · numero Int
             · camaraId String? @unique → CamaraInstalada (SetNull)
             · enlaceId String? · enlaceLado ("desde"|"hasta")?     @@unique([enlaceId, enlaceLado])
             · patchId  String? → PuertoEquipo (SetNull)            (la otra boca del patch)
             · uplink Boolean @default(false) · nota String?
             @@unique([equipoId, clase, numero])
```

- Una fila existe sólo para la boca que tiene algo. Una boca libre es la ausencia de fila, así el switch de 24 vacío no pesa nada.
- `camaraId @unique` y `@@unique([enlaceId, enlaceLado])` hacen que la base impida que una cámara o un extremo de tramo esté en dos bocas.
- El patch se guarda en las dos filas, cada una apuntando a la otra, y la acción las escribe y las borra juntas en una transacción. Elegí esto en vez de una tabla `Patch` aparte porque así «¿qué hay en esta boca?» es una sola lectura.
- Que en una boca haya una sola cosa a la vez (cámara, tramo o patch) lo valida la acción y lo cubre un test.
- Para borrar un tramo no alcanza la clave foránea, porque los extremos son polimórficos: la acción que borra el tramo libera sus bocas en la misma transacción (patrón `borrarEnlacesDe`).

**Separar unidades:** una migración de datos idempotente convierte cada `EquipoCaja` de tipo switch o media converter con `cantidad > 1` en N filas de cantidad 1. A partir de ahí la acción rechaza cantidad mayor a 1 para esos tipos. Los media converters nuevos nacen con 1 boca de fibra y 1 RJ45.

### 2. Árbol: lógica pura en `lib/topologia.ts`

`armarTopologia(datos, salud, consumo)` → `{ administraciones: Arbol[], sueltos }`:

1. Arma un grafo de nodos `caja:`, `equipo:`, `boca:`, `camara:` y `punto:`. Las aristas son los tramos (de la boca o de la caja de un extremo a la del otro), los patches (boca↔boca), «equipo contiene boca», «caja contiene equipo», y el montaje (cámara↔punto, caja↔punto, como en `recorrido()`).
2. Hace un BFS desde cada caja cabecera, con un único árbol de expansión. Cada nodo cuelga del camino más corto y aparece una sola vez. Lo que no se alcanza va a «sueltos».
3. Hace un recorrido post-orden para sumar por nodo: cámaras en línea, caídas y sin dato; bits por segundo medidos; cuántas cámaras quedaron sin medir; y la menor cantidad de metros y saltos hasta la raíz.
4. **Corte probable:** un nodo cuyas cámaras con dato están todas caídas (con al menos 2, para no señalar una caja por una sola cámara), y cuyo padre NO cumple lo mismo. Así se señala el más alto y no toda la rama.

Es puro y sin I/O, y se prueba con árboles de ejemplo: fibra cortada, una cámara caída, ciclo y sin cabecera.

### 3. Datos en vivo: una ruta, y el caudal en el navegador

`GET /api/infraestructura/topologia` devuelve la infraestructura (con las bocas) más:

- **salud:** por `deviceId` de las cámaras instaladas, la última muestra de los últimos 3 minutos. Es una sola consulta `DISTINCT ON (deviceId)`.
- **flujos:** por `deviceId`, los bytes acumulados que entraron según go2rtc, leídos con la misma función que `/api/cctv-flow`. Esa función sale a `lib/flujos-go2rtc.ts` para no duplicarla.

La página refresca cada 15 s y saca el caudal por diferencia, como `CctvFlow.tsx`. Elegí calcularlo en el navegador y no en el servidor porque es lo que ya hace Consumo CCTV, no guarda estado en el proceso y dos pestañas abiertas no se pisan. Las cámaras sin flujo abierto cuentan como «sin medir»; la topología no abre flujos para medir, porque abrirlos cargaría la red que se quiere observar.

Privacidad: la respuesta no lleva URLs ni direcciones de los equipos, igual que `/api/cctv-flow`.

### 4. Ilustraciones: componentes SVG propios, animados con CSS

```
src/components/mapa/infraestructura/ilustraciones/
  IlustracionPoste.tsx   poste o columna (silueta), cámaras tipo bala o domo a su altura, caja montada, estado por cámara
  VistaAerea.tsx         disco con norte y un cono por cámara: girar (cuerpo), abrir (bordes), alargar (punta); flechas del teclado
  Gabinete.tsx           caja abierta metálica (gris con brillo) o plástica (blanca), con riel y los equipos apilados
  SwitchUnifi.tsx        frente de switch: bocas RJ45 en dos filas, SFP aparte, número, estado, uplink (^), cables de patch
  MediaConverter.tsx     caja chica con SC de fibra y RJ45, LEDs de enlace
```

- **Sin librerías nuevas.** El arrastre usa pointer events con `setPointerCapture`. La geometría del cono reutiliza la de `CapaPuntos` (fov, alcance) y la cuenta de ángulo es la misma de `lib/mapa-geo`.
- **Animación con CSS** (`@keyframes` para el tráfico en `stroke-dashoffset` y el pulso del estado) dentro de `@media (prefers-reduced-motion: no-preference)`. La entrada del cajón usa la curva `CURVA_SUAVE` de `ui/entrada`. Descarté framer-motion para el tráfico: en un switch de 24 bocas serían 24 animaciones JS por cuadro.
- **Colores por estado** con los tokens de siempre: `bien` = cámara en línea; `mal` = caída; `quieto` = libre o sin dato; `--accion` = lo elegido. Uplink y fibra se distinguen por FORMA (la flecha ^ y la jaula SFP o la boca SC), no por color, siguiendo la regla de que el color es estado. La paleta de UniFi (amarillo FE, verde GbE) no se copia: no se sabe la velocidad de cada boca, y pintarla sería inventar un dato.
- **Accesibilidad:** cada boca y cada cono es un elemento con foco, `role` y nombre («Boca 3: cámara 41, en línea»). Todo lo que se hace arrastrando también se puede hacer con el teclado o tocando.

### 5. Asignar bocas: arrastrar, o tocar y elegir

En el cajón de la caja, al lado del gabinete, hay una lista de «Para conectar»: las cámaras de ese poste y de los postes vecinos que todavía no tienen boca, y los extremos de tramo que llegan a la caja sin boca. Se arrastran sobre una boca, con HTML5 drag de un `data-*` al SVG. Tocar una boca abre un popover chico con «Cámara…», «Tramo…», «Patch a…», «Uplink» y «Liberar». Las acciones nuevas (`conectarBoca`, `liberarBoca`, `patch`, `marcarUplink`, `separarUnidades`) se registran en `permisos-acciones.ts` con `mapa.infraestructura`.

### 6. Deshacer

Cada cambio de los cajones guarda el estado anterior del elemento que tocó: el rumbo, el fov y el alcance anteriores, o la ocupación anterior de la boca. El aviso de éxito ofrece «Deshacer» durante 6 s, y deshacer llama a la acción inversa. No es un historial: es sólo el último cambio, que es el que se equivoca al arrastrar.

### 7. Sección Topología y permisos

- **Menú:** hoja nueva en Video, `{ id: "video-topologia", rotulo: "Topología", href: "/admin/topologia" }`, con la misma condición que las otras hojas de video.
- **Página** `/admin/topologia`: una pestaña por administración (más «Sin conexión»). Muestra el árbol vertical como el de UniFi: la raíz arriba, las curvas de conexión en SVG y una tarjeta por nodo. La tarjeta de un switch lleva su tira de bocas (`SwitchUnifi` en tamaño chico). El árbol se puede plegar por nodo y acercar o alejar con la rueda.
- **Permiso `topologia`** (nivel ver), en la sección «Infraestructura de cámaras» que ya existe. Como Configurar arrastra Ver, quien tiene `mapa.infraestructura` lo tiene. Se agrega a las plantillas de supervisor y de monitoreo, y no a garita. Se registra en `permisos.ts` (con la ruta `/admin/topologia`), en `permisos-api.ts` (`/api/infraestructura/topologia`, que el servidor vuelve a chequear) y en los tests.

## Risks / Trade-offs

- [Cargar las bocas a mano es trabajo y queda viejo si alguien cambia un cable en el campo] → La carga es arrastrar y soltar. La ficha de la cámara muestra su boca, así el técnico la corrige en el lugar. Mantenerlo al día no se puede automatizar porque los switches no son gestionables, y eso ya está dicho en Out of scope.
- [El caudal sólo existe para flujos abiertos] → Se muestra «N sin medir» en lugar de un total engañoso. No se abren flujos para medir.
- [Corte probable con pocas cámaras da falsos positivos] → Hacen falta al menos 2 cámaras con dato y todas caídas. Una sola caída es sólo esa cámara.
- [SVG con muchas bocas animadas en árboles grandes] → El árbol dibuja los switches en tamaño chico y sin animación de tráfico. La animación va sólo en el cajón abierto.
- [La separación de unidades cambia filas existentes] → En el lab hay 1 caja. La migración es idempotente, imprime conteos y no borra nada que no recree.

## Migration Plan

1. Migración Prisma: sólo agrega columnas con default y la tabla `PuertoEquipo`.
2. Script `scripts/separar-equipos.js` (idempotente, imprime conteos): separa los switches y media converters con cantidad mayor a 1 y pone las bocas por defecto a los media converters.
3. Despliegue en el lab (`omniaccess-web`), con build en segundo plano.
4. Rollback: revertir el código. Las columnas y la tabla nuevas quedan sin uso y no rompen nada.

Todo en el lab. San Nicolás producción no se toca.

## Open Questions

- La forma exacta de las cámaras en la ilustración (bala o domo): se toma de `Device.deviceModel` cuando lo dice, y si no, bala. Se puede afinar después sin cambiar nada más.
