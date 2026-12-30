/**
 * Cuando caen varios equipos juntos, se dice UNA vez y se dice qué significa (29/12).
 *
 * Del 16 al 29/12 el servidor dejó de llegar a 40 de los 80 equipos de San Nicolás: el router de IES
 * repartía el tráfico entre el túnel del barrio y el de otro cliente con la misma red. Los equipos
 * estaban bien. El sistema avisó: 19 alertas de «sin respuesta» y 28 de «dejó de mandar eventos»,
 * una por equipo, y sólo de las lectoras y los grabadores (a las cámaras de intrusión no se les
 * pregunta cada minuto). Ninguna decía lo único que importaba —«se cayeron cuarenta en el mismo
 * minuto»—, que es lo que manda a mirar el camino y no las cámaras. Duró trece días.
 *
 * Tres cosas, y acá está lo que se puede probar sin base ni red:
 *
 *  1. EL BARRIDO DE PRESENCIA. Cada cinco minutos se le hace a cada equipo una pregunta corta SIN
 *     usuario ni clave (lib/equipo-responde): no cuenta como intento de ingreso, así que se le
 *     puede hacer a todo el parque, también a los que rechazan la clave. Se anota cuándo contestó
 *     cada uno por última vez. `juzgarBarrido` dice quiénes se cayeron juntos y quiénes volvieron.
 *  2. UN SOLO AVISO. Las caídas y las vueltas de la misma vuelta salen en un mensaje, con cuántos
 *     de los que contestaban hace un rato dejaron de contestar, por red.
 *  3. EL RECORDATORIO. Una vez por día, lo que sigue abierto. Un aviso que sale una vez y no
 *     vuelve es un aviso que se pierde en el chat.
 */

/** Cada cuánto se barre el parque. */
export const BARRIDO_CADA_MIN = 5;
/** Dos barridos seguidos sin contestar: recién ahí se lo da por caído (un barrido solo puede ser un paquete perdido). */
export const FALLAS_PARA_CAER = 2;
/** Desde cuántos equipos caídos en la misma vuelta se habla de una caída conjunta. */
export const JUNTOS_MIN = 3;
/** «Contestaba hace un rato»: lo que se compara contra lo que no contesta ahora. */
export const HACE_POCO_MS = 30 * 60_000;
/** Un equipo que no contesta hace más que esto deja de contar como «estaba»: ya es otra historia (se dio de baja, cambió de IP). */
export const OLVIDO_MS = 7 * 86_400_000;
/** Las alertas abiertas con esta diferencia son el mismo corte (para no avisar dos veces y para el recordatorio). */
export const MISMO_CORTE_MS = 15 * 60_000;
/** A qué hora local sale el recordatorio diario. */
export const RECORDATORIO_HORA = 9;
/** Sólo se recuerda lo que lleva abierto más que esto: lo de anoche todavía puede estar resolviéndose solo. */
export const RECORDAR_DESDE_MS = 6 * 3600_000;
/** Cuántos nombres entran en un mensaje antes de «y N más». */
const NOMBRES_MAX = 12;

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?$/;
/** La red /24 de una IP («192.168.1»), o null si no es una IPv4. */
export const redDe = (ip: unknown): string | null => { const m = IPV4.exec(String(ip || "").trim()); return m ? `${m[1]}.${m[2]}.${m[3]}` : null; };

// ── El barrido ───────────────────────────────────────────────────────────────────────────────────

/** Lo que se recuerda de cada equipo entre barridos. */
export type Presencia = { /** Cuándo contestó por última vez (ms), o null si nunca. */ ultima: number | null; /** Barridos seguidos sin contestar. */ fallas: number };
export type EstadoPresencia = Record<string, Presencia>;

export type Veredicto = {
    estado: EstadoPresencia;
    /** Los que con este barrido completan las fallas para caer, y contestaban hace menos de `OLVIDO_MS`. */
    cayeron: string[];
    /** Los que estaban caídos y contestaron. */
    volvieron: string[];
};

/** Con lo que se sabía y lo que contestó cada uno ahora, qué cambió. `contesto`: id → true/false. */
export function juzgarBarrido(previo: EstadoPresencia, contesto: Record<string, boolean>, ahora: number): Veredicto {
    const estado: EstadoPresencia = {}; const cayeron: string[] = [], volvieron: string[] = [];
    for (const [id, ok] of Object.entries(contesto)) {
        const p = previo[id] || { ultima: null, fallas: 0 };
        if (ok) {
            if (p.fallas >= FALLAS_PARA_CAER && p.ultima != null) volvieron.push(id);
            estado[id] = { ultima: ahora, fallas: 0 };
        } else {
            const fallas = p.fallas + 1;
            // Sólo cae el que ESTABA: uno que nunca contestó (otra marca, detrás de un grabador) no se cayó.
            if (fallas === FALLAS_PARA_CAER && p.ultima != null && ahora - p.ultima < OLVIDO_MS) cayeron.push(id);
            estado[id] = { ultima: p.ultima, fallas };
        }
    }
    return { estado, cayeron, volvieron };
}

