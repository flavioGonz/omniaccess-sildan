/**
 * Infraestructura de CCTV del mapa (14/12): la lógica que no necesita base de datos ni navegador,
 * para poder probarla. Ver openspec/changes/mapa-infraestructura-cctv/design.md.
 *
 *  · Los valores válidos de cada tipo viven acá, una sola vez: el servidor valida con ellos y la
 *    interfaz arma sus listas con ellos.
 *  · El recorrido de una cámara hasta la cabecera es un BFS sobre los tramos dibujados. Además, una
 *    cámara y una caja montadas en el MISMO poste se consideran unidas por el poste (montaje): en
 *    el campo van por un patch corto dentro del poste que nadie dibuja, y exigir ese tramo haría
 *    que casi todo recorrido saliera «cortado» sin estarlo.
 */

export const TIPOS_PUNTO = ["poste", "columna"] as const;
export type TipoPunto = (typeof TIPOS_PUNTO)[number];
export const MATERIALES_CAJA = ["metalica", "plastica"] as const;
export type MaterialCaja = (typeof MATERIALES_CAJA)[number];
export const TIPOS_EQUIPO = ["switch", "media_converter", "fuente", "otro"] as const;
export type TipoEquipo = (typeof TIPOS_EQUIPO)[number];
export const TIPOS_ENLACE = ["fibra", "ethernet"] as const;
export type TipoEnlace = (typeof TIPOS_ENLACE)[number];
export const TIPOS_EXTREMO = ["caja", "camara", "punto"] as const;
export type TipoExtremo = (typeof TIPOS_EXTREMO)[number];

export const ROTULO_TIPO_PUNTO: Record<TipoPunto, string> = { poste: "Poste", columna: "Columna" };
export const ROTULO_MATERIAL: Record<MaterialCaja, string> = { metalica: "Metálica", plastica: "Plástica" };
export const ROTULO_EQUIPO: Record<TipoEquipo, string> = { switch: "Switch", media_converter: "Media converter", fuente: "Fuente", otro: "Otro" };
export const ROTULO_ENLACE: Record<TipoEnlace, string> = { fibra: "Fibra", ethernet: "Ethernet" };

/** Lo que el mapa dibujaba fijo antes de que cada cámara tuviera lo suyo. */
export const FOV_POR_DEFECTO = 52;
export const ALCANCE_POR_DEFECTO = 42;
/** Gris para lo que no tiene administración: neutro, para que no se confunda con ninguna. */
export const COLOR_SIN_ADMINISTRACION = "#6b7280";

const esDe = <T extends readonly string[]>(lista: T) => (x: unknown): x is T[number] => typeof x === "string" && (lista as readonly string[]).includes(x);
export const esTipoPunto = esDe(TIPOS_PUNTO);
export const esMaterialCaja = esDe(MATERIALES_CAJA);
export const esTipoEquipo = esDe(TIPOS_EQUIPO);
export const esTipoEnlace = esDe(TIPOS_ENLACE);
export const esTipoExtremo = esDe(TIPOS_EXTREMO);

/** Rumbo entero entre 0 y 359. Null si no es un número. */
export function normalizarRumbo(x: unknown): number | null {
    const n = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
    if (typeof n !== "number" || !Number.isFinite(n)) return null;
    return ((Math.round(n) % 360) + 360) % 360;
}

