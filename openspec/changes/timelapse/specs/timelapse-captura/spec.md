# Spec Delta

## Purpose

Sacar solas, cada cierto tiempo, las fotos de un timelapse desde cualquier equipo y por cualquier vía,
saber cuáles faltaron y recuperarlas del almacenamiento del equipo, sin llenar el servidor.

## ADDED Requirements

### Requirement: Programar un timelapse
El sistema SHALL permitir crear un timelapse con nombre, una o más cámaras (equipos o canales de
grabador), un intervalo entre fotos, las horas y los días en que saca, y una fecha o cantidad de
fotos de fin opcional. Un timelapse se MUST poder pausar, reanudar, editar y terminar.

#### Scenario: Timelapse de una cámara en horario de obra
- **WHEN** se crea un timelapse con una cámara, una foto cada 5 minutos, de lunes a sábado de 7 a 19
- **THEN** el sistema saca una foto de esa cámara cada 5 minutos dentro de ese horario y ninguna fuera de él

#### Scenario: Varias cámaras con el mismo reloj
- **WHEN** un timelapse tiene varias cámaras
- **THEN** todas comparten los mismos instantes de foto, para poder mostrarse sincronizadas

#### Scenario: Pausar
- **WHEN** se pausa un timelapse
- **THEN** deja de sacar fotos y de anotar huecos hasta que se reanuda, y sus fotos y videos no se tocan

### Requirement: Sacar la foto por cualquier vía
El sistema SHALL sacar cada foto por la vía que tenga el equipo: su dirección, el registro P2P de
Dahua o el túnel ISUP de Hikvision, sin que el timelapse tenga que saber cuál es. La foto guardada
MUST ser la de alta calidad del equipo y llevar el instante en que se sacó.

#### Scenario: Cámara con dirección propia
- **WHEN** toca una foto de una cámara o un canal alcanzable por su dirección
- **THEN** la foto se guarda con origen «en vivo»

#### Scenario: Equipo Dahua por P2P
- **WHEN** toca una foto de un equipo Dahua que sólo llega por P2P y está conectado
- **THEN** la foto se guarda con origen «en vivo», sin necesitar dirección ni puertos abiertos en el sitio

#### Scenario: Equipo Hikvision por ISUP
- **WHEN** toca una foto de un canal de un equipo Hikvision adoptado por ISUP y está conectado
- **THEN** la foto se guarda con origen «en vivo»

### Requirement: Anotar lo que faltó
Cuando una foto programada no se puede sacar, el sistema SHALL anotar ese instante como un hueco, con
el motivo, y MUST NOT inventar una foto ni repetir la anterior en su lugar.

#### Scenario: Sitio sin conexión
- **WHEN** toca una foto y el equipo no contesta por ninguna vía
- **THEN** queda anotado un hueco para esa cámara y ese instante, con el motivo «sin conexión»

#### Scenario: El hueco se ve
- **WHEN** se abre un timelapse que tiene huecos
- **THEN** se ve cuántos tiene cada cámara, de cuándo son y si todavía se pueden recuperar

### Requirement: Recuperar los huecos del almacenamiento del equipo
Cuando el equipo vuelve a estar al alcance, el sistema SHALL rellenar sus huecos pendientes: primero
con una foto que el equipo tenga guardada en su disco o micro SD cerca de ese instante; si no la hay,
con el cuadro de su grabación en ese instante. Cada foto recuperada MUST indicar su origen («foto del
equipo» o «de la grabación») y conservar el instante original, no el de la recuperación.

#### Scenario: Se recupera de la grabación
- **WHEN** un equipo vuelve después de un corte y tiene grabado el instante de un hueco
- **THEN** el hueco se rellena con el cuadro de esa grabación, con origen «de la grabación»

#### Scenario: Se recupera de una foto guardada en el equipo
- **WHEN** el equipo tiene una foto guardada a menos de medio intervalo del instante de un hueco
- **THEN** el hueco se rellena con esa foto, con origen «foto del equipo», antes de probar con la grabación

#### Scenario: El equipo no grabó ese momento
- **WHEN** el equipo no tiene foto ni grabación del instante de un hueco
- **THEN** el hueco queda marcado «no recuperable», con el motivo, y no se vuelve a intentar

#### Scenario: La recuperación no ahoga al sitio
- **WHEN** un equipo vuelve con muchos huecos pendientes
- **THEN** se recuperan de a pocos, sin frenar las fotos en vivo de ese timelapse ni la recepción de eventos

### Requirement: Captura programada en el equipo, opcional y con confirmación
El sistema SHALL ofrecer, por cámara, activar en el equipo la captura periódica en su disco o micro
SD. Activarla o desactivarla cambia la configuración de un equipo de un cliente, así que MUST pedir
una confirmación explícita de una persona con el permiso correspondiente y MUST dejar anotado quién
la activó y cuándo. Sin esa confirmación, el sistema MUST NOT escribir nada en el equipo.

#### Scenario: Sin confirmar no se toca el equipo
- **WHEN** se crea un timelapse y nadie pidió la captura en el equipo
- **THEN** el sistema no cambia la configuración de ningún equipo

#### Scenario: Activarla en una cámara
- **WHEN** una persona con el permiso confirma activar la captura en el equipo para una cámara
- **THEN** el equipo queda configurado para guardar fotos periódicas y la ficha lo muestra, con quién y cuándo

#### Scenario: El equipo no lo soporta
- **WHEN** se pide activar la captura en un equipo que no la soporta o que la rechaza
- **THEN** se informa el motivo y el timelapse sigue recuperando de la grabación

### Requirement: Cuidar el espacio
El sistema SHALL mantener las fotos de todos los timelapses dentro de un tope de espacio configurable,
borrando primero las más viejas que ya están en un video armado. MUST NOT borrar un video armado por
falta de espacio, y MUST avisar en la sección cuando el tope está por alcanzarse.

#### Scenario: Se llega al tope
- **WHEN** las fotos alcanzan el tope de espacio
- **THEN** se borran las más viejas que ya forman parte de un video, y los videos quedan

#### Scenario: No hay qué borrar
- **WHEN** se llega al tope y todas las fotos son de días que todavía no tienen video
- **THEN** no se borra nada, los timelapses dejan de sacar fotos y la sección lo dice

### Requirement: Estado a la vista
El sistema SHALL mostrar por timelapse y por cámara: fotos sacadas, huecos pendientes, recuperadas y
de dónde, no recuperables, la próxima foto, el espacio que ocupa y el último error con su motivo.
Lo que no se sabe MUST mostrarse como «no se sabe», no como cero.

#### Scenario: Una cámara dejó de dar foto
- **WHEN** una cámara lleva varias fotos seguidas sin poder sacarse
- **THEN** la ficha lo muestra con el motivo y desde cuándo

### Requirement: Roles y permisos
El sistema SHALL separar tres permisos: ver los timelapses y sus videos, crear y editar timelapses, y
activar la captura en un equipo. Un enlace de pantalla MUST NOT poder crear, editar ni tocar equipos.

#### Scenario: Sin permiso de edición
- **WHEN** un usuario con permiso sólo de ver abre la sección
- **THEN** ve los timelapses y descarga los videos, y no se le ofrece crear, editar ni borrar

#### Scenario: Sin sesión
- **WHEN** se piden las fotos o los videos de un timelapse sin sesión
- **THEN** el pedido se rechaza
