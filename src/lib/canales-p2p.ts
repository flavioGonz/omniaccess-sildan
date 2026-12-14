/**
 * Los canales de un grabador que entra por P2P («p2p:<ID>», Dahua por registro o Hikvision por ISUP).
 *
 * Sus cámaras no se importan por la IP que tienen en la red del cliente —a la que no se llega, y que se
 * repite entre sitios (8/12: importó 26 duplicadas y le sacó 4 cámaras a otro grabador que usa las mismas
 * IP)—. Cada canal es la cámara «p2p:<ID>#<canal>».
 *
 * Vive acá, y no dentro de la lista del asistente, porque la lista y la importación tienen que ver lo mismo
 * (14/12: la lista traducía y la importación no; mostraba 8 «para importar» y no creaba ninguna, o las daba
 * por existentes cuando otra cámara de otro sitio tenía esa IP).
 *
 * Devuelve canales nuevos: lo leído del grabador queda guardado un rato y no se toca.
 */
export function canalesConDireccionP2p<T extends { channel: number; ip?: string | null; ipReal?: string | null }>(ipDelNvr: string | null | undefined, canales: T[]): T[] {
    const nvr = String(ipDelNvr || "");
    if (!nvr.startsWith("p2p:")) return canales;
    return canales.map((c) => {
        const propia = `${nvr}#${c.channel}`;
        if (c.ip === propia) return c;
        return { ...c, ipReal: c.ip ?? null, ip: propia };
    });
}
