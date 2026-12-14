import { prisma } from "@/lib/prisma";
import { avisarPorSocket } from "@/lib/avisar";
import { margenMs, sigueTomado, textoDeAviso, type Tomado } from "@/lib/casos-cliente-reglas";

/**
 * Tomar un cliente (colas de operadores, etapa 1; las reglas están en lib/casos-cliente-reglas).
 *
 * Quién tiene cada alarma sigue siendo AlarmaAtendida.operador —la misma verdad que usan «Mis casos» y la
 * bitácora—. Lo nuevo es la fila de ClienteTomado: mientras existe, los eventos de ese cliente que nadie
 * tiene pasan a ese operador. Todo vive en la base: si la web se reinicia, nadie pierde lo que tenía.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const L = require("../../lib-clientes.js");
const VENTANA_MS = 24 * 3_600_000;

/** De qué cliente es cada cámara de intrusión. Se arma una vez cada 20 s: lo consultan todas las consolas abiertas. */
let mapa: { t: number; de: Record<string, { id: string; nombre: string } | null> } | null = null;
export async function clienteDeCamaras(): Promise<Record<string, { id: string; nombre: string } | null>> {
    if (mapa && Date.now() - mapa.t < 20_000) return mapa.de;
    const [cams, fila] = await Promise.all([
        // Con los grabadores, como lib-colas.js: el evento de un canal sin cámara cargada cuelga del grabador.
        prisma.device.findMany({ where: { deviceType: { in: ["CAMERA", "LPR_INTERIOR", "NVR"] as never } }, select: { id: true, ip: true, deviceType: true } }),
        prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } }),
    ]);
    let canales: Record<string, { nvr?: string; nvrId?: string }> = {};
    try { canales = JSON.parse(fila?.value || "{}") || {}; } catch { canales = {}; }
    const de: Record<string, { id: string; nombre: string } | null> = {};
    for (const c of cams) {
        const nvr = String(c.deviceType) === "NVR" ? c.id : (canales[c.ip]?.nvr || canales[c.ip]?.nvrId || null);
        const cl = await L.clienteDe(prisma, c.id, nvr).catch(() => null);
        de[c.id] = cl ? { id: String(cl.id), nombre: String(cl.nombre || "Cliente") } : null;
    }
    mapa = { t: Date.now(), de };
    return de;
}

async function margen(): Promise<number> {
    const f = await prisma.setting.findUnique({ where: { key: "CASOS_MARGEN_MIN" } }).catch(() => null);
    return margenMs(f?.value);
}

/** Las detecciones de esas cámaras que esperan decisión, con quién las tiene. */
async function pendientesDe(camaras: string[]): Promise<{ clave: string; deviceId: string | null; operador: string | null }[]> {
    if (!camaras.length) return [];
    const dets = await prisma.detection.findMany({
        where: { deviceId: { in: camaras }, acknowledged: false, type: { notIn: ["MOTION", "CENTRAL"] }, timestamp: { gte: new Date(Date.now() - VENTANA_MS) } },
        select: { id: true, deviceId: true }, orderBy: { timestamp: "desc" }, take: 2000,
    });
    if (!dets.length) return [];
    const filas = await prisma.alarmaAtendida.findMany({ where: { clave: { in: dets.map((d) => `d:${d.id}`) } }, select: { clave: true, operador: true, atendida: true } });
    const de = new Map(filas.map((f) => [f.clave, f]));
    return dets.filter((d) => !de.get(`d:${d.id}`)?.atendida).map((d) => ({ clave: `d:${d.id}`, deviceId: d.deviceId, operador: de.get(`d:${d.id}`)?.operador || null }));
}

