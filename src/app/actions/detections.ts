"use server";

import { prisma } from "@/lib/prisma";
import { verificacionesDe, type Verificacion } from "@/lib/verificacion";
import { pasaVision, type FiltroVision, type Veredicto } from "@/lib/vision-capa";
import { registrarGestion, claveIntrusion, tomarAlarma, pasarAlarma, historialGestion, operadoresDe, type Operador, type PasoGestion } from "@/lib/gestion-alarma";

/** El nombre de quien está en el panel, para la bitácora de gestión. */
/** Quien está en el panel y si es administrador (sólo un administrador le quita un cliente a otro operador). */
async function quienYRol(): Promise<{ yo: string | null; esAdmin: boolean }> {
    try { const { getSession } = await import("@/app/actions/auth"); const s: any = await getSession(); return { yo: (s?.name as string) || (s?.sub as string) || null, esAdmin: s?.role === "ADMIN" }; } catch { return { yo: null, esAdmin: false }; }
}
async function quienOpera(): Promise<string | null> {
    try { const { getSession } = await import("@/app/actions/auth"); const s: any = await getSession(); return (s?.name as string) || (s?.sub as string) || null; } catch { return null; }
}

export type DetItem = {
    id: string;
    deviceId: string | null;
    deviceName: string | null;
    type: string;        // LINECROSS | INTRUSION | REGION_ENTER | REGION_EXIT | MOTION | OTHER
    eventType: string | null;
    snapshotPath: string | null;
    timestamp: string;
    /** Lo que clasificó la cámara: "human" | "vehicle", o "canal N sin mapear" si avisó un NVR. */
    label?: string | null;
    /** Si un operador ya la miró, y qué dijo: "real" | "false". */
    acknowledged?: boolean;
    ackKind?: string | null;
    /** Lo que concluye omni-vision (lo agrega /api/detecciones): null = no la miró. */
    veredicto?: Veredicto | null;
};

/** Últimas detecciones generales (analíticas). Por defecto excluye MOTION (ruidoso). */
export async function getRecentDetections(limit = 40, includeMotion = false, conVeredicto = false): Promise<DetItem[]> {
    const where = includeMotion ? {} : { type: { not: "MOTION" } };
    const rows = await prisma.detection.findMany({ where, orderBy: { timestamp: "desc" }, take: Math.min(150, limit) });
    const ids = [...new Set(rows.map((r) => r.deviceId).filter(Boolean))] as string[];
    const devs = ids.length ? await prisma.device.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    // El veredicto de omni-vision, con la geometría vigente (lib/verificacion): se pide sólo donde se muestra.
    const ver = conVeredicto && rows.length ? await verificacionesDe(rows.map((r) => r.id), await getAnalyticsGeometryBatch(ids).catch(() => ({})) as any).catch(() => new Map()) : null;
    const nmeMap: Record<string, string> = {};
    devs.forEach((d) => (nmeMap[d.id] = d.name));
    return rows.map((r) => ({
        id: r.id,
        deviceId: r.deviceId,
        deviceName: r.deviceId ? nmeMap[r.deviceId] || null : null,
        type: r.type,
        eventType: r.eventType,
        snapshotPath: r.snapshotPath,
        timestamp: r.timestamp.toISOString(),
        label: r.label,
        acknowledged: r.acknowledged,
        ackKind: r.ackKind,
        ...(ver ? { veredicto: ver.get(r.id)?.veredicto ?? null } : {}),
    }));
}

/** Pasado este silencio, una cámara de intrusión se marca como "callada" en el resumen. */
const CALLADA_MS = 24 * 3600 * 1000;

export type ResumenDetecciones = {
    /** Desde la medianoche del barrio, por tipo. */
    hoy: Record<string, number>;
    /** Últimas 24 h, por tipo. */
    dia: Record<string, number>;
    /** Cada cámara que puede detectar, con su última detección. */
    camaras: { id: string; nombre: string; ultima: string | null; dia: number; callada: boolean }[];
};

/** Medianoche de hoy en la zona del barrio, como instante. */
function medianocheDelBarrio(): Date {
    const zona = process.env.NEXT_PUBLIC_TZ || "America/Montevideo";
    const ahora = new Date();
    const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
    // "GMT-03:00": el desfasaje de la zona en ese día, sin escribirlo a mano.
    const gmt = new Intl.DateTimeFormat("en-US", { timeZone: zona, timeZoneName: "longOffset" }).formatToParts(ahora).find((x) => x.type === "timeZoneName")?.value || "GMT";
    const desfase = gmt === "GMT" ? "Z" : gmt.replace("GMT", "");
    return new Date(`${ymd}T00:00:00${desfase}`);
}

/**
 * Los contadores del cajón de Detecciones, contados en la base y no sobre las 30 filas que
 * se muestran: "12 cruces" tiene que ser 12 cruces de verdad, no los que entraron en la lista.
 *
 * Y la última detección de cada cámara, que es lo que faltaba para ver una cámara muda: la
 * LPR Interior estuvo 30 horas sin avisar (su regla de cruce quedó apagada) y desde el
 * panel sólo se veía una lista que no crecía, igual que en una noche tranquila.
 */
