export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { conMismaFuente } from "@/lib/go2rtc-fuentes";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { esRequerida } from "@/lib/min-interior";
import { autorizarMonitor, SIN_CACHE } from "@/lib/monitor/servidor";
import { getNvrChannels, type CanalNvr } from "@/app/actions/nvr";
import { registrarCanalNvr } from "@/lib/go2rtc-sync";
import { getChannelMap } from "@/lib/nvr-resolve";
import { getAnalyticsGeometryBatch } from "@/app/actions/detections";
import { puedeDisenarVistas } from "@/app/actions/monitores";
import { AJUSTE_VISTAS_CAMARAS, leerVistas } from "@/lib/monitor/disposiciones";
import { AJUSTE_FUENTES_WEB, leerFuentes } from "@/lib/monitor/fuentes-web";
import { verificacionesDe } from "@/lib/verificacion";
import { camarasVision, cargaVision } from "@/lib/vision-camaras";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";
import { leerArbolAreas } from "@/lib/areas-historial";
import { sinEsperar, ultimoDe } from "@/lib/monitor/sin-esperar";

/**
 * GET /api/monitor/camaras → los canales que dibuja la pared de video (vista Cámaras).
 *
 * Un canal por cada entrada de cada NVR, más las cámaras que son equipo y no cuelgan de
 * ningún NVR. Si una cámara es equipo Y canal de un NVR (misma IP), va una sola vez, con el
 * stream del equipo: ese suele ir directo a la cámara y no le suma carga al grabador.
 *
 * No dice qué códec usar: eso lo decide cada navegador (ver VistaCamaras). Acá sólo se
 * asegura de que el stream exista en go2rtc — los de canales de NVR viven en su memoria y se
 * pierden si go2rtc reinicia (registrarCanalNvr).
 */

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";
/**
 * Los canales de un NVR se leen por ISAPI y tardan hasta un par de segundos por grabador. La
 * pared pide esto cada 30 s y puede haber varias pantallas: sin esto, cada pantalla le pegaba
 * al NVR en cada vuelta. Un canal que se cae se ve igual en el video, que no pasa por acá.
 */
const CANALES_VIGENTES_MS = 60_000;
/** Cuánto dura roja una baldosa después de la última detección de su cámara. */
const VENTANA_ALERTA_MS = 2 * 60_000;
/** Hasta dónde se mira para «la última detección» que muestra una cámara de intrusión en calma. */
const ULTIMA_DETECCION_MS = 24 * 3600_000;
/**
 * Una cámara cuenta como de intrusión o de LPR si trabajó como tal en este tiempo, además de
 * por su tipo: en San Nicolás «MATRICULA SALIDA» está dada de alta como cámara común y lee
 * chapas, y las perimetrales son CAMERA y vigilan una línea.
 */
const ACTIVIDAD_MS = 7 * 24 * 3600_000;
/** Cuántas lecturas recientes muestra una cámara LPR en su baldosa. */
const LECTURAS_POR_CAMARA = 4;
/**
 * Lo que server.js escribe como etiqueta cuando el NVR avisa de un canal que no está en el mapa
 * de canales: la detección queda sobre el NVR, y esta es la única pista de qué canal fue.
 */
const ETIQUETA_CANAL_SIN_MAPEAR = /^canal (\d+) sin mapear$/;

/**
 * Cuánto espera el primer pedido (sin nada guardado) a los grabadores y a las cámaras antes de
 * responder con lo que hay. Lo que no llegó sigue leyéndose de fondo y entra en la vuelta
 * siguiente, que el cliente pide enseguida al ver `incompleto` (ver lib/monitor/sin-esperar).
 */
const ESPERA_GRABADORES_MS = 2500;
const ESPERA_GEOMETRIAS_MS = 1500;
/** Lo mismo que GEOM_TTL de actions/detections: las líneas de una cámara cambian poco. */
const GEOMETRIAS_VIGENTES_MS = 5 * 60_000;

