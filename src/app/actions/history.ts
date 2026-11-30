"use server";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sinClaves } from "@/lib/equipo-publico";
import { reevaluar } from "@/lib/decision-lpr";
import { relecturasDe, esNoLeida, type RelecturaEvento } from "@/lib/relectura";

/**
 * Pega a cada evento su `watch` (la misma forma que emite server.js por el socket): la fila
 * activa de la lista de vigilancia para esa matrícula, o la derivada del rol BLACKLISTED.
 * Una consulta por página, no por evento.
 */
async function adjuntarVigilancia<T extends { plateDetected?: string | null; user?: any }>(events: T[]): Promise<(T & { watch?: any })[]> {
    const norm = (p: string | null | undefined) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const plates = [...new Set(events.map((e) => norm(e.plateDetected)).filter(Boolean))];
    if (plates.length === 0) return events;
    let filas: { plate: string; label: string; category: string; color: string | null; motivo: string | null }[] = [];
    try {
        filas = await prisma.plateWatch.findMany({ where: { active: true, plate: { in: plates } }, select: { plate: true, label: true, category: true, color: true, motivo: true } });
    } catch { return events; }
    const porPlaca = new Map(filas.map((f) => [norm(f.plate), f]));
    return events.map((e) => {
        const f = porPlaca.get(norm(e.plateDetected));
        if (f) return { ...e, watch: { label: f.label, category: f.category, color: f.color, source: "manual", motivo: f.motivo } };
        const role = String(e.user?.role || "").toUpperCase();
        if (role === "BLACKLISTED" || role === "WHITELISTED") return { ...e, watch: { label: e.user?.name || "", category: role, color: null, source: "role", motivo: null } };
        return e;
    });
}

/**
 * Pega a cada NO_LEIDA su relectura (lib/relectura): la chapa sugerida, de quién es y si está
 * en la lista negra. Es una sugerencia: el evento sigue siendo NO_LEIDA. Una consulta por página.
 * En el panel los recortes se sirven por /api/vision/imagen (con sesión).
 */
async function adjuntarRelectura<T extends { id: string; plateDetected?: string | null }>(events: T[]): Promise<(T & { relectura?: RelecturaEvento })[]> {
    // También las lecturas de una cámara con doble verificación (lib/modo-camara.ts).
    const ids = events.filter((e) => esNoLeida(e.plateDetected) || !!(e as any).device?.lprVerifica).map((e) => e.id);
    if (!ids.length) return events;
    try {
        const porEvento = await relecturasDe(ids, (clave) => `/api/vision/imagen/${clave}`);
        return events.map((e) => (porEvento.has(e.id) ? { ...e, relectura: porEvento.get(e.id) } : e));
    } catch { return events; } // sin relectura el monitor anda igual
}

/** Cuántas relecturas se piden de una vez: lo que puede quedar esperando en una pantalla. */
const RELECTURAS_POR_PEDIDO = 40;

/**
 * Las relecturas de unos eventos ya mostrados (NO_LEIDA que llegaron por el socket antes de que
 * vision-worker las releyera, cosa de 1-5 s). Sólo las que existen: el resto sigue pendiente.
 */
export async function relecturasDeEventos(ids: string[]): Promise<Record<string, RelecturaEvento>> {
    const lista = [...new Set((ids || []).filter((x) => typeof x === "string" && x))].slice(0, RELECTURAS_POR_PEDIDO);
    if (!lista.length) return {};
    try { return Object.fromEntries(await relecturasDe(lista, (clave) => `/api/vision/imagen/${clave}`)); }
    catch { return {}; }
}

/** Cuántas lecturas releídas por OmniVision entran como máximo en una búsqueda por chapa. */
const TOPE_RELEIDAS_BUSQUEDA = 2000;

