/**
 * SILENCIAR los avisos de intrusión, por nivel (11/12, Mauricio: «no logro desactivar para que no
 * lleguen notificaciones a WhatsApp; necesito hacerlo en cada dispositivo, en cada sitio, en cada
 * cliente, en cada área… simple»).
 *
 * Hasta acá lo único que frenaba un aviso era DESARMAR, y desarmar es otra cosa: el evento deja de
 * saltar en el monitor y de quedar pendiente. Faltaba lo de todos los días: «esta cámara hoy no me
 * avises» (están trabajando, hay viento, está mal calibrada) sin dejar de recibirla ni de verla.
 *
 *   Silenciado  → el evento se recibe, se guarda, entra a la cola del monitor y queda pendiente. No sale
 *                 ningún aviso (WhatsApp, Telegram…) ni va al resumen, y tampoco se impone en pantalla:
 *                 ni ventana ni sonido (11/12, Mauricio: «si están pausados, el popup no debe saltar»).
 *   Desarmado   → además no salta ni queda pendiente (lib-armado).
 *
 * Alcances, del más ancho al más fino: "todo" · "cliente" · "area" (con todo lo que tiene adentro) ·
 * "grabador" (un sitio: el grabador y sus cámaras) · "camara". Gana cualquiera que alcance al equipo.
 * `hasta`: ms, o null = hasta que alguien lo reactive.
 *
 * Ajuste INTRUSION_SILENCIOS = { silencios: [{ alcance, id, nombre, desde, hasta, por }] }.
 * Lo usan el panel (src/lib/silencios.ts) y el proceso de eventos: una sola versión.
 */
const CLAVE = "INTRUSION_SILENCIOS";
const ALCANCES = ["todo", "cliente", "area", "grabador", "camara"];
let cache = { t: 0, lista: [] };

const limpiar = (x) => {
    if (!x || !ALCANCES.includes(x.alcance)) return null;
    const id = x.alcance === "todo" ? "todo" : String(x.id || "").slice(0, 80);
    if (!id) return null;
    const hasta = Number.isFinite(Number(x.hasta)) && Number(x.hasta) > 0 ? Number(x.hasta) : null;
    return { alcance: x.alcance, id, nombre: String(x.nombre || "").slice(0, 120), desde: Number(x.desde) || Date.now(), hasta, por: x.por ? String(x.por).slice(0, 80) : null };
};
const vigente = (s, ms = Date.now()) => !s.hasta || s.hasta > ms;

/** Los silencios vigentes. */
async function leer(prisma, fresco = false) {
    if (!fresco && Date.now() - cache.t < 5000) return cache.lista.filter((s) => vigente(s));
    let lista = cache.lista;
    try {
        const f = await prisma.setting.findUnique({ where: { key: CLAVE } });
        const j = f && f.value ? JSON.parse(f.value) : {};
        lista = (Array.isArray(j.silencios) ? j.silencios : []).map(limpiar).filter(Boolean);
    } catch { /* sin leer: lo último que se supo */ }
    cache = { t: Date.now(), lista };
    return lista.filter((s) => vigente(s));
}
async function guardar(prisma, lista) {
    const limpia = lista.map(limpiar).filter(Boolean).filter((s) => vigente(s));
    const value = JSON.stringify({ silencios: limpia });
    await prisma.setting.upsert({ where: { key: CLAVE }, update: { value }, create: { key: CLAVE, value } });
    cache = { t: Date.now(), lista: limpia };
    return limpia;
}
/** Silenciar: reemplaza el que hubiera para ese mismo alcance e id. */
async function poner(prisma, s) {
    const nuevo = limpiar({ ...s, desde: Date.now() });
    if (!nuevo) throw new Error("Silencio inválido");
    const lista = (await leer(prisma, true)).filter((x) => !(x.alcance === nuevo.alcance && x.id === nuevo.id));
    await guardar(prisma, [...lista, nuevo]);
    return nuevo;
}
/** Reactivar. → cuántos se quitaron */
async function quitar(prisma, alcance, id) {
    const lista = await leer(prisma, true);
    const queda = lista.filter((x) => !(x.alcance === alcance && (alcance === "todo" || x.id === id)));
    if (queda.length !== lista.length) await guardar(prisma, queda);
    return lista.length - queda.length;
}

/*
 * El grabador de una cámara, cuando quien pregunta no lo sabe (15/12). Varios lugares preguntaban sólo con
 * la cámara —la ventana de alarmas, el webhook de las Hikvision— y un silencio puesto sobre el GRABADOR no
 * los alcanzaba: el sitio estaba silenciado y seguía saltando. Se arma una vez cada 30 s.
 */
let grabadores = { t: 0, de: new Map() };
async function grabadorDe(prisma, deviceId) {
    if (Date.now() - grabadores.t > 30_000) {
        try {
            const [fila, cams] = await Promise.all([prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } }), prisma.device.findMany({ where: { deviceType: { not: "NVR" } }, select: { id: true, ip: true } })]);
            const canales = JSON.parse((fila && fila.value) || "{}") || {};
            const de = new Map();
            for (const c of cams) { const e = canales[c.ip]; const n = e && (e.nvr || e.nvrId); if (n) de.set(c.id, n); }
            grabadores = { t: Date.now(), de };
        } catch { grabadores.t = Date.now(); /* sin saber: se usa lo último que se supo */ }
    }
    return grabadores.de.get(deviceId) || null;
}

/** ¿Algún silencio alcanza a este equipo? Se le pasa lo que se conozca: la cámara y/o su grabador. → el silencio o null */
async function deEvento(prisma, { deviceId = null, nvrId = null } = {}) {
    const lista = await leer(prisma);
    if (!lista.length) return null;
    const todo = lista.find((s) => s.alcance === "todo"); if (todo) return todo;
    if (deviceId && !nvrId) nvrId = /^nvrch-(.+)-\d+$/.test(deviceId) ? /^nvrch-(.+)-\d+$/.exec(deviceId)[1] : await grabadorDe(prisma, deviceId);
    const ids = [deviceId, nvrId].filter(Boolean);
    const porEquipo = lista.find((s) => (s.alcance === "camara" || s.alcance === "grabador") && ids.includes(s.id)); if (porEquipo) return porEquipo;
    if (!lista.some((s) => s.alcance === "area" || s.alcance === "cliente")) return null;
    const L = require("./lib-clientes");
    const { padre, equipoArea } = await L.mapa(prisma);
    for (const id of ids) {
        let a = equipoArea[id], vueltas = 0;
        while (a && vueltas++ < 25) { const s = lista.find((x) => x.alcance === "area" && x.id === a); if (s) return s; a = padre[a]; }
    }
    const c = await L.clienteDe(prisma, ...ids).catch(() => null);
    return (c && lista.find((s) => s.alcance === "cliente" && s.id === c.id)) || null;
}

module.exports = { CLAVE, ALCANCES, leer, poner, quitar, deEvento };
