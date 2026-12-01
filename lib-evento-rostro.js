/**
 * Qué evento es un rostro reconocido para las reglas de aviso (1/12).
 *
 * server.js decide el paso de un rostro con "GRANT" o "DENY", y al avisarle al motor de reglas
 * comparaba esa decisión con "GRANTED" y "ALLOW" — valores que nunca toma. Resultado: toda persona
 * reconocida llegaba a las reglas como DENY. Una regla «avisar cuando se le niega el paso a
 * alguien» habría sonado con cada residente, y una «avisar cuando entra» no habría sonado nunca.
 * Es el mismo error que tenía el aviso de LPR, corregido el 30/11 con lib-decision-lpr.
 *
 * La comparación vive acá, con su prueba, para que no vuelva a depender de escribir bien una
 * palabra suelta en medio de server.js.
 *
 *  · UNKNOWN — la cara no es de nadie del padrón.
 *  · ALLOW   — es de alguien y se le permitió ("GRANT").
 *  · DENY    — es de alguien y se le negó (lista negra, fuera de horario…).
 */
"use strict";

/** Las decisiones que significan «pasó». "GRANT" es la que escribe server.js; las otras, por si llega un valor de otro camino. */
const PERMITIDO = new Set(["GRANT", "GRANTED", "ALLOW"]);

function eventoDeRostro(conPersona, decision) {
    if (!conPersona) return "UNKNOWN";
    return PERMITIDO.has(String(decision || "").toUpperCase()) ? "ALLOW" : "DENY";
}

module.exports = { eventoDeRostro };
