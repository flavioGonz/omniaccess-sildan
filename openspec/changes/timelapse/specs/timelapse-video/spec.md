# Spec Delta

## Purpose

Convertir las fotos de un timelapse en un video con la marca de OmniAccess, de una cámara o de varias
sincronizadas, que se arma solo cada día y también a pedido, y se puede ver y descargar.

## ADDED Requirements

### Requirement: Video de una cámara
El sistema SHALL armar, de las fotos de una cámara en un rango, un video con la apertura y el cierre
de la marca, el nombre del timelapse, la fecha y la hora de cada cuadro en pantalla y la marca de
agua. La duración se MUST poder elegir (o la velocidad), y el sistema ajusta cuántas fotos por segundo usa.

#### Scenario: Un día en un minuto
- **WHEN** se pide el video de una cámara para un día, con duración de un minuto
- **THEN** se obtiene un video de un minuto más la apertura y el cierre, con el reloj de las fotos avanzando en pantalla

#### Scenario: Faltan fotos en el rango
- **WHEN** el rango tiene huecos no recuperados
- **THEN** el video se arma con lo que hay, el reloj en pantalla salta en esos tramos y el resumen del video dice cuántas fotos faltaron

#### Scenario: No hay fotos
- **WHEN** se pide un video de un rango sin ninguna foto
- **THEN** no se arma nada y se informa que no hay fotos en ese rango

### Requirement: Video de varias cámaras sincronizadas
El sistema SHALL armar el video de varias cámaras de un timelapse con el mismo reloj, en tres
disposiciones a elegir: mosaico sincronizado, recorrido cámara por cámara y principal con miniaturas.
Cada cámara MUST llevar su nombre, y los pases entre escenas MUST ser transiciones animadas, no cortes secos.

#### Scenario: Mosaico
- **WHEN** se elige «mosaico» con cuatro cámaras
- **THEN** las cuatro se ven a la vez, cada una con su nombre, avanzando con un único reloj

#### Scenario: Recorrido
- **WHEN** se elige «recorrido»
- **THEN** el video muestra el rango completo de cada cámara, una detrás de otra, con su nombre y una transición entre cámaras

#### Scenario: Principal con miniaturas
- **WHEN** se elige «principal con miniaturas»
- **THEN** una cámara ocupa el cuadro grande y las demás se ven chicas al costado, y la principal va rotando

#### Scenario: A una cámara le falta un instante
- **WHEN** en un instante una de las cámaras no tiene foto
- **THEN** esa cámara mantiene su última foto, marcada como «sin imagen nueva», y las demás siguen avanzando

### Requirement: Video diario automático
El sistema SHALL armar solo, cada día, el video del día anterior de cada timelapse activo que lo tenga
pedido, después de intentar recuperar los huecos de ese día. Si después se recuperan más fotos de ese
día, el video se MUST poder volver a armar.

#### Scenario: Día cerrado
- **WHEN** termina un día y el timelapse tiene el video diario activado
- **THEN** de madrugada queda armado el video de ese día y aparece en la lista del timelapse

#### Scenario: Se recuperaron fotos después
- **WHEN** un día ya tiene video y más tarde se recuperan fotos de ese día
- **THEN** la ficha lo indica y ofrece volver a armarlo

### Requirement: Armar sin frenar al servidor
El sistema SHALL armar los videos de a uno, con prioridad baja, y MUST mostrar el avance de cada uno
(en cola, armando con su porcentaje, listo o falló con su motivo). Un video que falla MUST NOT
dejar a los demás sin armarse.

#### Scenario: Varios pedidos a la vez
- **WHEN** se piden tres videos seguidos
- **THEN** se arman uno detrás de otro y cada uno muestra su lugar en la cola y su avance

#### Scenario: Falla al armar
- **WHEN** un video no se puede armar
- **THEN** queda marcado «falló» con el motivo, se puede reintentar, y la cola sigue

### Requirement: Ver, descargar y borrar
El sistema SHALL listar los videos de cada timelapse con su rango, disposición, duración, tamaño y
cuántas fotos faltaron, y permitir verlos en la página, descargarlos y borrarlos. Borrar un video
MUST pedir confirmación y MUST NOT borrar las fotos.

#### Scenario: Descargar
- **WHEN** un usuario con permiso de ver descarga un video
- **THEN** obtiene un archivo MP4 que se reproduce en cualquier teléfono o computadora

#### Scenario: Borrar un video
- **WHEN** se confirma borrar un video
- **THEN** el video se quita y las fotos con que se armó siguen ahí
