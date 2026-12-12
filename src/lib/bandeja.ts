import { prisma } from "@/lib/prisma";
import { leerArbolAreas } from "@/lib/areas-historial";
import { getChannelMap } from "@/lib/nvr-resolve";

/**
 * Los clientes del centro de eventos (SST, 1/12, Mauricio: «será una bandeja de eventos de varios
 * clientes» y «debe tener un elemento del menú Clientes para agrupar los clientes de los que
 * recibimos eventos de intrusión»).
 *
 * Esta instalación no es un barrio que mira sus cámaras: recibe los eventos de intrusión de varios
 * sitios. Lo que ordena la bandeja es entonces el CLIENTE, y un cliente es algo que se carga a
 * mano (Intrusión → Clientes): cómo se llama, dónde queda, a quién llamar, qué hacer, y QUÉ
 * equipos son suyos — sus grabadores y/o sus áreas de Dispositivos.
 *
 * De quién es cada equipo:
 *  1. de un cliente cargado, si su grabador (o él mismo, si es un grabador) está entre los
 *     grabadores del cliente, o si su área —o cualquiera de las de arriba— está entre sus áreas;
 *  2. si no, queda en un grupo SUGERIDO (el área raíz o el grabador por el que llega), que no es un
 *     cliente: es lo que la pantalla Clientes ofrece convertir en uno. Así ningún evento se pierde
 *     de vista por no estar asignado;
 *  3. si no hay ni lo uno ni lo otro, «Sin cliente».
 *
 * Sin tabla nueva: vive en el ajuste INTRUSION_CLIENTES. Es poco, lo edita una persona y no se
 * consulta por partes.
 */
export type ContactoCliente = { nombre: string; telefono: string; rol: string };
export type FichaCliente = { nombre: string; direccion: string; telefono: string; directivas: string; contactos: ContactoCliente[]; /** Dónde queda, para verlo en el mapa y mandar a alguien. */ geo?: { lat: number; lng: number } | null };
/** `avisos`: a quién de WhatsApp (número o grupo) le llegan los eventos de ESTE cliente, además de a los destinatarios generales. */
export type ClienteGuardado = FichaCliente & { id: string; color: string; grabadores: string[]; areas: string[]; creado: string; avisos: string[];
    /** Lo mismo por correo y por Telegram (12/12): direcciones, e identificadores de chat o de grupo de Telegram. */
    avisosCorreo: string[]; avisosTelegram: string[]; /** Días que se guardan las fotos de ESTE cliente, si son menos que el general (0 = el general). */ retencionDias: number };
/** Un destino de WhatsApp tal como se escribe: un número con código de país, o el identificador de un grupo. */
export function limpiarAvisos(v: any): string[] {
    const out: string[] = [];
    for (const x of Array.isArray(v) ? v : []) {
        const t = String(x || "").trim();
        const d = /@g\.us$/.test(t) ? (/^[\w-]{5,60}@g\.us$/.test(t) ? t : "") : t.replace(/\D/g, "");
        if (d && (d.endsWith("@g.us") || (d.length >= 8 && d.length <= 15)) && !out.includes(d)) out.push(d);
    }
    return out.slice(0, 12);
}
export type ClienteBandeja = {
    id: string; nombre: string; color: string | null;
    /** cargado: un cliente de verdad. sugerido: un grupo de equipos sin cliente (área o grabador). */
    origen: "cargado" | "sugerido" | "ninguno";
    /** De un sugerido: de dónde sale, para poder convertirlo en cliente con eso ya asignado. */
    sugerencia?: { grabador?: string; area?: string } | null;
    equipos: number;
    ficha: FichaCliente;
};

export const SIN_CLIENTE = "sin";
const CLAVE = "INTRUSION_CLIENTES";
export const FICHA_VACIA: FichaCliente = { nombre: "", direccion: "", telefono: "", directivas: "", contactos: [] };
/** Los colores que se ofrecen para distinguir un cliente (dato del cliente, como el de un área). */
export const COLORES_CLIENTE = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#8b5cf6", "#64748b"] as const;

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const ids = (v: unknown, max = 200) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && /^[\w-]{1,64}$/.test(x)))].slice(0, max) : []);

