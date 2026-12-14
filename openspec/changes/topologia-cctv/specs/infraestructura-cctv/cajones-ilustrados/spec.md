# Spec Delta

## Purpose

Los cajones donde se edita un punto de instalación y una caja estanca dibujan lo que representan: el poste con sus cámaras colgadas y la caja abierta con sus equipos. Ahí mismo se apunta cada cámara arrastrando su campo de visión y se conectan las bocas arrastrando.

## ADDED Requirements

### Requirement: El poste dibujado
El cajón de un punto SHALL mostrar una ilustración del poste o de la columna, según su tipo, con cada cámara colgada a su altura, su número físico y su estado en vivo (en línea, caída, o sin equipo en el sistema). Si tiene una caja montada, la caja MUST dibujarse en el poste.

#### Scenario: Poste con tres cámaras y una caja
- **WHEN** se abre el cajón de un poste con tres cámaras y una caja plástica
- **THEN** se ve un poste con tres cámaras numeradas y la caja plástica montada, y cada cámara indica si está en línea

#### Scenario: Tocar una cámara del dibujo
- **WHEN** el usuario toca la cámara 41 en la ilustración
- **THEN** queda elegida en el cajón y en el mapa, y su cono se resalta

### Requirement: Apuntar arrastrando el cono
El cajón SHALL incluir una vista desde arriba del punto donde cada cámara es un cono que se gira arrastrándolo. Arrastrar un borde del cono MUST abrir o cerrar el ángulo de visión, y arrastrar la punta MUST cambiar su alcance. No hay un campo para escribir los grados: el valor se muestra, y el ajuste fino se hace con las flechas del teclado sobre el cono elegido.

#### Scenario: Girar arrastrando
- **WHEN** el usuario arrastra el cono de la cámara 41 hacia el sureste y lo suelta
- **THEN** la cámara queda apuntando hacia ahí, se ve «135°», y el cono del mapa gira igual

#### Scenario: Abrir el ángulo
- **WHEN** el usuario arrastra un borde del cono hacia afuera
- **THEN** el ángulo de visión se agranda mientras arrastra y queda guardado al soltar

#### Scenario: Ajuste fino con el teclado
- **WHEN** el cono de la cámara 41 está elegido y el usuario aprieta la flecha derecha dos veces
- **THEN** el rumbo sube 2 grados y se guarda

#### Scenario: Reducir movimiento
- **WHEN** el sistema operativo pide reducir el movimiento
- **THEN** las ilustraciones se muestran quietas, sin pulsos ni tráfico animado, y siguen funcionando igual

### Requirement: La caja dibujada como gabinete
El cajón de una caja SHALL dibujarla abierta, con apariencia metálica o plástica según su material, y con sus equipos adentro: cada switch con sus bocas al estilo UniFi (RJ45 y fibra, el número de cada boca y su estado), cada media converter con su boca de fibra y su boca RJ45, y las fuentes.

#### Scenario: Gabinete metálico con switch y media converter
- **WHEN** se abre una caja metálica con un switch de 8 + 2 y un media converter
- **THEN** se ve un gabinete metálico abierto con el switch y sus 10 bocas dibujadas, y el media converter con sus 2 bocas

#### Scenario: Estado de cada boca
- **WHEN** la boca 3 tiene una cámara en línea, la 4 una cámara caída y la 5 está libre
- **THEN** la boca 3 se ve encendida, la 4 se ve en estado de falla y la 5 apagada, y cada una dice qué tiene al pasar el mouse o al tocarla

#### Scenario: Uplink visible
- **WHEN** una boca está marcada como uplink
- **THEN** lleva la marca de uplink, como en UniFi

### Requirement: Conectar arrastrando
Con el permiso «Infraestructura de cámaras», el usuario SHALL poder arrastrar una cámara o un tramo de la lista del cajón a una boca, y arrastrar de una boca a otra de la misma caja para hacer un patch. Tocar una boca MUST ofrecer las mismas opciones para quien no puede arrastrar (teclado o pantalla táctil).

#### Scenario: Arrastrar una cámara a una boca
- **WHEN** el técnico arrastra la cámara 41 sobre la boca RJ45 3 del switch y la suelta
- **THEN** la cámara queda conectada a la boca 3 y la boca se enciende

#### Scenario: Patch arrastrando
- **WHEN** el técnico arrastra desde la boca RJ45 del media converter hasta la boca 8 del switch
- **THEN** queda dibujado un cable entre las dos bocas y el patch queda guardado

#### Scenario: Sin permiso de infraestructura
- **WHEN** un usuario sin «Infraestructura de cámaras» abre el cajón
- **THEN** ve las bocas, pero no puede arrastrar ni asignar

### Requirement: Manejo simple
Los cajones SHALL guardar cada cambio al soltar o al elegir, sin botón «Guardar». Deshacer el último cambio MUST estar disponible por unos segundos después de cada cambio, y las acciones destructivas MUST pedir confirmación.

#### Scenario: Deshacer un giro
- **WHEN** el usuario gira una cámara por error y toca «Deshacer» en el aviso que aparece
- **THEN** la cámara vuelve al rumbo anterior