export type FilaDeRed = { red: string; estaban: number; callan: number };
/**
 * De los que contestaban hace poco, cuántos callan ahora, por red. Es el número que dice si es un
 * equipo, una parte de la red, o el camino entero.
 */
export function parquePorRed(equipos: { id: string; ip: string | null }[], previo: EstadoPresencia, contesto: Record<string, boolean>, ahora: number): FilaDeRed[] {
    const porRed = new Map<string, FilaDeRed>();
    for (const e of equipos) {
        const red = redDe(e.ip); const p = previo[e.id];
        if (!red || !(e.id in contesto)) continue;
        // «Estaba»: contestó hace poco, o contesta ahora.
        const estaba = contesto[e.id] || (p?.ultima != null && ahora - p.ultima <= HACE_POCO_MS + BARRIDO_CADA_MIN * 60_000 * FALLAS_PARA_CAER);
        if (!estaba) continue;
        const f = porRed.get(red) || { red, estaban: 0, callan: 0 };
        f.estaban++; if (!contesto[e.id]) f.callan++;
        porRed.set(red, f);
    }
    return [...porRed.values()].filter((f) => f.callan > 0).sort((a, b) => b.callan - a.callan);
}

// ── Los mensajes ─────────────────────────────────────────────────────────────────────────────────

const nombresDe = (nombres: string[]) => nombres.length <= NOMBRES_MAX ? nombres.join(", ") : `${nombres.slice(0, NOMBRES_MAX).join(", ")} y ${nombres.length - NOMBRES_MAX} más`;
const equipos = (n: number) => (n === 1 ? "1 equipo" : `${n} equipos`);

/** Qué quiere decir el número, en una línea. */
export function lecturaDeRed(f: FilaDeRed): string {
    if (f.callan >= f.estaban) return `En la red ${f.red}.x no contesta ninguno de los ${f.estaban} que contestaban: se cortó el camino a esa red entera (el enlace, la VPN o la luz del lugar).`;
    return `En la red ${f.red}.x dejaron de contestar ${f.callan} de los ${f.estaban} que contestaban: es una parte de esa red (un switch, un tramo de fibra o cable, una fuente) o una ruta que se desvió.`;
}

/**
 * El aviso de una caída conjunta. `nuevos`: los que cayeron en esta vuelta. `yaAvisados`: cuántos
 * del mismo corte ya se habían avisado hace minutos (se suman, no se repite el cuento).
 */
export function textoDeCaida(nuevos: string[], redes: FilaDeRed[], yaAvisados = 0): string {
    const cabeza = yaAvisados ? `🔴 <b>SE SUMAN ${nuevos.length} AL CORTE</b>` : `🔴 <b>CAYERON ${nuevos.length} EQUIPOS JUNTOS</b>`;
    const lineas = [cabeza, `${nombresDe(nuevos)}.`];
    for (const f of redes.slice(0, 3)) lineas.push(lecturaDeRed(f));
    if (!yaAvisados) lineas.push("Cuando caen varios a la vez casi nunca son los equipos: antes de ir a mirar una cámara, revisá lo que tienen en común.");
    return lineas.join("\n");
}

/** «3 h», «13 días». */
export function lapso(ms: number): string {
    const min = Math.max(1, Math.round(ms / 60_000));
    if (min < 90) return `${min} min`;
    if (min < 48 * 60) return `${Math.round(min / 60)} h`;
    return `${Math.round(min / 1440)} días`;
}

export function textoDeVuelta(nombres: string[], estuvieronMs: number | null): string {
    return [`🟢 <b>VOLVIERON ${nombres.length} EQUIPOS</b>`, `${nombresDe(nombres)}.`, estuvieronMs != null ? `Estuvieron sin contestar ${lapso(estuvieronMs)}.` : ""].filter(Boolean).join("\n");
}

// ── El recordatorio ──────────────────────────────────────────────────────────────────────────────

/** ¿Toca recordar ahora? Una vez por día, pasada la hora. `ultimoDia`: «AAAA-MM-DD» local del último. */
export function tocaRecordar(horaLocal: number, diaLocal: string, ultimoDia: string | null, hora = RECORDATORIO_HORA): boolean {
    return horaLocal >= hora && ultimoDia !== diaLocal;
}

