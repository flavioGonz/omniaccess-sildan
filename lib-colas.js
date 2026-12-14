"use strict";
/**
 * El reparto de eventos a operadores (colas de operadores, etapa 3, 14/12/2026).
 *
 * Corre en el vigía, cada 10 s, haya o no una consola abierta: la red de seguridad no puede depender de que
 * alguien esté mirando. Hace cuatro cosas, en este orden:
 *   1. devuelve a la cola lo de quien se desconectó;
 *   2. lo que entró de un cliente tomado pasa a quien lo tiene;
 *   3. lo asignado que nadie miró se le ofrece a otro compañero;
 *   4. si el reparto automático está prendido, lo que no tiene dueño va al disponible con menos carga;
 * y al final avisa de lo que sigue sin dueño y ya esperó demasiado.
 *
 * El reparto automático y el aviso de lo que espera sin dueño vienen APAGADOS (CASOS_REPARTO, CASOS_ESCALAR):
 * los prende un administrador desde la consola. Los puntos 1 a 3 corren siempre.
 *
 * Por qué el aviso también viene apagado: el día que se escribió esto (14/12) había 102 eventos con alguien
 * en la imagen esperando sin dueño, el más viejo de hacía 13 horas, porque hasta ese día nadie «tomaba»
 * nada. Prendido de fábrica habría sonado cada dos minutos en todas las consolas, para siempre. Por lo mismo
 * sólo se avisa lo de la última hora: lo más viejo es atraso, no una urgencia.
 *
 * Quién tiene cada alarma es AlarmaAtendida.operador y quién tiene cada cliente es ClienteTomado, lo mismo
 * que usa la web (src/lib/casos-cliente.ts): una sola verdad, en la base.
 */
const L = require("./lib-clientes");
const { grupoDe } = require("./lib-siluetas");

/** Lo mismo que CAIDO_MS de src/lib/operadores-reglas.ts (tests/colas.test.ts falla si dejan de coincidir). */
const CAIDO_MS = 150_000;
const VENTANA_MS = 24 * 3_600_000;
const EQUIPO_VENTANA_MS = 12 * 3_600_000;
/** Cada cuánto se repite el aviso en pantalla de «hay eventos sin dueño», y el de Telegram. */
const REPETIR_PANTALLA_MS = 2 * 60_000;
const REPETIR_TELEGRAM_MS = 10 * 60_000;

// ── Reglas puras ───────────────────────────────────────────────────────────────

const visible = (f, ahora) => (ahora - new Date(f.latido).getTime() > CAIDO_MS ? "desconectado" : f.estado === "PAUSA" ? "pausa" : f.estado === "FUERA" ? "fuera" : "disponible");

function num(v, defecto, min, max) { const n = Number(v); return Number.isFinite(n) && String(v ?? "").trim() !== "" ? Math.max(min, Math.min(max, n)) : defecto; }
/** Los ajustes, con sus valores de fábrica: todo lo que cambia el trabajo de los operadores viene apagado. */
function ajustesDe(m) {
    return {
        reparto: m.CASOS_REPARTO === "auto",
        escalar: m.CASOS_ESCALAR === "true",
        reofrecerMs: num(m.CASOS_REOFRECER_SEG, 60, 15, 900) * 1000,
        escalarMs: num(m.CASOS_ESCALAR_MIN, 3, 1, 120) * 60_000,
    };
}

/**
 * A quién se le asigna: al disponible con menos eventos a su nombre; a igual carga, al que hace más que no
 * recibe nada; y si también empatan, por nombre (para que dos vueltas seguidas elijan igual).
 * `excluidos`: a quienes ya se les ofreció. → el nombre, o null si no queda nadie.
 */
function elegirOperador(disponibles, excluidos = []) {
    const c = disponibles.filter((o) => !excluidos.includes(o.operador));
    if (!c.length) return null;
    c.sort((a, b) => (a.casos - b.casos) || ((a.ultima || 0) - (b.ultima || 0)) || String(a.operador).localeCompare(String(b.operador)));
    return c[0].operador;
}

/** Un cliente asignado por el reparto que su operador no abrió en el plazo: se le ofrece a otro. Lo que tomó a mano no se reofrece. */
const debeReofrecer = (t, ahora, ms) => !!t.auto && !t.visto && ahora - new Date(t.desde).getTime() > ms;