export async function getAccessEvents(options?: {
    take?: number,
    skip?: number,
    search?: string,
    decision?: "GRANT" | "DENY" | "ALL",
    type?: "PLATE" | "FACE" | "TAG" | "ALL",
    direction?: "ENTRY" | "EXIT" | "ALL",
    unit?: string,
    userId?: string,
    name?: string,
    from?: Date,
    to?: Date,
    omitEnrichment?: boolean,
    /** Sólo las lecturas de estos equipos (el filtro de área del Monitor LPR). */
    deviceIds?: string[],
    /** Traer también los disparos sin vehículo (ver abajo). Por defecto no. */
    conSinVehiculo?: boolean
}) {
    // Los disparos sin vehículo (la cámara no leyó chapa y OmniVision no vio ningún vehículo en la
    // foto: luces, reflejos, niebla) no son accesos. El historial ya los escondía (23/10); el Monitor
    // LPR los seguía mostrando: 24/10, Nico, «sigo teniendo capturas así», y MATRICULA SALIDA de San
    // Nicolás marcó 803 de 1466 eventos así en 24 h, casi todos de noche.
    const whereClause: any = options?.conSinVehiculo ? {} : { sinVehiculo: false };
    if (options?.deviceIds) whereClause.deviceId = { in: options.deviceIds };

    if (options?.userId) {
        whereClause.userId = options.userId;
    }

    if (options?.name) {
        whereClause.OR = [
            { user: { name: { contains: options.name, mode: 'insensitive' } } },
            { bitacora: { name: { contains: options.name, mode: 'insensitive' } } }
        ];
    }

    if (options?.decision && options.decision !== "ALL") {
        whereClause.decision = options.decision;
    }

    if (options?.type && options.type !== "ALL") {
        whereClause.accessType = options.type;
    }

    if (options?.direction && options.direction !== "ALL") {
        whereClause.direction = options.direction;
    }

    if (options?.unit) {
        whereClause.user = {
            unit: {
                name: { contains: options.unit, mode: 'insensitive' }
            }
        };
    }

    if (options?.search) {
        const search = options.search.toLowerCase();
        /*
         * Las lecturas que la cámara NO leyó (NO_LEIDA) y OmniVision sí releyó: buscar la chapa
         * no las encontraba, porque sólo se miraba lo que mandó la cámara. La guardia de San
         * Nicolás lo vio como «en el historial no aparecen los que no identificó» (15/10): el
         * auto había pasado, OmniVision lo había leído, y buscarlo devolvía nada.
         */
        const releidas = search.length >= 3
            ? await prisma.relectura.findMany({ where: { plate: { contains: search, mode: 'insensitive' } }, select: { accessEventId: true }, take: TOPE_RELEIDAS_BUSQUEDA }).catch(() => [])
            : [];
        // search logic (plate OR user name OR device name OR unit name OR details for FaceID)
        whereClause.OR = [
            ...(releidas.length ? [{ id: { in: releidas.map((r) => r.accessEventId) } }] : []),
            { plateDetected: { contains: search, mode: 'insensitive' } },
            { user: { name: { contains: search, mode: 'insensitive' } } },
            { user: { unit: { name: { contains: search, mode: 'insensitive' } } } },
            { device: { name: { contains: search, mode: 'insensitive' } } },
            { details: { contains: search, mode: 'insensitive' } }
        ];
    }

    if (options?.from || options?.to) {
        whereClause.timestamp = {};
        if (options.from) whereClause.timestamp.gte = options.from;
        if (options.to) whereClause.timestamp.lte = options.to;
    }

    try {
        const [events, total] = await Promise.all([
            prisma.accessEvent.findMany({
                where: whereClause,
                take: options?.take ?? 50,
                skip: options?.skip ?? 0,
                orderBy: { timestamp: "desc" },
                include: {
                    user: {
                        select: {
                            id: true,
                            name: true,
                            role: true,
                            // VIP: el monitor LPR lo destaca (lib/padron → claseDeLectura).
                            vip: true,
                            email: true,
                            phone: true,
                            dni: true,
                            apartment: true,
                            cara: true,
                            unit: {
                                select: { name: true }
                            },
                            parkingSlotId: true,
                            vehicles: true
                        }
                    },
                    device: true,
                    bitacora: true,
                },
            }),
            prisma.accessEvent.count({ where: whereClause })
        ]);

        // La vigilancia viaja con el evento también cuando se recarga desde la base: antes
        // sólo venía por el socket, y al recargar el monitor una lectura en lista negra
        // perdía el rojo y la pila crítica.
        const conVigilancia = await adjuntarRelectura(await adjuntarVigilancia(events.map(sinCredenciales)));

        if (options?.omitEnrichment) {
            return { events: conVigilancia, total };
        }

        // Batch enrichment: single raw SQL query to get previous events for ALL events at once.
        // This replaces the N+1 pattern (1 query per event) with 1 query total.
        const enrichedEvents = await enrichEventsWithDuration(conVigilancia);

        return { events: enrichedEvents, total };

    } catch (error) {
        console.error("Database connection error in getAccessEvents:", error);
        return { events: [], total: 0 };
    }
}

export async function getEventsCountToday(type?: "PLATE" | "FACE" | "TAG") {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    // Sin los disparos sin vehículo: no son accesos (ver getAccessEvents).
    const baseWhere: any = { timestamp: { gte: startOfDay }, sinVehiculo: false };
    if (type) baseWhere.accessType = type;

    try {
        const [total, grants, denies] = await Promise.all([
            prisma.accessEvent.count({
                where: baseWhere
            }),
            prisma.accessEvent.count({
                where: {
                    ...baseWhere,
                    decision: "GRANT"
                }
            }),
            prisma.accessEvent.count({
                where: {
                    ...baseWhere,
                    decision: "DENY"
                }
            })
        ]);
        return { total, grants, denies };
    } catch (error) {
        console.error("Database connection error in getEventsCountToday:", error);
        return { total: 0, grants: 0, denies: 0 };
    }
}

export async function getRelatedSessionEvents(eventId: string) {
    try {
        const event = await prisma.accessEvent.findUnique({
            where: { id: eventId },
            select: { timestamp: true, deviceId: true }
        });

        if (!event || !event.deviceId) return [];

        // Find events +/- 1 minute from the same device
        const windowMs = 60 * 1000;
        const startWindow = new Date(event.timestamp.getTime() - windowMs);
        const endWindow = new Date(event.timestamp.getTime() + windowMs);

        const related = await prisma.accessEvent.findMany({
            where: {
                deviceId: event.deviceId,
                timestamp: {
                    gte: startWindow,
                    lte: endWindow
                }
            },
            orderBy: { timestamp: 'asc' },
            include: {
                user: {
                    select: { name: true }
                }
            }
        });

        return related;
    } catch (error) {
        console.error("Database connection error in getRelatedSessionEvents:", error);
        return [];
    }
}

