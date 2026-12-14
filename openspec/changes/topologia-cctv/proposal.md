# Proposal

## Why

La infraestructura de CCTV ya está cargada en tablas y el mapa la dibuja (cambio `mapa-infraestructura-cctv`). Al usarla, Nico marcó tres faltas el 14/12:

- **Los cajones se editan como un formulario.** Hay campos, selects y un número para el rumbo, cuando lo que se edita es algo físico: un poste con cámaras colgadas y una caja con equipos adentro. Apuntar una cámara escribiendo grados no tiene sentido si se puede arrastrar su campo de visión.
- **La red no tiene bocas.** Hoy se sabe qué equipos hay en cada caja, pero no a qué boca de qué switch va cada cámara ni cada tramo. Sin ese dato no se puede seguir un canal de punta a punta.
- **No hay una vista de la red como red.** El mapa muestra dónde están las cosas, pero no cómo dependen unas de otras: qué cuelga de qué caja, qué se cae si se corta un tramo, cuánto video pasa por cada fibra. UniFi lo resuelve con su topología en árbol y con los switches dibujados boca por boca. Nico quiere eso para las cámaras.

## What Changes

- **Cajones ilustrados.** El cajón de un punto dibuja el poste (o la columna) con sus cámaras colgadas, cada una con su número y su estado en vivo, y la caja montada si tiene. Arriba hay una vista desde el aire donde cada cámara es un cono: se apunta arrastrando el cono, se abre o se cierra arrastrando sus bordes y se alarga arrastrando la punta. El campo de grados desaparece; queda el valor a la vista y el ajuste fino con las flechas del teclado.
- **Caja dibujada como gabinete.** El cajón de una caja la dibuja abierta, metálica o plástica según el material, con sus equipos adentro: switches con sus bocas al estilo UniFi, media converters con su boca de fibra y su boca RJ45, y fuentes. Las animaciones son SVG sobrias: el tráfico corre por los cables activos y el estado late. Respetan «reducir movimiento».
- **Bocas, una por una.** Cada switch y cada media converter tiene sus bocas RJ45 y de fibra. Cada boca puede estar libre, tener una cámara, ser el extremo de un tramo o estar unida por un patch a otra boca de la misma caja, y se puede marcar como uplink. Se asigna arrastrando una cámara o un tramo a la boca, o tocando la boca. Los switches y los media converters pasan a cargarse de a uno: la «cantidad» queda para fuentes y accesorios.
- **Sección Topología** en el menú **Video**: un árbol por administración, al estilo UniFi, que va de la caja cabecera por los tramos, las cajas y las bocas hasta cada cámara. En cada canal se mide:
  - **Estado en vivo** de cada cámara, con el lugar probable del corte cuando caen varias juntas, porque comparten tramo, caja o switch.
  - **Consumo** que pasa por cada tramo y cada switch, sumando lo que mide go2rtc de cada cámara.
  - **Metros y saltos** de cada cámara hasta la cabecera.

  Tocar un nodo lo resalta en el mapa, y desde el mapa se puede abrir la topología de una cámara.
- **Permiso nuevo «Topología» (ver).** Lo tienen el técnico (por tener «Infraestructura de cámaras»), el supervisor y el operador de monitoreo. La guardia de garita no lo tiene. Editar bocas y patches pide «Infraestructura de cámaras».

## Capabilities

### New Capabilities
- `infraestructura-cctv/puertos-de-equipos`: las bocas de switches y media converters, qué hay conectado en cada una (cámara, tramo, patch) y los uplinks.
- `infraestructura-cctv/cajones-ilustrados`: los cajones del punto y de la caja dibujados (poste con cámaras, caja con equipos), apuntar arrastrando el cono y asignar bocas arrastrando.
- `infraestructura-cctv/topologia`: la sección Topología, con el árbol por administración, el estado en vivo y el corte probable, el consumo por tramo y switch, y los metros y saltos.

### Modified Capabilities
Ninguna en `openspec/specs/`. El cambio `mapa-infraestructura-cctv` todavía no está archivado, y su escenario «Ajuste fino» (escribir el rumbo en un campo) se reemplaza en ese mismo cambio por el ajuste con las flechas del teclado. Su requisito de inventario de la caja sigue valiendo; los switches y media converters pasan a ser unidades sueltas.

## Impact

- **Base de datos:** a `EquipoCaja` se le suman `puertosRj45` y `puertosFibra`, y nace una tabla de ocupación de bocas (`PuertoEquipo`). Los switches y media converters con cantidad mayor a 1 se separan en unidades: en el lab hay una sola caja, así que la migración es trivial. No se borra nada.
- **Código:**
  - Se rehacen `DrawerPunto` y `SeccionCaja`/`DrawerCaja` sobre componentes SVG nuevos: `IlustracionPoste`, `VistaAerea`, `Gabinete`, `SwitchUnifi` y `MediaConverter`.
  - Se suman acciones de bocas en `app/actions/infraestructura.ts`, el armado del árbol en `lib/topologia.ts` (puro, con tests), la página `/admin/topologia` y la ruta `/api/infraestructura/topologia`.
  - Entradas nuevas en `lib/menu.ts` y en los permisos (`permisos.ts`, `permisos-acciones.ts`, `permisos-api.ts`).
- **Fuentes de datos que se leen y no se tocan:** `DeviceHealthSample` (estado por minuto de cada equipo) y go2rtc `/api/streams` (lo que entra por cada flujo, igual que Consumo CCTV).
- **PM2:** `omniaccess-web`.
- **Páginas a verificar:** `/admin/topologia` (200 con sesión), `/admin/mapa` (200), `/api/infraestructura/topologia` (401 sin sesión, 403 sin «Topología»), `/api/infraestructura` (200) y `/api/health` (200).
- **Lugar:** sólo el lab. San Nicolás producción no se toca.

## Out of scope

- Consultar los switches por red. No son gestionables: el estado de una boca se deduce de la cámara que tiene, no se le pregunta al equipo.
- Medir pérdida óptica, potencia de la fibra o errores de enlace.
- Que el diagrama se acomode a mano (arrastrar nodos del árbol): el árbol se arma solo desde las conexiones.
- Ancho de banda de lo que no es video de cámaras (APs, teléfonos u otros equipos colgados del mismo switch).
- Alertas nuevas por corte de canal. Los avisos de equipo caído que ya existen siguen como están; la topología sólo muestra dónde está el corte probable.
- San Nicolás producción.
