/**
 * Sondeo de salud + persistencia histórica + evaluación de alertas.
 * Lo llama el tick por minuto (/api/devices/health/tick) para tener historia y
 * alertas 24/7 sin depender de que el navegador tenga la página abierta.
 */
import { prisma } from "@/lib/prisma";
import { authenticatedRequest } from "@/lib/digest-auth";
import { xmlField } from "@/lib/isapi-camera";
import { sendTelegramMessage, enviarFotoTelegram } from "@/lib/telegram";
import { claveDeAlerta, leerAjuste, prendido, type AjusteAvisos, type ClaveAviso } from "@/lib/avisos-equipo";
import { CLASE_DE, codigoDeFalla, motivoDeFalla, type MotivoSalud } from "@/lib/salud-motivo";
import { textoDeCaida, textoDeVuelta } from "@/lib/caida-conjunta";

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";

export interface HealthResult {
    id: string; name: string; deviceType: string; ip: string;
    reachable: boolean; latencyMs: number | null;
    memPct: number | null; uptimeSec: number | null; driftSec: number | null;
    disksOk: boolean | null; viewers: number;
    /** Si no contestó, por qué (lib/salud-motivo): conexión, credenciales o estado. null: no se sabe. */
    motivo?: MotivoSalud | null; codigo?: number | null;
    vcaMode: string | null;   // cámaras LPR: 'roadDetection' = ANPR activo; 'smart' = el NVR le robó el motor (AcuSearch/eventos) y NO lee matrículas
}

function auth(d: any) { return { ip: d.ip, username: d.username, password: d.password, authType: d.authType || "DIGEST" }; }

async function go2rtcViewers(): Promise<Record<string, number>> {
    try {
        const r = await fetch(`${GO2RTC}/api/streams`, { cache: "no-store", signal: AbortSignal.timeout(4000) });
        const j: any = await r.json();
        const out: Record<string, number> = {};
        for (const [name, info] of Object.entries<any>(j)) {
            const base = name.replace(/_hd$/, "");
            out[base] = (out[base] || 0) + (Array.isArray(info?.consumers) ? info.consumers.length : 0);
        }
        return out;
    } catch { return {}; }
}

async function probe(d: any, viewers: Record<string, number>): Promise<HealthResult> {
    const res: HealthResult = {
        id: d.id, name: d.name, deviceType: d.deviceType, ip: d.ip,
        reachable: false, latencyMs: null, memPct: null, uptimeSec: null,
        driftSec: null, disksOk: null, viewers: viewers[`lpr_${d.id}`] ?? 0, vcaMode: null,
    };
    const t0 = Date.now();
    let statusXml = "";
    try {
        statusXml = await authenticatedRequest("GET", "/ISAPI/System/status", auth(d), { responseType: "text", accept: "application/xml", timeout: 5000 });
        res.reachable = true;
        res.latencyMs = Date.now() - t0;
    } catch (e) { res.motivo = motivoDeFalla(e, !!d.password); res.codigo = res.motivo === "error" ? codigoDeFalla(e) : null; return res; }

    const up = xmlField(statusXml, "deviceUpTime"); if (up) res.uptimeSec = parseInt(up, 10);
    const memUse = parseFloat(xmlField(statusXml, "memoryUsage") || "");
    const memFree = parseFloat(xmlField(statusXml, "memoryAvailable") || "");
    if (!isNaN(memUse) && !isNaN(memFree) && memUse + memFree > 0) res.memPct = Math.round((memUse / (memUse + memFree)) * 100);
    const devTime = xmlField(statusXml, "currentDeviceTime");

    const jobs: Promise<void>[] = [];
    jobs.push((async () => {
        try {
            const timeXml = await authenticatedRequest("GET", "/ISAPI/System/time", auth(d), { responseType: "text", accept: "application/xml", timeout: 4000 });
            const local = xmlField(timeXml, "localTime") || devTime;
            if (local) { const t = Date.parse(local); if (!isNaN(t)) res.driftSec = Math.round((t - Date.now()) / 1000); }
        } catch { if (devTime) { const t = Date.parse(devTime); if (!isNaN(t)) res.driftSec = Math.round((t - Date.now()) / 1000); } }
    })());
    if (d.deviceType === "LPR_CAMERA") {
        // Modo del recurso inteligente: debe ser roadDetection. Al activar AcuSearch/eventos por canal en el NVR,
        // las iDS-2CD7A46 pasan a "smart" y dejan de leer matrículas (incidente 2026-09-02, 20 h sin capturas).
        jobs.push((async () => {
            try {
                const vca = await authenticatedRequest("GET", "/ISAPI/System/Video/inputs/channels/1/VCAResource", auth(d), { responseType: "text", accept: "application/xml", timeout: 4000 });
                res.vcaMode = xmlField(vca, "type") || null;
            } catch { res.vcaMode = null; }
        })());
    }
    if (d.deviceType === "NVR") {
        jobs.push((async () => {
            try {
                const hddXml = await authenticatedRequest("GET", "/ISAPI/ContentMgmt/Storage/hdd", auth(d), { responseType: "text", accept: "application/xml", timeout: 5000 });
                // La etiqueta puede traer atributos (`<hdd version="1.0">` en DS-7616NXI-K2 V4.83): con
                // `/<hdd>/` a secas el NVR 6 figuraba "sin discos" teniendo uno sano.
                const re = /<hdd(?:\s[^>]*)?>([\s\S]*?)<\/hdd>/gi; let m; let any = false; let allOk = true;
                while ((m = re.exec(hddXml))) {
                    const st = xmlField(m[1], "status");
                    if (st === "notexist") continue;
                    any = true; if (st !== "ok") allOk = false;
                }
                res.disksOk = any ? allOk : null;
            } catch { res.disksOk = null; }
        })());
    }
    await Promise.all(jobs);
    return res;
}

