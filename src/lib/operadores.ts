import { prisma } from "@/lib/prisma";
import { avisarPorSocket } from "@/lib/avisar";
import { debeSoltar, estadoInicial, estadoVisible, pausaLarga, textoDeEstado, topePausaMs, EQUIPO_VENTANA_MS, type EstadoGuardado, type EstadoVisible } from "@/lib/operadores-reglas";

/**
 * El estado de los operadores, en la base (las reglas están en lib/operadores-reglas). Lo que tiene cada
 * uno sigue saliendo de AlarmaAtendida.operador y ClienteTomado: acá sólo se sabe si está, y se devuelve a la
 * cola lo de quien se puso en pausa o se fue.
 */
export type Companero = { operador: string; estado: EstadoVisible; motivo: string | null; desde: string; casos: number };

/** El panel de `yo` sigue abierto. La primera vez lo da de alta con su estado inicial. */
export async function latir(yo: string, esAdmin: boolean): Promise<{ estado: EstadoVisible; motivo: string | null; desde: string }> {
    const ahora = new Date();
    const f = await prisma.operadorEstado.upsert({ where: { operador: yo }, update: { latido: ahora, caido: false }, create: { operador: yo, estado: estadoInicial(esAdmin), latido: ahora, desde: ahora } });
    return { estado: estadoVisible(f, ahora.getTime()), motivo: f.motivo, desde: f.desde.toISOString() };
}

/** Todo lo que `operador` tenía sin resolver queda sin dueño, y sus clientes, libres. → cuántos eventos volvieron a la cola */
export async function liberarDeOperador(operador: string): Promise<number> {
    const r = await prisma.alarmaAtendida.updateMany({ where: { operador, atendida: false }, data: { operador: null, operadorDesde: null } });
    await prisma.clienteTomado.deleteMany({ where: { operador } });
    return r.count;
}

/** `yo` cambia su estado. Al ponerse en pausa, lo suyo vuelve a la cola en el acto y los demás se enteran. */
export async function ponerEstado(yo: string, estado: EstadoGuardado, motivo: string | null): Promise<{ liberados: number }> {
    const ahora = new Date();
    const previo = await prisma.operadorEstado.findUnique({ where: { operador: yo } });
    await prisma.operadorEstado.upsert({
        where: { operador: yo },
        update: { estado, motivo: estado === "PAUSA" ? motivo : null, desde: previo?.estado === estado ? previo.desde : ahora, latido: ahora, caido: false, avisoPausa: null },
        create: { operador: yo, estado, motivo: estado === "PAUSA" ? motivo : null, desde: ahora, latido: ahora },
    });
    const liberados = estado === "PAUSA" ? await liberarDeOperador(yo) : 0;
    if (previo?.estado !== estado || liberados) {
        const v: EstadoVisible = estado === "PAUSA" ? "pausa" : estado === "FUERA" ? "fuera" : "disponible";
        avisarPorSocket("operador_estado", { operador: yo, estado: v, motivo, liberados, texto: textoDeEstado({ operador: yo, estado: v, motivo, liberados }) });
    }
    return { liberados };
}

/** Quien toma algo estando en pausa vuelve a estar disponible: no se puede atender y estar en pausa a la vez. */
export async function reanudarSiEnPausa(yo: string): Promise<void> {
    const f = await prisma.operadorEstado.findUnique({ where: { operador: yo }, select: { estado: true } }).catch(() => null);
    if (f?.estado === "PAUSA") await ponerEstado(yo, "DISPONIBLE", null);
}

/**
 * La vuelta de control: lo de quien se desconectó (o quedó en pausa con algo a su nombre) vuelve a la cola, y
 * la pausa que se pasó del tope se avisa una vez. La llama la consola en cada consulta; corre a lo sumo cada 5 s.
 */
let ultima = 0;
export async function revisarOperadores(): Promise<void> {
    if (Date.now() - ultima < 5_000) return;
    ultima = Date.now();
    const ahora = Date.now();
    const [filas, tope] = await Promise.all([
        prisma.operadorEstado.findMany({ where: { latido: { gte: new Date(ahora - EQUIPO_VENTANA_MS) } } }),
        prisma.setting.findUnique({ where: { key: "CASOS_PAUSA_MAX_MIN" } }).then((f) => topePausaMs(f?.value)).catch(() => topePausaMs(null)),
    ]);
    for (const f of filas) {
        const v = estadoVisible(f, ahora);
        if (v === "desconectado" && !f.caido) {
            const liberados = await liberarDeOperador(f.operador);
            await prisma.operadorEstado.update({ where: { operador: f.operador }, data: { caido: true } }).catch(() => null);
            avisarPorSocket("operador_estado", { operador: f.operador, estado: v, liberados, texto: textoDeEstado({ operador: f.operador, estado: v, liberados }) });
        } else if (debeSoltar(v)) {
            // Red de seguridad: no debería quedarle nada, pero si le quedó (un reparto que corrió justo), vuelve a la cola.
            if (await prisma.clienteTomado.count({ where: { operador: f.operador } })) await liberarDeOperador(f.operador);
        }
        if (pausaLarga(f, ahora, tope)) {
            await prisma.operadorEstado.update({ where: { operador: f.operador }, data: { avisoPausa: new Date() } }).catch(() => null);
            const min = Math.round((ahora - f.desde.getTime()) / 60_000);
            avisarPorSocket("pausa_larga", { operador: f.operador, minutos: min, texto: `${f.operador} lleva ${min} min en pausa${f.motivo ? ` (${f.motivo})` : ""}` });
        }
    }
}

/** Quién está en el turno y con cuánto. */
export async function equipoDeOperadores(): Promise<Companero[]> {
    const ahora = Date.now();
    const [filas, casos] = await Promise.all([
        prisma.operadorEstado.findMany({ where: { latido: { gte: new Date(ahora - EQUIPO_VENTANA_MS) } }, orderBy: { operador: "asc" } }),
        prisma.alarmaAtendida.groupBy({ by: ["operador"], where: { atendida: false, operador: { not: null }, ts: { gte: new Date(ahora - 24 * 3_600_000) } }, _count: { _all: true } }).catch(() => []),
    ]);
    const n = new Map((casos as { operador: string | null; _count: { _all: number } }[]).map((c) => [c.operador, c._count._all]));
    return filas.map((f) => ({ operador: f.operador, estado: estadoVisible(f, ahora), motivo: f.motivo, desde: f.desde.toISOString(), casos: n.get(f.operador) || 0 }));
}
