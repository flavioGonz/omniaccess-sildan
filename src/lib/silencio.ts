import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { avisarDeVarios, ensureAlert, resolveAlert } from "@/lib/device-health";
import { agruparCallados, DIAS_BASE, juzgar, lapsoLegible, ritmoDe, type Ritmo } from "@/lib/latido";
import { CANAL_DICE, type Canal, type Latido } from "@/lib/silencio-dice";

/**
 * ¿Cada cámara está reportando? (21/10, Nico: «saber si cada cámara está reportando de verdad»).
 *
 * La salud medía si la cámara RESPONDE (ISAPI, RTSP), no si sus eventos LLEGAN. Una cámara podía
 * estar en verde y muda: le pasó a Otto Villa, con el cruce de línea prendido y cero eventos en tres
 * días porque la red no la dejaba llamar. Acá se mira el último evento real de cada equipo:
 *  · lecturas de acceso (AccessEvent) y de seguimiento (PlateSighting) para las LPR;
 *  · detecciones (Detection: cruces de línea, zonas) para las de intrusión.
 *
 * Alerta («silencio») cuando una cámara que reporta normalmente deja de hacerlo. Desde el 15/12
 * lo decide el ritmo de cada equipo (lib/latido, más abajo); los topes fijos quedan de techo:
 *  · una LPR de acceso, sin lecturas en SALUD_SILENCIO.lprHoras (8 h por defecto);
 *  · una de intrusión que tuvo eventos en los últimos 30 días, sin ninguno en intrusionHoras (72 h:
 *    una perimetral tranquila puede pasar días sin cruces, pero tres sin uno es raro).
 * Las que nunca reportaron no alertan (no se sabe si deberían); las apagadas por área tampoco.
 */
export type UltimoEvento = { ts: Date; fuente: "acceso" | "seguimiento" | "deteccion" };
const DIAS_MIRA = 30;

export async function ultimosEventos(ids?: string[]): Promise<Map<string, UltimoEvento>> {
    const desde = new Date(Date.now() - DIAS_MIRA * 864e5);
    const filtro = ids?.length ? { deviceId: { in: ids } } : { deviceId: { not: null } };
    const [acc, seg, det] = await Promise.all([
        prisma.accessEvent.groupBy({ by: ["deviceId"], where: { ...filtro, timestamp: { gte: desde } } as any, _max: { timestamp: true } }).catch(() => [] as any[]),
        prisma.plateSighting.groupBy({ by: ["deviceId"], where: { ...filtro, timestamp: { gte: desde } } as any, _max: { timestamp: true } }).catch(() => [] as any[]),
        prisma.detection.groupBy({ by: ["deviceId"], where: { ...filtro, timestamp: { gte: desde } } as any, _max: { timestamp: true } }).catch(() => [] as any[]),
    ]);
    const out = new Map<string, UltimoEvento>();
    const sumar = (filas: any[], fuente: UltimoEvento["fuente"]) => {
        for (const f of filas) {
            const ts: Date | null = f?._max?.timestamp || null;
            if (!f.deviceId || !ts) continue;
            const ya = out.get(f.deviceId);
            if (!ya || ya.ts < ts) out.set(f.deviceId, { ts, fuente });
        }
    };
    sumar(acc, "acceso"); sumar(seg, "seguimiento"); sumar(det, "deteccion");
    return out;
}

const DEFECTO = { lprHoras: 8, intrusionHoras: 72 };
async function umbrales() {
    try { const v = (await prisma.setting.findUnique({ where: { key: "SALUD_SILENCIO" } }))?.value; return { ...DEFECTO, ...(v ? JSON.parse(v) : {}) }; }
    catch { return DEFECTO; }
}

// ─── El latido (15/12): cada equipo contra su propio ritmo ──────────────────────────────────
//
// El tope fijo de arriba avisó el corte del 14/12 ocho horas tarde. Ahora es el techo, y lo que
// decide casi siempre es el ritmo del equipo (lib/latido). Tres cosas más que salieron de ese día:
//
//  · CADA CANAL POR SEPARADO. Antes se miraba el evento más nuevo de cualquier fuente: dos lecturas
//    del seguimiento por video tapaban que las del ANPR habían dejado de llegar. Acceso (lo que la
//    cámara manda), seguimiento (lo que lee nuestro motor) y analíticas son integraciones distintas
//    y se pueden caer por separado.
//  · LO RECUPERADO NO CUENTA. Las lecturas traídas después de la memoria de la cámara
//    (porque.origen = "memoria-camara") no llegaron solas: contarlas cerró la alerta el 15/12
//    mientras la cámara seguía muda.
//  · LOS QUE SE CALLAN JUNTOS, EN UN AVISO, que apunta a lo que tienen en común.

