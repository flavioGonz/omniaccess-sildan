# Proposal

## Why

La decisión de acceso de una matrícula está escrita cuatro veces y las cuatro dicen cosas distintas. El proveedor de un lote en su horario queda PERMITIDO si lo lee una lectora ANPR y DENEGADO si lo lee una cámara por RTSP; un invitado con invitación vigente queda DENEGADO en todos lados; y al corregir una matrícula a mano el proveedor vuelve a ser un desconocido. Además el evento no guarda por qué se decidió: lo dice una frase suelta en `details`, distinta en cada camino. Es el primero de los pendientes «LPR premium» (28/11): que no haya excepciones y que cada decisión se pueda explicar.

Lo que hay hoy, leído en el código:

| Dónde | Lista negra | Lista de la cámara | Padrón | Proveedor de lote en horario | Invitado vigente |
|---|---|---|---|---|---|
| Lectora ANPR (`server.js`) | deniega | manda | permite | permite | no decide |
| Cámara RTSP (`src/lib/paso-por-acceso.ts`) | deniega | — | permite | **no lo mira** | no decide |
| Corrección a mano (`setEventPlate`) | deniega | **la ignora** | permite | **no lo mira** | no decide |
| Validación de OmniVision (`vision-relectura.js`) | no valida | — | permite | **no lo mira** | no decide |

Y el aviso por reglas: el camino ANPR compara la decisión con `"GRANTED"` y `"ALLOW"`, valores que nunca toma (es `"GRANT"`), así que toda lectura ANPR con chapa sale como evento `DENY`; el camino RTSP manda `UNKNOWN` para todo lo que no es del padrón.

## What Changes

- **Una sola regla de decisión** para una matrícula leída, usada por los cuatro lugares. Orden: lista negra → lista negra de la cámara → modo «lista negra» del sitio → lista blanca de la cámara → padrón → proveedor de lote habilitado (en horario permite, fuera de horario deniega diciendo de qué lote es) → invitado con invitación vigente → desconocida.
- **BREAKING (comportamiento):** un **invitado con invitación vigente** pasa a PERMITIDO en los dos caminos (decisión de Nico, 30/11). Hoy queda DENEGADO y sólo se registra su entrada. Sólo con la matrícula **exacta**: hoy la entrada del invitado se registra con hasta dos letras de diferencia, y eso no alcanza para permitir.
- **BREAKING (comportamiento):** un **proveedor de lote en su horario** leído por una cámara RTSP pasa a PERMITIDO, y si esa cámara tiene «Abre la barrera» y el servidor tiene su llave, **le abre** (decisión de Nico, 30/11). Lo mismo vale para el invitado vigente.
- **El porqué, guardado en cada evento**: qué regla decidió, por qué camino se leyó, de quién es (persona, lote, anfitrión), y qué pasó con la barrera. Se muestra como una frase en la ficha del evento.
- **Qué pasó con la barrera, dicho sin adornos.** En ANPR la barrera la abre la cámara con su propia lista: un invitado PERMITIDO por el servidor puede no haber tenido la barrera abierta, y el evento lo dice («permitido; la cámara no la tiene en su lista»).
- **Un solo criterio para el evento de las reglas de aviso** (`ALLOW` / `DENY` / `UNKNOWN`), igual en los dos caminos. Corrige el camino ANPR, que hoy manda `DENY` para todo.
- La corrección a mano y la validación de OmniVision reevalúan con la misma regla, con proveedores e invitados incluidos.

## Capabilities

### New Capabilities
- `decision-de-acceso-lpr`: cómo se decide si una matrícula leída queda permitida o denegada, en qué orden pesan las listas, el padrón, los proveedores y los invitados, y qué explicación queda guardada en el evento.

### Modified Capabilities
<!-- Ninguna: `visitas` sigue abriendo la visita del invitado como hoy; lo que cambia es la decisión, que no estaba especificada en ninguna capacidad. -->

## Impact

- **Código**: `server.js` (decisión ANPR y evento de las reglas), `src/lib/paso-por-acceso.ts`, `src/app/actions/history.ts` (`setEventPlate`), `vision-relectura.js` (`validarPorPadron`), `lib-proveedores.js` (se usa desde la regla), una librería nueva compartida para la regla, la ficha del evento (`src/components/eventos/`), `src/lib/barrera-omnivision.ts` (sin cambio de llaves).
- **Datos**: una columna nueva en `AccessEvent` para el porqué (migración; los eventos viejos quedan sin porqué y la ficha lo dice).
- **Procesos PM2 a reiniciar**: `omniaccess-web`, `omniaccess-webhooks` y el proceso que hospeda la relectura (`vision-worker.js`).
- **Páginas a verificar**: `/admin/monitor-lpr`, `/admin/history` (ficha de un evento), `/admin/procesamiento-lpr`, `/admin/notificaciones` (reglas LPR).
- **Barreras**: cambia a quién le abre una cámara RTSP con «Abre la barrera». En el lab la llave del servidor está puesta: antes de desplegar se revisa qué cámaras tienen `lprAbre`.
- **Reglas de aviso existentes**: las reglas LPR de tipo «permitido» empiezan a dispararse con lecturas ANPR, y las de «denegado» dejan de dispararse con residentes. Hay que avisarlo antes de desplegar.

### Out of scope
- **Escribir en las cámaras.** No se sincronizan proveedores ni invitados a la lista de la lectora, ni se le manda abrir a una lectora ANPR. Eso es la etapa siguiente y en producción necesita el OK de Nico por acción.
- Puerta única y salida libre (`computo-de-paso-y-apertura`).
- La bandeja de dudosas, la salud de lectura por cámara y el antirrebote persistente (los otros pendientes premium).
- Prender la corrección por prefijo: sigue en sombra.
- Cambiar la precedencia del modo «lista negra» del sitio (`MODE_LPR`): queda como hoy.
- Rehacer los eventos ya guardados.
