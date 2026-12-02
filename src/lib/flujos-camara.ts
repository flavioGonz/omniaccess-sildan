import { resolveForCamera } from "@/lib/nvr-resolve";
import { REGISTRO } from "@/lib/registro-video";

/**
 * Los FLUJOS de video de una cámara: resolución, cuadros, códec y bitrate del principal y del
 * secundario (2/12, SST. Mauricio: el botón de «ajustar video» en el calibrador y en el cajón de la
 * cámara, «así nos queda todo junto»).
 *
 * Por qué importa acá y no es un detalle: de estos flujos salen el vivo, la grabación, la foto y el
 * clip de cada evento. Un secundario en 704×576 es el que se veía «doble» sobre la foto; un
 * principal a pocos cuadros es el que deja un clip a saltos.
 *
 * Hoy lo sabe hacer con un canal de un grabador Dahua conectado por el registro P2P: se lee y se
 * escribe la tabla `Encode[canal]` del grabador, que es quien se lo aplica a la cámara, y las
 * opciones (qué resoluciones acepta, hasta cuántos cuadros, entre qué bitrates) se le preguntan al
 * equipo. Nada se inventa: lo que no esté en esas opciones no se ofrece.
 */
export type Flujo = { codec: string; ancho: number; alto: number; fps: number; bitrate: number; control: string; activo: boolean };
export type Opciones = { resoluciones: { nombre: string; ancho: number; alto: number }[]; codecs: string[]; fpsMax: number; bitrateMin: number; bitrateMax: number; bitrateSugerido: number | null };
export type Flujos =
    | { ok: true; canal: number; grabador: string; principal: Flujo; secundario: Flujo; opciones: { principal: Opciones; secundario: Opciones } | null }
    | { ok: false; motivo: string };
export type Cambio = Partial<Pick<Flujo, "codec" | "ancho" | "alto" | "fps" | "bitrate" | "control">>;

// Los nombres con que Dahua llama a las resoluciones que no escribe como «ancho x alto» (PAL).
const NOMBRES: Record<string, [number, number]> = {
    "4K": [3840, 2160], "8M": [3840, 2160], "6M": [3072, 2048], "5M": [2592, 1944], "4M": [2688, 1520], "3M": [2048, 1536], "1080P": [1920, 1080], UXGA: [1600, 1200],
    "1_3M": [1280, 960], "720P": [1280, 720], SVGA: [800, 600], D1: [704, 576], VGA: [640, 480], "960H": [960, 576], CIF: [352, 288], QVGA: [320, 240], QCIF: [176, 144], "2CIF": [704, 288], HD1: [352, 576],
};
const medidas = (n: string): [number, number] | null => { const m = /^(\d{2,5})x(\d{2,5})$/i.exec(n); return m ? [Number(m[1]), Number(m[2])] : NOMBRES[n] || null; };
const nombreDe = (ancho: number, alto: number, lista: Opciones["resoluciones"] | null) => lista?.find((r) => r.ancho === ancho && r.alto === alto)?.nombre || `${ancho}x${alto}`;

async function rpc(nvrId: string, method: string, params: any, object?: number): Promise<any> {
    try {
        const r = await fetch(`${REGISTRO}/rpc`, { method: "POST", body: JSON.stringify({ deviceId: nvrId, method, params, object }), cache: "no-store", signal: AbortSignal.timeout(20000) });
        return r.ok ? await r.json() : { result: false, error: { message: r.status === 503 ? "el grabador no está conectado por P2P" : `control ${r.status}` } };
    } catch (e: any) { return { result: false, error: { message: e?.name === "TimeoutError" ? "el grabador no contestó" : "no hay conexión con el servicio de registro" } }; }
}

const flujoDe = (f: any): Flujo => { const v = f?.Video || {}; return { codec: String(v.Compression || ""), ancho: Number(v.Width) || 0, alto: Number(v.Height) || 0, fps: Number(v.FPS) || 0, bitrate: Number(v.BitRate) || 0, control: String(v.BitRateControl || ""), activo: f?.VideoEnable !== false }; };
function opcionesDe(c: any): Opciones | null {
    const v = c?.Video; if (!v) return null;
    const resoluciones = (Array.isArray(v.ResolutionTypes) ? v.ResolutionTypes : []).map((n: string) => { const m = medidas(String(n)); return m ? { nombre: String(n), ancho: m[0], alto: m[1] } : null; }).filter(Boolean) as Opciones["resoluciones"];
    const br = Array.isArray(v.BitRateOptions) ? v.BitRateOptions.map(Number).filter((x: number) => x > 0) : [];
    return { resoluciones, codecs: (Array.isArray(v.CompressionTypes) ? v.CompressionTypes : []).filter((x: string) => /^H\.26[45]$/.test(x)), fpsMax: Number(v.FPSMax) || 25, bitrateMin: br.length ? Math.min(...br) : 64, bitrateMax: br.length ? Math.max(...br) : 8192, bitrateSugerido: Number(v.BitRateSuggested) || null };
}

async function ubicar(deviceId: string): Promise<{ nvrId: string; ch: number; nombre: string } | { motivo: string }> {
    const cam = await resolveForCamera(deviceId).catch(() => null);
    if (!cam) return { motivo: "Esta cámara no está asociada a un canal de un grabador." };
    if (String(cam.nvr.brand).toUpperCase() !== "DAHUA") return { motivo: "Por ahora sólo se ajustan los flujos de canales de un grabador Dahua." };
    if (!cam.nvr.nvrId) return { motivo: "El grabador de esta cámara no está dado de alta como equipo." };
    return { nvrId: cam.nvr.nvrId, ch: cam.ch, nombre: cam.nvr.ip };
}

