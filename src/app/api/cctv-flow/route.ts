/**
 * GET /api/cctv-flow — CCTV Flow (6/12, idea de Nico): la topología de los flujos de video.
 *
 * Fuente del dato: go2rtc `/api/streams`, que por cada flujo da el ORIGEN (productor: protocolo,
 * códec, bytes recibidos) y los ESPECTADORES (consumidores: formato, bytes enviados). Es lo que se
 * puede saber hoy con certeza (ver claude/estado-clave-siluetas-rotulos-y-cctv-flow-2026-12-04 §6).
 *
 * Privacidad: NUNCA sale la URL del productor (lleva la clave), ni direcciones IP. Solo el esquema
 * (rtsp/http), el códec, los bytes y las cuentas. Los consumidores entran todos por el proxy del
 * panel, así que go2rtc los ve como el servidor: se agrupan por formato, no se pretende saber "quién"
 * (eso es una etapa posterior: que el panel anote usuario+pantalla al entregar cada video).
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";

type Prod = { url?: string; remote_addr?: string; bytes_recv?: number; medias?: string[]; [k: string]: unknown };
type Cons = { type?: string; remote_addr?: string; user_agent?: string; bytes_send?: number; medias?: string[]; [k: string]: unknown };
type Stream = { producers?: Prod[]; consumers?: Cons[] };

// Códec a partir de las "medias" que informa go2rtc (líneas tipo "video, recvonly, H264").
function codecDe(medias?: string[]): string | null {
    const txt = (medias || []).join(" ");
    const m = txt.match(/\b(H265|HEVC|H264|AVC|MJPEG|JPEG|AV1|VP9|VP8)\b/i);
    if (!m) return null;
    const c = m[1].toUpperCase();
    return c === "HEVC" ? "H265" : c === "AVC" ? "H264" : c;
}
// Clase del espectador (sin IP): navegador, servidor o el propio go2rtc.
function claseConsumidor(c: Cons): string {
    const t = String(c.type || "").toLowerCase();
    const ua = String(c.user_agent || "").toLowerCase();
    if (t.includes("rtsp") || ua.includes("go2rtc")) return "go2rtc";
    if (ua.includes("mozilla") || ua.includes("chrome") || ua.includes("safari")) return "navegador";
    if (!ua) return "servidor";
    return "otro";
}
function esquemaDe(url?: string): string | null {
    const m = String(url || "").match(/^([a-z0-9]+):/i);
    return m ? m[1].toLowerCase() : null;
}

export async function GET() {
    let crudo: Record<string, Stream> | null = null;
    try {
        const r = await fetch(`${GO2RTC}/api/streams`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        if (!r.ok) throw new Error(`go2rtc HTTP ${r.status}`);
        crudo = await r.json();
    } catch (e) {
        return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e), go2rtc: false }, { status: 200 });
    }

    // Nombres de equipos para rotular los flujos.
    const devs = await prisma.device.findMany({ select: { id: true, name: true, deviceType: true } }).catch(() => []);
    const nombre = new Map(devs.map((d) => [d.id, d.name] as const));
    const tipo = new Map(devs.map((d) => [d.id, d.deviceType] as const));

    type FlujoOut = {
        stream: string; deviceId: string | null; canal: number | null; clase: string; nombre: string; calidad: string;
        origen: { conectado: boolean; esquema: string | null; codec: string | null; bytesRecv: number };
        espectadores: { total: number; bytesSend: number; porClase: Record<string, number> };
    };
    const flujos: FlujoOut[] = [];
    let totBytesRecv = 0, totBytesSend = 0, totEspect = 0, activos = 0;

    for (const [name, info] of Object.entries(crudo || {})) {
        const prods = Array.isArray(info?.producers) ? info.producers : [];
        const cons = Array.isArray(info?.consumers) ? info.consumers : [];
        if (!prods.length && !cons.length) continue; // flujo configurado pero en reposo: se omite
        activos++;

        // Identificar el equipo del nombre del stream: lpr_<id>[_hd] (cámara) o nvrch-<nvr>-<ch> (canal de NVR).
        let deviceId: string | null = null, canal: number | null = null, clase = "otro";
        let m = name.match(/^lpr_(.+?)(_hd)?$/);
        if (m) { deviceId = m[1]; clase = "camara"; }
        else if ((m = name.match(/^nvrch-(.+)-(\d+)$/))) { deviceId = m[1]; canal = parseInt(m[2], 10); clase = "nvr-canal"; }
        const hd = /_hd$/.test(name);

        const p0 = prods[0];
        const bytesRecv = prods.reduce((a, p) => a + (Number(p?.bytes_recv) || 0), 0);
        const bytesSend = cons.reduce((a, c) => a + (Number(c?.bytes_send) || 0), 0);
        totBytesRecv += bytesRecv; totBytesSend += bytesSend; totEspect += cons.length;

        const porClase: Record<string, number> = {};
        for (const c of cons) { const k = claseConsumidor(c); porClase[k] = (porClase[k] || 0) + 1; }

        flujos.push({
            stream: name,
            deviceId,
            canal,
            clase: deviceId ? (tipo.get(deviceId) === "NVR" || clase === "nvr-canal" ? "nvr" : "camara") : "otro",
            nombre: deviceId ? (nombre.get(deviceId) || name) : name,
            calidad: hd ? "hd" : "sd",
            origen: {
                conectado: !!p0,
                esquema: esquemaDe(p0?.url),           // rtsp / http — NUNCA la url completa
                codec: codecDe(p0?.medias),
                bytesRecv,
            },
            espectadores: { total: cons.length, bytesSend, porClase },
        });
    }

    // Orden: más espectadores primero, luego por caudal de entrada.
    flujos.sort((a, b) => (b.espectadores.total - a.espectadores.total) || (b.origen.bytesRecv - a.origen.bytesRecv));

    return NextResponse.json({
        ok: true,
        go2rtc: true,
        ts: Date.now(),
        totales: { activos, espectadores: totEspect, bytesRecv: totBytesRecv, bytesSend: totBytesSend, configurados: Object.keys(crudo || {}).length },
        flujos,
    });
}
