/**
 * Los carriles, zonas y líneas del calibrador, para las lecturas que hace la propia cámara (ANPR) (30/11).
 *
 * Nico: «las ANPR, ¿es posible que podamos realizar el mismo dibujo del calibrador que tenemos en
 * omni-lpr, con los carriles, sentidos, etc., para enriquecer las lecturas?».
 *
 * La geometría es la misma de OmniVision (lib-geometria-lpr.js) y se guarda en el mismo lugar
 * (Device.lprGeometria): acá sólo está lo que cambia cuando quien lee es la cámara.
 *
 * QUÉ MANDA LA CÁMARA (medido en el lab, 3 días, 12.110 avisos):
 *   · el recuadro de la matrícula, en milésimas del cuadro (0–1000), en todos los avisos leídos;
 *   · `direction`: forward / reverse / unknown. En LPR Entrada y MATRICULA SALIDA casi todo es
 *     «reverse» (92 % y 94 % de las pasadas); en LPR Salida, «unknown» en 8 de cada 10. No se sabe todavía qué
 *     quiere decir cada valor en cada instalación: se guarda tal cual, no se interpreta;
 *   · `vehicleInfo.index`: el contador de vehículo de la cámara. Los avisos repetidos de una misma
 *     pasada lo comparten.
 *   (`detectDir` y `detectType` vienen siempre iguales —8 y 0—: no dicen nada y no se guardan.)
 *
 * EL MOVIMIENTO: una cámara avisa una sola vez por vehículo (LPR Entrada, MATRICULA SALIDA: 0 de
 * 2.500 pasadas con más de un aviso) o varias (LPR Salida: 1.179 de 3.338, y en 1.133 el recuadro
 * se movió, 222 milésimas de mediana en 15 s). Con un solo aviso se sabe DÓNDE estaba la matrícula
 * pero no hacia dónde iba; con varios se sabe también eso, y justo en la cámara donde `direction`
 * dice «unknown». Los avisos repetidos ya los frenaba el antirrebote («misma pasada»): ahora,
 * además de contarlos, se guarda dónde estaba la matrícula en cada uno.
 *
 * ETAPA DE PRUEBA: esto ANOTA en el porqué del evento qué carril, zona o línea tomó la lectura.
 * No cambia la decisión, ni el sentido del evento, ni descarta nada. Tampoco escribe en la cámara.
 *
 * La relación de aspecto: la cámara normaliza cada eje por separado y no dice cuánto mide el
 * cuadro. Se asume 16:9 (lo son las lectoras instaladas); sólo importa para saber si un
 * movimiento va a favor de la flecha de un carril, no para saber en qué carril cae.
 */
"use strict";

const { leerGeometria, movimiento, evaluarGeometria } = require("./lib-geometria-lpr");

const AR = 16 / 9;
/** Cuántos recuadros se guardan por evento: el del aviso que lo abrió y los de sus repeticiones. */
const MAX_CAJAS = 12;
const r4 = (n) => Math.round(n * 10000) / 10000;
const num = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * El recuadro que manda la cámara (milésimas del cuadro, desde arriba a la izquierda) → fracciones
 * 0..1, que es en lo que está dibujada la geometría. Si no parece estar en milésimas, null: no se
 * adivina otra escala.
 */
function cajaDeCamara(rect) {
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(num)) return null;
    const { x, y, w, h } = rect;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x > 1000 || y > 1000 || w > 1000 || h > 1000) return null;
    return { x: r4(x / 1000), y: r4(y / 1000), w: r4(Math.min(w, 1000 - x) / 1000), h: r4(Math.min(h, 1000 - y) / 1000) };
}

/** Lo que dijo la cámara del sentido, sólo si dijo algo. */
const sentidoDeCamara = (v) => (v === "forward" || v === "reverse" ? v : null);

/**
 * Lo que se guarda en `porque.geometria` cuando el aviso abre un evento. Sin recuadro, null: no
 * hay nada que ubicar (un aviso sin matrícula no lo trae).
 *
 *   { v: 1, cajas: [{ x, y, w, h, s }], camara: "forward"|"reverse"|null, indice: n|null,
 *     veredicto?: { pasa, motivo, elemento?, nombre?, sentido?, mov? } }
 *
 * `cajas[0]` es el recuadro de la foto del evento; las siguientes, los de los avisos repetidos de
 * la misma pasada, con `s` = segundos desde el primero.
 */