/** Dahua por RPC2: el NVR directo y sus cámaras por el estado del canal en el NVR (lib/salud-dahua). */
async function probeDahua(d: any, viewers: Record<string, number>): Promise<HealthResult> {
    const res: HealthResult = { id: d.id, name: d.name, deviceType: d.deviceType, ip: d.ip, reachable: false, latencyMs: null, memPct: null, uptimeSec: null, driftSec: null, disksOk: null, viewers: viewers[`lpr_${d.id}`] ?? 0, vcaMode: null };
    const { saludDahua } = await import("@/lib/salud-dahua");
    if (d.deviceType === "NVR") {
        const s = await saludDahua(d);
        return { ...res, reachable: s.reachable, latencyMs: s.latencyMs, memPct: s.memPct, uptimeSec: s.uptimeSec, driftSec: s.driftSec, disksOk: s.disksOk };
    }
    const { getChannelMap, resolveNvrById } = await import("@/lib/nvr-resolve");
    const e = (await getChannelMap())[d.ip];
    const nvr = e?.ch ? await resolveNvrById(e.nvrId) : null;
    if (!nvr) return res;
    const s = await saludDahua({ ip: nvr.ip, username: nvr.user, password: nvr.pass });
    // Si el NVR no contesta no se sabe nada de la cámara: no se la marca caída por eso (lo avisa el NVR).
    if (!s.reachable) return { ...res, reachable: true, latencyMs: null };
    return { ...res, reachable: s.canales?.[e!.ch] === "Connected", latencyMs: s.latencyMs, driftSec: null };
}

/**
 * A quiénes se les pregunta cada minuto (y por eso tienen su alerta de «sin respuesta» equipo por
 * equipo): las lectoras y los grabadores Hikvision, y lo de Dahua. Es el mismo criterio de la
 * consulta de abajo, dicho para quien tiene el equipo en la mano (lib/barrido-parque).
 */
export function seMuestrea(d: { brand?: unknown; deviceType?: unknown }): boolean {
    const marca = String(d.brand || ""), tipo = String(d.deviceType || "");
    return (marca === "HIKVISION" && (tipo === "LPR_CAMERA" || tipo === "NVR")) || (marca === "DAHUA" && (tipo === "NVR" || tipo === "CAMERA" || tipo === "LPR_CAMERA"));
}

