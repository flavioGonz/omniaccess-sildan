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
 *
 * `fechas` (12/12, Mauricio: «darle horarios y calendario»): días puntuales que mandan sobre el horario
 * de la semana — [{ dia: "2026-12-25", estado: "armado" | "desarmado" }], el día entero. Un feriado en
 * que no se trabaja queda «armado» todo el día aunque sea lunes; el día del inventario, «desarmado».
 *
 * POR CÁMARA (12/12, «a cada cámara, así como desactivar sus alertas individuales sin desactivar el
 * cliente completo»): la misma configuración, guardada en INTRUSION_ARMADO:cam:<id del equipo>. Ver
 * estadoDeEquipo() para quién manda sobre quién.
 */
const ZONA = process.env.NEXT_PUBLIC_TZ || "America/Montevideo";
const CLAVE = "INTRUSION_ARMADO";
const VACIO = { activo: false, desarmado: { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] }, fechas: [], manual: null };

const hhmm = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : null);
function limpiar(c) {
    const o = { activo: !!(c && c.activo), desarmado: {}, fechas: [], manual: null };
    for (let d = 1; d <= 7; d++) {
        const f = (c && c.desarmado && (c.desarmado[d] || c.desarmado[String(d)])) || [];
        o.desarmado[d] = (Array.isArray(f) ? f : []).map((x) => [hhmm(x && x[0]), hhmm(x && x[1])]).filter((x) => x[0] && x[1] && x[0] < x[1]).slice(0, 4);
    }
    const vistas = new Set();
    for (const f of Array.isArray(c && c.fechas) ? c.fechas : []) {
        const dia = String((f && f.dia) || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || vistas.has(dia) || (f.estado !== "armado" && f.estado !== "desarmado")) continue;
        vistas.add(dia); o.fechas.push({ dia, estado: f.estado });
    }
    o.fechas.sort((a, b) => (a.dia < b.dia ? -1 : 1)); o.fechas = o.fechas.slice(0, 60);
    const m = c && c.manual;
    if (m && (m.estado === "armado" || m.estado === "desarmado")) o.manual = { estado: m.estado, hasta: Number(m.hasta) || null, desde: Number(m.desde) || Date.now(), por: String(m.por || "").slice(0, 80) || null };
    return o;
}

