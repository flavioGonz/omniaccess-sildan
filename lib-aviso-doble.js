/**
 * El aviso doble de la lectora: un vehículo, dos avisos, una sola fila (30/11).
 *
 * La lectora a veces avisa dos veces del mismo vehículo: una sin matrícula y otra leída, con
 * segundos de diferencia. Quedaban dos eventos —dos filas en el monitor, una «sin lectura» de más
 * en las cuentas— y, si OmniVision completaba la primera, dos eventos con la misma matrícula.
 *
 * MEDIDO ANTES DE ESCRIBIRLO (lab, 14 días, tres lectoras):
 *
 *   · LA CERCANÍA SOLA NO ALCANZA. De los avisos sin matrícula que tenían una lectura a 3 s o
 *     menos y en los que OmniVision pudo leer la foto: en «LPR Salida» 61 eran el mismo vehículo
 *     y 23 OTRO; en «LPR Entrada», 72 y 15; en «MATRICULA SALIDA», 36 y 19. Juntar por tiempo
 *     habría borrado un vehículo de verdad —uno que la cámara no leyó y pasó pegado a otro— entre
 *     1 de cada 6 y 1 de cada 3 veces. Una cámara de calle tiene dos autos en tres segundos.
 *   · LA CÁMARA NO DA CON QUÉ UNIRLOS. El aviso sin matrícula no trae recuadro, y su número de
 *     vehículo (`vehicleInfo.index`) nunca coincide con el de la lectura vecina.
 *   · LA DISTANCIA NO ES SIEMPRE UN SEGUNDO. En «LPR Entrada» el pico está a 3 y 4 s: lee al
 *     vehículo cuando llega y vuelve a avisar, sin matrícula, cuando se va.
 *
 * POR ESO SE JUNTAN SÓLO CON PRUEBA: OmniVision relee la foto del aviso sin matrícula, y si lee la
 * MISMA matrícula que una lectura de esa cámara a menos de 20 s (la ventana de «la misma pasada»
 * del antirrebote), es el mismo vehículo. Sin esa prueba no se toca nada: queda como «sin
 * lectura», que es lo que se sabe.
 *
 * Qué pasa con el aviso de más: no se borra. Se oculta por el mismo camino que el disparo sin
 * vehículo (`sinVehiculo`: «esta captura no es un vehículo que contar») y en su porqué queda de
 * cuál es gemelo; al evento que queda se le anota que absorbió un aviso. El historial lo deja ver
 * con su filtro de siempre.
 *
 * Puede llegar en cualquier orden, así que hay dos entradas:
 *   · `juntarSinLeer`  cuando OmniVision termina de releer un aviso sin matrícula (vision-relectura);
 *   · `juntarLeida`    cuando se crea una lectura (server.js): mira si un vecino sin matrícula ya
 *                      fue releído. Si OmniVision lo había completado con esa matrícula, lo deshace.
 *
 * CommonJS: lo usan server.js y vision-relectura.js.
 */
"use strict";

const { anotarRepeticion, parecidas } = require("./lib-decision-lpr");

/** La misma matrícula en la misma cámara dentro de esto es la misma pasada (igual que el antirrebote de server.js). */
const VENTANA_MS = 20000;
const SIN_LEER = ["NO_LEIDA", "unknown", "UNKNOWN", "S/P", ""];
const limpia = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const objeto = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : null);

/**
 * De dónde salió la matrícula de un evento:
 *   sinLeer  la cámara no leyó (la haya completado después OmniVision o no)
 *   camara   lo que leyó la CÁMARA (si se corrigió después, la original), o null
 * Un evento con la matrícula cargada a mano no es ni una cosa ni la otra: no se toca.
 */
function origen(ev) {
    const p = objeto(ev.porque) || {};
    const aMano = p.camino === "MANUAL" && !objeto(p.corregida);
    const completada = (p.camino === "RELECTURA" && !objeto(p.corregida)) || String(ev.details || "").includes("Leída por OmniVision (la cámara no leyó)");
    const vacia = ev.plateDetected == null || SIN_LEER.includes(ev.plateDetected);
    if (aMano && !vacia) return { sinLeer: false, camara: null, completada: false };
    const sinLeer = vacia || completada;
    return { sinLeer, completada: completada && !vacia, camara: sinLeer ? null : limpia((objeto(p.corregida) && p.corregida.leida) || ev.plateDetected) || null };
}

/** ¿Es la misma matrícula? Igual, o a una o dos letras (la cámara y OmniVision no siempre leen idéntico al mismo vehículo). */
const mismaChapa = (a, b) => { const x = limpia(a), y = limpia(b); return !!x && !!y && (x === y || parecidas(x, y)); };

/**
 * Puro. De un aviso sin matrícula (con lo que releyó OmniVision) y sus vecinos de la misma cámara,
 * la lectura de la que es gemelo: la más cercana en el tiempo con la misma matrícula. Null si no hay.
 */