/** ¿omni-vision vio una persona o un vehículo en la captura? Es lo que separa un evento que apura de un disparo cualquiera. */
function hayAlguien(estado, analisis) {
    if (estado !== "OK" || !analisis || !Array.isArray(analisis.objetos)) return false;
    // El mismo criterio de grupo que las siluetas de los avisos (lib-siluetas): los modelos nombran distinto.
    return analisis.objetos.some((o) => o && (o.confianza == null || o.confianza >= 0.5) && ["persona", "vehiculo"].includes(grupoDe(o)));
}

/** Más viejo que esto ya no es una urgencia que avisar: es atraso de la cola. */
const ESCALAR_HASTA_MS = 60 * 60_000;
/** Lo que hay que escalar: eventos sin dueño, con alguien en la imagen, que ya esperaron el plazo y son de la última hora. */
const paraEscalar = (sinDueno, ahora, ms) => sinDueno.filter((e) => { const espera = ahora - new Date(e.ts).getTime(); return e.alguien && espera > ms && espera <= ESCALAR_HASTA_MS; });

const plural = (n, uno, muchos) => `${n} ${n === 1 ? uno : muchos}`;
function textoEscalar({ cuantos, minutos, clientes, disponibles }) {
    const donde = clientes.length ? ` (${clientes.slice(0, 3).join(", ")}${clientes.length > 3 ? ` y ${clientes.length - 3} más` : ""})` : "";
    return `${plural(cuantos, "evento con alguien en la imagen sin dueño", "eventos con alguien en la imagen sin dueño")}${donde} · el más viejo espera ${minutos} min${disponibles ? "" : " · ningún operador disponible"}`;
}

// ── La vuelta ──────────────────────────────────────────────────────────────────

let mapaCl = { t: 0, de: {} };
async function clienteDeCamaras(prisma) {
    if (Date.now() - mapaCl.t < 20_000) return mapaCl.de;
    const [cams, fila] = await Promise.all([
        prisma.device.findMany({ where: { deviceType: { in: ["CAMERA", "LPR_INTERIOR"] } }, select: { id: true, ip: true } }),
        prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } }),
    ]);
    let canales = {}; try { canales = JSON.parse((fila && fila.value) || "{}") || {}; } catch { canales = {}; }
    const de = {};
    for (const c of cams) {
        const e = canales[c.ip] || {};
        const cl = await L.clienteDe(prisma, c.id, e.nvr || e.nvrId || null).catch(() => null);
        de[c.id] = cl ? { id: String(cl.id), nombre: String(cl.nombre || "Cliente") } : null;
    }
    mapaCl = { t: Date.now(), de };
    return de;
}

async function asignar(prisma, claves, operador) {
    if (!claves.length) return;
    const ahora = new Date();
    const hay = new Set((await prisma.alarmaAtendida.findMany({ where: { clave: { in: claves } }, select: { clave: true } })).map((f) => f.clave));
    const nuevas = claves.filter((c) => !hay.has(c));
    if (nuevas.length) await prisma.alarmaAtendida.createMany({ data: nuevas.map((clave) => ({ clave, atendida: false, operador, operadorDesde: ahora, por: operador })), skipDuplicates: true });
    const viejas = claves.filter((c) => hay.has(c));
    if (viejas.length) await prisma.alarmaAtendida.updateMany({ where: { clave: { in: viejas }, atendida: false }, data: { operador, operadorDesde: ahora } });
}

const avisado = { pantalla: 0, telegram: 0 };
let corriendo = false;

/**
 * Una vuelta. `emitir(evento, datos)` manda a las consolas; `telegram(texto)` encola el aviso al supervisor;
 * `log(...)`. → un resumen de lo que hizo (para el log y las pruebas).
 */