export async function getPlateAnalysis(plate: string) {
    try {
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

        const events = await prisma.accessEvent.findMany({
            where: {
                plateDetected: plate,
                timestamp: {
                    gte: sevenDaysAgo
                }
            },
            orderBy: {
                timestamp: 'desc'
            },
            select: {
                id: true,
                direction: true,
                timestamp: true,
                decision: true
            }
        });

        const totalEvents = events.length;
        const entries = events.filter(e => e.direction === 'ENTRY').length;
        const exits = events.filter(e => e.direction === 'EXIT').length;
        const grants = events.filter(e => e.decision === 'GRANT').length;
        const denies = events.filter(e => e.decision === 'DENY').length;
        const lastVisit = events[0]?.timestamp || null;

        return {
            totalEvents,
            entries,
            exits,
            grants,
            denies,
            lastVisit,
            events: events.slice(0, 5) // últimos 5 eventos
        };
    } catch (error) {
        console.error("Error in getPlateAnalysis:", error);
        return {
            totalEvents: 0,
            entries: 0,
            exits: 0,
            grants: 0,
            denies: 0,
            lastVisit: null,
            events: []
        };
    }
}

/* ── Ficha de matrícula (Investigar) ───────────────────────────────────────────────────────
 * Lo que alimenta el cajón de Investigar del Monitor LPR. Antes «Investigar» llevaba al módulo
 * de Historial con un ?search=; ahora abre una ficha de ESTA matrícula sin salir del monitor:
 * la última captura, todas las pasadas (entradas/salidas, con su foto y método) y las detecciones
 * de analítica que ocurrieron en las mismas cámaras mientras el auto estuvo. Una sola llamada.
 */
export type PasadaFicha = {
    id: string; timestamp: string; direction: string | null; decision: string | null;
    deviceId: string | null; deviceName: string | null; img: string | null; details: string | null;
    userName: string | null; unitName: string | null;
};
export type DeteccionRelacionada = {
    id: string; deviceId: string | null; deviceName: string | null; type: string;
    eventType: string | null; snapshotPath: string | null; timestamp: string; label: string | null;
};
export type FichaMatricula = {
    plate: string;
    total: number; entries: number; exits: number; grants: number; denies: number;
    primera: string | null; ultima: string | null;
    camaras: { id: string; name: string }[];
    watch: { label: string; category: string; motivo: string | null } | null;
    usuario: { name: string; unit: string | null } | null;
    pasadas: PasadaFicha[];
    detecciones: DeteccionRelacionada[];
    /** Para el calendario de actividad (tipo git): cuántas pasadas por día en la ventana larga. */
    porDia: { dia: string; n: number }[];
    /** Para el comportamiento: pasadas por hora del día (0-23) y por día de la semana (0=Dom). */
    porHora: number[];
    porDiaSemana: number[];
    /** Días que abarca `porDia` (la ventana del calendario). */
    diasVentana: number;
};

/** Cuántos días mira atrás la ficha (pasadas detalladas) y cuántas trae como mucho. */
const FICHA_DIAS = 30;
const FICHA_TOPE_PASADAS = 120;
const FICHA_TOPE_DETECCIONES = 16;
/** La ventana larga del calendario de actividad y del comportamiento (tipo git, ~26 semanas). */
const FICHA_DIAS_CALENDARIO = 182;

