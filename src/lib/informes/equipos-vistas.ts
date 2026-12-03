/**
 * De qué partes se arma el inventario de equipos, y cómo se ordena cada una (3/12).
 *
 * Nico: «necesito también poder, opcionalmente, exportar sin las áreas, tipo lista completa en una
 * tabla. Seleccionable: por área, por cantidad, por tipo». Hasta acá el PDF era uno solo —los
 * grabadores y después los equipos partidos por área— y quien quería la lista de corrido para
 * pegarla en un presupuesto o tildar equipos en una recorrida tenía que rearmarla a mano.
 *
 * Ahora el informe se arma con las partes que se piden, en este orden:
 *  · grabadores — cada NVR con su hardware y sus discos;
 *  · cantidades — cuántos hay: por tipo, por marca y modelo, y por área. Sin listar uno por uno;
 *  · lista      — todos los equipos de corrido en UNA tabla, por su número de inventario, con el
 *                 área como columna;
 *  · area       — los equipos partidos por área, en el orden del árbol (lo que había);
 *  · tipo       — los equipos partidos por tipo, del tipo que más hay al que menos.
 *
 * Todo esto es ordenar y contar lo que ya trae `armarInventario`: sin base ni red, para que el PDF
 * y el Excel no cuenten distinto y para poder probarlo.
 */
import type { AreaPlana, EquipoInv } from "@/lib/informes/equipos-datos";

export const SECCIONES = ["grabadores", "cantidades", "lista", "area", "tipo", "censo"] as const;
export type Seccion = (typeof SECCIONES)[number];

/** Lo que trae cada formato si no se pide nada: el informe de siempre. El Excel ya traía la lista de corrido. */
export const SECCIONES_POR_DEFECTO: Record<"pdf" | "xlsx", Seccion[]> = {
    pdf: ["grabadores", "area"],
    xlsx: ["grabadores", "lista"],
};

/** Las partes pedidas, limpias y en el orden del informe. Si no queda ninguna válida, las de siempre. */
export function leerSecciones(crudo: unknown, formato: "pdf" | "xlsx"): Seccion[] {
    const pedidas = Array.isArray(crudo) ? crudo.map(String) : [];
    const validas = SECCIONES.filter((s) => pedidas.includes(s));
    return validas.length ? validas : SECCIONES_POR_DEFECTO[formato];
}

type Inv = { areas: AreaPlana[]; equipos: EquipoInv[] };
export type Grupo = { titulo: string; equipos: EquipoInv[] };

const porNombre = (a: EquipoInv, b: EquipoInv) => a.nombre.localeCompare(b.nombre, "es", { numeric: true, sensitivity: "base" });

/** Por número de inventario; el que todavía no tiene va al final, por nombre («Cámara 2» antes que «Cámara 10»). */
const porNumero = (a: EquipoInv, b: EquipoInv) => (a.numero ?? Infinity) - (b.numero ?? Infinity) || porNombre(a, b);

/** Todos, de corrido, por su número de inventario. */
export function listaCompleta(inv: Inv): EquipoInv[] {
    return [...inv.equipos].sort(porNumero);
}

/** Partidos por área, en el orden del árbol; los que no tienen área, al final. Las áreas vacías no figuran. */
export function gruposPorArea(inv: Inv): Grupo[] {
    return [
        ...inv.areas.map((a) => ({ titulo: a.camino, equipos: inv.equipos.filter((e) => e.areaId === a.id).sort(porNombre) })),
        { titulo: "Sin área", equipos: inv.equipos.filter((e) => !e.areaId).sort(porNombre) },
    ].filter((g) => g.equipos.length);
}

/** Partidos por tipo, del que más hay al que menos (a igual cantidad, por nombre del tipo). */
export function gruposPorTipo(inv: Inv): Grupo[] {
    const m = new Map<string, EquipoInv[]>();
    for (const e of inv.equipos) m.set(e.rotuloTipo, [...(m.get(e.rotuloTipo) || []), e]);
    return [...m.entries()]
        .map(([titulo, equipos]) => ({ titulo, equipos: equipos.sort(porNombre) }))
        .sort((a, b) => b.equipos.length - a.equipos.length || a.titulo.localeCompare(b.titulo, "es"));
}

/**
 * El área de un equipo para una columna angosta. Si todo cuelga de una sola raíz (el barrio), la
 * raíz no distingue a nadie y en cada fila es ruido: «Perímetro › Norte» en vez de «San Nicolás ›
 * Perímetro › Norte». Con dos raíces o más va el camino entero, que ahí sí dice algo.
 */
export function areaCorta(areas: AreaPlana[]): (e: EquipoInv) => string {
    const raices = areas.filter((a) => a.nivel === 0);
    const prefijo = raices.length === 1 ? `${raices[0].nombre} › ` : null;
    return (e) => (prefijo && e.area.startsWith(prefijo) ? e.area.slice(prefijo.length) : e.area);
}