function gemeloDe(sinLeer, omni, vecinos) {
    const t = +new Date(sinLeer.timestamp);
    let mejor = null;
    for (const v of vecinos) {
        if (v.id === sinLeer.id || v.sinVehiculo) continue;
        const o = origen(v);
        if (!o.camara || !mismaChapa(o.camara, omni)) continue;
        const d = Math.abs(+new Date(v.timestamp) - t);
        if (d <= VENTANA_MS && (!mejor || d < mejor.d)) mejor = { v, d };
    }
    return mejor ? mejor.v : null;
}

const CAMPOS = { id: true, deviceId: true, timestamp: true, plateDetected: true, sinVehiculo: true, porque: true, details: true };
const vecinosDe = (prisma, ev) => prisma.accessEvent.findMany({
    where: { deviceId: ev.deviceId, accessType: "PLATE", id: { not: ev.id }, timestamp: { gte: new Date(+new Date(ev.timestamp) - VENTANA_MS), lte: new Date(+new Date(ev.timestamp) + VENTANA_MS) } },
    select: CAMPOS,
});

/**
 * Oculta el aviso de más y le anota al otro que lo absorbió. Sólo si sigue visible (otro proceso
 * pudo llegar antes). Si OmniVision ya lo había completado, se deshace: la matrícula, la persona y
 * la decisión son del evento que queda, no de éste.
 */
async function marcar(prisma, doble, gemelo) {
    const seg = Math.round((+new Date(gemelo.timestamp) - +new Date(doble.timestamp)) / 1000);
    const p = objeto(doble.porque) || {};
    const porque = { v: 1, regla: "sin-lectura", camino: "ANPR", de: null, camara: p.camara || null, barrera: { que: "no-corresponde", detalle: null }, parecida: null, evento: "UNKNOWN", unica: !!p.unica, doble: { de: gemelo.id, seg } };
    const r = await prisma.accessEvent.updateMany({
        where: { id: doble.id, sinVehiculo: false },
        data: { sinVehiculo: true, plateDetected: "NO_LEIDA", plateNumber: "NO_LEIDA", userId: null, credentialId: null, decision: "DENY", porque },
    });
    if (!r.count) return null;
    await anotarRepeticion(prisma, gemelo.id, "doble", doble.timestamp);
    return { dobleId: doble.id, gemeloId: gemelo.id, seg };
}

/** Lo que releyó OmniVision en un evento, si leyó una matrícula (segura o con dudas). */
function leyo(rel) { return rel && (rel.estado === "LEIDA" || rel.estado === "DUDOSA") && limpia(rel.plate) ? limpia(rel.plate) : null; }

/**
 * Tras releer un aviso sin matrícula: si OmniVision leyó la matrícula de una lectura vecina, es su
 * gemelo. Devuelve `{ dobleId, gemeloId, seg }` o null. No tira.
 */
async function juntarSinLeer(prisma, eventoId, omni) {
    try {
        const ev = await prisma.accessEvent.findUnique({ where: { id: eventoId }, select: CAMPOS });
        if (!ev || !ev.deviceId || ev.sinVehiculo || !origen(ev).sinLeer) return null;
        const leida = limpia(omni) || leyo(await prisma.relectura.findUnique({ where: { accessEventId: eventoId }, select: { estado: true, plate: true } }));
        if (!leida) return null;
        const g = gemeloDe(ev, leida, await vecinosDe(prisma, ev));
        return g ? await marcar(prisma, ev, g) : null;
    } catch (e) { console.error("[aviso-doble] no se pudo juntar:", (e && e.message) || e); return null; }
}

/**
 * Tras crear una lectura: los avisos sin matrícula de esa cámara, a menos de 20 s, en los que
 * OmniVision ya leyó esta misma matrícula, son gemelos suyos. Devuelve la lista (puede ser vacía).
 */
async function juntarLeida(prisma, eventoId) {
    try {
        const ev = await prisma.accessEvent.findUnique({ where: { id: eventoId }, select: CAMPOS });
        if (!ev || !ev.deviceId || ev.sinVehiculo) return [];
        const camara = origen(ev).camara;
        if (!camara) return [];
        const candidatos = (await vecinosDe(prisma, ev)).filter((v) => !v.sinVehiculo && origen(v).sinLeer);
        if (!candidatos.length) return [];
        const rel = await prisma.relectura.findMany({ where: { accessEventId: { in: candidatos.map((c) => c.id) } }, select: { accessEventId: true, estado: true, plate: true } });
        const por = new Map(rel.map((r) => [r.accessEventId, r]));
        const hechos = [];
        for (const c of candidatos) {
            const o = leyo(por.get(c.id));
            if (!o || !mismaChapa(camara, o)) continue;
            const m = await marcar(prisma, c, ev);
            if (m) hechos.push(m);
        }
        return hechos;
    } catch (e) { console.error("[aviso-doble] no se pudo juntar:", (e && e.message) || e); return []; }
}

module.exports = { juntarSinLeer, juntarLeida, gemeloDe, origen, mismaChapa, VENTANA_MS };
