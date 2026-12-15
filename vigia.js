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
const GO2RTC = (process.env.GO2RTC_API || "http://127.0.0.1:1984").replace(/\/$/, "");
/** Cómo se llama el servicio de go2rtc en systemd (en el lab, `go2rtc`). */
const GO2RTC_SERVICIO = process.env.GO2RTC_SERVICIO || "go2rtc";
const { saludDeStreams, decidirReinicio } = require("./lib-go2rtc.js");
const Guardian = require("./lib-guardian-config.js");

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

async function porBase() {
    try { await prisma.$queryRaw`SELECT 1`; return { ok: true, detalle: "contesta" }; }
    catch (e) { return { ok: false, detalle: e.message }; }
}

async function porRedis() {
    try { return { ok: (await conexion.ping()) === "PONG", detalle: "PING" }; }
    catch (e) { return { ok: false, detalle: e.message }; }
}

// ── go2rtc: el video ────────────────────────────────────────────────────────────
/*
 * go2rtc es por donde pasa TODO el video (el vivo, las fotos de las baldosas, los cuadros de
 * OmniVision) y hasta el 8/12 no lo miraba nadie: systemd lo levanta si se cae, pero no si se
 * cuelga ni si se hincha. Con el barrio de San Nicolás dos días sin conexión quedó contestando,
 * con 848 pedidos colgados, 636 MB y 865 hilos (recién arrancado: 24 MB y 12). Ver lib-go2rtc.js.
 *
 * Acá se miran dos cosas distintas:
 *
 *   VIVO      ¿contesta su API? Si no, es un servicio caído como cualquier otro: histéresis,
 *             aviso y `systemctl restart` (atender, igual que el resto).
 *
 *   HIGIENE   contesta, pero ¿está degradado? Pedidos colgados, memoria, hilos. Si lo está varias
 *             vueltas seguidas se reinicia: tarda menos de 6 s y los reproductores reintentan
 *             solos. Con alguien mirando video se espera, salvo que sea grave.
 *
 * Un reinicio por higiene no es una caída, pero tampoco se hace callado: queda en el log, en el
 * detalle del estado (lo que muestra el panel) y sale un aviso, a lo sumo uno cada seis horas.
 */
const G2 = { previo: null, seguidas: 0, ultimoReinicio: 0, motivoReinicio: "", avisadoAl: 0, reinicios: [], streams: null, gestionado: null };
/** Vueltas seguidas degradado antes de reiniciar: una medición sola puede ser un pico. */
const GO2RTC_VUELTAS = Number(process.env.VIGIA_GO2RTC_VUELTAS || 4);
const GO2RTC_AVISAR_CADA_MS = 6 * 3600_000;

/** ¿go2rtc corre como servicio de systemd en este equipo? (se pregunta una vez). Sin eso se mira pero no se reinicia. */
async function go2rtcGestionado() {
    if (G2.gestionado === null) {
        G2.gestionado = await correr(`systemctl cat ${GO2RTC_SERVICIO}`, { timeout: 10_000 }).then(() => true).catch(() => false);
        if (!G2.gestionado) log(`go2rtc: no hay servicio ${GO2RTC_SERVICIO} en systemd; se mira pero no se reinicia`);
    }
    return G2.gestionado;
}

async function porGo2rtc() {
    G2.streams = null;
    try {
        const r = await fetch(`${GO2RTC}/api/streams`, { signal: AbortSignal.timeout(6000) });
        if (!r.ok) return { ok: false, detalle: `HTTP ${r.status}` };
        const j = await r.json();
        if (!j || typeof j !== "object") return { ok: false, detalle: "contestó algo que no es la lista de streams" };
        G2.streams = j;
        return { ok: true, detalle: `${Object.keys(j).length} streams` };
    } catch (e) {
        return { ok: false, detalle: (e && e.message) || "no contestó" };
    }
}

/** Memoria e hilos del proceso de go2rtc, o null si no se pudo medir (no es motivo para nada). */
async function procesoGo2rtc() {
    try {
        const { stdout } = await correr(`systemctl show ${GO2RTC_SERVICIO} -p MainPID --value`, { timeout: 10_000 });
        const pid = Number(String(stdout).trim());
        if (!pid) return null;
        const st = require("fs").readFileSync(`/proc/${pid}/status`, "utf8");
        const kb = Number((st.match(/^VmRSS:\s+(\d+)/m) || [])[1]), hilos = Number((st.match(/^Threads:\s+(\d+)/m) || [])[1]);
        if (!kb || !hilos) return null;
        return { rssMB: Math.round(kb / 1024), hilos };
    } catch { return null; }
}

