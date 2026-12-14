# Spec Delta

## Purpose

Define la cámara instalada como pieza física del barrio: su número único (el que tiene pintado o rotulado en el campo), el punto donde está montada, la administración a la que pertenece, hacia dónde apunta y con qué equipo del sistema se corresponde.

## ADDED Requirements

### Requirement: Número físico único por cámara
Cada cámara instalada SHALL tener un número físico, el que la administración usa en el campo, y la base de datos MUST rechazar un segundo registro con el mismo número. El número no se reutiliza al cambiar de punto.

#### Scenario: Número repetido
- **WHEN** se intenta dar de alta una cámara con el número 37 y ya existe otra cámara con el número 37
- **THEN** el sistema rechaza el alta e indica en qué punto está la cámara 37 existente

#### Scenario: Cambiar de poste conserva el número
- **WHEN** la cámara 37 se mueve del punto #12 al punto #14
- **THEN** sigue siendo la cámara 37, ahora asociada al punto #14

### Requirement: Cámara montada en un punto
Cada cámara instalada SHALL pertenecer a exactamente un punto de instalación y se dibuja partiendo desde la posición de ese punto.

#### Scenario: Alta desde el menú del punto
- **WHEN** el usuario elige «Agregar cámara» en el menú del poste #12 e ingresa el número 41
- **THEN** la cámara 41 queda asociada al poste #12 y aparece dibujada desde él

### Requirement: Administración heredada y modificable
Una cámara nueva SHALL tomar la administración de su punto, y un usuario con permiso MUST poder cambiarla por otra cuando en un mismo poste conviven equipos de administraciones distintas.

#### Scenario: Poste compartido
- **WHEN** el poste #30 es de «Etapas 4 y 5» y su segunda cámara se marca como de «6ª Etapa»
- **THEN** la segunda cámara se pinta con el color de 6ª Etapa y la primera sigue siendo de Etapas 4 y 5

### Requirement: Orientación calibrable sobre el mapa
Cada cámara instalada SHALL tener un rumbo (0 a 359 grados) y un campo de visión opcional, y en modo edición el usuario MUST poder fijar el rumbo arrastrando la cámara o su cono hacia el lugar que mira. Las cámaras de un mismo punto se orientan cada una por separado.

#### Scenario: Apuntar arrastrando
- **WHEN** el usuario arrastra el cono de la cámara 41 hacia la esquina que ve en la foto y lo suelta
- **THEN** el rumbo de la cámara 41 queda guardado apuntando a esa esquina y el resto de las cámaras del poste no cambia

#### Scenario: Ajuste fino
- **WHEN** la cámara 41 está elegida y el usuario aprieta la flecha derecha (cambio `topologia-cctv`: el rumbo no se escribe en un campo)
- **THEN** el cono gira un grado por vez y el valor queda guardado

### Requirement: Correspondencia con el equipo del sistema
Una cámara instalada SHALL poder enlazarse con un dispositivo ya dado de alta en OmniAccess, y un mismo dispositivo MUST estar enlazado a lo sumo a una cámara instalada. Una cámara instalada sin enlazar es válida: representa una cámara que existe en el campo y todavía no está en el sistema.

#### Scenario: Enlazar con el equipo
- **WHEN** el usuario enlaza la cámara 41 con el dispositivo «Costanera y Daymán»
- **THEN** desde la cámara 41 se puede abrir el video en vivo de ese dispositivo

#### Scenario: Equipo ya enlazado
- **WHEN** se intenta enlazar el dispositivo «Costanera y Daymán» a la cámara 52 y ya está enlazado a la cámara 41
- **THEN** el sistema lo impide e informa que el equipo ya es la cámara 41

#### Scenario: Cámara que falta en el sistema
- **WHEN** una cámara instalada no tiene dispositivo enlazado
- **THEN** el mapa la marca como «sin equipo en el sistema» y aparece en el conteo de cámaras faltantes de su administración

### Requirement: Las cámaras ya ubicadas no se pierden
Las cámaras que hoy están ubicadas en el mapa como dispositivos sueltos SHALL seguir mostrándose como antes, y el sistema MUST ofrecer asociarlas a un punto y a un número sin borrar su ubicación anterior hasta que la asociación quede guardada.

#### Scenario: Cámara suelta existente
- **WHEN** se abre el mapa después de la migración
- **THEN** las 7 cámaras ubicadas antes siguen en su lugar y cada una ofrece «Asociar a un punto»
