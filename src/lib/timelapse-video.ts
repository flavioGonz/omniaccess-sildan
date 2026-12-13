// Sólo para el servidor: el archivo de abajo lanza ffmpeg y lee del disco. Lo comparte con timelapse-worker.js.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const base = require("../../lib-timelapse-video.js");

export type OpcionesVideo = {
    titulo: string; duracionSeg: number; horaDesde: string | null; horaHasta: string | null;
    barra: boolean; apertura: boolean; marca: boolean; formato: "original" | "16:9" | "9:16" | "1:1"; calidad: "original" | "1080";
    recorte: { x: number; y: number; w: number; h: number } | null;
    camaras: string[]; disposicion: "recorrido" | "alternado" | "mosaico"; cambioSeg: number;
    audio: { id: string; volumen: number; desdeSeg: number } | null; logoApertura: string | null; logoCierre: string | null;
};
export const limpiarOpcionesVideo = (o: unknown): OpcionesVideo => base.limpiarOpciones(o);
export const enFranjaVideo = (ms: number, o: OpcionesVideo): boolean => base.enFranja(ms, o);
