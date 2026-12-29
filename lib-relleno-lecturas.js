/**
 * El relleno de lecturas: lo que la cámara leyó y nunca llegó como evento pasa solo al historial (29/12).
 *
 * Nico, después de trece días con medio parque sin llegada desde el servidor: «quiero saber cómo
 * manejamos los eventos cuando pasa algo así, que se pierden días». La respuesta era: no los
 * manejamos. `camara-log` copia a `LecturaCamara` lo que cada lectora dice que leyó, pero pasar eso
 * al historial era un guion que se corría a mano (15/12, f216), y sólo rellenaba la COLA: desde la
 * última lectura que había llegado en vivo. Un aviso que se pierde en el medio —el receptor
 * reiniciándose, el espejo caído diez minutos— no lo veía nadie.
 *
 * Acá se decide, lectura por lectura, cuáles no tienen su evento, y se juntan en PASADAS.
 *
 * MEDIDO ANTES DE ESCRIBIRLO (lab, 12 al 29/12, las tres lectoras):
 *  · «LPR Salida»: 29.070 lecturas con chapa copiadas contra 8.568 eventos en vivo, 3,4 lecturas
 *    por evento. La cámara dispara hasta una vez por segundo mientras ve el vehículo, y el receptor
 *    deja UN evento por pasada (antirrebote de 20 s) y calla al auto quieto frente a la cámara
 *    hasta diez minutos (lib-chapa-quieta). Pasar cada lectura sin evento propio hubiera
 *    triplicado el historial.
 *  · Con las reglas de abajo, en un día normal crearía entre 0 y 4 eventos en «LPR Salida» (sobre
 *    400 a 1.000) y ninguno en las otras dos. En los cortes crearía lo que faltó: el 14 y 15/12,
 *    304 + 49 en «LPR Entrada» y 221 + 42 en «MATRICULA SALIDA» (el guion a mano había hecho
 *    323 + 50 y 223 + 43, sin juntar pasadas), y 118 de «LPR Salida» el 15/12 que el guion no vio
 *    porque estaban en el medio, no en la cola.
 *  · Sin la regla de «un evento cualquiera a cinco segundos», 43 de 189 eran la misma pasada
 *    leída con otra chapa. Con ella, ninguna.
 *
 * Las reglas:
 *
 *  · Una lectura está EXPLICADA si hay un evento de esa cámara con la misma chapa —o una parecida:
 *    la misma pasada leída distinto (lib-pasada-parecida)— desde diez minutos antes hasta un minuto
 *    después. Es la ventana más larga con la que el receptor calla una repetición. También si hay
 *    un evento de cualquier chapa a cinco segundos.
 *  · Las que quedan sin explicar se juntan en pasadas con el mismo criterio, y cada pasada es UN
 *    evento, con la hora de su primera lectura.
 *  · Ante la duda, no se crea. Un evento recuperado de menos es un hueco que ya estaba; uno de más
 *    es un vehículo que no pasó.
 *
 * Lo que NO arregla: la cámara guarda unas 20 lecturas. Si no se llega a la CÁMARA durante horas,
 * al volver sólo están las últimas; lo anterior se perdió en la cámara, no acá.
 *
 * Lo recuperado no tiene foto (la cámara no la guarda en su memoria) y no dispara avisos: una
 * lectura de hace tres horas no puede abrir una barrera ni mandarle un WhatsApp a nadie.
 *
 * Esta parte es pura; quien escribe en la base es `rellenar`, abajo. CommonJS: lo usa camara-log.js.
 */
"use strict";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parecidas, sinLectura, evaluar } = require("./lib-decision-lpr");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { normalizarChapa, formatoDe } = require("./lib-chapa");

/** La ventana más larga con la que el receptor calla una repetición: el auto quieto (lib-chapa-quieta). */
const VENTANA_ANTES_MS = 10 * 60_000;
/** El evento puede llevar la hora del servidor y no la de la cámara: llega un poco después. */
const VENTANA_DESPUES_MS = 60_000;
/**
 * Un evento de CUALQUIER chapa a esta distancia explica la lectura: es la misma pasada leída tan
 * distinto que ya no se parece (SDO3995 / 3913995 difieren en tres caracteres). Dos vehículos
 * distintos por la misma lectora en cinco segundos es rarísimo; un evento de más, no.
 */
const CERCA_MS = 5000;
/** Cuánto se espera antes de dar una lectura por perdida: el aviso en vivo puede venir demorado (8,5 s medidos en LPR Salida). */
const GRACIA_MS = 3 * 60_000;
/** La primera vez, y después de estar apagado, no se mira más atrás que esto. */
const ATRAS_MAX_MS = 24 * 3600_000;
const AJUSTE = "RELLENO_LECTURAS";

