/**
 * La misma pasada, leída con la chapa distinta (10/12).
 *
 * «LPR Salida» dispara el ANPR dos o más veces sobre el mismo auto en movimiento, y cada vez lo lee
 * un poco distinto: SDO3995 y, un segundo después, 3913995. El antirrebote de server.js agrupa por
 * chapa EXACTA (`ip|chapa`), así que esas dos, al ser distintas, abren dos filas. Cuando una es de
 * un residente del padrón y la otra no, queda una fila falsa «No registrada» de alguien que pasó bien.
 *
 * MEDIDO ANTES DE ESCRIBIRLO (lab, 7 días):
 *   · 908 grupos de capturas repetidas; 894 de una sola cámara, «LPR Salida». Separación mediana 1,0 s.
 *   · casi todas son lectura ANPR cruda de la cámara (no OmniVision, no cargadas a mano).
 *   · la GEOMETRÍA no sirve de prueba: el auto se mueve, los recuadros de las dos lecturas no se
 *     superponen (IoU mediano 0,00), igual que entre dos autos distintos. Queda descartada.
 *   · la CONFIANZA tampoco: la de mayor confianza es la lectura «buena» sólo el 50 % de las veces.
 *
 * Por eso el único dato firme de «es el mismo vehículo» es: misma cámara + chapa a 1-2 caracteres +
 * pocos segundos. Dos autos distintos con chapas casi iguales en el mismo segundo por la misma cámara
 * es rarísimo. Y el resguardo: si las dos son de credenciales DISTINTAS del padrón, son dos autos y
 * no se tocan.
 *
 * Esta pieza es pura: decide si una lectura nueva es la misma pasada que una reciente, y cuál de las
 * dos debería quedar. No escribe nada; server.js (el antirrebote) la usa y actúa.
 *
 * CommonJS: lo usa server.js.
 */
"use strict";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parecidas } = require("./lib-decision-lpr");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { formatoDe } = require("./lib-chapa");

/** La misma pasada por chapa parecida: ventana más corta que la exacta (20 s). La mediana medida es 1 s. */
const VENTANA_MS = 5000;

const limpia = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Qué tan confiable es una lectura para elegir cuál queda: del padrón (2) gana a formato válido (1),
 * que gana a nada (0). Nunca por confianza: está medido que acierta el 50 %.
 */
function calidad(r) {
    if (r && r.userId) return 2;
    if (r && formatoDe(limpia(r.plate))) return 1;
    return 0;
}

/**
 * De dos lecturas parecidas de la misma pasada, cuál debería quedar: "nueva" si la que llega es
 * mejor, "previa" si la que ya estaba es mejor, "igual" en empate (se queda la que ya estaba).
 * La llamante usa esto para saber si tiene que CORREGIR el evento que ya abrió a la chapa nueva.
 */
function cualQueda(previa, nueva) {
    const a = calidad(previa), b = calidad(nueva);
    if (b > a) return "nueva";
    if (a > b) return "previa";
    return "igual";
}

/**
 * ¿La lectura nueva es la misma pasada que una reciente de la MISMA cámara?
 *   `recientes`: [{ t, plate, eventoId, userId, credId }], ordenadas por tiempo (la más nueva al final).
 * Devuelve la entrada gemela (la reciente parecida) o null. Null también si la chapa es idéntica
 * (eso ya lo maneja el antirrebote de siempre) o si las dos son de credenciales distintas del padrón.
 */
function gemela(nueva, recientes, { ventanaMs = VENTANA_MS } = {}) {
    const p = limpia(nueva.plate);
    if (!p || !Array.isArray(recientes)) return null;
    for (let i = recientes.length - 1; i >= 0; i--) {
        const r = recientes[i];
        if (nueva.t - r.t > ventanaMs) break;  // ordenadas: más atrás, sólo más viejas
        if (nueva.t < r.t) continue;
        const q = limpia(r.plate);
        if (!q || q === p) { if (q === p) return null; continue; }
        if (!parecidas(p, q)) continue;
        // Dos credenciales distintas del padrón = dos autos de verdad: no es la misma pasada.
        if (nueva.credId && r.credId && nueva.credId !== r.credId) return null;
        return r;
    }
    return null;
}

/** Agrega una lectura a la lista de recientes de una cámara y descarta lo que pasó de la ventana. */
function recordar(recientes, lectura, { ventanaMs = VENTANA_MS, tope = 12 } = {}) {
    const l = (Array.isArray(recientes) ? recientes : []).filter((r) => lectura.t - r.t <= ventanaMs);
    l.push(lectura);
    return l.length > tope ? l.slice(l.length - tope) : l;
}

module.exports = { VENTANA_MS, calidad, cualQueda, gemela, recordar };
