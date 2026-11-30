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
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { adjuntarRelectura, adjuntarVigilancia } from "@/lib/lecturas-adjuntos";
import { collectVehicleFacets, parseVehicleMeta } from "@/lib/vehicle-details";
import { createHash } from "node:crypto";
import { POR_SENTIDO, SENTIDOS, VENTANA_MS, type Sentido } from "@/lib/monitor-lpr";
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
            const filas = await adjuntarRelectura(await adjuntarVigilancia(t.filas));
            return { ok: true as const, igual: false as const, anteriores: true as const, sentido: a.sentido, lecturas: filas, hayMas: t.hayMas };
        }
        const [entradas, salidas, hoy, opciones] = await Promise.all([
            tanda(base, "ENTRY", { color, tipo, antes: null }),
            tanda(base, "EXIT", { color, tipo, antes: null }),
            getEventsCountToday("PLATE"),
            facetas(sinFiltro, ids ? [...ids].sort().join(",") : "*"),
        ]);
        const lecturas = await adjuntarRelectura(await adjuntarVigilancia([...entradas.filas, ...salidas.filas]));
        const cuerpo = { lecturas, hayMas: { ENTRY: entradas.hayMas, EXIT: salidas.hayMas }, hoy, opciones };
        const huella = huellaDe(cuerpo);
        if (pedido?.huella && pedido.huella === huella) return { ok: true as const, igual: true as const, huella };
        return { ok: true as const, igual: false as const, anteriores: false as const, huella, ...cuerpo };
    } catch (e) {
        console.error("[monitor-lpr] no se pudieron leer las lecturas:", (e as Error)?.message || e);
        return { ok: false as const };
    }
}