export async function resumenDetecciones(): Promise<ResumenDetecciones> {
    const desdeHoy = medianocheDelBarrio();
    const desdeDia = new Date(Date.now() - 24 * 3600 * 1000);
    const sinMovimiento = { type: { not: "MOTION" } };
    const [hoy, dia, camaras, ultimas, porCamDia] = await Promise.all([
        prisma.detection.groupBy({ by: ["type"], where: { ...sinMovimiento, timestamp: { gte: desdeHoy } }, _count: { _all: true } }),
        prisma.detection.groupBy({ by: ["type"], where: { ...sinMovimiento, timestamp: { gte: desdeDia } }, _count: { _all: true } }),
        prisma.device.findMany({ where: { deviceType: { in: ["CAMERA", "LPR_INTERIOR"] as any } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
        prisma.detection.groupBy({ by: ["deviceId"], where: { ...sinMovimiento, deviceId: { not: null } }, _max: { timestamp: true } }),
        prisma.detection.groupBy({ by: ["deviceId"], where: { ...sinMovimiento, deviceId: { not: null }, timestamp: { gte: desdeDia } }, _count: { _all: true } }),
    ]);
    const aMapa = (filas: { type: string; _count: { _all: number } }[]) => Object.fromEntries(filas.map((f) => [f.type, f._count._all]));
    const ultima = new Map(ultimas.map((u) => [u.deviceId as string, u._max.timestamp]));
    const cuenta = new Map(porCamDia.map((u) => [u.deviceId as string, u._count._all]));
    return {
        hoy: aMapa(hoy as any),
        dia: aMapa(dia as any),
        camaras: camaras.map((c) => {
            const u = ultima.get(c.id) || null;
            return { id: c.id, nombre: c.name, ultima: u ? u.toISOString() : null, dia: cuenta.get(c.id) || 0, callada: !u || Date.now() - u.getTime() > CALLADA_MS };
        }),
    };
}

/** IDs de dispositivos que emitieron analíticas en los últimos 7 días (para colorear su icono). */
export async function getDevicesWithAnalytics(): Promise<string[]> {
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    try {
        const rows = await prisma.detection.findMany({
            where: { timestamp: { gte: since }, deviceId: { not: null } },
            select: { deviceId: true },
            distinct: ["deviceId"],
        });
        return rows.map((r) => r.deviceId!).filter(Boolean);
    } catch {
        return [];
    }
}


import { getSmartSupport, leerTodas } from "@/lib/isapi-analytics";
import { resolveForCamera } from "@/lib/nvr-resolve";
import { leerReglasDahua, conexionDahua } from "@/lib/dahua-ivs";

export type IntrusionCam = {
    id: string; name: string; brand: string; ip: string; nvrName: string | null; nvrId: string | null; ch: number | null; alarmOk?: boolean;
    /** CAMERA o LPR_INTERIOR: la interior se calibra en el calibrador de pantalla completa. */
    tipo?: string;
    /** Si tiene RTSP (la URL no viaja: lleva la clave). */
    tieneRtsp?: boolean;
};

/** Cámaras para el monitor de intrusión, con su NVR y canal (del NVR_CHANNEL_MAP). */
export async function getIntrusionCameras(): Promise<IntrusionCam[]> {
    const [devices, nvrs, mapRow] = await Promise.all([
        // CAMERA (canales importados de un NVR) y LPR_INTERIOR: en San Nicolás las
        // perimetrales son AcuSense que a la vez alimentan el seguimiento por RTSP y vigilan
        // una línea. La capa de intrusión no es exclusiva de un tipo: es cualquier cámara
        // que pueda clasificar cruces/zonas a bordo.
        prisma.device.findMany({ where: { deviceType: { in: ["CAMERA", "LPR_INTERIOR"] as any } }, select: { id: true, name: true, brand: true, ip: true, deviceType: true, rtspUrl: true }, orderBy: { name: "asc" } }),
        prisma.device.findMany({ where: { deviceType: "NVR" }, select: { id: true, name: true } }),
        prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } }),
    ]);
    const alarmRow = await prisma.setting.findUnique({ where: { key: "ALARM_CONFIGURED_IPS" } });
    let alarmSet = new Set<string>(); try { alarmSet = new Set(JSON.parse(alarmRow?.value || "[]")); } catch { }
    const nvrName: Record<string, string> = {}; nvrs.forEach((n) => (nvrName[n.id] = n.name));
    let map: any = {}; try { map = mapRow ? JSON.parse(mapRow.value) : {}; } catch { }
    // Las cámaras de un área apagada (Dispositivos) no van al monitor: OmniAccess no las consume.
    const { equiposApagados } = await import("@/lib/apagado");
    const apagados = await equiposApagados().catch(() => new Set<string>());
    return devices.filter((d) => !apagados.has(d.id)).map((d) => {
        const e = map[d.ip]; const nid = e ? (e.nvr || e.nvrId || null) : null;
        return { id: d.id, name: d.name, brand: String(d.brand), ip: d.ip, nvrName: nid ? (nvrName[nid] || null) : null, nvrId: nid, ch: e ? Number(e.ch) : null, alarmOk: alarmSet.has(d.ip), tipo: String(d.deviceType), tieneRtsp: !!d.rtspUrl };
    });
}

/**
 * `line` / `field`: la primera regla prendida (lo que dibujaban las pantallas de una sola).
 * `lines` / `fields`: TODAS las prendidas — una cámara Hikvision tiene hasta 4 de cada una (23/10).
 */
type Geom = { line: { x: number; y: number }[]; field: { x: number; y: number }[]; lines?: { x: number; y: number }[][]; fields?: { x: number; y: number }[][]; supported: boolean };
const camToScreen = (p: { x: number; y: number }) => ({ x: p.x / 10, y: (1000 - p.y) / 10 });

// Cache en memoria de la geometría por dispositivo (evita re-consultar las NVR/cámaras en cada carga de la grilla).
type GeomCacheEntry = { geom: Geom; ts: number };
const GEOM_CACHE = new Map<string, GeomCacheEntry>();
const GEOM_TTL = 5 * 60 * 1000;
/** Cuándo falló por última vez la lectura de cada equipo, y cuánto se espera para volver a preguntarle. */
const GEOM_FALLO = new Map<string, number>();
const GEOM_FALLO_MS = 60_000;
// Un único refresco en vuelo: con `rapido`, varias cargas (y el repique del monitor) no disparan
// dos barridos de las ~68 cámaras a la vez (cada uno pega por ISAPI a cada cámara).
let geomEnCurso: Promise<void> | null = null;
/** Si hay un barrido de geometría corriendo en segundo plano (para que el monitor repregunte pronto).
 *  async porque este archivo es "use server": sólo puede exportar funciones async. */
export async function geometriaRefrescando(): Promise<boolean> { return geomEnCurso !== null; }