/** Día de la semana (1-7) y minutos del día, en la hora del sitio. */
// El formateador se arma UNA vez: construirlo es lo caro de Intl, y esto se llama por cada evento.
const FORMATO_ZONA = new Intl.DateTimeFormat("en-US", { timeZone: ZONA, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit", year: "numeric", month: "2-digit", day: "2-digit" });
function enZona(ms) {
    const p = FORMATO_ZONA.formatToParts(new Date(ms));
    const v = (t) => (p.find((x) => x.type === t) || {}).value;
    return { dia: { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[v("weekday")] || 1, min: Number(v("hour")) * 60 + Number(v("minute")), fecha: `${v("year")}-${v("month")}-${v("day")}` };
}
const aMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const enFranja = (c, dia, min) => (c.desarmado[dia] || []).some((f) => min >= aMin(f[0]) && min < aMin(f[1]));
/** ¿Tiene algo que cambie solo? El horario de la semana prendido, o algún día puntual. */
const conHorario = (c) => !!c.activo || (c.fechas || []).length > 0;
/** ¿Armado a esa hora de ese día? El día puntual manda; si no, el horario de la semana (si está prendido). */
function armadoEn(c, dia, min, fecha) {
    const f = (c.fechas || []).find((x) => x.dia === fecha);
    if (f) return f.estado === "armado";
    return c.activo ? !enFranja(c, dia, min) : true;
}
const porHorario = (c, ms) => { const { dia, min, fecha } = enZona(ms); return armadoEn(c, dia, min, fecha); };

/**
 * Cuándo cambia el horario la próxima vez (ms), o null si no cambia en una semana.
 *
 * 11/12/2026, la web de SST colgada: esto preguntaba la hora del sitio (Intl) minuto por minuto, hasta
 * 11.520 veces, y con un horario prendido que NO cambia en la semana (sin franjas, o lo manual que cae
 * en un tramo sin cambios) las recorría todas: cerca de un segundo de CPU por llamada, en el único hilo
 * de la web, y /api/intrusion/armado se pide por cada cliente en pantalla. Medido con el perfil del
 * proceso: 84 % del tiempo acá, el login sin contestar en 10 s. Ahora la hora del sitio se pregunta una
 * vez (y la fecha, una por día) y los minutos se cuentan a mano (en un cambio de hora oficial puede
 * errar por una hora ese día; Uruguay no lo tiene).
 */
function proximoCambio(c, ms) {
    if (!conHorario(c)) return null;
    if (!(c.fechas || []).length && !Object.values(c.desarmado).some((f) => f && f.length)) return null;      // sin franjas ni días no cambia nunca
    const base = Math.floor(ms / 60000) * 60000;
    const { dia, min, fecha } = enZona(base);
    const ahora = armadoEn(c, dia, min, fecha);
    // La fecha de cada día que sigue: al mediodía de ese día, para no caer del otro lado de la medianoche.
    const medianoche = base - min * 60000;
    const fechas = [fecha]; for (let k = 1; k <= 8; k++) fechas.push((c.fechas || []).length ? enZona(medianoche + k * 86400000 + 43200000).fecha : "");
    for (let i = 1; i <= 8 * 24 * 60; i++) {
        const m = min + i, k = Math.floor(m / 1440);
        if (armadoEn(c, ((dia - 1 + k) % 7) + 1, m % 1440, fechas[k]) !== ahora) return base + i * 60000;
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
        if (hasta && conHorario(c) && porHorario(c, hasta + 60000) === (c.manual.estado === "armado")) hasta = proximoCambio(c, hasta + 60000) || hasta;
        return { armado: c.manual.estado === "armado", motivo: `a mano${c.manual.por ? " por " + c.manual.por : ""}`, hasta, manual: true, horario: conHorario(c) };
    }
    if (!conHorario(c)) return { armado: true, motivo: "siempre armado (sin horario)", hasta: null, manual: false, horario: false };
    const armado = porHorario(c, ms);
    const deHoy = c.fechas.some((f) => f.dia === enZona(ms).fecha);
    return { armado, motivo: deHoy ? "por el calendario (día especial)" : armado ? "por horario" : "horario de trabajo", hasta: proximoCambio(c, ms), manual: false, horario: true };
}

/**
 * Por CLIENTE (3/12): un cliente cargado puede tener su horario propio, en el ajuste
 * INTRUSION_ARMADO:<id del cliente>. Sin ese ajuste sigue al general. Así dos sitios con horarios
 * de trabajo distintos no comparten un solo interruptor.
 */
const claveDe = (cliente) => (cliente && /^(cl_[\w-]{4,40}|cam:[\w-]{4,60})$/.test(String(cliente)) ? `${CLAVE}:${cliente}` : CLAVE);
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

// ── Por cámara ────────────────────────────────────────────────────────────────────────────────────
const idCam = (deviceId) => `cam:${deviceId}`;
/** La configuración propia de una cámara, o null si sigue a su cliente. */
const leerCamara = (prisma, deviceId, fresco = false) => (deviceId && claveDe(idCam(deviceId)) !== CLAVE ? leerClave(prisma, claveDe(idCam(deviceId)), fresco) : Promise.resolve(null));
const guardarCamara = (prisma, deviceId, cfg) => guardar(prisma, cfg, idCam(deviceId));
const quitarCamara = (prisma, deviceId) => quitarPropio(prisma, idCam(deviceId));
/** Las cámaras que tienen configuración propia: { <id del equipo>: cfg }. */
async function camarasPropias(prisma) {
    const filas = await prisma.setting.findMany({ where: { key: { startsWith: `${CLAVE}:cam:` } } }).catch(() => []);
    const o = {};
    for (const f of filas) { try { o[f.key.slice(CLAVE.length + 5)] = limpiar(JSON.parse(f.value)); } catch { } }
    return o;
}
/**
 * Cómo está UNA cámara, sabiendo de qué cliente es. Quién manda, de arriba para abajo:
 *   1. lo que alguien decidió a mano sobre esa cámara («apagada»: no avisa hasta que la prendan);
 *   2. lo que alguien decidió a mano sobre su cliente o el sitio (desarmar el cliente entero la calla también);
 *   3. el horario y el calendario propios de la cámara;
 *   4. el horario del cliente (o el general).
 * → el estado de siempre, más `nivel`: "camara" | "cliente".
 */
async function estadoDeEquipo(prisma, cliente, deviceId, ms = Date.now()) {
    const delCliente = await leer(prisma, false, cliente);
    const cam = await leerCamara(prisma, deviceId);
    const eCli = estadoDe(delCliente, ms);
    if (!cam) return { ...eCli, nivel: "cliente" };
    const eCam = estadoDe(cam, ms);
    if (eCam.manual) return { ...eCam, motivo: `cámara ${eCam.armado ? "armada" : "apagada"} ${eCam.motivo}`, nivel: "camara" };
    if (eCli.manual) return { ...eCli, nivel: "cliente" };
    if (eCam.horario) return { ...eCam, motivo: `${eCam.motivo} de la cámara`, nivel: "camara" };
    return { ...eCli, nivel: "cliente" };
}

module.exports = { CLAVE, ZONA, limpiar, estadoDe, proximoCambio, leer, guardar, estado, aMano, esPropio, quitarPropio, leerCamara, guardarCamara, quitarCamara, camarasPropias, estadoDeEquipo };
