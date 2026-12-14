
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

- **Timelapse**: hecho el 13/12 (multicámara en mosaico o recorrido, línea de tiempo por cámara, audio, logos propios,
  soltar archivos, reproductor con controles propios y envío por Telegram o WhatsApp). Queda: recuperar huecos desde la
  grabación, el video diario automático, y medir un día entero real en 4K.
- **Fotos de Avedil en baja**: medido el 13/12 — el grabador de Avedil (179.27.94.154) no entrega el flujo PRINCIPAL del
  canal 9 ni a ffmpeg directo en 45 s; el subflujo sí (352×288, 4 s). Hasta resolver eso en el sitio (enlace, límite del
  grabador o subir la resolución del subflujo, que es tocar la configuración del cliente) esas cámaras dan fotos chicas.
- **Plantilla de OSD**: un módulo donde se ubican fecha y hora, nombre de la cámara y textos, y se aplica igual a muchas
  cámaras en lote, para todas las marcas, con interfaz como la del calibrador; y el mismo editor dentro del calibrador de
  cada cámara. Hoy en Dahua el OSD no se lee («La cámara no contestó (ECONNABORTED)»). Es un cambio grande: OpenSpec.
  Aplicar a cámaras de clientes se confirma antes.
- **Salud de los equipos** (el historial de salud de /admin/devices): que funcione con cada driver, también por P2P.

## 14/12 — Colas de operadores (openspec/changes/colas-de-operadores)
- Etapa 1 hecha y desplegada: tomar un evento toma al cliente, aviso a los demás, lo ajeno no se decide.
  **Falta probarla con dos sesiones reales.**
- Etapas 2 (estados y colas), 3 (reparto automático y escalamiento) y 4 (tablero) sin empezar. Quedan por
  decidir con Mauricio: reglas de la pausa y si los administradores entran al reparto.

## 14/12 — Térmicas de Avedil
- Separadas en visible + térmica (dirección `<ip>#2`). Falta lo térmico propio: alerta de fuego y
  temperatura como eventos, y las térmicas en el calibrador (driver nuevo + su PDF).
