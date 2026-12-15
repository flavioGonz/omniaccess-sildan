/**
 * De dónde le llega la red a un poste o a una caja (15/12).
 *
 * Nico: «debe indicar punto de conexión, es decir quién alimenta este poste». Los tramos ya están
 * dibujados en el mapa; lo que faltaba era leerlos desde el poste: qué tramos salen de él, hacia
 * dónde, y cuál es el que lo une con la cabecera (el que lo «alimenta»).
 *
 *  · Un poste es un GRUPO: el poste, sus cámaras y sus cajas. Un tramo que va de la cámara 41 a la
 *    caja C-07 del mismo poste es un patch interno, no una conexión con afuera, y no se lista.
 *  · El que alimenta es el primer tramo del camino más corto a una caja cabecera (el mismo BFS que
 *    «Ver recorrido»). Si no hay camino, no se inventa: se dice que no llega.
 */
import { metrosTramo, recorrido, type Extremo, type TipoExtremo } from "./infraestructura";

type LL = [number, number];
export type DatosConexion = {
    puntos: { id: string; n: number; tipo: string; lat: number; lng: number }[];
    camaras: { id: string; numero: number; puntoId: string }[];
    cajas: { id: string; nombre: string; puntoId: string | null; lat: number | null; lng: number | null; cabecera: boolean }[];
    enlaces: { id: string; tipo: string; desdeTipo: string; desdeId: string; hastaTipo: string; hastaId: string; vertices: LL[] }[];
};

export type TramoDeConexion = {
    enlaceId: string; tipo: string;
    /** El extremo que queda fuera del grupo: hacia dónde va. */
    otro: Extremo & { rotulo: string };
    /** El extremo propio, cuando no es el poste mismo («Cámara 41», «Caja C-07»). */
    propio: string | null;
    metros: number | null;
    /** Es el tramo por el que llega la red desde la cabecera. */
    alimenta: boolean;
};
export type Conexion = {
    tramos: TramoDeConexion[];
    /** Camino a la cabecera: null si no llega. */
    cabecera: { nombre: string; tramos: number; metros: number | null } | null;
};

const ROT: Record<string, string> = { poste: "Poste", columna: "Columna" };

