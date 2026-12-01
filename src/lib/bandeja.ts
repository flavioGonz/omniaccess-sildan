import { prisma } from "@/lib/prisma";
import { leerArbolAreas } from "@/lib/areas-historial";
import { getChannelMap } from "@/lib/nvr-resolve";

/**
 * La bandeja de eventos (SST, 1/12, Mauricio: «será una bandeja de eventos de varios clientes»).
 *
 * Esta instalación no es un barrio que mira sus cámaras: es un centro que recibe los eventos de
 * intrusión de varios sitios. Lo que ordena la pantalla es entonces el CLIENTE, y acá se resuelve
 * de quién es cada equipo, sin tabla nueva:
 *
 *  · si el equipo (o su grabador) está en un área de Dispositivos, el cliente es el área RAÍZ de
 *    esa rama — las áreas de adentro son los sectores del cliente;
 *  · si no, el cliente es el grabador por el que llega la cámara: un NVR es un sitio;
 *  · si no hay ni lo uno ni lo otro, queda «Sin cliente», a la vista, para que se asigne.
 *
 * La ficha del cliente (cómo se llama, dónde queda, a quién llamar, qué hacer) vive en el ajuste
 * BANDEJA_CLIENTES, por la clave del cliente (`area:<id>` | `nvr:<id>`).
 */
export type ContactoCliente = { nombre: string; telefono: string; rol: string };
export type FichaCliente = { nombre: string; direccion: string; telefono: string; directivas: string; contactos: ContactoCliente[] };
export type ClienteBandeja = {
    id: string; nombre: string;
    /** El color del área, si el cliente es un área; un grabador no tiene. */
    color: string | null;
    origen: "area" | "grabador" | "ninguno";
    equipos: number;
    ficha: FichaCliente;
};

export const SIN_CLIENTE = "sin";
const CLAVE = "BANDEJA_CLIENTES";
export const FICHA_VACIA: FichaCliente = { nombre: "", direccion: "", telefono: "", directivas: "", contactos: [] };

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Lo que entra de afuera, recortado: nunca se guarda lo que mandó el navegador tal cual. */
export function limpiarFicha(f: any): FichaCliente {
    const contactos = Array.isArray(f?.contactos) ? f.contactos.slice(0, 12).map((c: any) => ({ nombre: texto(c?.nombre, 80), telefono: texto(c?.telefono, 40), rol: texto(c?.rol, 60) })).filter((c: ContactoCliente) => c.nombre || c.telefono) : [];
    return { nombre: texto(f?.nombre, 80), direccion: texto(f?.direccion, 160), telefono: texto(f?.telefono, 40), directivas: texto(f?.directivas, 2000), contactos };
}

async function leerFichas(): Promise<Record<string, FichaCliente>> {
    try {
        const crudo = JSON.parse((await prisma.setting.findUnique({ where: { key: CLAVE } }))?.value || "{}");
        const out: Record<string, FichaCliente> = {};
        for (const [k, v] of Object.entries(crudo || {})) out[k] = limpiarFicha(v);
        return out;
    } catch { return {}; }
}

export async function guardarFicha(cliente: string, ficha: FichaCliente): Promise<void> {
    const todas = await leerFichas();
    todas[cliente] = ficha;
    const value = JSON.stringify(todas);
    await prisma.setting.upsert({ where: { key: CLAVE }, update: { value }, create: { key: CLAVE, value } });
}

/** De qué cliente es cada equipo, y la lista de clientes con su ficha. */
export async function clientesDeLaBandeja(): Promise<{ clientes: ClienteBandeja[]; clienteDe: Record<string, string> }> {
    const [{ areas, equipoArea }, equipos, canales, fichas] = await Promise.all([
        leerArbolAreas(),
        prisma.device.findMany({ select: { id: true, name: true, ip: true, deviceType: true } }),
        getChannelMap().catch(() => ({} as Record<string, { nvrId: string | null; ch: number }>)),
        leerFichas(),
    ]);
    const areaPorId = new Map(areas.map((a) => [a.id, a]));
    const raizDe = (id: string): string => { let a = areaPorId.get(id), vueltas = 0; while (a?.padre && areaPorId.has(a.padre) && vueltas++ < 25) a = areaPorId.get(a.padre); return a?.id || id; };
    const porId = new Map(equipos.map((e) => [e.id, e]));

    const clienteDe: Record<string, string> = {};
    const cuenta = new Map<string, number>();
    for (const e of equipos) {
        const nvrId = e.deviceType === "NVR" ? e.id : (canales[e.ip]?.nvrId || null);
        const area = equipoArea[e.id] || (nvrId ? equipoArea[nvrId] : undefined);
        const cliente = area ? `area:${raizDe(area)}` : nvrId && porId.has(nvrId) ? `nvr:${nvrId}` : SIN_CLIENTE;
        clienteDe[e.id] = cliente;
        cuenta.set(cliente, (cuenta.get(cliente) || 0) + 1);
    }
    const clientes: ClienteBandeja[] = [...cuenta.entries()].map(([id, n]) => {
        const ficha = fichas[id] || FICHA_VACIA;
        if (id.startsWith("area:")) { const a = areaPorId.get(id.slice(5)); return { id, nombre: ficha.nombre || a?.nombre || "Área", color: a?.color || null, origen: "area" as const, equipos: n, ficha }; }
        if (id.startsWith("nvr:")) return { id, nombre: ficha.nombre || porId.get(id.slice(4))?.name || "Grabador", color: null, origen: "grabador" as const, equipos: n, ficha };
        return { id, nombre: "Sin cliente", color: null, origen: "ninguno" as const, equipos: n, ficha: FICHA_VACIA };
    }).sort((a, b) => (a.origen === "ninguno" ? 1 : b.origen === "ninguno" ? -1 : a.nombre.localeCompare(b.nombre, "es")));
    return { clientes, clienteDe };
}
