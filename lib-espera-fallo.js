/**
 * Cuánto esperar antes de volver a pedirle un cuadro a una cámara que no lo entrega (3/12).
 *
 * OmniVision ya se espaciaba sola: 8 s, 16 s… hasta 10 minutos, y ahí se quedaba para siempre.
 * «Perimetral 36» mostró por qué no alcanza: la cámara rechaza la clave que OmniAccess tiene
 * guardada (se la cambiaron), llevaba 157 pedidos fallidos seguidos y seguía recibiendo uno cada
 * diez minutos, por el flujo de baja y por el de alta. Cada uno es un ingreso fallido para la
 * cámara, y una Hikvision bloquea al usuario por ingresos fallidos: OmniAccess estaba ayudando a
 * que quedara bloqueada para todos.
 *
 * Una cámara que no da imagen desde hace horas no se arregla sola en diez minutos: se arregla
 * cuando alguien le corrige la clave o la reinicia. Así que después de un rato se le pregunta
 * cada hora, y después cada seis. Cuando vuelve a dar un cuadro, el contador se pone en cero y
 * retoma el ritmo normal al instante.
 */
"use strict";
const MIN = 60_000;
/** Los primeros fallos: se duplica hasta acá (lo de siempre: cubre un reinicio de la cámara). */
const TOPE_CORTO_MS = 10 * MIN;
/** Desde cuántos fallos seguidos se pasa a cada hora, y a cada seis. Con el tope corto, 12 fallos son más de una hora sin imagen; 36, un día. */
const FALLOS_PARA_HORA = 12, FALLOS_PARA_SEIS = 36;

function esperaTrasFallo(fallosSeguidos) {
    const n = Math.max(1, Math.floor(Number(fallosSeguidos)) || 1);
    if (n >= FALLOS_PARA_SEIS) return 6 * 60 * MIN;
    if (n >= FALLOS_PARA_HORA) return 60 * MIN;
    return Math.min(TOPE_CORTO_MS, 4000 * 2 ** Math.min(n, 20));
}

module.exports = { esperaTrasFallo, TOPE_CORTO_MS, FALLOS_PARA_HORA, FALLOS_PARA_SEIS };
