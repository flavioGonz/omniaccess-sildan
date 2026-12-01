# Bandeja de eventos por cliente (instancia SST)

## Why

La instancia de SST no es un barrio que mira sus cámaras: es un centro que recibe eventos de
intrusión de varios clientes (1/12, Mauricio: «esta sección tiene que cambiar sí o sí… será una
bandeja de eventos de varios clientes»). El Monitor de intrusión (`/admin/monitor-intrusion`) es de
la generación anterior —mosaico de cámaras de UN sitio, visor viejo (`LiveModal`), piezas propias— y
no dice de quién es cada evento ni qué hay que hacer con él.

## What Changes

- **Bandeja de eventos** (`/admin/bandeja`): clientes a la izquierda con su pendiente, la cola de
  **casos** al medio (las señales de una misma cámara que llegan juntas son un caso) y el caso a la
  derecha: foto, datos, **ficha del cliente** (dirección, a quién llamar en orden, directivas) y la
  decisión real / falsa para todas las señales del caso. Teclado: ↑ ↓, Enter, R, F. Sonido opcional.
- **Cliente** sin tabla nueva (`src/lib/bandeja.ts`): el área raíz de Dispositivos del equipo o de su
  grabador; si no tiene área, el grabador por el que llega; si no, «Sin cliente». La ficha vive en el
  ajuste `BANDEJA_CLIENTES`.
- Se atiende por `/api/alarmas` (misma decisión y bitácora que Gestión de alarmas) y «Ver ficha»
  abre `FichaDeteccion` (grabación y vivo en la misma ventana).
- **Retirar `LiveModal`** de donde queda (monitor de intrusión, mapa, «ver grabación», importar
  canales) a favor del visor nuevo.
- **Calibrador**: horario de armado por cada analítica (línea / zona), con «armada ahora», también
  para canales de NVR Dahua.
- **Carga**: una sola pieza de carga de marca (`CargaOmni`) en las pantallas de intrusión y video.

## Out of scope

- La consola de casos de centrales de alarma (`centro-de-monitoreo`): la bandeja toma su idea de
  caso y de ficha de abonado, pero no implementa en espera, cedulación ni automatismos.
- Otras instalaciones: estos cambios son de la rama `sst` únicamente.

## Impact

- Código: `src/app/admin/bandeja/page.tsx`, `src/app/api/bandeja/route.ts`, `src/lib/bandeja.ts`,
  `src/lib/menu.ts`, `src/lib/permisos.ts`. Sin migración de base.
- PM2: build y reinicio de `omniaccess-web` (`scripts/compilar-sin-corte.sh`).
- Verificar: `/admin/bandeja` con sesión; un evento nuevo aparece solo; decidir un caso lo pasa a
  Atendidos y queda en la bitácora de Gestión de alarmas; la ficha del cliente se guarda y se relee.