export async function getFichaMatricula(plate: string): Promise<FichaMatricula | null> {
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession().catch(() => null))) return null;
    const norm = String(plate || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const vacia: FichaMatricula = { plate: norm, total: 0, entries: 0, exits: 0, grants: 0, denies: 0, primera: null, ultima: null, camaras: [], watch: null, usuario: null, pasadas: [], detecciones: [], porDia: [], porHora: Array(24).fill(0), porDiaSemana: Array(7).fill(0), diasVentana: FICHA_DIAS_CALENDARIO };
    if (!norm) return vacia;
    try {
        const desde = new Date(Date.now() - FICHA_DIAS * 24 * 60 * 60 * 1000);
        const eventos = await prisma.accessEvent.findMany({
            where: { accessType: "PLATE", sinVehiculo: false, plateDetected: { equals: norm, mode: "insensitive" }, timestamp: { gte: desde } },
            orderBy: { timestamp: "desc" },
            take: FICHA_TOPE_PASADAS,
            select: {
                id: true, direction: true, timestamp: true, decision: true, details: true,
                snapshotPath: true, imagePath: true, deviceId: true,
                device: { select: { id: true, name: true } },
                user: { select: { name: true, unit: { select: { name: true } } } },
            },
        });

        const pasadas: PasadaFicha[] = eventos.map((e) => ({
            id: e.id, timestamp: e.timestamp.toISOString(), direction: e.direction, decision: e.decision,
            deviceId: e.deviceId, deviceName: e.device?.name || null,
            img: e.snapshotPath || e.imagePath || null, details: e.details || null,
            userName: e.user?.name || null, unitName: e.user?.unit?.name || null,
        }));

        const entries = pasadas.filter((p) => p.direction === "ENTRY").length;
        const exits = pasadas.filter((p) => p.direction === "EXIT").length;
        const grants = pasadas.filter((p) => p.decision === "GRANT").length;
        const denies = pasadas.filter((p) => p.decision !== "GRANT").length;
        const primera = pasadas.length ? pasadas[pasadas.length - 1].timestamp : null;
        const ultima = pasadas.length ? pasadas[0].timestamp : null;
        const camMap = new Map<string, string>();
        for (const p of pasadas) if (p.deviceId && p.deviceName) camMap.set(p.deviceId, p.deviceName);
        const camaras = [...camMap].map(([id, name]) => ({ id, name }));

        // Vigilancia (lista de la matrícula o rol): el motivo es lo que cambia lo que hace el guardia.
        let watch: FichaMatricula["watch"] = null;
        try {
            const w = await prisma.plateWatch.findFirst({ where: { active: true, plate: norm }, select: { label: true, category: true, motivo: true } });
            if (w) watch = { label: w.label, category: w.category, motivo: w.motivo };
        } catch { /* sin vigilancia la ficha anda igual */ }

        const usuario = eventos.find((e) => e.user?.name)?.user
            ? { name: eventos.find((e) => e.user?.name)!.user!.name, unit: eventos.find((e) => e.user?.name)!.user!.unit?.name || null }
            : null;

        // Detecciones relacionadas: lo que las analíticas vieron en las MISMAS cámaras, dentro de la
        // ventana en que el auto apareció. Correlación por cámara y tiempo, no un vínculo directo.
        let detecciones: DeteccionRelacionada[] = [];
        const camIds = camaras.map((c) => c.id);
        if (camIds.length && primera) {
            try {
                const rows = await prisma.detection.findMany({
                    where: { deviceId: { in: camIds }, type: { not: "MOTION" }, timestamp: { gte: new Date(primera) } },
                    orderBy: { timestamp: "desc" }, take: FICHA_TOPE_DETECCIONES,
                    select: { id: true, deviceId: true, type: true, eventType: true, snapshotPath: true, timestamp: true, label: true },
                });
                const nombre = new Map(camaras.map((c) => [c.id, c.name]));
                detecciones = rows.map((r) => ({
                    id: r.id, deviceId: r.deviceId, deviceName: r.deviceId ? nombre.get(r.deviceId) || null : null,
                    type: r.type, eventType: r.eventType, snapshotPath: r.snapshotPath, timestamp: r.timestamp.toISOString(), label: r.label,
                }));
            } catch { /* sin detecciones la ficha anda igual */ }
        }

        // Serie larga para el calendario de actividad (tipo git) y el comportamiento: por día, por
        // hora del día y por día de la semana. upper("plateDetected")=norm aprovecha el índice y no
        // depende de que las pasadas detalladas (30 días) alcancen la ventana larga (182 días).
        let porDia: { dia: string; n: number }[] = [];
        const porHora = Array(24).fill(0);
        const porDiaSemana = Array(7).fill(0);
        try {
            const filas = await prisma.$queryRaw<{ dia: Date; n: number }[]>`
                SELECT date_trunc('day', timestamp) AS dia, count(*)::int AS n
                FROM "AccessEvent"
                WHERE "accessType" = 'PLATE' AND "sinVehiculo" = false AND upper("plateDetected") = ${norm}
                  AND timestamp > now() - make_interval(days => ${FICHA_DIAS_CALENDARIO})
                GROUP BY 1 ORDER BY 1`;
            porDia = filas.map((f) => ({ dia: new Date(f.dia).toISOString().slice(0, 10), n: Number(f.n) }));
            const horas = await prisma.$queryRaw<{ h: number; dow: number; n: number }[]>`
                SELECT extract(hour from timestamp)::int AS h, extract(dow from timestamp)::int AS dow, count(*)::int AS n
                FROM "AccessEvent"
                WHERE "accessType" = 'PLATE' AND "sinVehiculo" = false AND upper("plateDetected") = ${norm}
                  AND timestamp > now() - make_interval(days => ${FICHA_DIAS_CALENDARIO})
                GROUP BY 1, 2`;
            for (const r of horas) { porHora[r.h] = (porHora[r.h] || 0) + Number(r.n); porDiaSemana[r.dow] = (porDiaSemana[r.dow] || 0) + Number(r.n); }
        } catch { /* sin serie el resto de la ficha anda igual */ }

        return { plate: norm, total: pasadas.length, entries, exits, grants, denies, primera, ultima, camaras, watch, usuario, pasadas, detecciones, porDia, porHora, porDiaSemana, diasVentana: FICHA_DIAS_CALENDARIO };
    } catch (error) {
        console.error("Error in getFichaMatricula:", error);
        return vacia;
    }
}

/**
 * Batch-compute stayDuration for a list of events using a single raw SQL query.
 * Replaces the N+1 pattern where each event triggered its own findFirst query.
 * Uses PostgreSQL LAG() window function to find the previous event per identity.
 */
