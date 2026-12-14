# Spec Delta

## Purpose

Que cada evento de intrusión tenga un operador responsable, que los demás lo sepan en el momento, y que
ningún evento se pierda por quedar sin dueño.

## ADDED Requirements

### Requirement: Tomar un evento toma al cliente
El sistema SHALL, cuando un operador toma un evento, dejar a su nombre todos los eventos pendientes de ese
cliente que no tenga otro operador, y MUST asignarle los eventos de ese cliente que entren mientras lo tenga.

#### Scenario: Tomar con otros eventos esperando
- **WHEN** un operador toma un evento de un cliente que tiene ocho eventos pendientes sin dueño
- **THEN** los ocho quedan a su nombre y aparecen en sus casos

#### Scenario: Entra un evento de un cliente tomado
- **WHEN** entra un evento de un cliente que un operador tiene tomado
- **THEN** el evento queda a nombre de ese operador sin que nadie lo tome

#### Scenario: Cámara sin cliente cargado
- **WHEN** se toma un evento de una cámara que no es de ningún cliente
- **THEN** sólo ese evento queda tomado

### Requirement: Los demás se enteran al instante
El sistema SHALL avisar a las demás consolas abiertas cuando un operador toma o suelta un cliente, y MUST
mostrar en cada evento quién lo tiene.

#### Scenario: Otro operador mira la cola
- **WHEN** un operador toma un cliente
- **THEN** las otras consolas reciben un aviso con quién, qué cliente y cuántos eventos, los eventos de ese cliente se ven apagados con el nombre de quien los tiene, y dejan de sonar ahí

### Requirement: Sobre lo ajeno no se decide
El sistema MUST rechazar que un operador decida sobre un evento de un cliente que tiene otro operador. Un
administrador SHALL poder quitárselo, y eso MUST quedar en la bitácora.

#### Scenario: Decidir sobre el cliente de otro
- **WHEN** un operador intenta marcar real o falsa una alarma de un cliente tomado por otro
- **THEN** la decisión no se guarda y se le dice quién lo atiende

#### Scenario: Un administrador lo quita
- **WHEN** un administrador toma un cliente que tiene otro operador
- **THEN** el cliente y sus eventos pendientes pasan al administrador, los demás reciben el aviso y la bitácora dice a quién se lo quitó

### Requirement: El cliente se libera solo
El sistema SHALL liberar un cliente tomado cuando a su operador no le queda ningún evento pendiente de ese
cliente y pasó el margen configurado desde su última actividad. Pasar un caso MUST liberarlo en el acto.

#### Scenario: Resolvió todo
- **WHEN** el operador resuelve el último evento del cliente y pasan diez minutos sin eventos nuevos
- **THEN** el cliente queda libre y el próximo evento entra sin dueño

#### Scenario: Pasar el caso
- **WHEN** el operador pasa un caso de un cliente que tiene tomado
- **THEN** el cliente queda libre, sus eventos sin resolver quedan sin dueño y los demás reciben el aviso
