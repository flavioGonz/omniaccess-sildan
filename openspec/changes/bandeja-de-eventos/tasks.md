# Tasks

## 1. Bandeja

- [x] 1.1 `lib/bandeja.ts`: cliente de cada equipo (área raíz → grabador → sin cliente) y ficha en `BANDEJA_CLIENTES`.
- [x] 1.2 `/api/bandeja` GET (eventos con cliente, clientes) y POST (ficha).
- [x] 1.3 `/admin/bandeja`: clientes, cola de casos, detalle, decisión por caso, teclado, sonido, ficha del cliente.
- [x] 1.4 Menú y permiso (`intrusion`).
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
