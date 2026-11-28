/**
 * Los prefijos observados y la corrección en sombra, del lado de la base (28/11). La cuenta y las
 * reglas están en lib/prefijos-observados; acá sólo se trae y se guarda.
 *
 * La vuelta la pide el proceso de despachos cada pocos minutos (igual que la auditoría de lotes):
 *   1. Agrupa las lecturas de los últimos 90 días por chapa (medido en el lab: 111 ms, 20.654 textos).
 *   2. Guarda los prefijos observados en una clave de Setting (son unos cuatrocientos renglones).
 *   3. Mira los eventos nuevos desde la última vuelta y anota las correcciones que HABRÍA hecho.
 *
 * No toca ningún evento: escribe sólo en `CorreccionSombra` y en dos claves de Setting.
 */
import { prisma } from "@/lib/prisma";
import { DIAS_OBSERVADOS, LECTURAS_CONOCIDA, resumirPrefijos, sugerirPorPrefijo, type Conocida, type ConteoChapa, type ResumenPrefijos } from "@/lib/prefijos-observados";

const CLAVE_OBSERVADOS = "PREFIJOS_OBSERVADOS";
const CLAVE_CURSOR = "PREFIJOS_SOMBRA_CURSOR";
/** La primera vuelta mira hacia atrás esto, para que haya qué revisar desde el primer día. */
const PRIMERA_VUELTA_DIAS = 14;
/** Cuántos eventos se miran por vuelta: si hay atraso, se pone al día en las siguientes. */
const EVENTOS_POR_VUELTA = 3000;
const limpia = (p: unknown) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export type ObservadosGuardados = ResumenPrefijos & { calculadoAt: string; dias: number; textos: number };

/** Las lecturas de los últimos 90 días por chapa, y las chapas del padrón. */
async function traer(): Promise<{ conteos: ConteoChapa[]; padron: Set<string> }> {
    const desde = new Date(Date.now() - DIAS_OBSERVADOS * 86_400_000);
    const [leidas, creds, autos] = await Promise.all([
        prisma.accessEvent.groupBy({ by: ["plateDetected"], where: { accessType: "PLATE", timestamp: { gte: desde }, plateDetected: { not: null } }, _count: { _all: true }, _min: { timestamp: true }, _max: { timestamp: true } }),
        prisma.credential.findMany({ where: { type: "PLATE" }, select: { value: true } }),
        prisma.vehicle.findMany({ select: { plate: true } }),
    ]);
    // Dos textos pueden limpiar a la misma chapa («SBC 1234» y «SBC1234»): se suman.
    const por = new Map<string, ConteoChapa>();
    for (const l of leidas) {
        const p = limpia(l.plateDetected);
        if (!p) continue;
        const v = por.get(p) || { plate: p, lecturas: 0, primera: null, ultima: null };
        v.lecturas += l._count._all;
        const a = l._min.timestamp?.toISOString() || null, b = l._max.timestamp?.toISOString() || null;
        if (a && (!v.primera || a < v.primera)) v.primera = a;
        if (b && (!v.ultima || b > v.ultima)) v.ultima = b;
        por.set(p, v);
    }
    return { conteos: [...por.values()], padron: new Set([...creds.map((c) => c.value), ...autos.map((a) => a.plate)].map(limpia).filter(Boolean)) };
}

/** Las chapas contra las que se corrige: el padrón y las que se leyeron varias veces. */
function conocidasDe(conteos: ConteoChapa[], padron: Set<string>): Conocida[] {
    const lect = new Map(conteos.map((c) => [c.plate, c.lecturas]));
    const out = new Map<string, Conocida>();
    for (const p of padron) out.set(p, { plate: p, padron: true, lecturas: lect.get(p) || 0 });
    for (const c of conteos) if (c.lecturas >= LECTURAS_CONOCIDA && !out.has(c.plate)) out.set(c.plate, { plate: c.plate, padron: false, lecturas: c.lecturas });
    return [...out.values()];
}

/** Lo último que se guardó de los prefijos observados, o null si todavía no hubo ninguna vuelta. */
export async function leerObservados(): Promise<ObservadosGuardados | null> {
    const f = await prisma.setting.findUnique({ where: { key: CLAVE_OBSERVADOS } });
    if (!f?.value) return null;
    try { return JSON.parse(f.value) as ObservadosGuardados; } catch { return null; }
}

/** Una vuelta: recalcula los prefijos observados y anota en sombra lo que habría corregido en los eventos nuevos. */
export async function vueltaDePrefijos(): Promise<{ prefijos: number; nuevos: number; mirados: number; anotadas: number; alDia: boolean }> {
    const { conteos, padron } = await traer();
    const resumen = resumirPrefijos(conteos);
    const guardar: ObservadosGuardados = { ...resumen, calculadoAt: new Date().toISOString(), dias: DIAS_OBSERVADOS, textos: conteos.length };
    await prisma.setting.upsert({ where: { key: CLAVE_OBSERVADOS }, update: { value: JSON.stringify(guardar) }, create: { key: CLAVE_OBSERVADOS, value: JSON.stringify(guardar) } });

    const cursor = await prisma.setting.findUnique({ where: { key: CLAVE_CURSOR } });
    const desde = cursor?.value && !isNaN(+new Date(cursor.value)) ? new Date(cursor.value) : new Date(Date.now() - PRIMERA_VUELTA_DIAS * 86_400_000);
    const eventos = await prisma.accessEvent.findMany({
        where: { accessType: "PLATE", timestamp: { gt: desde }, plateDetected: { not: null } },
        orderBy: { timestamp: "asc" }, take: EVENTOS_POR_VUELTA, select: { id: true, timestamp: true, deviceId: true, plateDetected: true },
    });
    const propias = new Map(conteos.map((c) => [c.plate, c.lecturas]));
    const conocidas = conocidasDe(conteos, padron);
    const filas = [];
    for (const e of eventos) {
        const leida = limpia(e.plateDetected);
        if (!leida || padron.has(leida)) continue;
        const s = sugerirPorPrefijo(leida, { propias: propias.get(leida) || 1, dosLetras: resumen.dosLetras, conocidas });
        if (s) filas.push({ eventoId: e.id, cuando: e.timestamp, deviceId: e.deviceId, leida, sugerida: s.sugerida, costo: s.costo, motivo: s.motivo, padron: s.padron, lecturas: s.lecturas });
    }
    const r = filas.length ? await prisma.correccionSombra.createMany({ data: filas, skipDuplicates: true }) : { count: 0 };
    if (eventos.length) {
        const hasta = eventos[eventos.length - 1].timestamp.toISOString();
        await prisma.setting.upsert({ where: { key: CLAVE_CURSOR }, update: { value: hasta }, create: { key: CLAVE_CURSOR, value: hasta } });
    }
    return { prefijos: resumen.prefijos.length, nuevos: resumen.prefijos.filter((p) => p.estado === "nuevo").length, mirados: eventos.length, anotadas: r.count, alDia: eventos.length < EVENTOS_POR_VUELTA };
}
