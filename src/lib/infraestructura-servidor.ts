/**
 * Lectura de la infraestructura de CCTV del mapa (14/12). La usan /api/infraestructura y
 * /api/infraestructura/red. Lo que viaja es lo justo para dibujar: nada de credenciales ni
 * direcciones de los equipos, sólo su id y su nombre.
 */
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";

export type PuntoInfra = { id: string; n: number; tipo: string; lat: number; lng: number; administracionId: string | null; nota: string | null };
export type CamaraInfra = {
    id: string; numero: number; puntoId: string; administracionId: string | null; deviceId: string | null; deviceName: string | null;
    rumbo: number | null; fov: number | null; alcance: number | null; orden: number; nota: string | null;
    /** La última muestra de salud de su equipo en los últimos 3 minutos. Null = sin equipo o sin dato. */
    enLinea: boolean | null;
};
export type EquipoInfra = { id: string; tipo: string; marca: string | null; modelo: string | null; puertos: number | null; cantidad: number; nota: string | null };
export type CajaInfra = {
    id: string; nombre: string; material: string; puntoId: string | null; lat: number | null; lng: number | null;
    administracionId: string | null; cabecera: boolean; nota: string | null; equipos: EquipoInfra[];
};
export type EnlaceInfra = {
    id: string; tipo: string; administracionId: string | null; desdeTipo: string; desdeId: string; hastaTipo: string; hastaId: string;
    vertices: [number, number][]; nota: string | null;
};
export type RedInfra = { cajas: CajaInfra[]; enlaces: EnlaceInfra[] };

export async function leerPuntosYCamaras(): Promise<{ puntos: PuntoInfra[]; camaras: CamaraInfra[] }> {
    const [puntos, camaras] = await Promise.all([
        prisma.puntoInstalacion.findMany({ orderBy: { n: "asc" }, select: { id: true, n: true, tipo: true, lat: true, lng: true, administracionId: true, nota: true } }),
        prisma.camaraInstalada.findMany({
            orderBy: [{ puntoId: "asc" }, { orden: "asc" }, { numero: "asc" }],
            select: { id: true, numero: true, puntoId: true, administracionId: true, deviceId: true, rumbo: true, fov: true, alcance: true, orden: true, nota: true, device: { select: { name: true } } },
        }),
    ]);
    // El estado en vivo: una sola consulta por la última muestra de cada equipo (la salud corre cada minuto).
    const ids = camaras.map((c) => c.deviceId).filter(Boolean) as string[];
    const salud = ids.length
        ? await prisma.$queryRaw<{ deviceId: string; reachable: boolean }[]>`SELECT DISTINCT ON ("deviceId") "deviceId", reachable FROM "DeviceHealthSample" WHERE "deviceId" IN (${Prisma.join(ids)}) AND ts > now() - interval '3 minutes' ORDER BY "deviceId", ts DESC`
        : [];
    const vivo = new Map(salud.map((x) => [x.deviceId, x.reachable]));
    return { puntos, camaras: camaras.map(({ device, ...c }) => ({ ...c, deviceName: device?.name ?? null, enLinea: c.deviceId ? (vivo.get(c.deviceId) ?? null) : null })) };
}

export async function leerRed(): Promise<RedInfra> {
    const [cajas, enlaces] = await Promise.all([
        prisma.cajaConexion.findMany({
            orderBy: { nombre: "asc" },
            select: {
                id: true, nombre: true, material: true, puntoId: true, lat: true, lng: true, administracionId: true, cabecera: true, nota: true,
                equipos: { orderBy: { orden: "asc" }, select: { id: true, tipo: true, marca: true, modelo: true, puertos: true, cantidad: true, nota: true } },
            },
        }),
        prisma.enlace.findMany({ select: { id: true, tipo: true, administracionId: true, desdeTipo: true, desdeId: true, hastaTipo: true, hastaId: true, vertices: true, nota: true } }),
    ]);
    return { cajas, enlaces: enlaces.map((e) => ({ ...e, vertices: Array.isArray(e.vertices) ? (e.vertices as [number, number][]) : [] })) };
}