async function reiniciarGo2rtc() {
    await correr(`systemctl restart ${GO2RTC_SERVICIO}`, { timeout: 45_000 });
    G2.previo = null; G2.seguidas = 0; // los contadores de go2rtc arrancan de cero
    return `reiniciado ${GO2RTC_SERVICIO}`;
}

/** La higiene: se llama sólo cuando go2rtc contestó. Escribe el detalle que muestra el panel. */
async function higieneGo2rtc() {
    const m = memoria("go2rtc");
    if (!G2.streams) return;
    const ahora = Date.now();
    const salud = saludDeStreams(G2.streams, G2.previo, ahora);
    // La vuelta anterior se reemplaza sólo cuando ya se pudo comparar contra ella (o no había):
    // el vigía da una vuelta cada 30 s y la comparación necesita al menos 20 s de separación.
    if (!G2.previo || salud.juzgado) G2.previo = salud.siguiente;
    const proceso = await procesoGo2rtc();
    const d = decidirReinicio({ salud, proceso, ultimoReinicioMs: G2.ultimoReinicio, ahoraMs: ahora });

    const partes = [`${Object.keys(G2.streams).length} streams`, `${salud.productores} abiertos`, `${salud.navegadores} mirando`];
    if (proceso) partes.push(`${proceso.rssMB} MB`, `${proceso.hilos} hilos`);
    if (salud.colgados) partes.push(`${salud.colgados} pedidos colgados`);
    if (G2.ultimoReinicio) partes.push(`reiniciado por higiene hace ${Math.round((ahora - G2.ultimoReinicio) / 60_000)} min (${G2.motivoReinicio})`);
    m.detalle = partes.join(" · ");

    if (!d.degradado) { G2.seguidas = 0; return; }
    m.detalle += ` · degradado: ${d.motivo}`;
    if (!d.reiniciar) { G2.seguidas = 0; return; }
    G2.seguidas++;
    if (G2.seguidas < GO2RTC_VUELTAS) return;
    if (!(await go2rtcGestionado())) return;

    try {
        log(`go2rtc: reinicio por higiene: ${d.motivo}`);
        await reiniciarGo2rtc();
        G2.ultimoReinicio = Date.now(); G2.motivoReinicio = d.motivo;
        G2.reinicios = G2.reinicios.filter((t) => t > Date.now() - 24 * 3600_000).concat(Date.now());
        m.detalle += " · se reinició ahora";
        if (Date.now() - G2.avisadoAl > GO2RTC_AVISAR_CADA_MS) {
            G2.avisadoAl = Date.now();
            const texto = `ℹ️ OmniAccess · se reinició el video (go2rtc) para ordenarlo: ${d.motivo}.\nEl corte es de unos segundos. Reinicios de este tipo en las últimas 24 h: ${G2.reinicios.length}.`;
            const canales = (await ajuste("VIGIA_CANALES", "whatsapp,email")).split(",").map((c) => c.trim()).filter(Boolean);
            for (const canal of canales) await encolar(canal, texto, "OmniAccess: video reiniciado por higiene").catch((e) => log(`no se pudo encolar el aviso por ${canal}: ${e.message}`));
        }
    } catch (e) { log(`go2rtc: no se pudo reiniciar por higiene: ${e.message}`); }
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

    const canales = (await ajuste("VIGIA_CANALES", "whatsapp,email"))
        .split(",").map((c) => c.trim()).filter(Boolean);
    for (const canal of canales) {
        await encolar(canal, texto, `OmniAccess: ${nombre} ${caido ? "caído" : "recuperado"}`)
            .catch((e) => log(`no se pudo encolar el aviso por ${canal}: ${e.message}`));
    }
}

// ── El guardian de configuracion ────────────────────────────────────────────────
//
// Ver lib-guardian-config.js. Va aca, y no en cada proceso, por lo mismo que el resto del vigia:
// el que cuida no puede depender de lo que cuida. Un .env roto deja a la web sin base; el vigia,
// que ya leyo el suyo al arrancar, sigue en pie para restaurarlo y avisar.

const GUARDIAN_BASE = Guardian.carpetaBase(__dirname);
const AJUSTES_CADA_MS = 5 * 60_000;
const guardian = { archivos: new Map(), ajustes: new Map(), estado: [], ajustesAl: 0, ajustesDesde: new Date(0), versiones: 0 };

/** Un aviso de texto libre, por los mismos canales que las caidas. */
async function avisarTexto(texto, asunto) {
    log(texto);
    const canales = (await ajuste("VIGIA_CANALES", "whatsapp,email")).split(",").map((c) => c.trim()).filter(Boolean);
    for (const canal of canales) {
        await encolar(canal, `⚠️ OmniAccess · ${texto}`, asunto).catch((e) => log(`no se pudo encolar el aviso por ${canal}: ${e.message}`));
    }
}

