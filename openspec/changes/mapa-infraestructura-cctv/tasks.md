# Tasks

## 1. Datos: tablas y migración de los 96 puntos

- [x] 1.1 Agregar a `prisma/schema.prisma` los modelos `PuntoInstalacion`, `CamaraInstalada`, `CajaConexion`, `EquipoCaja` y `Enlace` según design.md §1 (sólo comentarios `//` y `///`), con `numero @unique`, `deviceId @unique` y `n @unique`; generar la migración y verificar que `npx prisma validate` pasa y que el SQL sólo crea (no altera ni borra) tablas
- [x] 1.2 Escribir `scripts/migrar-infraestructura.js` (idempotente, upsert por id `p<n>`, imprime sólo conteos) que copia `BARRIO_MAP.puntos` a `PuntoInstalacion` sin tocar el JSON; verificar con un test sobre datos de ejemplo que la segunda corrida informa 0 creados y N existentes
- [x] 1.3 Aplicar en el lab (`migrate deploy` + script) y verificar con un script de conteos: 96 puntos, misma administración que en el JSON, y las fotos de galería de los puntos siguen resolviendo (0 `GaleriaItem` huérfanos)

## 2. Lógica pura y permisos

- [x] 2.1 Crear `src/lib/infraestructura.ts` con recorrido hasta la cabecera (BFS sobre enlaces, devuelve tramos y si se corta), metros de un tramo por haversine sobre los vértices, y normalización de nombres para emparejar la planilla (sin mayúsculas ni acentos); verificar con `tests/infraestructura.test.ts` (recorrido completo, cortado y con ciclo; metros de un tramo conocido; emparejamiento con acentos)
- [x] 2.2 Registrar el permiso `mapa.infraestructura` en `lib/permisos.ts` (sección propia, fuera de `TRADUCCION`), asignarlo a las plantillas de técnico y administrador y no a guardia; verificar que los tests de permisos existentes pasan y sumar uno que compruebe que guardia no lo tiene

## 3. Servidor: acciones y API

- [x] 3.1 Crear `src/app/actions/infraestructura.ts` con crear, mover y borrar para puntos, cámaras, cajas, equipos y enlaces; enlazar y desenlazar equipo; fijar rumbo y FOV. Borrar quita en la misma transacción los enlaces que salen del elemento. Registrar cada acción en `lib/permisos-acciones.ts` (puntos y cámaras `mapa.editar`, red `mapa.infraestructura`) y verificar que el test que exige permiso por acción pasa
- [x] 3.2 Verificar con tests de las acciones: número repetido rechazado e informando dónde está el existente, equipo ya enlazado rechazado, administración heredada del punto, y borrar un punto con cámaras devuelve qué se pierde antes de confirmar
- [x] 3.3 Crear `GET /api/infraestructura`, que filtra cajas, equipos y enlaces en el servidor según `mapa.infraestructura`, y registrarlo en `lib/permisos-api.ts`; verificar con un test de ruta que sin el permiso la respuesta no trae red y que `/api/infraestructura/red` devuelve 403
- [x] 3.4 Sumar `punto` (tabla) y `caja` a la galería: `nombreDelPunto` resuelve desde `PuntoInstalacion` y `CajaConexion`, y rechaza ids inexistentes; verificar con los tests de galería (subir a un punto inexistente queda rechazado sin archivo en disco)

## 4. Mapa: menú del punto, drawer «Editar punto» y cámaras instaladas

- [x] 4.1 Mover la capa de puntos de `BarrioMap.tsx` a `src/components/mapa/infraestructura/CapaPuntos.tsx` sin cambiar comportamiento, en un commit propio; verificar en el lab que arrastrar, el menú contextual, la galería y Ver vivo de los puntos siguen andando
- [x] 4.2 Hacer que `CapaPuntos` lea de `/api/infraestructura` en lugar del JSON, con gris para «sin administración»; verificar que el mapa del lab muestra los 96 puntos en la misma posición y con el mismo color que antes
- [x] 4.3 Rehacer el menú contextual del punto: administración en una sola fila (color, nombre, lápiz que abre el selector) y opción «Editar punto»; verificar que el menú ya no lista las cuatro administraciones y que el lápiz cambia la administración y repinta el punto
- [x] 4.4 Crear `DrawerPunto.tsx` (tipo, administración, nota; lista de cámaras con alta, número, rumbo, equipo enlazado con aviso si ya está en otra cámara, «sin equipo en el sistema» y quitar; lista de cajas con material y equipos), guardando cada cambio al momento; verificar alta de una cámara con rumbo 135 y de una caja plástica sin cerrar el drawer, y cambio de poste conservando el número
- [x] 4.5 Dibujar las cámaras instaladas como insignias con número físico, desplazadas 16 px según el rumbo, con un cono por cámara (FOV y alcance propios). Extraer `useApuntar` de la lógica actual de `aimDeg`/`bearingOf` y usarlo en las sueltas y en las instaladas; verificar con un poste de prueba con tres cámaras que cada una se selecciona y se apunta sola
- [x] 4.6 Ofrecer «Asociar a un punto» en las 7 cámaras sueltas: crea la cámara instalada con su rumbo y oculta la suelta sin borrar su entrada del JSON; verificar que `BARRIO_MAP.cameras` sigue con 7 entradas después de asociar una

