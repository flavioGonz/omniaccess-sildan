/**
 * El número de inventario de cada equipo (3/12).
 *
 * Nico: «¿viste que cada cámara tiene un número en Hikvision? ¿Podés aplicarle el número de
 * dispositivo, el mismo que exporta?». El «N.º» del exportado era el renglón de la lista: agregar
 * una cámara corría todos los que venían después, y no servía para rotular un equipo ni para
 * buscarlo. Ahora es un dato del equipo —fijo, único y nunca reusado— y es el mismo en la
 * pantalla, en el exportado y en el «N.º de dispositivo» que el equipo tiene en su configuración.
 *
 * Cómo se reparten:
 *  · la primera vez, a todos, por nombre («Cámara 2» antes que «Cámara 10»): es el orden que ya
 *    traía la lista exportada, así que el número que alguien anotó de un exportado anterior sigue
 *    valiendo;
 *  · después, cada equipo nuevo toma el siguiente al más alto, por orden de alta. Un número que
 *    quedó libre porque se borró un equipo no se vuelve a dar: una etiqueta pegada en una cámara
 *    no puede pasar a nombrar otra.
 *
 * Sin base ni red: la asignación de verdad la hace lib/numero-equipo-db.ts con esto.
 */

/** Hikvision guarda el «N.º de dispositivo» en un byte: de 1 a 255. */
export const NUMERO_MIN_EQUIPO = 1;
export const NUMERO_MAX_EQUIPO = 255;
export const cabeEnElEquipo = (n: number | null | undefined): n is number => typeof n === "number" && Number.isInteger(n) && n >= NUMERO_MIN_EQUIPO && n <= NUMERO_MAX_EQUIPO;

type Equipo = { id: string; name: string; numero: number | null; createdAt: Date | string };

const porNombre = (a: Equipo, b: Equipo) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" }) || a.id.localeCompare(b.id);
const porAlta = (a: Equipo, b: Equipo) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || porNombre(a, b);

/** Los números que hay que dar: a quién y cuál. Lo que ya tiene número no se toca. */
export function numerosQueFaltan(equipos: Equipo[]): { id: string; numero: number }[] {
    const sin = equipos.filter((e) => e.numero == null);
    if (!sin.length) return [];
    const usados = equipos.map((e) => e.numero).filter((n): n is number => n != null);
    const primeraVez = !usados.length;
    let siguiente = primeraVez ? 1 : Math.max(...usados) + 1;
    return [...sin].sort(primeraVez ? porNombre : porAlta).map((e) => ({ id: e.id, numero: siguiente++ }));
}

/** «N.º 12», o nada si todavía no tiene. */
export const numeroTxt = (n: number | null | undefined): string => (n == null ? "" : `N.º ${n}`);