type LecturaCanales = { ok: boolean; error?: string; channels: CanalNvr[]; pendiente?: boolean };

async function canalesDe(nvr: { id: string; ip: string; username: string | null; password: string | null; authType: string | null }) {
    const clave = `nvr-canales:${nvr.id}`;
    return sinEsperar<LecturaCanales>(clave, CANALES_VIGENTES_MS, ESPERA_GRABADORES_MS, async () => {
        const r = await getNvrChannels({ ip: nvr.ip, username: nvr.username || undefined, password: nvr.password || undefined, authType: nvr.authType || undefined })
            .catch((e: any) => ({ ok: false, error: e?.message || "sin respuesta", channels: [] as CanalNvr[] }));
        const norm: LecturaCanales = { ok: !!(r as any).ok, error: (r as any).error, channels: ((r as any).channels || []) as CanalNvr[] };
        // Un grabador que hoy no contesta conserva los canales de la última vez que sí: el video de
        // cada canal dice por sí mismo si está caído, y la pared no se vacía por un tropiezo.
        const antes = ultimoDe<LecturaCanales>(clave);
        if (!norm.ok && antes?.ok) return antes;
        return norm;
    }, { ok: false, channels: [], pendiente: true });
}

/** Los nombres de los streams, y cuáles tienen la alta calidad en el mismo flujo que el subflujo (lib/go2rtc-fuentes). */
type Streams = Set<string> & { mismaFuente?: Set<string>; fuente?: Map<string, string> };
async function streamsEnGo2rtc(): Promise<Streams | null> {
    try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 4000);
        const r = await fetch(`${GO2RTC}/api/streams`, { cache: "no-store", signal: c.signal });
        clearTimeout(t);
        if (!r.ok) return null;
        const j = await r.json();
        const nombres: Streams = new Set(Object.keys(j));
        nombres.mismaFuente = conMismaFuente(j);
        // De dónde saca go2rtc cada flujo: con eso se dice por dónde llega el video de cada canal.
        nombres.fuente = new Map(Object.entries<any>(j).map(([k, v]) => [k, String(v?.producers?.find((p: any) => !/^ffmpeg:/.test(String(p?.url || "")))?.url || "")]));
        return nombres;
    } catch { return null; }
}

export type CanalPared = {
    clave: string;
    nombre: string;
    nvrId: string | null;
    nvr: string | null;
    ch: number | null;
    /** null = el grabador no dice; las cámaras sueltas no tienen quién lo diga. */
    online: boolean | null;
    /** Nombre del stream en go2rtc; el HD es `${stream}_hd`. */
    stream: string;
    /** Por dónde llega el video: P2P (el grabador llama al centro), por el NVR (su RTSP o su puerto web) o directo a la cámara. */
    via?: "p2p" | "nvr-web" | "nvr" | "directo";
    /** La alta calidad es el mismo flujo de la cámara que el subflujo: no hay otro que abrir (lib/go2rtc-fuentes). */
    hdIgual?: boolean;
    /** Si es un equipo de OmniAccess: sus detecciones llegan con este id. */
    equipoId: string | null;
    /** El área de Dispositivos (la del equipo; un canal sin equipo toma la de su NVR). Para filtrar la pared. */
    areaId?: string | null;
    /** El cliente cargado (Intrusión → Clientes) de la cámara o de su grabador. Para filtrar la pared (7/12). */
    clienteId?: string | null;
    /**
     * La detección en curso (de los últimos VENTANA_ALERTA_MS). `foto` es su captura y `verif` lo
     * que OmniVision vio en ella (siluetas y veredicto): la baldosa la muestra un rato con las
     * siluetas encima. Llega sola cuando vision-worker termina de mirarla (socket detection_verified).
     */
    alerta: { id: string; tipo: string; ts: string; foto?: string | null; verif?: { veredicto: string | null; analisis: any } | null } | null;
    /** Qué hace además de filmar: se dibuja encima de su video. */
    funcion: "intrusion" | "lpr" | null;
    /** La línea y la zona configuradas en la cámara (sólo intrusión). */
    geom: { line: { x: number; y: number }[]; field: { x: number; y: number }[] } | null;
    /** La última detección de las últimas 24 h, aunque ya no esté en alerta. */
    ultima: { id: string; tipo: string; ts: string; foto?: string | null } | null;
    lecturas: {
        id: string; ts: string; plate: string | null; decision: string; sentido: string; listaNegra: boolean; foto: string | null;
        /** En qué lista de vigilancia está esa chapa, si está en alguna (ver `vigilanciaDeLecturas`). */
        lista?: "negra" | "amarilla"; requerida?: boolean;
        /** Si esa cámara la sigue viendo (tiene una estadía abierta), y cuándo fue la última vez que la vio. */
        sigue?: boolean; vistaHasta?: string | null;
    }[];
    /** Si OmniVision analiza esta cámara (VISION_CAMARAS) y cuántos análisis por segundo le cuesta, medido. */
    vision?: { analiza: boolean; porSeg: number | null };
};

