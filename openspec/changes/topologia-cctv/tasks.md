# Tasks

## 1. Bocas en la base

- [ ] 1.1 Sumar `puertosRj45` y `puertosFibra` a `EquipoCaja` y crear `PuertoEquipo` según design.md §1 (comentarios sólo `//` y `///`, `camaraId @unique`, `@@unique([equipoId, clase, numero])`, `@@unique([enlaceId, enlaceLado])`); verificar con `npx prisma validate` y que el SQL de la migración sólo agrega
- [ ] 1.2 Escribir `scripts/separar-equipos.js` con la lógica en un módulo puro (separa switches y media converters con cantidad mayor a 1 y pone 1+1 bocas a los media converters, idempotente, sólo conteos); verificar con un test que la segunda corrida no cambia nada
- [ ] 1.3 Acciones `conectarBoca` (cámara o extremo de tramo, con chequeo de tipo fibra/RJ45 y de boca ocupada), `liberarBoca`, `patch` (sólo dentro de la misma caja, las dos filas juntas), `marcarUplink` y el ajuste de bocas del equipo; borrar cámara, tramo, equipo o caja libera sus bocas en la misma transacción; registrarlas en `permisos-acciones.ts` con `mapa.infraestructura`; verificar con tests contra una base simulada (boca ocupada, fibra en RJ45, patch entre cajas, borrar switch con 5 bocas)
- [ ] 1.4 `/api/infraestructura` y `useInfraestructura` devuelven las bocas ocupadas de cada equipo (sólo con la red); verificar con el test de la API que la guardia no las recibe

## 2. Árbol y mediciones (lógica pura)

- [ ] 2.1 Sacar a `lib/flujos-go2rtc.ts` la lectura de go2rtc y el emparejamiento flujo→equipo de `/api/cctv-flow`, sin cambiar su respuesta; verificar que los tests existentes de Consumo CCTV siguen pasando y que la respuesta de `/api/cctv-flow` en el lab no cambia
- [ ] 2.2 Crear `lib/topologia.ts` con `armarTopologia` (grafo, BFS por cabecera, nodo único por el camino más corto, «sueltos», post-orden con en línea/caídas/sin dato, bps medidos y sin medir, metros y saltos, corte probable con al menos 2 cámaras y sólo el nodo más alto); verificar con `tests/topologia.test.ts`: fibra cortada, una cámara caída, ciclo, sin cabecera, cámara sin boca, consumo con una sin medir y metros/saltos de una cámara a dos cajas

## 3. Permiso, ruta y sección

- [ ] 3.1 Permiso `topologia` (ver) en la sección «Infraestructura de cámaras» con la ruta `/admin/topologia`, en las plantillas de supervisor y de monitoreo y no en garita; verificar con `tests/permisos.test.ts` que garita no lo tiene y que `mapa.infraestructura` lo arrastra
- [ ] 3.2 `GET /api/infraestructura/topologia` (infraestructura con bocas, salud de los últimos 3 min por cámara con una sola consulta, bytes de go2rtc por equipo; nada de URLs ni direcciones), registrada en `permisos-api.ts` y vuelta a chequear en la ruta; verificar con un test de ruta 401 sin sesión, 403 sin `topologia` y 200 con él
- [ ] 3.3 Entrada «Topología» en el grupo Video de `lib/menu.ts`; verificar con los tests de menú que aparece para monitoreo y no para garita

## 4. Ilustraciones SVG

- [ ] 4.1 `IlustracionPoste` (poste o columna, cámaras a su altura con número y estado, caja montada metálica o plástica), animación sólo con `prefers-reduced-motion: no-preference`; verificar con una página de muestras en el lab que se ve con 0, 1, 3 y 6 cámaras y con caja, y quieta con «reducir movimiento»
- [ ] 4.2 `VistaAerea` con conos que se giran arrastrando el cuerpo, se abren por los bordes y se alargan por la punta (pointer capture), flechas del teclado para el ajuste fino, el valor a la vista y sin campo de grados; verificar con un test de la geometría (ángulo desde el puntero, límites del fov 5–360 y del alcance 5–500) y a mano en el lab
- [ ] 4.3 `SwitchUnifi` y `MediaConverter` (bocas numeradas, estado por token, uplink y fibra por forma, cables de patch, foco y nombre accesible por boca) y `Gabinete` (metálico o plástico con los equipos apilados); verificar en la página de muestras un switch de 8+2, uno de 24+2 y un media converter, y que cada boca diga qué tiene

## 5. Cajones nuevos

- [ ] 5.1 Rehacer `DrawerPunto` sobre `IlustracionPoste` y `VistaAerea`: tocar una cámara la elige (y en el mapa), girar o abrir el cono guarda al soltar, y se sacan el campo de rumbo y el dial; verificar en el lab girar una cámara del cajón y ver que el cono del mapa gira igual
- [ ] 5.2 Rehacer el cajón de caja sobre `Gabinete`: lista «Para conectar» (cámaras sin boca del poste y de los vecinos, extremos de tramo sin boca), arrastrar a una boca, arrastrar entre bocas para hacer un patch, y tocar una boca para abrir su menú; sin permiso, sólo lectura; verificar en el lab conectar una cámara arrastrando, hacer un patch y que un usuario sin el permiso no pueda
- [ ] 5.3 «Deshacer» del último cambio durante 6 s en los cajones (rumbo, fov, alcance y ocupación de una boca); verificar girar por error y deshacer
- [ ] 5.4 La ficha de cámara del mapa muestra su boca («C-07 · switch · boca 3») y ofrece «Ver en la topología»; verificar que lleva a la topología con esa cámara elegida

## 6. Página Topología

- [ ] 6.1 `/admin/topologia`: una pestaña por administración más «Sin conexión», el árbol vertical estilo UniFi (curvas SVG, tarjetas por nodo, el switch con su tira de bocas en tamaño chico, plegar nodos, zoom con la rueda); los estados vacío (sin cabecera, con la explicación), cargando, error con reintento y con datos; verificar con la 6ª Etapa del lab
- [ ] 6.2 Mediciones en el árbol: estado por cámara, corte probable, consumo por tramo y switch con «N sin medir» (por diferencia entre refrescos cada 15 s, como `CctvFlow`), y metros y saltos; verificar con los tests de 2.2 y contra el estado real del lab, sin apagar ninguna cámara a propósito
- [ ] 6.3 «Ver en el mapa» desde un nodo (centra y resalta su recorrido); verificar ida y vuelta entre el mapa y la topología

## 7. Verificación final

- [ ] 7.1 `node scripts/probar.js` sin fallas, `npx tsc --noEmit` sin errores y conteo de lint igual o menor que antes
- [ ] 7.2 Desplegar en el lab: `prisma migrate deploy`, `scripts/separar-equipos.js`, build en segundo plano hasta «Compiled successfully» (DONE_0), `pm2 restart omniaccess-web`; `/api/health` 200, `/admin/topologia` 200 con sesión, `/api/infraestructura/topologia` 401 sin sesión y 403 sin `topologia`, `/admin/mapa` 200; push de `lab` y hash igual al remoto
- [ ] 7.3 Script de conteos en el lab: 0 bocas apuntando a cámaras, tramos o equipos inexistentes; 0 patches con una sola punta; 0 switches o media converters con cantidad mayor a 1

## Workflow follow-up

- Archivar `mapa-infraestructura-cctv` cuando su tarea 5.5 esté verificada, y éste después de que Nico lo use.
- San Nicolás producción queda fuera hasta que Nico lo indique.
