/**
 * GET /api/cctv-flow — CCTV Flow (6/12, idea de Nico): qué flujos de video están abiertos, con qué
 * calidad y quién los mira.
 *
 * Fuente del dato: go2rtc `/api/streams`, que por cada flujo da el ORIGEN (productor: protocolo,
 * códec, bytes recibidos y el SDP de la cámara) y los ESPECTADORES (consumidores).
 *
 *  · LA CALIDAD sale del SDP (lib/calidad-video): códec, perfil, nivel, resolución, cuadros por
 *    segundo, bitrate configurado y audio. No se le pregunta nada a la cámara.
 *  · QUIÉN MIRA sale de la etiqueta que el middleware le pone a cada pedido de vivo
 *    (lib/vivo-etiqueta): usuario, rol, pantalla y dirección de quien mira.
 *
 * Privacidad: NUNCA sale la URL del productor (lleva la clave) ni la dirección de la cámara. Sí
 * sale la dirección de quien mira: es justamente el dato («¿desde dónde están viendo esta cámara?»),
 * y por eso esta ruta pide su permiso (`flujos`), no sólo una sesión.
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, permisoDeRuta } from "@/lib/permisos";
import { calidadDeSdp, nombreDeResolucion, type CalidadVideo } from "@/lib/calidad-video";
import { leerUa, navegadorDe, type TipoEspectador } from "@/lib/vivo-etiqueta";
import { estadoPortero } from "@/lib/go2rtc-cuadros";

export const dynamic = "force-dynamic";

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";

// Forma real de go2rtc (medido en el lab 6/12): el productor trae protocol/medias/bytes_recv y el
// códec en receivers[].codec.codec_name. El consumidor NO expone bytes (solo user_agent/protocol):
// por eso el caudal se mide del INGRESO (productor), no de la salida.
type Codec = { codec_name?: string; codec_type?: string };
type Prod = { url?: string; protocol?: string; format_name?: string; remote_addr?: string; bytes_recv?: number; sdp?: string; medias?: string[]; receivers?: { codec?: Codec }[]; [k: string]: unknown };
type Cons = { id?: number; protocol?: string; format_name?: string; remote_addr?: string; user_agent?: string; medias?: string[]; senders?: { codec?: Codec; bytes?: number }[]; [k: string]: unknown };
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
    // Con etiqueta entró por el panel: es alguien mirando, sea un navegador o un reproductor.
    if (leerUa(c.user_agent)) return "navegador";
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

const nombreCodec = (c?: string | null): string | null => {
    const m = String(c || "").toUpperCase();
    return m === "HEVC" || m === "H265" ? "H265" : m === "AVC" || m === "H264" ? "H264" : m === "JPEG" || m === "MJPEG" ? "MJPEG" : m || null;
};
/** El productor que convierte (ffmpeg): el segundo origen de cada stream, que pasa H.265 a H.264 por CPU. */
const esConversor = (p: Prod) => /^(ffmpeg|exec):/i.test(String(p.url || ""));
const abierto = (p: Prod) => p.bytes_recv != null || !!p.remote_addr || (Array.isArray(p.medias) && p.medias.length > 0);

/** El nombre de la pantalla desde la que alguien mira: el de su sección del panel, o lo que sea esa página. */
function nombreDePantalla(ruta: string | null): string | null {
    if (!ruta) return null;
    const p = permisoDeRuta(ruta);
    if (p) return p.nombreSeccion;
    if (ruta.startsWith("/pwa")) return "App de la garita";
    if (ruta.startsWith("/guard")) return "Consola del guardia";
    if (ruta.startsWith("/residente")) return "App del residente";
    if (ruta === "/admin" || ruta === "/") return "Inicio";
    return ruta;
}

type Quien = {
    /** El id del consumidor en go2rtc: para medir cuánto recibe entre un refresco y el siguiente. */
    id: number | null; tipo: TipoEspectador | "sin-dato";
    usuario: string | null; rol: string | null; pantalla: string | null; pantallaNombre: string | null;
    ip: string | null; navegador: string | null;
    /** Cómo le llega: MP4 o HLS, y en qué códec (si no es el de la cámara, el servidor lo está convirtiendo). */
    formato: string | null; codec: string | null; bytes: number;
};
function quienDe(c: Cons): Quien {
    const e = leerUa(c.user_agent);
    const f = String(c.format_name || "").toLowerCase();
    return {
        id: typeof c.id === "number" ? c.id : null,
        tipo: e ? e.tipo : "sin-dato",
        usuario: e?.usuario ?? null, rol: e?.rol ?? null,
        pantalla: e?.pantalla ?? null, pantallaNombre: nombreDePantalla(e?.pantalla ?? null),
        ip: e?.ip ?? null, navegador: navegadorDe(c.user_agent),
        formato: f.includes("mp4") ? "MP4" : f.includes("hls") || f.includes("mpegts") ? "HLS" : f ? f.toUpperCase() : null,
        codec: nombreCodec(c.senders?.find((x) => x.codec?.codec_type === "video")?.codec?.codec_name),
        bytes: (c.senders || []).reduce((a, x) => a + (Number(x.bytes) || 0), 0),
    };
}