/** Lo que entra de afuera, recortado: nunca se guarda lo que mandó el navegador tal cual. */
export function limpiarFicha(f: any): FichaCliente {
    const contactos = Array.isArray(f?.contactos) ? f.contactos.slice(0, 12).map((c: any) => ({ nombre: texto(c?.nombre, 80), telefono: texto(c?.telefono, 40), rol: texto(c?.rol, 60) })).filter((c: ContactoCliente) => c.nombre || c.telefono) : [];
    const lat = Number(f?.geo?.lat), lng = Number(f?.geo?.lng);
    const geo = f?.geo && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat: +lat.toFixed(6), lng: +lng.toFixed(6) } : null;
    return { nombre: texto(f?.nombre, 80), direccion: texto(f?.direccion, 160), telefono: texto(f?.telefono, 40), directivas: texto(f?.directivas, 2000), contactos, geo };
}
export function limpiarCliente(c: any, id: string, creado: string): ClienteGuardado {
    const color = (COLORES_CLIENTE as readonly string[]).includes(c?.color) ? c.color : COLORES_CLIENTE[0];
    return { ...limpiarFicha(c), id, color, grabadores: ids(c?.grabadores), areas: ids(c?.areas), creado, avisos: limpiarAvisos(c?.avisos), avisosCorreo: limpiarCorreos(c?.avisosCorreo), avisosTelegram: limpiarTelegram(c?.avisosTelegram), retencionDias: Math.max(0, Math.min(730, Math.round(Number(c?.retencionDias) || 0))) };
}

/** Direcciones de correo, tal como se escriben. */
export function limpiarCorreos(v: any): string[] {
    const out: string[] = [];
    for (const x of Array.isArray(v) ? v : []) { const t = String(x || "").trim().toLowerCase(); if (/^[^\s@,;]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,}$/.test(t) && !out.includes(t)) out.push(t); }
    return out.slice(0, 12);
}
/** Chats de Telegram: el número del chat o del grupo (los grupos son negativos), o «@canal». */
export function limpiarTelegram(v: any): string[] {
    const out: string[] = [];
    for (const x of Array.isArray(v) ? v : []) { const t = String(x || "").trim(); if (/^(-?\d{5,20}|@[A-Za-z][\w]{3,40})$/.test(t) && !out.includes(t)) out.push(t); }
    return out.slice(0, 12);
}

export async function leerClientes(): Promise<ClienteGuardado[]> {
    try {
        const crudo = JSON.parse((await prisma.setting.findUnique({ where: { key: CLAVE } }))?.value || "{}");
        const lista = Array.isArray(crudo?.clientes) ? crudo.clientes : [];
        return lista.filter((c: any) => typeof c?.id === "string" && /^cl_[\w-]{4,40}$/.test(c.id)).map((c: any) => limpiarCliente(c, c.id, typeof c.creado === "string" ? c.creado : new Date(0).toISOString()));
    } catch { return []; }
}
async function guardarClientes(clientes: ClienteGuardado[]): Promise<void> {
    const value = JSON.stringify({ clientes });
    await prisma.setting.upsert({ where: { key: CLAVE }, update: { value }, create: { key: CLAVE, value } });
}

