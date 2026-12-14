# Proposal

## Why

San Nicolás tiene la infraestructura de cámaras repartida entre cuatro administraciones (Etapas 1-3, 4-5, 6ª y 7ª), cada una con su propia red, y hoy nadie puede ver en un solo lugar dónde está cada cámara, de qué administración es, hacia dónde apunta, ni por dónde le llega la señal. El administrador del barrio relevó en obra 96 puntos de instalación con su GPS; hace falta convertir eso en un mapa de infraestructura confiable, editable y entregable a cada administración, que permita recrear el cableado (cajas stanco con switch y media converters de fibra a ethernet sin gestión) y no solo marcar puntos.

Lo hecho hasta ahora (capa `BARRIO_MAP.puntos` con número, galería, arrastre y enlace a equipos) demostró la idea pero quedó corto: numera puntos y no cámaras, guarda todo en un JSON de `Setting` que se reescribe entero en cada arrastre, y no modela la red.

## What Changes

- **Puntos de instalación como entidad propia** (poste o columna): GPS, tipo, administración, nota y galería. Alojan varias cámaras y, si las hay, cajas de conexión. Se migran los 96 puntos ya cargados.
- **Cámaras instaladas como entidad propia**: cada una con su **número físico único** en el barrio, su punto de instalación, su administración, el enlace opcional al equipo registrado y su **orientación** calibrable en el mapa (se reutiliza el rumbo, el tirador para apuntar arrastrando y el cono de campo de visión que ya tiene el mapa). Varias por punto, cada una con su cono desde el mismo poste.
- **Red de conexión**: cajas stanco metálicas con su contenido (switch, media converters fibra→ethernet, modelo, cantidad, notas) y los **enlaces** de cableado — fibra entre cajas o hacia la cabecera, ethernet de la caja a cada cámara — dibujados sobre el mapa.
- **Vista por administración**: cada elemento sabe de qué administración es; el mapa los pinta con su color (la misma paleta de las garitas), con capas, filtros y leyenda por etapa.
- **Edición premium completa**: arrastrar y soltar puntos, cajas y vértices de cables; apuntar cada cámara; menú contextual en cada elemento; galería por punto y por caja.
- **Importación de la planilla** completada por el barrio (cámara, N° físico y etapa por punto) para cargar todo de una vez.
- **Permiso nuevo `mapa.infraestructura`**: la topología de la red de un sistema de seguridad es información sensible (dice dónde cortar la señal de las cámaras), así que ver y editar cajas y cableado requiere este permiso; los puntos y las cámaras siguen visibles con `mapa`.
- **Datos en tablas propias** (Prisma) en lugar del JSON de `BARRIO_MAP`, con la restricción de número de cámara único garantizada por la base.

## Capabilities

### New Capabilities

- `infraestructura-cctv/puntos-de-instalacion`: los postes y columnas donde se montan cámaras y cajas — ubicación, tipo, administración, galería y edición sobre el mapa.
- `infraestructura-cctv/camaras-instaladas`: cada cámara montada en un punto — número físico único, administración, enlace al equipo, orientación y campo de visión, e importación masiva desde la planilla.
- `infraestructura-cctv/red-de-conexion`: cajas stanco, el equipamiento que contienen y los enlaces de fibra y ethernet que forman la red de cada administración.
- `infraestructura-cctv/vista-por-administracion`: cómo el mapa presenta y separa la infraestructura por administración — colores, capas, filtros, leyenda y permisos de lectura.

### Modified Capabilities

(ninguna: no hay specs previas de mapa ni de infraestructura)

## Impact

- **Base de datos**: tablas nuevas para puntos, cámaras instaladas, cajas, equipos de caja y enlaces (migración aditiva con `prisma migrate deploy`). Migración de datos: los 96 puntos de `BARRIO_MAP.puntos` pasan a la tabla nueva.
- **Código**: `src/components/BarrioMap.tsx` (capas, edición, apuntar), acciones/API nuevas bajo `src/app/actions/` y `/api/infraestructura/*`, `lib/galeria*` (clases nuevas para caja), `lib/permisos*` (permiso nuevo y su ruta), pantalla de importación.
- **Proceso PM2 a reiniciar**: `omniaccess-web` (el mapa y las APIs son de Next.js). `omniaccess-webhooks` no cambia.
- **Páginas a verificar**: `/admin/mapa` (capas, edición, apuntar, menús), `/api/infraestructura/*` (200 con sesión, 401 sin sesión, 403 sin `mapa.infraestructura` para la red), `/api/galeria` con las clases nuevas.
- **Se conserva** `BARRIO_MAP.cameras` (las 7 cámaras ya ubicadas): no se borra ninguna cámara existente; se ofrecen para asociarlas a un punto.

## Out of scope

- Mapeo a nivel de **puerto** (qué boca del switch va a qué cámara): queda para una etapa siguiente.
- **Monitoreo o gestión** de switches y media converters: son sin gestión; no se consultan.
- **Ruteo automático** del cable por las calles: los enlaces son líneas editables con vértices, no se calculan.
- Cálculo de **presupuesto óptico** o pérdidas de la fibra.
- **San Nicolás en producción**: todo se construye y verifica en el lab (`omniaccess.ies.com.uy`); pasar a producción es decisión de Nico.
- Automatizar la **identificación** de qué cámara está en qué punto: la fuente es la planilla que completa el barrio.
