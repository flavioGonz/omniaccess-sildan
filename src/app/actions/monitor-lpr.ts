"use server";

/**
 * El pedido del Monitor LPR (30/11). Antes usaba `getAccessEvents`, que es el del Historial: 50
 * lecturas de los dos sentidos juntas, cada una con la ficha ENTERA de su cámara (43 campos, 75 de
 * los 141 KB), el documento, el correo y el teléfono de la persona, y una cuenta de estadías sobre
 * todo el historial de esas chapas que el monitor no dibuja. Y lo repetía cada 5 segundos.
 *
 * Éste trae lo que el monitor dibuja: las últimas de CADA sentido, con los filtros aplicados acá
 * (antes se filtraban en el navegador sobre las 50 que hubiera), los números de hoy, y los colores
 * y tipos que hay para elegir. Si el navegador ya tiene esta misma respuesta, se le dice «igual».
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { adjuntarRelectura, adjuntarVigilancia } from "@/lib/lecturas-adjuntos";
import { collectVehicleFacets, parseVehicleMeta } from "@/lib/vehicle-details";
import { createHash } from "node:crypto";
import {
    conIgnorada, esSinLeer, FRECUENTE_DIAS_MIN, FRECUENTE_VENTANA_DIAS, FRECUENTES_A_LA_VISTA, leerIgnoradas, normalizarChapa,
    POR_SENTIDO, fotosDeFila, SENTIDOS, VENTANA_MS, type Sentido,
} from "@/lib/monitor-lpr";
import { ZONA } from "@/lib/fechas";
import { leerAjuste, guardarAjuste } from "@/lib/ajustes-db";
import { getSession } from "@/app/actions/auth";
import { getEventsCountToday } from "@/app/actions/history";

/** Lo que se manda de cada lectura. Del equipo y de la persona, sólo lo que la fila y la ficha muestran. */
const SELECCION = {
    id: true, timestamp: true, accessType: true, decision: true, plateDetected: true, plateNumber: true, direction: true,
    snapshotPath: true, imagePath: true, details: true, porque: true, deviceId: true, userId: true, credentialId: true, location: true,
    user: { select: { id: true, name: true, role: true, vip: true, phone: true, apartment: true, unit: { select: { name: true } }, vehicles: { select: { plate: true, brand: true } } } },
    device: { select: { id: true, name: true, direction: true, deviceType: true, lprVerifica: true } },
} satisfies Prisma.AccessEventSelect;

export type PedidoMonitor = {
    /** Sólo estas cámaras (el área elegida). null: todas. */
    deviceIds?: string[] | null;
    decision?: "ALL" | "GRANT" | "DENY";
    color?: string | null;
    tipo?: string | null;
    /** Las anteriores a este instante, de un sentido («Ver anteriores»). Sin esto, la cabeza de los dos. */
    antes?: { sentido: Sentido; ts: string } | null;
    /** La huella de la última respuesta que el navegador tiene. */
    huella?: string | null;
};

/** La huella de una respuesta: si el navegador ya tiene esto mismo, no se le vuelve a mandar. */
const huellaDe = (dato: unknown) => createHash("sha1").update(JSON.stringify(dato)).digest("base64url").slice(0, 20);

type Donde = Prisma.AccessEventWhereInput;
const limpiarIds = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length < 64).slice(0, 500) : null);

/** Cuántas lecturas se revisan como mucho para filtrar por color o tipo (van adentro de `details`). */
const TOPE_REVISION = 6000;

async function tanda(base: Donde, sentido: Sentido, o: { color: string | null; tipo: string | null; antes: Date | null }) {
    const where: Donde = { ...base, direction: sentido, ...(o.antes ? { timestamp: { ...(base.timestamp as object), lt: o.antes } } : {}) };
    let ids: string[] | null = null;
    if (o.color || o.tipo) {
        // El color y el tipo los escribe la cámara adentro del detalle: se leen con el mismo lector que arma las opciones.
        const cand = await prisma.accessEvent.findMany({ where, select: { id: true, details: true }, orderBy: { timestamp: "desc" }, take: TOPE_REVISION });
        ids = cand.filter((c) => { const m = parseVehicleMeta(c.details); return (!o.color || m.color === o.color) && (!o.tipo || m.typeLabel === o.tipo); }).slice(0, POR_SENTIDO + 1).map((c) => c.id);
        if (!ids.length) return { filas: [], hayMas: false };
    }
    const filas = await prisma.accessEvent.findMany({ where: ids ? { id: { in: ids } } : where, select: SELECCION, orderBy: { timestamp: "desc" }, take: POR_SENTIDO + 1 });
    return { filas: filas.slice(0, POR_SENTIDO), hayMas: filas.length > POR_SENTIDO };
}