const limpia = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const misma = (a, b) => !!a && !!b && (a === b || parecidas(a, b));

/**
 * Qué pasadas no tienen evento.
 *
 * `lecturas`: [{ picName, t (ms), plate, lista }] de UNA cámara. `eventos`: [{ t (ms), plates: [..] }]
 * de esa cámara (en vivo y ya recuperados). `desde`: sólo se devuelven las pasadas que EMPIEZAN en
 * una lectura con `nueva: true`; las demás lecturas se pasan para dar contexto (la pasada que
 * empezó en la tanda anterior ya tiene su evento, o se decidió no crearlo).
 */
function pasadasSinEvento(lecturas, eventos) {
    const evs = eventos.map((e) => ({ t: e.t, plates: (e.plates || []).map(limpia).filter(Boolean) })).sort((a, b) => a.t - b.t);
    const explicada = (l) => {
        // Pocos eventos por ventana: se recorre desde el primero que puede caer adentro.
        let lo = 0, hi = evs.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (evs[m].t < l.t - VENTANA_ANTES_MS) lo = m + 1; else hi = m; }
        for (let i = lo; i < evs.length && evs[i].t <= l.t + VENTANA_DESPUES_MS; i++) {
            if (Math.abs(evs[i].t - l.t) <= CERCA_MS) return true;
            if (evs[i].plates.some((p) => misma(p, l.chapa))) return true;
        }
        return false;
    };
    const pasadas = [];
    const orden = lecturas.map((l) => ({ ...l, chapa: limpia(l.plate) })).filter((l) => l.chapa && !sinLectura(l.chapa)).sort((a, b) => a.t - b.t);
    for (const l of orden) {
        if (explicada(l)) continue;
        // ¿Sigue una pasada que ya está abierta? La misma chapa (o parecida) dentro de la ventana.
        const abierta = pasadas.findLast((p) => l.t - p.ultima <= VENTANA_ANTES_MS && p.chapas.some((c) => misma(c, l.chapa)));
        if (abierta) { abierta.ultima = l.t; abierta.n++; abierta.veces[l.chapa] = (abierta.veces[l.chapa] || 0) + 1; if (!abierta.chapas.includes(l.chapa)) abierta.chapas.push(l.chapa); if (l.lista && !abierta.lista) abierta.lista = l.lista; continue; }
        pasadas.push({ t: l.t, ultima: l.t, n: 1, picName: l.picName, nueva: !!l.nueva, chapas: [l.chapa], veces: { [l.chapa]: 1 }, lista: l.lista || null });
    }
    return pasadas.filter((p) => p.nueva).map((p) => ({ t: p.t, ultima: p.ultima, lecturas: p.n, picName: p.picName, lista: p.lista, chapa: mejorChapa(p.veces) }));
}

/**
 * De las chapas con que se leyó una pasada, cuál queda: la que tiene formato de matrícula antes que
 * la que no, y entre iguales la que más veces se leyó. Nunca por confianza (medido: acierta el 50 %).
 */
