# Diseño

## Lo que ya había y se conserva

`AlarmaAtendida.operador` dice quién tiene cada alarma; de ahí salen «Mis casos» y la bitácora
(`AlarmaGestion`). No se reemplaza: las colas se construyen encima, para que haya una sola verdad.

## Etapa 1

- **`ClienteTomado`** (tabla nueva: `clienteId`, `operador`, `desde`, `actividad`). Mientras la fila existe,
  el cliente es de ese operador. Vive en la base y no en memoria: un reinicio de la web no pierde nada.
- **Tomar** (`lib/casos-cliente.tomarCliente`): crea o actualiza la fila y deja a su nombre las alarmas
  pendientes del cliente que no tenía nadie (y, si se lo quita a otro, las de ese otro). Emite `caso_tomado`.
- **Lo que entra después** (`repartirLoNuevo`): en cada consulta de la consola, lo pendiente sin dueño de un
  cliente tomado pasa a quien lo tiene; corre a lo sumo una vez cada 3 s. Se eligió la consulta y no el
  momento en que se guarda la detección porque las detecciones las guardan cuatro procesos distintos
  (webhooks, registro Dahua, ISUP, puente) y tocar los cuatro para la etapa 1 era más riesgo que beneficio;
  mientras tanto la consola ya muestra el dueño del cliente para lo recién llegado. La etapa 3 mueve el
  reparto a un proceso propio.
- **Liberar**: sin pendientes propios y pasado el margen desde `actividad`, la fila se borra. «Pasar» un caso
  suelta al cliente en el acto (si no, lo pasado volvería solo a quien lo pasó).
- **Decidir**: `ackAlarms` rechaza la decisión sobre un cliente que tiene otro, salvo administrador. La
  consola además lo muestra: fila apagada con el nombre, sin sonido, y el bloque de decisión reemplazado por
  «Lo atiende X».
- **Reglas puras** en `lib/casos-cliente-reglas.ts`, con pruebas.

## Etapas 2 a 4 (a detallar al abrir cada una)

- Estado del operador: tabla `OperadorEstado` con latido desde la consola; desconectado = sin latido.
- Reparto: proceso `cola-worker` (pm2) que asigna al guardarse la detección, con las reglas puras de acá.
- Escalamiento: temporizadores en ese proceso; avisos por el bot de Telegram que ya existe.
- Tablero: página bajo `intrusion.reglas`; métricas desde `AlarmaGestion`.

## Riesgos

- Un cliente queda tomado por alguien que se fue: en la etapa 1 lo libera el margen sólo si no le quedan
  pendientes; si le quedan, hace falta un administrador. La etapa 2 (desconexión detectada) lo resuelve.
- Cámaras sin cliente cargado: tomar sólo toma esa alarma, como antes.