/** Deja esas alarmas a nombre de `operador`. */
async function asignar(claves: string[], operador: string) {
    if (!claves.length) return;
    const ahora = new Date();
    const hay = new Set((await prisma.alarmaAtendida.findMany({ where: { clave: { in: claves } }, select: { clave: true } })).map((f) => f.clave));
    const nuevas = claves.filter((c) => !hay.has(c));
    if (nuevas.length) await prisma.alarmaAtendida.createMany({ data: nuevas.map((clave) => ({ clave, atendida: false, operador, operadorDesde: ahora, por: operador })), skipDuplicates: true });
    const viejas = claves.filter((c) => hay.has(c));
    if (viejas.length) await prisma.alarmaAtendida.updateMany({ where: { clave: { in: viejas }, atendida: false }, data: { operador, operadorDesde: ahora } });
}

export type ResultadoTomar = { ok: true; clienteId: string | null; cliente: string | null; cuantas: number; aQuien: string | null } | { ok: false; motivo: string; operador: string };

/**
 * `yo` toma el cliente de esa cámara: se queda con todo lo suyo que esté esperando y con lo que entre. Si lo
 * tiene otro, sólo un administrador puede quitárselo. Una cámara sin cliente cargado no toma nada más que su alarma.
 */
export async function tomarCliente(deviceId: string | null | undefined, yo: string, esAdmin: boolean): Promise<ResultadoTomar> {
    const de = await clienteDeCamaras();
    const cl = deviceId ? de[deviceId] : null;
    if (!cl) return { ok: true, clienteId: null, cliente: null, cuantas: 0, aQuien: null };
    const camaras = Object.keys(de).filter((id) => de[id]?.id === cl.id);
    const [actual, pend, ms] = await Promise.all([prisma.clienteTomado.findUnique({ where: { clienteId: cl.id } }), pendientesDe(camaras), margen()]);
    const vigente = actual && actual.operador !== yo && sigueTomado(actual, pend.filter((p) => p.operador === actual.operador).length, Date.now(), ms) ? actual : null;
    if (vigente && !esAdmin) return { ok: false, motivo: `${cl.nombre} lo está atendiendo ${vigente.operador}.`, operador: vigente.operador };
    const ahora = new Date();
    await prisma.clienteTomado.upsert({ where: { clienteId: cl.id }, update: { operador: yo, desde: actual?.operador === yo ? actual.desde : ahora, actividad: ahora, auto: false, visto: ahora, intentos: null }, create: { clienteId: cl.id, operador: yo, desde: ahora, actividad: ahora, visto: ahora } });
    // Suyo pasa a ser lo que nadie tenía y, si se lo quitó a otro, lo que tenía ese otro. Lo que tiene un tercero no se toca.
    const mias = pend.filter((p) => !p.operador || (vigente && p.operador === vigente.operador)).map((p) => p.clave);
    await asignar(mias, yo);
    if (vigente) await prisma.alarmaGestion.create({ data: { clave: `c:${cl.id}`, accion: "TOMO", por: yo, detalle: `le tomó el cliente ${cl.nombre} a ${vigente.operador} (${mias.length} eventos)` } }).catch(() => null);
    const aviso = { clienteId: cl.id, cliente: cl.nombre, operador: yo, cuantas: mias.length, aQuien: vigente?.operador || null };
    avisarPorSocket("caso_tomado", { ...aviso, texto: textoDeAviso(aviso) });
    return { ok: true, clienteId: cl.id, cliente: cl.nombre, cuantas: mias.length, aQuien: vigente?.operador || null };
}

/** Soltar el cliente de esa cámara (al «pasar» un caso): lo suyo que no resolvió queda sin dueño, para que lo tome otro. */
export async function soltarCliente(deviceId: string | null | undefined, yo: string): Promise<void> {
    const de = await clienteDeCamaras();
    const cl = deviceId ? de[deviceId] : null;
    if (!cl) return;
    const actual = await prisma.clienteTomado.findUnique({ where: { clienteId: cl.id } });
    if (!actual || actual.operador !== yo) return;
    const camaras = Object.keys(de).filter((id) => de[id]?.id === cl.id);
    const suyas = (await pendientesDe(camaras)).filter((p) => p.operador === yo).map((p) => p.clave);
    if (suyas.length) await prisma.alarmaAtendida.updateMany({ where: { clave: { in: suyas }, atendida: false }, data: { operador: null, operadorDesde: null } });
    await prisma.clienteTomado.delete({ where: { clienteId: cl.id } }).catch(() => null);
    avisarPorSocket("caso_soltado", { clienteId: cl.id, cliente: cl.nombre, operador: yo, cuantas: suyas.length, texto: `${yo} soltó ${cl.nombre}${suyas.length ? ` · ${suyas.length} evento${suyas.length !== 1 ? "s" : ""} sin dueño` : ""}` });
}

