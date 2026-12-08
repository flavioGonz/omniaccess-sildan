import { prisma } from "@/lib/prisma";

/*
 * El P2P de Hikvision (ISUP), del lado del panel. El protocolo lo atiende hik-registro.js; acá está
 * cómo preguntarle y cómo dejar armado un equipo adoptado (7/12, sólo SST).
 *
 * Un grabador adoptado queda como los de Dahua: sin dirección propia («p2p:<ID>»), y cada canal suyo
 * como una cámara «p2p:<ID>#<canal>» anotada en el mapa de canales. Con eso sus eventos caen en la
 * cámara que corresponde y heredan cliente y área.
 */
export const ISUP = `http://127.0.0.1:${process.env.HIK_ISUP_CONTROL || 8558}`;
export const CLAVE_ISUP = "HIK_ISUP";
const MAPA = "NVR_CHANNEL_MAP", AREAS = "DEVICE_AREAS";

export type AjusteIsup = { activo: boolean; puerto: number; puertoAlarmas: number; direccion: string; clave: string; equipos: Record<string, string> };
export async function leerAjusteIsup(): Promise<AjusteIsup> {
    const fila = await prisma.setting.findUnique({ where: { key: CLAVE_ISUP } }).catch(() => null);
    let j: any = {}; try { j = fila ? JSON.parse(fila.value) : {}; } catch { j = {}; }
    const n = (v: any, d: number) => (Number(v) >= 1024 && Number(v) <= 65535 ? Number(v) : d);
    return { activo: j.activo !== false, puerto: n(j.puerto, 7660), puertoAlarmas: n(j.puertoAlarmas, 7661), direccion: String(j.direccion || ""), clave: String(j.clave || ""), equipos: j.equipos && typeof j.equipos === "object" ? j.equipos : {} };
}
export async function guardarAjusteIsup(a: AjusteIsup) {
    const value = JSON.stringify(a);
    await prisma.setting.upsert({ where: { key: CLAVE_ISUP }, update: { value }, create: { key: CLAVE_ISUP, value } });
    await fetch(`${ISUP}/releer`, { method: "POST", signal: AbortSignal.timeout(4000) }).catch(() => null);
}
export async function estadoIsup(): Promise<any | null> {
    try { const r = await fetch(`${ISUP}/estado`, { cache: "no-store", signal: AbortSignal.timeout(3000) }); return r.ok ? await r.json() : null; } catch { return null; }
}

/** Deja al equipo en el mapa de canales y crea una cámara por cada canal que el grabador tiene en línea. Se puede repetir. */
export async function asegurarCanalesIsup(deviceId: string): Promise<{ canales: number; nuevas: number }> {
    const eq = await prisma.device.findFirst({ where: { id: deviceId, brand: "HIKVISION" } });
    if (!eq?.ip || !String(eq.ip).startsWith("p2p:") || String(eq.ip).includes("#")) return { canales: 0, nuevas: 0 };
    const estado = await estadoIsup();
    const vivo = (estado?.equipos || []).find((e: any) => e.deviceId === deviceId);
    const fm = await prisma.setting.findUnique({ where: { key: MAPA } });
    let mapa: Record<string, any> = {}; try { mapa = JSON.parse(fm?.value || "{}") || {}; } catch { mapa = {}; }
    let cambio = false, nuevas = 0, canales = 0;
    if (eq.deviceType === "CAMERA") {
        // Una cámara suelta es «su propio grabador»: canal 1.
        if (!mapa[eq.ip]) { mapa[eq.ip] = { nvr: eq.id, ch: 1 }; cambio = true; }
        canales = 1;
    } else {
        let area: any = null; try { const fa = await prisma.setting.findUnique({ where: { key: AREAS } }); area = JSON.parse(fa?.value || "{}"); } catch { area = null; }
        let cambioArea = false;
        for (const c of (vivo?.canales || []) as { ch: number; nombre: string; enLinea?: boolean }[]) {
            if (!(c.ch > 0) || c.enLinea === false) continue; // un canal sin cámara no se crea
            canales++;
            const ip = `${eq.ip}#${c.ch}`;
            let cam = await prisma.device.findFirst({ where: { ip } });
            if (!cam) {
                cam = await prisma.device.create({ data: { name: String(c.nombre || `Canal ${c.ch}`).slice(0, 80), deviceType: "CAMERA", brand: "HIKVISION", ip, authType: eq.authType } });
                nuevas++;
                if (area?.equipos?.[eq.id]) { area.equipos[cam.id] = area.equipos[eq.id]; cambioArea = true; }
            }
            if (!mapa[ip]) { mapa[ip] = { nvr: eq.id, ch: c.ch }; cambio = true; }
        }
        if (cambioArea) await prisma.setting.update({ where: { key: AREAS }, data: { value: JSON.stringify(area) } }).catch(() => { });
    }
    if (cambio) { const value = JSON.stringify(mapa); await prisma.setting.upsert({ where: { key: MAPA }, update: { value }, create: { key: MAPA, value } }); }
    // Que cada cámara tenga su vivo anotado en el servidor de video (no abre nada hasta que alguien mira).
    try {
        const { syncLprStream } = await import("@/lib/go2rtc-sync");
        const cams = await prisma.device.findMany({ where: eq.deviceType === "CAMERA" ? { id: eq.id } : { ip: { startsWith: `${eq.ip}#` } } });
        for (const d of cams) await syncLprStream(d as any).catch(() => { });
    } catch { /* se anota al abrir Monitor CCTV */ }
    return { canales, nuevas };
}

/**
 * La grabación de un canal de un equipo por ISUP entre dos instantes (8/12): el equipo la empuja a la escucha de
 * grabación del centro y llega en MPEG-PS. `codec` sale del propio flujo ("" si no se pudo saber).
 */
export async function grabacionPorIsup(nvrId: string, ch: number | string, desdeMs: number, hastaMs: number, senal?: AbortSignal): Promise<{ cuerpo: ReadableStream<Uint8Array>; codec: string; inicioMs: number | null } | { motivo: "sin-grabacion" | "nvr-no-responde"; detalle: string }> {
    try {
        const r = await fetch(`${ISUP}/grabacion/${nvrId}/${ch}?desde=${Math.floor(desdeMs)}&hasta=${Math.floor(hastaMs)}`, { cache: "no-store", signal: senal });
        if (!r.ok || !r.body) { const j: any = await r.json().catch(() => null); return { motivo: "nvr-no-responde", detalle: j?.error || `el servicio de ISUP contestó ${r.status}` }; }
        return { cuerpo: r.body, codec: r.headers.get("x-codec") || "", inicioMs: null };
    } catch (e: any) { return { motivo: "nvr-no-responde", detalle: e?.message || "el servicio de ISUP no contestó" }; }
}
