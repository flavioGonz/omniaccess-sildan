
## Auditoría (/admin/audit) — rehacer entera

12/12/2026, Mauricio: «esto es viejo y mal gestionado, hay que rehacer toda esta sección de auditoría».
Hoy es «Auditoría de Hardware»: una tabla de equipos con un «Inspector de eventos» en ventana modal,
todo en mayúsculas, con columnas de sincronización que en una instalación de intrusión no dicen nada
(«Sin link», «Sincronizables 0»). Pendiente, sin empezar: definir qué se audita (quién hizo qué en el
panel, cambios en equipos, armado y silencios) y rehacerla con el diseño actual, sin modal.

## Cámaras térmicas de Avedil (anotado el 13/12/2026, pedido de Mauricio)

En el cliente Avedil hay cámaras inteligentes térmicas. Mauricio: «creo que podríamos integrarlas, mejorar el driver y
contemplar modelos térmicos, entender su analítica y también poder calibrarlas». Sin empezar. Lo primero es MEDIR qué
modelos son y qué entregan (hoy entran como canales del grabador Dahua de Avedil): qué eventos y qué datos de
temperatura publican por el grabador y cuáles sólo hablando directo con la cámara, y si la calibración (reglas de
temperatura, emisividad, puntos y áreas de medición) se puede leer y escribir desde afuera. Cambiar la configuración
de una cámara de un cliente se pregunta antes. Al tocar el driver, actualizar su PDF.
