# Spec Delta

## Purpose

Modela la red física que lleva el video de cada cámara: cajas estancas metálicas con switches y media converters de fibra a ethernet sin gestión, y los tramos de fibra o cable UTP que las unen. Así se puede recrear y mantener el cableado de cada administración.

## ADDED Requirements

### Requirement: Caja de conexión ubicada
El sistema SHALL guardar cada caja de conexión con su posición: montada en un punto de instalación o en una posición GPS propia. También guarda su material (metálica o plástica), su administración, un nombre corto y una nota. El símbolo en el mapa MUST distinguir la metálica de la plástica.

#### Scenario: Caja en un poste
- **WHEN** el usuario elige «Agregar caja» en el menú del poste #12
- **THEN** la caja queda asociada al poste #12 y se dibuja junto a él con un símbolo distinto al de las cámaras

#### Scenario: Caja suelta
- **WHEN** el usuario coloca una caja en un lugar del mapa donde no hay poste
- **THEN** la caja se guarda con su propia latitud y longitud y se puede arrastrar como cualquier punto

### Requirement: Herramientas de red en la barra del mapa
En modo edición, la barra superior del mapa SHALL ofrecer a quien tiene permiso de infraestructura herramientas para agregar un punto de instalación, agregar una caja estanca y trazar un tramo de fibra o de ethernet haciendo clic en el mapa. Quien no tiene ese permiso MUST no ver las herramientas de red.

#### Scenario: Agregar una caja desde la barra
- **WHEN** el usuario elige la herramienta «Caja» en la barra y hace clic en el mapa
- **THEN** se crea una caja en ese lugar y se abre su ficha para completar material y equipos

#### Scenario: Trazar fibra desde la barra
- **WHEN** el usuario elige «Fibra», toca la caja C-07, hace clic en dos esquinas y toca la caja C-09
- **THEN** queda un tramo de fibra de C-07 a C-09 con esas dos esquinas como vértices

### Requirement: Equipos dentro de la caja
Cada caja SHALL poder listar los equipos que contiene, cada uno con su tipo (switch, media converter, fuente u otro), marca y modelo opcionales, cantidad de puertos opcional, cantidad de unidades y nota. Los equipos no gestionables no se consultan por red: el sistema sólo guarda su inventario.

#### Scenario: Inventario de una caja
- **WHEN** el usuario carga en la caja C-07 un switch de 8 puertos y dos media converters
- **THEN** la ficha de la caja muestra los tres equipos y el mapa indica que la caja tiene 3 equipos

### Requirement: Enlaces entre cajas, cámaras y puntos
El sistema SHALL guardar cada enlace como un tramo entre dos extremos, cada uno una caja, una cámara instalada o un punto de instalación. Cada tramo tiene tipo (fibra o ethernet), administración, vértices intermedios opcionales y una nota.

#### Scenario: Dibujar un tramo de fibra
- **WHEN** el usuario, en modo edición, elige «Conectar con fibra» desde la caja C-07 y hace clic en la caja C-09
- **THEN** queda un enlace de fibra entre C-07 y C-09, dibujado con el estilo de fibra y el color de la administración

#### Scenario: Cámara a su caja
- **WHEN** el usuario conecta por ethernet la cámara 41 con la caja C-07
- **THEN** el mapa muestra el tramo y la ficha de la cámara indica que llega a la caja C-07

### Requirement: Trazado editable del cable
Un usuario con permiso SHALL poder agregar, mover y quitar vértices de un enlace arrastrándolos, para que el dibujo siga el recorrido real del cable. Mover una caja o un punto MUST arrastrar con él el extremo de sus enlaces.

#### Scenario: Seguir la calle
- **WHEN** el usuario arrastra el medio de un tramo recto hasta la esquina por donde pasa el cable
- **THEN** el tramo gana un vértice en la esquina y queda guardado con ese recorrido

#### Scenario: Mover la caja
- **WHEN** el usuario arrastra la caja C-07 a otra posición
- **THEN** todos los tramos que salen de C-07 se redibujan desde la posición nueva

### Requirement: Fibra y ethernet se distinguen a simple vista
El mapa SHALL dibujar la fibra y el cable ethernet con trazos distintos, independientes del color, y MUST incluir una leyenda que los explique. La identificación no depende sólo del color.

#### Scenario: Leyenda visible
- **WHEN** la capa de red está encendida
- **THEN** la leyenda muestra el trazo de fibra y el de ethernet, y los tramos del mapa usan esos trazos

### Requirement: Recorrido de una cámara hasta la cabecera
Desde una cámara instalada, el sistema SHALL poder resaltar en el mapa la cadena de enlaces y cajas que la une hasta la caja marcada como cabecera de su administración, y MUST decir que el recorrido está incompleto cuando se corta.

#### Scenario: Recorrido completo
- **WHEN** el usuario pide «Ver recorrido» en la cámara 41
- **THEN** se resaltan el tramo de la cámara a C-07, el de C-07 a C-09 y el de C-09 a la cabecera, y se atenúa el resto

#### Scenario: Recorrido cortado
- **WHEN** la caja C-09 no tiene enlace hacia la cabecera
- **THEN** se resalta hasta C-09 y el sistema indica que el recorrido se corta ahí

### Requirement: La red es información reservada
Ver y editar la capa de red SHALL requerir un permiso propio, distinto de ver el mapa. Las respuestas de la API de red MUST negarse a quien no lo tenga.

#### Scenario: Guardia sin permiso de infraestructura
- **WHEN** un usuario con permiso de ver el mapa pero sin permiso de infraestructura abre el mapa
- **THEN** no ve la capa de red ni la opción de encenderla, y una consulta directa a la API de red le devuelve 403