export async function probeAllDevices(): Promise<HealthResult[]> {
    const devices = await prisma.device.findMany({
        where: { OR: [{ brand: "HIKVISION", deviceType: { in: ["LPR_CAMERA", "NVR"] as any } }, { brand: "DAHUA" as any, deviceType: { in: ["NVR", "CAMERA", "LPR_CAMERA"] as any } }] },
        select: { id: true, name: true, ip: true, username: true, password: true, authType: true, deviceType: true, brand: true },
    });
    const viewers = await go2rtcViewers();
    const { equiposApagados } = await import("@/lib/apagado");
    const apagados = await equiposApagados();
    return Promise.all(devices.filter((d) => !apagados.has(d.id)).map((d) => (String(d.brand) === "DAHUA" ? probeDahua(d, viewers) : probe(d, viewers)).catch((): HealthResult => ({
        id: d.id, name: d.name, deviceType: d.deviceType, ip: d.ip, reachable: false,
        latencyMs: null, memPct: null, uptimeSec: null, driftSec: null, disksOk: null, viewers: 0, vcaMode: null,
    }))));
}

// ── Reglas de alerta ──
const DRIFT_LIMIT = 120;
/** Lo que dice la alerta según por qué no contestó: primero la clase (dónde se arregla), después el hecho. */
const TEXTO_FALLA: Record<MotivoSalud, string> = {
    "sin-red": "Error de conexión: no se llega al equipo por la red",
    clave: "Error de credenciales: está en la red pero rechaza la clave guardada",
    "falta-clave": "Error de credenciales: pide clave y no hay ninguna guardada",
    bloqueado: "Error de credenciales: bloqueó al usuario por intentos fallidos",
    colgada: "Error del equipo: acepta la conexión pero su web no contesta (colgado)",
    error: "Error del equipo: contesta, pero con un error",
};

/** Lo que el equipo tiene prendido (Device.avisos). Sin fila o sin ajuste: todo prendido. */
async function ajusteAvisos(deviceId: string): Promise<AjusteAvisos> {
    const d = await prisma.device.findUnique({ where: { id: deviceId }, select: { avisos: true } }).catch(() => null);
    return leerAjuste(d?.avisos);
}

/**
 * Para quien manda algo más que texto: `clave` es el aviso que gobierna esta alerta cuando el tipo no
 * alcanza (las de imagen: tapada, borrosa o movida), y `foto` la arma sólo si de verdad sale por Telegram o WhatsApp.
 */
export type OpcAlerta = {
    clave?: ClaveAviso; foto?: () => Promise<Buffer | null>;
    /** Abre la alerta sin mandar el mensaje: lo manda quien llama (varias alertas en un solo aviso). */
    sinAviso?: boolean;
};

async function avisar(aj: AjusteAvisos, texto: string, foto?: () => Promise<Buffer | null>) {
    const aTelegram = prendido(aj, "telegram"), aWhatsApp = prendido(aj, "whatsapp");
    if (!aTelegram && !aWhatsApp) return;
    // La foto se arma una sola vez y va por los dos canales.
    const jpeg = foto ? await foto().catch(() => null) : null;
    if (aTelegram) await (jpeg ? enviarFotoTelegram(jpeg, texto) : sendTelegramMessage(texto)).catch(() => { });
    // WhatsApp (30/11): por la cola de despachos, a los números de Ajustes › WhatsApp (lib/avisos-whatsapp).
    if (aWhatsApp) await import("@/lib/avisos-whatsapp").then((m) => m.avisarPorWhatsApp(texto, jpeg)).catch(() => { });
}

/** @returns true si abrió una alerta nueva (false: ya estaba abierta, o ese aviso está apagado en el equipo). */
export async function ensureAlert(deviceId: string, name: string, type: string, severity: string, message: string, opc: OpcAlerta = {}): Promise<boolean> {
    const existing = await prisma.deviceAlert.findFirst({ where: { deviceId, type, active: true } });
    if (existing) return false;
    // El aviso apagado en el equipo no abre alerta: ni en la tabla, ni en Telegram.
    const aj = await ajusteAvisos(deviceId);
    const clave = opc.clave || claveDeAlerta(type);
    if (clave && !prendido(aj, clave)) return false;
    await prisma.deviceAlert.create({ data: { deviceId, type, severity, message, active: true } });
    if (opc.sinAviso) return true;
    const icon = severity === "critical" ? "🔴" : "🟠";
    await avisar(aj, `${icon} <b>ALERTA · ${name}</b>\n${message}`, opc.foto);
    return true;
}