async function cuidarConfiguracion() {
    const r = Guardian.revisarArchivos({ dir: __dirname, base: GUARDIAN_BASE, memoria: guardian.archivos });
    guardian.estado = r.archivos;
    for (const e of r.eventos) await avisarTexto(e, "OmniAccess: configuración");

    if (Date.now() - guardian.ajustesAl < AJUSTES_CADA_MS) return;
    guardian.ajustesAl = Date.now();
    // La marca se corre recien cuando la lectura salio bien: si la base no contesta, lo que cambio
    // en ese rato se mira en la proxima.
    const hasta = new Date();
    const filas = await prisma.setting.findMany({ where: { updatedAt: { gt: guardian.ajustesDesde } }, select: { key: true, value: true } });
    guardian.ajustesDesde = hasta;
    const v = Guardian.versionarAjustes({ base: GUARDIAN_BASE, filas, memoria: guardian.ajustes });
    guardian.versiones += v.guardadas;
    if (v.guardadas) log(`guardian: ${v.guardadas} ajuste(s) con version nueva guardada`);
    for (const e of v.eventos) await avisarTexto(e, "OmniAccess: configuración");
}

/** Para la franja del panel: un resumen chico, que sobrevive a que el vigia se reinicie. */
async function publicarEstado() {
    const servicios = [...estado.entries()].map(([id, m]) => ({
        id, caido: m.caido, detalle: m.detalle,
        desde: m.caido && m.desde ? new Date(m.desde).toISOString() : null,
    }));
    const valor = JSON.stringify({ al: new Date().toISOString(), servicios, config: guardian.estado });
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
async function atender(id, nombre, revisar, arreglar) {
    const m = memoria(id);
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
    } else if (ahora - m.avisadoAl > RECORDAR_MIN * 60_000) {
        // Sigue caido y ya paso un rato: se recuerda. Un aviso unico se pierde entre otros
        // mensajes y despues nadie sabe desde cuando esta asi.
        m.avisadoAl = ahora;
        await avisar(nombre, true, `${r.detalle} · sigue caído hace ${Math.round((ahora - m.desde) / 60_000)} min`, 0).catch(() => { });
    }

    if (!arreglar || !puedeIntentar(m)) return;
    m.intentos.push(ahora);
    try { log(`${nombre}: ${await arreglar()}`); }
    catch (e) { log(`${nombre}: no se pudo levantar: ${e.message}`); }
}

async function vuelta() {
    await atender("base", "la base de datos", porBase, null);
    await atender("redis", "Redis", porRedis, null);

    for (const app of PM2_APPS) {
        await atender(`pm2:${app}`, app, () => porPm2(app), levantarPm2(app));
    }

    await atender("web", "el sitio", () => porHttp(`${WEB}/api/health`), levantarPm2("omniaccess-web"));
    await atender("webhooks", "los webhooks", () => porHttp(`${WEBHOOKS}/health`), levantarPm2("omniaccess-webhooks"));
    // El video. El arreglo (reiniciar el servicio) sólo donde go2rtc es un servicio de systemd.
    await atender("go2rtc", "el video (go2rtc)", porGo2rtc, (await go2rtcGestionado()) ? reiniciarGo2rtc : null);
    await higieneGo2rtc().catch((e) => log("go2rtc: la higiene falló:", e.message));
    await atender("lector:contenedor", "el contenedor del lector", () => porDocker("omni-lpr"), levantarLector);
    await atender("lector:api", "la API del lector", () => porHttp(`${LECTOR}/api/health`), levantarLector);
    /* El receptor de GPS, donde lo haya (una instalación sin rastreadores no lo corre). Se le
       pregunta a ÉL si está escuchando: «online» en pm2 no dice que el puerto esté abierto. Es el
       proceso que detecta que un rastreador dejó de reportar; si se cae él, se caen todos sin que
       nadie avise. */
    if (await hayGps()) await atender("gps", "el receptor de GPS", porGps, levantarPm2("gps-receiver"));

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

    await cuidarConfiguracion().catch((e) => log("guardian: la vuelta falló:", e.message));

    await publicarEstado();
}

async function main() {
    log(`arranca; revisa cada ${CADA_MS / 1000} s, declara caido a las ${FALLAS_PARA_CAER} fallas seguidas`);
    for (;;) {
        await vuelta().catch((e) => log("la vuelta fallo entera:", e.message));
        await new Promise((r) => setTimeout(r, CADA_MS));
    }
}

main();