export type AlertaAbierta = { deviceId: string; nombre: string; type: string; message: string; openedAt: Date };
const TITULO: Record<string, string> = { clave: "rechaza la clave", disk: "disco con falla", drift: "reloj corrido", vca: "lectura de matrículas apagada", silencio: "dejó de mandar eventos", lectura: "lee peor que siempre", imagen: "imagen con problemas" };
const cuandoDice = (d: Date) => d.toLocaleString("es-UY", { timeZone: process.env.NEXT_PUBLIC_TZ || "America/Montevideo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * El recordatorio del día, o null si no hay nada que recordar. Las «sin respuesta» que se abrieron
 * juntas van en un renglón («40 equipos sin respuesta desde el 16/12 09:25»): cuarenta renglones
 * iguales no los lee nadie.
 */
export function armarRecordatorio(alertas: AlertaAbierta[], ahora: number): string | null {
    const viejas = alertas.filter((a) => ahora - a.openedAt.getTime() >= RECORDAR_DESDE_MS).sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime());
    if (!viejas.length) return null;
    const renglones: string[] = [];
    const caidas = viejas.filter((a) => a.type === "offline");
    for (let i = 0; i < caidas.length;) {
        let j = i; while (j + 1 < caidas.length && caidas[j + 1].openedAt.getTime() - caidas[i].openedAt.getTime() <= MISMO_CORTE_MS) j++;
        const grupo = caidas.slice(i, j + 1), hace = lapso(ahora - grupo[0].openedAt.getTime());
        renglones.push(grupo.length === 1
            ? `• ${grupo[0].nombre}: sin respuesta desde el ${cuandoDice(grupo[0].openedAt)} (hace ${hace})`
            : `• ${equipos(grupo.length)} sin respuesta desde el ${cuandoDice(grupo[0].openedAt)} (hace ${hace}), caídos juntos: ${nombresDe(grupo.map((g) => g.nombre))}`);
        i = j + 1;
    }
    const otras = viejas.filter((a) => a.type !== "offline");
    for (const a of otras.slice(0, NOMBRES_MAX)) renglones.push(`• ${a.nombre}: ${TITULO[a.type] || a.message} (hace ${lapso(ahora - a.openedAt.getTime())})`);
    if (otras.length > NOMBRES_MAX) renglones.push(`• y ${otras.length - NOMBRES_MAX} más`);
    return [`📌 <b>SIGUE SIN RESOLVER</b> · ${viejas.length === 1 ? "1 alerta" : `${viejas.length} alertas`}`, ...renglones].join("\n");
}

// ── La historia de conexión de los equipos que la salud no mira (30/12) ──────────────────────────
/*
 * La salud de cada minuto es sólo de las lectoras y los grabadores. De las cámaras de intrusión
 * —la mayor parte del parque— no quedaba nada: al abrir su historial, «a este tipo de equipo no se
 * le guarda la respuesta». Con el corte del 16/12 se supo que 40 equipos estaban sin llegada porque
 * alguien fue a mirar; cuándo había empezado hubo que deducirlo de otra tabla.
 *
 * El barrido ya les pregunta a todos cada BARRIDO_CADA_MIN, sin usuario ni clave. Guardar lo que
 * contestaron es su historia de conexión. Dice si el equipo ESTÁ EN LA RED: una cámara que rechaza
 * la clave contesta igual, y acá figura «en línea». Si acepta la clave lo dice la consulta en vivo.
 */
export type RespuestaBarrido = { ok: boolean; /** Aceptó la conexión y no contestó: su web, no la red. */ colgada?: boolean; /** null: salió del recuerdo, no se midió. */ ms?: number | null };
export type MuestraBarrido = { deviceId: string; reachable: boolean; motivo: "sin-red" | "colgada" | null; latencyMs: number | null };

/** Las muestras a guardar: las de los equipos que no tienen la de cada minuto, y sólo de los que se preguntó. */
export function muestrasDelBarrido<E extends { id: string }>(equipos: E[], respuestas: Record<string, RespuestaBarrido | undefined>, seMuestrea: (e: E) => boolean): MuestraBarrido[] {
    const out: MuestraBarrido[] = [];
    for (const e of equipos) {
        const r = respuestas[e.id];
        if (!r || seMuestrea(e)) continue;
        out.push({ deviceId: e.id, reachable: r.ok, motivo: r.ok ? null : r.colgada ? "colgada" : "sin-red", latencyMs: r.ok && r.ms != null ? Math.max(1, Math.round(r.ms)) : null });
    }
    return out;
}
