# Spec Delta

## Purpose

Define los puntos de instalación del barrio — postes y columnas con su posición GPS — donde se montan las cámaras y las cajas de conexión, cómo se ubican y se editan sobre el mapa, y cómo guardan su material fotográfico.

## ADDED Requirements

### Requirement: Punto de instalación con ubicación y tipo
El sistema SHALL guardar cada punto de instalación con su posición GPS (latitud y longitud), su tipo (poste o columna), su administración y una nota libre opcional, como una entidad propia independiente del mapa dibujado.

#### Scenario: Alta de un punto
- **WHEN** un usuario con permiso de edición crea un punto en el mapa con tipo «poste»
- **THEN** el punto queda guardado con su latitud, longitud, tipo y la administración elegida, y aparece en el mapa

#### Scenario: Punto sin administración
- **WHEN** se crea un punto sin elegir administración
- **THEN** el punto se guarda como «sin administración» y se muestra en el color gris reservado para eso

### Requirement: Un punto aloja varias cámaras y cajas
Un punto de instalación SHALL poder alojar cero, una o varias cámaras instaladas y cero, una o varias cajas de conexión, y el mapa MUST mostrar cuántas tiene.

#### Scenario: Poste con tres cámaras
- **WHEN** un punto tiene tres cámaras instaladas asociadas
- **THEN** el mapa indica que el punto tiene 3 cámaras y cada una se dibuja partiendo desde ese punto

### Requirement: Mover un punto arrastrándolo
En modo edición, un usuario con permiso SHALL poder arrastrar un punto a una nueva posición y soltarlo, y la nueva posición MUST quedar guardada sin otro paso. Las cámaras y cajas del punto MUST moverse con él.

#### Scenario: Arrastrar un poste
- **WHEN** el usuario arrastra un poste con dos cámaras y lo suelta 5 metros más al norte
- **THEN** el poste queda guardado en la posición nueva y sus dos cámaras se dibujan desde ahí, conservando su orientación

#### Scenario: Sin permiso de edición
- **WHEN** un usuario con sólo permiso de ver el mapa intenta arrastrar un punto
- **THEN** el punto no se mueve y no se guarda ningún cambio

### Requirement: Menú contextual del punto
Cada punto SHALL ofrecer un menú contextual con, como mínimo: centrar el mapa en él, abrir su galería, cambiar su administración, cambiar su tipo, agregar una cámara, agregar una caja, y borrarlo.

#### Scenario: Cambiar la administración desde el menú
- **WHEN** el usuario abre el menú de un punto y elige la administración «6ª Etapa»
- **THEN** el punto pasa a esa administración y se repinta con su color

### Requirement: Borrar un punto con contenido pide confirmación
Borrar un punto que tiene cámaras, cajas o material en su galería MUST pedir confirmación indicando qué se pierde, y no SHALL borrar nada si el usuario cancela.

#### Scenario: Borrar un poste con fotos
- **WHEN** el usuario pide borrar un poste que tiene 4 fotos en su galería y 2 cámaras
- **THEN** el sistema avisa que se borran 2 cámaras y 4 archivos, y sólo borra si el usuario confirma

### Requirement: Galería de fotos del punto
Cada punto SHALL tener su galería de fotos y videos (instalación, lo que ve cada cámara, alturas, condiciones), con las mismas reglas de tamaño, tipo y permisos que la galería de garitas, y el sistema MUST rechazar material dirigido a un punto que no existe.

#### Scenario: Subir una foto al punto
- **WHEN** un usuario con permiso de galería sube una foto al punto #12
- **THEN** la foto queda en la galería de ese punto y el contador del punto aumenta

#### Scenario: Punto inexistente
- **WHEN** llega una subida para un identificador de punto que no existe
- **THEN** el sistema la rechaza y no deja ningún archivo guardado

### Requirement: Migración de los puntos ya relevados
Al introducir la entidad, el sistema SHALL migrar los puntos ya cargados en el mapa conservando su número de orden, su posición, su administración y su galería, sin perder ninguno.

#### Scenario: Los 96 puntos migrados
- **WHEN** se aplica la migración sobre un mapa con 96 puntos cargados
- **THEN** existen 96 puntos de instalación con las mismas posiciones y administraciones, y sus fotos siguen visibles
