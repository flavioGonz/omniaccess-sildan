/**
 * Los filtros del mapa («qué se ve») y el fondo elegido, recordados en el navegador (9/12).
 *
 * Nico: «mejorá los filtros al guardar, que no se guardan». Eran estado suelto de la pantalla:
 * cada vez que se abría el mapa volvían a los de fábrica, y quien había apagado los lotes para
 * ver las garitas tenía que apagarlos de nuevo.
 *
 * Se recuerdan EN EL NAVEGADOR, no dentro del mapa: qué conviene ver depende de quién mira (la
 * guardia quiere cámaras y puestos; quien administra, los lotes) y de la pantalla. Guardarlos con
 * el mapa haría que el último que tocó un filtro se lo cambie a todos. No hace falta apretar
 * nada: quedan como se dejaron.
 *
 * Lo guardado se lee con desconfianza: es texto que estuvo en el navegador, puede ser de una
 * versión vieja con otras capas, o no ser JSON. Sólo se toman las capas que existen hoy y sólo si
 * valen verdadero o falso; una capa nueva arranca con su valor de fábrica.
 */
export const FILTROS_MAPA = { cameras: true, lotes: false, loteNames: false, ubicLotes: true, divisions: true, perimeter: true, guards: true, names: true, intrusion: true, fov: false, garitas: true, puntos: true, red: true };
export type FiltrosMapa = typeof FILTROS_MAPA;

export const FONDOS_MAPA = ["Satélite", "Híbrido", "Táctico", "Calles"] as const;
export type FondoMapa = (typeof FONDOS_MAPA)[number];

/** Dónde se guardan. El monitor de pared tiene los suyos: es otra pantalla con otro uso. */
export const claveDeFiltros = (pared: boolean) => (pared ? "omni.mapFiltros.pantalla" : "omni.mapFiltros");

export function leerFiltros(texto: string | null | undefined): { show: FiltrosMapa; fondo: FondoMapa | null } {
    const show = { ...FILTROS_MAPA };
    let fondo: FondoMapa | null = null;
    try {
        const j = JSON.parse(texto || "null");
        if (j && typeof j === "object") {
            for (const k of Object.keys(FILTROS_MAPA) as (keyof FiltrosMapa)[]) if (typeof j.show?.[k] === "boolean") show[k] = j.show[k];
            if ((FONDOS_MAPA as readonly string[]).includes(j.fondo)) fondo = j.fondo;
        }
    } catch { /* no era JSON: los de fábrica */ }
    // Los nombres de los lotes dibujados y los del padrón escriben lo mismo uno encima del otro: nunca los dos.
    if (show.loteNames && show.ubicLotes) show.loteNames = false;
    return { show, fondo };
}

export const guardarFiltros = (show: FiltrosMapa, fondo: FondoMapa) => JSON.stringify({ show, fondo });