/** Alta (sin id) o cambio (con id). Devuelve el cliente como quedó, o por qué no. */
export async function guardarCliente(datos: any): Promise<{ ok: true; cliente: ClienteGuardado } | { ok: false; motivo: string }> {
    const lista = await leerClientes();
    const id = typeof datos?.id === "string" ? datos.id : null;
    const previo = id ? lista.find((c) => c.id === id) : null;
    if (id && !previo) return { ok: false, motivo: "No existe ese cliente." };
    const cliente = limpiarCliente(datos, previo?.id || `cl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, previo?.creado || new Date().toISOString());
    if (!cliente.nombre) return { ok: false, motivo: "El cliente necesita un nombre." };
    if (lista.some((c) => c.id !== cliente.id && c.nombre.toLowerCase() === cliente.nombre.toLowerCase())) return { ok: false, motivo: `Ya hay un cliente llamado «${cliente.nombre}».` };
    // Un grabador o un área es de UN cliente: lo que se le asigna a este se le saca a los demás.
    const otros = lista.filter((c) => c.id !== cliente.id).map((c) => ({ ...c, grabadores: c.grabadores.filter((g) => !cliente.grabadores.includes(g)), areas: c.areas.filter((a) => !cliente.areas.includes(a)) }));
    await guardarClientes([...otros, cliente].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")));
    return { ok: true, cliente };
}
export async function borrarCliente(id: string): Promise<boolean> {
    const lista = await leerClientes();
    if (!lista.some((c) => c.id === id)) return false;
    await guardarClientes(lista.filter((c) => c.id !== id));
    return true;
}

export type Asignables = { grabadores: { id: string; nombre: string; canales: number; cliente: string | null }[]; areas: { id: string; nombre: string; nivel: number; equipos: number; cliente: string | null }[] };

/** De qué cliente es cada equipo, la lista de clientes y lo que se le puede asignar a uno. */
export async function clientesDeLaBandeja(): Promise<{ clientes: ClienteBandeja[]; clienteDe: Record<string, string>; guardados: ClienteGuardado[]; asignables: Asignables }> {
    const [{ areas, equipoArea }, equipos, canales, guardados] = await Promise.all([
        leerArbolAreas(),
        prisma.device.findMany({ select: { id: true, name: true, ip: true, deviceType: true } }),
        getChannelMap().catch(() => ({} as Record<string, { nvrId: string | null; ch: number }>)),
        leerClientes(),
    ]);
    const areaPorId = new Map(areas.map((a) => [a.id, a]));
    const arriba = (id: string): string[] => { const out: string[] = []; let a = areaPorId.get(id), vueltas = 0; while (a && vueltas++ < 25) { out.push(a.id); a = a.padre ? areaPorId.get(a.padre) : undefined; } return out; };
    const porId = new Map(equipos.map((e) => [e.id, e]));
    const dePorGrabador = new Map<string, string>(), dePorArea = new Map<string, string>();
    for (const c of guardados) { for (const g of c.grabadores) dePorGrabador.set(g, c.id); for (const a of c.areas) dePorArea.set(a, c.id); }

    const clienteDe: Record<string, string> = {};
    const cuenta = new Map<string, number>();
    const canalesDe = new Map<string, number>(), equiposDeArea = new Map<string, number>();
    for (const e of equipos) {
        const nvrId = e.deviceType === "NVR" ? e.id : (canales[e.ip]?.nvrId || null);
        if (nvrId && e.deviceType !== "NVR") canalesDe.set(nvrId, (canalesDe.get(nvrId) || 0) + 1);
        const area = equipoArea[e.id] || (nvrId ? equipoArea[nvrId] : undefined);
        const rama = area ? arriba(area) : [];
        for (const a of rama) equiposDeArea.set(a, (equiposDeArea.get(a) || 0) + 1);
        const cargado = (nvrId && dePorGrabador.get(nvrId)) || rama.map((a) => dePorArea.get(a)).find(Boolean);
        const cliente = cargado || (rama.length ? `auto:area:${rama[rama.length - 1]}` : nvrId && porId.has(nvrId) ? `auto:nvr:${nvrId}` : SIN_CLIENTE);
        clienteDe[e.id] = cliente;
        cuenta.set(cliente, (cuenta.get(cliente) || 0) + 1);
    }
    const clientes: ClienteBandeja[] = [
        ...guardados.map((c) => ({ id: c.id, nombre: c.nombre, color: c.color, origen: "cargado" as const, sugerencia: null, equipos: cuenta.get(c.id) || 0, ficha: { nombre: c.nombre, direccion: c.direccion, telefono: c.telefono, directivas: c.directivas, contactos: c.contactos, geo: c.geo || null } })),
        ...[...cuenta.entries()].filter(([id]) => id.startsWith("auto:") || id === SIN_CLIENTE).map(([id, n]) => {
            if (id.startsWith("auto:area:")) { const a = areaPorId.get(id.slice(10)); return { id, nombre: a?.nombre || "Área", color: null, origen: "sugerido" as const, sugerencia: { area: id.slice(10) }, equipos: n, ficha: FICHA_VACIA }; }
            if (id.startsWith("auto:nvr:")) return { id, nombre: porId.get(id.slice(9))?.name || "Grabador", color: null, origen: "sugerido" as const, sugerencia: { grabador: id.slice(9) }, equipos: n, ficha: FICHA_VACIA };
            return { id, nombre: "Sin cliente", color: null, origen: "ninguno" as const, sugerencia: null, equipos: n, ficha: FICHA_VACIA };
        }).sort((a, b) => (a.origen === "ninguno" ? 1 : b.origen === "ninguno" ? -1 : a.nombre.localeCompare(b.nombre, "es"))),
    ];
    const asignables: Asignables = {
        grabadores: equipos.filter((e) => e.deviceType === "NVR").map((e) => ({ id: e.id, nombre: e.name, canales: canalesDe.get(e.id) || 0, cliente: dePorGrabador.get(e.id) || null })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
        areas: areas.map((a) => ({ id: a.id, nombre: a.nombre, nivel: a.nivel, equipos: equiposDeArea.get(a.id) || 0, cliente: dePorArea.get(a.id) || null })),
    };
    return { clientes, clienteDe, guardados, asignables };
}