/**
 * Qué lecturas de las cámaras son de una chapa vigilada, y si la cámara la sigue viendo.
 *
 * Es lo que necesita el seguimiento visual del vivo para avisar en la cámara vecina (16/11,
 * Nico: «las minicámaras, cuando detectan una matrícula en lista negra o amarilla… debe indicar
 * si lo sigue viendo o ya no lo ve, con la fecha exacta»). «La sigue viendo» no se adivina del
 * reloj: es tener una estadía abierta de esa chapa en esa cámara, que es lo mismo que mira el
 * vivo para escribirle la matrícula a un auto estacionado.
 *
 * Cuesta dos consultas y sólo cuando hay algo: sin chapas vigiladas entre las lecturas, ninguna.
 */
async function vigilanciaDeLecturas(porEquipo: Map<string, CanalPared["lecturas"]>) {
    const chapas = [...new Set([...porEquipo.values()].flat().map((l) => l.plate).filter((p): p is string => !!p))];
    if (!chapas.length) return;
    const vigiladas = await prisma.plateWatch.findMany({ where: { active: true, category: { in: ["BLACKLISTED", "SEARCH"] }, plate: { in: chapas } }, select: { plate: true, category: true, label: true, motivo: true } }).catch(() => []);
    if (!vigiladas.length) return;
    const porChapa = new Map<string, { lista: "negra" | "amarilla"; requerida: boolean }>();
    for (const v of vigiladas) {
        const esNegra = v.category === "BLACKLISTED";
        // La negra manda sobre la amarilla: es la que hay que atender.
        if (esNegra || !porChapa.has(v.plate)) porChapa.set(v.plate, { lista: esNegra ? "negra" : "amarilla", requerida: esNegra && esRequerida(v.label, v.motivo) });
    }
    const pares: { deviceId: string; plate: string }[] = [];
    for (const [id, ls] of porEquipo) for (const l of ls) if (l.plate && porChapa.has(l.plate)) pares.push({ deviceId: id, plate: l.plate });
    if (!pares.length) return;
    const avistamientos = await prisma.plateSighting.findMany({
        where: { OR: pares.map((p) => ({ deviceId: p.deviceId, plate: p.plate })) },
        orderBy: { timestamp: "desc" }, take: 200, select: { deviceId: true, plate: true, timestamp: true, estado: true, estCerrada: true, estHasta: true },
    }).catch(() => []);
    const ultima = new Map<string, { ts: Date; sigue: boolean }>();
    for (const a of avistamientos) {
        const k = `${a.deviceId}|${a.plate}`;
        const abierta = a.estado === "ESTACIONADO" && a.estCerrada === false;
        // De una estadía la última vez que se la vio es `estHasta`, que se va corriendo mientras
        // el auto siga ahí; `timestamp` es cuándo empezó, que para «todavía lo ve» diría de menos.
        const ts = (abierta && a.estHasta) || a.timestamp;
        const antes = ultima.get(k);
        if (!antes) ultima.set(k, { ts, sigue: abierta });
        else if (abierta && !antes.sigue) ultima.set(k, { ts, sigue: true });
    }
    for (const [id, ls] of porEquipo) {
        porEquipo.set(id, ls.map((l) => {
            const v = l.plate ? porChapa.get(l.plate) : undefined;
            if (!v) return l;
            const u = ultima.get(`${id}|${l.plate}`);
            return { ...l, lista: v.lista, requerida: v.requerida, sigue: !!u?.sigue, vistaHasta: (u?.ts || new Date(l.ts)).toISOString() };
        }));
    }
}

