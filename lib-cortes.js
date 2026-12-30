/**
 * Historial de cortes de los equipos que llaman al centro (29/12).
 *
 * Hasta acá sólo había un contador «cortes desde que arrancó», que se perdía con cada reinicio y no decía ni cuánto
 * duró cada uno ni por qué. Sin eso no se podía contestar «¿cuánto estuvo afuera?» (el relevo del 29/12 se vio
 * actuar, pero no se pudo medir) ni mostrarle a un cliente que el problema es su internet.
 *
 * El inicio de un corte es el ÚLTIMO CONTACTO del canal que murió, no el momento en que nos dimos cuenta: es lo más
 * cerca de la verdad que se puede saber (el latido es cada 20 s, así que el error es de hasta 20 s).
 */
const CAUSAS = {
    "ip-sitio": "Cambió la IP del sitio",
    "relevo": "El equipo volvió a llamar (reinicio suyo o de su router)",
    "silencio": "Dejó de contestar",
    "cierre": "El equipo cerró la conexión",
    "sin-video": "Se cortó para que traiga conexiones de video",
    "ip-centro": "Cambió la IP pública del centro",
    "reinicio-centro": "Reinicio del servicio del centro",
    "desconocida": "No se sabe",
};

/** Con la IP de vuelta se afina la causa: si volvió desde otra IP, fue un cambio de IP del sitio. */
function afinar(causa, ipAntes, ipDespues) {
    if (["silencio", "cierre", "relevo"].includes(causa) && ipAntes && ipDespues && ipAntes !== ipDespues) return "ip-sitio";
    return causa;
}

// Una fila a la vez por equipo: el corte se abre y a los segundos se cierra, y no tienen que cruzarse.
const colas = new Map();
function enFila(deviceId, f) {
    const p = (colas.get(deviceId) || Promise.resolve()).then(f, f);
    colas.set(deviceId, p.catch(() => { })); return p;
}

function abrir(prisma, { deviceId, via, inicio, causa, ipAntes }) {
    if (!deviceId) return Promise.resolve(null);
    return enFila(deviceId, async () => {
        const ya = await prisma.corteConexion.findFirst({ where: { deviceId, fin: null } });
        if (ya) return ya;
        return prisma.corteConexion.create({ data: { deviceId, via, inicio: inicio || new Date(), causa: CAUSAS[causa] ? causa : "desconocida", ipAntes: ipAntes || null } });
    });
}

function cerrar(prisma, { deviceId, fin, ipDespues }) {
    if (!deviceId) return Promise.resolve(0);
    return enFila(deviceId, async () => {
        const abiertos = await prisma.corteConexion.findMany({ where: { deviceId, fin: null } });
        const f = fin || new Date();
        for (const c of abiertos) {
            await prisma.corteConexion.update({ where: { id: c.id }, data: { fin: f, ipDespues: ipDespues || null, segundos: Math.max(0, Math.round((f.getTime() - c.inicio.getTime()) / 1000)), causa: afinar(c.causa, c.ipAntes, ipDespues) } });
        }
        return abiertos.length;
    });
}

/**
 * Al arrancar un registro: lo que pasó mientras estuvo abajo no lo vio nadie. Para cada equipo adoptado que alguna
 * vez llamó: si ya volvió, queda anotado el corte del reinicio; si no, queda abierto desde su último contacto.
 * `equipos`: [{ deviceId, conectadoDesde: ms | null, ip }]. También deja anotado desde cuándo se mide (CORTES_DESDE).
 */