/** Geometría (línea/zona) de varias cámaras para dibujar overlays en la grilla.
 *  Sirve de cache lo fresco y sólo consulta los dispositivos vencidos; concurrencia limitada.
 *  `rapido`: no espera el barrido ISAPI de los vencidos —devuelve lo cacheado al instante y los
 *  refresca en segundo plano—, para que el monitor pinte sin trabarse en la primera carga fría. */
export async function getAnalyticsGeometryBatch(ids: string[], fresco = false, rapido = false): Promise<Record<string, Geom>> {
    const out: Record<string, Geom> = {};
    const list = [...new Set((ids || []).filter(Boolean))];
    if (!list.length) return out;
    const now = Date.now();
    const stale: string[] = [];
    for (const id of list) {
        const c = GEOM_CACHE.get(id);
        // `fresco`: se acaba de calibrar; el caché de 5 min mostraría la línea vieja (o la borrada).
        if (!fresco && c && now - c.ts < GEOM_TTL) { out[id] = c.geom; continue; }
        // Falló hace poco (11/12): no se le vuelve a preguntar al equipo en cada relectura. Con lo que
        // fallaba sin guardarse, una grilla abierta le pedía las reglas a cada grabador veinte veces por
        // segundo. Mientras tanto vale lo último que se supo, si se supo algo.
        if (!fresco && now - (GEOM_FALLO.get(id) || 0) < GEOM_FALLO_MS) { if (c) out[id] = c.geom; continue; }
        stale.push(id);
    }
    if (!stale.length) return out;
    const empty: Geom = { line: [], field: [], supported: false };
    const refrescar = async (pendientes: string[]) => {
        const devs = await prisma.device.findMany({ where: { id: { in: pendientes } }, select: { id: true, ip: true, username: true, password: true, authType: true, brand: true } });
        const one = async (d: any) => {
            const store = (g: Geom) => { out[d.id] = g; GEOM_CACHE.set(d.id, { geom: g, ts: Date.now() }); GEOM_FALLO.delete(d.id); };
            const fallo = () => { GEOM_FALLO.set(d.id, Date.now()); const c = GEOM_CACHE.get(d.id); if (c) out[d.id] = c.geom; };
            /** Todas las líneas y zonas PRENDIDAS de un equipo Dahua (11/12: «puede tener varias, leélas todas»). */
            const dahuaTodas = async (conn: Parameters<typeof leerReglasDahua>[0], ch: number) => {
                const r = await leerReglasDahua(conn, ch);
                const lines = r.lineas.filter((x) => x.enabled).map((x) => x.points.map(camToScreen)), fields = r.zonas.filter((x) => x.enabled).map((x) => x.points.map(camToScreen));
                store(lines.length || fields.length ? { supported: true, line: lines[0] || [], field: fields[0] || [], lines, fields } : empty);
            };
            try {
                // Canal detrás de una NVR Dahua: leer IVS por configManager (ya viene en 0–1000)
                const cam = await resolveForCamera(d.id);
                if (cam && String((cam.nvr as any).brand).toUpperCase() === "DAHUA") {
                    // Por el canal de registro primero (1/12): trae TODAS las reglas prendidas, y las de la
                    // cámara, que el pedido por HTTP no veía (por eso el monitor no dibujaba nada en estos canales).
                    if (cam.nvr.nvrId) {
                        const { reglasPorRegistro } = await import("@/lib/registro-video");
                        const p2p = await reglasPorRegistro(cam.nvr.nvrId, cam.ch);
                        if (p2p && (p2p.lines.length || p2p.fields.length)) { store({ supported: true, line: p2p.lines[0] || [], field: p2p.fields[0] || [], lines: p2p.lines, fields: p2p.fields }); return; }
                        // El registro contestó y no hay reglas prendidas: es la respuesta (trae las de la cámara y las
                        // del grabador). No se le pregunta otra vez por su dirección, canal por canal (11/12).
                        if (p2p) { store(empty); return; }
                        if (String(cam.nvr.ip).startsWith("p2p:")) { fallo(); return; }
                    }
                    await dahuaTodas({ ip: cam.nvr.ip, user: cam.nvr.user, pass: cam.nvr.pass, nvrId: cam.nvr.nvrId }, cam.ch);
                    return;
                }
                // Una cámara Dahua con dirección propia, sin grabador (11/12): es «su propio grabador», canal 1.
                if (String(d.brand).toUpperCase() === "DAHUA") {
                    const dh = await conexionDahua(d.id);
                    if (dh) await dahuaTodas(dh.conn, dh.ch); else store(empty);
                    return;
                }
                if (String(d.brand) !== "HIKVISION") { store(empty); return; }
                const dev = { ip: d.ip, username: d.username, password: d.password, authType: d.authType || "DIGEST" } as any;
                const sup = await getSmartSupport(dev);
                if (!sup.line && !sup.field) { store(empty); return; }
                const lineas = sup.line ? await leerTodas(dev, "linea", 1).catch(() => null) : null;
                const zonas = sup.field ? await leerTodas(dev, "zona", 1).catch(() => null) : null;
                // Sólo lo que está PRENDIDO: una regla apagada conserva sus coordenadas en la cámara, y
                // dibujarlas en el vivo hacía creer que la línea seguía vigilando (9/10: la de la LPR
                // Interior se quitó y seguía apareciendo en el vivo del monitor de intrusión).
                const lines = (lineas?.reglas || []).filter((r) => r.enabled).map((r) => r.points.map(camToScreen));
                const fields = (zonas?.reglas || []).filter((r) => r.enabled).map((r) => r.points.map(camToScreen));
                store({ supported: true, line: lines[0] || [], field: fields[0] || [], lines, fields });
            } catch { fallo(); /* transitorio: no se guarda como respuesta, pero tampoco se reintenta antes de un minuto */ }
        };
        for (let i = 0; i < devs.length; i += 6) await Promise.all(devs.slice(i, i + 6).map(one));
    };
    if (rapido) {
        // Devolver ya lo cacheado; refrescar los vencidos en segundo plano (uno solo a la vez).
        if (!geomEnCurso) geomEnCurso = refrescar(stale).catch(() => { }).finally(() => { geomEnCurso = null; });
        return out;
    }
    await refrescar(stale);
    return out;
}