function inicial({ rect, direction = null, indice = null } = {}) {
    const caja = cajaDeCamara(rect);
    if (!caja) return null;
    const i = Number(indice);
    return { v: 1, cajas: [{ ...caja, s: 0 }], camara: sentidoDeCamara(direction), indice: indice != null && indice !== "" && Number.isFinite(i) ? i : null };
}

/** Los recuadros guardados, limpios (lo que venga roto de la base no se usa). */
function cajasDe(g) {
    const l = g && Array.isArray(g.cajas) ? g.cajas : [];
    return l.filter((c) => c && [c.x, c.y, c.w, c.h].every(num) && c.w > 0 && c.h > 0);
}

/** Hacia dónde se movió la matrícula en la imagen, en una palabra. null = no se sabe. */
function haciaDonde(mov) {
    if (!mov) return null;
    return Math.abs(mov.dy) >= Math.abs(mov.dx) ? (mov.dy > 0 ? "abajo" : "arriba") : (mov.dx > 0 ? "derecha" : "izquierda");
}

/** El movimiento entre el primer aviso y el último de la pasada. null con un solo aviso o casi sin moverse. */
function movimientoDe(g, ar = AR) {
    return movimiento(cajasDe(g).map((c, i) => ({ recuadro: { ...c, ar }, cuadro: i })));
}

/**
 * Qué dice la geometría dibujada de esta lectura. null si la cámara no tiene nada dibujado (o lo
 * tiene apagado) o si no hay recuadro.
 *
 * El lugar es el del PRIMER aviso (el de la foto del evento); el movimiento, del primero al último.
 * Las palabras de `motivo` son las del vivo del calibrador: carril, linea, zona, contramano, fuera.
 */
function juzgar(geo, g, ar = AR) {
    const cajas = cajasDe(g);
    if (!geo || !cajas.length) return null;
    const mov = movimientoDe(g, ar);
    const v = evaluarGeometria(geo, { ...cajas[0], ar }, mov);
    const motivo = String(v.motivo || "").split(" ")[0];
    const r = { pasa: !!v.pasa, motivo };
    if (v.elemento) r.elemento = v.elemento;
    if (v.nombre) r.nombre = v.nombre;
    if (v.sentido) r.sentido = v.sentido;
    const hacia = haciaDonde(mov);
    if (hacia) r.mov = hacia;
    return r;
}

/** Lo que escucha el calibrador (`lectura_lpr`, components/calibrador/EnVivo). `confianza` de 0 a 100. */
function paraElVivo({ deviceId, plate, confianza = null, cajas, veredicto = null, hayGeometria = false, foto = null, pasada = null }) {
    return {
        deviceId: String(deviceId), plate: String(plate), fuente: "anpr", baja: false,
        confianza: num(confianza) ? confianza / 100 : null,
        ts: new Date().toISOString(),
        trayectoria: cajasDe({ cajas }).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })),
        // Sin nada dibujado el calibrador dice «sin carriles: todo el cuadro», como con OmniVision.
        veredicto: veredicto ? { pasa: veredicto.pasa, motivo: veredicto.motivo, nombre: veredicto.nombre || null, sentido: veredicto.sentido || null, geometria: true } : { pasa: true, motivo: "sin", nombre: null, sentido: null, geometria: !!hayGeometria },
        foto: foto || null,
        // El evento de la pasada: un aviso repetido reemplaza al anterior en pantalla en vez de sumarse.
        pasada: pasada ? String(pasada) : null,
    };
}

// ── La base ─────────────────────────────────────────────────────────────────────────────────

/* Las dos escrituras son una sola consulta cada una y tocan su propia rama del porqué: en el mismo
   instante otro camino le está sumando la repetición al antirrebote (lib-decision-lpr,
   anotarRepeticion), y leer–cambiar–escribir desde acá pisaría esa cuenta. */