/** Una coordenada que se puede guardar. */
export function esLatLng(lat: unknown, lng: unknown): boolean {
    return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
        && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/** Vértices de un tramo saneados: pares válidos, a lo sumo 200. Lo inválido se descarta. */
export function sanearVertices(x: unknown): [number, number][] {
    if (!Array.isArray(x)) return [];
    const r: [number, number][] = [];
    for (const v of x) {
        if (Array.isArray(v) && v.length === 2 && esLatLng(v[0], v[1])) r.push([v[0], v[1]]);
        if (r.length >= 200) break;
    }
    return r;
}

const R_TIERRA = 6371008.8;
const rad = (g: number) => (g * Math.PI) / 180;
export function metrosEntre(a: [number, number], b: [number, number]): number {
    const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R_TIERRA * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Largo aproximado de un tramo siguiendo su dibujo: origen, esquinas y destino. */
export function metrosTramo(puntos: [number, number][]): number {
    let m = 0;
    for (let i = 1; i < puntos.length; i++) m += metrosEntre(puntos[i - 1], puntos[i]);
    return m;
}

/** Para emparejar nombres de la planilla con los equipos: sin mayúsculas, acentos ni signos. */
export function normalizarNombre(s: string): string {
    return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// ─── Recorrido ───────────────────────────────────────────────────────────────────────────────

export type Extremo = { tipo: TipoExtremo; id: string };
export type EnlaceGrafo = { id: string; desdeTipo: string; desdeId: string; hastaTipo: string; hastaId: string };
export type Recorrido = {
    /** Llegó a una caja cabecera. */
    llega: boolean;
    /** Tramos a resaltar: el camino más corto si llega; si no, todo lo alcanzable. */
    enlaces: string[];
    /** Nodos alcanzados por el camino resaltado, como "tipo:id". */
    nodos: string[];
    /** Si no llega: el último nodo hasta donde se pudo seguir (para decir «se corta acá»). */
    corteEn: Extremo | null;
};

const clave = (t: string, id: string) => `${t}:${id}`;
const deClave = (k: string): Extremo => { const i = k.indexOf(":"); return { tipo: k.slice(0, i) as TipoExtremo, id: k.slice(i + 1) }; };

/**
 * @param desde la cámara (o caja) de la que se parte
 * @param enlaces los tramos dibujados
 * @param cabeceras ids de las cajas marcadas como cabecera
 * @param montaje qué poste tiene cada cámara y cada caja montada (une todo lo de un mismo poste)
 */
export function recorrido(
    desde: Extremo,
    enlaces: EnlaceGrafo[],
    cabeceras: Iterable<string>,
    montaje: { camaras: Record<string, string>; cajas: Record<string, string | null | undefined> },
): Recorrido {
    const cab = new Set(cabeceras);
    // Lista de adyacencia: nodo → [vecino, id del tramo | null si es por montaje]
    const ady = new Map<string, [string, string | null][]>();
    const unir = (a: string, b: string, e: string | null) => {
        if (!ady.has(a)) ady.set(a, []);
        if (!ady.has(b)) ady.set(b, []);
        ady.get(a)!.push([b, e]); ady.get(b)!.push([a, e]);
    };
    for (const e of enlaces) unir(clave(e.desdeTipo, e.desdeId), clave(e.hastaTipo, e.hastaId), e.id);
    for (const [cam, punto] of Object.entries(montaje.camaras)) if (punto) unir(clave("camara", cam), clave("punto", punto), null);
    for (const [caja, punto] of Object.entries(montaje.cajas)) if (punto) unir(clave("caja", caja), clave("punto", punto), null);

    const inicio = clave(desde.tipo, desde.id);
    const previo = new Map<string, [string, string | null]>();
    const vistos = new Set([inicio]);
    const orden = [inicio];
    let meta: string | null = null;
    for (let i = 0; i < orden.length && !meta; i++) {
        const n = orden[i];
        for (const [v, e] of ady.get(n) || []) {
            if (vistos.has(v)) continue; // también corta los ciclos
            vistos.add(v); previo.set(v, [n, e]); orden.push(v);
            if (v.startsWith("caja:") && cab.has(v.slice(5))) { meta = v; break; }
        }
    }
    if (desde.tipo === "caja" && cab.has(desde.id)) return { llega: true, enlaces: [], nodos: [inicio], corteEn: null };
    if (meta) {
        const nodos: string[] = [], tramos: string[] = [];
        for (let k: string | undefined = meta; k; k = previo.get(k)?.[0]) {
            nodos.unshift(k);
            const e = previo.get(k)?.[1];
            if (e) tramos.unshift(e);
        }
        return { llega: true, enlaces: tramos, nodos, corteEn: null };
    }
    const tramos = new Set<string>();
    for (const [, [, e]] of previo) if (e) tramos.add(e);
    // El corte se informa en la última caja alcanzada; si no se alcanzó ninguna, en el punto de partida.
    const ultimaCaja = [...orden].reverse().find((k) => k.startsWith("caja:"));
    return { llega: false, enlaces: [...tramos], nodos: orden, corteEn: deClave(ultimaCaja || inicio) };
}
