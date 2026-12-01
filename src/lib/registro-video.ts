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
