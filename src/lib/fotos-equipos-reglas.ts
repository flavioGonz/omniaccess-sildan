/**
 * La grilla de Dispositivos con la última foto de cada cámara (1/12). Nico: «¿podés darle un tipo
 * de vista más similar a grilla bento, además de la lista? Así puedo ver las imágenes de las
 * cámaras e identificarlas rápido. No video en vivo, sino la última foto. Debe ser súper rápido».
 *
 * Por qué no se le pide la foto a la cámara al abrir la grilla: /api/snapshot va a la cámara en
 * cada pedido (medido el 8/10: 2 s de promedio cada foto), y una grilla de sesenta equipos serían
 * sesenta pedidos a sesenta cámaras cada vez que alguien entra. Acá la foto se guarda en el disco
 * del servidor, achicada, y la grilla la recibe de ahí en milisegundos. Se renueva por detrás, de a
 * pocas, sólo cuando alguien está mirando la grilla y la que hay tiene más de VIGENCIA_MS.
 *
 * Las reglas, sin disco ni red: las usan el servidor, la pantalla y las pruebas.
 */

/** Cuánto vale una foto guardada antes de pedir otra. Es para reconocer la cámara, no para vigilar. */
export const VIGENCIA_MS = 10 * 60_000;
/** Después de un intento que no trajo foto, cuánto se espera para volver a probar con ese equipo. */
export const ESPERA_TRAS_FALLO_MS = 5 * 60_000;
/** «Actualizar» a mano: no más seguido que esto por equipo, aunque se apriete varias veces. */
export const FORZAR_MIN_MS = 60_000;
/** Los anchos que se guardan: el de la baldosa común y el de la grande. */
export const ANCHOS_FOTO = [320, 640] as const;
export type AnchoFoto = (typeof ANCHOS_FOTO)[number];
/** Cuántos equipos entran en un pedido. */
export const TOPE_IDS = 400;
/** Los que no tienen cámara que fotografiar. */
export const SIN_FOTO = new Set(["NVR", "ALARM_HUB", "GPS", "SPEAKER"]);

const ID = /^[\w-]{1,64}$/;
export const esIdDeEquipo = (x: unknown): x is string => typeof x === "string" && ID.test(x);
export function limpiarIds(v: unknown): string[] {
    return Array.isArray(v) ? [...new Set(v.filter(esIdDeEquipo))].slice(0, TOPE_IDS) : [];
}

/** ¿Hay que pedir una foto nueva de este equipo? `t`: cuándo se guardó la que hay (null = ninguna). */
export function debeRenovar(o: { t: number | null; ahora: number; ultimoFallo?: number | null; forzar?: boolean; ultimoPedido?: number | null }): boolean {
    if (o.ultimoFallo && o.ahora - o.ultimoFallo < ESPERA_TRAS_FALLO_MS && !o.forzar) return false;
    if (o.forzar) return !o.ultimoPedido || o.ahora - o.ultimoPedido >= FORZAR_MIN_MS;
    return o.t == null || o.ahora - o.t >= VIGENCIA_MS;
}

/** De cuándo es la foto, dicho corto. `vieja`: pasó tanto que ya no se puede confiar en que sea lo que hay. */
export function edadDeFoto(t: number, ahora: number): { texto: string; vieja: boolean } {
    const s = Math.max(0, Math.round((ahora - t) / 1000));
    const texto = s < 90 ? "recién" : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86_400 ? `hace ${Math.round(s / 3600)} h` : `hace ${Math.round(s / 86_400)} d`;
    return { texto, vieja: s >= 3600 };
}

/**
 * Qué baldosas van grandes (2×2). No es decoración: grande es lo que más se mira —las lectoras de
 * los accesos— y lo que pide atención —un equipo con una alerta abierta—.
 */
export function esBaldosaGrande(d: { deviceType?: string | null; trackAcceso?: boolean | null }, alertas = 0): boolean {
    if (alertas > 0) return true;
    return d.deviceType === "LPR_CAMERA" || (d.deviceType === "LPR_INTERIOR" && !!d.trackAcceso);
}
