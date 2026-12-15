// Lo que el clic derecho en el mapa tiene cerca (15/12).
//
// El menú del mapa vacío ofrecía sólo «Colocar cámara» y la intrusión: para agregar un poste o una
// caja había que ir a la barra, elegir la herramienta y volver a tocar el mismo lugar. Ahora se agrega
// desde el mismo clic. Pero agregar un poste a 4 m de otro casi siempre es un error (se quería abrir
// el que ya está, y el clic cayó al lado del ícono), y así nacieron los puntos 97–99 que hubo que
// borrar. Por eso el menú primero dice qué hay cerca, y ofrece abrirlo.
import { metrosEntre } from "./infraestructura";

/** Más allá de esto ya no es «el mismo lugar»: dos postes del barrio rara vez están a menos de 20 m. */
export const RADIO_CERCA_M = 20;

export type Cercano = { tipo: "punto" | "caja"; id: string; rotulo: string; metros: number };

export function cercaDe(
    ll: [number, number],
    puntos: { id: string; n: number; lat: number; lng: number }[],
    cajas: { id: string; nombre: string; lat: number | null; lng: number | null }[],
    radio = RADIO_CERCA_M,
): Cercano[] {
    const out: Cercano[] = [];
    for (const p of puntos) {
        const m = metrosEntre(ll, [p.lat, p.lng]);
        if (m <= radio) out.push({ tipo: "punto", id: p.id, rotulo: `Punto #${p.n}`, metros: m });
    }
    // Una caja montada en un poste no tiene posición propia: se la encuentra abriendo el poste.
    for (const c of cajas) {
        if (c.lat == null || c.lng == null) continue;
        const m = metrosEntre(ll, [c.lat, c.lng]);
        if (m <= radio) out.push({ tipo: "caja", id: c.id, rotulo: `Caja ${c.nombre}`, metros: m });
    }
    return out.sort((a, b) => a.metros - b.metros).slice(0, 2);
}

/** «-34.85904, -56.07054»: cinco decimales son ~1 m, más es ruido del clic. */
export const textoCoordenadas = (ll: [number, number]) => `${ll[0].toFixed(5)}, ${ll[1].toFixed(5)}`;