async function enrichEventsWithDuration(events: any[]) {
    if (events.length === 0) return events;

    // Collect unique identifiers we need to look up
    const plateIds = new Set<string>();
    const userIds = new Set<string>();

    for (const event of events) {
        const plate = event.plateDetected?.trim();
        if (event.accessType === 'FACE' && event.userId) {
            userIds.add(event.userId);
        } else if (event.accessType === 'PLATE' && plate && plate !== 'unknown' && plate !== 'NO_LEIDA') {
            plateIds.add(plate.toUpperCase());
        }
    }

    // Build a map of eventId -> previous event info using raw SQL with LAG()
    const previousMap = new Map<string, { duration: number; previousDirection: string }>();

    try {
        // For PLATE events: get previous event per plate using window function
        if (plateIds.size > 0) {
            const plateDurations: any[] = await prisma.$queryRawUnsafe(`
                SELECT id, "plateDetected", timestamp, direction,
                    LAG(timestamp) OVER (PARTITION BY UPPER("plateDetected") ORDER BY timestamp) as prev_timestamp,
                    LAG(direction) OVER (PARTITION BY UPPER("plateDetected") ORDER BY timestamp) as prev_direction
                FROM "AccessEvent"
                WHERE UPPER("plateDetected") IN (${Array.from(plateIds).map(p => `'${p.replace(/'/g, "''")}'`).join(',')})
                  AND "accessType" = 'PLATE'
                ORDER BY timestamp DESC
            `);

            for (const row of plateDurations) {
                if (row.prev_timestamp) {
                    const duration = new Date(row.timestamp).getTime() - new Date(row.prev_timestamp).getTime();
                    previousMap.set(row.id, { duration, previousDirection: row.prev_direction });
                }
            }
        }

        // For FACE events: get previous event per userId using window function
        if (userIds.size > 0) {
            const faceDurations: any[] = await prisma.$queryRawUnsafe(`
                SELECT id, "userId", timestamp, direction,
                    LAG(timestamp) OVER (PARTITION BY "userId" ORDER BY timestamp) as prev_timestamp,
                    LAG(direction) OVER (PARTITION BY "userId" ORDER BY timestamp) as prev_direction
                FROM "AccessEvent"
                WHERE "userId" IN (${Array.from(userIds).map(u => `'${u.replace(/'/g, "''")}'`).join(',')})
                  AND "accessType" = 'FACE'
                ORDER BY timestamp DESC
            `);

            for (const row of faceDurations) {
                if (row.prev_timestamp) {
                    const duration = new Date(row.timestamp).getTime() - new Date(row.prev_timestamp).getTime();
                    previousMap.set(row.id, { duration, previousDirection: row.prev_direction });
                }
            }
        }
    } catch (error) {
        console.error("[History] Batch duration query failed, returning events without duration:", error);
        return events.map(e => ({ ...e, stayDuration: null, previousDirection: null }));
    }

    // Merge results
    return events.map(event => {
        const prev = previousMap.get(event.id);
        return {
            ...event,
            stayDuration: prev?.duration ?? null,
            previousDirection: prev?.previousDirection ?? null
        };
    });
}


/**
 * El equipo de un evento, sin su usuario ni su clave. `include: { device: true }` traía la fila
 * entera del equipo —usuario y clave de la cámara incluidos— y una acción del servidor devuelve
 * todo lo que retorna al navegador: el monitor LPR recibía las claves de las cámaras con cada
 * página de lecturas (visto el 16/10 al revisar Gestión de alarmas).
 */
function sinCredenciales<T extends { device?: any }>(e: T): T {
    if (!e?.device) return e;
    return { ...e, device: sinClaves(e.device) };
}

export async function getAccessEvent(id: string) {
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession().catch(() => null))) return null;
    try {
        const e = await prisma.accessEvent.findUnique({
            where: { id },
            include: {
                user: {
                    include: { unit: true }
                },
                device: true
            }
        });
        return e ? sinCredenciales(e) : null;
    } catch (error) {
        console.error("Error in getAccessEvent:", error);
        return null;
    }
}


export async function getHourlyStats(type?: "PLATE" | "FACE" | "TAG") {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const now = new Date();

    const baseWhere: any = {
        timestamp: { gte: startOfDay, lte: now },
    };
    if (type) baseWhere.accessType = type;

    try {
        const events = await prisma.accessEvent.findMany({
            where: baseWhere,
            select: { timestamp: true, decision: true, direction: true },
            orderBy: { timestamp: "asc" },
        });

        // Build hourly buckets 0-23
        const hours: { hour: number; total: number; grants: number; denies: number; entries: number; exits: number }[] = [];
        for (let h = 0; h <= now.getHours(); h++) {
            hours.push({ hour: h, total: 0, grants: 0, denies: 0, entries: 0, exits: 0 });
        }

        for (const ev of events) {
            const h = new Date(ev.timestamp).getHours();
            const bucket = hours.find(b => b.hour === h);
            if (!bucket) continue;
            bucket.total++;
            if (ev.decision === "GRANT") bucket.grants++;
            else bucket.denies++;
            if (ev.direction === "ENTRY") bucket.entries++;
            else if (ev.direction === "EXIT") bucket.exits++;
        }

        return hours;
    } catch (error) {
        console.error("Error in getHourlyStats:", error);
        return [];
    }
}

export async function getLprCounters() {
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const base: any = { timestamp: { gte: startOfDay }, accessType: "PLATE" };
    try {
        const [entradas, salidas] = await Promise.all([
            prisma.accessEvent.count({ where: { ...base, direction: "ENTRY", decision: "GRANT" } }),
            prisma.accessEvent.count({ where: { ...base, direction: "EXIT", decision: "GRANT" } }),
        ]);
        return { entradas, salidas, inside: Math.max(0, entradas - salidas) };
    } catch (e) { return { entradas: 0, salidas: 0, inside: 0 }; }
}

export async function getLastEventPerDevice() {
    try {
        const rows: any[] = await prisma.$queryRawUnsafe(`
            SELECT DISTINCT ON ("deviceId") "deviceId", id, "plateDetected", "snapshotPath", "imagePath", decision, direction, timestamp, details
            FROM "AccessEvent"
            WHERE "accessType" = 'PLATE' AND "deviceId" IS NOT NULL AND "snapshotPath" IS NOT NULL AND "snapshotPath" <> ''
              AND "sinVehiculo" = false
            ORDER BY "deviceId", timestamp DESC
        `);
        const map: Record<string, any> = {};
        // La última de cada lectora, con su relectura si fue NO_LEIDA: el mosaico muestra la chapa que leyó OmniVision.
        for (const r of await adjuntarRelectura(rows)) map[r.deviceId] = r;
        // Las interiores que miran un acceso (trackAcceso) no generan AccessEvent: las lee
        // el contenedor y lo suyo es un PlateSighting. Sin esto, su mosaico en el monitor
        // LPR mostraba el vivo pero nunca una lectura, como si la cámara no leyera. Se
        // devuelve con la misma forma que un evento para que el mosaico no distinga.
        const lecturas: any[] = await prisma.$queryRawUnsafe(`
            SELECT DISTINCT ON (s."deviceId") s."deviceId", s.id, s.plate, s."snapshotUrl", s.decision, s."eventType", s.timestamp, s.confidence, s.reads, d.direction::text AS sentido
            FROM "PlateSighting" s JOIN "Device" d ON d.id = s."deviceId"
            WHERE ((d."deviceType" = 'LPR_INTERIOR' AND d."trackAcceso" = true) OR d.direction = 'INTERIOR') AND s."snapshotUrl" IS NOT NULL
            ORDER BY s."deviceId", s.timestamp DESC
        `);
        for (const l of lecturas) {
            // Una LPR interior (sentido INTERIOR, 26/11) no genera AccessEvent: lo suyo es la lectura de
            // seguimiento. Si su último evento es más viejo (de cuando contaba como entrada), manda la lectura.
            const previo = map[l.deviceId];
            if (previo && !(l.sentido === "INTERIOR" && new Date(l.timestamp) > new Date(previo.timestamp))) continue;
            map[l.deviceId] = {
                deviceId: l.deviceId, id: l.id, plateDetected: l.plate, snapshotPath: l.snapshotUrl, imagePath: null,
                decision: l.decision || "UNKNOWN", direction: l.sentido === "INTERIOR" ? "INTERIOR" : l.eventType === "EXIT" ? "EXIT" : "ENTRY", timestamp: l.timestamp,
                details: `Metodo: RTSP Detect${l.confidence != null ? `, Confianza: ${Math.round(Number(l.confidence) * 100)}%` : ""}${l.reads != null ? `, Lecturas: ${l.reads}` : ""}`,
                sinEvento: true,
            };
        }
        return map;
    } catch (e) { return {}; }
}


/**
 * Carga/corrige a mano la matrícula de un evento (típicamente una detección NO_LEIDA) y
 * REEVALÚA el acceso con la misma regla que la lectura en vivo (lib-decision-lpr.js, 30/11).
 *
 * Antes tenía su propia copia de la regla —padrón, modo y lista negra— y al corregir la chapa
 * de un proveedor el evento lo dejaba como desconocido, aunque la cámara lo hubiera dejado pasar
 * de haberla leído bien. Ahora se decide con el instante del evento (el jardinero estaba en su
 * horario cuando pasó, no cuando se corrigió), se conserva lo que la cámara había dicho de su
 * lista, y el porqué guarda que la matrícula se cargó a mano y cuál era la decisión anterior.
 * Mientras el ajuste de la regla única esté apagado, la decisión que se escribe es la de antes.
 */
export async function setEventPlate(eventId: string, rawPlate: string) {
    const plate = String(rawPlate || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!eventId || !plate) return { ok: false as const, error: "Datos incompletos" };
    try {
        const r = await reevaluar(prisma, { eventoId: eventId, chapa: plate, camino: "MANUAL" });
        if (!r) return { ok: false as const, error: "No se encontró el evento" };
        const credential = r.credencial;
        const watch = r.negra.watch ? { label: r.negra.watch.label, category: r.negra.watch.category } : null;
        const quien = [r.textos.proveedor, r.textos.invitado].filter(Boolean).join(" ");
        /* Lo que había leído la cámara no se pierde (30/11): queda en el porqué y, para quien lee
           `details`, también acá. */
        const leyo = r.porque.corregida?.leida ? ` (la cámara había leído ${r.porque.corregida.leida})` : "";
        const details = ((r.textos.negra ? `${r.textos.negra}, ` : "") + (r.previo.details || "") + ` | Matrícula cargada manualmente: ${plate}${leyo}${quien ? `. ${quien}` : ""}`).slice(0, 900);

        await prisma.accessEvent.update({ where: { id: eventId }, data: { ...r.datos, porque: r.datos.porque as unknown as Prisma.InputJsonValue, details } });

        return {
            ok: true as const,
            plate,
            decision: r.decision,
            user: credential
                ? { name: credential.user?.name || "", unit: credential.user?.unit?.name || (credential.user?.unit as any)?.lot || "" }
                : null,
            watch,
            /** De quién es cuando no es del padrón: el proveedor o el invitado (con la regla única prendida). */
            de: r.de,
            /** Qué había leído la cámara, si esto corrigió una lectura: no se pierde. */
            corregida: r.porque.corregida || null,
        };
    } catch (e: any) {
        return { ok: false as const, error: e?.message || String(e) };
    }
}

// ── Reporte: las pestañas complementarias ────────────────────────────────────────────
// El Excel del historial traía sólo los accesos. Las otras tres cosas que un barrio
// quiere ver en el mismo archivo —qué detectó el perímetro, qué se le pidió al bot y a
// quién se invitó— viven en tablas distintas y no tenían cómo salir. Se traen juntas, en
// una sola llamada, para el rango de fechas del reporte.
export async function getReporteComplementario(from: Date, to: Date) {
    const [devices, detecciones, charlas, invitaciones] = await Promise.all([
        prisma.device.findMany({ select: { id: true, name: true, ip: true } }),
        prisma.detection.findMany({
            where: { timestamp: { gte: from, lte: to } },
            orderBy: { timestamp: "desc" }, take: 50000,
        }),
        prisma.wahaRequestLog.findMany({
            where: { timestamp: { gte: from, lte: to } },
            orderBy: { timestamp: "desc" }, take: 50000,
        }),
        prisma.invitation.findMany({
            where: { createdAt: { gte: from, lte: to } },
            orderBy: { createdAt: "desc" }, take: 20000,
            include: { guests: { include: { plates: true, entries: { orderBy: { timestamp: "asc" } } } } },
        }),
    ]);
    const nombre = new Map(devices.map((d) => [d.id, d.name]));
    // Quién escribió: el teléfono de la ficha es la autorización, así que el nombre sale
    // de ahí (coincidencia por los últimos 8 dígitos, igual que el handler del bot).
    const users = await prisma.user.findMany({ where: { phone: { not: null } }, select: { name: true, phone: true, role: true } });
    const porCola = new Map(users.map((u) => [String(u.phone).replace(/\D/g, "").slice(-8), u]));
    return {
        detecciones: detecciones.map((d) => ({
            id: d.id, timestamp: d.timestamp, type: d.type, label: d.label, deviceId: d.deviceId,
            device: (d.deviceId && nombre.get(d.deviceId)) || null, snapshotPath: d.snapshotPath,
            acknowledged: d.acknowledged, ackKind: d.ackKind, ackAt: d.ackAt, details: d.details,
        })),
        charlas: charlas.map((c) => {
            const u = porCola.get(String(c.fromNumber).replace(/\D/g, "").slice(-8));
            return { id: c.id, timestamp: c.timestamp, fromNumber: c.fromNumber, quien: u?.name || null, rol: u ? String(u.role) : null, messageBody: c.messageBody, status: c.status, responseDetails: c.responseDetails };
        }),
        invitaciones: invitaciones.map((i) => ({
            id: i.id, createdAt: i.createdAt, hostName: i.hostName, hostLabel: i.hostLabel, kind: String(i.kind), title: i.title,
            validFrom: i.validFrom, validTo: i.validTo, reentry: String(i.reentry), status: String(i.status), createdVia: i.createdVia,
            guests: i.guests.map((g) => ({
                name: g.name, doc: g.doc, status: String(g.status), plates: g.plates.map((p) => p.plate),
                entradas: g.entries.map((e) => ({ timestamp: e.timestamp, direction: e.direction, method: e.method, gate: e.gate, plate: e.plate })),
            })),
        })),
    };
}

/* ── Exportación del historial (components/history/ExportHistoryDialog) ───────────────── */

/** Los equipos que dejan registros, para elegir de cuáles exportar. NVR y contadores de filas no. */
export async function opcionesExportacion(): Promise<{ id: string; nombre: string; tipo: string }[]> {
    const devs = await prisma.device.findMany({
        where: { deviceType: { in: ["LPR_CAMERA", "LPR_INTERIOR", "CAMERA", "FACE_TERMINAL", "ACCESS_CONTROL", "DOOR_INTERCOM"] as any } },
        select: { id: true, name: true, deviceType: true }, orderBy: { name: "asc" },
    });
    return devs.map((d) => ({ id: d.id, nombre: d.name, tipo: String(d.deviceType) }));
}

/** Tope de filas por pestaña: más no lo abre Excel con comodidad. */
const LECTURAS_EXPORTAR_MAX = 100_000;

/** Las lecturas de las cámaras interiores (seguimiento): pasos, estacionados y vistos. */
export async function getLecturasInteriores(from: Date, to: Date, deviceIds?: string[]) {
    const filas = await prisma.plateSighting.findMany({
        where: { source: "TRACK", timestamp: { gte: from, lte: to }, ...(deviceIds?.length ? { deviceId: { in: deviceIds } } : {}) },
        orderBy: { timestamp: "desc" }, take: LECTURAS_EXPORTAR_MAX,
        select: { id: true, plate: true, deviceId: true, cameraName: true, timestamp: true, estado: true, estDesde: true, estHasta: true, confidence: true, reads: true, snapshotUrl: true },
    });
    return filas;
}

/** Cuántos ids por pedido de OmniVision (el cliente los manda de a tandas). */
const VISION_EXPORTAR_TANDA = 2000;

/**
 * Lo que vio OmniVision en esos accesos, en texto para la planilla: «persona ×2 · moto blanca»
 * y la chapa que releyó en las NO_LEIDA.
 */
export async function visionParaExportar(ids: string[]): Promise<Record<string, { vio: string; releida: string | null }>> {
    const lista = (ids || []).slice(0, VISION_EXPORTAR_TANDA);
    if (!lista.length) return {};
    const [analisis, relecturas] = await Promise.all([
        prisma.analisisFoto.findMany({ where: { accessEventId: { in: lista }, estado: "OK" }, select: { accessEventId: true, analisis: true } }),
        prisma.relectura.findMany({ where: { accessEventId: { in: lista }, estado: { in: ["LEIDA", "DUDOSA"] } }, select: { accessEventId: true, plate: true, estado: true } }),
    ]);
    const out: Record<string, { vio: string; releida: string | null }> = {};
    for (const a of analisis) {
        const cuenta = new Map<string, number>();
        for (const o of (((a.analisis as any)?.objetos || []) as any[])) {
            const rasgos = ((o?.atributos || []) as any[]).filter((t) => !t?.dudoso && t?.valor && t.valor !== "no").map((t) => (t.valor === "sí" ? String(t.nombre || "").toLowerCase() : t.valor));
            const k = [o?.nombre || o?.clase, ...rasgos].filter(Boolean).join(" ");
            if (k) cuenta.set(k, (cuenta.get(k) || 0) + 1);
        }
        out[a.accessEventId] = { vio: [...cuenta].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(" · "), releida: null };
    }
    for (const r of relecturas) out[r.accessEventId] = { ...(out[r.accessEventId] || { vio: "" }), releida: r.plate ? `${r.plate}${r.estado === "DUDOSA" ? " (dudosa)" : ""}` : null };
    return out;
}

/** Hasta dónde se buscan los eventos de una cámara alrededor del instante del visor (cada lado). */
const EVENTOS_CAMARA_HORAS = 12;
/** Tope por tabla: una lectora de portón puede tener cientos por día; más no se recorren a flechazos. */
const EVENTOS_CAMARA_MAX = 1500;
/** Dos registros de la misma cámara a menos de esto son el mismo momento (el acceso y su avistamiento, la detección y su cruce). */
const EVENTOS_CAMARA_JUNTAR_MS = 1500;

export type EventoCamara = { ms: number; tipo: "acceso" | "lectura" | "deteccion" | "vision"; titulo: string };

/**
 * Los eventos que detectó UNA cámara alrededor de un instante: accesos de la lectora, lecturas de
 * seguimiento y detecciones/cruces de intrusión. Para las flechas de la grabación del visor, que
 * saltan al evento anterior o siguiente de esa cámara sin buscar a ojo en la regla.
 *
 * Las lecturas que ya son un acceso (accessEventId) no se repiten, y los registros casi
 * simultáneos se juntan: una flecha que salta dos veces al mismo segundo parece rota.
 */
export async function eventosDeCamara(deviceId: string, instanteMs: number): Promise<EventoCamara[]> {
    if (!deviceId || !Number.isFinite(instanteMs)) return [];
    const desde = new Date(instanteMs - EVENTOS_CAMARA_HORAS * 3_600_000), hasta = new Date(Math.min(Date.now(), instanteMs + EVENTOS_CAMARA_HORAS * 3_600_000));
    const rango = { gte: desde, lte: hasta };
    const [accesos, lecturas, detecciones, cruces, vistos] = await Promise.all([
        prisma.accessEvent.findMany({ where: { deviceId, timestamp: rango }, select: { timestamp: true, plateDetected: true, decision: true }, orderBy: { timestamp: "asc" }, take: EVENTOS_CAMARA_MAX }).catch(() => []),
        prisma.plateSighting.findMany({ where: { deviceId, timestamp: rango, accessEventId: null }, select: { timestamp: true, plate: true }, orderBy: { timestamp: "asc" }, take: EVENTOS_CAMARA_MAX }).catch(() => []),
        prisma.detection.findMany({ where: { deviceId, timestamp: rango }, select: { timestamp: true, type: true, label: true }, orderBy: { timestamp: "asc" }, take: EVENTOS_CAMARA_MAX }).catch(() => []),
        prisma.intrusionEvent.findMany({ where: { deviceId, timestamp: rango }, select: { timestamp: true, type: true }, orderBy: { timestamp: "asc" }, take: EVENTOS_CAMARA_MAX }).catch(() => []),
        // Lo que registró OmniVision en esta cámara (18/10): en una cámara RTSP sin lector ni
        // analíticas del equipo era lo único que había, y las flechas de la grabación quedaban apagadas.
        prisma.objetoVisto.findMany({ where: { deviceId, primeraVez: rango, grupo: { in: ["persona", "vehiculo", "animal", "propio"] } }, select: { primeraVez: true, clase: true, textos: true }, orderBy: { primeraVez: "asc" }, take: EVENTOS_CAMARA_MAX }).catch(() => []),
    ]);
    const chapaDeTextos = (t: unknown): string | null => {
        if (!Array.isArray(t)) return null;
        const m = (t as any[]).find((x) => x?.tipo === "matricula" && x.texto);
        return m ? String(m.texto).toUpperCase().replace(/[^A-Z0-9]/g, "") : null;
    };
    const CLASE_VISION: Record<string, string> = { car: "Auto", truck: "Camión", bus: "Ómnibus", motorcycle: "Moto", bicycle: "Bicicleta", person: "Persona", dog: "Perro", cat: "Gato" };
    const TIPO_DETECCION: Record<string, string> = { LINECROSS: "Cruce de línea", INTRUSION: "Intrusión", REGION_ENTER: "Entrada a zona", REGION_EXIT: "Salida de zona", MOTION: "Movimiento" };
    const DECISION: Record<string, string> = { GRANT: "autorizado", DENY: "denegado" };
    const todos: EventoCamara[] = [
        ...accesos.map((e) => ({ ms: e.timestamp.getTime(), tipo: "acceso" as const, titulo: [e.plateDetected && !esNoLeida(e.plateDetected) ? e.plateDetected : "Acceso", DECISION[String(e.decision)]].filter(Boolean).join(" · ") })),
        ...lecturas.map((e) => ({ ms: e.timestamp.getTime(), tipo: "lectura" as const, titulo: e.plate || "Lectura" })),
        ...detecciones.map((e) => ({ ms: e.timestamp.getTime(), tipo: "deteccion" as const, titulo: e.label || TIPO_DETECCION[e.type] || e.type })),
        ...cruces.map((e) => ({ ms: e.timestamp.getTime(), tipo: "deteccion" as const, titulo: TIPO_DETECCION[e.type] || e.type })),
        ...vistos.map((e) => ({ ms: e.primeraVez.getTime(), tipo: "vision" as const, titulo: [CLASE_VISION[e.clase] || e.clase, chapaDeTextos(e.textos)].filter(Boolean).join(" · ") })),
    ].sort((x, y) => x.ms - y.ms);
    const juntos: EventoCamara[] = [];
    for (const e of todos) {
        const u = juntos[juntos.length - 1];
        if (u && e.ms - u.ms < EVENTOS_CAMARA_JUNTAR_MS) continue;
        juntos.push(e);
    }
    return juntos;
}
