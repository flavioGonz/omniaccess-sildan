/**
 * El vigia: mira que los servicios esten arriba, levanta lo que puede, y avisa.
 *
 * ## El incidente que lo justifica
 *
 * El 20 de setiembre el lector de matriculas estuvo VEINTITRES MINUTOS caido y nadie se
 * entero. Salio con codigo 128 despues de un fallo de GPU:
 *
 *     terminate called ... device free failed:
 *     cudaErrorIllegalAddress: an illegal memory access was encountered
 *
 * Y lo grave no es la caida sino lo que paso despues: el contenedor tiene
 * `restart: unless-stopped` y aun asi quedo con **RestartCount: 0**. Docker intento y no
 * pudo — "failed to create task for container: Unavailable: EOF" — porque el proceso
 * muerto dejo contextos de CUDA colgados (dos PIDs fantasma reteniendo 456 MiB con nombre
 * `[Not Found]`). Al dia siguiente volvio a pasar.
 *
 * **La politica de reinicio no cubre este modo de falla, que es justamente el que
 * tenemos.**
 *
 * ## Las dos mitades, y por que ninguna reemplaza a la otra
 *
 *   LEVANTAR  reintentar lo que se puede levantar solo, con freno para no entrar en un
 *             ciclo de reinicios que empeore las cosas.
 *
 *   AVISAR    porque una falla que el vigia no puede reparar tiene que llegarle a una
 *             persona. Un watchdog que solo reintenta en silencio convierte una caida
 *             visible en una caida invisible, que es peor.
 *
 * ## Por que corre aparte, y por que encola directo en Redis
 *
 * Corre en su PROPIO proceso pm2. Un vigia que comparte proceso con lo que vigila se cae
 * junto con ello, y entonces no vigila nada.
 *
 * Y el aviso se encola directo en la cola de despachos, sin pasar por la app web: si el
 * que se cayo es el sitio, un aviso que necesita al sitio para salir no sale — y ese es
 * exactamente el caso en que mas falta hace.
 *
 * Eso obliga a repetir aca las quince lineas de `enqueueDispatch` (src/lib/dispatch-queue.ts).
 * **La duplicacion es el punto, no un descuido**: el vigia no puede depender de lo que
 * vigila. Si el contrato de la cola cambia, este archivo tiene que cambiar con el, y por
 * eso queda dicho aca y alla.
 *
 * ## El limite honesto
 *
 * El aviso escribe una fila `DispatchJob` en Postgres antes de encolar. Si el que se cayo
 * es Postgres, el aviso no puede salir. No hay forma de arreglarlo sin un segundo canal
 * que no toque la base, asi que por ahora eso queda en el log y se dice.
 *
 * ## Lo que NO hace, a proposito
 *
 * No toca el control de acceso. La regla de la casa es que el seguimiento, el lector y
 * todo esto corren por fuera del camino de la barrera; un vigia que reiniciara procesos de
 * acceso podria dejar a alguien afuera del barrio para arreglar una estadistica.
 */

require("dotenv").config({ path: require("path").join(__dirname, ".env") });
const { exec } = require("child_process");
const { promisify } = require("util");
const { Queue } = require("bullmq");
const IORedis = require("ioredis");
const { PrismaClient } = require("@prisma/client");

const correr = promisify(exec);
// Claves de los equipos cifradas en la base: se leen descifradas (lib-cifrado-datos, punto 5).
const prisma = require("./lib-cifrado-datos").enPrisma(new PrismaClient());
const conexion = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379", {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
});
const cola = new Queue("dispatch", { connection: conexion });

const CADA_MS = Number(process.env.VIGIA_INTERVALO_MS || 30_000);

/**
 * Cuantas vueltas seguidas en falla antes de declararlo caido.
 *
 * No es prolijidad: un pedido que llega justo durante un reinicio planificado da error una
 * vez, y avisar por eso enseña a ignorar los avisos. Tres vueltas de treinta segundos son
 * noventa segundos: mas que cualquier reinicio normal y menos que el tiempo en que a
 * alguien le importa.
 */
const FALLAS_PARA_CAER = Number(process.env.VIGIA_FALLAS || 3);

/**
 * Cuantas veces se intenta levantar algo por hora antes de rendirse y solo avisar.
 *
 * Un servicio que muere apenas arranca entra en un ciclo: levantar, morir, levantar. Cada
 * vuelta cuesta GPU, memoria y logs, y ninguna arregla nada. Pasado el tope, el vigia deja
 * de intentar y pasa a insistir con el aviso, que es lo unico que queda por hacer.
 */
const INTENTOS_POR_HORA = Number(process.env.VIGIA_INTENTOS || 4);

/** Cada cuanto se repite el aviso de algo que sigue caido. */
const RECORDAR_MIN = Number(process.env.VIGIA_RECORDAR_MIN || 30);