export const SIN_MODELO = "Sin modelo cargado";
export type Cantidades = {
    total: number;
    /** `sinDato`: equipos sin una muestra de salud reciente; no es «fuera de línea». */
    porTipo: { rotulo: string; n: number; enLinea: number; fuera: number; sinDato: number }[];
    porModelo: { rotulo: string; marca: string; modelo: string; n: number }[];
    /** `n`: los que están en esa área; `conSubareas`: sumando los de las áreas de adentro. */
    porArea: { nombre: string; camino: string; nivel: number; n: number; conSubareas: number }[];
    sinArea: number;
};

/** Cuántos hay de cada cosa. Las tres tablas suman lo mismo: `total`. */
export function cantidades(inv: Inv): Cantidades {
    const porTipo = gruposPorTipo(inv).map((g) => ({
        rotulo: g.titulo, n: g.equipos.length,
        enLinea: g.equipos.filter((e) => e.enLinea === true).length,
        fuera: g.equipos.filter((e) => e.enLinea === false).length,
        sinDato: g.equipos.filter((e) => e.enLinea === null).length,
    }));

    const modelos = new Map<string, { rotulo: string; marca: string; modelo: string; n: number }>();
    for (const e of inv.equipos) {
        const modelo = e.modelo?.trim() || SIN_MODELO;
        const k = `${e.rotuloTipo}\u0000${e.marca}\u0000${modelo.toLowerCase()}`;
        const x = modelos.get(k);
        if (x) x.n++; else modelos.set(k, { rotulo: e.rotuloTipo, marca: e.marca, modelo, n: 1 });
    }
    const porModelo = [...modelos.values()].sort((a, b) => b.n - a.n || a.rotulo.localeCompare(b.rotulo, "es") || a.marca.localeCompare(b.marca, "es") || a.modelo.localeCompare(b.modelo, "es"));

    const propios = new Map<string, number>();
    for (const e of inv.equipos) if (e.areaId) propios.set(e.areaId, (propios.get(e.areaId) || 0) + 1);
    // El árbol viene aplanado en orden: cada área suma a todas las que tiene arriba.
    const padreDe = new Map(inv.areas.map((a) => [a.id, a.padre]));
    const acumulado = new Map<string, number>();
    for (const a of inv.areas) {
        const n = propios.get(a.id) || 0;
        let id: string | null = a.id, vueltas = 0;
        while (id && vueltas++ < 30) { acumulado.set(id, (acumulado.get(id) || 0) + n); id = padreDe.get(id) || null; }
    }
    const porArea = inv.areas
        .map((a) => ({ nombre: a.nombre, camino: a.camino, nivel: a.nivel, n: propios.get(a.id) || 0, conSubareas: acumulado.get(a.id) || 0 }))
        .filter((a) => a.conSubareas > 0);

    return { total: inv.equipos.length, porTipo, porModelo, porArea, sinArea: inv.equipos.filter((e) => !e.areaId).length };
}

/**
 * El informe del censo del parque (3/12): una fila por equipo con lo que dejó el censo —si acepta
 * la clave guardada, qué N.º tiene cargado el equipo contra el de inventario, y qué analíticas tiene
 * prendidas—. Primero lo que pide atención (rechaza, no contesta, sin clave), después lo demás; sin
 * censar, al final. No lleva ninguna clave: es un reporte para leer y repartir.
 */
export type FilaCenso = {
    numero: number | null; nombre: string; tipo: string; marca: string; ip: string; area: string;
    estado: string | null; numeroEquipo: number | null; analiticasTxt: string;
};
const ORDEN_CENSO: Record<string, number> = { rechaza: 0, bloqueado: 1, "sin-respuesta": 2, "sin-clave": 3, error: 4, ok: 5, "no-aplica": 6 };
export function filasCenso(inv: Inv, texto: (a: EquipoInv["analiticas"]) => string): FilaCenso[] {
    const orden = (e: EquipoInv) => (e.claveEstado ? ORDEN_CENSO[e.claveEstado] ?? 7 : 99);
    return [...inv.equipos]
        .sort((a, b) => orden(a) - orden(b) || (a.numero ?? Infinity) - (b.numero ?? Infinity) || porNombre(a, b))
        .map((e) => ({ numero: e.numero, nombre: e.nombre, tipo: e.rotuloTipo, marca: e.marca, ip: e.ip, area: e.area, estado: e.claveEstado, numeroEquipo: e.numeroEquipo, analiticasTxt: texto(e.analiticas) }));
}

/** Cómo se llama cada parte: lo usan el cajón, la Auditoría y los títulos del informe. */
export const ROTULO_SECCION: Record<Seccion, string> = {
    grabadores: "Grabadores", cantidades: "Cantidades", lista: "Lista completa", area: "Por área", tipo: "Por tipo", censo: "Censo del parque",
};
