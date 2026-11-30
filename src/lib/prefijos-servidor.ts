/**
 * Los prefijos observados y la corrección en sombra, del lado de la base (28/11). La cuenta y las
 * reglas están en lib/prefijos-observados; acá sólo se trae y se guarda.
 *
 * La vuelta la pide el proceso de despachos cada pocos minutos (igual que la auditoría de lotes):
 *   1. Agrupa las lecturas de los últimos 90 días por chapa (medido en el lab: 111 ms, 20.654 textos).
 *   2. Guarda los prefijos observados en una clave de Setting (son unos cuatrocientos renglones).
 *   3. Mira los eventos nuevos desde la última vuelta y anota las correcciones que HABRÍA hecho.
 *
 *   4. Les da el veredicto a las que OmniVision ya miró (30/11): la doble verificación relee la foto
 *      a los pocos segundos, así que para la vuelta siguiente el segundo lector ya contestó.
 *
 * No toca ningún evento: escribe sólo en `CorreccionSombra` y en dos claves de Setting.
 */
import { prisma } from "@/lib/prisma";
import { DIAS_OBSERVADOS, JUEZ_OMNIVISION, LECTURAS_CONOCIDA, juicioDeOmniVision, relecturaSirve, resumirPrefijos, sugerirPorPrefijo, type Conocida, type ConteoChapa, type ResumenPrefijos } from "@/lib/prefijos-observados";

const CLAVE_OBSERVADOS = "PREFIJOS_OBSERVADOS";
const CLAVE_CURSOR = "PREFIJOS_SOMBRA_CURSOR";
/** La primera vuelta mira hacia atrás esto, para que haya qué revisar desde el primer día. */
const PRIMERA_VUELTA_DIAS = 14;
/** Cuántos eventos se miran por vuelta: si hay atraso, se pone al día en las siguientes. */
const EVENTOS_POR_VUELTA = 3000;
/** Cuántas correcciones sin veredicto se le preguntan a OmniVision por vuelta (las más nuevas primero). */
const JUZGAR_POR_VUELTA = 2000;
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

/**
 * Lo que leyó OmniVision en la foto de cada corrección, y su veredicto (30/11). El criterio está en
 * `juicioDeOmniVision`; acá se junta cada corrección con la relectura de su evento.
 *
 * Dos cosas, y por separado:
 *   1. COPIA lo que leyó OmniVision a la corrección. La relectura se borra a los días (son fotos de
 *      vehículos) y el veredicto tiene que poder explicarse después: visto al desplegar esto, dos
 *      correcciones que OmniVision habría juzgado perdieron su relectura en diez minutos.
 *   2. Da el VEREDICTO donde no hay ninguno, y lo vuelve a comprobar al escribir: lo que dijo una
 *      persona no se pisa nunca.
 *
 * Las que OmniVision todavía no miró quedan como estaban y se le vuelven a preguntar en la vuelta
 * siguiente —la relectura puede llegar después que la corrección—.
 */
export async function juzgarConOmniVision(db: Pick<typeof prisma, "correccionSombra" | "relectura"> = prisma): Promise<{ miradas: number; copiadas: number; bien: number; mal: number }> {
    const sin = await db.correccionSombra.findMany({ where: { omniEstado: null }, orderBy: { cuando: "desc" }, take: JUZGAR_POR_VUELTA, select: { id: true, eventoId: true, leida: true, sugerida: true } });
    const cuenta = { miradas: sin.length, copiadas: 0, bien: 0, mal: 0 };
    if (!sin.length) return cuenta;
    const rel = await db.relectura.findMany({ where: { accessEventId: { in: sin.map((c) => c.eventoId) } }, select: { accessEventId: true, estado: true, plate: true, confianza: true } });
    const por = new Map(rel.map((r) => [r.accessEventId, r]));
    const ids: Record<"bien" | "mal", string[]> = { bien: [], mal: [] };
    for (const c of sin) {
        const r = por.get(c.eventoId);
        if (!relecturaSirve(r) || !r) continue;
        await db.correccionSombra.update({ where: { id: c.id }, data: { omniEstado: r.estado, omniPlate: r.plate, omniConfianza: r.confianza } });
        cuenta.copiadas++;
        const v = juicioDeOmniVision(c.leida, c.sugerida, r).veredicto;
        if (v) ids[v].push(c.id);
    }
    const ahora = new Date();
    for (const v of ["bien", "mal"] as const) {
        if (!ids[v].length) continue;
        cuenta[v] = (await db.correccionSombra.updateMany({ where: { id: { in: ids[v] }, veredicto: null }, data: { veredicto: v, revisadaPor: JUEZ_OMNIVISION, revisadaAt: ahora } })).count;
    }
    return cuenta;
}

/** Una vuelta: recalcula los prefijos observados y anota en sombra lo que habría corregido en los eventos nuevos. */
export async function vueltaDePrefijos(): Promise<{ prefijos: number; nuevos: number; mirados: number; anotadas: number; alDia: boolean; juzgadas: number }> {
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
    // El veredicto no puede tirar la vuelta: si falla, las correcciones quedan sin revisar y se prueba en la siguiente.
    const j = await juzgarConOmniVision().catch((e) => { console.error("[prefijos] OmniVision no pudo dar veredictos:", e instanceof Error ? e.message : e); return { miradas: 0, copiadas: 0, bien: 0, mal: 0 }; });
    return { prefijos: resumen.prefijos.length, nuevos: resumen.prefijos.filter((p) => p.estado === "nuevo").length, mirados: eventos.length, anotadas: r.count, alDia: eventos.length < EVENTOS_POR_VUELTA, juzgadas: j.bien + j.mal };
}
