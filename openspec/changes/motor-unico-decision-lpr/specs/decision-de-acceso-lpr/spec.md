# Spec Delta

## Purpose
Define cómo decide el sistema si una matrícula leída queda permitida o denegada —el orden en que pesan la lista negra, las listas de la cámara, el padrón, los proveedores de lote y los invitados—, y qué explicación de esa decisión queda guardada en el evento, de modo que una misma matrícula reciba la misma decisión venga la lectura de donde venga.

## ADDED Requirements

### Requirement: Una sola regla para toda lectura de matrícula
El sistema SHALL decidir con la misma regla toda matrícula leída, sin importar el camino por el que llegó: una lectora ANPR, una cámara leída por el servidor, una matrícula corregida a mano sobre un evento, o una lectura que OmniVision aportó a un evento que la cámara no leyó. Dadas la misma matrícula, el mismo instante y el mismo estado del padrón y las listas, los cuatro caminos MUST llegar a la misma decisión, salvo por lo que la propia cámara haya informado de su lista.

#### Scenario: El mismo proveedor por dos cámaras
- **WHEN** un proveedor de lote con la entrada habilitada es leído dentro de su horario por una lectora ANPR y, minutos después, por una cámara leída por el servidor
- **THEN** los dos eventos quedan PERMITIDO con el mismo motivo

#### Scenario: Corregir la matrícula a mano
- **WHEN** un operador corrige a mano la matrícula de un evento y la matrícula corregida es la de un proveedor de lote en su horario
- **THEN** el evento queda PERMITIDO como proveedor de ese lote, igual que si la cámara la hubiera leído bien

### Requirement: Orden de precedencia de la decisión
El sistema SHALL decidir en este orden, y la primera condición que se cumple decide:

1. La matrícula está en lista negra → DENEGADO.
2. La cámara informó que la tiene en su lista negra → DENEGADO.
3. El sitio está en modo «lista negra» y la matrícula es del padrón → DENEGADO.
4. La cámara informó que la tiene en su lista blanca → PERMITIDO.
5. La matrícula es de una persona del padrón → PERMITIDO.
6. La matrícula es de un proveedor de lote con la entrada habilitada: dentro de sus días y horario → PERMITIDO; fuera de ellos → DENEGADO.
7. La matrícula es exactamente la de un invitado con invitación vigente y no rechazado → PERMITIDO.
8. Ninguna de las anteriores → DENEGADO.

Una lectura sin matrícula (la cámara no leyó) MUST quedar DENEGADO sin aplicar ninguna regla de identidad.

#### Scenario: Lista negra sobre todo lo demás
- **WHEN** se lee una matrícula que está en lista negra y además es de un residente, de un proveedor en horario o de un invitado vigente
- **THEN** el evento queda DENEGADO por lista negra

#### Scenario: Proveedor fuera de su horario
- **WHEN** se lee la matrícula de un proveedor habilitado para martes y viernes de 8 a 12, un domingo a las 23
- **THEN** el evento queda DENEGADO y el motivo nombra el lote y que está fuera de su horario

#### Scenario: Invitado con invitación vigente
- **WHEN** se lee la matrícula de un invitado cuya invitación está activa y dentro de su vigencia, y la matrícula no es de nadie del padrón ni de un proveedor
- **THEN** el evento queda PERMITIDO como invitado, nombrando al anfitrión

#### Scenario: Matrícula parecida a la de un invitado
- **WHEN** se lee una matrícula que difiere en una o dos letras de la de un invitado vigente y no es de nadie más
- **THEN** el evento no se permite por ser invitado: queda DENEGADO como desconocida, y la explicación dice que se parece a la matrícula del invitado y de quién es

#### Scenario: Invitación vencida
- **WHEN** se lee la matrícula de un invitado cuya invitación ya venció
- **THEN** el evento queda DENEGADO como matrícula desconocida

#### Scenario: La cámara la tiene en su lista y el padrón no
- **WHEN** una lectora ANPR informa que la matrícula está en su lista blanca y la matrícula no es de nadie del padrón, ni de un proveedor, ni de un invitado
- **THEN** el evento queda PERMITIDO porque la cámara abrió, y la explicación advierte que la matrícula está en la lista de la cámara y no en el padrón

#### Scenario: Sitio en modo «lista negra»
- **WHEN** el sitio está en modo «lista negra» y se lee la matrícula de un proveedor de lote en su horario o de un invitado vigente
- **THEN** el evento no se permite por ser proveedor ni por ser invitado: en ese modo el sitio no permite a nadie por estar anotado, y queda DENEGADO como matrícula desconocida

#### Scenario: Residente es además proveedor de otro lote
- **WHEN** se lee una matrícula que es de un residente y también figura como proveedor de otro lote fuera de su horario
- **THEN** el evento queda PERMITIDO como residente

