# Spec Delta

## Purpose

Define las bocas de los switches y media converters de las cajas estancas, qué hay conectado en cada una (una cámara, un tramo o un patch a otra boca de la misma caja) y cuáles son uplink. Con eso se puede seguir cada canal de video de punta a punta.

## ADDED Requirements

### Requirement: Bocas de cada equipo
Cada switch y cada media converter SHALL tener una cantidad de bocas RJ45 y una cantidad de bocas de fibra, numeradas desde 1 por tipo. Un media converter MUST tener por defecto una boca de fibra y una RJ45.

#### Scenario: Switch de 8 más 2 fibras
- **WHEN** se carga en una caja un switch con 8 bocas RJ45 y 2 de fibra
- **THEN** el equipo tiene las bocas RJ45 1 a 8 y las de fibra 1 y 2, todas libres

#### Scenario: Media converter por defecto
- **WHEN** se carga un media converter sin decir sus bocas
- **THEN** tiene una boca de fibra y una RJ45

### Requirement: Equipos de red de a uno
Los switches y los media converters SHALL cargarse como unidades sueltas, porque cada uno tiene sus propias bocas. Un equipo de ese tipo con cantidad mayor a 1 MUST separarse en unidades sin perder su marca, su modelo ni su nota. La cantidad sigue valiendo para fuentes y accesorios.

#### Scenario: Separar dos media converters
- **WHEN** una caja tiene un renglón «media converter × 2»
- **THEN** pasa a tener dos media converters, cada uno con sus dos bocas libres

### Requirement: Qué hay en una boca
Una boca SHALL estar libre o tener exactamente una de estas cosas: una cámara instalada conectada directo, el extremo de un tramo, o un patch a otra boca de la misma caja. Además MUST poder marcarse como uplink. Una cámara y un extremo de tramo MUST ocupar a lo sumo una boca en toda la red.

#### Scenario: Cámara en una boca
- **WHEN** el técnico conecta la cámara 41 a la boca RJ45 3 del switch de la caja C-07
- **THEN** la boca 3 queda ocupada por la cámara 41, y la ficha de la cámara dice «C-07 · switch · boca 3»

#### Scenario: Boca ocupada
- **WHEN** se intenta conectar la cámara 52 a la boca 3, que ya tiene la cámara 41
- **THEN** el sistema pregunta si reemplazarla, y sólo si se confirma la 41 queda sin boca y la 52 toma la 3

#### Scenario: Patch dentro de la caja
- **WHEN** se une la boca RJ45 del media converter con la boca RJ45 8 del switch, dentro de la misma caja
- **THEN** las dos bocas quedan ocupadas, una por la otra, y quitar el patch libera las dos

#### Scenario: Patch entre cajas distintas
- **WHEN** se intenta hacer un patch entre bocas de dos cajas distintas
- **THEN** el sistema lo rechaza: entre cajas se une con un tramo

### Requirement: Tramos que entran y salen por una boca
Cada extremo de un tramo que llega a una caja SHALL poder asignarse a una boca de un equipo de esa caja, y la boca MUST coincidir con el tipo del tramo: fibra con fibra, ethernet con RJ45.

#### Scenario: Fibra a la boca de fibra
- **WHEN** el tramo de fibra que llega a C-09 se asigna a la boca de fibra del media converter de C-09
- **THEN** la boca queda ocupada por ese tramo

#### Scenario: Tipo equivocado
- **WHEN** se intenta asignar un tramo de fibra a una boca RJ45
- **THEN** el sistema lo rechaza diciendo que la boca es RJ45

### Requirement: Borrar no deja bocas colgadas
Borrar una cámara, un tramo, un equipo o una caja SHALL liberar en la misma operación las bocas que ocupaba. Borrar un equipo con bocas ocupadas MUST pedir confirmación diciendo cuántas se liberan.

#### Scenario: Borrar el switch
- **WHEN** se borra un switch con 5 bocas ocupadas
- **THEN** el sistema avisa que se liberan 5 conexiones, y al confirmar no queda ninguna boca apuntando a un equipo inexistente

### Requirement: Las bocas son información de la red
Ver y editar las bocas SHALL requerir el permiso «Infraestructura de cámaras». Quien sólo ve la topología MUST ver qué hay en cada boca, sin poder cambiarlo.

#### Scenario: Operador de monitoreo
- **WHEN** un operador con «Topología» y sin «Infraestructura de cámaras» abre un switch en la topología
- **THEN** ve sus bocas y qué tienen, y no puede asignar ni quitar nada
