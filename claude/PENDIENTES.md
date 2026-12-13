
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

## Pedidos del 13/12/2026 que quedaron en cola (Mauricio)

- **Timelapse, lo que sigue**: video MULTICÁMARA (varias perspectivas en un solo video); reproductor mejor, que al dar
  play muestre la apertura y el cierre; línea de tiempo por canal de cámara; audio acoplado y editable; enviar el video
  por Telegram o WhatsApp directo (mandar un WhatsApp se pregunta antes); arrastrar y soltar; subir PNG y WebP
  transparentes como logos para la apertura y el cierre.
- **Fotos de Avedil en baja**: medido el 13/12 — el grabador de Avedil (179.27.94.154) no entrega el flujo PRINCIPAL del
  canal 9 ni a ffmpeg directo en 45 s; el subflujo sí (352×288, 4 s). Hasta resolver eso en el sitio (enlace, límite del
  grabador o subir la resolución del subflujo, que es tocar la configuración del cliente) esas cámaras dan fotos chicas.
- **Plantilla de OSD**: un módulo donde se ubican fecha y hora, nombre de la cámara y textos, y se aplica igual a muchas
  cámaras en lote, para todas las marcas, con interfaz como la del calibrador; y el mismo editor dentro del calibrador de
  cada cámara. Hoy en Dahua el OSD no se lee («La cámara no contestó (ECONNABORTED)»). Es un cambio grande: OpenSpec.
  Aplicar a cámaras de clientes se confirma antes.
- **Salud de los equipos** (el historial de salud de /admin/devices): que funcione con cada driver, también por P2P.
