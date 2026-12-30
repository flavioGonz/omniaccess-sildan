/**
 * Qué cámaras no pueden dar video porque su grabador no está llamando al centro (30/12).
 *
 * Ese día un grabador con 39 cámaras dejó de llamar y la grilla quedó con 39 cuadros «reconectando» para siempre,
 * cada uno pidiendo el video cada pocos segundos y recibiendo un 500: la pantalla no decía qué pasaba y la consola
 * se llenaba de errores. El dato ya existe (el corte abierto del historial, lib-cortes.js): acá sólo se reparte
 * entre las cámaras que cuelgan de ese grabador. No toca la base: se prueba en tests/grabadores-caidos.test.ts.
 */
export type Caido = { grabador: string; desde: string };
type Corte = { deviceId: string; inicio: Date | string };
type Camara = { id: string; ip: string | null };
type Mapa = Record<string, { nvr?: string; nvrId?: string; ch?: number } | undefined>;

/** camId → { grabador, desde } para cada cámara detrás de un equipo con un corte abierto, y para el equipo mismo. */
export function camarasCaidas(abiertos: Corte[], nombres: Map<string, string>, camaras: Camara[], mapa: Mapa): Record<string, Caido> {
    const sale: Record<string, Caido> = {};
    if (!abiertos.length) return sale;
    const caido = new Map<string, Caido>();
    for (const c of abiertos) caido.set(c.deviceId, { grabador: nombres.get(c.deviceId) || "El grabador", desde: new Date(c.inicio).toISOString() });
    for (const cam of camaras) {
        // La cámara suelta que llama sola al centro es su propio «grabador».
        const propio = caido.get(cam.id); if (propio) { sale[cam.id] = propio; continue; }
        const e = cam.ip ? mapa[cam.ip] : undefined; const nvr = e?.nvrId || e?.nvr;
        const del = nvr ? caido.get(nvr) : undefined; if (del) sale[cam.id] = del;
    }
    return sale;
}

/** De la dirección del video (`…?src=lpr_<id>` o `…lpr_<id>_hd…`) al id de la cámara; null si no tiene esa forma. */
export function camaraDeFlujo(src: string): string | null {
    const m = /(?:lpr|face)_([a-z0-9]{10,40})/i.exec(decodeURIComponent(src));
    return m ? m[1] : null;
}
