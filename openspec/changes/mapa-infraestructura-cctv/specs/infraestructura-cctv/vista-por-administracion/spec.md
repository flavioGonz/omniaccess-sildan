# Spec Delta

## Purpose

Permite ver la infraestructura de CCTV separada por administración: filtrar el mapa por una o varias, saber qué tiene cada una y qué le falta, y cargar en bloque lo relevado en la planilla de campo.

## ADDED Requirements

### Requirement: Cada elemento se pinta con el color de su administración
Puntos, cámaras instaladas, cajas y enlaces SHALL dibujarse con el color de su administración, y los elementos sin administración MUST usar un gris neutro. El número de la cámara o del punto se dibuja siempre, para que la identidad no dependa sólo del color.

#### Scenario: Colores por administración
- **WHEN** se abre el mapa con elementos de las cuatro administraciones
- **THEN** cada elemento lleva el color de la suya y su número visible

### Requirement: Filtro por administración
El mapa SHALL ofrecer un filtro por administración que muestre u oculte juntos sus puntos, cámaras, cajas y enlaces, y el filtro elegido MUST recordarse para ese usuario en ese navegador.

#### Scenario: Ver sólo la 6ª Etapa
- **WHEN** el usuario deja marcada sólo «6ª Etapa» en el filtro
- **THEN** el mapa muestra únicamente los elementos de 6ª Etapa y, al volver a entrar, el filtro sigue igual

### Requirement: Resumen por administración
El sistema SHALL mostrar, por administración, cuántos puntos, cámaras instaladas, cámaras enlazadas a un equipo, cámaras sin equipo en el sistema, cajas y metros aproximados de fibra y de ethernet tiene.

#### Scenario: Resumen de Etapas 4 y 5
- **WHEN** el usuario abre el resumen de «Etapas 4 y 5»
- **THEN** ve sus conteos, y al tocar «sin equipo en el sistema» el mapa resalta esas cámaras

### Requirement: Importar la planilla de relevamiento
Un usuario con permiso de infraestructura SHALL poder subir la planilla de puntos, una fila por punto con cámaras, números físicos y etapa, y ver antes de aplicar qué se va a crear, qué se va a cambiar y qué filas tienen problemas. Nada MUST guardarse hasta que confirme.

#### Scenario: Vista previa sin errores
- **WHEN** el usuario sube la planilla completa con 96 filas válidas
- **THEN** el sistema muestra cuántas cámaras va a crear, a qué puntos y con qué administración, y no guarda nada hasta que el usuario confirma

#### Scenario: Fila con problema
- **WHEN** una fila repite un número físico ya usado o nombra una cámara que no existe en el sistema
- **THEN** la vista previa marca esa fila con el motivo y permite aplicar el resto o cancelar todo

#### Scenario: Importar dos veces
- **WHEN** el usuario aplica la misma planilla por segunda vez
- **THEN** no se duplica ninguna cámara: las filas ya aplicadas aparecen como «sin cambios»

### Requirement: Exportar la infraestructura de una administración
El sistema SHALL poder exportar a planilla los puntos, cámaras con número físico, cajas con sus equipos y enlaces de una administración, con un enlace a Google Maps por cada posición, para entregarle a esa administración lo suyo y nada de las demás.

#### Scenario: Entrega a una administración
- **WHEN** el usuario exporta «7ª Etapa»
- **THEN** la planilla contiene sólo los elementos de 7ª Etapa, cada posición con su enlace a Google Maps