async function tabla(nvrId: string, ch: number): Promise<{ t: any } | { motivo: string }> {
    const r = await rpc(nvrId, "configManager.getConfig", { name: `Encode[${ch - 1}]` });
    const t = r?.params?.table;
    if (!r?.result || !t?.MainFormat?.[0]?.Video || !t?.ExtraFormat?.[0]?.Video) return { motivo: r?.error?.message ? `No se pudo leer: ${r.error.message}.` : "El grabador no entregó la configuración de video de ese canal." };
    return { t };
}

export async function leerFlujos(deviceId: string, conOpciones = true): Promise<Flujos> {
    const u = await ubicar(deviceId); if ("motivo" in u) return { ok: false, motivo: u.motivo };
    const l = await tabla(u.nvrId, u.ch); if ("motivo" in l) return { ok: false, motivo: l.motivo };
    let opciones: { principal: Opciones; secundario: Opciones } | null = null;
    if (conOpciones) {
        const f = await rpc(u.nvrId, "encode.factory.instance", { channel: u.ch - 1 });
        if (typeof f?.result === "number") {
            const c = await rpc(u.nvrId, "encode.getConfigCaps", { channel: u.ch - 1, config: [l.t], stream: "All" }, f.result);
            void rpc(u.nvrId, "encode.destroy", null, f.result);
            const caps = c?.result ? c.params?.caps?.[0] : null;
            const p = opcionesDe(caps?.MainFormat?.[0]), s = opcionesDe(caps?.ExtraFormat?.[0]);
            if (p && s) opciones = { principal: p, secundario: s };
        }
    }
    return { ok: true, canal: u.ch, grabador: u.nombre, principal: flujoDe(l.t.MainFormat[0]), secundario: flujoDe(l.t.ExtraFormat[0]), opciones };
}

/**
 * Escribe los cambios en el grabador y relee para devolver lo que QUEDÓ (el equipo puede ajustar un
 * valor). Sólo toca lo que se le pasa. Antes de escribir comprueba cada valor contra las opciones
 * que da el propio equipo: lo que no está ahí se rechaza acá, sin mandarlo.
 */
export async function guardarFlujos(deviceId: string, cambios: { principal?: Cambio; secundario?: Cambio }): Promise<Flujos & { error?: string }> {
    const u = await ubicar(deviceId); if ("motivo" in u) return { ok: false, motivo: u.motivo };
    const antes = await leerFlujos(deviceId, true); if (!antes.ok) return antes;
    if (!antes.opciones) return { ok: false, motivo: "El grabador no dijo qué valores acepta ese canal: no se escribe a ciegas." };
    const l = await tabla(u.nvrId, u.ch); if ("motivo" in l) return { ok: false, motivo: l.motivo };
    const t = JSON.parse(JSON.stringify(l.t));
    const aplicar = (formatos: any[], c: Cambio | undefined, op: Opciones, cual: string): string | null => {
        if (!c) return null;
        for (const f of formatos) {
            const v = f?.Video; if (!v) continue;
            if (c.codec != null) { if (!op.codecs.includes(c.codec)) return `${cual}: el códec ${c.codec} no está entre los que acepta la cámara`; v.Compression = c.codec; }
            if (c.ancho != null && c.alto != null) {
                const r = op.resoluciones.find((x) => x.ancho === c.ancho && x.alto === c.alto);
                if (!r) return `${cual}: ${c.ancho}×${c.alto} no está entre las resoluciones que acepta la cámara`;
                v.Width = r.ancho; v.Height = r.alto; if ("CustomResolutionName" in v) v.CustomResolutionName = r.nombre; if ("resolution" in v) v.resolution = `${r.ancho}x${r.alto}`;
            }
            if (c.fps != null) {
                const fps = Math.round(c.fps); if (!(fps >= 1 && fps <= op.fpsMax)) return `${cual}: los cuadros van de 1 a ${op.fpsMax}`;
                // El intervalo entre cuadros clave se mantiene en segundos: si era uno por segundo, sigue siéndolo.
                const seg = v.FPS > 0 && v.GOP > 0 ? v.GOP / v.FPS : 1;
                v.FPS = fps; v.GOP = Math.max(fps, Math.min(150, Math.round(fps * seg)));
            }
            if (c.bitrate != null) { const b = Math.round(c.bitrate); if (!(b >= op.bitrateMin && b <= op.bitrateMax)) return `${cual}: el bitrate va de ${op.bitrateMin} a ${op.bitrateMax} kbps`; v.BitRate = b; }
            if (c.control != null) { if (!["CBR", "VBR"].includes(c.control)) return `${cual}: control de bitrate desconocido`; v.BitRateControl = c.control; }
        }
        return null;
    };
    // El principal tiene tres variantes (grabación normal, por movimiento y por alarma): van iguales, como las deja el propio grabador.
    const error = aplicar(t.MainFormat, cambios.principal, antes.opciones.principal, "Principal") || aplicar([t.ExtraFormat[0]], cambios.secundario, antes.opciones.secundario, "Secundario");
    if (error) return { ...antes, error };
    const r = await rpc(u.nvrId, "configManager.setConfig", { name: `Encode[${u.ch - 1}]`, table: t, options: [] });
    if (!r?.result) return { ...antes, error: `El grabador no aceptó el cambio${r?.error?.message ? `: ${r.error.message}` : ""}.` };
    console.log(`[flujos] ${u.nombre} canal ${u.ch}: ${JSON.stringify(cambios)}`);
    await new Promise((x) => setTimeout(x, 1200));
    const despues = await leerFlujos(deviceId, true);
    return despues.ok ? despues : { ...antes, error: "Se escribió, pero no se pudo releer para confirmar." };
}
