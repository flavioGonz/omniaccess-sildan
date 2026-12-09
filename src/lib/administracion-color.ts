/**
 * El color de cada administración (9/12).
 *
 * Pedido de Nico: «debo poder asociar garitas a una administración, diferenciarla por colores,
 * tener claro qué color es qué administración. En este barrio las administraciones manejan
 * independiente sus gestiones (CCTV, etc.)».
 *
 * Lo que se decidió, y por qué:
 *
 *  · EL COLOR ES DE LA ADMINISTRACIÓN, NO DE SU LUGAR EN LA LISTA. Se guarda en su fila. Si saliera
 *    del orden, subir una en la lista le cambiaría el color a todas y el guardia que aprendió
 *    «la 7ª es la naranja» quedaría mirando otra.
 *
 *  · SE ELIGE DE UNA LISTA CERRADA, no de un selector libre. Ocho colores medidos entre sí: el par
 *    que más se parece se distingue con cualquiera de los tres daltonismos (diferencia de 11,6 en
 *    OKLab×100; el piso sano es 8) y con vista normal (más de 15). Con un selector libre alguien
 *    elige dos verdes y el mapa deja de decir nada. No hay rojo ni ámbar puros: en este mapa son la
 *    alarma y el aviso.
 *
 *  · EL COLOR NUNCA VA SOLO. Donde se pinta una garita va también la sigla de su administración, y
 *    el mapa tiene la referencia. Un color sin nombre obliga a acordarse.
 *
 *  · SIN ADMINISTRACIÓN ES GRIS, que no es ningún color de la lista: «no se dijo» no puede
 *    confundirse con «es de la 3ª».
 */
export type ColorAdministracion = { hex: string; nombre: string };

/** En orden de uso: la primera administración sin color recibe el primero libre. */
export const PALETA_ADMINISTRACION: ColorAdministracion[] = [
    { hex: "#3b82f6", nombre: "Azul" },
    { hex: "#f97316", nombre: "Naranja" },
    { hex: "#bef264", nombre: "Lima" },
    { hex: "#1e3a8a", nombre: "Marino" },
    { hex: "#d6b98c", nombre: "Arena" },
    { hex: "#7dd3fc", nombre: "Celeste" },
    { hex: "#c2410c", nombre: "Teja" },
    { hex: "#451a03", nombre: "Café" },
];
export const COLOR_SIN_ADMINISTRACION = "#71717a";

export const esColorDePaleta = (x: unknown): x is string =>
    typeof x === "string" && PALETA_ADMINISTRACION.some((c) => c.hex === x.toLowerCase());

/** El primer color que nadie usa. Con más administraciones que colores se repite desde el principio (y la sigla desempata). */
export function colorLibre(usados: readonly (string | null | undefined)[]): string {
    const tomados = new Set(usados.filter(Boolean).map((c) => String(c).toLowerCase()));
    return (PALETA_ADMINISTRACION.find((c) => !tomados.has(c.hex)) || PALETA_ADMINISTRACION[usados.length % PALETA_ADMINISTRACION.length]).hex;
}

/**
 * El color con el que se dibuja una administración. `indice` (su lugar en la lista) sólo se usa
 * si su fila todavía no tiene color guardado: nunca debería pasar después de la migración, pero un
 * mapa sin color sería peor que uno con el color provisorio.
 */
export const colorDeAdministracion = (a: { color?: string | null } | null | undefined, indice = 0): string =>
    !a ? COLOR_SIN_ADMINISTRACION : esColorDePaleta(a.color) ? a.color.toLowerCase() : PALETA_ADMINISTRACION[((indice % 8) + 8) % 8].hex;

const canal = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminancia = (hex: string) => {
    const n = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1];
    if (!n) return 0;
    return 0.2126 * canal(parseInt(n.slice(0, 2), 16)) + 0.7152 * canal(parseInt(n.slice(2, 4), 16)) + 0.0722 * canal(parseInt(n.slice(4, 6), 16));
};
export const contraste = (a: string, b: string) => { const x = luminancia(a), y = luminancia(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

export const TINTA_CLARA = "#ffffff", TINTA_OSCURA = "#0b1220";
/** Con qué se escribe ENCIMA de un color: blanco o casi negro, lo que más contraste dé. */
export const tintaSobre = (hex: string) => (contraste(hex, TINTA_CLARA) >= contraste(hex, TINTA_OSCURA) ? TINTA_CLARA : TINTA_OSCURA);

/** Lo que el mapa necesita saber de una administración. */
export type AdministracionDelMapa = { id: string; nombre: string; sigla: string; color: string };