function mejorChapa(veces) {
    return Object.entries(veces).sort((a, b) => (formatoDe(b[0]) ? 1 : 0) - (formatoDe(a[0]) ? 1 : 0) || b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
}

/** Lo que la cámara dijo de su lista (`matchingResult`), como lo entiende el motor de decisión. */
function listaDeCamara(lista) {
    const x = String(lista || "").toLowerCase();
    return x.startsWith("white") ? "blanca" : x.startsWith("black") ? "negra" : null;
}

/**
 * Una vuelta del relleno: mira las lecturas copiadas desde la vuelta anterior y crea los eventos
 * que faltan. `ensayo`: cuenta y no escribe (ni el evento ni hasta dónde llegó).
 *
 * Devuelve { creadas, porCamara: { nombre: n }, hasta }.
 */
async function rellenar(prisma, { ahora = Date.now(), ensayo = false, desde = null } = {}) {
    const guardado = await prisma.setting.findUnique({ where: { key: AJUSTE } }).catch(() => null);
    let marca = null; try { marca = guardado ? Date.parse(JSON.parse(guardado.value).hasta) : null; } catch { marca = null; }
    const piso = ahora - ATRAS_MAX_MS;
    const inicio = desde != null ? desde : Math.max(Number.isFinite(marca) ? marca : piso, piso);
    const fin = ahora - GRACIA_MS;
    if (fin <= inicio) return { creadas: 0, porCamara: {}, hasta: new Date(inicio).toISOString() };

    // Las lecturas copiadas en este tramo (por cuándo se COPIARON: una cámara que vuelve trae lecturas de antes).
    const tanda = await prisma.lecturaCamara.findMany({ where: { createdAt: { gt: new Date(inicio), lte: new Date(fin) }, plate: { not: null } }, select: { deviceId: true, picName: true, ts: true, plate: true, lista: true }, orderBy: { ts: "asc" } });
    const porEquipo = new Map();
    for (const l of tanda) { if (!porEquipo.has(l.deviceId)) porEquipo.set(l.deviceId, []); porEquipo.get(l.deviceId).push(l); }
    let creadas = 0; const porCamara = {};
    for (const [deviceId, nuevas] of porEquipo) {
        const equipo = await prisma.device.findUnique({ where: { id: deviceId }, select: { name: true, direction: true, deviceType: true } });
        // Sólo las lectoras de acceso: las demás cámaras con ANPR no abren eventos de acceso por este camino.
        if (!equipo || equipo.deviceType !== "LPR_CAMERA") continue;
        const t0 = nuevas[0].ts.getTime(), t1 = nuevas[nuevas.length - 1].ts.getTime();
        const [contexto, eventos] = await Promise.all([
            prisma.lecturaCamara.findMany({ where: { deviceId, ts: { gte: new Date(t0 - VENTANA_ANTES_MS), lte: new Date(t1) }, plate: { not: null } }, select: { picName: true, ts: true, plate: true, lista: true } }),
            prisma.accessEvent.findMany({ where: { deviceId, timestamp: { gte: new Date(t0 - 2 * VENTANA_ANTES_MS), lte: new Date(t1 + VENTANA_DESPUES_MS) } }, select: { timestamp: true, plateDetected: true, plateNumber: true } }),
        ]);
        const sonNuevas = new Set(nuevas.map((l) => l.picName));
        const faltan = pasadasSinEvento(
            contexto.map((l) => ({ picName: l.picName, t: l.ts.getTime(), plate: l.plate, lista: l.lista, nueva: sonNuevas.has(l.picName) })),
            eventos.map((e) => ({ t: e.timestamp.getTime(), plates: [e.plateDetected, e.plateNumber] })),
        );
        for (const f of faltan) {
            // Por si una vuelta anterior creó el evento y se cortó antes de anotar hasta dónde llegó.
            const ya = await prisma.$queryRaw`SELECT 1 FROM "AccessEvent" WHERE "deviceId" = ${deviceId} AND porque->>'picName' = ${f.picName} LIMIT 1`;
            if (ya.length) continue;
            porCamara[equipo.name] = (porCamara[equipo.name] || 0) + 1; creadas++;
            if (ensayo) continue;
            const chapa = (normalizarChapa(f.chapa) || {}).plate || f.chapa;
            const instante = new Date(f.t);
            // La misma regla que decide una lectura en vivo, con el instante en que pasó.
            const d = await evaluar(prisma, { chapa, instante, camino: "ANPR", camara: listaDeCamara(f.lista), lectura: { lector: "camara" } });
            await prisma.accessEvent.create({
                data: {
                    timestamp: instante, deviceId, accessType: "PLATE", decision: d.decision,
                    credentialId: d.credencial ? d.credencial.id : null, userId: d.credencial ? d.credencial.userId : null,
                    plateDetected: chapa, plateNumber: f.chapa, direction: equipo.direction || "ENTRY", location: equipo.name,
                    details: "Recuperada de la memoria de la cámara (sin foto): no llegó en vivo.",
                    // La barrera no se anota: no se sabe qué hizo la cámara en ese momento, y acá no se abrió nada.
                    porque: { ...d.porque, barrera: null, origen: "memoria-camara", picName: f.picName, lecturas: f.lecturas, recuperadaEl: new Date(ahora).toISOString() },
                },
            });
        }
    }
    const hasta = new Date(fin).toISOString();
    if (!ensayo) await prisma.setting.upsert({ where: { key: AJUSTE }, update: { value: JSON.stringify({ hasta, ultimas: creadas, t: new Date(ahora).toISOString() }) }, create: { key: AJUSTE, value: JSON.stringify({ hasta, ultimas: creadas, t: new Date(ahora).toISOString() }) } });
    return { creadas, porCamara, hasta };
}

module.exports = { pasadasSinEvento, mejorChapa, listaDeCamara, rellenar, VENTANA_ANTES_MS, VENTANA_DESPUES_MS, CERCA_MS, GRACIA_MS, ATRAS_MAX_MS, AJUSTE };