## 5. Mapa: red de conexión

- [x] 5.1 Sumar a la barra superior, en modo edición y sólo con `mapa.infraestructura`, las herramientas «Punto», «Caja», «Fibra» y «Ethernet»; verificar que un usuario sin el permiso no las ve y que «Punto» y «Caja» crean donde se hace clic
- [x] 5.2 Crear `CapaRed.tsx` con cajas (símbolo distinto para metálica y plástica, arrastrables, en un punto o sueltas) y `SeccionCaja.tsx` con material, inventario de equipos y marca de cabecera; verificar alta de una caja en un poste y de una suelta, y carga de 3 equipos
- [x] 5.3 Trazado de enlaces con las herramientas «Fibra» / «Ethernet» (origen, esquinas, destino; Esc cancela), trazos distintos más leyenda, vértices arrastrables sólo en el enlace seleccionado y extremos que siguen a la caja o al punto movido; verificar dibujar un tramo con dos esquinas, agregarle un vértice y mover una caja
- [x] 5.4 Agregar «Ver recorrido» en la cámara: resalta la cadena hasta la cabecera, atenúa el resto y avisa dónde se corta; verificar con un recorrido completo y con uno cortado
- [ ] 5.5 Verificar en el lab con un usuario sin `mapa.infraestructura` (sesión de prueba corta, avisada a Nico) que no ve la capa de red, su interruptor ni las herramientas de red

## 6. Vista por administración, importar y exportar

- [x] 6.1 Agregar el filtro por administración, que oculta juntos puntos, cámaras, cajas y enlaces y se recuerda en `localStorage` con try/catch, y el número siempre visible; verificar que al recargar se conserva
- [x] 6.2 Crear `ResumenAdmin.tsx` con conteos (puntos, cámaras, enlazadas, sin equipo, cajas, metros aprox. de fibra y de ethernet); al tocar «sin equipo» se resaltan esas cámaras. Verificar que los conteos cuadran con una consulta directa en el lab
- [x] 6.3 Crear `POST /api/infraestructura/importar` (con `aplicar=0` sólo vista previa) y `ImportarPlanilla.tsx` sobre el formato de `San-Nicolas-puntos-de-camara.xlsx`; verificar con tests la vista previa sin errores, una fila con número repetido, un nombre de cámara inexistente y que aplicar dos veces da «sin cambios»
- [x] 6.4 Crear `GET /api/infraestructura/exportar?administracionId=` con `exceljs` y enlace a Google Maps por posición; verificar que el archivo de una administración no trae elementos de otra

## 7. Verificación final

- [x] 7.1 `node scripts/probar.js` sin fallas, `npx tsc --noEmit` sin errores nuevos y conteo de lint igual o menor que antes del cambio
- [x] 7.2 Desplegar en el lab: `prisma migrate deploy`, build en segundo plano hasta «Compiled successfully» (DONE_0), `pm2 restart omniaccess-web`, `/api/health` 200, `/admin/mapa` 200, `/api/infraestructura` 401 sin sesión, `/api/infraestructura/red` 403 sin el permiso, `/api/galeria` 200; push de `lab` y hash del lab igual al remoto
- [x] 7.3 Script de conteos en el lab: 96 puntos, 0 enlaces con extremo inexistente, 0 números de cámara repetidos, 7 entradas en `BARRIO_MAP.cameras`, 0 fotos de galería huérfanas

## Workflow follow-up

- Importar la planilla completa de Nico cuando la entregue (vista previa primero, aplicar con su visto bueno).
- Archivar el cambio cuando Nico lo apruebe en uso.
- San Nicolás producción queda fuera hasta que Nico lo indique.