const CANALES: Canal[] = ["acceso", "seguimiento", "deteccion"];

type FilaHora = { id: string; dia: string; hora: number; n: number };
type FilaUltimo = { id: string; ts: Date };
const DESDE_BASE = Prisma.sql`now() AT TIME ZONE 'UTC' - make_interval(days => ${DIAS_BASE}::int)`;
const DESDE_MIRA = Prisma.sql`now() AT TIME ZONE 'UTC' - make_interval(days => ${DIAS_MIRA}::int)`;
const NO_RECUPERADA = Prisma.sql`(porque IS NULL OR porque->>'origen' IS DISTINCT FROM 'memoria-camara')`;
const TABLA: Record<Canal, { tabla: Prisma.Sql; filtro: Prisma.Sql }> = {
    acceso: { tabla: Prisma.sql`"AccessEvent"`, filtro: NO_RECUPERADA },
    seguimiento: { tabla: Prisma.sql`"PlateSighting"`, filtro: Prisma.sql`true` },
    deteccion: { tabla: Prisma.sql`"Detection"`, filtro: Prisma.sql`true` },
};

/** El ritmo cambia despacio: se recalcula una vez por hora y no en cada vuelta. */
let ritmos: { al: number; de: Map<string, Ritmo> } | null = null;
const clave = (id: string, canal: Canal) => `${canal}:${id}`;
async function leerRitmos(): Promise<Map<string, Ritmo>> {
    if (ritmos && Date.now() - ritmos.al < 3600_000) return ritmos.de;
    const de = new Map<string, Ritmo>();
    for (const canal of CANALES) {
        const { tabla, filtro } = TABLA[canal];
        const filas = await prisma.$queryRaw<FilaHora[]>`SELECT "deviceId" AS id, to_char("timestamp", 'YYYY-MM-DD') AS dia, extract(hour from "timestamp")::int AS hora, count(*)::int AS n
            FROM ${tabla} WHERE "deviceId" IS NOT NULL AND "timestamp" > ${DESDE_BASE} AND ${filtro} GROUP BY 1, 2, 3`.catch((e) => { console.error(`[latido] no se pudo leer el ritmo de ${canal}:`, e?.message); return [] as FilaHora[]; });
        const porEquipo = new Map<string, FilaHora[]>();
        for (const f of filas) { const l = porEquipo.get(f.id); if (l) l.push(f); else porEquipo.set(f.id, [f]); }
        for (const [id, l] of porEquipo) de.set(clave(id, canal), ritmoDe(l));
    }
    ritmos = { al: Date.now(), de };
    return de;
}
async function leerUltimos(): Promise<Map<string, Date>> {
    const de = new Map<string, Date>();
    for (const canal of CANALES) {
        const { tabla, filtro } = TABLA[canal];
        const filas = await prisma.$queryRaw<FilaUltimo[]>`SELECT "deviceId" AS id, max("timestamp") AS ts FROM ${tabla}
            WHERE "deviceId" IS NOT NULL AND "timestamp" > ${DESDE_MIRA} AND ${filtro} GROUP BY 1`.catch((e) => { console.error(`[latido] no se pudo leer el último evento de ${canal}:`, e?.message); return [] as FilaUltimo[]; });
        for (const f of filas) if (f.ts) de.set(clave(f.id, canal), new Date(f.ts));
    }
    return de;
}

