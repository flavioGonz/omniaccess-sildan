/**
 * De qué CLIENTE es un equipo, para el proceso de eventos y para los avisos (3/12, SST: para crecer
 * a varios sitios, cada cliente tiene que poder tener su horario de armado, sus destinatarios y su
 * retención). Es la misma cuenta que hace la bandeja (src/lib/bandeja.ts → clientesDeLaBandeja):
 * primero por su grabador, después por su área o cualquiera de las de arriba. Sólo clientes
 * CARGADOS (Intrusión → Clientes): un grupo sugerido no tiene nada propio que aplicar.
 */
const CLAVE = "INTRUSION_CLIENTES", CLAVE_AREAS = "DEVICE_AREAS";
const ID = /^cl_[\w-]{4,40}$/;
let cache = { t: 0, clientes: [], padre: {}, nombreArea: {}, equipoArea: {} };

async function cargar(prisma, fresco = false) {
    if (!fresco && Date.now() - cache.t < 30_000) return cache;
    try {
        const filas = await prisma.setting.findMany({ where: { key: { in: [CLAVE, CLAVE_AREAS] } } });
        const de = (k) => { try { return JSON.parse((filas.find((f) => f.key === k) || {}).value || "{}"); } catch { return {}; } };
        const c = de(CLAVE), a = de(CLAVE_AREAS);
        const padre = {}, nombreArea = {};
        for (const x of Array.isArray(a.areas) ? a.areas : []) if (x && x.id) { padre[x.id] = x.padre || null; nombreArea[x.id] = String(x.nombre || "").trim(); }
        cache = { t: Date.now(), nombreArea, clientes: (Array.isArray(c.clientes) ? c.clientes : []).filter((x) => x && ID.test(String(x.id))), padre, equipoArea: a.equipos && typeof a.equipos === "object" ? a.equipos : {} };
    } catch { cache = { ...cache, t: Date.now() }; }
    return cache;
}

/** El cliente cargado de un equipo. Se le pasan los que se conozcan: la cámara y/o su grabador. → objeto del cliente o null */
async function clienteDe(prisma, ...equipos) {
    const ids = equipos.filter(Boolean); if (!ids.length) return null;
    const { clientes, padre, equipoArea } = await cargar(prisma);
    if (!clientes.length) return null;
    const porGrabador = clientes.find((c) => (c.grabadores || []).some((g) => ids.includes(g)));
    if (porGrabador) return porGrabador;
    for (const id of ids) {
        let a = equipoArea[id], vueltas = 0;
        while (a && vueltas++ < 25) { const c = clientes.find((x) => (x.areas || []).includes(a)); if (c) return c; a = padre[a]; }
    }
    return null;
}
/** Los equipos (ids) que un cliente tiene por sus grabadores: para saber de quién es una detección guardada. */
async function clientes(prisma, fresco = false) { return (await cargar(prisma, fresco)).clientes; }

/**
 * Dónde queda un equipo, para decirlo en los avisos y en el bot (3/12, Mauricio: «que se sepa claro
 * de dónde pertenece»): el cliente cargado y su área (con el área de arriba: «Depósito › Fondo»).
 * `nvrNombre`: para las detecciones viejas, que guardan el grabador por nombre.
 * → { cliente: { id, nombre } | null, area: string | null, texto: "Cliente · Área" | "" }
 */
async function ubicacion(prisma, { deviceId = null, nvrId = null, nvrNombre = null } = {}) {
    let nvr = nvrId;
    if (!nvr && nvrNombre) { const d = await prisma.device.findFirst({ where: { name: String(nvrNombre), deviceType: "NVR" }, select: { id: true } }).catch(() => null); nvr = d ? d.id : null; }
    const { padre, nombreArea, equipoArea } = await cargar(prisma);
    const c = await clienteDe(prisma, deviceId, nvr);
    let area = null;
    for (const id of [deviceId, nvr]) {
        const a = id && equipoArea[id];
        if (a && nombreArea[a]) { const arriba = padre[a] && nombreArea[padre[a]]; area = arriba ? `${arriba} › ${nombreArea[a]}` : nombreArea[a]; break; }
    }
    const cliente = c ? { id: c.id, nombre: String(c.nombre || "Cliente") } : null;
    return { cliente, area, texto: [cliente && cliente.nombre, area].filter(Boolean).join(" · ") };
}

/** El mapa de áreas (padre de cada una, área de cada equipo): para quien tiene que subir por el árbol (lib-silencios). */
const mapa = (prisma, fresco = false) => cargar(prisma, fresco);

module.exports = { ID, clienteDe, clientes, ubicacion, mapa };
