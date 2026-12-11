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
// El formateador se arma UNA vez: construirlo es lo caro de Intl, y esto se llama por cada evento.
const FORMATO_ZONA = new Intl.DateTimeFormat("en-US", { timeZone: ZONA, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" });
function enZona(ms) {
    const p = FORMATO_ZONA.formatToParts(new Date(ms));
    const v = (t) => (p.find((x) => x.type === t) || {}).value;
    return { dia: { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[v("weekday")] || 1, min: Number(v("hour")) * 60 + Number(v("minute")) };
}
const aMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const enFranja = (c, dia, min) => (c.desarmado[dia] || []).some((f) => min >= aMin(f[0]) && min < aMin(f[1]));
const porHorario = (c, ms) => { const { dia, min } = enZona(ms); return !enFranja(c, dia, min); };

/**
 * Cuándo cambia el horario la próxima vez (ms), o null si no cambia en una semana.
 *
 * 11/12/2026, la web de SST colgada: esto preguntaba la hora del sitio (Intl) minuto por minuto, hasta
 * 11.520 veces, y con un horario prendido que NO cambia en la semana (sin franjas, o lo manual que cae
 * en un tramo sin cambios) las recorría todas: cerca de un segundo de CPU por llamada, en el único hilo
 * de la web, y /api/intrusion/armado se pide por cada cliente en pantalla. Medido con el perfil del
 * proceso: 84 % del tiempo acá, el login sin contestar en 10 s. Ahora la hora del sitio se pregunta una
 * vez y los minutos se cuentan a mano (en un cambio de hora oficial puede errar por una hora ese día;
 * Uruguay no lo tiene).
 */
function proximoCambio(c, ms) {
    if (!c.activo) return null;
    if (!Object.values(c.desarmado).some((f) => f && f.length)) return null;      // sin franjas no cambia nunca
    const base = Math.floor(ms / 60000) * 60000;
    const { dia, min } = enZona(base);
    const ahora = !enFranja(c, dia, min);
    for (let i = 1; i <= 8 * 24 * 60; i++) {
        const m = min + i;
        if (!enFranja(c, ((dia - 1 + Math.floor(m / 1440)) % 7) + 1, m % 1440) !== ahora) return base + i * 60000;
    }
    return null;
}

/** → { armado, motivo, hasta, manual, horario } */
function estadoDe(cfg, ms = Date.now()) {
    const c = limpiar(cfg);
    if (c.manual && (!c.manual.hasta || ms < c.manual.hasta)) {
        // Hasta cuándo queda así DE VERDAD (10/12): lo manual vence en el próximo cambio del horario, pero si ese cambio
        // deja al sitio igual (desarmado a mano a las 5:41, y a las 8:00 empieza el horario de trabajo) sigue igual
        // hasta el cambio siguiente. Decir «hasta las 8:00» era cierto y engañoso.
        let hasta = c.manual.hasta;
        if (hasta && c.activo && porHorario(c, hasta + 60000) === (c.manual.estado === "armado")) hasta = proximoCambio(c, hasta + 60000) || hasta;
        return { armado: c.manual.estado === "armado", motivo: `a mano${c.manual.por ? " por " + c.manual.por : ""}`, hasta, manual: true, horario: c.activo };
    }
    if (!c.activo) return { armado: true, motivo: "siempre armado (sin horario)", hasta: null, manual: false, horario: false };
    const armado = porHorario(c, ms);
    return { armado, motivo: armado ? "por horario" : "horario de trabajo", hasta: proximoCambio(c, ms), manual: false, horario: true };
}

/**
 * Por CLIENTE (3/12): un cliente cargado puede tener su horario propio, en el ajuste
 * INTRUSION_ARMADO:<id del cliente>. Sin ese ajuste sigue al general. Así dos sitios con horarios
 * de trabajo distintos no comparten un solo interruptor.
 */
const claveDe = (cliente) => (cliente && /^cl_[\w-]{4,40}$/.test(String(cliente)) ? `${CLAVE}:${cliente}` : CLAVE);
const caches = new Map();
/** → la configuración, o null si ese cliente no tiene una propia. */
async function leerClave(prisma, clave, fresco) {
    const c = caches.get(clave);
    if (!fresco && c && Date.now() - c.t < 5000) return c.cfg;
    let cfg = c ? c.cfg : null;
    try { const f = await prisma.setting.findUnique({ where: { key: clave } }); cfg = f && f.value ? limpiar(JSON.parse(f.value)) : null; } catch { }
    caches.set(clave, { t: Date.now(), cfg });
    return cfg;
}
async function leer(prisma, fresco = false, cliente = null) {
    if (cliente) { const suya = await leerClave(prisma, claveDe(cliente), fresco); if (suya) return suya; }
    return (await leerClave(prisma, CLAVE, fresco)) || VACIO;
}
/** ¿Ese cliente tiene horario propio? */
async function esPropio(prisma, cliente) { return claveDe(cliente) !== CLAVE && !!(await leerClave(prisma, claveDe(cliente), true)); }
async function guardar(prisma, cfg, cliente = null) {
    const c = limpiar(cfg); const value = JSON.stringify(c); const key = claveDe(cliente);
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
    caches.set(key, { t: Date.now(), cfg: c });
    return c;
}
/** El cliente vuelve a seguir al horario general. */
async function quitarPropio(prisma, cliente) {
    const key = claveDe(cliente); if (key === CLAVE) return;
    await prisma.setting.deleteMany({ where: { key } }); caches.delete(key);
}
async function estado(prisma, cliente = null) { return estadoDe(await leer(prisma, false, cliente)); }

/** Armar o desarmar a mano: vale hasta el próximo cambio del horario (o hasta que alguien lo cambie). */
async function aMano(prisma, quiere, por, cliente = null) {
    const propio = cliente && (await esPropio(prisma, cliente)) ? cliente : null;
    const c = await leer(prisma, true, propio);
    const sinManual = { ...c, manual: null };
    // Si lo pedido es lo que el horario ya dice, se quita lo manual: no hay nada que forzar.
    if (c.activo && estadoDe(sinManual).armado === (quiere === "armado")) return { cfg: await guardar(prisma, sinManual, propio), estado: estadoDe(sinManual) };
    const nuevo = { ...c, manual: { estado: quiere, desde: Date.now(), hasta: proximoCambio(c, Date.now()), por: por || null } };
    return { cfg: await guardar(prisma, nuevo, propio), estado: estadoDe(nuevo) };
}

module.exports = { CLAVE, ZONA, limpiar, estadoDe, proximoCambio, leer, guardar, estado, aMano, esPropio, quitarPropio };