const PM2_APPS = ["omniaccess-web", "omniaccess-webhooks", "tracking-worker", "dispatch-worker", "vision-worker"];
const LECTOR = process.env.OMNI_LPR_URL || "http://127.0.0.1:8000";
const VISION = process.env.VISION_URL || "http://127.0.0.1:8010";
const GEO = `http://127.0.0.1:${process.env.OMNI_GEO_PUERTO || 8020}`;
const RUTAS = `http://127.0.0.1:${process.env.OMNI_RUTAS_PUERTO || 8021}`;
const WEB = process.env.INTERNAL_BASE_URL || "http://127.0.0.1:10001";
const WEBHOOKS = process.env.WEBHOOK_URL || "http://127.0.0.1:10000";

const log = (...a) => console.log(new Date().toISOString(), "[vigia]", ...a);

const ajuste = async (clave, porDefecto) => {
    try { const s = await prisma.setting.findUnique({ where: { key: clave } }); return (s && s.value) || porDefecto; }
    catch { return porDefecto; }
};

// ── Estado entre vueltas ────────────────────────────────────────────────────────
const estado = new Map();

function memoria(id) {
    if (!estado.has(id)) estado.set(id, { fallas: 0, caido: false, desde: null, avisadoAl: 0, intentos: [], detalle: "" });
    return estado.get(id);
}

/** Quedan intentos en la ultima hora? Ver INTENTOS_POR_HORA. */
function puedeIntentar(m) {
    const hace1h = Date.now() - 3600_000;
    m.intentos = m.intentos.filter((t) => t > hace1h);
    return m.intentos.length < INTENTOS_POR_HORA;
}

// ── Revisiones ──────────────────────────────────────────────────────────────────
// Ninguna tira. Una revision que tira se lleva puesta la vuelta entera, y entonces el
// vigia deja de vigilar todo lo demas por culpa de uno solo.

async function porHttp(url, ms = 5000) {
    try {
        const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
        return { ok: r.ok, detalle: `HTTP ${r.status}` };
    } catch (e) {
        return { ok: false, detalle: (e && e.message) || "no contesto" };
    }
}

async function porPm2(nombre) {
    try {
        const { stdout } = await correr("pm2 jlist", { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 });
        const app = JSON.parse(stdout).find((a) => a.name === nombre);
        if (!app) return { ok: false, detalle: "no figura en pm2" };
        const st = app.pm2_env && app.pm2_env.status;
        return { ok: st === "online", detalle: `pm2 dice ${st}` };
    } catch (e) {
        return { ok: false, detalle: `no se pudo consultar pm2: ${e.message}` };
    }
}

async function porDocker(nombre) {
    try {
        const { stdout } = await correr(
            `docker inspect ${nombre} --format '{{.State.Status}}|{{.State.ExitCode}}|{{.State.Error}}'`,
            { timeout: 15_000 },
        );
        const [st, salida, err] = stdout.trim().split("|");
        if (st !== "running") {
            return { ok: false, detalle: `contenedor ${st}, salida ${salida}${err ? ` — ${err}` : ""}` };
        }
        return { ok: true, detalle: "corriendo" };
    } catch (e) {
        return { ok: false, detalle: `no se pudo consultar docker: ${e.message}` };
    }
}

const GPS_CONTROL = `http://127.0.0.1:${process.env.GPS_PUERTO_CONTROL || 10013}`;
async function altavoces() {
    try { return await prisma.device.findMany({ where: { deviceType: "SPEAKER" }, select: { id: true, name: true, ip: true, port: true } }); }
    catch { return []; }
}
async function porAltavoz(a) {
    try {
        const r = await fetch(`http://${a.ip}${a.port && a.port !== 80 && a.port !== 554 ? `:${a.port}` : ""}/`, { signal: AbortSignal.timeout(6000) });
        return { ok: r.status < 500, detalle: `contesta (HTTP ${r.status})` };
    } catch (e) { return { ok: false, detalle: `no contesta en ${a.ip}` }; }
}
/*
 * WhatsApp (7/12, SST: tras un corte de luz el contenedor de OpenWA volvió con la sesión
 * desconectada —tenía apagado el arranque automático— y no salió ningún aviso durante 2 días y
 * medio). Se mira la sesión en OpenWA; si no está lista, se la arranca (no pide QR mientras siga
 * vinculada). Si pide QR, avisar es lo único posible: hay que escanear desde el panel.
 */
