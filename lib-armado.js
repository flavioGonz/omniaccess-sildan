/**
 * Armado y desarmado del sitio, como una central de alarma (1/12, SST).
 *
 * Medido el primer día de SST: 607 detecciones entre las 9:43 y las 18:52, 538 marcadas falsas y 2
 * reales; después del cierre, ninguna. Las analíticas no se equivocaban —eran personas y vehículos—:
 * era gente trabajando. Eso no se arregla afinando líneas: con el sitio DESARMADO un evento se
 * guarda (con su foto, se puede buscar) pero no salta, no avisa y no queda pendiente.
 *
 * Ajuste INTRUSION_ARMADO (JSON):
 *   { activo, desarmado: { "1": [["08:00","19:00"]], … "7": [] }, manual: { estado, hasta, por, desde } | null }
 * `desarmado` son las franjas de trabajo por día (1 = lunes … 7 = domingo). `manual` es lo que alguien
 * decidió a mano (panel o WhatsApp) y vale hasta `hasta`: el próximo cambio del horario, para que un
 * «desarmar» de hoy no deje el sitio desarmado para siempre. Sin ajuste, o con `activo` apagado y
 * sin nada manual, el sitio está SIEMPRE armado: es lo que pasaba antes.
 */
const ZONA = process.env.NEXT_PUBLIC_TZ || "America/Montevideo";
const CLAVE = "INTRUSION_ARMADO";
const VACIO = { activo: false, desarmado: { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] }, manual: null };

const hhmm = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : null);
function limpiar(c) {
    const o = { activo: !!(c && c.activo), desarmado: {}, manual: null };
    for (let d = 1; d <= 7; d++) {
        const f = (c && c.desarmado && (c.desarmado[d] || c.desarmado[String(d)])) || [];
        o.desarmado[d] = (Array.isArray(f) ? f : []).map((x) => [hhmm(x && x[0]), hhmm(x && x[1])]).filter((x) => x[0] && x[1] && x[0] < x[1]).slice(0, 4);
    }
    const m = c && c.manual;
    if (m && (m.estado === "armado" || m.estado === "desarmado")) o.manual = { estado: m.estado, hasta: Number(m.hasta) || null, desde: Number(m.desde) || Date.now(), por: String(m.por || "").slice(0, 80) || null };
    return o;
}

/** Día de la semana (1-7) y minutos del día, en la hora del sitio. */
function enZona(ms) {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: ZONA, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms));
    const v = (t) => (p.find((x) => x.type === t) || {}).value;
    return { dia: { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[v("weekday")] || 1, min: Number(v("hour")) * 60 + Number(v("minute")) };
}
const aMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const porHorario = (c, ms) => { const { dia, min } = enZona(ms); return !(c.desarmado[dia] || []).some((f) => min >= aMin(f[0]) && min < aMin(f[1])); };

/** Cuándo cambia el horario la próxima vez (ms), o null si no cambia en una semana. */
function proximoCambio(c, ms) {
    if (!c.activo) return null;
    const ahora = porHorario(c, ms);
    const base = Math.floor(ms / 60000) * 60000;
    for (let i = 1; i <= 8 * 24 * 60; i++) if (porHorario(c, base + i * 60000) !== ahora) return base + i * 60000;
    return null;
}

/** → { armado, motivo, hasta, manual, horario } */
function estadoDe(cfg, ms = Date.now()) {
    const c = limpiar(cfg);
    if (c.manual && (!c.manual.hasta || ms < c.manual.hasta)) return { armado: c.manual.estado === "armado", motivo: `a mano${c.manual.por ? " por " + c.manual.por : ""}`, hasta: c.manual.hasta, manual: true, horario: c.activo };
    if (!c.activo) return { armado: true, motivo: "siempre armado (sin horario)", hasta: null, manual: false, horario: false };
    const armado = porHorario(c, ms);
    return { armado, motivo: armado ? "por horario" : "horario de trabajo", hasta: proximoCambio(c, ms), manual: false, horario: true };
}

let cache = { t: 0, cfg: VACIO };
async function leer(prisma, fresco = false) {
    if (!fresco && Date.now() - cache.t < 5000) return cache.cfg;
    try { const f = await prisma.setting.findUnique({ where: { key: CLAVE } }); cache = { t: Date.now(), cfg: limpiar(f && f.value ? JSON.parse(f.value) : VACIO) }; }
    catch { cache = { t: Date.now(), cfg: cache.cfg || VACIO }; }
    return cache.cfg;
}
async function guardar(prisma, cfg) {
    const c = limpiar(cfg); const value = JSON.stringify(c);
    await prisma.setting.upsert({ where: { key: CLAVE }, update: { value }, create: { key: CLAVE, value } });
    cache = { t: Date.now(), cfg: c };
    return c;
}
async function estado(prisma) { return estadoDe(await leer(prisma)); }

/** Armar o desarmar a mano: vale hasta el próximo cambio del horario (o hasta que alguien lo cambie). */
async function aMano(prisma, quiere, por) {
    const c = await leer(prisma, true);
    const sinManual = { ...c, manual: null };
    // Si lo pedido es lo que el horario ya dice, se quita lo manual: no hay nada que forzar.
    if (c.activo && estadoDe(sinManual).armado === (quiere === "armado")) return { cfg: await guardar(prisma, sinManual), estado: estadoDe(sinManual) };
    const nuevo = { ...c, manual: { estado: quiere, desde: Date.now(), hasta: proximoCambio(c, Date.now()), por: por || null } };
    return { cfg: await guardar(prisma, nuevo), estado: estadoDe(nuevo) };
}

module.exports = { CLAVE, ZONA, limpiar, estadoDe, proximoCambio, leer, guardar, estado, aMano };
