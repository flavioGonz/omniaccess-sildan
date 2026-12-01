/**
 * Una chapa de la lista negra que leyó OmniVision y la cámara no (1/12).
 *
 * El hueco: la lista negra saltaba con lo que leía la lectora (server.js, al armar el evento) y con
 * lo que leía el seguimiento (lib/lista-negra-vista). Pero cuando la lectora leía mal —o no leía— y
 * OmniVision, mirando la misma foto, daba la chapa correcta y ésa estaba en la lista negra, no
 * avisaba nadie: la relectura guardaba la chapa, el evento quedaba denegado («no se valida») y el
 * operador sólo se enteraba si justo miraba esa fila en el monitor.
 *
 * Cuándo se avisa:
 *  · OmniVision la leyó con confianza (estado LEIDA). Una DUDOSA no: el aviso de lista negra hace
 *    sonar la guardia, y una lectura dudosa que coincide por azar con una chapa de la lista sería
 *    una falsa alarma. La DUDOSA sigue viéndose en el monitor, marcada.
 *  · y no es la misma que leyó la cámara: ésa ya avisó por el camino de siempre.
 * Si la chapa está o no en la lista lo mira `avisarListaNegraALaVista`, que además no repite el
 * aviso mientras haya uno sin atender.
 *
 * Medido el 1/12 en el lab antes de escribirlo: 2 chapas en la lista negra, 0 relecturas en 30 días
 * que hayan dado una de ellas. No cambia nada hoy; cubre el día que pase.
 */
const limpia = (p: string | null | undefined) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export function relecturaParaAvisar(r: { estado: string | null | undefined; plate: string | null | undefined }, chapaDeLaCamara: string | null | undefined): string | null {
    const leida = limpia(r.plate);
    if (r.estado !== "LEIDA" || !leida) return null;
    return leida === limpia(chapaDeLaCamara) ? null : leida;
}
