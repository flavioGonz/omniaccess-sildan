# Spec Delta

## Purpose

Una sección Topología, en el menú Video, que muestra la red de cámaras como un árbol, al estilo de la topología de UniFi: de la caja cabecera de cada administración por los tramos, las cajas, los equipos y sus bocas, hasta cada cámara. Sobre ese árbol se mide cada canal: su estado en vivo, el video que pasa por él, y sus metros y saltos.

## ADDED Requirements

### Requirement: Sección en el menú Video
El menú Video SHALL incluir la entrada «Topología», visible sólo para quien tiene el permiso «Topología». La página MUST negar el acceso a quien no lo tiene, y la API MUST responder 403.

#### Scenario: Operador de monitoreo
- **WHEN** un operador de monitoreo abre el menú Video
- **THEN** ve «Topología» junto a Monitor CCTV, Consumo CCTV y VideoWall

#### Scenario: Guardia de garita
- **WHEN** un guardia sin el permiso pide la API de topología
- **THEN** recibe 403 y el menú no le muestra la entrada

### Requirement: Árbol por administración
La topología SHALL armarse sola a partir de las conexiones cargadas, con una raíz por administración en su caja cabecera. Cada nodo (caja, equipo, cámara) MUST mostrarse una sola vez, colgado del camino más corto a la cabecera. Lo que no llega a ninguna cabecera MUST aparecer aparte, en «Sin conexión a la cabecera».

#### Scenario: Árbol de una administración
- **WHEN** la 6ª Etapa tiene cabecera C-01, de ahí fibra a C-07, y en C-07 un switch con las cámaras 41 y 42
- **THEN** el árbol muestra C-01 → fibra → C-07 → switch → cámaras 41 y 42, con la boca de cada una

#### Scenario: Cámara suelta
- **WHEN** una cámara instalada no tiene boca ni tramo
- **THEN** aparece en «Sin conexión a la cabecera» de su administración

#### Scenario: Sin cabecera marcada
- **WHEN** una administración no tiene ninguna caja marcada como cabecera
- **THEN** la topología lo dice y explica cómo marcarla

### Requirement: Switch dibujado
Cada switch del árbol SHALL dibujarse con su tira de bocas al estilo UniFi: cada boca numerada con su estado (libre, cámara en línea, cámara caída, tramo, patch, uplink), y al tocar una boca MUST decir qué tiene conectado.

#### Scenario: Ver una boca
- **WHEN** el usuario toca la boca 3 de un switch del árbol
- **THEN** ve «Cámara 41 · Costanera y Daymán · en línea · 4,1 Mbps»

### Requirement: Estado en vivo y corte probable
Cada cámara del árbol SHALL mostrar su estado según la última muestra de salud de su equipo: en línea, caída, o sin dato si no hay muestra de los últimos 3 minutos o si no tiene equipo en el sistema. Cuando TODAS las cámaras con dato que cuelgan de un nodo están caídas, ese nodo MUST marcarse como «corte probable», y el más alto de esos nodos es el que se señala.

#### Scenario: Se corta una fibra
- **WHEN** las 6 cámaras que cuelgan de C-07 están caídas y las demás de la administración en línea
- **THEN** C-07 y su tramo de entrada se marcan «corte probable», y no se marca cada cámara como un problema aparte

#### Scenario: Una sola cámara caída
- **WHEN** cae una cámara y las demás de su switch siguen en línea
- **THEN** sólo esa cámara se marca caída

#### Scenario: Se actualiza solo
- **WHEN** la página está abierta y llega una muestra de salud nueva
- **THEN** el estado se actualiza en menos de 2 minutos, sin recargar

### Requirement: Consumo por tramo y por switch
Cada tramo y cada switch SHALL mostrar cuánto video pasa por él: la suma de lo que entra de cada cámara que cuelga de él, medido por go2rtc. Cuando una cámara no tiene su flujo abierto, su aporte MUST figurar como «sin medir», y el total MUST decir cuántas cámaras no se midieron.

#### Scenario: Fibra con cuatro cámaras
- **WHEN** por la fibra de C-01 a C-07 pasan cuatro cámaras con flujos de 4, 4, 2 y 2 Mbps
- **THEN** el tramo muestra 12 Mbps

#### Scenario: Una sin medir
- **WHEN** una de esas cuatro no tiene su flujo abierto
- **THEN** el tramo muestra la suma de las otras tres y «1 sin medir»

### Requirement: Metros y saltos
Cada cámara SHALL mostrar los metros aproximados de cable hasta la cabecera (la suma del dibujo de sus tramos) y cuántas cajas atraviesa. Cada tramo MUST mostrar su largo aproximado.

#### Scenario: Cámara a dos saltos
- **WHEN** la cámara 41 llega a la cabecera por C-07 y C-01, con tramos de 30, 180 y 240 m
- **THEN** la cámara dice «450 m aprox. · 2 cajas»

### Requirement: Del árbol al mapa y del mapa al árbol
Tocar un nodo del árbol SHALL ofrecer «Ver en el mapa», que abre el mapa centrado en él y con su recorrido resaltado. El menú de una cámara en el mapa MUST ofrecer «Ver en la topología».

#### Scenario: Ir al mapa
- **WHEN** el usuario toca la caja C-07 en el árbol y elige «Ver en el mapa»
- **THEN** se abre el mapa centrado en C-07, con sus tramos resaltados