### Requirement: La explicación de la decisión queda en el evento
Cada evento de matrícula creado o reevaluado SHALL guardar por qué se decidió: la regla que decidió, el camino por el que llegó la lectura, a quién corresponde la matrícula cuando se sabe (la persona y su lote, el proveedor y su lote, el invitado y su anfitrión) y qué pasó con la barrera. La ficha del evento SHALL mostrar esa explicación como una frase en lenguaje llano. Un evento anterior a esta capacidad MUST mostrarse sin explicación, diciendo que no se guardó, y MUST NOT inventarse una.

#### Scenario: Ficha de un residente
- **WHEN** se abre la ficha de un evento PERMITIDO de un residente leído por una lectora ANPR
- **THEN** la ficha dice que se permitió por ser del padrón, de quién es y de qué lote, que la leyó la lectora, y qué pasó con la barrera

#### Scenario: Evento viejo
- **WHEN** se abre la ficha de un evento guardado antes de esta capacidad
- **THEN** la ficha muestra la decisión y dice que ese evento no tiene la explicación guardada

#### Scenario: Reevaluación a mano
- **WHEN** un operador corrige la matrícula de un evento y la decisión cambia
- **THEN** la explicación guardada pasa a ser la de la matrícula corregida, dice que se cargó a mano y conserva cuál era la decisión anterior

### Requirement: La decisión no se confunde con la barrera
El sistema SHALL distinguir la decisión de lo que pasó con la barrera. Para una lectora que abre con su propia lista, el sistema MUST informar lo que la cámara dijo de su lista y MUST NOT afirmar que la barrera se abrió por una decisión del servidor.

#### Scenario: Invitado en una lectora ANPR
- **WHEN** una lectora ANPR lee la matrícula de un invitado vigente que no está en la lista de la cámara
- **THEN** el evento queda PERMITIDO como invitado y la explicación dice que la cámara no la tiene en su lista, sin afirmar que la barrera se abrió

### Requirement: Una cámara leída por el servidor abre ante toda decisión permitida
Una cámara leída por el servidor con «Abre la barrera» SHALL intentar abrir ante toda decisión PERMITIDO, también la de un proveedor en horario o un invitado vigente, sólo si se cumplen las condiciones ya existentes: la cámara lo tiene elegido y el servidor lo tiene habilitado. El resultado MUST quedar anotado en el evento.

#### Scenario: Proveedor en una cámara que abre
- **WHEN** una cámara leída por el servidor, con «Abre la barrera» y el servidor habilitado, lee a un proveedor de lote en su horario
- **THEN** la barrera se abre y el evento lo anota

#### Scenario: Servidor sin la llave
- **WHEN** la misma lectura ocurre en un servidor que no tiene habilitado abrir barreras
- **THEN** el evento queda PERMITIDO, la barrera no se abre y la explicación dice por qué

### Requirement: Un solo criterio para el evento de las reglas de aviso
El sistema SHALL informar a las reglas de aviso el mismo tipo de evento por cualquier camino: «permitido» cuando la decisión es PERMITIDO; «denegado» cuando la decisión es DENEGADO y se sabe de quién es la matrícula o por qué se la rechaza (lista negra, lista negra de la cámara, modo lista negra, proveedor fuera de horario); y «desconocido» cuando la matrícula no es de nadie o no se leyó.

#### Scenario: Residente por una lectora ANPR
- **WHEN** una lectora ANPR lee a un residente y el evento queda PERMITIDO
- **THEN** las reglas de aviso reciben un evento «permitido», y una regla de «denegado» no se dispara

#### Scenario: Invitado por una cámara leída por el servidor
- **WHEN** una cámara leída por el servidor lee a un invitado vigente
- **THEN** las reglas de aviso reciben un evento «permitido», no «desconocido»

#### Scenario: Matrícula que no es de nadie
- **WHEN** se lee una matrícula que no cumple ninguna regla de identidad
- **THEN** las reglas de aviso reciben un evento «desconocido» por cualquiera de los caminos

### Requirement: La validación por OmniVision usa la misma regla
Cuando la cámara no leyó una matrícula y OmniVision sí, el sistema SHALL dar el evento por válido sólo si la regla de decisión da PERMITIDO para esa lectura, y MUST NOT validarlo si la matrícula está en lista negra o el sitio está en modo «lista negra». Un evento cuya matrícula ya cargó un operador a mano MUST NOT ser modificado por esta validación.

#### Scenario: OmniVision lee a un proveedor en horario
- **WHEN** la cámara no leyó, OmniVision lee con confianza suficiente la matrícula de un proveedor de lote en su horario
- **THEN** el evento pasa a PERMITIDO como proveedor de ese lote y la explicación dice que la leyó OmniVision

#### Scenario: OmniVision lee una matrícula en lista negra
- **WHEN** la cámara no leyó y OmniVision lee una matrícula que está en lista negra
- **THEN** el evento no se valida