export type DetHistItem = { id: string; deviceId: string | null; deviceName: string | null; nvrName: string | null; ch: number | null; type: string; eventType: string | null; snapshotPath: string | null; timestamp: string; acknowledged?: boolean; ackKind?: string | null; label?: string | null;
    /** Con `conVeredicto`: lo que concluye omni-vision con la geometría vigente (null = no la miró). */
    veredicto?: Veredicto | null };

/**
 * Con filtro por veredicto, cuántas de las más recientes (que cumplen el resto del filtro) se
 * miran. El veredicto no está en la base —depende de dónde está HOY la línea de la cámara— y se
 * calcula al pedir; medido el 10/10 hay 138 analizadas en total, así que la ventana sobra por
 * meses. Si se llena, la respuesta lo dice (`truncado`, con el tamaño de la ventana) en vez de
 * dar un total falso.
 */
const VENTANA_VEREDICTO = 2000;

/** Historial paginado de detecciones (para la vista tipo /admin/history de intrusión). */
export async function getDetectionHistory(opts: { page?: number; pageSize?: number; type?: string; deviceId?: string; from?: string; to?: string; ack?: "pending" | "done" | "all"; vision?: FiltroVision; conVeredicto?: boolean;
    /** Sin lo que llegó con el sitio desarmado (la consola de intrusión: eso nadie lo atiende y tapaba lo que sí). */
    sinDesarmado?: boolean;
    /** Sólo de estos equipos (las cámaras de un cliente). */
    deviceIds?: string[] } = {}): Promise<{ items: DetHistItem[]; total: number; page: number; pageSize: number; truncado?: number }> {
    const page = Math.max(0, opts.page ?? 0);
    const size = Math.min(100, opts.pageSize ?? 40);
    const where: any = {};
    if (opts.type && opts.type !== "ALL") {
        if (opts.type === "ANALYTIC") where.type = { not: "MOTION" };
        else where.type = opts.type;
    }
    if (opts.deviceId) where.deviceId = opts.deviceId;
    if (opts.deviceIds) where.deviceId = { in: opts.deviceIds };
    if (opts.sinDesarmado) where.AND = [{ OR: [{ ackKind: null }, { ackKind: { not: "desarmado" } }] }];
    if (opts.ack === "pending") where.acknowledged = false;
    else if (opts.ack === "done") where.acknowledged = true;
    const _ts: any = {};
    if (opts.from) { const f = new Date(opts.from); if (!isNaN(f.getTime())) _ts.gte = f; }
    if (opts.to) { const t = new Date(opts.to); if (!isNaN(t.getTime())) _ts.lte = t; }
    if (Object.keys(_ts).length) where.timestamp = _ts;
    const vision = opts.vision || "todas";
    // «Sin analizar» se contesta en la base: es no tener verificación OK (o ninguna).
    if (vision === "sin") where.OR = [{ verifEstado: null }, { verifEstado: { not: "OK" } }];
    let rows: any[], total: number, truncado = 0;
    let veredictos = new Map<string, Verificacion>();
    if (vision === "alguien" || vision === "nadie") {
        // El veredicto se calcula: se traen las analizadas de la ventana, se decide y se pagina acá.
        const cand = await prisma.detection.findMany({ where: { ...where, verifEstado: "OK" }, orderBy: { timestamp: "desc" }, take: VENTANA_VEREDICTO, select: { id: true, deviceId: true } });
        truncado = cand.length === VENTANA_VEREDICTO ? VENTANA_VEREDICTO : 0;
        const geom = await getAnalyticsGeometryBatch([...new Set(cand.map((c) => c.deviceId).filter(Boolean))] as string[]).catch(() => ({}));
        veredictos = await verificacionesDe(cand.map((c) => c.id), geom as any);
        const pasan = cand.filter((c) => pasaVision(veredictos.get(c.id)?.veredicto, vision)).map((c) => c.id);
        total = pasan.length;
        const pagina = pasan.slice(page * size, (page + 1) * size);
        rows = pagina.length ? await prisma.detection.findMany({ where: { id: { in: pagina } }, orderBy: { timestamp: "desc" } }) : [];
    } else {
        [rows, total] = await Promise.all([
            prisma.detection.findMany({ where, orderBy: { timestamp: "desc" }, skip: page * size, take: size }),
            prisma.detection.count({ where }),
        ]);
        if (opts.conVeredicto && rows.length) {
            const geom = await getAnalyticsGeometryBatch([...new Set(rows.map((r) => r.deviceId).filter(Boolean))] as string[]).catch(() => ({}));
            veredictos = await verificacionesDe(rows.map((r) => r.id), geom as any).catch(() => new Map());
        }
    }
    const ids = [...new Set(rows.map((r) => r.deviceId).filter(Boolean))] as string[];
    const [devs, nvrs, mapRow] = await Promise.all([
        ids.length ? prisma.device.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, ip: true } }) : Promise.resolve([] as any[]),
        prisma.device.findMany({ where: { deviceType: "NVR" }, select: { id: true, name: true } }),
        prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } }),
    ]);
    const dm: Record<string, { name: string; ip: string }> = {}; devs.forEach((d: any) => (dm[d.id] = { name: d.name, ip: d.ip }));
    const nvrName: Record<string, string> = {}; nvrs.forEach((n) => (nvrName[n.id] = n.name));
    let map: any = {}; try { map = mapRow ? JSON.parse(mapRow.value) : {}; } catch { }
    const items = rows.map((r) => {
        const d = r.deviceId ? dm[r.deviceId] : null;
        const e = d ? map[d.ip] : null; const nid = e ? (e.nvr || e.nvrId || null) : null;
        const item: DetHistItem = { id: r.id, deviceId: r.deviceId, deviceName: d?.name || null, nvrName: nid ? (nvrName[nid] || null) : null, ch: e ? Number(e.ch) : null, type: r.type, eventType: r.eventType, snapshotPath: r.snapshotPath, timestamp: r.timestamp.toISOString(), acknowledged: r.acknowledged, ackKind: r.ackKind, label: r.label };
        if (opts.conVeredicto || vision !== "todas") item.veredicto = veredictos.get(r.id)?.veredicto ?? null;
        return item;
    });
    return { items, total, page, pageSize: size, ...(truncado ? { truncado } : {}) };
}