/**
 * Los avisos «lista negra a la vista» sin atender (lib/lista-negra-vista), para que la pared
 * resalte el cuadro aunque se haya abierto después del aviso. Son pocos: uno por chapa.
 */
async function listaALaVista(): Promise<{ clave: string; deviceId: string | null; camara: string | null; plate: string; requerida: boolean; ts: string }[]> {
    const filas = await prisma.avisoGuardia.findMany({ where: { tipo: "LISTA_NEGRA_VISTA", atendidoAt: null }, orderBy: { creado: "desc" }, take: 20, select: { id: true, plate: true, camara: true, creado: true, datos: true } }).catch(() => []);
    const conChapa = filas.filter((f) => f.plate);
    if (!conChapa.length) return [];
    // Si es requerida se mira AHORA en la lista, no en el aviso: pudo confirmarse en el Ministerio después de que saltó.
    const lista = await prisma.plateWatch.findMany({ where: { active: true, category: "BLACKLISTED", plate: { in: conChapa.map((f) => f.plate as string) } }, select: { plate: true, label: true, motivo: true } }).catch(() => []);
    const requeridas = new Set(lista.filter((w) => esRequerida(w.label, w.motivo)).map((w) => w.plate));
    return conChapa.map((f) => {
        const d = (f.datos || {}) as { deviceId?: string | null };
        return { clave: `a:${f.id}`, deviceId: d.deviceId || null, camara: f.camara, plate: f.plate as string, requerida: requeridas.has(f.plate as string), ts: f.creado.toISOString() };
    });
}

/**
 * ¿Contesta OmniVision? Una instalación puede no tenerlo (SST: sin GPU ni contenedor), y ahí «Buscar parecidos»
 * no puede andar con ninguna cámara: la pared no lo ofrece, en vez de abrir una pantalla que dice «fetch failed»
 * (8/12, Mauricio). Se pregunta a lo sumo cada 30 s.
 */
let visionVista: { al: number; viva: boolean } | null = null;
async function visionViva(): Promise<boolean> {
    if (visionVista && Date.now() - visionVista.al < 30_000) return visionVista.viva;
    let viva = false;
    try { const { VISION_URL } = await import("@/lib/vision"); viva = (await fetch(`${VISION_URL()}/salud`, { cache: "no-store", signal: AbortSignal.timeout(1500) })).ok; } catch { viva = false; }
    visionVista = { al: Date.now(), viva };
    return viva;
}