const horaUy = (d: Date) => d.toLocaleString("es-UY", { timeZone: "America/Montevideo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

/** El latido de cada equipo en cada canal por el que mandó algo en los últimos 30 días. */
export async function leerLatidos(): Promise<Latido[]> {
    const u = await umbrales();
    const { equiposApagados } = await import("@/lib/apagado");
    const [apagados, equipos, ultimos, ritmo, caidos] = await Promise.all([
        equiposApagados(),
        prisma.device.findMany({ where: { deviceType: { in: ["LPR_CAMERA", "LPR_INTERIOR", "CAMERA"] as any } }, select: { id: true, name: true, deviceType: true } }),
        leerUltimos(), leerRitmos(),
        prisma.deviceAlert.findMany({ where: { active: true, type: "offline" }, select: { deviceId: true } }),
    ]);
    const sinRespuesta = new Set(caidos.map((c) => c.deviceId));
    const ahora = new Date();
    const out: Latido[] = [];
    for (const d of equipos) {
        const techo = String(d.deviceType) === "LPR_CAMERA" ? u.lprHoras : u.intrusionHoras;
        // El techo fijo se mide contra el evento más nuevo de CUALQUIER canal, como siempre: un canal
        // esporádico (una analítica que salta dos veces por semana) no puede avisar por viejo él solo.
        const masNuevo = Math.max(0, ...CANALES.map((c) => ultimos.get(clave(d.id, c))?.getTime() || 0));
        for (const canal of CANALES) {
            const ult = ultimos.get(clave(d.id, canal));
            if (!ult) continue;
            const j = juzgar(ult, ahora, ritmo.get(clave(d.id, canal)) || null, Infinity);
            const porTecho = ult.getTime() === masNuevo && j.minutos > techo * 60;
            const estado: Latido["estado"] = apagados.has(d.id) ? "apagado" : j.estado === "callado" || porTecho ? (sinRespuesta.has(d.id) ? "caido" : "callado") : j.estado;
            out.push({ deviceId: d.id, nombre: d.name, tipo: String(d.deviceType), canal, ultimo: ult.toISOString(), minutos: j.minutos, estado, esperados: j.esperados, porHoraAhora: j.porHoraAhora, porTecho });
        }
    }
    return out;
}

function mensajeDe(l: Latido): string {
    const ev = CANAL_DICE[l.canal].evento;
    const ritmo = l.porHoraAhora != null && l.esperados != null
        ? ` A esta hora manda unas ${Math.max(1, Math.round(l.porHoraAhora))} por hora: ya tendrían que haber llegado unas ${Math.round(l.esperados)}.` : "";
    return `Sin ${ev} hace ${lapsoLegible(l.minutos)} (la última, el ${horaUy(new Date(l.ultimo))}).${ritmo} El equipo responde, pero sus eventos no llegan: revisá a dónde avisa la cámara, la red de vuelta o el receptor.`;
}

export async function evaluarSilencio(): Promise<{ alertadas: number }> {
    const latidos = await leerLatidos();
    const equipos = new Map<string, { nombre: string; filas: Latido[] }>();
    for (const l of latidos) { const e = equipos.get(l.deviceId); if (e) e.filas.push(l); else equipos.set(l.deviceId, { nombre: l.nombre, filas: [l] }); }

    // Los que mandaron algo en 30 días y hoy no tienen ningún canal: «nunca reportó», como antes.
    const conLatido = new Set(equipos.keys());
    const abiertas = await prisma.deviceAlert.findMany({ where: { active: true, type: "silencio" }, select: { deviceId: true } });
    for (const a of abiertas) if (!conLatido.has(a.deviceId)) await resolveAlert(a.deviceId, "Equipo", "silencio", { silencioso: true });

    const nuevas: { l: Latido; ultimo: Date }[] = [];
    for (const [id, e] of equipos) {
        // El seguimiento por video no abre alerta por ritmo: se apaga y se prende por cámara desde el
        // panel, y un canal apagado a propósito avisaría durante un mes. Se muestra en la pantalla, y
        // que el motor mire y no lea ya lo vigila el vigía. Por el techo fijo cuenta, como siempre.
        const callados = e.filas.filter((f) => f.estado === "callado" && (f.canal !== "seguimiento" || f.porTecho));
        if (e.filas.some((f) => f.estado === "apagado")) { await resolveAlert(id, e.nombre, "silencio", { silencioso: true }); continue; }
        // Sin respuesta: el aviso de «offline» ya salió y lo explica; dos avisos por lo mismo es ruido.
        if (e.filas.some((f) => f.estado === "caido")) continue;
        if (!callados.length) { await resolveAlert(id, e.nombre, "silencio"); continue; }
        // El canal que más debería estar mandando es el que se nombra.
        const peor = callados.sort((a, b) => (b.esperados ?? 0) - (a.esperados ?? 0))[0];
        if (await ensureAlert(id, e.nombre, "silencio", "warning", mensajeDe(peor), { sinAviso: true })) nuevas.push({ l: peor, ultimo: new Date(peor.ultimo) });
    }

    for (const grupo of agruparCallados(nuevas)) {
        if (grupo.length === 1) {
            const { l } = grupo[0];
            await avisarDeVarios([l.deviceId], `🟠 <b>ALERTA · ${l.nombre}</b>\n${mensajeDe(l)}`);
        } else {
            const nombres = grupo.map((g) => g.l.nombre).join(", ");
            await avisarDeVarios(grupo.map((g) => g.l.deviceId),
                `🟠 <b>ALERTA · ${grupo.length} equipos dejaron de mandar eventos a la vez</b>\n${nombres}.\nEl último evento de todos fue cerca del ${horaUy(grupo[0].ultimo)}, hace ${lapsoLegible(grupo[0].l.minutos)}, y los equipos responden. Cuando se callan juntos casi nunca son las cámaras: revisá lo que tienen en común (el receptor de eventos, el túnel o la red hasta el servidor).`);
        }
    }
    return { alertadas: nuevas.length };
}
