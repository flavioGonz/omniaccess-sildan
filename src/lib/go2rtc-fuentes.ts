/**
 * ¿El «subflujo» y la «alta calidad» de un canal son el mismo flujo de la cámara? (30/11)
 *
 * Una LPR interior se da de alta con un solo RTSP —el principal, que es de donde OmniVision le lee
 * las matrículas— y ese mismo origen va a las dos entradas de go2rtc (`lpr_<id>` y `lpr_<id>_hd`,
 * ver lib/go2rtc-sync). Para go2rtc son dos streams: al abrir la ficha, la alta calidad le abría a
 * la cámara OTRA sesión con los mismos 4 Mbit/s que el seguimiento ya está trayendo.
 *
 * Medido en el lab: 5 de las 6 interiores están así, y 4 llegan por enlaces que pierden paquetes
 * (4–8 % con paquetes de 1400 bytes; las lectoras cableadas, 0 %). En esos enlaces el video llega de
 * a ráfagas, con huecos de 1 a 3 segundos: duplicar lo que viaja es lo último que hace falta.
 *
 * Con esto se sabe cuándo son el mismo, y entonces la ficha y el análisis usan el que ya está
 * abierto. Sin red ni base: recibe lo que contesta go2rtc en /api/streams.
 */
type Productor = { url?: unknown };
type StreamGo2rtc = { producers?: Productor[] | null } | null | undefined;

/** El RTSP de la cámara de un stream, sin lo que go2rtc le agrega después de `#`. Las fuentes `ffmpeg:` (conversiones) no cuentan. */
export function origenDe(s: StreamGo2rtc): string | null {
    for (const p of s?.producers || []) {
        const u = String(p?.url || "");
        if (/^rtsps?:\/\//i.test(u)) return u.split("#")[0].trim().replace(/\/+$/, "");
    }
    return null;
}

/** Los streams (sin el sufijo `_hd`) cuya alta calidad sale del mismo origen que su subflujo. */
export function conMismaFuente(streams: Record<string, StreamGo2rtc> | null | undefined): Set<string> {
    const out = new Set<string>();
    if (!streams) return out;
    for (const nombre of Object.keys(streams)) {
        if (nombre.endsWith("_hd")) continue;
        const a = origenDe(streams[nombre]), b = origenDe(streams[`${nombre}_hd`]);
        if (a && b && a === b) out.add(nombre);
    }
    return out;
}
