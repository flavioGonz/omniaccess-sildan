/**
 * Cómo se dice lo que el reproductor está decodificando (4/12, Nico: «la grilla debe decir los datos
 * decodificados, qué resolución, etc.; tanto en grilla como en el canal en vivo»).
 *
 * Son los datos del video TAL COMO SE VE en este equipo —el tamaño de los cuadros que salen del
 * decodificador, los que muestra por segundo, lo que recibe—, no lo que la cámara tiene configurado:
 * si el grabador entrega otra cosa que la cámara, acá se ve lo que entrega.
 */
const num = (n: number, dec = 0) => n.toLocaleString("es-UY", { minimumFractionDigits: dec, maximumFractionDigits: dec });

/** «H.265 · 2560×1440 · 25 fps». Lo que no se sabe no se pone; sin nada, cadena vacía. */
export function decodificadoTxt(d: { codec?: string | null; ancho?: number | null; alto?: number | null; fps?: number | null }): string {
    return [d.codec || null, d.ancho && d.alto ? `${d.ancho}×${d.alto}` : null, d.fps != null ? `${d.fps} fps` : null].filter(Boolean).join(" · ");
}

/** El caudal: «640 kbps», y desde mil, «4,1 Mbps». */
export const caudalTxt = (kbps: number): string => (kbps >= 1000 ? `${num(kbps / 1000, 1)} Mbps` : `${num(Math.round(kbps))} kbps`);

/** El retraso: «850 ms», y desde un segundo, «1,2 s». */
export const retrasoTxt = (ms: number): string => (ms >= 1000 ? `${num(ms / 1000, 1)} s` : `${num(Math.round(ms))} ms`);