/** `silenciada`: a esa cámara hoy la alcanza un silencio (lib-silencios): queda pendiente y se ve, pero no se impone con ventana ni sonido. */
export type ActiveAlarm = { deviceId: string; id: string; type: string; ts: string; silenciada?: boolean };

/** Alarmas de intrusión sin aceptar (para reconstruir los overlays al recargar la página). */
function camarasDe(details: string | null): string[] {
    try { const c = JSON.parse(details || "{}")?.camaras; return Array.isArray(c) ? c.map(String) : []; } catch { return []; }
}

export async function getActiveAlarms(): Promise<ActiveAlarm[]> {
    const since = new Date(Date.now() - 6 * 3600 * 1000);
    try {
        const rows = await prisma.detection.findMany({
            where: { acknowledged: false, type: { not: "MOTION" }, timestamp: { gte: since }, deviceId: { not: null } },
            orderBy: { timestamp: "desc" }, take: 300,
            select: { id: true, deviceId: true, type: true, timestamp: true, details: true },
        });
        // La alarma de una central (Alarm Hub) se muestra sobre las cámaras de su zona (details.camaras).
        const lista = rows.flatMap((r) => {
            const camaras = r.type === "CENTRAL" ? camarasDe(r.details) : [];
            return (camaras.length ? camaras : [r.deviceId!]).map((deviceId): ActiveAlarm => ({ deviceId, id: r.id, type: r.type, ts: r.timestamp.toISOString() }));
        });
        // Qué cámaras están silenciadas ahora (una cuenta por cámara, no por detección). Si no se
        // pudo saber, se trata como que avisa: de más salta una ventana, de menos se pierde una alarma.
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const S = require("../../../lib-silencios.js");
            if ((await S.leer(prisma)).length) {
                const callada = new Map<string, boolean>();
                for (const id of new Set(lista.filter((a) => a.type !== "CENTRAL").map((a) => a.deviceId))) callada.set(id, !!(await S.deEvento(prisma, { deviceId: id, nvrId: /^nvrch-(.+)-\d+$/.exec(id)?.[1] || null })));
                for (const a of lista) if (callada.get(a.deviceId)) a.silenciada = true;
            }
        } catch { /* sin saber: avisa */ }
        return lista;
    } catch { return []; }
}

/** Acepta (o marca falsa alarma) las detecciones sin aceptar de un canal. */
// ── Canales "en atención": evento confirmado REAL y aún sin resolver (borde animado) ──
export async function getAttendingIds(): Promise<string[]> {
    try { const r = await prisma.setting.findUnique({ where: { key: "INTRUSION_ATTENDING_IDS" } }); return JSON.parse(r?.value || "[]"); } catch { return []; }
}
export async function setAttending(deviceId: string, on: boolean): Promise<{ ok: boolean }> {
    try {
        const r = await prisma.setting.findUnique({ where: { key: "INTRUSION_ATTENDING_IDS" } });
        let set: Set<string>; try { set = new Set(JSON.parse(r?.value || "[]")); } catch { set = new Set(); }
        if (on) set.add(deviceId); else set.delete(deviceId);
        const value = JSON.stringify([...set]);
        await prisma.setting.upsert({ where: { key: "INTRUSION_ATTENDING_IDS" }, update: { value }, create: { key: "INTRUSION_ATTENDING_IDS", value } });
        // Desactivarla queda en la bitácora de la intrusión (confirmarla ya quedó en ackAlarms).
        if (!on) await registrarGestion(await claveIntrusion(deviceId), "DESACTIVO", await quienOpera(), { deviceId });
        // La barra de «intrusión real» de todas las pantallas y el monitor se enteran al instante.
        try { const { avisarPorSocket } = await import("@/lib/avisar"); avisarPorSocket("intrusion_atencion", { deviceId, on }); } catch { }
        return { ok: true };
    } catch { return { ok: false }; }
}

export type IntrusionConfirmada = { deviceId: string; deviceName: string; id: string | null; type: string; label: string | null; ts: string | null; snapshotPath: string | null; clave: string };
/**
 * Las intrusiones confirmadas como reales y sin resolver, con la detección que se aceptó: lo que
 * muestra la barra roja de todo el panel (AlertaIntrusionGlobal) y la pared (/api/monitor/alarmas).
 */
export async function getIntrusionesConfirmadas(): Promise<IntrusionConfirmada[]> {
    const ids = await getAttendingIds();
    if (!ids.length) return [];
    const devs = await prisma.device.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }).catch(() => []);
    const nombre = Object.fromEntries(devs.map((d) => [d.id, d.name]));
    return Promise.all(ids.map(async (deviceId) => {
        const d = await prisma.detection.findFirst({ where: { deviceId, acknowledged: true, ackKind: "real", type: { not: "MOTION" } }, orderBy: { timestamp: "desc" }, select: { id: true, type: true, label: true, timestamp: true, snapshotPath: true } }).catch(() => null);
        return { deviceId, deviceName: nombre[deviceId] || deviceId, id: d?.id || null, type: d?.type || "OTHER", label: d?.label || null, ts: d ? d.timestamp.toISOString() : null, snapshotPath: d?.snapshotPath || null, clave: d ? `d:${d.id}` : `c:${deviceId}` };
    }));
}

