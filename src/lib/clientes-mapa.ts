/**
 * Los clientes del centro de eventos que tienen su punto marcado, para dibujarlos en el mapa (14/12/2026, SST:
 * el punto se elegía en «Editar cliente» y no aparecía en ningún mapa).
 *
 * Sale sólo lo que el mapa necesita mostrar: quién es, dónde queda y cómo llamarlo. Los contactos, las
 * directivas y los destinos de avisos del cliente no viajan.
 */
export type ClienteEnMapa = { id: string; nombre: string; color: string; direccion: string; telefono: string; lat: number; lng: number };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function clientesEnMapa(guardados: readonly { id: string; nombre?: string; color?: string; direccion?: string; telefono?: string; geo?: { lat: number; lng: number } | null }[]): ClienteEnMapa[] {
    const out: ClienteEnMapa[] = [];
    for (const c of guardados || []) {
        const lat = num(c?.geo?.lat), lng = num(c?.geo?.lng);
        // (0, 0) no es un sitio: es un punto que quedó sin elegir.
        if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
        out.push({ id: c.id, nombre: String(c.nombre || "Sin nombre"), color: /^#[0-9a-f]{6}$/i.test(String(c.color || "")) ? String(c.color) : "#6366f1", direccion: String(c.direccion || ""), telefono: String(c.telefono || ""), lat, lng });
    }
    return out;
}

/** El rectángulo que los contiene a todos, o `null` si no hay ninguno: para abrir el mapa sobre ellos. */
export function encuadreDeClientes(cs: readonly { lat: number; lng: number }[]): [[number, number], [number, number]] | null {
    if (!cs.length) return null;
    let s = 90, n = -90, o = 180, e = -180;
    for (const c of cs) { s = Math.min(s, c.lat); n = Math.max(n, c.lat); o = Math.min(o, c.lng); e = Math.max(e, c.lng); }
    return [[s, o], [n, e]];
}

/** La inicial del pin. */
export const inicialDe = (nombre: string) => (String(nombre || "").trim()[0] || "?").toUpperCase();