async function alArrancar(prisma, { via, equipos, ahora = Date.now(), ultimos = null }) {
    const desde = await prisma.setting.findUnique({ where: { key: "CORTES_DESDE" } }).catch(() => null);
    if (!desde) await prisma.setting.create({ data: { key: "CORTES_DESDE", value: new Date(ahora).toISOString() } }).catch(() => { });
    // `ultimos`: el último contacto de cada equipo leído ANTES de empezar a escuchar. Leerlo acá no sirve (30/12): el
    // equipo que ya volvió se lo pisó al entrar, y el corte del reinicio salía de 0 segundos y con el inicio después del fin.
    const ultimo = ultimos || await ultimosContactos(prisma);
    for (const e of equipos) {
        await enFila(e.deviceId, async () => {
            const abierto = await prisma.corteConexion.findFirst({ where: { deviceId: e.deviceId, fin: null } });
            if (abierto) return;                       // ya se sabe que está afuera (o `cerrar` lo cierra cuando entre)
            const u = ultimo.get(e.deviceId); if (!u) return;   // nunca llamó: no es un corte
            const reciente = ahora - u.getTime() < 5 * 60_000;
            if (e.conectadoDesde) {
                if (!reciente) return;                 // volvió, pero venía de afuera de antes: no hay con qué medirlo
                if (e.conectadoDesde <= u.getTime()) return;   // un corte no puede terminar antes de empezar
                const ya = await prisma.corteConexion.findFirst({ where: { deviceId: e.deviceId, fin: { gte: u } } });
                if (ya) return;
                await prisma.corteConexion.create({ data: { deviceId: e.deviceId, via, inicio: u, fin: new Date(e.conectadoDesde), segundos: Math.max(0, Math.round((e.conectadoDesde - u.getTime()) / 1000)), causa: "reinicio-centro", ipDespues: e.ip || null } });
            } else {
                await prisma.corteConexion.create({ data: { deviceId: e.deviceId, via, inicio: u, causa: reciente ? "reinicio-centro" : "desconocida" } });
            }
        });
    }
}

/** El último contacto de cada equipo, como está en la base ahora. Los registros lo piden apenas arrancan. */
async function ultimosContactos(prisma) {
    const fichas = await prisma.device.findMany({ where: { lastOnlinePush: { not: null } }, select: { id: true, lastOnlinePush: true } });
    return new Map(fichas.map((d) => [d.id, d.lastOnlinePush]));
}

/**
 * Cambió la IP pública del centro (lo nota hik-registro, que es quien la vigila): los cortes de los últimos minutos,
 * de cualquier equipo, fueron por eso y no por el sitio.
 */
function porCambioDeIpDelCentro(prisma, ahora = Date.now()) {
    return prisma.corteConexion.updateMany({ where: { inicio: { gte: new Date(ahora - 10 * 60_000) }, causa: { in: ["silencio", "cierre", "relevo"] } }, data: { causa: "ip-centro" } });
}

/* ── Lo que sigue no toca la base: se prueba en tests/cortes.test.ts ── */

/**
 * Cortes «generales»: varios sitios distintos cayeron casi juntos, así que el problema estuvo del lado del centro
 * (su internet, su IP o su servicio) y no en cada sitio. Sitios distintos = IP de salida distinta: cuatro equipos
 * del mismo local caen juntos cada vez que al local le cambia la IP, y eso no es un corte general.
 * Devuelve el conjunto de ids de corte que son generales.
 */
function generales(cortes, { ventanaMs = 120_000, sitiosMin = 3 } = {}) {
    const orden = [...cortes].sort((a, b) => new Date(a.inicio) - new Date(b.inicio)); const sale = new Set();
    for (let i = 0; i < orden.length; i++) {
        const t0 = new Date(orden[i].inicio).getTime(); const grupo = [];
        for (let j = i; j < orden.length && new Date(orden[j].inicio).getTime() - t0 <= ventanaMs; j++) grupo.push(orden[j]);
        const sitios = new Set(grupo.map((c) => c.ipAntes || `equipo:${c.deviceId}`));
        if (sitios.size >= sitiosMin) for (const c of grupo) sale.add(c.id);
    }
    return sale;
}

/** Resumen de un equipo en una ventana: disponibilidad (0..1), cuántos cortes, el peor y si sigue afuera. */
function resumen(cortes, desdeMs, hastaMs) {
    let abajo = 0, n = 0, peor = 0, afueraDesde = null;
    for (const c of cortes) {
        const a = Math.max(desdeMs, new Date(c.inicio).getTime()), b = Math.min(hastaMs, c.fin ? new Date(c.fin).getTime() : hastaMs);
        if (!c.fin) afueraDesde = new Date(c.inicio).toISOString();
        if (b <= a) continue;
        abajo += b - a; n++; peor = Math.max(peor, b - a);
    }
    const total = Math.max(1, hastaMs - desdeMs);
    return { disponibilidad: Math.max(0, 1 - abajo / total), cortes: n, peorSeg: Math.round(peor / 1000), abajoSeg: Math.round(abajo / 1000), afueraDesde };
}

module.exports = { CAUSAS, afinar, abrir, cerrar, alArrancar, ultimosContactos, porCambioDeIpDelCentro, generales, resumen };
