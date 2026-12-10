/**
 * Lo último que pasó todavía no se puede reproducir (10/12).
 *
 * Un NVR graba en memoria y baja a disco de a bloques: lo de los últimos segundos existe pero
 * todavía no se puede pedir. Si se le pide, contesta `400 Bad Request` — lo mismo que contesta
 * cuando a esa hora no grabó. El visor decía «Sin grabación en este horario» sobre una cámara
 * que estaba grabando.
 *
 * Medido en el lab pidiendo tramos que empiezan N segundos atrás:
 *   DS-7616NXI-K2(D) (el de las LPR): falla hasta 105 s, entrega desde 120 s (tres vueltas iguales;
 *                                     en otra corrida entregó a los 90 s — el atraso sube y baja).
 *   DS-7616NI-I2 (tres equipos):      falla a los 30 s, entrega a los 60 s.
 *   DS-7616NI-M2/16P:                 entrega a los 30 s.
 *
 * La pestaña «Grabación» abría en «hace 60 s» y pedía desde 10 s antes: 70 s atrás. En el
 * grabador de las LPR eso fallaba siempre.
 */

/** Dónde se para la grabación cuando se abre sin una hora pedida: detrás del peor atraso medido (120 s), con margen. */
export const RETRASO_GRABADOR_SEG = 150;
/** Un tramo que empieza hace menos de esto y el NVR rechaza: no es «no grabó», es «todavía no lo bajó a disco». */
export const RECIENTE_SEG = 180;
/** Cada cuánto se vuelve a pedir mientras tanto. Espaciado: cada pedido es una conexión al grabador. */
export const REINTENTO_RECIENTE_SEG = 8;

export function esMuyReciente(inicioMs: number, ahora: number = Date.now()): boolean {
    return Number.isFinite(inicioMs) && ahora - inicioMs < RECIENTE_SEG * 1000;
}

/** La hora a la que abre «Grabación» cuando nadie pidió una. */
export function inicioPorDefecto(ahora: number = Date.now()): number {
    return ahora - RETRASO_GRABADOR_SEG * 1000;
}