export async function GET() {
    const s = await getSession().catch(() => null);
    if (!s) return NextResponse.json({ ok: false, error: "Hace falta iniciar sesión." }, { status: 401 });
    if (!permisosDeSesion(s as Parameters<typeof permisosDeSesion>[0]).includes("flujos")) return NextResponse.json({ ok: false, error: "Tu rol no tiene permiso para ver CCTV Flow." }, { status: 403 });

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
        origen: { conectado: boolean; esquema: string | null; transporte: string | null; codec: string | null; bytesRecv: number; convierte: boolean };
        video: CalidadVideo & { resolucion: string | null };
        espectadores: { total: number; navegadores: number; internos: number; porClase: Record<string, number>; quienes: Quien[] };
    };
    const flujos: FlujoOut[] = [];
    let totBytesRecv = 0, totEspect = 0, totInternos = 0, activos = 0, convirtiendo = 0;
    const personas = new Set<string>();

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

        // El origen es la cámara (el primer productor que no convierte); el conversor es otra cosa.
        const pCam = prods.find((p) => !esConversor(p) && abierto(p)) || prods.find((p) => !esConversor(p)) || prods[0];
        const convierte = prods.some((p) => esConversor(p) && abierto(p));
        if (convierte) convirtiendo++;
        // Lo que entra de la cámara. El conversor se alimenta del mismo flujo: sumarlo lo contaría dos veces.
        const bytesRecv = prods.filter((p) => !esConversor(p)).reduce((a, p) => a + (Number(p?.bytes_recv) || 0), 0);
        const video = calidadDeSdp(pCam?.sdp);
        if (!video.codec) video.codec = codecDe(pCam);

        const porClase: Record<string, number> = {};
        const quienes: Quien[] = [];
        for (const c of cons) {
            const k = claseConsumidor(c); porClase[k] = (porClase[k] || 0) + 1;
            if (k === "navegador") { const q = quienDe(c); quienes.push(q); personas.add(q.usuario ? `u:${q.usuario}` : `ip:${q.ip || q.id}`); }
        }
        // ESPECTADORES de verdad = navegadores (gente). El resto (user_agent "node", go2rtc) es el propio
        // servidor pidiendo cuadros (snapshots, analíticas) y relays de go2rtc: NO es gente. Con el barrio
        // caído esos pedidos quedan colgados y se acumulan en go2rtc, inflando el número (7/12, Nico).
        const navegadores = porClase.navegador || 0;
        const internos = cons.length - navegadores;
        totBytesRecv += bytesRecv; totEspect += navegadores; totInternos += internos;

        const proto = String(pCam?.protocol || "");
        flujos.push({
            stream: name,
            deviceId,
            canal,
            clase: deviceId ? (tipo.get(deviceId) === "NVR" || clase === "nvr-canal" ? "nvr" : "camara") : "otro",
            nombre: deviceId ? (nombre.get(deviceId) || name) : name,
            calidad: hd ? "hd" : "sd",
            origen: {
                conectado: prods.some((p) => p.bytes_recv != null || !!p.remote_addr),
                esquema: esquemaDe(pCam),                 // rtsp / http — NUNCA la url completa
                transporte: /\+(tcp|udp)\b/i.test(proto) ? proto.split("+")[1].toUpperCase() : null,
                codec: video.codec,
                bytesRecv,
                convierte,
            },
            video: { ...video, resolucion: nombreDeResolucion(video.ancho, video.alto) },
            espectadores: { total: cons.length, navegadores, internos, porClase, quienes },
        });
    }

    // Orden: más espectadores reales primero, luego por caudal, luego por procesos internos.
    flujos.sort((a, b) => (b.espectadores.navegadores - a.espectadores.navegadores) || (b.origen.bytesRecv - a.origen.bytesRecv) || (b.espectadores.internos - a.espectadores.internos));

    return NextResponse.json({
        ok: true,
        go2rtc: true,
        ts: Date.now(),
        totales: { activos, espectadores: totEspect, personas: personas.size, internos: totInternos, bytesRecv: totBytesRecv, configurados: Object.keys(crudo || {}).length, convirtiendo },
        // Cómo viene el portero de cuadros de este servidor (lib/go2rtc-cuadros): cuántos streams tiene frenados por no contestar.
        portero: estadoPortero(),
        flujos,
    });
}
