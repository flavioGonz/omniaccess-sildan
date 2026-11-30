# Tasks

## 1. Medir antes de tocar

- [ ] 1.1 Listar en el lab (sólo lectura) las cámaras con `lprAbre` y si el servidor tiene `OMNI_ABRE_BARRERAS=si`: son las únicas barreras que este cambio puede abrir distinto. Verificación: la lista queda anotada en el doc del proyecto, con nombre de cámara y sin credenciales.
- [ ] 1.2 Contar en el lab (sólo lectura, 30 días) cuántos eventos cambiarían: proveedores en horario leídos por RTSP, invitados vigentes con matrícula exacta y con matrícula parecida, y eventos ANPR con chapa que hoy se informan a las reglas como `DENY`. Verificación: las cuentas quedan en el doc del proyecto.
- [ ] 1.3 Contar cuántas reglas de aviso LPR escuchan `ALLOW`, `DENY` y `UNKNOWN`, para saber qué avisos van a cambiar. Verificación: cuenta por tipo en el doc.

## 2. La regla, en un solo lugar

- [ ] 2.1 Crear `lib-decision-lpr.js` con `decidir(hechos)` (pura) según el orden de la spec, devolviendo `{ decision, regla, evento, de, parecida }`. Verificación: `tests/decision-lpr.test.ts` con una tabla de casos que cubre los ocho escalones, la lectura sin matrícula, el residente que además es proveedor, y el invitado parecido; `node scripts/probar.js` pasa.
- [ ] 2.2 Agregar `hechosDe(prisma, chapa, instante, { camara })`: lista negra, modo del sitio, credencial, proveedor (`proveedorPorChapa`), invitado exacto e invitado parecido. Verificación: prueba con un `prisma` de mentira que comprueba qué consulta cada hecho y que el invitado vencido o rechazado no cuenta.
- [ ] 2.3 Crear `src/lib/decision-lpr.ts`: trae la librería con `require`, le pone tipos y exporta `fraseDelPorque(porque)`. Verificación: pruebas de la frase para cada regla, para un porqué de otra versión y para un evento sin porqué; `npx tsc --noEmit` limpio.
- [ ] 2.4 Agregar una prueba que falle si `server.js`, `paso-por-acceso.ts`, `history.ts` o `vision-relectura.js` vuelven a decidir por su cuenta (buscan `MODE_LPR` o asignan `"GRANT"` fuera de la librería). Verificación: la prueba pasa después del grupo 4 y falla si se restaura el bloque viejo.

## 3. El porqué en el evento

- [ ] 3.1 Sumar `AccessEvent.porque Json?` al schema (comentarios `//` y `///`) con su migración SQL a mano. Verificación: `prisma validate` y `prisma generate` sin errores; la migración sólo agrega una columna que admite nulo.
- [ ] 3.2 Mostrar el porqué en la ficha del evento (`src/components/eventos/`): la frase, qué pasó con la barrera, y «este evento no tiene la explicación guardada» cuando falta. Verificación: captura en el arnés con un evento de cada regla y uno viejo, en claro y oscuro.

## 4. Los cuatro caminos, en sombra

- [ ] 4.1 `server.js` (ANPR): juntar los hechos con lo que dijo la cámara, llamar a la regla y guardar `porque` con `nueva` cuando difiere de la decisión de hoy. La decisión escrita no cambia. Verificación: `node -c server.js`; en el lab, los eventos nuevos tienen `porque` y ninguno cambió de decisión respecto de la regla vieja.
- [ ] 4.2 `src/lib/paso-por-acceso.ts` (RTSP): lo mismo. Verificación: prueba de `registrarPasoPorAcceso` con el ajuste apagado: la decisión es la de hoy y `porque.nueva` aparece para un proveedor en horario.
- [ ] 4.3 `setEventPlate` y `validarPorPadron`: lo mismo, conservando el `camara` que el evento ya tenía. Verificación: pruebas de las dos con el ajuste apagado.
- [ ] 4.4 Desplegar en el lab con `DECISION_LPR_UNICA` apagado y reiniciar `omniaccess-web`, `omniaccess-webhooks` y el proceso de la relectura. Verificación: build terminado, `/api/health` 200, pm2 en línea, sin errores nuevos en los logs.
- [ ] 4.5 Medir una semana en el lab: eventos con `porque.nueva`, por regla y por camino. Verificación: las cuentas quedan en el doc del proyecto y se le muestran a Nico.

## 5. Prender la regla

- [ ] 5.1 Con el ajuste `DECISION_LPR_UNICA` prendido, los cuatro caminos escriben la decisión de la regla, y `porque.antes` guarda la anterior en las reevaluaciones. Verificación: las pruebas del grupo 4 con el ajuste prendido: proveedor en horario por RTSP queda PERMITIDO, invitado exacto PERMITIDO, invitado parecido DENEGADO.
- [ ] 5.2 El evento de las reglas de aviso sale de `decidir` en los dos caminos. Verificación: prueba que comprueba `ALLOW` para un residente por ANPR, `ALLOW` para un invitado por RTSP y `UNKNOWN` para una desconocida por los dos.
- [ ] 5.3 `registrarPasoPorAcceso` anota `porque.barrera` con lo que devolvió `abrirPorLectura`; ANPR lo anota con lo que dijo la cámara. Verificación: pruebas con la llave del servidor puesta y sin ella.
- [ ] 5.4 Sumar el interruptor a Ajustes, con su explicación y la cuenta de la tarea 4.5 al lado. Verificación: captura en el arnés.
- [ ] 5.5 Con el OK de Nico, prender el ajuste en el lab y comprobar con lecturas reales: un residente, un proveedor en horario y un invitado. Verificación: los tres eventos tienen la decisión y el porqué esperados; se anota qué pasó con cada barrera.

## 6. Verificación final

- [ ] 6.1 `node scripts/probar.js` y `npx tsc --noEmit` limpios; build en el lab DONE_0; HTTP 200 en `/api/health`; `/admin/monitor-lpr`, `/admin/history`, `/admin/procesamiento-lpr` y `/admin/notificaciones` responden; pm2 en línea y sin errores nuevos. Verificación: la salida de los comandos, anotada en el doc del proyecto.
- [ ] 6.2 Escribir el doc del proyecto (`claude/motor-unico-decision-lpr-<fecha>.md`) con lo medido, lo que cambió y cómo volver atrás, y actualizar `claude/pendientes-lpr-premium.md` (puntos 1 y 2). Verificación: los dos docs existen en el proyecto.

## Workflow follow-up

- Producción (San Nicolás): sólo cuando Nico lo diga, repitiendo 4.4, 4.5 y 5.5.
- Etapa siguiente, cambio aparte: que la lectora ANPR le abra a proveedores e invitados (sincronizar su lista con vigencia, o accionarla desde el servidor). Necesita el OK de Nico por acción.