/** Los colores y tipos que hay para elegir: de toda la ventana, no de lo que quedó en pantalla. Se recuerdan medio minuto. */
const FACETAS_MS = 30_000;
const g = globalThis as unknown as { __facetasMonitor?: Map<string, { al: number; v: { colors: string[]; types: string[] } }> };
async function facetas(base: Donde, clave: string) {
    const m = g.__facetasMonitor || (g.__facetasMonitor = new Map());
    const c = m.get(clave);
    if (c && Date.now() - c.al < FACETAS_MS) return c.v;
    const filas = await prisma.accessEvent.findMany({ where: { ...base, direction: { in: SENTIDOS } }, select: { details: true }, orderBy: { timestamp: "desc" }, take: TOPE_REVISION });
    const v = collectVehicleFacets(filas);
    if (m.size > 50) m.clear();
    m.set(clave, { al: Date.now(), v });
    return v;
}

/* ───────── Las que vuelven ───────── */

const desdeLaVentana = () => new Date(Date.now() - FRECUENTE_VENTANA_DIAS * 24 * 3600_000).toISOString();

/**
 * A cada lectura de una chapa que no es de nadie, en cuántos días distintos de la última semana se
 * la vio (sólo si llega al mínimo: así la fila puede decir «vino 4 de los últimos 7 días»). Una
 * consulta para toda la tanda. Si falla, las filas van sin el dato.
 */
async function conFrecuencia<T extends { plateDetected?: string | null; decision?: string | null; userId?: string | null }>(filas: T[]): Promise<(T & { frecuencia?: { dias: number; lecturas: number } })[]> {
    const chapas = [...new Set(filas.filter((f) => f.decision !== "GRANT" && !f.userId && !esSinLeer(f.plateDetected)).map((f) => String(f.plateDetected).toUpperCase()))];
    if (!chapas.length) return filas;
    try {
        const r = await prisma.$queryRaw<{ pl: string; dias: number; c: number }[]>`
            SELECT upper("plateDetected") pl, count(DISTINCT ((timestamp AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA})::date)::int dias, count(*)::int c
            FROM "AccessEvent"
            WHERE "accessType" = 'PLATE' AND "sinVehiculo" = false AND decision <> 'GRANT' AND "userId" IS NULL
              AND upper("plateDetected") IN (${Prisma.join(chapas)})
              AND timestamp > (${desdeLaVentana()}::timestamptz AT TIME ZONE 'UTC')
            GROUP BY 1 HAVING count(DISTINCT ((timestamp AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA})::date) >= ${FRECUENTE_DIAS_MIN}`;
        if (!r.length) return filas;
        const m = new Map(r.map((x) => [x.pl, { dias: Number(x.dias), lecturas: Number(x.c) }]));
        return filas.map((f) => { const v = f.decision !== "GRANT" && !f.userId ? m.get(String(f.plateDetected || "").toUpperCase()) : undefined; return v ? { ...f, frecuencia: v } : f; });
    } catch { return filas; }
}

const CLAVE_IGNORADAS = "LPR_FRECUENTES_IGNORADAS";
export type Frecuente = {
    plate: string; dias: number; lecturas: number; ultima: string; camara: string | null; sentido: string | null;
    /** Las claves de las imágenes de su última lectura: el recorte de la chapa y la captura. */
    recorte: string | null; captura: string | null;
    marca: string | null; color: string | null; tipo: string | null;
};

/**
 * La bandeja de las que vuelven y no están registradas: chapas leídas, sin dueño, vistas en
 * `FRECUENTE_DIAS_MIN` días distintos o más de la última semana. Quedan afuera las que hoy ya son
 * de alguien (se registraron después), las de la lista de vigilancia y las marcadas «no es de acá».
 */