async function vuelta(prisma, { emitir = () => { }, telegram = async () => { }, log = () => { } } = {}) {
    if (corriendo) return null;
    corriendo = true;
    const hecho = { soltados: 0, seguidos: 0, reofrecidos: 0, asignados: 0, escalados: 0 };
    try {
        const ahora = Date.now();
        const [filasAj, operadores] = await Promise.all([
            prisma.setting.findMany({ where: { key: { in: ["CASOS_REPARTO", "CASOS_ESCALAR", "CASOS_REOFRECER_SEG", "CASOS_ESCALAR_MIN"] } } }),
            prisma.operadorEstado.findMany({ where: { latido: { gte: new Date(ahora - EQUIPO_VENTANA_MS) } } }),
        ]);
        const aj = ajustesDe(Object.fromEntries(filasAj.map((f) => [f.key, f.value])));

        // 1. Quien dejó de latir: lo suyo vuelve a la cola, una sola vez.
        for (const f of operadores) {
            if (visible(f, ahora) !== "desconectado" || f.caido) continue;
            const r = await prisma.alarmaAtendida.updateMany({ where: { operador: f.operador, atendida: false }, data: { operador: null, operadorDesde: null } });
            await prisma.clienteTomado.deleteMany({ where: { operador: f.operador } });
            await prisma.operadorEstado.update({ where: { operador: f.operador }, data: { caido: true } }).catch(() => null);
            hecho.soltados += r.count;
            emitir("operador_estado", { operador: f.operador, estado: "desconectado", liberados: r.count, texto: `${f.operador} se desconectó${r.count ? ` · ${plural(r.count, "evento vuelve", "eventos vuelven")} a la cola` : ""}` });
        }
        const disponibles = operadores.filter((f) => visible(f, ahora) === "disponible").map((f) => f.operador);

        // Lo pendiente, con su dueño y su cliente.
        const de = await clienteDeCamaras(prisma);
        const dets = await prisma.detection.findMany({
            where: { acknowledged: false, type: { notIn: ["MOTION", "CENTRAL"] }, timestamp: { gte: new Date(ahora - VENTANA_MS) }, deviceId: { in: Object.keys(de) } },
            select: { id: true, deviceId: true, timestamp: true, verifEstado: true, verifAnalisis: true }, orderBy: { timestamp: "asc" }, take: 3000,
        });
        const filas = dets.length ? await prisma.alarmaAtendida.findMany({ where: { clave: { in: dets.map((d) => `d:${d.id}`) } }, select: { clave: true, operador: true, atendida: true } }) : [];
        const fila = new Map(filas.map((f) => [f.clave, f]));
        const pend = dets.filter((d) => !(fila.get(`d:${d.id}`) || {}).atendida).map((d) => ({ clave: `d:${d.id}`, cliente: de[d.deviceId] || null, ts: d.timestamp, operador: (fila.get(`d:${d.id}`) || {}).operador || null, alguien: hayAlguien(d.verifEstado, d.verifAnalisis) }));
        const carga = new Map(disponibles.map((o) => [o, 0]));
        for (const p of pend) if (p.operador && carga.has(p.operador)) carga.set(p.operador, carga.get(p.operador) + 1);
        const candidatos = () => disponibles.map((o) => ({ operador: o, casos: carga.get(o) || 0 }));
        const duenoDe = new Map((await prisma.clienteTomado.findMany()).map((t) => [t.clienteId, t]));

        // 2. Lo que entró de un cliente tomado es de quien lo tiene.
        for (const t of duenoDe.values()) {
            const sueltas = pend.filter((p) => !p.operador && p.cliente && p.cliente.id === t.clienteId);
            if (!sueltas.length) continue;
            await asignar(prisma, sueltas.map((p) => p.clave), t.operador);
            await prisma.clienteTomado.update({ where: { clienteId: t.clienteId }, data: { actividad: new Date() } }).catch(() => null);
            for (const p of sueltas) p.operador = t.operador;
            if (carga.has(t.operador)) carga.set(t.operador, carga.get(t.operador) + sueltas.length);
            hecho.seguidos += sueltas.length;
        }

        // 3. Lo asignado que nadie miró se le ofrece a otro; si no queda a quién, vuelve a la cola.
        for (const t of [...duenoDe.values()]) {
            if (!debeReofrecer(t, ahora, aj.reofrecerMs)) continue;
            const probados = [...String(t.intentos || "").split("\n").filter(Boolean), t.operador];
            const otro = elegirOperador(candidatos(), probados);
            const suyas = pend.filter((p) => p.operador === t.operador && p.cliente && p.cliente.id === t.clienteId);
            const nombre = (suyas[0] && suyas[0].cliente.nombre) || (Object.values(de).find((c) => c && c.id === t.clienteId) || {}).nombre || "un cliente";
            if (otro) {
                await asignar(prisma, suyas.map((p) => p.clave), otro);
                await prisma.clienteTomado.update({ where: { clienteId: t.clienteId }, data: { operador: otro, desde: new Date(), actividad: new Date(), visto: null, intentos: probados.join("\n") } });
                for (const p of suyas) p.operador = otro;
                carga.set(otro, (carga.get(otro) || 0) + suyas.length);
                emitir("caso_reofrecido", { clienteId: t.clienteId, cliente: nombre, de: t.operador, operador: otro, cuantas: suyas.length, auto: true, texto: `${t.operador} no abrió ${nombre}: pasa a ${otro}` });
            } else {
                if (suyas.length) await prisma.alarmaAtendida.updateMany({ where: { clave: { in: suyas.map((p) => p.clave) }, atendida: false }, data: { operador: null, operadorDesde: null } });
                await prisma.clienteTomado.delete({ where: { clienteId: t.clienteId } }).catch(() => null);
                for (const p of suyas) p.operador = null;
                duenoDe.delete(t.clienteId);
                emitir("caso_soltado", { clienteId: t.clienteId, cliente: nombre, operador: t.operador, cuantas: suyas.length, texto: `Nadie abrió ${nombre}: vuelve a la cola${suyas.length ? ` con ${plural(suyas.length, "evento", "eventos")}` : ""}` });
            }
            hecho.reofrecidos++;
        }

        // 4. Reparto automático (sólo si está prendido): por cliente, primero el que más espera.
        if (aj.reparto && disponibles.length) {
            const porCliente = new Map();
            for (const p of pend) if (!p.operador && p.cliente && !duenoDe.has(p.cliente.id)) porCliente.set(p.cliente.id, [...(porCliente.get(p.cliente.id) || []), p]);
            for (const [clienteId, lista] of porCliente) {
                const a = elegirOperador(candidatos());
                if (!a) break;
                await prisma.clienteTomado.upsert({ where: { clienteId }, update: { operador: a, desde: new Date(), actividad: new Date(), auto: true, visto: null, intentos: null }, create: { clienteId, operador: a, auto: true } });
                await asignar(prisma, lista.map((p) => p.clave), a);
                for (const p of lista) p.operador = a;
                carga.set(a, (carga.get(a) || 0) + lista.length);
                hecho.asignados += lista.length;
                emitir("caso_tomado", { clienteId, cliente: lista[0].cliente.nombre, operador: a, cuantas: lista.length, auto: true, texto: `${lista[0].cliente.nombre} asignado a ${a} · ${plural(lista.length, "evento", "eventos")}` });
            }
        }

        // 5. Lo que sigue sin dueño y ya esperó demasiado (sólo si está prendido): en pantalla y por Telegram.
        const viejos = paraEscalar(pend.filter((p) => !p.operador), ahora, aj.escalarMs);
        hecho.escalados = viejos.length;
        if (aj.escalar && viejos.length) {
            const datos = { cuantos: viejos.length, minutos: Math.round((ahora - new Date(viejos[0].ts).getTime()) / 60_000), clientes: [...new Set(viejos.map((p) => p.cliente && p.cliente.nombre).filter(Boolean))], disponibles: disponibles.length };
            const texto = textoEscalar(datos);
            if (ahora - avisado.pantalla > REPETIR_PANTALLA_MS) { avisado.pantalla = ahora; emitir("eventos_sin_dueno", { ...datos, texto }); }
            if (ahora - avisado.telegram > REPETIR_TELEGRAM_MS) { avisado.telegram = ahora; await telegram(`⚠️ OmniAccess · ${texto}`).catch((e) => log("no se pudo avisar por Telegram:", e.message)); }
        }
        return hecho;
    } finally { corriendo = false; }
}

module.exports = { CAIDO_MS, visible, ajustesDe, elegirOperador, debeReofrecer, hayAlguien, paraEscalar, textoEscalar, vuelta };