async function openwa() {
    const filas = await prisma.setting.findMany({ where: { key: { in: ["OPENWA_URL", "OPENWA_API_KEY", "OPENWA_SESSION"] } } }).catch(() => []);
    const v = (k) => (filas.find((f) => f.key === k) || {}).value || "";
    return { url: v("OPENWA_URL").replace(/\/+$/, ""), key: v("OPENWA_API_KEY"), nombre: v("OPENWA_SESSION") || "omniaccess" };
}
async function sesionWa() {
    const c = await openwa(); if (!c.url) return null;
    const r = await fetch(`${c.url}/api/sessions`, { headers: { "X-Api-Key": c.key }, signal: AbortSignal.timeout(8000) });
    const j = await r.json(); const l = Array.isArray(j) ? j : (j && j.data) || [];
    return { c, s: l.find((x) => x.name === c.nombre) || l[0] || null };
}
async function porWhatsapp() {
    try {
        const x = await sesionWa(); if (!x) return { ok: true, detalle: "sin OpenWA configurado" };
        if (!x.s) return { ok: false, detalle: "OpenWA no tiene ninguna sesión" };
        const st = String(x.s.status || "").toLowerCase();
        return { ok: st === "ready" || st === "connected" || st === "working", detalle: st === "ready" ? `conectado (${x.s.phone || "sin número"})` : `sesión ${st || "desconocida"}${/qr|scan/.test(st) ? ": hay que escanear el QR en Ajustes → WhatsApp" : ""}` };
    } catch (e) { return { ok: false, detalle: `OpenWA no contesta: ${e.message}` }; }
}
async function arrancarWhatsapp() {
    const x = await sesionWa(); if (!x || !x.s) throw new Error("no hay sesión que arrancar");
    if (/qr|scan/.test(String(x.s.status || "").toLowerCase())) throw new Error("pide QR: no se puede arrancar sola");
    const r = await fetch(`${x.c.url}/api/sessions/${encodeURIComponent(x.s.id)}/start`, { method: "POST", headers: { "X-Api-Key": x.c.key }, signal: AbortSignal.timeout(30_000) });
    return `sesión de WhatsApp arrancada (HTTP ${r.status})`;
}
async function hayGps() {
    try { const { stdout } = await correr("pm2 jlist", { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }); return JSON.parse(stdout).some((a) => a.name === "gps-receiver"); }
    catch { return false; }
}
async function porGps() {
    try {
        const r = await fetch(`${GPS_CONTROL}/salud`, { signal: AbortSignal.timeout(5000) });
        const j = await r.json();
        return { ok: r.ok && j.ok === true, detalle: j.ok ? `escuchando · ${j.enLinea} en línea` : "no está escuchando en su puerto" };
    } catch (e) { return { ok: false, detalle: (e && e.message) || "no contestó" }; }
}

/*
 * La escucha de eventos de los grabadores Dahua (dahua-events.js, dentro de los webhooks). El 1/12
 * se encontró que en SST había estado tres semanas colgada con el proceso «online»: pm2 no dice
 * si la conexión al grabador sigue viva. Se le pregunta al propio proceso. No hay nada que el
 * vigía pueda levantar acá —la escucha se reconecta sola, y si el grabador no contesta reiniciar
 * los webhooks no lo arregla—, así que esta revisión sólo AVISA.
 */
async function hayDahua() {
    try { return (await prisma.device.count({ where: { deviceType: "NVR", brand: "DAHUA" } })) > 0; }
    catch { return false; }
}
async function porDahua() {
    try {
        const r = await fetch(`${WEBHOOKS}/internal/dahua-escucha`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) return { ok: false, detalle: `los webhooks contestaron HTTP ${r.status}` };
        const g = ((await r.json()).grabadores) || [];
        if (!g.length) return { ok: false, detalle: "hay grabadores Dahua cargados y ninguno se está escuchando" };
        // Un grabador que entra por el registro P2P manda sus eventos por ahí: que no se lo pueda
        // escuchar por su dirección no es una caída (2/12, SST: el nombre del sitio dejó de resolver
        // y avisaba cada media hora, con los eventos llegando igual por P2P).
        let porP2P = new Set(), delRegistro = new Set();
        try {
            const e = await (await fetch("http://127.0.0.1:8557/estado", { signal: AbortSignal.timeout(3000) })).json();
            porP2P = new Set((e.equipos || []).filter((x) => x.conectado && x.suscrito).map((x) => x.deviceId));
            delRegistro = new Set((e.equipos || []).map((x) => x.deviceId));
        } catch { }
        // Un grabador del registro que dejó de llamar lo avisa `grabadoresQueLlaman`, con su nombre (14/12): acá no
        // se repite, que serían dos avisos por lo mismo.
        const mudos = g.filter((x) => !x.escuchando && !porP2P.has(x.id) && !delRegistro.has(x.id));
        const soloP2P = g.filter((x) => !x.escuchando && porP2P.has(x.id)).length;
        if (!mudos.length && soloP2P === g.length) return { ok: true, detalle: `${g.length} ${g.length === 1 ? "grabador" : "grabadores"} por P2P (su dirección no contesta: ${g.map((x) => x.motivo || "sin conexión").join(" · ").slice(0, 120)})` };
        if (mudos.length) return { ok: false, detalle: mudos.map((x) => `${x.nombre || x.id}: ${x.motivo || "sin conexión"}`).join(" · ") };
        const ultimo = g.map((x) => Date.parse(x.ultimoEvento || "")).filter(Number.isFinite).sort((a, b) => b - a)[0];
        const hace = ultimo ? Math.round((Date.now() - ultimo) / 60_000) : null;
        return { ok: true, detalle: `${g.length} ${g.length === 1 ? "grabador" : "grabadores"} escuchando${hace == null ? " · sin eventos desde que arrancó" : ` · último evento hace ${hace} min`}` };
    } catch (e) { return { ok: false, detalle: (e && e.message) || "no contestó" }; }
}

