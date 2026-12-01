"use server";

import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { auditar } from "@/lib/centrales/sesion";
import { AJUSTE_DECISION_UNICA, olvidarAjuste } from "@/lib/decision-lpr";
import { barrerasHabilitadas } from "@/lib/barrera-omnivision";

/**
 * El interruptor de la regla única de decisión LPR y la medición que lo acompaña (30/11,
 * openspec motor-unico-decision-lpr).
 *
 * La regla única se despliega APAGADA: las cuatro maneras de leer una matrícula siguen
 * escribiendo la decisión de siempre, y en el porqué de cada evento queda anotado qué haría la
 * regla nueva cuando es distinto. Acá se cuenta eso —cuántos eventos cambiarían de decisión,
 * por qué regla y por qué camino, y cuántos avisos cambiarían de tipo— para que prenderla sea
 * una decisión con números a la vista y no una apuesta. Apagarla vuelve a lo de antes, sin
 * redesplegar.
 */

/** Sobre cuántos días se mide. Una semana cubre los días de servicio de los proveedores (lun a dom). */
const DIAS_MEDICION = 7;

export type CambioDeRegla = {
    camino: string;
    /** "decision": cambia lo que queda escrito en el evento. "aviso": sólo lo que se informa a las reglas de aviso. */
    cambia: "decision" | "aviso";
    hoy: string; nueva: string; regla: string;
    eventoHoy: string | null; eventoNuevo: string | null;
    n: number;
};
export type EstadoReglaUnica = {
    prendida: boolean;
    dias: number;
    /** Desde cuándo hay eventos con el porqué guardado (null: todavía ninguno). */
    desde: string | null;
    /** Eventos de matrícula del período, y cuántos tienen el porqué. */
    eventos: number; conPorque: number;
    /** Los que la regla única decidiría distinto, y los que sólo cambiarían de aviso. */
    cambianDecision: number; cambianAviso: number;
    cambios: CambioDeRegla[];
    /** Cuántas reglas de aviso de matrículas, activas, escuchan cada tipo de evento: son las que van a recibir otra cosa. */
    reglasAviso: { permitido: number; denegado: number; desconocido: number };
    /** Las únicas barreras que esto puede abrir distinto: cámaras leídas por el servidor con «Abre la barrera». */
    camarasQueAbren: number;
    /** El servidor tiene la llave para abrir barreras (OMNI_ABRE_BARRERAS). */
    servidorAbre: boolean;
};

export async function estadoReglaUnica(): Promise<EstadoReglaUnica> {
    const [ajuste, totales, filas, camaras, reglas] = await Promise.all([
        prisma.setting.findUnique({ where: { key: AJUSTE_DECISION_UNICA } }),
        prisma.$queryRaw<{ eventos: number; con: number; desde: Date | null }[]>`
            SELECT count(*)::int AS eventos, count(porque)::int AS con, min(timestamp) FILTER (WHERE porque IS NOT NULL) AS desde
              FROM "AccessEvent" WHERE "accessType" = 'PLATE' AND timestamp >= now() - (${String(DIAS_MEDICION)} || ' days')::interval`,
        prisma.$queryRaw<{ camino: string; cambia: string | null; hoy: string; nueva: string; regla: string; evento_hoy: string | null; evento_nuevo: string | null; n: number }[]>`
            SELECT porque->>'camino' AS camino, porque->'nueva'->>'cambia' AS cambia, decision::text AS hoy,
                   porque->'nueva'->>'decision' AS nueva, porque->'nueva'->>'regla' AS regla,
                   porque->>'evento' AS evento_hoy, porque->'nueva'->>'evento' AS evento_nuevo, count(*)::int AS n
              FROM "AccessEvent"
             WHERE "accessType" = 'PLATE' AND timestamp >= now() - (${String(DIAS_MEDICION)} || ' days')::interval
               AND porque IS NOT NULL AND porque ? 'nueva'
             GROUP BY 1, 2, 3, 4, 5, 6, 7 ORDER BY n DESC LIMIT 60`,
        prisma.device.count({ where: { lprAbre: true } }),
        prisma.notificationRule.findMany({ where: { modulo: "LPR", enabled: true }, select: { eventos: true } }),
    ]);
    const escucha = (tipo: string) => reglas.filter((r) => String(r.eventos || "").split(",").map((x) => x.trim()).includes(tipo)).length;
    const cambios: CambioDeRegla[] = filas.map((f) => ({
        camino: f.camino, cambia: f.cambia === "aviso" ? "aviso" : "decision", hoy: f.hoy, nueva: f.nueva, regla: f.regla,
        eventoHoy: f.evento_hoy, eventoNuevo: f.evento_nuevo, n: f.n,
    }));
    const t = totales[0];
    return {
        prendida: String(ajuste?.value || "").trim().toLowerCase() === "true",
        dias: DIAS_MEDICION,
        desde: t?.desde ? t.desde.toISOString() : null,
        eventos: t?.eventos || 0, conPorque: t?.con || 0,
        cambianDecision: cambios.filter((c) => c.cambia === "decision").reduce((a, c) => a + c.n, 0),
        cambianAviso: cambios.filter((c) => c.cambia === "aviso").reduce((a, c) => a + c.n, 0),
        cambios,
        reglasAviso: { permitido: escucha("ALLOW"), denegado: escucha("DENY"), desconocido: escucha("UNKNOWN") },
        camarasQueAbren: camaras,
        servidorAbre: barrerasHabilitadas(),
    };
}

/**
 * Prender o apagar la regla única. Vale para los eventos que lleguen de ahí en más: los ya
 * guardados no se tocan. El proceso de las lectoras (webhooks) y el de OmniVision lo releen
 * solos en menos de medio minuto.
 */
export async function prenderReglaUnica(prendida: boolean): Promise<{ ok: boolean; error?: string }> {
    const s = await getSession().catch(() => null);
    try {
        await prisma.setting.upsert({ where: { key: AJUSTE_DECISION_UNICA }, update: { value: prendida ? "true" : "false" }, create: { key: AJUSTE_DECISION_UNICA, value: prendida ? "true" : "false" } });
        olvidarAjuste();
        await auditar(s, prendida ? "decision-lpr.prender" : "decision-lpr.apagar", "Regla única de decisión LPR", true);
        return { ok: true };
    } catch (e) {
        await auditar(s, prendida ? "decision-lpr.prender" : "decision-lpr.apagar", "Regla única de decisión LPR", false, String((e as Error)?.message || e));
        return { ok: false, error: String((e as Error)?.message || e) };
    }
}