/**
 * Un solo mensaje por varias alertas (15/12: tres lectoras que se callan a la vez son UN problema).
 * Sale por cada canal que tenga prendido al menos uno de los equipos.
 */
export async function avisarDeVarios(deviceIds: string[], texto: string) {
    const ajustes = await Promise.all(deviceIds.map(ajusteAvisos));
    const junto: AjusteAvisos = { telegram: ajustes.some((a) => prendido(a, "telegram")), whatsapp: ajustes.some((a) => prendido(a, "whatsapp")) };
    await avisar(junto, texto);
}
/**
 * Cierra la alerta activa de ese tipo. `silencioso`: se cierra sin avisar por Telegram; es para
 * alertas que se reconocen falsas al cambiar un criterio (no «se normalizó»: nunca estuvo mal).
 */
export async function resolveAlert(deviceId: string, name: string, type: string, opc: Pick<OpcAlerta, "foto"> & { silencioso?: boolean } = {}): Promise<{ openedAt: Date } | null> {
    const existing = await prisma.deviceAlert.findFirst({ where: { deviceId, type, active: true } });
    if (!existing) return null;
    await prisma.deviceAlert.update({ where: { id: existing.id }, data: { active: false, resolvedAt: new Date() } });
    // Devuelve lo que cerró: quien junta varias vueltas en un solo aviso necesita saber desde cuándo estaba.
    if (opc.silencioso) return { openedAt: existing.openedAt };
    await avisar(await ajusteAvisos(deviceId), `🟢 <b>NORMALIZADO · ${name}</b>\n${type === "offline" ? "Volvió a responder" : type === "clave" ? "Volvió a aceptar la clave" : type === "imagen" ? "La imagen volvió a lo habitual" : type === "lectura" ? "Volvió a leer como lee siempre" : type === "silencio" ? "Volvieron a llegar sus eventos" : "Condición resuelta (" + type + ")"}`, opc.foto);
    return { openedAt: existing.openedAt };
}