/**
 * Lo que entró de un cliente tomado pasa a quien lo tiene, y el cliente que ya no tiene nada pendiente y
 * agotó su margen se libera. Lo llama la consola en cada consulta; corre a lo sumo una vez cada 3 s.
 */
let ultima = 0, enCurso: Promise<void> | null = null;
export async function repartirLoNuevo(): Promise<void> {
    if (enCurso) return enCurso;
    if (Date.now() - ultima < 3_000) return;
    enCurso = (async () => {
        const tomados = await prisma.clienteTomado.findMany();
        if (!tomados.length) return;
        const [de, ms] = await Promise.all([clienteDeCamaras(), margen()]);
        for (const t of tomados) {
            const camaras = Object.keys(de).filter((id) => de[id]?.id === t.clienteId);
            const pend = await pendientesDe(camaras);
            const sueltas = pend.filter((p) => !p.operador).map((p) => p.clave);
            const suyas = pend.filter((p) => p.operador === t.operador).length;
            if (sueltas.length) {
                await asignar(sueltas, t.operador);
                await prisma.clienteTomado.update({ where: { clienteId: t.clienteId }, data: { actividad: new Date() } }).catch(() => null);
            } else if (!sigueTomado(t, suyas, Date.now(), ms)) {
                await prisma.clienteTomado.delete({ where: { clienteId: t.clienteId } }).catch(() => null);
            }
        }
    })().catch((e) => console.error("[casos-cliente] reparto:", e?.message || e)).finally(() => { ultima = Date.now(); enCurso = null; });
    return enCurso;
}

/** Quién tiene cada cliente ahora. */
export async function clientesTomados(): Promise<Record<string, Tomado>> {
    const filas = await prisma.clienteTomado.findMany().catch(() => []);
    return Object.fromEntries(filas.map((f) => [f.clienteId, { operador: f.operador, desde: f.desde.toISOString(), actividad: f.actividad.toISOString(), auto: f.auto, visto: !!f.visto }]));
}

/** Quién tiene al cliente de esa cámara, si alguien: para que el servidor no deje decidir sobre lo ajeno. */
export async function duenoDeCamara(deviceId: string | null | undefined): Promise<string | null> {
    if (!deviceId) return null;
    const cl = (await clienteDeCamaras())[deviceId];
    if (!cl) return null;
    return (await prisma.clienteTomado.findUnique({ where: { clienteId: cl.id }, select: { operador: true } }).catch(() => null))?.operador || null;
}

/** Algo se resolvió de ese cliente: corre el margen desde ahora. */
export async function tocarActividad(deviceId: string | null | undefined, yo: string | null): Promise<void> {
    if (!deviceId || !yo) return;
    const cl = (await clienteDeCamaras())[deviceId];
    // Hacer algo sobre el cliente también es haberlo visto: lo que el reparto le asignó ya no se le ofrece a otro.
    if (cl) await prisma.clienteTomado.updateMany({ where: { clienteId: cl.id, operador: yo }, data: { actividad: new Date(), visto: new Date() } }).catch(() => null);
}

/** El operador abrió un evento del cliente que el reparto le asignó: ya lo vio, no se le ofrece a otro. */
export async function acusarCliente(clienteId: string, yo: string): Promise<boolean> {
    const r = await prisma.clienteTomado.updateMany({ where: { clienteId, operador: yo, visto: null }, data: { visto: new Date(), actividad: new Date() } }).catch(() => ({ count: 0 }));
    return r.count > 0;
}
