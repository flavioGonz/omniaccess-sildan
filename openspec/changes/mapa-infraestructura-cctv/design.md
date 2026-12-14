# Design

## Context

Ver proposal.md (Why) y las cuatro specs de `infraestructura-cctv/` para los requisitos.

Estado actual del código que condiciona el enfoque:

- Todo el mapa vive en un solo `Setting` (`BARRIO_MAP`, JSON en texto): `cameras[]` (7 equipos ubicados, con `rumbo`, `size`, `color`), `garitas[]` (10) y `puntos[]` (96, ids `p1`…`p96`, con `deviceIds[]` y `administracionId`). Se lee y se escribe entero con `src/app/actions/barriomap.ts`. Con un JSON así no se puede imponer que un número de cámara sea único, ni que un equipo esté en una sola cámara. Además, dos personas que editan a la vez se pisan.
- `src/components/BarrioMap.tsx` tiene 2.501 líneas. Ya resuelve el arrastre de marcadores, el menú contextual, el tirador para apuntar (`bearingOf`, `destPoint`, `aimDeg`), el cono de visión fijo (±26°, 42 m) y la galería por punto.
- La galería guarda `GaleriaItem { clase, puntoId }` con `clase ∈ garita | camara | punto` y archivos en `/datos/galeria`. Las fotos ya subidas a los puntos cuelgan de `clase="punto", puntoId="p12"`.
- `Administracion` ya tiene `color` y `sigla`. Los permisos del mapa son `mapa`, `mapa.galeria` y `mapa.editar`, y se declaran en `lib/permisos.ts`, `lib/permisos-acciones.ts` y `lib/permisos-api.ts`. Hay tests que exigen que toda acción y toda ruta nueva tenga su permiso.
- `TopologyNode` / `api/topology` es otra cosa: guarda las posiciones del diagrama lógico de Consumo CCTV. No se toca.
- `exceljs` ya está instalado.

## Goals / Non-Goals

**Goals:**

- Que la base de datos imponga las reglas duras: número físico único, un equipo en una sola cámara y una administración válida.
- Que la galería y los 96 puntos actuales sigan funcionando sin mover ningún archivo.
- Que el mapa grande no crezca: la infraestructura va en componentes propios.
- Que la edición en el mapa se sienta igual a la que ya existe: arrastrar, menú contextual y apuntar arrastrando.

**Non-Goals:**

- Mapear el cableado a nivel de puerto (qué boca del switch va a qué cámara).
- Consultar o monitorear los switches o media converters, que no son gestionables.
- Calcular rutas de cable o presupuestos ópticos.
- Reemplazar `BARRIO_MAP.cameras` y `garitas`: siguen donde están.

## Decisions

### 1. Tablas propias en Prisma, no más claves en el JSON

Cinco modelos nuevos:

```
PuntoInstalacion  id String @id (cuid o "p<n>" migrado) · n Int @unique · tipo ("poste"|"columna")
                  lat, lng Float · administracionId String? → Administracion (SetNull) · nota String?
CamaraInstalada   id · numero Int @unique · puntoId → PuntoInstalacion (Restrict)
                  administracionId String? · deviceId String? @unique → Device (SetNull)
                  rumbo Int? (0–359) · fov Int? (grados, por defecto 52) · alcance Int? (m) · nota
CajaConexion      id · nombre String @unique · material ("metalica"|"plastica") · puntoId String? → PuntoInstalacion (SetNull)
                  lat, lng Float? (si no está en un punto) · administracionId · cabecera Boolean · nota
EquipoCaja        id · cajaId → CajaConexion (Cascade) · tipo ("switch"|"media_converter"|"fuente"|"otro")
                  marca, modelo String? · puertos Int? · cantidad Int @default(1) · nota
Enlace            id · tipo ("fibra"|"ethernet") · administracionId
                  desdeTipo, desdeId, hastaTipo, hastaId String ("caja"|"camara"|"punto" + id)
                  vertices Json (lista de [lat,lng]) · nota
```

Por qué: `@unique` en `numero` y en `deviceId` hace que la regla no dependa de la interfaz. Postgres admite varios NULL en un índice único, así que las cámaras sin equipo no chocan entre sí. Las relaciones también dejan contar por administración con una consulta.

Descartado: seguir en el JSON con validación en el servidor. Era más rápido de hacer, pero no evita carreras entre dos editores y deja la unicidad librada a que nadie se olvide de validarla.

En `Enlace` los extremos son polimórficos (tipo + id) y no claves foráneas: un tramo une una caja con una cámara, una caja con otra caja, o un punto con una caja. Con tres pares de FK opcionales serían seis columnas casi siempre vacías. La integridad se cuida en la acción: al borrar una caja, una cámara o un punto, se borran en la misma transacción los enlaces que salen de él, y la confirmación lo avisa.

