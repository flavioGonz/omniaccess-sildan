# Tasks

## 1. Bandeja

- [x] 1.1 `lib/bandeja.ts`: cliente de cada equipo (área raíz → grabador → sin cliente) y ficha en `BANDEJA_CLIENTES`.
- [x] 1.2 `/api/bandeja` GET (eventos con cliente, clientes) y POST (ficha).
- [x] 1.3 `/admin/bandeja`: clientes, cola de casos, detalle, decisión por caso, teclado, sonido, ficha del cliente.
- [x] 1.4 Menú y permiso (`intrusion`).
- [x] 1.7 Clientes explícitos: `INTRUSION_CLIENTES` (ficha, color, grabadores y áreas), `/api/clientes` y pantalla Intrusión → Clientes (`/admin/clientes`) con los equipos sin cliente como sugerencias.
- [x] 1.8 Consola v2 (enfoque de central receptora con verificación por video): cifras del turno, cola de casos con miniatura y espera, escenario con Evento / En vivo / Grabación en el mismo lugar, tira de señales, decisión fija abajo con nota, panel del sitio (contactos en orden, directivas, actividad de la cámara).
- [ ] 1.5 Verificar con sesión en `omniaccess.sst.uy`: carga, evento nuevo en vivo, decidir, ficha del cliente.
- [ ] 1.6 Cuando esté aprobada: `/admin/monitor-intrusion` redirige a la bandeja y sale del menú.

## 2. Visor

- [ ] 2.1 Reemplazar `LiveModal` en monitor de intrusión, `BarrioMap`, `VerGrabacion` e `ImportarCanalesNvr`.

## 3. Calibrador

- [ ] 3.1 Horario por analítica en el calibrador nuevo (`HorarioArmado` hoy vive en la pantalla vieja).
- [ ] 3.2 Leer y escribir el horario en el NVR Dahua (`VideoAnalyseRule[..].EventHandler.TimeSection`). Verificar releyendo.

## 4. Carga

- [x] 4.1 Calibrador: isotipo animado y lo dibujado oculto hasta tener imagen.
- [ ] 4.2 Repasar las pantallas de intrusión y video que cargan con piezas propias.

## 5. Registro automático de Dahua (el grabador llama al centro)

- [x] 5.1 `dahua-registro.js` (pm2): recibe el registro, entra por DVRIP, mantiene el canal, se suscribe a eventos y los pasa a `dahua-events.js` por `/internal/dahua-evento` (una detección aunque lleguen por las dos vías).
- [x] 5.2 Ajuste `DAHUA_REGISTRO` (activo, puerto, ID por grabador), `/api/dahua/registro` y su sección en Ajustes → Drivers → Dahua. El puerto se cambia sin reiniciar.
- [ ] 5.3 Foto del evento sin llegar al grabador (subida HTTP del equipo): en estudio.
- [ ] 5.4 Video por el canal: sin resolver.
