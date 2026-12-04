/**
 * Por qué no abre el vivo de una cámara (4/12). Sin red ni base: clasifica lo que dijo ffprobe.
 *
 * POR QUÉ EXISTE. El visor reintentaba para siempre (a 1,5 s, 3, 6, 12, 24 y después cada 30 s
 * mientras la cámara estuviera en pantalla) sin saber por qué fallaba. Con una clave mal guardada,
 * cada reintento es un ingreso rechazado desde el servidor, y go2rtc hace dos por pedido (el RTSP y
 * la conversión, que vuelve a abrir el RTSP). Una Hikvision bloquea al que insiste: con la cámara
 * en pantalla, el servidor quedaba bloqueado en ella sin que nadie hiciera nada, y entonces tampoco
 * entraba la clave buena. Medido en el lab con Perimetral 36: go2rtc contesta «wrong user/pass».
 *
 * Insistir sirve cuando lo que falla se arregla solo (la red, un grabador ocupado). Una clave
 * rechazada no se arregla sola: se deja de insistir y se dice.
 */

export type MotivoVivo =
    /** La cámara rechazó la clave guardada. El único motivo que frena los reintentos. */
    | "clave"
    /** El equipo contesta, pero no tiene ese flujo (404): un subflujo apagado, un canal vacío. */
    | "sin-flujo"
    /** El equipo ya tiene tomadas todas sus conexiones de video (453). */
    | "ocupada"
    /** No se llegó al equipo: apagado, sin red, o tardó demasiado. */
    | "sin-conexion"
    /** Falló por otra cosa. */
    | "otro";

/** `null`: el RTSP abrió y trae video; lo que falla está en otro lado, o ya se arregló. */
export type RespuestaMotivo = { motivo: MotivoVivo | null };

/** Cuánto vale lo averiguado. La clave rechazada dura: es justo lo que no hay que volver a probar. */
export const VIGENCIA_MS: Record<MotivoVivo | "ok", number> = { clave: 30 * 60_000, "sin-flujo": 5 * 60_000, ocupada: 60_000, "sin-conexion": 60_000, otro: 60_000, ok: 30_000 };

/**
 * Qué pasó, según la salida de ffprobe (lo que escribió y si se cortó por tiempo).
 * La salida trae la dirección del video con su clave: de acá sale sólo la categoría, nunca el texto.
 */
export function clasificarFfprobe(salida: string, vencio: boolean): MotivoVivo | null {
    const s = String(salida || "");
    if (/\b401\b|Unauthorized|authorization failed/i.test(s)) return "clave";
    if (/\b404\b|Not Found/i.test(s)) return "sin-flujo";
    if (/\b453\b|Not Enough Bandwidth/i.test(s)) return "ocupada";
    if (vencio || /Connection refused|No route to host|timed out|Network is unreachable|Connection reset|Host is unreachable/i.test(s)) return "sin-conexion";
    // Lo que ffprobe contesta cuando abrió: una línea por flujo de video.
    if (/^video\b/m.test(s)) return null;
    return "otro";
}

/** El nombre del stream de go2rtc que pide una dirección de vivo (`…/stream.mp4?src=lpr_abc&video=…`). */
export function streamDeDireccion(src: string): string | null {
    const q = String(src || "").split("?")[1];
    if (!q) return null;
    const n = new URLSearchParams(q).get("src");
    return n && NOMBRE_STREAM.test(n) ? n : null;
}
/** Los nombres que arma la aplicación: `lpr_<id>`, `face_<id>`, con `_hd` o no. Nada con barras ni dos puntos. */
export const NOMBRE_STREAM = /^[\w-]{1,140}$/;