export async function GET() {
    const p = await autorizarMonitor("/api/monitor/camaras");
    if (p.error) return p.error;
    const t0 = Date.now();
    const tiempos: string[] = [];
    const marcar = (nombre: string, desde: number) => tiempos.push(`${nombre};dur=${Date.now() - desde}`);
    let incompleto = false;

    const desdeActividad = new Date(Date.now() - ACTIVIDAD_MS);
    const [nvrs, equipos, streams, recientes, conDetecciones, conLecturas, filasAjustes, puedeEditar] = await Promise.all([
        prisma.device.findMany({ where: { deviceType: "NVR" as any }, select: { id: true, name: true, ip: true, username: true, password: true, authType: true }, orderBy: { name: "asc" } }),
        prisma.device.findMany({ where: { deviceType: { not: "NVR" as any } }, select: { id: true, name: true, ip: true, deviceType: true }, orderBy: { name: "asc" } }),
        streamsEnGo2rtc(),
        prisma.detection.findMany({
            where: { timestamp: { gte: new Date(Date.now() - ULTIMA_DETECCION_MS) }, type: { not: "MOTION" } },
            select: { id: true, deviceId: true, type: true, label: true, timestamp: true, snapshotPath: true }, orderBy: { timestamp: "desc" }, take: 1000,
        }).catch(() => []),
        prisma.detection.groupBy({ by: ["deviceId"], where: { timestamp: { gte: desdeActividad }, type: { not: "MOTION" } } }).catch(() => []),
        prisma.accessEvent.groupBy({ by: ["deviceId"], where: { timestamp: { gte: desdeActividad } } }).catch(() => []),
        prisma.setting.findMany({ where: { key: { in: [AJUSTE_VISTAS_CAMARAS, "VISUAL_TRACK_LINKS", AJUSTE_FUENTES_WEB] } } }).catch(() => []),
        p.auth.pantalla ? Promise.resolve(false) : puedeDisenarVistas(),
    ]);

    // La última detección de cada cámara, y la de cada canal sin mapear de cada NVR.
    const ultimaPorEquipo = new Map<string, NonNullable<CanalPared["ultima"]>>();
    const ultimaPorCanal = new Map<string, NonNullable<CanalPared["ultima"]>>();
    for (const d of recientes) {
        if (!d.deviceId) continue;
        const a = { id: d.id, tipo: String(d.type), ts: d.timestamp.toISOString(), foto: d.snapshotPath || null };
        const m = d.label ? ETIQUETA_CANAL_SIN_MAPEAR.exec(d.label) : null;
        if (m) { const k = `${d.deviceId}:${m[1]}`; if (!ultimaPorCanal.has(k)) ultimaPorCanal.set(k, a); }
        else if (!ultimaPorEquipo.has(d.deviceId)) ultimaPorEquipo.set(d.deviceId, a);
    }
    const vigente = (a: CanalPared["ultima"] | undefined) => (a && Date.now() - +new Date(a.ts) < VENTANA_ALERTA_MS ? a : null);
    const alertaPorEquipo = { get: (id: string) => vigente(ultimaPorEquipo.get(id)) };
    const alertaPorCanal = { get: (k: string) => vigente(ultimaPorCanal.get(k)) };

    // Qué hace cada equipo además de filmar.
    const detecta = new Set(conDetecciones.map((x: any) => x.deviceId).filter(Boolean));
    const lee = new Set([...conLecturas.map((x: any) => x.deviceId).filter(Boolean), ...equipos.filter((e) => String(e.deviceType).startsWith("LPR")).map((e) => e.id)]);
    const candidatosIntrusion = equipos.filter((e) => ["CAMERA", "LPR_INTERIOR"].includes(String(e.deviceType))).map((e) => e.id);
    marcar("base", t0);
    const tGeom = Date.now();
    const g = await sinEsperar<Record<string, any>>(`geometrias:${[...candidatosIntrusion].sort().join(",")}`, GEOMETRIAS_VIGENTES_MS, ESPERA_GEOMETRIAS_MS,
        () => getAnalyticsGeometryBatch(candidatosIntrusion), {});
    const geoms = g.valor;
    if (!g.completo) incompleto = true;
    marcar("geometrias", tGeom);
    const tieneGeom = (id: string) => { const g = geoms[id]; return !!g && ((g.line?.length || 0) >= 2 || (g.field?.length || 0) >= 3); };
    const funcionDe = (id: string): CanalPared["funcion"] => (lee.has(id) ? "lpr" : detecta.has(id) || tieneGeom(id) ? "intrusion" : null);
    const lecturasPorEquipo = new Map<string, CanalPared["lecturas"]>();
    await Promise.all([...lee].map(async (id) => {
        const filas = await prisma.accessEvent.findMany({ where: { deviceId: id }, orderBy: { timestamp: "desc" }, take: LECTURAS_POR_CAMARA, select: { id: true, timestamp: true, plateDetected: true, decision: true, direction: true, details: true, snapshotPath: true, imagePath: true } }).catch(() => []);
        lecturasPorEquipo.set(id, filas.map((f) => ({ id: f.id, ts: f.timestamp.toISOString(), plate: f.plateDetected || null, decision: String(f.decision), sentido: String(f.direction), listaNegra: /lista negra/i.test(f.details || ""), foto: f.snapshotPath || f.imagePath || null })));
    }));
    await vigilanciaDeLecturas(lecturasPorEquipo);
    const extrasDe = (id: string) => {
        const funcion = funcionDe(id);
        const g = funcion === "intrusion" && tieneGeom(id) ? { line: geoms[id].line || [], field: geoms[id].field || [], lines: geoms[id].lines || [], fields: geoms[id].fields || [] } : null;
        return { funcion, geom: g, ultima: ultimaPorEquipo.get(id) || null, lecturas: funcion === "lpr" ? lecturasPorEquipo.get(id) || [] : [] };
    };

    const porIp = new Map(equipos.filter((e) => e.ip).map((e) => [e.ip as string, e]));
    // Lo apagado por área (lib/apagado) no va a la pared: ni como equipo ni como canal de su NVR.
    const { lectorCanalesApagados } = await import("@/lib/apagado");
    const off = await lectorCanalesApagados().catch(() => null);
    const usados = new Set<string>();
    const canales: CanalPared[] = [];
    const errores: { nvr: string; error: string }[] = [];
    const porRegistrar: { nvrId: string; ch: number }[] = [];

    const tNvr = Date.now();
    const lecturas = await Promise.all(nvrs.map((n) => canalesDe(n as any).then((x) => ({ n, r: x.valor }))));
    marcar("grabadores", tNvr);
    for (const { n, r } of lecturas) {
        if (off?.equipos.has(n.id)) continue;
        // Todavía leyéndose: no es un error, entra en la vuelta siguiente.
        if (r.pendiente) { incompleto = true; continue; }
        if (!r.ok) { errores.push({ nvr: n.name, error: r.error || "No se pudieron leer los canales" }); continue; }
        for (const c of [...r.channels].sort((a, b) => a.channel - b.channel)) {
            // El segundo sensor de una cámara bi-espectral es la misma cámara: va una vez.
            if (c.sensorDe) continue;
            const ch = Number(c.channel);
            /*
             * Un grabador que entra por P2P sin dirección propia («p2p:<ID>», Hikvision por ISUP): cada canal ES la
             * cámara «p2p:<ID>#<canal>», y no hay otro camino al video. Sin esto el canal salía dos veces: una por
             * P2P y otra «vía Directa», vacía, buscándolo por una IP de la red del cliente (8/12, Mauricio: «trae
             * canales vacíos… ¿por qué dice directo?»).
             */
            const soloP2P = String(n.ip || "").startsWith("p2p:");
            const eq = soloP2P ? porIp.get(`${n.ip}#${ch}`) : c.ip ? porIp.get(c.ip) : undefined;
            if (soloP2P && !eq) continue;
            if (off?.apagado(n.id, ch, c.ip || null) || (eq && off?.equipos.has(eq.id))) { if (eq) usados.add(eq.id); continue; }
            if (eq && (soloP2P || streams?.has(`lpr_${eq.id}`))) {
                usados.add(eq.id);
                canales.push({ clave: `dev:${eq.id}`, nombre: eq.name, nvrId: n.id, nvr: n.name, ch, online: c.online ?? null, stream: `lpr_${eq.id}`, equipoId: eq.id, alerta: alertaPorEquipo.get(eq.id) || alertaPorCanal.get(`${n.id}:${ch}`) || null, ...extrasDe(eq.id) });
                continue;
            }
            const stream = `lpr_nvrch-${n.id}-${ch}`;
            if (!streams?.has(stream) || !streams?.has(`${stream}_hd`)) porRegistrar.push({ nvrId: n.id, ch });
            canales.push({ clave: `nvr:${n.id}:${ch}`, nombre: c.name || `Canal ${ch}`, nvrId: n.id, nvr: n.name, ch, online: c.online ?? null, stream, equipoId: null, alerta: alertaPorCanal.get(`${n.id}:${ch}`) || null,
                funcion: ultimaPorCanal.has(`${n.id}:${ch}`) ? "intrusion" : null, geom: null, ultima: ultimaPorCanal.get(`${n.id}:${ch}`) || null, lecturas: [] });
        }
    }
    // Las cámaras que son equipo y no aparecieron en ningún NVR: las que tienen vivo en go2rtc.
    // Si están en el mapa de canales (NVR_CHANNEL_MAP), se sabe en qué NVR graban: es lo que
    // necesita la grabación sobre el vivo. Pasa, por ejemplo, con las del NVR que no contesta.
    const mapa = await getChannelMap().catch(() => ({} as Record<string, { nvrId: string | null; ch: number }>));
    const nombreNvr = new Map(nvrs.map((n) => [n.id, n.name]));
    for (const e of equipos) {
        if (usados.has(e.id) || off?.equipos.has(e.id) || !streams?.has(`lpr_${e.id}`)) continue;
        const m = e.ip ? mapa[e.ip] : undefined;
        const nvrId = m?.nvrId && nombreNvr.has(m.nvrId) ? m.nvrId : null;
        canales.push({ clave: `dev:${e.id}`, nombre: e.name, nvrId, nvr: nvrId ? nombreNvr.get(nvrId)! : null, ch: nvrId && m ? m.ch : null, online: null, stream: `lpr_${e.id}`, equipoId: e.id, alerta: alertaPorEquipo.get(e.id) || null, ...extrasDe(e.id) });
    }
    // Registrar en go2rtc es sólo dejar la receta: no abre ninguna conexión hasta que alguien mira.
    const tReg = Date.now();
    if (streams) await Promise.all(porRegistrar.map((x) => registrarCanalNvr(x.nvrId, x.ch).catch(() => null)));
    // Cámaras sueltas por P2P sin su vivo registrado (recién adoptadas, o sus lentes de más): se completa acá.
    if (streams) {
        const faltan = canales.filter((c) => c.equipoId && !streams.has(c.stream)).map((c) => c.equipoId!);
        if (faltan.length) {
            const sueltas = await prisma.device.findMany({ where: { id: { in: faltan }, deviceType: "CAMERA", brand: "DAHUA", ip: { startsWith: "p2p:" }, NOT: { ip: { contains: "#" } } }, select: { id: true } }).catch(() => []);
            if (sueltas.length) { const { asegurarCamaraP2P } = await import("@/lib/camara-p2p"); for (const d of sueltas) await asegurarCamaraP2P(d.id).catch(() => null); }
            // Lo mismo para las cámaras de un equipo Hikvision por ISUP.
            const deIsup = await prisma.device.findMany({ where: { id: { in: faltan }, deviceType: "CAMERA", brand: "HIKVISION", ip: { startsWith: "p2p:" } } }).catch(() => []);
            if (deIsup.length) { const { syncLprStream } = await import("@/lib/go2rtc-sync"); for (const d of deIsup) await syncLprStream(d as any).catch(() => null); }
        }
    }
    marcar("go2rtc", tReg);

    // Lo que vio OmniVision en las capturas de las detecciones en curso (pocas: las de 2 minutos).
    if (streams?.mismaFuente?.size) for (const c of canales) if (streams.mismaFuente.has(c.stream)) c.hdIgual = true;
    if (streams?.fuente) {
        const ipsNvr = new Set(nvrs.map((n) => String(n.ip || "")).filter(Boolean));
        for (const c of canales) {
            const u = streams.fuente.get(c.stream) || ""; if (!u) continue;
            const host = (u.match(/^[a-z]+:\/\/(?:[^@/]*@)?([^:/?#]+)/i) || [])[1] || "";
            c.via = /:855[78]\/vivo\//.test(u) ? "p2p" : /^rtsp:\/\/127\.0\.0\.1:8556\//.test(u) ? "nvr-web" : ipsNvr.has(host) ? "nvr" : "directo";
        }
    }
    const enCurso = canales.map((c) => c.alerta?.id).filter(Boolean) as string[];
    if (enCurso.length) {
        const v = await verificacionesDe(enCurso, geoms).catch(() => new Map());
        for (const c of canales) {
            const x = c.alerta ? v.get(c.alerta.id) : null;
            if (c.alerta && x?.analisis) c.alerta = { ...c.alerta, verif: { veredicto: x.veredicto, analisis: x.analisis } };
        }
    }

    // OmniVision: qué cámaras analiza y cuánto cuesta cada una (lo mide vision-worker).
    const [enVision, carga, sesion, arbol] = await Promise.all([camarasVision().catch(() => ({ todas: false, ids: new Set<string>() })), cargaVision(), p.auth.pantalla ? null : getSession().catch(() => null),
        leerArbolAreas().catch(() => ({ areas: [], equipoArea: {} as Record<string, string> }))]);
    for (const c of canales) {
        const id = c.equipoId || `nvrch-${c.nvrId}-${c.ch}`;
        c.vision = { analiza: enVision.ids.has(id), porSeg: carga.porCamara[id] ?? null };
        c.areaId = (c.equipoId && arbol.equipoArea[c.equipoId]) || (c.nvrId && arbol.equipoArea[c.nvrId]) || null;
    }
    // De qué cliente es cada cámara: por su grabador o por su área (la misma cuenta que los avisos, lib-clientes.js).
    let clientes: { id: string; nombre: string; color: string }[] = [];
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const L = require("../../../../../lib-clientes.js");
        const lista: any[] = await L.clientes(prisma);
        if (lista.length) {
            const visto = new Map<string, string | null>();
            for (const c of canales) {
                const k = `${c.equipoId || ""}|${c.nvrId || ""}`;
                if (!visto.has(k)) visto.set(k, (await L.clienteDe(prisma, c.equipoId, c.nvrId).catch(() => null))?.id || null);
                c.clienteId = visto.get(k) || null;
            }
            clientes = lista.map((x) => ({ id: x.id, nombre: String(x.nombre || "Cliente"), color: String(x.color || "") }));
        }
    } catch { /* sin clientes: no hay filtro */ }

    return NextResponse.json({
        canales,
        // Las áreas de Dispositivos (21/10, Nico: «filtrar las cámaras por áreas también acá»).
        areas: arbol.areas,
        clientes,
        vision: { ...carga, viva: await visionViva(), cuantas: enVision.ids.size, puedeCambiar: !!sesion && permisosDeSesion(sesion as any).includes("vision.config") },
        errores,
        vistas: leerVistas(filasAjustes.find((f) => f.key === AJUSTE_VISTAS_CAMARAS)?.value),
        // Las páginas web que se pueden poner en una casilla (openspec pared-vms).
        fuentes: leerFuentes(filasAjustes.find((f) => f.key === AJUSTE_FUENTES_WEB)?.value),
        // Seguimiento visual (el mismo Setting que la ficha de intrusión): por cámara, a qué vecinas
        // se pasa y por qué punto. Se manda entero: son pocas cámaras y pocos enlaces.
        seguimiento: (() => { try { return JSON.parse(filasAjustes.find((f) => f.key === "VISUAL_TRACK_LINKS")?.value || "{}"); } catch { return {}; } })(),
        puedeEditar,
        go2rtc: !!streams,
        ventanaAlertaMs: VENTANA_ALERTA_MS,
        // Chapas de la lista negra a la vista en una cámara y todavía sin atender: la pared resalta ese cuadro.
        listaALaVista: await listaALaVista(),
        ahora: new Date().toISOString(),
        // Faltan grabadores o líneas que se siguen leyendo de fondo: el cliente vuelve a pedir enseguida.
        incompleto,
    }, { headers: { ...SIN_CACHE, "Server-Timing": [...tiempos, `total;dur=${Date.now() - t0}`].join(", ") } });
}
