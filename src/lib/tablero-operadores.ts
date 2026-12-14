import { prisma } from "@/lib/prisma";
import { equipoDeOperadores, type Companero } from "@/lib/operadores";
import { clienteDeCamaras } from "@/lib/casos-cliente";
import { percentil, resumenPorOperador } from "@/lib/tablero-reglas";

/**
 * El tablero de supervisor (colas de operadores, etapa 4, 14/12/2026): quién está y con qué, cómo viene la
 * cola y cuánto se tarda en decidir. Todo sale de lo que ya se guarda (AlarmaAtendida, ClienteTomado,
 * AlarmaGestion, Detection): no hay contadores aparte que se puedan desfasar.
 */
export type Tablero = {
    equipo: (Companero & { clientes: { id: string; nombre: string; eventos: number; auto: boolean; visto: boolean; desde: string }[] })[];
    cola: { sinDueno: number; masViejoMin: number | null; asignadosSinAbrir: number; clientesSinDueno: { id: string; nombre: string; eventos: number }[] };
    hoy: { decididos: number; medianaSeg: number | null; p90Seg: number | null; porOperador: ReturnType<typeof resumenPorOperador> };
};

const inicioDelDia = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

export async function tableroDeOperadores(): Promise<Tablero> {
    const ahora = Date.now();
    const [equipo, de, tomados, pend, gestion, decididas] = await Promise.all([
        equipoDeOperadores(),
        clienteDeCamaras(),
        prisma.clienteTomado.findMany(),
        prisma.detection.findMany({ where: { acknowledged: false, type: { notIn: ["MOTION", "CENTRAL"] }, timestamp: { gte: new Date(ahora - 24 * 3_600_000) } }, select: { id: true, deviceId: true, timestamp: true }, orderBy: { timestamp: "asc" }, take: 3000 }),
        prisma.alarmaGestion.groupBy({ by: ["por", "accion"], where: { ts: { gte: inicioDelDia() } }, _count: { _all: true } }),
        prisma.detection.findMany({ where: { timestamp: { gte: inicioDelDia() }, acknowledged: true, ackKind: { in: ["real", "false"] }, ackAt: { not: null } }, select: { timestamp: true, ackAt: true }, take: 5000, orderBy: { timestamp: "desc" } }),
    ]);
    const filas = pend.length ? await prisma.alarmaAtendida.findMany({ where: { clave: { in: pend.map((d) => `d:${d.id}`) } }, select: { clave: true, operador: true, atendida: true } }) : [];
    const fila = new Map(filas.map((f) => [f.clave, f]));
    const vivos = pend.filter((d) => !fila.get(`d:${d.id}`)?.atendida).map((d) => ({ ts: d.timestamp, cliente: d.deviceId ? de[d.deviceId] || null : null, operador: fila.get(`d:${d.id}`)?.operador || null }));
    const nombreDe = new Map(Object.values(de).filter(Boolean).map((c) => [c!.id, c!.nombre]));

    const sin = vivos.filter((v) => !v.operador);
    const porCliente = new Map<string, number>();
    for (const v of sin) if (v.cliente) porCliente.set(v.cliente.id, (porCliente.get(v.cliente.id) || 0) + 1);
    const tiempos = decididas.map((d) => (d.ackAt!.getTime() - d.timestamp.getTime()) / 1000).filter((s) => s >= 0);

    return {
        equipo: equipo.map((c) => ({
            ...c,
            clientes: tomados.filter((t) => t.operador === c.operador).map((t) => ({ id: t.clienteId, nombre: nombreDe.get(t.clienteId) || "Cliente", eventos: vivos.filter((v) => v.operador === c.operador && v.cliente?.id === t.clienteId).length, auto: t.auto, visto: !!t.visto, desde: t.desde.toISOString() })),
        })),
        cola: {
            sinDueno: sin.length,
            masViejoMin: sin.length ? Math.round((ahora - sin[0].ts.getTime()) / 60_000) : null,
            asignadosSinAbrir: tomados.filter((t) => t.auto && !t.visto).length,
            clientesSinDueno: [...porCliente.entries()].map(([id, eventos]) => ({ id, nombre: nombreDe.get(id) || "Cliente", eventos })).sort((a, b) => b.eventos - a.eventos),
        },
        hoy: { decididos: tiempos.length, medianaSeg: percentil(tiempos, 50), p90Seg: percentil(tiempos, 90), porOperador: resumenPorOperador(gestion.map((g) => ({ por: g.por, accion: g.accion, n: g._count._all }))) },
    };
}

/** Un supervisor le pasa un cliente a un operador: lo pendiente de ese cliente (sin dueño o del dueño anterior) queda a su nombre. */
export async function reasignarCliente(clienteId: string, a: string, por: string): Promise<{ ok: boolean; motivo?: string; cuantas?: number }> {
    const de = await clienteDeCamaras();
    const camaras = Object.keys(de).filter((id) => de[id]?.id === clienteId);
    if (!camaras.length) return { ok: false, motivo: "Ese cliente no tiene cámaras." };
    const destino = await prisma.operadorEstado.findUnique({ where: { operador: a } });
    if (!destino) return { ok: false, motivo: `${a} no figura en el turno.` };
    const previo = await prisma.clienteTomado.findUnique({ where: { clienteId } });
    const dets = await prisma.detection.findMany({ where: { deviceId: { in: camaras }, acknowledged: false, type: { notIn: ["MOTION", "CENTRAL"] }, timestamp: { gte: new Date(Date.now() - 24 * 3_600_000) } }, select: { id: true }, take: 2000 });
    const claves = dets.map((d) => `d:${d.id}`);
    const filas = claves.length ? await prisma.alarmaAtendida.findMany({ where: { clave: { in: claves } }, select: { clave: true, operador: true, atendida: true } }) : [];
    const fila = new Map(filas.map((f) => [f.clave, f]));
    const mover = claves.filter((c) => { const f = fila.get(c); return !f?.atendida && (!f?.operador || f.operador === previo?.operador); });
    const ahora = new Date();
    const nuevas = mover.filter((c) => !fila.has(c));
    if (nuevas.length) await prisma.alarmaAtendida.createMany({ data: nuevas.map((clave) => ({ clave, atendida: false, operador: a, operadorDesde: ahora, por })), skipDuplicates: true });
    const viejas = mover.filter((c) => fila.has(c));
    if (viejas.length) await prisma.alarmaAtendida.updateMany({ where: { clave: { in: viejas }, atendida: false }, data: { operador: a, operadorDesde: ahora } });
    // Queda como asignado y sin abrir: si el destinatario no lo mira, el reparto lo vuelve a ofrecer.
    await prisma.clienteTomado.upsert({ where: { clienteId }, update: { operador: a, desde: ahora, actividad: ahora, auto: true, visto: null, intentos: null }, create: { clienteId, operador: a, auto: true } });
    const nombre = de[camaras[0]]?.nombre || "Cliente";
    await prisma.alarmaGestion.create({ data: { clave: `c:${clienteId}`, accion: "PASO", por, detalle: `reasignó ${nombre} a ${a}${previo ? ` (lo tenía ${previo.operador})` : ""} · ${mover.length} eventos` } }).catch(() => null);
    const { avisarPorSocket } = await import("@/lib/avisar");
    avisarPorSocket("caso_tomado", { clienteId, cliente: nombre, operador: a, cuantas: mover.length, auto: true, texto: `${por} le asignó ${nombre} a ${a}${mover.length ? ` · ${mover.length} evento${mover.length !== 1 ? "s" : ""}` : ""}` });
    return { ok: true, cuantas: mover.length };
}
