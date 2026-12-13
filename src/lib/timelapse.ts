// Las reglas viven en un archivo que también carga el proceso que saca las fotos (timelapse-worker.js): una sola versión.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const base = require("../../lib-timelapse.js");

export type DatosTimelapse = { nombre: string; camaras: string[]; cadaSeg: number; desde: string | null; hasta: string | null; dias: number[]; activo: boolean };
export const INTERVALOS: number[] = base.INTERVALOS;
export const CAMARAS_MAX: number = base.CAMARAS_MAX;
export const BUCKET: string = base.BUCKET;
export const TOPE_GB_DEFECTO: number = base.TOPE_GB_DEFECTO;
export const limpiarTimelapse = (d: unknown): { ok: true; datos: DatosTimelapse } | { ok: false; error: string } => base.limpiar(d);
export const proximoInstante = (t: Pick<DatosTimelapse, "cadaSeg" | "desde" | "hasta" | "dias" | "activo">, ms?: number): number | null => base.proximoInstante(t, ms);
export const fotosPorDia = (t: Pick<DatosTimelapse, "cadaSeg" | "desde" | "hasta">): number => base.fotosPorDia(t);
export const fechaDelSitio = (ms: number): string => base.enZona(ms).fecha;
/** «cada 5 min», «cada hora»… */
export const rotuloIntervalo = (seg: number) => (seg < 3600 ? `cada ${Math.round(seg / 60)} min` : seg === 3600 ? "cada hora" : `cada ${Math.round(seg / 360) / 10} h`);
export const ZONA_SITIO: string = base.ZONA;
