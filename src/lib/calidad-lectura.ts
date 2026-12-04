/**
 * Qué tan buena fue una lectura de matrícula, para pintar los disparos del calibrador (4/12, Nico:
 * «de colores, por qué tan buena lectura es, según el tamaño; buscamos mejorar la calibración y ver
 * cómo se está detectando»).
 *
 * Dos señales, y manda la peor:
 *  · la confianza que informó quien leyó (la lectora de la cámara o OmniVision), de 0 a 100;
 *  · el ancho de la chapa en el cuadro, como fracción del ancho de la imagen.
 *
 * LOS CORTES SALEN DE UNA MEDICIÓN, no de una corazonada (lab, 7 días al 4/12: 12.116 lecturas de
 * lectora y 626 de OmniVision, todas con recuadro):
 *  · Confianza. La lectora se amontona arriba (p5 83, p25 95, mediana 97); OmniVision reparte más
 *    (p5 65, p25 79, mediana 90, y no pasa de ahí). Con 85 y 70 la lectora deja 3 % en «justa» y
 *    menos de 1 % en «floja»; OmniVision, 20 % y 14 %.
 *  · Ancho. Por debajo de 2,5 % del cuadro la confianza empieza a caer en los dos motores: la
 *    mediana de la lectora baja 97 → 96 → 94 → 89 al pasar de 2,5 %, 2 % y 1,5 %; la de OmniVision,
 *    90 → 83 → 71. De 2,5 % para arriba no se mueve.
 *
 * LO QUE NO SE MIDIÓ: que una chapa chica se lea MAL. No hay con qué saberlo sin revisar fotos una
 * por una; «¿la chapa era de alguien conocido?» no sirve de vara, porque depende de qué cámara es
 * (dentro de una misma cámara, chicas y grandes dan casi lo mismo). Por eso el grado dice «justa» y
 * no «mala»: es un aviso para calibrar —acercar el zoom, bajar el encuadre—, no un veredicto.
 *
 * Es sólo para MOSTRAR. Ninguna decisión de acceso mira esto.
 */

export type Calidad = "buena" | "justa" | "floja";

/** Confianza (0–100) desde la que una lectura es buena, y desde la que deja de ser floja. */
export const CONF_BUENA = 85, CONF_JUSTA = 70;
/** Ancho de la chapa (fracción del cuadro) desde el que es bueno, y desde el que deja de ser flojo. */
export const ANCHO_BUENO = 0.025, ANCHO_JUSTO = 0.02;

const ORDEN: Record<Calidad, number> = { buena: 0, justa: 1, floja: 2 };
const peor = (a: Calidad, b: Calidad): Calidad => (ORDEN[a] >= ORDEN[b] ? a : b);

export type LecturaMedida = { conf: number | null; w: number };

/**
 * El grado de una lectura y de dónde sale. `porConf` es null cuando quien leyó no informó confianza
 * (pasa con algunas lectoras): ahí decide sólo el tamaño, y no se inventa un número.
 */
export function calidadDeLectura(l: LecturaMedida): { calidad: Calidad; porConf: Calidad | null; porAncho: Calidad } {
    const porConf: Calidad | null = l.conf == null || !Number.isFinite(l.conf) ? null : l.conf >= CONF_BUENA ? "buena" : l.conf >= CONF_JUSTA ? "justa" : "floja";
    const porAncho: Calidad = l.w >= ANCHO_BUENO ? "buena" : l.w >= ANCHO_JUSTO ? "justa" : "floja";
    return { calidad: porConf ? peor(porConf, porAncho) : porAncho, porConf, porAncho };
}

const mediana = (a: number[]): number | null => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export type ResumenLecturas = {
    total: number; buena: number; justa: number; floja: number;
    /** Mediana del ancho de la chapa (fracción del cuadro) y de la confianza informada. Sin lecturas, null. */
    anchoMediano: number | null; confMediana: number | null;
    /** Más de la mitad de las chapas entra por debajo del ancho bueno: el encuadre pide zoom. */
    chicas: boolean;
};

/** El reparto de un grupo de lecturas: cuántas de cada grado y si, en conjunto, las chapas entran chicas. */
export function resumenDeLecturas(ls: LecturaMedida[]): ResumenLecturas {
    const r: ResumenLecturas = { total: ls.length, buena: 0, justa: 0, floja: 0, anchoMediano: null, confMediana: null, chicas: false };
    for (const l of ls) r[calidadDeLectura(l).calidad]++;
    r.anchoMediano = mediana(ls.map((l) => l.w));
    r.confMediana = mediana(ls.map((l) => l.conf).filter((c): c is number => c != null && Number.isFinite(c)));
    r.chicas = r.anchoMediano != null && r.anchoMediano < ANCHO_BUENO;
    return r;
}

/**
 * El radio del punto en píxeles según el ancho de la chapa. La escala va de lo que de verdad se ve
 * (p5 1,7 % y p95 8,1 % en la medición): con una escala más ancha todos los puntos salían mínimos.
 */
export const RADIO_MIN = 3.5, RADIO_MAX = 9;
const ANCHO_ESCALA_MIN = 0.015, ANCHO_ESCALA_MAX = 0.08;
export function radioDePunto(w: number): number {
    const t = Math.max(0, Math.min(1, (w - ANCHO_ESCALA_MIN) / (ANCHO_ESCALA_MAX - ANCHO_ESCALA_MIN)));
    return +(RADIO_MIN + t * (RADIO_MAX - RADIO_MIN)).toFixed(2);
}

/** «2,1 %»: el ancho de la chapa como se muestra. */
export const anchoTxt = (w: number): string => `${(w * 100).toLocaleString("es-UY", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

/** Cómo se dice el tamaño de la chapa en la etiqueta del punto. */
export const TAMANO_TXT: Record<Calidad, string> = { buena: "buen tamaño", justa: "chapa justa", floja: "chapa chica" };
