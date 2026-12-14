/**
 * Las reglas de «tomar un cliente» (colas de operadores, etapa 1, 14/12/2026), sin base de datos.
 *
 * Mauricio: «debe tener más peso tomar un evento… debe avisarle al resto que el evento fue tomado y absorber
 * eventos de ese cliente al operador que tomó». Es lo que los centros de monitoreo llaman seguimiento de
 * cliente: dos operadores no atienden al mismo cliente a la vez, y lo que entra de ese cliente mientras dura
 * el caso le cae a quien ya lo tiene.
 */
/** Cuánto sigue siendo suyo el cliente después de resolver lo último, si no se configura otra cosa. */
export const MARGEN_MIN_DEFECTO = 10;

export type Tomado = { operador: string; desde: string; actividad: string; /** Se lo asignó el reparto. */ auto?: boolean; /** Ya lo abrió. */ visto?: boolean };

/** ¿Sigue tomado? Mientras le quede algo pendiente, sí; sin nada pendiente, hasta que pase el margen. */
export function sigueTomado(t: { actividad: string | Date }, pendientesSuyos: number, ahora: number, margenMs: number): boolean {
    if (pendientesSuyos > 0) return true;
    return ahora - new Date(t.actividad).getTime() < margenMs;
}

/**
 * Qué puede hacer `yo` con un evento de un cliente:
 *  · «libre»: nadie lo tiene, cualquiera con permiso decide o lo toma;
 *  · «mio»: lo tengo yo;
 *  · «ajeno»: lo tiene otro. No se decide sobre él; un administrador puede quitárselo, y queda registrado.
 */
export function situacion(dueno: string | null | undefined, yo: string | null | undefined): "libre" | "mio" | "ajeno" {
    if (!dueno) return "libre";
    return yo && dueno === yo ? "mio" : "ajeno";
}
export const puedeDecidirSobre = (dueno: string | null | undefined, yo: string | null | undefined) => situacion(dueno, yo) !== "ajeno";
export const puedeTomar = (dueno: string | null | undefined, yo: string | null | undefined, esAdmin: boolean) => situacion(dueno, yo) !== "ajeno" || esAdmin;

/** El margen configurado (minutos), entre 0 y 240; lo que no es un número cae al de siempre. */
export function margenMs(valor: string | null | undefined): number {
    const n = Number(valor);
    return (Number.isFinite(n) && valor !== null && valor !== undefined && String(valor).trim() !== "" ? Math.max(0, Math.min(240, n)) : MARGEN_MIN_DEFECTO) * 60_000;
}

/** «Ana tomó Nicolás · 8 eventos», el aviso que ven los demás. */
export function textoDeAviso(a: { operador: string; cliente: string; cuantas: number; aQuien?: string | null }): string {
    const n = a.cuantas > 0 ? ` · ${a.cuantas} evento${a.cuantas !== 1 ? "s" : ""}` : "";
    return a.aQuien ? `${a.operador} le tomó ${a.cliente} a ${a.aQuien}${n}` : `${a.operador} tomó ${a.cliente}${n}`;
}