/* ── Quién opera cada alarma (lib/gestion-alarma) ── */
const CLAVE_OK = /^[dalc]:[\w-]{1,64}$/;
export type OperadorVista = Operador & { soyYo: boolean };
/** Quién tiene cada una de estas alarmas ahora, y si soy yo. */
export async function getOperadores(claves: string[]): Promise<Record<string, OperadorVista>> {
    const yo = await quienOpera();
    if (!yo) return {};
    const ops = await operadoresDe(claves.filter((c) => CLAVE_OK.test(c)).slice(0, 50));
    return Object.fromEntries(Object.entries(ops).map(([k, o]) => [k, { ...o, soyYo: !!o.operador && o.operador === yo }]));
}
/** Tomar una alarma: queda a mi nombre y las demás pantallas lo ven. */
export async function tomarGestion(clave: string, deviceId?: string | null): Promise<{ ok: boolean; operador?: string; motivo?: string; cliente?: string | null; cuantas?: number }> {
    const { yo, esAdmin } = await quienYRol();
    if (!yo || !CLAVE_OK.test(clave)) return { ok: false };
    // Tomar un evento es tomar a su cliente (14/12, lib/casos-cliente): lo que esperaba y lo que entre es de
    // quien tomó, y los demás se enteran. Si ya lo tiene otro, no se pisa (salvo un administrador).
    // Quien toma estando en pausa vuelve a estar disponible (etapa 2).
    try { const { reanudarSiEnPausa } = await import("@/lib/operadores"); await reanudarSiEnPausa(yo); } catch (e: any) { console.error("[tomarGestion] reanudar:", e?.message || e); }
    const { tomarCliente } = await import("@/lib/casos-cliente");
    const c = await tomarCliente(deviceId, yo, esAdmin);
    if (!c.ok) return { ok: false, motivo: c.motivo, operador: c.operador };
    const o = await tomarAlarma(clave, yo, deviceId);
    return { ok: true, operador: o.operador || yo, cliente: c.cliente, cuantas: c.cuantas };
}
/**
 * Mis casos: lo que tomé y todavía no resolví ni pasé (1/12, Mauricio: «una bandeja flotante de
 * cada usuario, tipo inbox, con los casos tomados»). Sale de quién opera cada alarma
 * (AlarmaAtendida.operador), así que es la misma verdad que ven los demás.
 */
export type MiCaso = { clave: string; titulo: string; camara: string | null; deviceId: string | null; foto: string | null; ts: string | null; desde: string | null; clase: string | null;
    /** El cliente cargado de esa cámara (Intrusión › Clientes); null si el equipo todavía no es de ninguno. */
    cliente: string | null };
/** Cómo está cada cliente de «Mis casos» ahora: para agrupar los casos por cliente y decir si está armado y si avisa (11/12). */
export type ClienteDeCasos = { nombre: string; color: string | null; armado: boolean; silenciado: boolean };
export async function misCasos(): Promise<{ yo: string | null; casos: MiCaso[]; clientes?: Record<string, ClienteDeCasos> }> {
    const yo = await quienOpera();
    if (!yo) return { yo: null, casos: [] };
    const filas = await prisma.alarmaAtendida.findMany({ where: { operador: yo, atendida: false }, orderBy: { operadorDesde: "desc" }, take: 40, select: { clave: true, operadorDesde: true } }).catch(() => []);
    if (!filas.length) return { yo, casos: [] };
    const idsDet = filas.filter((f) => f.clave.startsWith("d:")).map((f) => f.clave.slice(2));
    const [dets, cams] = await Promise.all([
        idsDet.length ? prisma.detection.findMany({ where: { id: { in: idsDet } }, select: { id: true, type: true, label: true, timestamp: true, snapshotPath: true, deviceId: true } }).catch(() => []) : [],
        prisma.device.findMany({ select: { id: true, name: true } }).catch(() => []),
    ]);
    const nombre = new Map(cams.map((c) => [c.id, c.name])); const det = new Map(dets.map((d) => [d.id, d]));
    const TITULO: Record<string, string> = { LINECROSS: "Cruce de línea", INTRUSION: "Intrusión", REGION_ENTER: "Entrada a zona", REGION_EXIT: "Salida de zona", MOTION: "Movimiento" };
    const casos: MiCaso[] = filas.map((f) => {
        const d = f.clave.startsWith("d:") ? det.get(f.clave.slice(2)) : null;
        const deviceId = d?.deviceId || (f.clave.startsWith("c:") ? f.clave.slice(2) : null);
        return {
            clave: f.clave, titulo: d ? TITULO[d.type] || "Evento" : f.clave.startsWith("c:") ? "Intrusión en curso" : f.clave.startsWith("a:") ? "Aviso" : "Alarma",
            camara: deviceId ? nombre.get(deviceId) || null : null, deviceId, foto: d?.snapshotPath || null, ts: d?.timestamp?.toISOString() || null,
            desde: f.operadorDesde?.toISOString() || null, clase: d?.label || null, cliente: null,
        };
    });
    // De quién es cada caso y cómo está ese cliente. Si no se puede saber, los casos salen igual, sin agrupar.
    const clientes: Record<string, ClienteDeCasos> = {};
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const L = require("../../../lib-clientes.js");
        for (const c of casos) {
            if (!c.deviceId) continue;
            const cl = await L.clienteDe(prisma, c.deviceId, /^nvrch-(.+)-\d+$/.exec(c.deviceId)?.[1] || null);
            if (cl) c.cliente = cl.id;
        }
        if (casos.some((c) => c.cliente)) {
            const { estadoDeSitios } = await import("@/lib/sitios-intrusion");
            for (const x of (await estadoDeSitios()).sitios) clientes[x.id] = { nombre: x.nombre, color: x.color, armado: x.armado.armado, silenciado: !!x.silencio };
        }
    } catch { /* sin clientes: la lista plana de siempre */ }
    return { yo, casos, clientes };
}

