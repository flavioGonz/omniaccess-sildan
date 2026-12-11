import { prisma } from "@/lib/prisma";

/**
 * El video de un grabador Dahua POR SU CANAL DE REGISTRO (P2P, dahua-registro.js), sin llegar al
 * grabador: el vivo viaja por las conexiones que el equipo deja abiertas hacia el centro, y la
 * grabación se lee de su disco por el canal principal (1/12).
 *
 * Se usa cuando el registro está activo, el grabador está asociado y conectado, y «Video por P2P»
 * está prendido (Ajustes → Drivers & protocolos → Dahua). Un grabador que sólo existe por P2P no
 * tiene otro camino: ahí vale aunque el ajuste esté apagado.
 */
export const REGISTRO = `http://127.0.0.1:${process.env.DAHUA_REGISTRO_CONTROL || 8557}`;

type Estado = { equipos?: { deviceId: string; conectado: boolean; paraVideo?: number }[] };
let cache: { al: number; ajuste: any; estado: Estado | null } | null = null;

async function leer() {
    if (cache && Date.now() - cache.al < 4000) return cache;
    let ajuste: any = null, estado: Estado | null = null;
    try { const f = await prisma.setting.findUnique({ where: { key: "DAHUA_REGISTRO" } }); ajuste = f?.value ? JSON.parse(f.value) : null; } catch { /* sin ajuste */ }
    if (ajuste?.activo) { try { const r = await fetch(`${REGISTRO}/estado`, { cache: "no-store", signal: AbortSignal.timeout(2500) }); if (r.ok) estado = await r.json(); } catch { /* servicio caído */ } }
    cache = { al: Date.now(), ajuste, estado };
    return cache;
}

/** ¿El video de este grabador va por P2P? `soloP2P`: el grabador no tiene dirección (ip «p2p:…»). */
export async function videoPorRegistro(nvrId: string | null | undefined, soloP2P = false): Promise<boolean> {
    if (!nvrId) return false;
    const { ajuste, estado } = await leer();
    if (!ajuste?.activo || !ajuste.equipos?.[nvrId]) return false;
    if (!soloP2P && ajuste.video !== true) return false;
    return !!estado?.equipos?.find((e) => e.deviceId === nvrId)?.conectado;
}

/** La fuente del vivo para go2rtc: el video crudo del canal, que go2rtc lee solo (sin ffmpeg). */
export const vivoPorRegistro = (nvrId: string, ch: number, hd: boolean) => `${REGISTRO}/vivo/${nvrId}/${ch}/${hd ? 0 : 1}`;

/** La grabación de un canal entre dos instantes (hora NUESTRA: el servicio la pasa a la del equipo). Devuelve el flujo DHAV. */
export async function grabacionPorRegistro(nvrId: string, ch: number | string, desdeMs: number, hastaMs: number, senal?: AbortSignal): Promise<{ cuerpo: ReadableStream<Uint8Array>; codec: string; inicioMs: number | null } | { motivo: "sin-grabacion" | "nvr-no-responde"; detalle: string }> {
    try {
        const r = await fetch(`${REGISTRO}/grabacion/${nvrId}/${ch}?desde=${Math.floor(desdeMs)}&hasta=${Math.floor(hastaMs)}`, { cache: "no-store", signal: senal });
        if (!r.ok || !r.body) { const j: any = await r.json().catch(() => null); return { motivo: r.status === 404 ? "sin-grabacion" : "nvr-no-responde", detalle: j?.error || `el servicio de registro contestó ${r.status}` }; }
        // El corte arranca en un cuadro clave, que puede ser anterior a lo pedido (hasta varios segundos en cámaras con pocos cuadros clave).
        const ini = Number(r.headers.get("x-inicio-ms"));
        return { cuerpo: r.body, codec: r.headers.get("x-codec") || "", inicioMs: Number.isFinite(ini) && ini > 0 ? ini : null };
    } catch (e: any) { return { motivo: "nvr-no-responde", detalle: e?.message || "el servicio de registro no contestó" }; }
}