export async function leerFrecuentes(pedido: { deviceIds?: string[] | null } = {}) {
    const ids = limpiarIds(pedido?.deviceIds);
    try {
        const filas = await prisma.$queryRaw<{ pl: string; dias: number; c: number; ultima: Date }[]>`
            SELECT upper("plateDetected") pl, count(DISTINCT ((timestamp AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA})::date)::int dias, count(*)::int c, max(timestamp) ultima
            FROM "AccessEvent"
            WHERE "accessType" = 'PLATE' AND "sinVehiculo" = false AND decision <> 'GRANT' AND "userId" IS NULL
              AND "plateDetected" IS NOT NULL AND upper("plateDetected") NOT IN ('NO_LEIDA', 'UNKNOWN', 'S/P', 'DOOR_OPEN', 'DOOR_CLOSE')
              AND (details IS NULL OR details NOT LIKE 'Proveedor%')
              AND timestamp > (${desdeLaVentana()}::timestamptz AT TIME ZONE 'UTC')
              ${ids ? Prisma.sql`AND "deviceId" IN (${Prisma.join(ids.length ? ids : [""])})` : Prisma.empty}
            GROUP BY 1 HAVING count(DISTINCT ((timestamp AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA})::date) >= ${FRECUENTE_DIAS_MIN}
            ORDER BY 2 DESC, 3 DESC LIMIT 1500`;
        const chapas = filas.map((f) => f.pl);
        const [cred, veh, vig, ajuste] = chapas.length ? await Promise.all([
            prisma.credential.findMany({ where: { type: "PLATE", value: { in: chapas } }, select: { value: true } }),
            prisma.vehicle.findMany({ where: { plate: { in: chapas } }, select: { plate: true } }),
            prisma.plateWatch.findMany({ where: { active: true, plate: { in: chapas } }, select: { plate: true } }),
            leerAjuste(CLAVE_IGNORADAS),
        ]) : [[], [], [], await leerAjuste(CLAVE_IGNORADAS)] as const;
        const ignoradas = leerIgnoradas(ajuste?.value);
        const fuera = new Set([...cred.map((x) => normalizarChapa(x.value)), ...veh.map((x) => normalizarChapa(x.plate)), ...vig.map((x) => normalizarChapa(x.plate))]);
        const deNadie = filas.filter((f) => !fuera.has(normalizarChapa(f.pl)));
        const ign = new Set(ignoradas);
        const quedan = deNadie.filter((f) => !ign.has(normalizarChapa(f.pl)));
        const vista = quedan.slice(0, FRECUENTES_A_LA_VISTA);
        // La última lectura de cada una: de ahí salen la foto, la cámara y lo que la cámara dijo del vehículo.
        const ultimas = vista.length ? await prisma.$queryRaw<{ pl: string; details: string | null; snapshotPath: string | null; imagePath: string | null; direction: string | null; camara: string | null }[]>`
            SELECT DISTINCT ON (upper(e."plateDetected")) upper(e."plateDetected") pl, e.details, e."snapshotPath", e."imagePath", e.direction::text direction, d.name camara
            FROM "AccessEvent" e LEFT JOIN "Device" d ON d.id = e."deviceId"
            WHERE e."accessType" = 'PLATE' AND upper(e."plateDetected") IN (${Prisma.join(vista.map((f) => f.pl))})
              AND e.timestamp > (${desdeLaVentana()}::timestamptz AT TIME ZONE 'UTC')
            ORDER BY upper(e."plateDetected"), e.timestamp DESC` : [];
        const porChapa = new Map(ultimas.map((u) => [u.pl, u]));
        const frecuentes: Frecuente[] = vista.map((f) => {
            const u = porChapa.get(f.pl), m = parseVehicleMeta(u?.details);
            return { plate: f.pl, dias: Number(f.dias), lecturas: Number(f.c), ultima: new Date(f.ultima).toISOString(), camara: u?.camara || null, sentido: u?.direction || null,
                recorte: fotosDeFila({ plateDetected: f.pl, details: u?.details }).chapas[0] ?? null, captura: u?.snapshotPath || u?.imagePath || null, marca: m.brand, color: m.color, tipo: m.typeLabel || null };
        });
        // De las ignoradas, las que hoy seguirían apareciendo: son las que tiene sentido volver a mostrar.
        const ignoradasAhora = deNadie.filter((f) => ign.has(normalizarChapa(f.pl))).slice(0, 200).map((f) => ({ plate: f.pl, dias: Number(f.dias), lecturas: Number(f.c) }));
        return { ok: true as const, frecuentes, total: quedan.length, ignoradas: ignoradasAhora, ventana: FRECUENTE_VENTANA_DIAS, minimo: FRECUENTE_DIAS_MIN };
    } catch (e) {
        console.error("[monitor-lpr] no se pudieron leer las frecuentes:", (e as Error)?.message || e);
        return { ok: false as const };
    }
}