/*
 * Cada grabador que llama al centro, por su nombre (14/12, lib-grabadores-vigia.js): si deja de llamar, y
 * —en los Hikvision por ISUP, que lo informan— qué cámaras pierde o recupera. No hay nada que levantar desde
 * acá: es el equipo del cliente el que tiene que volver a llamar. Sólo avisa.
 */
const G = require("./lib-grabadores-vigia");
const canalesDe = new Map();
async function grabadoresQueLlaman() {
    const leer = async (url) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(4000) }); return r.ok ? await r.json() : null; } catch { return null; } };
    const [dahua, isup] = await Promise.all([leer("http://127.0.0.1:8557/estado"), leer("http://127.0.0.1:8558/estado")]);
    // Si el servicio de registro no contesta no se sabe nada de sus grabadores: no se los da por caídos.
    const equipos = [...((dahua && dahua.equipos) || []), ...((isup && isup.equipos) || [])].filter((e) => e && e.deviceId);
    if (!equipos.length) return;
    const nombres = new Map((await prisma.device.findMany({ where: { id: { in: equipos.map((e) => e.deviceId) } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]));
    for (const e of equipos) {
        const nombre = nombres.get(e.deviceId);
        if (!nombre) continue; // se presentó pero todavía no se lo dio de alta
        await atender(`llama:${e.deviceId}`, `el grabador «${nombre}»`, async () => G.estadoDeLlamada(e), null);
        if (!e.conectado || !Array.isArray(e.canales) || !e.canales.length) continue;
        const r = G.cambioDeCanales(canalesDe.get(e.deviceId), e.canales);
        canalesDe.set(e.deviceId, r.m);
        if (!r.cambio) continue;
        const texto = G.textoDeCanales(nombre, r.cambio, e.canales.length);
        log(texto.replace(/\n/g, " · "));
        const hayCorreo = !!(await ajuste("SMTP_HOST", process.env.SMTP_HOST || ""));
        for (const canal of (await ajuste("VIGIA_CANALES", "telegram,whatsapp,email")).split(",").map((c) => c.trim()).filter((c) => c && (c !== "email" || hayCorreo))) {
            await encolar(canal, texto, `OmniAccess: cámaras de ${nombre}`).catch((x) => log(`no se pudo encolar el aviso por ${canal}: ${x.message}`));
        }
    }
}

async function porBase() {
    try { await prisma.$queryRaw`SELECT 1`; return { ok: true, detalle: "contesta" }; }
    catch (e) { return { ok: false, detalle: e.message }; }
}

async function porRedis() {
    try { return { ok: (await conexion.ping()) === "PONG", detalle: "PING" }; }
    catch (e) { return { ok: false, detalle: e.message }; }
}

// ── Arreglos ────────────────────────────────────────────────────────────────────

const levantarPm2 = (nombre) => async () => {
    await correr(`pm2 restart ${nombre}`, { timeout: 45_000 });
    return `reiniciado ${nombre}`;
};

/**
 * Levantar el lector, sabiendo como se rompe.
 *
 * `docker start` a secas alcanza casi siempre. Cuando no —que es el caso del 20 de
 * setiembre— es porque quedaron contextos de CUDA colgados y el contenedor no puede crear
 * su tarea; ahi insistir con `start` es hacer lo mismo que Docker ya estuvo haciendo sin
 * suerte, asi que se recrea.
 *
 * No se matan los procesos fantasma de la GPU: desde adentro del LXC esos PIDs son del
 * host, y matar por PID un proceso que no es nuestro es la clase de atajo que un dia apaga
 * otra cosa.
 */
async function levantarLector() {
    try {
        await correr("docker start omni-lpr", { timeout: 90_000 });
        return "contenedor levantado";
    } catch (e) {
        if (!/failed to create task|EOF|Unavailable/i.test(e.message || "")) throw e;
        log("el lector no pudo crear su tarea; se recrea el contenedor");
        await correr("docker rm -f omni-lpr", { timeout: 60_000 }).catch(() => { });
        const compose = await ajuste("VIGIA_COMPOSE", process.env.VIGIA_COMPOSE || "/opt/OmniAccess/docker-compose.yml");
        await correr(`docker compose -f ${compose} up -d omni-lpr`, { timeout: 180_000 });
        return "contenedor recreado (la GPU habia quedado trabada)";
    }
}

/**
 * Levantar omni-vision (el detector de objetos), con la misma lógica que el lector.
 *
 * Si `docker start` no puede crear la tarea, se recrea el contenedor con la imagen que ya
 * está (`SIN_BUILD=1`): construirla de nuevo tarda minutos y no arregla una GPU trabada.
 * Comparte la GPU con el lector, así que se le da menos paciencia que al lector: si no
 * levanta, el control de acceso sigue igual y alcanza con avisar.
 */
async function levantarVision() {
    try {
        await correr("docker start omni-vision", { timeout: 90_000 });
        return "contenedor levantado";
    } catch (e) {
        if (!/failed to create task|EOF|Unavailable/i.test(e.message || "")) throw e;
        log("omni-vision no pudo crear su tarea; se recrea el contenedor");
        await correr("SIN_BUILD=1 sh /opt/OmniAccess/services/omni-vision/run.sh", { timeout: 180_000 });
        return "contenedor recreado";
    }
}

/**
 * ¿Está omni-vision parado a propósito? El entrenador del detector propio (scripts/entrenador.js)
 * lo para para tener la GPU y deja VISION_PAUSA = { hasta, motivo }. Con `hasta` vencido la pausa
 * no vale: si el entrenador se cae sin levantarlo, el vigía lo levanta igual.
 */
async function visionEnPausa() {
    try {
        const p = JSON.parse(await ajuste("VISION_PAUSA", "null"));
        return p && Date.parse(p.hasta) > Date.now() ? (p.motivo || "pausa") : null;
    } catch { return null; }
}

/**
 * omni-geo (las direcciones de los lugares) se vigila sólo si la función está prendida Y el
 * contenedor existe: apagada la función se lo detiene a propósito, y una instalación que nunca la
 * prendió no lo tiene. En ninguno de los dos casos está «caído».
 */
async function hayGeo() {
    if ((await ajuste("GPS_DIRECCIONES", "false")) !== "true") return false;
    try { await correr("docker inspect omni-geo --format '{{.Id}}'", { timeout: 15_000 }); return true; }
    catch { return false; }
}
/**
 * ¿Ya terminó de prepararse? La primera vez baja el mapa y lo importa (un cuarto de hora) y en ese
 * rato no contesta. Eso no es una caída: lo deja dicho en /datos/estado, y hasta que diga «listo»
 * a la API no se le pide nada. Sin esto el vigía lo reiniciaría en medio de la importación, que
 * volvería a empezar, y así para siempre.
 */
async function geoListo() {
    try { const { stdout } = await correr("docker exec omni-geo cat /datos/estado", { timeout: 15_000 }); return stdout.trim() === "listo"; }
    catch { return false; }
}
async function levantarGeo() {
    try {
        await correr("docker start omni-geo", { timeout: 90_000 });
        return "contenedor levantado";
    } catch (e) {
        if (!/failed to create task|EOF|Unavailable/i.test(e.message || "")) throw e;
        log("omni-geo no pudo crear su tarea; se recrea el contenedor");
        await correr("SIN_BUILD=1 sh /opt/OmniAccess/services/omni-geo/run.sh", { timeout: 180_000 });
        return "contenedor recreado";
    }
}

/**
 * omni-rutas (los recorridos por la calle), con la misma regla que omni-geo: se vigila sólo si la
 * función está prendida y el contenedor existe, y a la API no se le pide nada hasta que el arranque
 * deja dicho «listo» —mientras prepara el mapa no contesta, y reiniciarlo ahí lo haría empezar de nuevo—.
 */
async function hayRutas() {
    if ((await ajuste("GPS_POR_CALLE", "false")) !== "true") return false;
    try { await correr("docker inspect omni-rutas --format '{{.Id}}'", { timeout: 15_000 }); return true; }
    catch { return false; }
}
async function rutasListo() {
    try { const { stdout } = await correr("docker exec omni-rutas cat /datos/estado", { timeout: 15_000 }); return stdout.trim() === "listo"; }
    catch { return false; }
}
async function levantarRutas() {
    try {
        await correr("docker start omni-rutas", { timeout: 90_000 });
        return "contenedor levantado";
    } catch (e) {
        if (!/failed to create task|EOF|Unavailable/i.test(e.message || "")) throw e;
        log("omni-rutas no pudo crear su tarea; se recrea el contenedor");
        await correr("SIN_BUILD=1 sh /opt/OmniAccess/services/omni-rutas/run.sh", { timeout: 180_000 });
        return "contenedor recreado";
    }
}

/**
 * ¿Está instalado omni-vision? Una instalación sin el detector no tiene por qué figurar
 * caída ni recibir intentos de levantarlo: se mira sólo si el contenedor existe.
 */
async function hayVision() {
    try { await correr("docker inspect omni-vision --format '{{.Id}}'", { timeout: 15_000 }); return true; }
    catch { return false; }
}

// ── El aviso ────────────────────────────────────────────────────────────────────

/**
 * Encolar un despacho, con el mismo contrato que `enqueueDispatch` de la app.
 *
 * Ver el encabezado: esto esta repetido a proposito. La fila en `DispatchJob` no es
 * opcional — es lo que hace que el aviso se vea en /admin/despachos como cualquier otro, y
 * lo que el worker lee para saber que mandar.
 */
async function encolar(canal, texto, asunto) {
    const fila = await prisma.dispatchJob.create({
        data: {
            type: "ALERT",
            channel: canal,
            status: "PENDING",
            payload: { text: texto, asunto, ruleName: "Vigía de servicios" },
            maxAttempts: 5,
        },
    });
    const job = await cola.add("dispatch", { dispatchJobId: fila.id }, {
        attempts: 5,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: 2000,
        removeOnFail: 2000,
    });
    await prisma.dispatchJob.update({ where: { id: fila.id }, data: { bullJobId: String(job.id) } });
}

async function avisar(nombre, caido, detalle, minutos) {
    const texto = caido
        ? `⚠️ OmniAccess · ${nombre} no responde\n${detalle}`
        : `✅ OmniAccess · ${nombre} volvió${minutos ? ` (estuvo ${minutos} min abajo)` : ""}`;
    log(caido ? `CAYO ${nombre}: ${detalle}` : `volvio ${nombre} tras ${minutos} min`);

    // El correo sólo si hay servidor de correo (4/12, SST: sin SMTP, cada aviso fallaba 5 veces en la cola).
    const hayCorreo = !!(await ajuste("SMTP_HOST", process.env.SMTP_HOST || ""));
    // Telegram primero (14/12, SST): los avisos del vigía salían sólo por WhatsApp y correo, que en esta
    // instalación no se usan, y quedaban cancelados sin que nadie los viera.
    const canales = (await ajuste("VIGIA_CANALES", "telegram,whatsapp,email"))
        .split(",").map((c) => c.trim()).filter((c) => c && (c !== "email" || hayCorreo));
    for (const canal of canales) {
        await encolar(canal, texto, `OmniAccess: ${nombre} ${caido ? "caído" : "recuperado"}`)
            .catch((e) => log(`no se pudo encolar el aviso por ${canal}: ${e.message}`));
    }
}

/** Para la franja del panel: un resumen chico, que sobrevive a que el vigia se reinicie. */
/*
 * La historia de los recursos del servidor (12/12, Mauricio: Salud del equipo «parece que no guarda…
 * sólo en vivo»). La telemetría la escribía sólo el entrenador, que en una instalación sin placa no
 * corre: no había historia de nada. Ahora el vigía guarda una muestra cada medio minuto —uso de CPU,
 * espera por CPU, memoria y temperatura— en la misma carpeta, y la pantalla la lee como siempre.
 * Si el entrenador está corriendo y midiendo (su latido es reciente), no se duplica: escribe él.
 */
const recursos = require("./lib-recursos");
const medirRecursos = recursos.medidor();
async function guardarRecursos() {
    try {
        const e = await prisma.setting.findUnique({ where: { key: "ENTRENADOR_ESTADO" } }).catch(() => null);
        let latido = 0; try { latido = Date.parse(JSON.parse((e && e.value) || "{}").latido || "") || 0; } catch { }
        const c = medirRecursos();
        if (Date.now() - latido < 3 * 60_000) return;
        recursos.guardarMuestra({ ts: new Date().toISOString(), estado: "reposo", gpu: {}, cpu: { t: recursos.temperatura(), uso: c.uso, espera: c.espera, memUsada: c.memUsada, memTotal: c.memTotal, nucleos: c.nucleos } });
    } catch { /* una muestra perdida no es un problema */ }
}
medirRecursos(); setInterval(guardarRecursos, 30_000).unref();

async function publicarEstado() {
    const servicios = [...estado.entries()].map(([id, m]) => ({
        id, caido: m.caido, detalle: m.detalle,
        desde: m.caido && m.desde ? new Date(m.desde).toISOString() : null,
    }));
    const valor = JSON.stringify({ al: new Date().toISOString(), servicios });
    await prisma.setting.upsert({
        where: { key: "VIGIA_ESTADO" },
        create: { key: "VIGIA_ESTADO", value: valor },
        update: { value: valor },
    }).catch(() => { /* si la base no esta, el estado es lo de menos */ });
}

// ── La vuelta ───────────────────────────────────────────────────────────────────

/**
 * Una revision, con su histeresis y su arreglo.
 *
 * El orden importa: primero se decide el estado, despues se intenta arreglar. Al reves, un
 * arreglo que funciona rapido haria que el servicio nunca figure como caido, y entonces
 * nadie se enteraria de que se esta cayendo diez veces por dia — que es el dato que
 * despues explica todo.
 */
/*
 * Lo que esta instalación no tiene (ajuste VIGIA_OMITIR: ids separados por coma). El vigía nació en
 * un servidor con GPU, lector y visión; en uno que no los tiene (SST, 1/12) daba por caídos al
 * lector y a vision-worker cada media hora y dejaba ~2.000 avisos fallidos por semana, que es
 * justo el ruido que tapa una caída de verdad. Se dice a mano, por instalación: que un proceso
 * «no figure en pm2» puede ser que no se use o que alguien lo borró, y eso el vigía no lo adivina.
 */
let omitidos = new Set();
async function leerOmitidos() {
    omitidos = new Set((await ajuste("VIGIA_OMITIR", "")).split(",").map((x) => x.trim()).filter(Boolean));
}

/** El lector de matrículas en contenedor está prendido en Ajustes (OMNI_LPR_ENABLED). */
async function hayMatriculas() { return (await ajuste("MODULE_LPR", "true")) === "true"; }
async function hayLector() { return (await ajuste("OMNI_LPR_ENABLED", "false")) === "true"; }
function noSeUsa(id) { const m = memoria(id); m.fallas = 0; m.caido = false; m.desde = null; m.avisadoAl = 0; m.detalle = "no se usa en esta instalación"; }

async function atender(id, nombre, revisar, arreglar) {
    const m = memoria(id);
    if (omitidos.has(id)) { m.fallas = 0; m.caido = false; m.desde = null; m.avisadoAl = 0; m.detalle = "no se usa en esta instalación"; return; }
    const r = await revisar();
    m.detalle = r.detalle;

    if (r.ok) {
        if (m.caido) {
            const minutos = m.desde ? Math.round((Date.now() - m.desde) / 60_000) : 0;
            await avisar(nombre, false, r.detalle, minutos).catch(() => { });
        }
        m.fallas = 0; m.caido = false; m.desde = null; m.avisadoAl = 0;
        return;
    }

    m.fallas++;
    if (m.fallas < FALLAS_PARA_CAER) return;

    const ahora = Date.now();
    if (!m.caido) {
        m.caido = true;
        m.desde = ahora;
        m.avisadoAl = ahora;
        await avisar(nombre, true, r.detalle, 0).catch(() => { });
    } else if (ahora - m.avisadoAl > RECORDAR_MIN * 60_000 * (ahora - m.desde < 90 * 60_000 ? 1 : ahora - m.desde < 6 * 3600_000 ? 4 : 16)) {
        // Sigue caido y ya paso un rato: se recuerda. Un aviso unico se pierde entre otros
        // mensajes y despues nadie sabe desde cuando esta asi. Pero cada vez mas espaciado (10/12: un
        // altavoz desenchufado mando 22 recordatorios en 11 horas): cada media hora la primera hora y
        // media, cada 2 horas hasta las 6, y despues cada 8.
        m.avisadoAl = ahora;
        await avisar(nombre, true, `${r.detalle} · sigue caído hace ${Math.round((ahora - m.desde) / 60_000)} min`, 0).catch(() => { });
    }

    if (!arreglar || !puedeIntentar(m)) return;
    m.intentos.push(ahora);
    try { log(`${nombre}: ${await arreglar()}`); }
    catch (e) { log(`${nombre}: no se pudo levantar: ${e.message}`); }
}

async function vuelta() {
    await leerOmitidos();
    await atender("base", "la base de datos", porBase, null);
    await atender("redis", "Redis", porRedis, null);

    // El lector de matrículas y su proceso de visión sólo se vigilan donde se usan (1/12, SST: con
    // el lector apagado en Ajustes avisaba cada media hora que «no responde» algo que no existe).
    const lector = await hayLector();
    for (const app of PM2_APPS) {
        if (app === "vision-worker" && !lector && !(await hayVision())) { noSeUsa("pm2:vision-worker"); continue; }
        // El seguimiento de matrículas sólo corre con la característica Matrículas prendida (3/12, SST:
        // instalación sólo de intrusión). Apagada, el proceso queda detenido y no se lo levanta; al
        // prenderla en Ajustes → Características, la próxima vuelta lo ve caído y lo arranca sola.
        if (app === "tracking-worker" && !(await hayMatriculas())) { noSeUsa("pm2:tracking-worker"); continue; }
        await atender(`pm2:${app}`, app, () => porPm2(app), levantarPm2(app));
    }

    await atender("web", "el sitio", () => porHttp(`${WEB}/api/health`), levantarPm2("omniaccess-web"));
    await atender("webhooks", "los webhooks", () => porHttp(`${WEBHOOKS}/health`), levantarPm2("omniaccess-webhooks"));
    if (lector) {
        await atender("lector:contenedor", "el contenedor del lector", () => porDocker("omni-lpr"), levantarLector);
        await atender("lector:api", "la API del lector", () => porHttp(`${LECTOR}/api/health`), levantarLector);
    } else { noSeUsa("lector:contenedor"); noSeUsa("lector:api"); }
    /* El receptor de GPS, donde lo haya (una instalación sin rastreadores no lo corre). Se le
       pregunta a ÉL si está escuchando: «online» en pm2 no dice que el puerto esté abierto. Es el
       proceso que detecta que un rastreador dejó de reportar; si se cae él, se caen todos sin que
       nadie avise. */
    if (await hayGps()) await atender("gps", "el receptor de GPS", porGps, levantarPm2("gps-receiver"));
    /* Los altavoces de disuasión (3/12): si uno se desenchufa nadie se entera hasta que hace falta y
       no suena. Se le pregunta a su página, sin credencial y sin hacer ruido; no hay nada que
       «levantar» desde acá, sólo avisar. */
    for (const a of await altavoces()) await atender(`altavoz:${a.id}`, `el altavoz «${a.name}»`, () => porAltavoz(a), null);
    if ((await openwa()).url) await atender("whatsapp", "WhatsApp (OpenWA)", porWhatsapp, arrancarWhatsapp);
    if (await hayDahua()) await atender("dahua:escucha", "la escucha de eventos del grabador Dahua", porDahua, null);
    await grabadoresQueLlaman().catch((e) => log("grabadores que llaman:", e.message));

    const pausa = await visionEnPausa();
    if (pausa) {
        // Parado a propósito (un entrenamiento usa la GPU): no se levanta ni se avisa. Se dice
        // en el estado, para que nadie lo lea como caído.
        for (const id of ["vision:contenedor", "vision:api"]) { const m = memoria(id); m.detalle = `en pausa: ${pausa}`; m.fallas = 0; m.caido = false; }
    } else if (await hayVision()) {
        await atender("vision:contenedor", "el contenedor de omni-vision", () => porDocker("omni-vision"), levantarVision);
        await atender("vision:api", "la API de omni-vision", () => porHttp(`${VISION}/salud`), levantarVision);
    }

    if (await hayGeo()) {
        await atender("geo:contenedor", "el contenedor de omni-geo", () => porDocker("omni-geo"), levantarGeo);
        if (await geoListo()) await atender("geo:api", "la API de omni-geo", () => porHttp(`${GEO}/status`), () => correr("docker restart omni-geo", { timeout: 120_000 }).then(() => "contenedor reiniciado"));
    }

    if (await hayRutas()) {
        await atender("rutas:contenedor", "el contenedor de omni-rutas", () => porDocker("omni-rutas"), levantarRutas);
        if (await rutasListo()) await atender("rutas:api", "la API de omni-rutas", () => porHttp(`${RUTAS}/nearest/v1/driving/-56.16,-34.9`), () => correr("docker restart omni-rutas", { timeout: 120_000 }).then(() => "contenedor reiniciado"));
    }

    await publicarEstado();
}

async function main() {
    log(`arranca; revisa cada ${CADA_MS / 1000} s, declara caido a las ${FALLAS_PARA_CAER} fallas seguidas`);
    for (;;) {
        await vuelta().catch((e) => log("la vuelta fallo entera:", e.message));
        await new Promise((r) => setTimeout(r, CADA_MS));
    }
}

/*
 * Las colas de operadores (14/12, lib-colas.js): cada 10 s, haya o no una consola abierta. Lo de quien se
 * desconectó vuelve a la cola, lo que entra de un cliente tomado va a quien lo tiene, lo asignado que nadie
 * abrió se le ofrece a otro, y lo confirmado que espera sin dueño se avisa. Va en su propio reloj y no en la
 * vuelta de los servicios, que tarda lo que tarden en contestar y dejaría eventos esperando.
 */
const colas = require("./lib-colas");
function emitirAConsolas(evento, datos) {
    try {
        const cuerpo = JSON.stringify({ __event: evento, ...datos });
        const req = require("http").request({ hostname: "127.0.0.1", port: Number(process.env.WEBHOOK_PORT || 10000), path: "/internal/emit", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(cuerpo) }, timeout: 2000 });
        req.on("error", () => { }); req.on("timeout", () => req.destroy()); req.write(cuerpo); req.end();
    } catch { /* un aviso en pantalla es una cortesía: lo asignado ya quedó en la base */ }
}
let colasFallando = 0, colasOtraVez = false, colasEnCurso = false;
async function vueltaDeColas() {
    // Una a la vez; si piden otra mientras corre, se hace apenas termina (entró un evento a mitad de la vuelta).
    if (colasEnCurso) { colasOtraVez = true; return; }
    colasEnCurso = true;
    try {
        do {
            colasOtraVez = false;
            const h = await colas.vuelta(prisma, { emitir: emitirAConsolas, telegram: (t) => encolar("telegram", t, "OmniAccess: eventos sin atender"), log });
            colasFallando = 0;
            if (h && (h.soltados || h.reofrecidos || h.asignados)) log(`colas: ${h.soltados} soltados, ${h.reofrecidos} reofrecidos, ${h.asignados} asignados`);
        } while (colasOtraVez);
    } catch (e) {
        // Se dice la primera vez y después cada cinco minutos: una base caída no tiene que llenar el log.
        if (colasFallando++ % 30 === 0) log("colas: la vuelta falló:", e.message);
    } finally { colasEnCurso = false; }
}
setInterval(vueltaDeColas, 10_000).unref();
// Y en cuanto entra un evento (lib-colas-aviso.js): BullMQ despierta a este proceso y reparte sin esperar al reloj.
try {
    const { Worker } = require("bullmq");
    const conexionColas = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379", { maxRetriesPerRequest: null });
    conexionColas.on("error", () => { /* sin Redis queda la vuelta de cada 10 s */ });
    const despertador = new Worker(require("./lib-colas-aviso").NOMBRE, async () => { await vueltaDeColas(); }, { connection: conexionColas, concurrency: 1 });
    despertador.on("error", () => { });
} catch (e) { log("colas: sin despertador por BullMQ, queda la vuelta de cada 10 s:", e.message); }

main();