/** Pasarla: queda libre para otro compañero. */
export async function pasarGestion(clave: string, nota?: string | null, deviceId?: string | null): Promise<{ ok: boolean }> {
    const yo = await quienOpera();
    if (!yo || !CLAVE_OK.test(clave)) return { ok: false };
    await pasarAlarma(clave, yo, nota ? String(nota).slice(0, 500) : null, deviceId);
    // Pasar un caso suelta al cliente: si siguiera tomado, lo que se acaba de pasar volvería solo a quien lo pasó.
    try { const { soltarCliente } = await import("@/lib/casos-cliente"); await soltarCliente(deviceId, yo); } catch (e: any) { console.error("[pasarGestion] soltar cliente:", e?.message || e); }
    return { ok: true };
}
/** La bitácora de una alarma y quién la tiene. */
export async function getHistorialGestion(clave: string): Promise<{ pasos: PasoGestion[]; operador: OperadorVista } | null> {
    const yo = await quienOpera();
    if (!yo || !CLAVE_OK.test(clave)) return null;
    const h = await historialGestion(clave);
    return { pasos: h.pasos, operador: { ...h.operador, soyYo: !!h.operador.operador && h.operador.operador === yo } };
}

// ── Visual Track: enlaces entre cámaras de la misma escena (seguir intrusos) ──
// Registro: Setting VISUAL_TRACK_LINKS = { [camId]: Array<{to,x,y}> }  (x,y en 0..1 sobre el video)
export type TrackLink = { to: string; x: number; y: number };
export async function getVisualTrackLinks(camId: string): Promise<TrackLink[]> {
    try {
        const r = await prisma.setting.findUnique({ where: { key: "VISUAL_TRACK_LINKS" } });
        const all = JSON.parse(r?.value || "{}");
        const arr = Array.isArray(all?.[camId]) ? all[camId] : [];
        return arr.filter((l: any) => l && typeof l.to === "string").map((l: any) => ({ to: String(l.to), x: Number(l.x) || 0.5, y: Number(l.y) || 0.5 }));
    } catch { return []; }
}
export async function setVisualTrackLinks(camId: string, links: TrackLink[]): Promise<{ ok: boolean }> {
    // Una acción del servidor se puede llamar desde afuera de la pantalla: sin sesión no se escribe
    // (antes no se miraba, y cualquiera con el id de la acción podía reescribir los enlaces).
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession().catch(() => null))) return { ok: false };
    if (typeof camId !== "string" || !/^[\w-]{1,100}$/.test(camId)) return { ok: false };
    try {
        const r = await prisma.setting.findUnique({ where: { key: "VISUAL_TRACK_LINKS" } });
        let all: Record<string, TrackLink[]>; try { all = JSON.parse(r?.value || "{}"); } catch { all = {}; }
        const clean = (links || []).filter((l) => l && l.to).map((l) => ({ to: String(l.to), x: Math.max(0, Math.min(1, Number(l.x) || 0.5)), y: Math.max(0, Math.min(1, Number(l.y) || 0.5)) }));
        if (clean.length) all[camId] = clean; else delete all[camId];
        const value = JSON.stringify(all);
        await prisma.setting.upsert({ where: { key: "VISUAL_TRACK_LINKS" }, update: { value }, create: { key: "VISUAL_TRACK_LINKS", value } });
        return { ok: true };
    } catch { return { ok: false }; }
}

export async function getTodayIntrusionCounts(): Promise<Record<string, number>> {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    try {
        const rows = await prisma.detection.groupBy({ by: ["deviceId"], where: { type: { not: "MOTION" }, timestamp: { gte: start }, deviceId: { not: null } }, _count: { _all: true } });
        const out: Record<string, number> = {};
        for (const r of rows) if (r.deviceId) out[r.deviceId] = (r._count as any)._all;
        return out;
    } catch { return {}; }
}

/**
 * Reclasificar como falsa una intrusión que ya se había confirmado como real.
 *
 * Existe porque la confirmación se toma rápido —el modal se confirma solo a los 20 s— y el
 * operador recién después, con la foto grande delante, ve que era un perro o una rama. Sin
 * esto, la única salida de "en atención" era "resuelto", y el registro quedaba diciendo que
 * hubo una intrusión real donde no la hubo. Toca sólo lo aceptado como real en las últimas
 * 6 horas de esa cámara, igual que la ventana de `ackAlarms`.
 */
export async function reclasificarComoFalsa(deviceId: string): Promise<{ ok: boolean; count: number }> {
    const since = new Date(Date.now() - 6 * 3600 * 1000);
    try {
        const r = await prisma.detection.updateMany({
            where: { deviceId, acknowledged: true, ackKind: "real", type: { not: "MOTION" }, timestamp: { gte: since } },
            data: { ackKind: "false", ackAt: new Date() },
        });
        await registrarGestion(await claveDeCamara(deviceId, "false"), "ERA_FALSA", await quienOpera(), { deviceId, detalle: r.count > 1 ? `${r.count} detecciones` : null });
        return { ok: true, count: r.count };
    } catch { return { ok: false, count: 0 }; }
}

/** La clave de la última detección de una cámara con ese resultado (para la bitácora). */
async function claveDeCamara(deviceId: string, kind: "real" | "false"): Promise<string> {
    const d = await prisma.detection.findFirst({ where: { deviceId, acknowledged: true, ackKind: kind, type: { not: "MOTION" } }, orderBy: { timestamp: "desc" }, select: { id: true } }).catch(() => null);
    return d ? `d:${d.id}` : `c:${deviceId}`;
}

/**
 * Corregir UNA detección: real o falsa alarma. Las otras acciones de esta pantalla van por
 * cámara (aceptan todo lo pendiente de un canal); esta es para el registro de un evento ya
 * mirado — "esa de las 09:20 no era nadie" — sin tocar las demás.
 */
export async function marcarDeteccion(id: string, kind: "real" | "false"): Promise<{ ok: boolean; error?: string }> {
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession())) return { ok: false, error: "Hace falta una sesión del panel." };
    if (kind !== "real" && kind !== "false") return { ok: false, error: "Estado inválido" };
    try {
        const d = await prisma.detection.update({ where: { id }, data: { acknowledged: true, ackKind: kind, ackAt: new Date() }, select: { deviceId: true } });
        await registrarGestion(`d:${id}`, kind === "real" ? "MARCO_REAL" : "MARCO_FALSA", await quienOpera(), { deviceId: d.deviceId });
        return { ok: true };
    } catch { return { ok: false, error: "No se encontró la detección" }; }
}

