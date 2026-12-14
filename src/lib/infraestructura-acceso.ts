/**
 * Quién puede con la infraestructura de CCTV del mapa (14/12), del lado del servidor. El
 * middleware ya frena las acciones y las rutas por su tabla de permisos; esto lo vuelve a
 * preguntar adentro, como la galería (lib/galeria-acceso), porque una ruta no confía en que
 * alguien la cuidó antes. Y además decide qué parte de la LECTURA se devuelve: la red (cajas,
 * equipos, tramos) sólo va a quien tiene «Infraestructura de cámaras».
 */
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";

export const PUEDE_INFRA = {
    /** Ver puntos y cámaras instaladas. */
    ver: ["mapa", "mapa.editar", "mapa.infraestructura"],
    /** Crear, mover, orientar y borrar puntos y cámaras; enlazar con equipos. */
    editar: ["mapa.editar"],
    /** Ver y editar la red; importar y exportar. */
    red: ["mapa.infraestructura"],
} as const;
export type QueInfra = keyof typeof PUEDE_INFRA;

export type Acceso = { quien: string; permisos: string[] };

/** Null si no hay sesión. */
export async function accesoInfra(): Promise<Acceso | null> {
    const s = await getSession();
    if (!s) return null;
    const permisos = permisosDeSesion(s as Parameters<typeof permisosDeSesion>[0]);
    const quien = String((s as { name?: unknown; sub?: unknown }).name || (s as { sub?: unknown }).sub || "panel");
    return { quien, permisos };
}

export const puede = (a: Acceso | null, que: QueInfra) => !!a && PUEDE_INFRA[que].some((c) => a.permisos.includes(c));

export const MENSAJE_SIN_PERMISO: Record<QueInfra, string> = {
    ver: "No tenés permiso para ver el mapa.",
    editar: "No tenés permiso para editar el mapa.",
    red: "No tenés permiso para la infraestructura de cámaras.",
};
