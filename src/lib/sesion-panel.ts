/**
 * Qué es una sesión del panel (10/12).
 *
 * El servidor firma cuatro credenciales con la misma clave: la sesión del panel, la cookie del
 * guardia (`tipo: "guardia"`), el enlace de pantalla (`tipo: "pantalla"`) y el pase de la web de un
 * equipo (`tipo: "web-equipo"`). Donde se pedía la sesión del panel se miraba que la firma valiera,
 * no de qué era. Medido en la revisión del 10/12: cualquiera de las otras tres, puesta en la cookie
 * `session`, leía la API, escribía y abría /admin — y como no traía permisos adentro, recibía los
 * del «operador de antes». Un enlace de pantalla, que se da para una pared y está pensado para
 * sólo leer, alcanzaba para operar el panel.
 *
 * La regla: una sesión del panel dice de QUIÉN es (`sub`) y no es de otro tipo. Las de antes del
 * 10/12 no traen `tipo`; las nuevas traen `tipo: "panel"`. Todo lo que trae otro `tipo` no es una
 * sesión, tenga la firma que tenga.
 *
 * Este archivo no importa nada: lo usa el middleware. La misma regla está en lib-credenciales.js
 * para los procesos que no son Next; tests/credenciales.test.ts falla si dejan de coincidir.
 */
export const TIPO_SESION_PANEL = "panel";

export function esSesionDePanel(p: unknown): p is { sub: string; [k: string]: unknown } {
    if (!p || typeof p !== "object") return false;
    const c = p as { sub?: unknown; tipo?: unknown };
    return typeof c.sub === "string" && c.sub !== "" && (c.tipo === undefined || c.tipo === TIPO_SESION_PANEL);
}