export async function ackAlarms(deviceId: string, kind: "real" | "false" = "real"): Promise<{ ok: boolean; count: number; motivo?: string }> {
    const since = new Date(Date.now() - 6 * 3600 * 1000);
    try {
        // Sobre el cliente que tiene tomado otro operador no se decide (14/12): se le pide, o un administrador se lo toma.
        const { duenoDeCamara, tocarActividad } = await import("@/lib/casos-cliente");
        const [dueno, quien] = await Promise.all([duenoDeCamara(deviceId).catch(() => null), quienYRol()]);
        if (dueno && quien.yo && dueno !== quien.yo && !quien.esAdmin) return { ok: false, count: 0, motivo: `Lo está atendiendo ${dueno}.` };
        void tocarActividad(deviceId, quien.yo);
        // Las de la cámara. Las de una central de alarma NO (22/10, Nico: «tratar evento obligando a
        // anotar algo»): un evento de central se termina sólo tratándolo, con su cierre y su texto
        // (lib/centrales/tratamiento). Aceptar la cámara de la zona dejaba el robo atendido sin una palabra.
        const r = await prisma.detection.updateMany({
            where: { deviceId, acknowledged: false, type: { notIn: ["MOTION", "CENTRAL"] }, timestamp: { gte: since } },
            data: { acknowledged: true, ackKind: kind, ackAt: new Date() },
        });
        if (r.count) await registrarGestion(await claveDeCamara(deviceId, kind), kind === "real" ? "CONFIRMO_REAL" : "MARCO_FALSA", await quienOpera(), { deviceId, detalle: r.count > 1 ? `${r.count} detecciones de la cámara` : null });
        return { ok: true, count: r.count };
    } catch { return { ok: false, count: 0 }; }
}

/**
 * Una pieza de evidencia de un canal, venga de donde venga.
 *  · analitica — lo que avisó la cámara o el NVR (Detection): cruce de línea, intrusión…
 *  · lectura   — una matrícula que leyó la cámara o el motor (AccessEvent).
 *  · objeto    — lo que OmniVision siguió en el canal (ObjetoVisto): auto, persona, perro…
 */
export type EvidenciaItem = {
    id: string; origen: "analitica" | "lectura" | "objeto"; ts: string;
    /** Rótulo corto: «Cruce de línea», «Matrícula ABC1234», «Auto». */
    titulo: string; detalle: string | null; foto: string | null;
    /** Para la analítica: el tipo (LINECROSS…), con el que la pantalla elige ícono y tono. */
    tipo: string | null;
};

/**
 * La pestaña Evidencia de la ficha de una cámara. Antes leía sólo Detection, que es lo que manda
 * la analítica de la cámara: una LPR que OmniVision mira no manda analítica, así que la pestaña
 * decía «Sin capturas de evidencia» con 17 lecturas y 408 objetos guardados de esa misma cámara
 * (medido el 16/10 en LPR Interior del lab). Ahora junta las tres fuentes por hora.
 */
export async function getEvidenciaCamara(deviceId: string, limite = 60): Promise<EvidenciaItem[]> {
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession().catch(() => null))) return [];
    if (typeof deviceId !== "string" || !/^[\w-]{1,100}$/.test(deviceId)) return [];
    const n = Math.max(1, Math.min(150, limite));
    const { NOMBRE_CLASE_REGLA } = await import("@/lib/vision-reglas");
    const [dets, lecturas, objetos] = await Promise.all([
        prisma.detection.findMany({ where: { deviceId }, orderBy: { timestamp: "desc" }, take: n }).catch(() => []),
        prisma.accessEvent.findMany({ where: { deviceId }, orderBy: { timestamp: "desc" }, take: n, select: { id: true, timestamp: true, plateDetected: true, direction: true, decision: true, snapshotPath: true, imagePath: true } }).catch(() => []),
        prisma.objetoVisto.findMany({ where: { deviceId }, orderBy: { primeraVez: "desc" }, take: n, select: { id: true, primeraVez: true, clase: true, confianza: true, foto: true, recorte: true, cuadros: true } }).catch(() => []),
    ]);
    const NOMBRE_TIPO: Record<string, string> = { LINECROSS: "Cruce de línea", INTRUSION: "Intrusión", REGION_ENTER: "Entra a zona", REGION_EXIT: "Sale de zona", MOTION: "Movimiento" };
    const items: EvidenciaItem[] = [
        ...dets.map((d: any) => ({ id: `d:${d.id}`, origen: "analitica" as const, ts: d.timestamp.toISOString(), titulo: NOMBRE_TIPO[d.type] || "Evento", detalle: d.label || null, foto: d.snapshotPath || `/api/snapshot/${deviceId}?t=${d.id}`, tipo: d.type })),
        ...lecturas.map((e) => ({
            id: `l:${e.id}`, origen: "lectura" as const, ts: e.timestamp.toISOString(),
            titulo: e.plateDetected && !/^NO_?LEID[AO]$/i.test(e.plateDetected) ? e.plateDetected : "Sin leer",
            detalle: [e.direction === "ENTRY" ? "Entrada" : e.direction === "EXIT" ? "Salida" : null, e.decision === "DENY" ? "Denegada" : null].filter(Boolean).join(" · ") || null,
            foto: e.snapshotPath || e.imagePath || null, tipo: null,
        })),
        ...objetos.map((o) => ({
            id: `o:${o.id}`, origen: "objeto" as const, ts: o.primeraVez.toISOString(),
            titulo: NOMBRE_CLASE_REGLA[o.clase] || o.clase, detalle: `${Math.round(o.confianza * 100)} % · ${o.cuadros} cuadros`,
            foto: o.foto ? `/api/vision/imagen/${o.foto}?w=640` : o.recorte ? `/api/vision/imagen/${o.recorte}` : null, tipo: null,
        })),
    ];
    return items.sort((a, b) => (a.ts < b.ts ? 1 : -1)).slice(0, n);
}
