/**
 * A qué ritmo llega un MP4 en vivo: de cada fragmento, qué hora del video trae y cuándo llegó.
 *
 * Para qué (4/12, Nico, con una captura de dos ciclistas y sus siluetas varios metros delante: «las
 * siluetas van adelantadas que el evento»). La sincronía de las siluetas (lib/siluetas-sincronia)
 * supone que el primer cuadro del video es del presente cuando llega. No siempre: un grabador o una
 * cámara, al abrirle una sesión, puede mandar de un saque todo lo que tiene guardado desde su último
 * cuadro completo, y recién después seguir al ritmo real. El navegador reproduce desde ese primer
 * cuadro, que ya era viejo, y queda atrasado para siempre lo que duraba ese saque, sin que nada lo
 * note: no le sobra colchón ni se detiene.
 *
 * Eso sí se puede medir desde afuera: si en el primer medio segundo llegan tres segundos de video,
 * el primer cuadro tenía dos y medio de viejo. Es lo que dice `adelantoDeArranque`.
 *
 * Sin pantalla ni red: lo usan la sonda del vivo, un script de medición y las pruebas.
 */

export type MuestraMp4 = { /** Hora del fragmento dentro del video, en segundos. */ v: number; /** Cuándo llegó (ms, del reloj que se le pase). */ a: number };

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const nombre = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

/** Busca una caja por nombre dentro de otra (sus hijas, y las hijas de las que son contenedores). */
function buscar(b: Uint8Array, desde: number, hasta: number, cual: string, contenedores: string[]): number {
    let i = desde;
    while (i + 8 <= hasta) {
        const tam = u32(b, i), n = nombre(b, i + 4);
        if (tam < 8 || i + tam > hasta) return -1;
        if (n === cual) return i;
        if (contenedores.includes(n)) { const r = buscar(b, i + 8, i + tam, cual, contenedores); if (r >= 0) return r; }
        i += tam;
    }
    return -1;
}

/**
 * Lee el MP4 a medida que llega. `llego(trozo, ahora)` devuelve las muestras nuevas: una por cada
 * fragmento (`moof`) que quedó completo. La escala de tiempo sale del `moov` (la de la primera pista,
 * que en un canal de cámara es el video); sin ella no hay muestras.
 */
export function lectorDeRitmoMp4() {
    let resto = new Uint8Array(0), escala = 0, roto = false;
    /** Bytes de un `mdat` que todavía no llegaron: se descartan sin mirar (es el video; acá sólo importan las horas). */
    let saltar = 0;
    return {
        llego(trozo: Uint8Array, ahora: number): MuestraMp4[] {
            if (roto) return [];
            if (saltar > 0) { const n = Math.min(saltar, trozo.length); saltar -= n; trozo = trozo.subarray(n); if (!trozo.length) return []; }
            const b = new Uint8Array(resto.length + trozo.length); b.set(resto); b.set(trozo, resto.length);
            const out: MuestraMp4[] = [];
            let i = 0;
            while (i + 8 <= b.length) {
                const tam = u32(b, i), n = nombre(b, i + 4);
                // Tamaño 0 o 1 («hasta el final», o de 64 bits): no es lo que manda go2rtc. Se deja de leer.
                if (tam < 8) { roto = true; break; }
                if (i + tam > b.length) {
                    if (n !== "mdat") break;                       // una caja de las que se leen, a medio llegar: se espera
                    saltar = i + tam - b.length; i = b.length; break;
                }
                if (n === "moov" && !escala) {
                    const m = buscar(b, i + 8, i + tam, "mdhd", ["trak", "mdia"]);
                    // mdhd: versión (1) + banderas (3), creación y modificación (4+4, u 8+8 en la versión 1), y la escala.
                    if (m >= 0) escala = u32(b, m + 8 + 4 + (b[m + 8] === 1 ? 16 : 8));
                } else if (n === "moof" && escala) {
                    const t = buscar(b, i + 8, i + tam, "tfdt", ["traf"]);
                    if (t >= 0) out.push({ v: (b[t + 8] === 1 ? u32(b, t + 12) * 4294967296 + u32(b, t + 16) : u32(b, t + 12)) / escala, a: ahora });
                }
                i += tam;
            }
            resto = b.slice(i);
            return out;
        },
    };
}

/**
 * Cuánto de viejo tenía el primer cuadro cuando llegó, en ms: el mayor adelanto del video sobre el
 * reloj entre las muestras. La demora de la red sólo puede atrasar una llegada (bajar el número), así
 * que el mayor es el que menos demora tuvo. Con menos de dos muestras no se sabe: null.
 */
export function adelantoDeArranque(muestras: MuestraMp4[]): number | null {
    if (muestras.length < 2) return null;
    const m0 = muestras[0];
    let mayor = 0;
    for (const m of muestras) { const d = (m.v - m0.v) * 1000 - (m.a - m0.a); if (d > mayor) mayor = d; }
    return Math.round(mayor);
}
