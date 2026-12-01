# Design

## Context

Ver `proposal.md` (Why) para las cuatro copias de la regla y en qué difieren. Lo que condiciona el diseño:

- **Dos familias de procesos.** `server.js` (webhooks) y `vision-relectura.js` son CommonJS y reciben el `prisma` de quien los llama; la aplicación (`src/`) es TypeScript. El proyecto ya comparte librerías de la raíz desde `src/` con `require("../../lib-x.js") as {…}` (ocho casos: `lib-rostros`, `lib-topfly`, `lib-geometria-lpr`…), así que una sola fuente es posible sin inventar nada.
- **La lectora ANPR abre sola.** El aviso llega después de que la cámara decidió con su lista; el servidor registra, no acciona. La única apertura del servidor es `abrirPorLectura` (`src/lib/barrera-omnivision.ts`), con tres llaves.
- **El evento guarda texto.** `AccessEvent.details` es una cadena que varias pantallas leen con expresiones regulares (`Metodo:`, `Confianza:`, `PlateRect:`, `Barrera:`). No se puede romper.
- **El invitado se reconoce con tolerancia.** `matchInvitedPlate` acepta hasta dos letras de diferencia, para registrar la entrada aunque el lector se equivoque.
- **Lo que ya existe y se reutiliza:** `lib-lista-negra.js` / `src/lib/lista-negra.ts` (lista negra), `lib-proveedores.js` (`proveedorPorChapa`, horario con media hora de margen), el ajuste `MODE_LPR`.

## Goals / Non-Goals

**Goals:**
- Que la regla esté escrita una vez y que una prueba falle si alguien la vuelve a escribir en otro lado.
- Que el porqué sea un dato (estructurado), no una frase: se puede filtrar, contar y traducir.
- Que desplegarlo no cambie ningún evento ya guardado ni rompa quien lee `details`.

**Non-Goals:**
- Accionar una lectora ANPR ni escribir en su lista.
- Reemplazar `details`: se sigue escribiendo como hoy.
- Unificar el antirrebote de los dos caminos.

## Decisions

### D1. La regla es una función pura; los hechos se juntan aparte
`lib-decision-lpr.js` (CommonJS, sin dependencias) exporta dos cosas:

- `decidir(hechos)` → `{ decision, regla, evento, de, parecida }`. Pura: recibe lo que se sabe de la matrícula y devuelve la decisión. Sin base, sin reloj, sin red.
- `hechosDe(prisma, chapa, instante, { camara })` → los hechos: lista negra, lo que dijo la cámara, modo del sitio, credencial del padrón, proveedor de lote y si está en horario, invitado vigente (exacto) e invitado parecido.

`src/lib/decision-lpr.ts` la trae con `require` y le pone tipos, como hacen las otras ocho.

*Por qué no dos copias con una prueba de paridad* (el patrón de `lib-chapa.js` ↔ `formato-chapa.ts`): ése es el patrón que produjo este problema. Con `require` ya probado en el proyecto, la copia no tiene justificación.

*Por qué separar hechos de regla:* la regla se prueba con una tabla de casos sin base, y los cuatro caminos difieren sólo en cómo juntan los hechos (la corrección a mano no tiene «lo que dijo la cámara»; la relectura tampoco).

### D2. El porqué va en una columna JSON nueva, `AccessEvent.porque`
Forma: `{ v: 1, regla, camino, de: { tipo, nombre, lote, anfitrion } | null, camara: "blanca" | "negra" | null, barrera: { que, detalle } | null, parecida: { a, de } | null, antes: { decision, regla } | null }`.

- `regla`: `lista-negra` · `camara-negra` · `modo-lista-negra` · `camara-blanca` · `padron` · `proveedor` · `proveedor-fuera-de-horario` · `invitado` · `desconocida` · `sin-lectura`.
- `camino`: `ANPR` · `RTSP` · `MANUAL` · `RELECTURA`.
- La frase que ve la persona se arma al mostrar (`src/lib/decision-lpr.ts`, `fraseDelPorque`), no se guarda: así se puede mejorar el texto sin tocar datos.

*Alternativa descartada: seguir en `details`.* Es lo que hay y no se puede consultar («¿cuántos invitados entraron por ANPR sin que abriera la barrera?»).
*Alternativa descartada: una tabla aparte.* Un evento tiene un solo porqué vigente; una tabla agrega un join a cada ficha para nada. El «antes» de una reevaluación cabe en el mismo JSON.

`details` se sigue escribiendo igual que hoy (mismas claves, mismo orden) para no romper a quien lo lee.

### D3. El invitado permite sólo con la matrícula exacta
`matchInvitedPlate` sigue tolerando dos letras para **registrar** la entrada y avisar al anfitrión, como hoy. Para **decidir**, `hechosDe` distingue `invitado` (exacto) de `invitadoParecido`. Sólo el exacto permite; el parecido queda en `porque.parecida` y el evento sigue DENEGADO.

