/**
 * Los clientes del centro de eventos que tienen su punto marcado, para dibujarlos en el mapa (14/12/2026, SST:
 * el punto se elegía en «Editar cliente» y no aparecía en ningún mapa).
 *
 * Sale sólo lo que el mapa necesita mostrar: quién es, dónde queda y cómo llamarlo. Los contactos, las
 * directivas y los destinos de avisos del cliente no viajan.
 */
export type ClienteEnMapa = { id: string; nombre: string; color: string; direccion: string; telefono: string; lat: number; lng: number;
    /** Sus eventos de las últimas 24 h: cuántos esperan que alguien los atienda, cuántos hubo y cuándo fue el último. Sin el dato, no viene. */
    pendientes?: number; total?: number; ultimo?: string | null;
    /** Los equipos que son suyos: con esto el mapa sabe de qué pin es un evento que acaba de entrar. */
    equipos?: string[] };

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

/**
 * A cada cliente, cómo vienen sus eventos (14/12: «cada punto debe reaccionar si tiene eventos»). Cuenta igual
 * que la pantalla de Clientes: las alarmas de intrusión y de OmniVision de sus equipos.
 */
export function conActividad(clientes: readonly ClienteEnMapa[], clienteDe: Readonly<Record<string, string>>,
    alarmas: readonly { fuente: string; deviceId: string | null; estado: string; ts: string }[]): ClienteEnMapa[] {
    const equipos = new Map<string, string[]>();
    for (const [equipo, cliente] of Object.entries(clienteDe || {})) { const l = equipos.get(cliente); if (l) l.push(equipo); else equipos.set(cliente, [equipo]); }
    const hoy = new Map<string, { pendientes: number; total: number; ultimo: string | null }>();
    for (const a of alarmas || []) {
        if (a.fuente !== "intrusion" && a.fuente !== "vision") continue;
        const c = a.deviceId ? clienteDe[a.deviceId] : undefined;
        if (!c) continue;
        const x = hoy.get(c) || { pendientes: 0, total: 0, ultimo: null };
        x.total++; if (a.estado === "pendiente") x.pendientes++; if (!x.ultimo || a.ts > x.ultimo) x.ultimo = a.ts;
        hoy.set(c, x);
    }
    return clientes.map((c) => ({ ...c, ...(hoy.get(c.id) || { pendientes: 0, total: 0, ultimo: null }), equipos: equipos.get(c.id) || [] }));
}

/** Cuánto dura el pin «sonando» después de un evento que acaba de entrar. */
export const PIN_VIVO_MS = 45_000;

/** Cómo se ve el pin: en calma, con eventos esperando, o sonando por uno que acaba de entrar. */
export function estadoDelPin(c: Pick<ClienteEnMapa, "pendientes">, vivoDesde: number | undefined, ahora: number): "calma" | "pendiente" | "vivo" {
    if (vivoDesde && ahora - vivoDesde < PIN_VIVO_MS) return "vivo";
    return (c.pendientes || 0) > 0 ? "pendiente" : "calma";
}

/** «hace 4 min», para la ficha del pin. */
export function haceCuanto(iso: string | null | undefined, ahora: number): string {
    const t = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(t)) return "";
    const min = Math.max(0, Math.round((ahora - t) / 60_000));
    if (min < 1) return "recién";
    if (min < 60) return `hace ${min} min`;
    const h = Math.round(min / 60);
    return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}
