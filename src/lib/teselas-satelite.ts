/**
 * Hasta qué acercamiento hay foto de satélite (Esri World Imagery) en un punto.
 *
 * 14/12/2026, SST: el mapa de «Editar cliente» abría sobre Nueva Helvecia en gris con «Map data not yet
 * available». Esri no tiene el nivel 19 fuera de las ciudades grandes y, en vez de un error, entrega una
 * baldosa con ese cartel y un 200: Leaflet no tiene cómo saber que no es la foto. Medido ese día: en
 * Nueva Helvecia hay foto hasta el 18; en Montevideo, hasta el 19.
 *
 * El propio servicio lo informa en `tilemap/<z>/<y>/<x>/1/1` → `{ data: [1|0] }`. Se pregunta del 19 hacia
 * abajo y el mapa estira la última foto que existe en vez de mostrar el cartel.
 */
export const SATELITE_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const TILEMAP = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap";
export const NATIVO_MAX = 19;
/** Más abajo no se busca: a este nivel hay foto en todo el mundo. */
export const NATIVO_MIN = 15;

export function teselaDe(lat: number, lng: number, z: number): { x: number; y: number } {
    const n = 2 ** z;
    const la = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
    return { x: Math.floor(((lng + 180) / 360) * n), y: Math.floor(((1 - Math.asinh(Math.tan(la)) / Math.PI) / 2) * n) };
}

type Pedir = (url: string) => Promise<{ data?: number[] } | null>;
const pedirJson: Pedir = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(6000) }); return r.ok ? r.json() : null; };

const sabido = new Map<string, number>();

/**
 * El nivel más cercano con foto en ese punto. Si no se pudo preguntar devuelve `null`: no se sabe, y el que
 * llama decide (el mapa se queda como estaba).
 */
export async function nativoEn(lat: number, lng: number, pedir: Pedir = pedirJson): Promise<number | null> {
    const t = teselaDe(lat, lng, NATIVO_MAX);
    const clave = `${t.x}/${t.y}`;
    const ya = sabido.get(clave);
    if (ya !== undefined) return ya;
    for (let z = NATIVO_MAX; z > NATIVO_MIN; z--) {
        const { x, y } = teselaDe(lat, lng, z);
        let r: { data?: number[] } | null;
        try { r = await pedir(`${TILEMAP}/${z}/${y}/${x}/1/1`); } catch { return null; }
        if (!r || !Array.isArray(r.data)) return null;
        if (r.data[0] === 1) { sabido.set(clave, z); return z; }
    }
    sabido.set(clave, NATIVO_MIN);
    return NATIVO_MIN;
}