*Por qué:* permitir ahora puede abrir una barrera (D5). Dos letras de tolerancia sobre siete es demasiado para abrir: «SBA1234» y «SBA1284» son dos autos distintos.

### D4. Lo que dijo la cámara es un hecho más, y pesa donde pesaba
La lista negra de la cámara deniega (regla 2) y su lista blanca permite (regla 4), como hoy en `server.js`. La lista negra del sistema sigue por encima de las dos. Cuando la cámara permite una matrícula que no es de nadie, la regla es `camara-blanca` con `de: null`: es un desfasaje entre la lista de la cámara y el padrón, y queda a la vista.

La corrección a mano y la relectura no tienen este hecho. Al reevaluar, **se conserva** el `camara` que el evento ya tenía guardado: si la cámara abrió, abrió, aunque después se corrija la matrícula.

### D5. Abrir sigue siendo de `abrirPorLectura`, sin llaves nuevas
`registrarPasoPorAcceso` ya le pasa la decisión. No cambia la función: cambia que la decisión ahora puede ser PERMITIDO para un proveedor o un invitado. Se agrega al porqué `barrera`.

Para ANPR, `barrera.que` sale de lo que informó la cámara: `abrio-la-camara` (lista blanca), `la-camara-no-la-tiene` (PERMITIDO por el servidor sin lista blanca), `no-corresponde` (DENEGADO).

### D6. El evento de las reglas sale de la regla, no de la credencial
`decidir` devuelve `evento`: `ALLOW` si PERMITIDO; `UNKNOWN` si la regla es `desconocida` o `sin-lectura`; `DENY` en el resto. Los dos caminos usan ese valor. Reemplaza la comparación con `"GRANTED"`/`"ALLOW"` de `server.js` y el `credential ? … : "UNKNOWN"` de `paso-por-acceso.ts`.

### D7. Orden de despliegue: primero registrar, después decidir
Dos pasos, para medir antes de cambiar comportamiento:

1. **Sombra.** Los cuatro caminos llaman a la regla nueva y guardan `porque`, pero la decisión que se escribe es la de hoy. `porque.antes` no se usa; se agrega un campo transitorio `nueva: { decision, regla }` cuando difiere. Se cuenta cuántos eventos cambiarían y por qué regla.
2. **Prender.** Con esa cuenta a la vista y el OK de Nico, la decisión pasa a ser la de la regla. El interruptor es un ajuste (`DECISION_LPR_UNICA`), por defecto apagado: volver atrás es apagarlo, sin redeploy.

*Por qué no directo:* cambia a quién se le abre una barrera y qué reglas de aviso se disparan. Es el mismo criterio que la corrección por prefijo.

## Risks / Trade-offs

- **Una barrera se abre para alguien que antes no** → Sólo cámaras con `lprAbre` en un servidor con `OMNI_ABRE_BARRERAS=si`; la tarea 1.1 las lista antes de tocar nada; D7 lo deja apagado hasta medir; el invitado exige matrícula exacta (D3).
- **Las reglas de aviso cambian de volumen** (ALLOW empieza a llegar por ANPR, DENY deja de llegar por residentes) → La etapa de sombra cuenta cuántos avisos por regla habría habido; se le muestra a Nico antes de prender.
- **`server.js` es el camino de la barrera y no tiene pruebas de integración** → La regla se prueba aparte con tabla de casos; en `server.js` el cambio es reemplazar el bloque de decisión por una llamada, y en sombra se compara contra la decisión vieja en cada evento real.
- **Una consulta más por lectura** (invitados vigentes) → `matchInvitedPlate` ya se hace hoy después de guardar; se adelanta, no se suma. Se mide el tiempo de `hechosDe` en el lab.
- **El JSON del porqué queda viejo si cambia la forma** → Lleva `v: 1`; la frase tolera versiones que no conoce diciendo «explicación guardada con otra versión».
- **Invitado PERMITIDO en ANPR sin que la barrera abra** puede confundir a la guardia → La ficha lo dice con todas las letras, y es el argumento para la etapa siguiente (escribir en la cámara).

## Migration Plan

1. Migración: `AccessEvent.porque Json?`. Sin relleno hacia atrás.
2. Desplegar con `DECISION_LPR_UNICA` apagado (sombra). Reiniciar `omniaccess-web`, `omniaccess-webhooks` y el proceso de la relectura.
3. Medir una semana en el lab: eventos cuya decisión cambiaría, por regla y por camino; avisos que cambiarían.
4. Con el OK de Nico, prender el ajuste en el lab. Verificar con lecturas reales.
5. Producción (San Nicolás): sólo cuando Nico lo diga, repitiendo 2 a 4.

**Volver atrás:** apagar `DECISION_LPR_UNICA`. La columna `porque` puede quedar; nadie depende de ella para decidir.

## Open Questions

- ¿La ficha del evento muestra el porqué a todos los roles o sólo a quien ve el padrón? (El porqué nombra al anfitrión y al lote.) No cambia la regla ni las tareas: se resuelve al hacer la ficha, con el permiso que ya protege esos datos.