`numero` es `Int` porque así viene en la planilla de campo. Si aparece un rótulo con letras, se agrega un `rotulo String?` aparte sin tocar la unicidad.

### 2. Los puntos migrados conservan su id `p<n>`

La migración copia `BARRIO_MAP.puntos` a `PuntoInstalacion` usando el mismo `id` (`p12`) y `n`. Así los `GaleriaItem` existentes (`clase="punto", puntoId="p12"`) siguen apuntando bien, sin reescribir filas ni mover archivos. Los puntos nuevos usan cuid, que ya pasa el filtro `esPuntoId`.

La copia la hace un script idempotente (`scripts/migrar-infraestructura.js`, con upsert por id), no SQL dentro de la migración de Prisma. Así se puede correr de nuevo sin daño, imprime sólo conteos y es fácil de probar. La clave `puntos` del JSON **no se borra**: queda como respaldo, y el mapa deja de leerla cuando la tabla tiene filas.

`deviceIds[]` de cada punto migrado pasa a cámaras instaladas sólo cuando hay número físico, o sea con la planilla. Hasta entonces el script lo informa como «enlaces pendientes de número», sin inventar números.

### 3. Las 7 cámaras sueltas no se tocan: se ocultan cuando quedan asociadas

`BARRIO_MAP.cameras` se sigue leyendo y dibujando. Cuando un `deviceId` queda enlazado a una `CamaraInstalada`, el mapa deja de dibujar la versión suelta y dibuja la instalada, que copia el `rumbo` en la asociación. La entrada del JSON no se borra, por la regla del proyecto de no eliminar cámaras existentes. Para volver atrás alcanza con desenlazar.

### 4. Varias cámaras en un poste: insignias alrededor del punto

El punto se dibuja como hoy (círculo con número). Cada cámara instalada se dibuja como una insignia chica con su número físico, desplazada unos 16 px desde el centro en la dirección de su rumbo. El desplazamiento se calcula en píxeles, así no se superpone con ningún zoom. El cono sale de la coordenada del poste. Cada insignia se puede seleccionar sola y tiene su propio tirador para apuntar: se reusa la lógica actual de `bearingOf` / `aimDeg`, extraída a un hook `useApuntar` para no duplicarla. El cono toma el `fov` y el `alcance` de cada cámara en vez de las constantes fijas.

Descartado: una sola cámara por marcador apilada sobre el punto. Con tres cámaras en el mismo poste no se puede elegir cuál arrastrar.

### 5. Componentes propios y BarrioMap sólo como anfitrión

```
src/components/mapa/infraestructura/
  CapaPuntos.tsx      puntos + insignias de cámaras + conos + tiradores
  CapaRed.tsx         cajas + enlaces (Polyline con vértices arrastrables)
  DrawerPunto.tsx     drawer «Editar punto»: datos del punto, sus cámaras y sus cajas
  SeccionCamara.tsx   dentro del drawer: número, administración, equipo, rumbo, recorrido
  SeccionCaja.tsx     dentro del drawer (o sola para una caja suelta): material, equipos, cabecera
  ResumenAdmin.tsx    conteos por administración
  ImportarPlanilla.tsx vista previa + confirmar
src/lib/infraestructura.ts   lógica pura: recorrido (BFS), metros de un tramo (haversine),
                             validación de filas de planilla, colores. Con tests.
```

Se suma `DrawerPunto.tsx`, el panel lateral de «Editar punto»: tipo, administración y nota del punto; lista de sus cámaras (agregar, número, rumbo con dial y campo numérico, equipo enlazado, quitar); lista de sus cajas (material, equipos). Todo se guarda al momento, con acciones chicas, y el mapa se repinta detrás del panel. La ficha de cámara y la de caja son secciones de este mismo drawer, no paneles aparte, para que haya un solo lugar donde se edita un poste.

En el menú contextual del punto, la administración pasa a una sola fila (color, nombre, lápiz). El lápiz abre un selector chico ahí mismo. La lista de las cuatro administraciones deja de ocupar el menú.

La barra superior del mapa, en modo edición, suma las herramientas «Punto», «Caja», «Fibra» y «Ethernet», junto a las que ya existen (`tool`). «Caja» y «Punto» crean donde se hace clic. «Fibra» y «Ethernet» van tocando: extremo de origen, esquinas intermedias y extremo de destino; Esc cancela y doble clic en el vacío termina en un punto suelto. Las herramientas de red sólo se muestran con `mapa.infraestructura`.

