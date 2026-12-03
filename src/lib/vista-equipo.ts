/**
 * En qué vista de Dispositivos va cada equipo (3/12).
 *
 * La vista no es el tipo guardado. Dos casos lo separan:
 *  · la lectura de OmniVision se guarda como LPR_INTERIOR que mira un acceso (lib/modo-camara),
 *    pero es una cámara LPR de acceso: va con las LPR, que es donde se la busca;
 *  · una cámara catalogada «Sólo video» se guarda como CAMERA con ese modo, y va aparte. Nico:
 *    «necesito catalogar las cámaras correctamente: las que tienen analíticas, de las que sólo
 *    video. Sólo video debe ser un nuevo tipo de dispositivo en áreas». Con el parque heredado
 *    importado de los NVR, «Intrusión» mezclaba las perimetrales con las que nadie analiza.
 *
 * No es un tipo nuevo en la base a propósito: el video en vivo, la grabación, la pared y el mapa
 * preguntan por CAMERA en decenas de lugares, y una cámara que cambiara de tipo al catalogarla
 * habría salido de todos. Lo que cambia es el modo (intrusionModo = "video"), que ya existía.
 *
 * Sólo cuenta el modo ELEGIDO: una cámara sin modo todavía no está catalogada y queda en
 * Intrusión, donde se la ve y se la cataloga.
 */
import { esLprDeAcceso } from "@/lib/modo-camara";

export const VISTA_SOLO_VIDEO = "VIDEO";

type Equipo = { deviceType?: string | null; trackAcceso?: boolean | null; intrusionModo?: string | null };

export const esSoloVideo = (d: Equipo) => d.deviceType === "CAMERA" && d.intrusionModo === "video";

export function vistaDe(d: Equipo): string {
    if (esLprDeAcceso(d)) return "LPR_CAMERA";
    if (esSoloVideo(d)) return VISTA_SOLO_VIDEO;
    return String(d.deviceType);
}

/** Las vistas que muestran cámaras con la tabla de intrusión (modo, grabación, retención). */
export const esVistaDeCamaras = (vista: string) => vista === "CAMERA" || vista === VISTA_SOLO_VIDEO;
