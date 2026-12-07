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

// Forma real de go2rtc (medido en el lab 6/12): el productor trae protocol/medias/bytes_recv y el
// códec en receivers[].codec.codec_name. El consumidor NO expone bytes (solo user_agent/protocol):
// por eso el caudal se mide del INGRESO (productor), no de la salida.
type Codec = { codec_name?: string; codec_type?: string };
type Prod = { url?: string; protocol?: string; format_name?: string; remote_addr?: string; bytes_recv?: number; medias?: string[]; receivers?: { codec?: Codec }[]; [k: string]: unknown };
type Cons = { protocol?: string; format_name?: string; remote_addr?: string; user_agent?: string; medias?: string[]; [k: string]: unknown };
type Stream = { producers?: Prod[]; consumers?: Cons[] };

// Códec: primero del receiver (lo que de verdad decodifica), si no de las "medias".
function codecDe(p?: Prod): string | null {
    const rc = p?.receivers?.[0]?.codec?.codec_name;
    const txt = rc || (p?.medias || []).join(" ");
    const m = String(txt).match(/\b(H265|HEVC|H264|AVC|MJPEG|JPEG|AV1|VP9|VP8|AAC|PCMA|PCMU)\b/i);
    if (!m) return null;
    const c = m[1].toUpperCase();
    return c === "HEVC" ? "H265" : c === "AVC" ? "H264" : c;
}
// Clase del espectador (sin IP): navegador, servidor (el propio panel, user_agent "node") o go2rtc.
function claseConsumidor(c: Cons): string {
    const ua = String(c.user_agent || "").toLowerCase();
    const proto = String(c.protocol || "").toLowerCase();
    if (ua.includes("go2rtc") || proto.includes("rtsp")) return "go2rtc";
    if (ua.includes("mozilla") || ua.includes("chrome") || ua.includes("safari") || ua.includes("edg") || ua.includes("firefox")) return "navegador";
    return "servidor"; // user_agent "node" o vacío: el panel sirviendo cuadros/diagnóstico
}
// Esquema del productor: protocol ("rtsp+tcp" → "rtsp") o format_name. NUNCA la url (lleva la clave).
function esquemaDe(p?: Prod): string | null {
    const s = p?.protocol || p?.format_name;
    return s ? String(s).split("+")[0].toLowerCase() : null;
}
// ¿El flujo está realmente activo? Un stream solo configurado trae el productor con url y nada más.
function activo(prods: Prod[], cons: Cons[]): boolean {
    return cons.length > 0 || prods.some((p) => p.bytes_recv != null || (Array.isArray(p.medias) && p.medias.length > 0) || !!p.remote_addr);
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
        espectadores: { total: number; navegadores: number; internos: number; porClase: Record<string, number> };
    };
    const flujos: FlujoOut[] = [];
    let totBytesRecv = 0, totEspect = 0, totInternos = 0, activos = 0;

    for (const [name, info] of Object.entries(crudo || {})) {
        const prods = Array.isArray(info?.producers) ? info.producers : [];
        const cons = Array.isArray(info?.consumers) ? info.consumers : [];
        if (!activo(prods, cons)) continue; // configurado pero en reposo (productor con solo url): se omite
        activos++;

        // Identificar el equipo del nombre del stream: lpr_<id>[_hd] (cámara) o nvrch-<nvr>-<ch> (canal de NVR).
        let deviceId: string | null = null, canal: number | null = null, clase = "otro";
        let m = name.match(/^lpr_(.+?)(_hd)?$/);
        if (m) { deviceId = m[1]; clase = "camara"; }
        else if ((m = name.match(/^nvrch-(.+)-(\d+)$/))) { deviceId = m[1]; canal = parseInt(m[2], 10); clase = "nvr-canal"; }
        const hd = /_hd$/.test(name);

        const p0 = prods[0];
        const bytesRecv = prods.reduce((a, p) => a + (Number(p?.bytes_recv) || 0), 0);

        const porClase: Record<string, number> = {};
        for (const c of cons) { const k = claseConsumidor(c); porClase[k] = (porClase[k] || 0) + 1; }
        // ESPECTADORES de verdad = navegadores (gente). El resto (user_agent "node", go2rtc) es el propio
        // servidor pidiendo cuadros (snapshots, analíticas) y relays de go2rtc: NO es gente. Con el barrio
        // caído esos pedidos quedan colgados y se acumulan en go2rtc, inflando el número (7/12, Nico).
        const navegadores = porClase.navegador || 0;
        const internos = cons.length - navegadores;
        totBytesRecv += bytesRecv; totEspect += navegadores; totInternos += internos;

        flujos.push({
            stream: name,
            deviceId,
            canal,
            clase: deviceId ? (tipo.get(deviceId) === "NVR" || clase === "nvr-canal" ? "nvr" : "camara") : "otro",
            nombre: deviceId ? (nombre.get(deviceId) || name) : name,
            calidad: hd ? "hd" : "sd",
            origen: {
                conectado: prods.some((p) => p.bytes_recv != null || !!p.remote_addr),
                esquema: esquemaDe(p0),                 // rtsp / http — NUNCA la url completa
                codec: codecDe(p0),
                bytesRecv,
            },
            espectadores: { total: cons.length, navegadores, internos, porClase },
        });
    }

    // Orden: más espectadores reales primero, luego por caudal, luego por procesos internos.
    flujos.sort((a, b) => (b.espectadores.navegadores - a.espectadores.navegadores) || (b.origen.bytesRecv - a.origen.bytesRecv) || (b.espectadores.internos - a.espectadores.internos));

    return NextResponse.json({
        ok: true,
        go2rtc: true,
        ts: Date.now(),
        totales: { activos, espectadores: totEspect, internos: totInternos, bytesRecv: totBytesRecv, configurados: Object.keys(crudo || {}).length },
        flujos,
    });
}