`BarrioMap.tsx` sólo monta las capas, pasa `editing`, `tool` y los filtros, y suma las entradas del menú contextual. La capa de puntos que hoy está dentro de `BarrioMap` se mueve a `CapaPuntos` (la reemplaza, no la duplica).

### 6. Server actions para editar, rutas API para archivos y para lectura protegida

- `src/app/actions/infraestructura.ts`: crear, mover y borrar puntos, cámaras, cajas, equipos y enlaces. Cada mutación es chica (mover = sólo lat/lng) y no reescribe el mapa entero, así dos editores no se pisan.
- `GET /api/infraestructura`: devuelve puntos y cámaras a quien tiene `mapa`. Cajas, equipos y enlaces van sólo si además tiene `mapa.infraestructura`, y el filtro se hace en el servidor, no ocultando en la interfaz.
- `GET /api/infraestructura/red`: sólo la red (cajas, equipos, enlaces). Sin `mapa.infraestructura` devuelve 403. Es la consulta directa que la spec exige negar.
- `POST /api/infraestructura/importar` (vista previa con `?aplicar=0`, aplica con `?aplicar=1`) y `GET /api/infraestructura/exportar?administracionId=`, con `exceljs`.

### 7. Permisos

| Qué | Permiso |
|---|---|
| Ver puntos y cámaras instaladas | `mapa` |
| Crear, mover, orientar y borrar puntos y cámaras; enlazar con equipos | `mapa.editar` |
| Galería de puntos | como hoy: ver `mapa`, cambiar `mapa.galeria` / `mapa.editar` |
| Ver y editar cajas, equipos y enlaces; recorrido; importar y exportar | `mapa.infraestructura` (nuevo) |

`mapa.infraestructura` se da al rol de técnico y al de administrador, y no a guardia. Se registra en `permisos.ts` (en una sección propia, «Infraestructura de cámaras», y fuera de `TRADUCCION` para que ningún rol viejo la herede), en `permisos-acciones.ts` (acción por acción) y en `permisos-api.ts`, con tests. La topología de red dice por dónde entrar a la red de cámaras: por eso no alcanza con `mapa.editar`.

### 8. Filtro por administración recordado en el navegador

El filtro se guarda en `localStorage` con la misma forma que `FILTROS_MAPA` (`lib/mapa-filtros.ts`), envuelto en try/catch. Es una preferencia de vista, no un dato compartido.

## Risks / Trade-offs

- [Un enlace queda colgando si se borra un extremo fuera de la acción] → El borrado de puntos, cámaras y cajas pasa siempre por la acción, que borra sus enlaces en la misma transacción. El script de verificación cuenta enlaces con extremo inexistente y debe dar 0.
- [Sacar la capa de puntos de `BarrioMap` rompe algo del mapa actual] → Se mueve en un commit propio, sin cambiar comportamiento, antes de agregar nada nuevo. Se verifica que arrastre, menú, galería y Ver vivo de los 96 puntos sigan andando.
- [La planilla trae nombres de cámara que no coinciden exactamente con los equipos] → La vista previa empareja sin distinguir mayúsculas ni acentos y marca lo que no encuentra. Nunca crea equipos.
- [Metros de cable aproximados] → Se calculan sobre el trazado dibujado (suma haversine de los vértices) y se rotulan «aprox.». Sirven para comparar, no para comprar cable.
- [Con muchos tramos con vértices arrastrables el mapa se pone lento] → Los tiradores de vértice aparecen sólo en el enlace seleccionado y en modo edición. El resto son `Polyline` no interactivas salvo el clic.
- [Durante la transición hay dos fuentes de puntos (JSON y tabla)] → Regla única: si la tabla tiene filas, se lee la tabla. El JSON queda congelado como respaldo.

## Migration Plan

1. Migración Prisma (sólo agrega tablas) con `prisma migrate deploy` en el lab.
2. `scripts/migrar-infraestructura.js` en el lab: copia los 96 puntos con su id y su administración. Imprime conteos: puntos copiados, ya existentes, enlaces pendientes de número y fotos de galería que siguen resolviendo.
3. Despliegue del código que lee la tabla.
4. Nico completa la planilla y la sube por la pantalla de importar: primero la vista previa, después aplica.
5. Rollback: revertir el código. Las tablas nuevas quedan sin uso y el JSON `BARRIO_MAP.puntos` sigue intacto, así que el mapa vuelve a como estaba. Las tablas no se borran sin el visto bueno de Nico.

Todo en el lab. San Nicolás producción no se toca.

## Open Questions

- Qué cajas son cabecera en cada administración: se marca desde la ficha de la caja cuando se releve. Hasta entonces el recorrido avisa «sin cabecera».
- Si alguna administración usa columnas además de postes: el tipo ya contempla los dos, y por defecto se carga «poste».