/** Qué tiene grabado un canal entre dos instantes; null si no se pudo saber. */
export async function tramosPorRegistro(nvrId: string, ch: number, desdeMs: number, hastaMs: number): Promise<[number, number][] | null> {
    try {
        const r = await fetch(`${REGISTRO}/tramos/${nvrId}/${ch}?desde=${Math.floor(desdeMs)}&hasta=${Math.floor(hastaMs)}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
        if (!r.ok) return null;
        const j: any = await r.json(); return Array.isArray(j?.tramos) ? j.tramos : null;
    } catch { return null; }
}

/**
 * Las reglas de analítica PRENDIDAS de un canal, leídas por el canal de registro: las líneas de cruce
 * y las zonas, en porcentaje de la imagen (0–100, desde arriba a la izquierda). En este grabador las
 * reglas de la cámara están en `RemoteVideoAnalyseRule` (las propias del grabador, en
 * `VideoAnalyseRule`): se leen las dos. null si el grabador no está conectado por P2P.
 */
type Punto = { x: number; y: number };
/*
 * La tabla ENTERA de reglas de un equipo (todos sus canales), guardada 5 minutos y pedida una sola vez
 * aunque la quieran veinte a la vez. 11/12, medido en SST con una grilla de 25 canales abierta: el
 * monitor le pedía a cada grabador las reglas canal por canal, dos pedidos por canal, y lo que fallaba
 * no se guardaba, así que se volvía a pedir en cada relectura — 20 pedidos por segundo por el mismo
 * enlace P2P que trae el video. Una falla también se guarda (1 minuto): un equipo que no contesta no
 * se vuelve a golpear en cada vuelta.
 */
const TABLA_MS = 5 * 60_000, TABLA_FALLO_MS = 60_000;
const TABLAS = new Map<string, { tabla: any[] | null; ts: number }>();
const TABLAS_EN_CURSO = new Map<string, Promise<any[] | null>>();
/** Tras escribirle reglas a un equipo: lo guardado ya no vale. */
export function olvidarReglasDe(nvrId: string) { for (const k of [...TABLAS.keys()]) if (k.startsWith(`${nvrId}|`)) TABLAS.delete(k); }
async function tablaEnteraDeReglas(nvrId: string, nombre: string): Promise<any[] | null> {
    const k = `${nvrId}|${nombre}`, g = TABLAS.get(k);
    if (g && Date.now() - g.ts < (g.tabla ? TABLA_MS : TABLA_FALLO_MS)) return g.tabla;
    const ya = TABLAS_EN_CURSO.get(k); if (ya) return ya;
    const p = (async () => {
        // null = el equipo no contestó (se reintenta al minuto); [] = contestó que no tiene esa tabla.
        let tabla: any[] | null = null;
        try {
            const r = await fetch(`${REGISTRO}/rpc`, { method: "POST", body: JSON.stringify({ deviceId: nvrId, method: "configManager.getConfig", params: { name: nombre } }), cache: "no-store", signal: AbortSignal.timeout(10_000) });
            if (r.ok) { const j: any = await r.json(); const t = j?.params?.table; tabla = Array.isArray(t) ? t : (j && "result" in j ? [] : null); }
        } catch { tabla = null; }
        TABLAS.set(k, { tabla, ts: Date.now() });
        return tabla;
    })().finally(() => TABLAS_EN_CURSO.delete(k));
    TABLAS_EN_CURSO.set(k, p);
    return p;
}
export async function reglasPorRegistro(nvrId: string, ch: number): Promise<{ lines: Punto[][]; fields: Punto[][] } | null> {
    const leer = async (nombre: string): Promise<any[] | null> => {
        const t = await tablaEnteraDeReglas(nvrId, nombre);
        if (!t) return null;
        const c = t[ch - 1];
        return Array.isArray(c) ? c : [];
    };
    const [remotas, propias] = await Promise.all([leer("RemoteVideoAnalyseRule"), leer("VideoAnalyseRule")]);
    if (remotas == null && propias == null) return null;
    const pct = (p: any): Punto | null => (Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1]) ? { x: Math.max(0, Math.min(100, (+p[0] / 8191) * 100)), y: Math.max(0, Math.min(100, (+p[1] / 8191) * 100)) } : null);
    const lines: Punto[][] = [], fields: Punto[][] = [];
    for (const regla of [...(remotas || []), ...(propias || [])]) {
        // Sólo las de intrusión: una regla de rostros o de sabotaje también trae una zona (la pantalla entera) y no es esto.
        if (!regla || regla.Enable === false || !/^(CrossLineDetection|CrossRegionDetection|CrossFenceDetection|IntrusionDetection)$/.test(String(regla.Type || ""))) continue;
        const l = (regla.Config?.DetectLine || []).map(pct).filter(Boolean) as Punto[];
        const z = (regla.Config?.DetectRegion || []).map(pct).filter(Boolean) as Punto[];
        if (l.length >= 2) lines.push(l);
        if (z.length >= 3) fields.push(z);
    }
    return { lines, fields };
}

/** Una tabla de la configuración del grabador, leída por el canal de registro. null si no está conectado o no existe. */
export async function tablaPorRegistro(nvrId: string, nombre: string): Promise<any | null> {
    try {
        const r = await fetch(`${REGISTRO}/rpc`, { method: "POST", body: JSON.stringify({ deviceId: nvrId, method: "configManager.getConfig", params: { name: nombre } }), cache: "no-store", signal: AbortSignal.timeout(8000) });
        if (!r.ok) return null;
        const j: any = await r.json(); return j?.result ? j.params?.table ?? null : null;
    } catch { return null; }
}
/** Escribe una tabla de la configuración del grabador por el canal de registro. */
export async function guardarTablaPorRegistro(nvrId: string, nombre: string, tabla: any): Promise<boolean> {
    try {
        const r = await fetch(`${REGISTRO}/rpc`, { method: "POST", body: JSON.stringify({ deviceId: nvrId, method: "configManager.setConfig", params: { name: nombre, table: tabla, options: [] } }), cache: "no-store", signal: AbortSignal.timeout(12_000) });
        if (!r.ok) return false;
        const j: any = await r.json(); if (j?.result) olvidarReglasDe(nvrId); return !!j?.result;
    } catch { return false; }
}
