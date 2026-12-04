/**
 * Qué flujos ofrece un grabador por cada canal, para saber de antemano si un canal tiene subflujo
 * (4/12). Sin red ni base: recibe el XML de /ISAPI/Streaming/channels.
 *
 * POR QUÉ. El vivo liviano de un canal de NVR pide siempre el subflujo (`<canal>02`). En el lab, el
 * canal 1 del NVR .124 no lo tiene: el grabador lista sólo el 101 y el 104, y al pedirle el 102
 * contesta 404. go2rtc devolvía 500 y la cámara quedaba en negro aunque el principal anduviera.
 * Los otros 15 canales del mismo grabador sí tienen subflujo.
 *
 * Se decide MIRANDO LA LISTA y no probando el RTSP: probar es abrirle una sesión de video al
 * grabador por cada canal cada vez que se registra, y un 404 de hoy puede ser un tropiezo.
 */

/** Los números de flujo que lista el grabador: 101, 102, 201… (canal × 100 + tipo; 1 principal, 2 subflujo). */
export function flujosDeLista(xml: string): Set<number> {
    const out = new Set<number>();
    for (const m of String(xml || "").matchAll(/<StreamingChannel[\s>][\s\S]*?<id>\s*(\d{3,5})\s*<\/id>/g)) out.add(Number(m[1]));
    return out;
}

/**
 * ¿El vivo liviano de este canal tiene que salir del principal? Sólo cuando se sabe: la lista no
 * trae su subflujo y sí su principal.
 *
 * La lista tiene que mostrar el subflujo de ALGÚN canal: si no trae ninguno, es un grabador que no
 * los lista (o una respuesta rara), no dieciséis cámaras sin subflujo, y se deja todo como estaba.
 * Mandar todos los canales al principal por una lista mal leída multiplica por diez lo que viaja.
 */
export function usaPrincipal(flujos: Set<number> | null | undefined, canal: number): boolean {
    if (!flujos || !flujos.size || !Number.isInteger(canal) || canal < 1) return false;
    let algunSub = false;
    for (const f of flujos) if (f % 100 === 2) { algunSub = true; break; }
    return algunSub && !flujos.has(canal * 100 + 2) && flujos.has(canal * 100 + 1);
}

/** ¿Este RTSP es el subflujo de un canal de grabador Hikvision? Para reconocer lo que quedó registrado de antes. */
export const esSubflujoDeCanal = (url: string | null | undefined, canal: number): boolean =>
    new RegExp(`/Streaming/Channels/${canal}02$`, "i").test(String(url || "").split(/[?#]/)[0].replace(/\/+$/, ""));