/** «No es de acá» (o volver a mostrarla): la chapa deja de aparecer en la bandeja. No cambia ninguna decisión de acceso. */
export async function ignorarFrecuente(plate: string, ignorar: boolean) {
    const chapa = normalizarChapa(plate);
    if (chapa.length < 4 || chapa.length > 12) return { ok: false as const, error: "La matrícula no es válida." };
    try {
        const s = (await getSession().catch(() => null)) as { name?: string; sub?: string } | null;
        const lista = conIgnorada(leerIgnoradas((await leerAjuste(CLAVE_IGNORADAS))?.value), chapa, !!ignorar);
        await guardarAjuste(CLAVE_IGNORADAS, JSON.stringify(lista));
        await prisma.accionSistema.create({ data: { quien: String(s?.name || s?.sub || "panel"), accion: "lpr.frecuentes", objetivo: chapa, ok: true, detalle: ignorar ? "marcada «no es de acá»: deja de aparecer entre las frecuentes sin registrar" : "vuelve a aparecer entre las frecuentes sin registrar" } }).catch(() => { });
        return { ok: true as const };
    } catch (e) { return { ok: false as const, error: (e as Error)?.message || "No se pudo guardar." }; }
}

export async function leerMonitorLpr(pedido: PedidoMonitor = {}) {
    const ids = limpiarIds(pedido?.deviceIds);
    const decision = pedido?.decision === "GRANT" || pedido?.decision === "DENY" ? pedido.decision : null;
    const color = typeof pedido?.color === "string" && pedido.color && pedido.color !== "ALL" ? pedido.color.slice(0, 40) : null;
    const tipo = typeof pedido?.tipo === "string" && pedido.tipo && pedido.tipo !== "ALL" ? pedido.tipo.slice(0, 40) : null;
    const desde = new Date(Date.now() - VENTANA_MS);
    // Sin los disparos sin vehículo: no son accesos (ver getAccessEvents).
    const sinFiltro: Donde = { sinVehiculo: false, accessType: "PLATE", timestamp: { gte: desde }, ...(ids ? { deviceId: { in: ids } } : {}) };
    const base: Donde = { ...sinFiltro, ...(decision ? { decision } : {}) };
    try {
        // «Ver anteriores»: una tanda de un sentido, más vieja que lo que ya hay.
        const a = pedido?.antes;
        if (a && SENTIDOS.includes(a.sentido) && !Number.isNaN(Date.parse(a.ts))) {
            const t = await tanda(base, a.sentido, { color, tipo, antes: new Date(a.ts) });
            const filas = await conFrecuencia(await adjuntarRelectura(await adjuntarVigilancia(t.filas)));
            return { ok: true as const, igual: false as const, anteriores: true as const, sentido: a.sentido, lecturas: filas, hayMas: t.hayMas };
        }
        const [entradas, salidas, hoy, opciones] = await Promise.all([
            tanda(base, "ENTRY", { color, tipo, antes: null }),
            tanda(base, "EXIT", { color, tipo, antes: null }),
            getEventsCountToday("PLATE"),
            facetas(sinFiltro, ids ? [...ids].sort().join(",") : "*"),
        ]);
        const lecturas = await conFrecuencia(await adjuntarRelectura(await adjuntarVigilancia([...entradas.filas, ...salidas.filas])));
        const cuerpo = { lecturas, hayMas: { ENTRY: entradas.hayMas, EXIT: salidas.hayMas }, hoy, opciones };
        const huella = huellaDe(cuerpo);
        if (pedido?.huella && pedido.huella === huella) return { ok: true as const, igual: true as const, huella };
        return { ok: true as const, igual: false as const, anteriores: false as const, huella, ...cuerpo };
    } catch (e) {
        console.error("[monitor-lpr] no se pudieron leer las lecturas:", (e as Error)?.message || e);
        return { ok: false as const };
    }
}