const SQL_CAJA = `UPDATE "AccessEvent"
   SET porque = jsonb_set(porque, '{geometria,cajas}', (porque->'geometria'->'cajas') || $2::jsonb)
 WHERE id = $1 AND jsonb_typeof(porque->'geometria'->'cajas') = 'array'
   AND jsonb_array_length(porque->'geometria'->'cajas') < ${MAX_CAJAS}
RETURNING "deviceId", "plateDetected", "snapshotPath", porque->'geometria' AS g`;
const SQL_VEREDICTO = `UPDATE "AccessEvent"
   SET porque = jsonb_set(porque, '{geometria,veredicto}', $2::jsonb)
 WHERE id = $1 AND jsonb_typeof(porque->'geometria') = 'object'`;

/**
 * Un aviso repetido de la misma pasada: se le suma su recuadro al evento que ya estaba y, si la
 * cámara tiene geometría, se vuelve a mirar (ahora puede haber movimiento). Devuelve lo que
 * necesita el vivo del calibrador, o null si no había dónde anotarlo. No tira: es un dato de la
 * ficha, no puede frenar una lectura.
 */
async function repeticion(prisma, eventoId, rect, segundos) {
    const caja = cajaDeCamara(rect);
    if (!eventoId || !caja) return null;
    try {
        const s = num(segundos) && segundos >= 0 ? Math.round(segundos * 10) / 10 : null;
        const filas = await prisma.$queryRawUnsafe(SQL_CAJA, String(eventoId), JSON.stringify([{ ...caja, s }]));
        const f = filas && filas[0];
        if (!f || !f.deviceId || !f.g) return null;
        const equipo = await prisma.device.findUnique({ where: { id: f.deviceId }, select: { lprGeometria: true } });
        const geo = leerGeometria(equipo && equipo.lprGeometria);
        const veredicto = juzgar(geo, f.g);
        if (veredicto) await prisma.$executeRawUnsafe(SQL_VEREDICTO, String(eventoId), JSON.stringify(veredicto));
        return { deviceId: f.deviceId, plate: f.plateDetected, foto: f.snapshotPath || null, cajas: cajasDe(f.g), veredicto, hayGeometria: !!geo };
    } catch (e) { console.error("[geometria-anpr] no se pudo anotar el recuadro:", (e && e.message) || e); return null; }
}

// ── Probar un dibujo contra lo que ya pasó ───────────────────────────────────────────────────

/**
 * «Con este dibujo»: qué habría dicho una geometría de un lote de lecturas ya hechas. Es lo que le
 * muestra el calibrador a quien dibuja, antes de guardar. `lecturas`: [{ cajas }], como en el porqué.
 *
 *   { lecturas, conMovimiento, fuera, contramano,
 *     elementos: [{ id, tipo, nombre, n, movidas }] }   (`movidas`: en cuántas se vio el movimiento)
 */
function probar(geo, lecturas, ar = AR) {
    const elementos = new Map();
    if (geo) {
        for (const c of geo.carriles) elementos.set(c.id, { id: c.id, tipo: "carril", nombre: c.nombre, n: 0, movidas: 0 });
        for (const l of geo.lineas) elementos.set(l.id, { id: l.id, tipo: "linea", nombre: l.nombre, n: 0, movidas: 0 });
        for (const z of geo.zonas) elementos.set(z.id, { id: z.id, tipo: "zona", nombre: z.nombre, n: 0, movidas: 0 });
    }
    const r = { lecturas: 0, conMovimiento: 0, fuera: 0, contramano: 0, elementos: [] };
    for (const l of lecturas || []) {
        const v = juzgar(geo, l, ar);
        if (!v) continue;
        r.lecturas++;
        if (v.mov) r.conMovimiento++;
        if (v.motivo === "contramano") r.contramano++;
        else if (!v.pasa) r.fuera++;
        else { const e = elementos.get(v.elemento); if (e) { e.n++; if (v.mov) e.movidas++; } }
    }
    r.elementos = [...elementos.values()];
    return r;
}

module.exports = { AR, MAX_CAJAS, cajaDeCamara, sentidoDeCamara, inicial, cajasDe, haciaDonde, movimientoDe, juzgar, paraElVivo, repeticion, probar, leer: leerGeometria };