export async function persistAndAlert(results: HealthResult[]) {
    /* Las caídas y las vueltas de esta vuelta se avisan JUNTAS (29/12, lib/caida-conjunta): dos
       grabadores y dos lectoras que dejan de contestar en el mismo minuto son un problema, no
       cuatro. Se abren y se cierran sin avisar, y al final sale un mensaje. */
    const cayeron: { id: string; nombre: string; texto: string }[] = [];
    const volvieron: { id: string; nombre: string; desde: Date }[] = [];
    for (const r of results) {
        // muestra previa (para anti-flap de offline)
        const prev = await prisma.deviceHealthSample.findFirst({ where: { deviceId: r.id }, orderBy: { ts: "desc" }, select: { reachable: true } }).catch(() => null);
        await prisma.deviceHealthSample.create({
            data: { deviceId: r.id, reachable: r.reachable, motivo: r.reachable ? undefined : r.motivo ?? undefined, latencyMs: r.latencyMs ?? undefined, memPct: r.memPct ?? undefined, uptimeSec: r.uptimeSec ?? undefined, driftSec: r.driftSec ?? undefined, disksOk: r.disksOk ?? undefined, viewers: r.viewers },
        }).catch(() => { });

        // SIN RESPUESTA (2 muestras seguidas, para no titilar)
        if (!r.reachable) {
            /* Se dice POR QUÉ (15/12). Antes todo era «Sin respuesta ISAPI (offline)», en rojo: un
               equipo que rechazaba la clave mandaba a alguien a revisar un cable que estaba bien.
               El que rechaza la clave ESTÁ en la red: no es «offline», es otra alerta («clave»), que
               gobierna el mismo interruptor de avisos y sale como aviso, no como crítica. */
            const clase = r.motivo ? CLASE_DE[r.motivo] : null;
            if (clase === "credenciales") {
                await resolveAlert(r.id, r.name, "offline");
                if (prev && prev.reachable === false) await ensureAlert(r.id, r.name, "clave", "warning", TEXTO_FALLA[r.motivo!], { clave: "offline" });
            } else if (prev && prev.reachable === false) {
                const texto = r.motivo ? TEXTO_FALLA[r.motivo] + (r.motivo === "error" && r.codigo ? ` (HTTP ${r.codigo})` : "") : "Sin respuesta: no contestó la consulta de salud";
                if (await ensureAlert(r.id, r.name, "offline", "critical", texto, { sinAviso: true })) cayeron.push({ id: r.id, nombre: r.name, texto });
            }
        } else {
            const cerrada = await resolveAlert(r.id, r.name, "offline", { silencioso: true });
            if (cerrada) volvieron.push({ id: r.id, nombre: r.name, desde: cerrada.openedAt });
            await resolveAlert(r.id, r.name, "clave");
            // DISCO (NVR)
            if (r.disksOk === false) await ensureAlert(r.id, r.name, "disk", "critical", "Disco del NVR degradado / SMART no OK");
            else if (r.disksOk === true) await resolveAlert(r.id, r.name, "disk");
            // MEMORIA (NVR) con histéresis
            // La memoria se mide y se muestra, pero no alerta: un NVR Hikvision usa casi toda la
            // RAM como caché (NVR 2 de San Nicolás: 98 % sostenido con 108 días de uptime). La
            // alerta "memoria alta" era permanente, y una alerta permanente es ruido que tapa
            // a las que importan (offline, disco, hora). Si algún día hay un caso real de fuga,
            // el umbral vuelve con la evidencia que lo justifique.
            await resolveAlert(r.id, r.name, "mem");
            // DRIFT de reloj
            if (r.driftSec != null && Math.abs(r.driftSec) > DRIFT_LIMIT) await ensureAlert(r.id, r.name, "drift", "warning", `Reloj desfasado ${r.driftSec > 0 ? "+" : ""}${r.driftSec}s vs servidor`);
            else if (r.driftSec != null && Math.abs(r.driftSec) <= DRIFT_LIMIT) await resolveAlert(r.id, r.name, "drift");
            // MODO VCA (cámaras LPR): si no está en roadDetection, el ANPR está apagado
            if (r.deviceType === "LPR_CAMERA" && r.vcaMode) {
                if (r.vcaMode !== "roadDetection") await ensureAlert(r.id, r.name, "vca", "critical", `ANPR apagado: recurso inteligente en modo "${r.vcaMode}" (debe ser roadDetection). Suele pasar al activar AcuSearch/eventos en el canal del NVR. Fix: PUT VCAResource type=roadDetection + reboot.`);
                else await resolveAlert(r.id, r.name, "vca");
            }
        }
    }
    // Uno solo se avisa como siempre; dos o más, en un mensaje que dice cuántos callan en esa red.
    if (cayeron.length === 1) await avisarDeVarios([cayeron[0].id], `🔴 <b>ALERTA · ${cayeron[0].nombre}</b>\n${cayeron[0].texto}`);
    else if (cayeron.length > 1) {
        const { contarAhora } = await import("@/lib/barrido-parque");
        const redes = await contarAhora().catch(() => []);
        await avisarDeVarios(cayeron.map((c) => c.id), textoDeCaida(cayeron.map((c) => c.nombre), redes));
    }
    if (volvieron.length === 1) await avisarDeVarios([volvieron[0].id], `🟢 <b>NORMALIZADO · ${volvieron[0].nombre}</b>\nVolvió a responder`);
    else if (volvieron.length > 1) await avisarDeVarios(volvieron.map((v) => v.id), textoDeVuelta(volvieron.map((v) => v.nombre), Date.now() - Math.min(...volvieron.map((v) => v.desde.getTime()))));

    // Poda: 1 vez por hora, samples > 14 días
    if (new Date().getMinutes() === 3) {
        const cutoff = new Date(Date.now() - 14 * 24 * 3600 * 1000);
        await prisma.deviceHealthSample.deleteMany({ where: { ts: { lt: cutoff } } }).catch(() => { });
    }
}
