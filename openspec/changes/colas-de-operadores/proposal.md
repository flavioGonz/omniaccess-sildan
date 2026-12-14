# Colas de operadores

## Por qué

En el monitor de intrusión «Tomar» anota quién atiende una alarma y nada más (14/12, Mauricio: «debe tener
más peso tomar un evento… avisarle al resto… absorber eventos de ese cliente al operador que tomó… sistema de
encolamiento bien hecho, despachos en tiempo real hacia colas generales y colas personales… el operador puede
ponerse en pausa»). Hoy el sistema no sabe qué operadores están, no reparte, no avisa con peso, no junta los
eventos de un cliente en quien lo tiene, y nadie se entera si un evento queda sin dueño. Con 100 a 500
eventos por hora, eso es perder eventos.

Referencias miradas: el seguimiento de cliente de Manitou (dos operadores no atienden al mismo cliente; lo
nuevo de ese cliente va a quien ya lo tiene), su modo pausa, la cola por prioridad y antigüedad, y el salto
de cola por severidad de evalink talos.

## Qué cambia

Cuatro etapas, cada una desplegable y medible sola:

1. **Tomar con peso y cliente pegado al operador.** Tomar un evento toma al cliente: lo suyo que esperaba y
   lo que entre es de quien tomó; los demás lo ven al instante, apagado y sin sonido; sobre lo ajeno no se
   decide; un administrador puede quitarlo y queda registrado. El cliente se libera solo cuando no le queda
   nada pendiente y pasó un margen (10 minutos, configurable).
2. **Estados del operador y colas.** Disponible, en pausa (con motivo) o desconectado, detectado solo. Cola
   general y cola personal; al pausarse o desconectarse, lo suyo vuelve a la general.
3. **Reparto automático y red de seguridad.** Al disponible con menos carga, por prioridad y antigüedad;
   reofrecer lo que nadie abre; escalar lo que envejece; avisar al supervisor si no queda nadie disponible.
4. **Tablero de supervisor y métricas.** Quién está y con qué, reasignar, tiempos hasta tomar y hasta resolver.

## Fuera de alcance

- Las centrales de alarma (su tratamiento con cierre obligatorio no cambia).
- Lectura de matrículas, rostros y GPS.
- Turnos y horarios de trabajo de los operadores (sólo su estado en el momento).

## Decisiones tomadas por defecto (el usuario pidió avanzar sin esperar respuesta)

- Etapas 1 y 2 sin reparto automático: cada uno toma de la cola general; el automático se prende en la 3.
- Margen del cliente pegado: 10 minutos (`CASOS_MARGEN_MIN`).
- Quitarle un cliente a otro: sólo administradores.
- Pausa: libre, con tope de 15 minutos (`CASOS_PAUSA_MAX_MIN`) pasado el cual se avisa a los administradores.
- Administradores: entran «sin recibir» y cuentan como disponibles sólo cuando lo piden.

## Qué reiniciar y dónde mirar

- Todo es `src/` y una tabla nueva: `scripts/compilar-sin-corte.sh` (reinicia `omniaccess-web` solo). La tabla
  se crea con `prisma db execute` (SST no tiene `_prisma_migrations`).
- Verificar en `/monitor/intrusion` con dos sesiones, y que sigan entrando eventos.