export function rotuloDe(d: DatosConexion, tipo: string, id: string): string {
    if (tipo === "punto") { const p = d.puntos.find((x) => x.id === id); return p ? `${ROT[p.tipo] || "Punto"} #${p.n}` : "Punto borrado"; }
    if (tipo === "camara") {
        const c = d.camaras.find((x) => x.id === id); if (!c) return "Cámara borrada";
        const p = d.puntos.find((x) => x.id === c.puntoId);
        return `Cámara ${c.numero}${p ? ` (#${p.n})` : ""}`;
    }
    const k = d.cajas.find((x) => x.id === id);
    return k ? `Caja ${k.nombre}` : "Caja borrada";
}

export function posicion(d: DatosConexion, tipo: string, id: string): LL | null {
    if (tipo === "punto") { const p = d.puntos.find((x) => x.id === id); return p ? [p.lat, p.lng] : null; }
    if (tipo === "camara") { const c = d.camaras.find((x) => x.id === id); return c ? posicion(d, "punto", c.puntoId) : null; }
    const k = d.cajas.find((x) => x.id === id);
    if (!k) return null;
    if (k.lat != null && k.lng != null) return [k.lat, k.lng];
    return k.puntoId ? posicion(d, "punto", k.puntoId) : null;
}

const k = (t: string, id: string) => `${t}:${id}`;

export function conexionDe(d: DatosConexion, de: { tipo: "punto" | "caja"; id: string }): Conexion {
    const grupo = new Set<string>([k(de.tipo, de.id)]);
    if (de.tipo === "punto") {
        for (const c of d.camaras) if (c.puntoId === de.id) grupo.add(k("camara", c.id));
        for (const c of d.cajas) if (c.puntoId === de.id) grupo.add(k("caja", c.id));
    }
    const r = recorrido({ tipo: de.tipo as TipoExtremo, id: de.id }, d.enlaces, d.cajas.filter((c) => c.cabecera).map((c) => c.id), {
        camaras: Object.fromEntries(d.camaras.map((c) => [c.id, c.puntoId])),
        cajas: Object.fromEntries(d.cajas.map((c) => [c.id, c.puntoId])),
    });
    const llegaPor = r.llega ? r.enlaces[0] ?? null : null;
    const largo = (e: DatosConexion["enlaces"][number]) => {
        const a = posicion(d, e.desdeTipo, e.desdeId), b = posicion(d, e.hastaTipo, e.hastaId);
        return a && b ? metrosTramo([a, ...e.vertices, b]) : null;
    };

    const tramos: TramoDeConexion[] = [];
    for (const e of d.enlaces) {
        const aDentro = grupo.has(k(e.desdeTipo, e.desdeId)), bDentro = grupo.has(k(e.hastaTipo, e.hastaId));
        if (aDentro === bDentro) continue; // ajeno, o interno del poste
        const [propioT, propioId, otroT, otroId] = aDentro ? [e.desdeTipo, e.desdeId, e.hastaTipo, e.hastaId] : [e.hastaTipo, e.hastaId, e.desdeTipo, e.desdeId];
        tramos.push({
            enlaceId: e.id, tipo: e.tipo,
            otro: { tipo: otroT as TipoExtremo, id: otroId, rotulo: rotuloDe(d, otroT, otroId) },
            propio: propioT === de.tipo && propioId === de.id ? null : rotuloDe(d, propioT, propioId),
            metros: largo(e), alimenta: e.id === llegaPor,
        });
    }
    // Primero el que alimenta; después, los que salen, del más corto al más largo.
    tramos.sort((a, b) => Number(b.alimenta) - Number(a.alimenta) || (a.metros ?? 1e9) - (b.metros ?? 1e9));

    let cabecera: Conexion["cabecera"] = null;
    if (r.llega) {
        const meta = r.nodos[r.nodos.length - 1];
        const caja = d.cajas.find((c) => k("caja", c.id) === meta);
        const ms = r.enlaces.map((id) => d.enlaces.find((e) => e.id === id)).map((e) => (e ? largo(e) : null));
        cabecera = { nombre: caja ? `Caja ${caja.nombre}` : "la cabecera", tramos: r.enlaces.length, metros: ms.some((m) => m == null) ? null : ms.reduce<number>((s, m) => s + (m as number), 0) };
    }
    return { tramos, cabecera };
}

/** Candidatos para «Conectar a…»: cajas y postes, del más cercano al más lejano, sin el propio grupo. */
export function candidatosDeConexion(d: DatosConexion, de: { tipo: "punto" | "caja"; id: string }, cuantos = 8): (Extremo & { rotulo: string; metros: number | null })[] {
    const aqui = posicion(d, de.tipo, de.id);
    const lejos = (t: string, id: string) => { const p = posicion(d, t, id); return aqui && p ? metrosTramo([aqui, p]) : null; };
    const deMiPoste = (c: { puntoId: string | null }) => de.tipo === "punto" && c.puntoId === de.id;
    const xs = [
        ...d.cajas.filter((c) => !(de.tipo === "caja" && c.id === de.id) && !deMiPoste(c)).map((c) => ({ tipo: "caja" as TipoExtremo, id: c.id, rotulo: rotuloDe(d, "caja", c.id), metros: lejos("caja", c.id) })),
        ...d.puntos.filter((p) => !(de.tipo === "punto" && p.id === de.id)).map((p) => ({ tipo: "punto" as TipoExtremo, id: p.id, rotulo: rotuloDe(d, "punto", p.id), metros: lejos("punto", p.id) })),
    ];
    return xs.sort((a, b) => (a.metros ?? 1e9) - (b.metros ?? 1e9)).slice(0, cuantos);
}
