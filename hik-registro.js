/**
 * hik-registro.js — el P2P de Hikvision (ISUP / EHome 5.0). 7/12/2026, sólo SST.
 *
 * El equipo llama al centro (puerto de registro) y por esa conexión se le habla por ISAPI; sus eventos
 * llegan por un segundo puerto (el de alarmas). El protocolo lo habla el SDK de ISUP de Hikvision, que
 * corre en un proceso aparte (scripts/hik-isup/prueba.c, sin privilegios): este servicio lo lanza, lee
 * lo que anota (un renglón JSON por cosa) y le manda pedidos por su entrada estándar.
 *
 *   · Ajuste: Setting HIK_ISUP { activo, puerto, puertoAlarmas, direccion, clave, equipos: { <deviceId>: <ID ISUP> } }.
 *   · Control (sólo local, 127.0.0.1:8558): GET /estado · POST /releer · POST /isapi · GET /foto?deviceId=&canal=
 *   · Un evento de un equipo adoptado entra por el mismo camino que los de Dahua (server.js → dahua-events.js):
 *     mismo armado, mismo cliente, misma bandeja. El movimiento común (VMD) no entra.
 *
 * Las librerías del SDK NO están en el repositorio (scripts/hik-isup/LEEME.md): si faltan, el servicio
 * queda arriba diciendo por qué no escucha.
 */
try { require("dotenv").config({ quiet: true }); } catch { /* sin dotenv se usa el entorno */ }
const http = require("http");
const net = require("net");
const fs = require("fs");
const path = require("path");
const dns = require("dns").promises;
const Cortes = require("./lib-cortes.js");
const { spawn, execFile } = require("child_process");
const { PrismaClient } = require("@prisma/client");
const prisma = require("./lib-cifrado-datos").enPrisma(new PrismaClient());

const CLAVE = "HIK_ISUP";
const CONTROL = Number(process.env.HIK_ISUP_CONTROL) || 8558;
const INGESTA = Number(process.env.HIK_ISUP_INGESTA) || 8559; // por acá el programa de ISUP le pasa el video que llega
const DIR = process.env.HIK_ISUP_DIR || "/opt/hik-isup";
const USUARIO = process.env.HIK_ISUP_USUARIO || "hikisup";
const WEBHOOKS = `http://127.0.0.1:${process.env.WEBHOOK_PORT || 10000}`;
const log = (...a) => console.log("[hik-registro]", ...a);

/** Lo que Hikvision llama al evento → el código con el que la bandeja ya trabaja. Lo que no está acá no entra. */
const EVENTOS = { linedetection: "CrossLineDetection", fielddetection: "CrossRegionDetection", regionentrance: "CrossRegionDetection", regionexiting: "CrossRegionDetection" };

let ajuste = { activo: true, puerto: 7660, puertoAlarmas: 7661, puertoVideo: 7662, direccion: "", clave: "", equipos: {} };
let conVideo = false, conGrabacion = false;
let hijo = null, arranque = null, error = null, escuchando = false, conAlarmas = false, direccionIp = null, firma = "";
const sesiones = new Map();   // ID ISUP → { sesion, desde, ficha, canales, eventos, ultimoEvento, ultimoContacto, cortes }
const pendientes = new Map(); // id de pedido → { ok, no, t }
let nPedido = 1;

async function leerAjuste() {
    try {
        const fila = await prisma.setting.findUnique({ where: { key: CLAVE } });
        const j = fila ? JSON.parse(fila.value) : {};
        const n = (v, d) => (Number(v) >= 1024 && Number(v) <= 65535 ? Number(v) : d);
        ajuste = { activo: j.activo !== false, puerto: n(j.puerto, 7660), puertoAlarmas: n(j.puertoAlarmas, 7661), puertoVideo: n(j.puertoVideo, 7662), puertoGrabacion: n(j.puertoGrabacion, 7663), direccion: String(j.direccion || process.env.HIK_ISUP_DIRECCION || "").trim(), clave: String(j.clave || ""), equipos: j.equipos && typeof j.equipos === "object" ? j.equipos : {} };
    } catch (e) { log("no se pudo leer el ajuste:", e.message); }
    return ajuste;
}
// Historial de cortes (lib-cortes.js). No puede tirar el servicio: si la base no contesta, se dice y se sigue.
const anotarCorte = (p) => p.catch((e) => log("no se pudo anotar el corte:", e?.message || e));
let motivoParada = null;
function alSalir(idIsup, s, causa = "cierre") { const deviceId = deviceDe(idIsup); if (deviceId) anotarCorte(Cortes.abrir(prisma, { deviceId, via: "isup", inicio: new Date(s.ultimoContacto || Date.now()), causa })); }
const deviceDe = (idIsup) => Object.entries(ajuste.equipos).find(([, id]) => id === idIsup)?.[0] || null;

/** La dirección pública que se le da al equipo: si es un nombre se resuelve acá (el SDK la escribe tal cual en el equipo). */
async function resolver() {
    const d = ajuste.direccion; if (!d) return null;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(d)) return d;
    // Primero al servidor de nombres, sin la memoria del sistema (29/12): con `lookup` solo, un cambio de IP se veía tarde.
    try { const r = await dns.resolve4(d); if (r && r.length) return r.includes(direccionIp) ? direccionIp : r[0]; } catch { /* se prueba por el sistema */ }
    try { return (await dns.lookup(d, 4)).address; } catch { return direccionIp; }
}

function parar() { if (hijo) { try { hijo.stdin.end(); hijo.kill("SIGTERM"); } catch { /* ya no está */ } } }

async function lanzar() {
    await leerAjuste();
    const binario = path.join(DIR, "prueba"), libs = path.join(DIR, "libs");
    if (!ajuste.activo) { error = null; escuchando = false; return; }
    if (!fs.existsSync(binario) || !fs.existsSync(libs)) { error = "Faltan el programa o las librerías de ISUP en " + DIR; escuchando = false; return; }
    if (!ajuste.clave) { error = "Falta la clave ISUP del centro"; escuchando = false; return; }
    direccionIp = await resolver();
    if (!direccionIp) { error = "Falta la dirección pública del centro (o su nombre no resuelve)"; escuchando = false; return; }
    firma = JSON.stringify([ajuste.activo, ajuste.puerto, ajuste.puertoAlarmas, ajuste.puertoVideo, direccionIp, ajuste.clave]);
    const env = { PATH: process.env.PATH, LD_LIBRARY_PATH: libs, HIK_ISUP_LIBS: libs, HIK_ISUP_PUERTO: String(ajuste.puerto), HIK_ISUP_DIRECCION: direccionIp, HIK_ISUP_CLAVE: ajuste.clave,
        HIK_ISUP_ALARMAS: String(ajuste.puertoAlarmas), HIK_ISUP_ALARMAS_APARTE: "1", HIK_ISUP_TIPO_ALARMA: "2", HIK_ISUP_REREG: "1", HIK_ISUP_CON_PEDIDOS: "1", HIK_ISUP_VIDEO: String(ajuste.puertoVideo), HIK_ISUP_GRABACION: String(ajuste.puertoGrabacion || 7663), HIK_ISUP_INGESTA: String(INGESTA) };
    if (process.env.HIK_ISUP_LOG) env.HIK_ISUP_LOG = process.env.HIK_ISUP_LOG;
    const comoRoot = typeof process.getuid === "function" && process.getuid() === 0;
    hijo = comoRoot ? spawn("runuser", ["-u", USUARIO, "--", binario], { cwd: DIR, env, stdio: ["pipe", "pipe", "pipe"] }) : spawn(binario, [], { cwd: DIR, env, stdio: ["pipe", "pipe", "pipe"] });
    arranque = Date.now(); error = null; escuchando = false; conAlarmas = false; conVideo = false; conGrabacion = false;
    const este = hijo; let resto = "";
    este.stdout.on("data", (d) => { resto += d.toString("latin1"); let i; while ((i = resto.indexOf("\n")) >= 0) { const l = resto.slice(0, i); resto = resto.slice(i + 1); if (l.startsWith("{")) { let j = null; try { j = JSON.parse(l); } catch { j = null; } if (j) alRenglon(j).catch((e) => log("renglón:", e.message)); } } });
    este.stderr.on("data", (d) => { const t = d.toString().trim(); if (t && !/\]\[(DBG|INF|ERR)\]|HCCoreBase|version:/.test(t)) log("sdk:", t.slice(0, 300)); });
    este.on("error", (e) => { error = "No arrancó: " + e.message; });
    este.stdin.on("error", () => { }); // si el programa se fue, escribirle no tiene que tirar este servicio
    este.on("exit", (c, senial) => {
        log(`el programa de ISUP terminó (código ${c}, señal ${senial || "ninguna"})`);
        if (hijo === este) hijo = null;
        escuchando = false; for (const [id, s] of sesiones) { if (s.sesion != null) { s.cortes++; alSalir(id, s, motivoParada || "reinicio-centro"); } s.sesion = null; }
        motivoParada = null;
        for (const p of pendientes.values()) p.no(new Error("el servicio de ISUP se reinició")); pendientes.clear();
        if (c) error = error || `El programa de ISUP terminó (código ${c})`;
        setTimeout(() => { if (!hijo) lanzar().catch(() => { }); }, 8000).unref();
    });
}

/** Un pedido ISAPI por el túnel de ese equipo. Devuelve un Buffer (texto o binario). */
function isapi(idIsup, pedido, cuerpo, esperaMs = 15000) {
    return new Promise((ok, no) => {
        const s = sesiones.get(idIsup);
        if (!hijo || !s || s.sesion == null) return no(new Error("El equipo no está conectado"));
        if (!/^((GET|PUT|POST|DELETE) \/\S+|VIVO \d+\/\d|PARAR \d+|GRABA \d+\/\d{14}\/\d{14}|PARARG \d+)$/.test(pedido) || pedido.length > 2000) return no(new Error("Pedido mal formado"));
        const id = nPedido++; const t = setTimeout(() => { pendientes.delete(id); no(new Error("El equipo no contestó a tiempo")); }, esperaMs);
        pendientes.set(id, { ok: (b) => { clearTimeout(t); ok(b); }, no: (e) => { clearTimeout(t); no(e); } });
        hijo.stdin.write(`${id} ${s.sesion} ${pedido}${cuerpo ? " " + Buffer.from(cuerpo).toString("base64") : ""}\n`);
    });
}
const etiqueta = (x, e) => { const m = new RegExp(`<${e}[^>]*>([^<]*)</${e}>`).exec(x); return m ? m[1].trim() : ""; };

/** La ficha del equipo y sus canales, apenas entra. Con eso se lo muestra en «Aparecidos» con modelo y serie. */
async function conocer(idIsup) {
    const s = sesiones.get(idIsup); if (!s) return;
    try {
        const x = (await isapi(idIsup, "GET /ISAPI/System/deviceInfo")).toString("utf8");
        s.ficha = { modelo: etiqueta(x, "model"), serie: etiqueta(x, "serialNumber"), firmware: etiqueta(x, "firmwareVersion"), nombre: etiqueta(x, "deviceName"), mac: etiqueta(x, "macAddress"), tipo: /NVR|DVR/i.test(etiqueta(x, "deviceType")) ? "grabador" : "camara" };
    } catch (e) { log(`ficha de ${idIsup}:`, e.message); }
    try {
        // Un grabador: sus canales IP. Una cámara no tiene esa lista y queda con su único canal.
        const x = (await isapi(idIsup, "GET /ISAPI/ContentMgmt/InputProxy/channels")).toString("utf8");
        const canales = []; const re = /<InputProxyChannel[\s>][\s\S]*?<\/InputProxyChannel>/g; let m;
        while ((m = re.exec(x))) { const ch = Number(etiqueta(m[0], "id")); if (ch > 0) canales.push({ ch, nombre: etiqueta(m[0], "name") || `Canal ${ch}` }); }
        // Cuáles tienen una cámara conectada ahora: los vacíos no se ofrecen.
        try {
            const st = (await isapi(idIsup, "GET /ISAPI/ContentMgmt/InputProxy/channels/status")).toString("utf8");
            const re2 = /<InputProxyChannelStatus[\s>][\s\S]*?<\/InputProxyChannelStatus>/g; let n;
            while ((n = re2.exec(st))) { const c = canales.find((k) => k.ch === Number(etiqueta(n[0], "id"))); if (c) c.enLinea = etiqueta(n[0], "online") === "true"; }
        } catch { /* sin el estado se ofrecen todos */ }
        s.canales = canales;
    } catch { s.canales = s.canales || []; }
    const deviceId = deviceDe(idIsup);
    if (deviceId && s.ficha?.modelo) prisma.device.updateMany({ where: { id: deviceId, OR: [{ deviceModel: null }, { deviceModel: "" }] }, data: { deviceModel: s.ficha.modelo } }).catch(() => { });
    if (deviceId && s.ficha?.mac) prisma.device.updateMany({ where: { id: deviceId, OR: [{ mac: null }, { mac: "" }] }, data: { mac: s.ficha.mac } }).catch(() => { });
}

async function alRenglon(j) {
    if (j.que === "escucha") { escuchando = !!j.ok; if (!j.ok) error = `No se pudo abrir el puerto ${ajuste.puerto} (error ${j.error})`; else log(`escuchando en ${ajuste.puerto} (alarmas en ${ajuste.puertoAlarmas}) · SDK ${j.sdk} · centro ${direccionIp}`); return; }
    if (j.que === "escucha-grabacion") { conGrabacion = !!j.ok; if (!j.ok) log("la escucha de grabación no abrió:", JSON.stringify(j)); return; }
    if (j.que === "escucha-video") { conVideo = !!j.ok; if (!j.ok) log("el video no abrió:", JSON.stringify(j)); return; }
    if (j.que === "video") { if (!j.ok) log("video:", JSON.stringify(j)); return; }
    if (j.que === "alarmas") { conAlarmas = !!j.ok; if (!j.ok) log("las alarmas no abrieron:", JSON.stringify(j)); return; }
    if (j.que === "respuesta") { const p = pendientes.get(j.id); if (!p) return; pendientes.delete(j.id); if (j.ok) p.ok(j.b64 ? Buffer.from(j.b64, "base64") : Buffer.from(String(j.n ?? ""))); else p.no(new Error(j.error === 10 ? "El equipo no contestó a tiempo" : j.error === 8 ? "El equipo se desconectó" : `El equipo rechazó el pedido (error ${j.error})`)); return; }
    if (j.que === "autentica" && j.id) { const s = sesiones.get(j.id) || nueva(j.id); s.nombre = j.nombre || s.nombre; s.visto = Date.now(); return; }
    if (j.que === "entra" && j.id) {
        const s = sesiones.get(j.id) || nueva(j.id);
        s.sesion = j.sesion; s.desde = Date.now(); s.ultimoContacto = Date.now(); s.visto = Date.now(); s.protocolo = j.protocolo || null;
        log(`entró ${j.id} (sesión ${j.sesion})${deviceDe(j.id) ? "" : " · sin adoptar"}`);
        const deviceId = deviceDe(j.id); s.motivo = null; if (deviceId) anotarCorte(Cortes.cerrar(prisma, { deviceId, fin: new Date() }));
        if (deviceId) prisma.device.updateMany({ where: { id: deviceId }, data: { lastOnlinePush: new Date() } }).catch(() => { });
        setTimeout(() => conocer(j.id), 400); setTimeout(() => mirarOrigen(j.id), 300);
        return;
    }
    if (j.que === "sale") { for (const [id, s] of sesiones) if (s.sesion === j.sesion) { s.sesion = null; s.cortes++; log(`salió ${id}`); alSalir(id, s); } return; }
    if (j.que === "alarma-fotos") { log(`la alarma trae ${j.n} foto(s) adentro · crudo: ${j.crudo}`); return; }
    if (j.que === "alarma") return alAlarma(j);
}
/*
 * Desde dónde llama (8/12). Con ISUP 5 el SDK no dice la dirección del equipo, así que se la mira en las conexiones
 * abiertas al puerto de registro: la que apareció recién y no era de nadie es la del que acaba de entrar.
 */
const paresVistos = new Set();
function mirarOrigen(idIsup) {
    execFile("ss", ["-Htn", "state", "established", `( sport = :${ajuste.puerto} )`], { timeout: 4000 }, (e, salida) => {
        if (e) return;
        const pares = String(salida).split("\n").map((l) => l.trim().split(/\s+/).pop()).filter((x) => /^\[?[0-9a-f:.]+\]?:\d+$/i.test(x || ""));
        const nuevos = pares.filter((x) => !paresVistos.has(x));
        for (const x of [...paresVistos]) if (!pares.includes(x)) paresVistos.delete(x);
        for (const x of pares) paresVistos.add(x);
        const s = sesiones.get(idIsup); if (!s) return;
        const ips = [...new Set((nuevos.length ? nuevos : pares.length === 1 ? pares : []).map((x) => x.replace(/:\d+$/, "").replace(/^\[?(::ffff:)?|\]$/g, "")))];
        if (ips.length === 1) s.ip = ips[0];
    });
}
const nueva = (id) => { const s = { sesion: null, desde: null, ficha: null, canales: [], eventos: 0, ultimoEvento: null, ultimoContacto: null, cortes: 0, visto: Date.now(), nombre: "" }; sesiones.set(id, s); return s; };

/*
 * La línea o la zona que disparó (8/12), para dibujarla sobre la foto del evento como en los Dahua. El aviso de
 * Hikvision no la trae: se le pide al equipo la regla del canal por el túnel y se recuerda 10 minutos.
 * Hikvision mide de 0 a 1000 con el origen ABAJO a la izquierda; se pasa a la escala del otro camino (0–8191, origen arriba).
 * El recuadro del objeto no existe por este camino: el grabador no lo manda.
 */
const reglasVistas = new Map();
async function reglaDe(idIsup, canal, tipo, region) {
    const esLinea = tipo === "linedetection", esZona = tipo === "fielddetection"; if (!esLinea && !esZona) return null;
    const k = `${idIsup}|${canal}|${tipo}`; let r = reglasVistas.get(k);
    if (!r || Date.now() - r.t > 10 * 60_000) {
        r = { t: Date.now(), p: isapi(idIsup, `GET /ISAPI/Smart/${esLinea ? "LineDetection" : "FieldDetection"}/${canal}`, null, 6000).then((b) => {
            const x = b.toString("utf8"); const lista = [];
            const re = esLinea ? /<LineItem>[\s\S]*?<\/LineItem>/g : /<FieldDetectionRegion>[\s\S]*?<\/FieldDetectionRegion>/g; let m;
            while ((m = re.exec(x))) { const pts = []; const rc = /<positionX>(\d+)<\/positionX>\s*<positionY>(\d+)<\/positionY>/g; let c; while ((c = rc.exec(m[0]))) pts.push([Math.round((+c[1] / 1000) * 8191), Math.round(((1000 - +c[2]) / 1000) * 8191)]);
                lista.push({ id: Number(etiqueta(m[0], "id")) || lista.length + 1, pts: new Set(pts.map(String)).size >= (esLinea ? 2 : 3) ? pts : null }); }
            return lista;
        }).catch(() => { reglasVistas.delete(k); return []; }) };
        reglasVistas.set(k, r);
    }
    const lista = await Promise.race([r.p, new Promise((ok) => setTimeout(() => ok([]), 2500))]);
    const una = lista.find((q) => q.pts && q.id === Number(region) + 1) || lista.find((q) => q.pts && q.id === Number(region)) || lista.find((q) => q.pts);
    return una ? una.pts : null;
}

/** Una alarma: se cuenta siempre; entra a la bandeja sólo si es una analítica de un equipo adoptado. */
async function alAlarma(j) {
    const x = String(j.texto || ""); if (!x.includes("EventNotificationAlert")) return;
    const idIsup = etiqueta(x, "deviceID"), tipo = etiqueta(x, "eventType"), estado = etiqueta(x, "eventState");
    const s = sesiones.get(idIsup); if (!s) return;
    s.ultimoContacto = Date.now();
    const code = EVENTOS[tipo.toLowerCase()];
    if (!code) { s.ruido = (s.ruido || 0) + 1; return; }       // movimiento común, pérdida de video, etc.
    if (estado && estado !== "active") return;
    s.eventos++; s.ultimoEvento = Date.now();
    if (!s.vistos) s.vistos = new Set(); if (!s.vistos.has(tipo)) { s.vistos.add(tipo); log(`primer «${tipo}» de ${idIsup} · fotos ${j.fotos} · url «${j.url || ""}» · ${x.slice(0, 2500)}`); } // para aprender cómo lo manda cada modelo
    const deviceId = deviceDe(idIsup); if (!deviceId) return;
    const canal = Number(etiqueta(x, "dynChannelID") || etiqueta(x, "channelID")) || 1;
    const blanco = etiqueta(x, "detectionTarget") || etiqueta(x, "targetType");
    const pts = await reglaDe(idIsup, canal, tipo.toLowerCase(), etiqueta(x, "regionID")).catch(() => null);
    const data = { ...(pts ? (tipo.toLowerCase() === "linedetection" ? { DetectLine: pts } : { DetectRegion: pts }) : {}), Name: etiqueta(x, "ruleName") || etiqueta(x, "regionID") || null, Object: blanco ? { ObjectType: blanco } : null, canalNombre: etiqueta(x, "channelName") || null, tipoHik: tipo };
    prisma.device.updateMany({ where: { id: deviceId }, data: { lastOnlinePush: new Date() } }).catch(() => { });
    try {
        await fetch(`${WEBHOOKS}/internal/dahua-evento`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nvrId: deviceId, code, action: "Start", index: canal - 1, data, origen: "hikvision" }), signal: AbortSignal.timeout(5000) });
    } catch (e) { log("el evento no entró:", e.message); }
}

/*
 * ── Video. Se le pide al equipo que empuje un canal al puerto de video; el programa de ISUP pasa lo que
 * llega (MPEG-PS) por una conexión local que empieza con «V <pedido>». Acá se junta cada conexión con
 * quien la pidió. `flujo`: 0 principal, 1 subflujo. ──
 */
const esperandoVideo = new Map(); // nº de pedido → función que recibe la conexión
const llegados = new Map();       // nº de pedido → la conexión que llegó antes de tiempo
net.createServer((c) => {
    let cab = Buffer.alloc(0);
    const alDato = (d) => {
        cab = Buffer.concat([cab, d]); const i = cab.indexOf(10); if (i < 0) { if (cab.length > 64) c.destroy(); return; }
        c.off("data", alDato); c.pause();
        const m = /^V (\d+)$/.exec(cab.subarray(0, i).toString()); const toma = m && esperandoVideo.get(Number(m[1]));
        if (!m) return c.destroy();
        const n = Number(m[1]), resto = cab.subarray(i + 1);
        if (toma) { esperandoVideo.delete(n); return toma(c, resto); }
        // El equipo llegó antes de que se anotara quién lo pidió: se lo guarda un momento.
        llegados.set(n, { c, resto }); setTimeout(() => { if (llegados.get(n)?.c === c) { llegados.delete(n); c.destroy(); } }, 5000).unref();
    };
    c.on("data", alDato); c.on("error", () => { });
}).listen(INGESTA, "127.0.0.1");

/** Abre el vivo de un canal. Devuelve { datos: flujo de MPEG-PS, cortar() }. */
async function abrirVivo(idIsup, canal, flujo) {
    if (!conVideo) throw new Error("El video por ISUP no está escuchando");
    const s = sesiones.get(idIsup); const sesion = s?.sesion;
    const pedido = Number((await isapi(idIsup, `VIVO ${canal}/${flujo ? 1 : 0}`, null, 10000)).toString());
    return await new Promise((ok, no) => {
        let cortado = false;
        const cortar = () => { if (cortado) return; cortado = true; esperandoVideo.delete(pedido); if (hijo && sesiones.get(idIsup)?.sesion === sesion) { const id = nPedido++; pendientes.set(id, { ok() { }, no() { } }); setTimeout(() => pendientes.delete(id), 8000).unref(); try { hijo.stdin.write(`${id} ${sesion} PARAR ${pedido}\n`); } catch { /* ya no está */ } } };
        const t = setTimeout(() => { cortar(); log(`video: ${idIsup} canal ${canal} flujo ${flujo} (pedido ${pedido}) no llegó`); no(new Error("El equipo no mandó el video (¿el puerto de video está publicado?)")); }, 12000);
        const toma = (c, resto) => { clearTimeout(t); c.on("close", cortar); if (resto.length) c.unshift(resto); ok({ datos: c, cortar: () => { cortar(); c.destroy(); } }); };
        const ya = llegados.get(pedido); if (ya) { llegados.delete(pedido); toma(ya.c, ya.resto); } else esperandoVideo.set(pedido, toma);
    });
}
/**
 * La GRABACIÓN de un canal entre dos instantes (8/12): igual que el vivo, pero el equipo empuja lo grabado a la
 * escucha de grabación (otro puerto público). Llega en MPEG-PS. Las horas se le dan en SU hora local: pedidas
 * en UTC el equipo acepta el pedido y no manda nada (medido el 8/12 con un DS-7732NXI-K4).
 */
const desfases = new Map(); // idIsup → { ms, al }: cuánto hay que sumarle a la hora universal para tener la del equipo
async function desfaseDe(idIsup) {
    const d = desfases.get(idIsup); if (d && Date.now() - d.al < 10 * 60_000) return d.ms;
    let ms = -3 * 3600_000;
    try {
        const x = (await isapi(idIsup, "GET /ISAPI/System/time", null, 8000)).toString("utf8");
        const m = /<localTime>\s*(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)\s*(Z|[+-]\d\d:?\d\d)?/.exec(x);
        // La hora que el equipo cree que es, leída como si fuera universal, menos la universal de verdad: sirve aunque su reloj esté corrido.
        if (m) ms = Math.round((Date.parse(m[1] + "Z") - Date.now()) / 1000) * 1000;
    } catch { /* se usa la de Uruguay */ }
    desfases.set(idIsup, { ms, al: Date.now() });
    return ms;
}
async function abrirGrabacion(idIsup, canal, desdeMs, hastaMs, esperaMs = 12000, callado = false) {
    if (!conGrabacion) throw new Error("La grabación por ISUP no está escuchando");
    const s = sesiones.get(idIsup); const sesion = s?.sesion;
    const corr = await desfaseDe(idIsup);
    const h = (ms) => new Date(ms + corr).toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const pedido = Number((await isapi(idIsup, `GRABA ${canal}/${h(desdeMs)}/${h(hastaMs)}`, null, 10000)).toString());
    return await new Promise((ok, no) => {
        let cortado = false;
        const cortar = () => { if (cortado) return; cortado = true; esperandoVideo.delete(pedido); if (hijo && sesiones.get(idIsup)?.sesion === sesion) { const id = nPedido++; pendientes.set(id, { ok() { }, no() { } }); setTimeout(() => pendientes.delete(id), 8000).unref(); try { hijo.stdin.write(`${id} ${sesion} PARARG ${pedido}\n`); } catch { /* ya no está */ } } };
        const t = setTimeout(() => { cortar(); if (!callado) log(`grabación: ${idIsup} canal ${canal} (pedido ${pedido}) no llegó`); no(new Error("El equipo no mandó la grabación (¿el puerto de grabación está publicado?)")); }, esperaMs);
        const toma = (c, resto) => { clearTimeout(t); c.on("close", cortar); if (resto.length) c.unshift(resto); ok({ datos: c, cortar: () => { cortar(); c.destroy(); } }); };
        const ya = llegados.get(pedido); if (ya) { llegados.delete(pedido); toma(ya.c, ya.resto); } else esperandoVideo.set(pedido, toma);
    });
}
/** Lo mismo, pasado a MPEG-TS (lo que go2rtc sabe leer de una dirección HTTP) o a una foto. */
function conFfmpeg(args, antes = []) { return spawn("ffmpeg", ["-v", "error", "-fflags", "nobuffer", "-probesize", "400000", "-analyzeduration", "1000000", ...antes, "-f", "mpeg", "-i", "pipe:0", ...args, "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] }); }
async function fotoDelVideo(idIsup, canal) {
    let v = null;
    try { v = await abrirVivo(idIsup, canal, 0); } catch { v = await abrirVivo(idIsup, canal, 1); }
    return await new Promise((ok, no) => {
        // Sólo cuadros completos (7/12): el video se toma empezado, y el primer cuadro que sale antes de uno completo es una imagen gris.
        const f = conFfmpeg(["-frames:v", "1", "-f", "image2", "-vcodec", "mjpeg", "-q:v", "3"], ["-skip_frame", "nokey"]); const partes = [];
        const fin = (e) => { clearTimeout(t); v.cortar(); try { f.kill("SIGKILL"); } catch { /* ya terminó */ } const b = Buffer.concat(partes); if (!e && b.length > 1000) ok(b); else no(e || new Error("No se pudo sacar un cuadro del video")); };
        const t = setTimeout(() => fin(new Error("El video no trajo un cuadro a tiempo")), 12000);
        f.stdout.on("data", (d) => partes.push(d)); f.on("close", () => fin(null)); f.on("error", fin);
        f.stdin.on("error", () => { }); v.datos.pipe(f.stdin); v.datos.resume();
    });
}

/** La foto de un canal, pedida al equipo por el túnel. Canal 1 → 101 (flujo principal del canal 1). */
/**
 * La hora del primer cuadro de una grabación, en la hora del equipo leída como universal (ms), o null. Hikvision la
 * pone en el mapa del flujo (trama 00 00 01 BC, descriptor 40 0E «HK»): año (8 bits desde 2000) y después, apretados,
 * mes (4), día (5), hora (5), minuto (6), segundo (6) y milésimas (10). Comprobado contra la hora sobreimpresa (8/12).
 */
function horaDelPrimerCuadro(b) {
    const i = b.indexOf(Buffer.from([0, 0, 1, 0xbc])); if (i < 0) return null;
    const j = b.indexOf(Buffer.from([0x40, 0x0e, 0x48, 0x4b]), i); if (j < 0 || j > i + 64 || b.length < j + 12) return null;
    const a = b[j + 6]; const v = b[j + 7] * 2 ** 32 + b.readUInt32BE(j + 8);
    const de = (corrido, ancho) => Math.floor(v / 2 ** corrido) % 2 ** ancho;
    const t = Date.UTC(2000 + a, de(36, 4) - 1, de(31, 5), de(26, 5), de(20, 6), de(14, 6), de(4, 10));
    return Number.isFinite(t) ? t : null;
}
/**
 * El cuadro del INSTANTE de un evento, sacado de la grabación (8/12): la foto que se toma del vivo llega uno o dos
 * segundos tarde. Se piden unos segundos alrededor, se mira a qué hora empieza lo que llegó (el corte arranca en un
 * cuadro completo anterior) y se saca el cuadro que cae en el instante. De a una por equipo.
 */
const colaInstante = new Map();
function fotoDelInstante(idIsup, canal, instanteMs) {
    const c = colaInstante.get(idIsup) || { fin: Promise.resolve(), n: 0 };
    if (c.n >= 4) return Promise.reject(new Error("Hay demasiadas fotos de la grabación en espera"));
    c.n++; colaInstante.set(idIsup, c);
    const esta = c.fin.catch(() => { }).then(async () => {
        // Si a esa hora todavía no hay nada grabado, el equipo acepta el pedido y no manda nada: es «todavía no llega», no una falla.
        const v = await abrirGrabacion(idIsup, canal, instanteMs - 3000, instanteMs + 2000, 6000, true).catch((e) => { throw new Error(/no mandó/.test(e.message) ? "La grabación todavía no llega a ese instante" : e.message); });
        const partes = []; let total = 0;
        await new Promise((ok) => {
            let ocio = setTimeout(ok, 6000); const tope = setTimeout(ok, 15000);
            v.datos.on("data", (d) => { partes.push(d); total += d.length; clearTimeout(ocio); ocio = setTimeout(ok, 1500); if (total > 40e6) ok(); });
            v.datos.on("close", () => { clearTimeout(ocio); clearTimeout(tope); ok(); }); v.datos.resume();
        });
        v.cortar();
        const ps = Buffer.concat(partes); if (ps.length < 2000) throw new Error("La grabación todavía no llega a ese instante");
        const t0 = horaDelPrimerCuadro(ps); const corr = await desfaseDe(idIsup);
        const salto = t0 == null ? 3 : (instanteMs + corr - t0) / 1000;
        if (salto < -0.5) throw new Error("La grabación que llegó empieza después de ese instante");
        return await new Promise((ok, no) => {
            const f = spawn("ffmpeg", ["-v", "error", "-f", "mpeg", "-i", "pipe:0", "-ss", Math.max(0, salto).toFixed(3), "-frames:v", "1", "-f", "image2", "-vcodec", "mjpeg", "-q:v", "3", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] });
            const sale = []; const t = setTimeout(() => { try { f.kill("SIGKILL"); } catch { /* ya terminó */ } }, 20000);
            f.stdout.on("data", (d) => sale.push(d)); f.stdin.on("error", () => { }); f.on("error", () => { });
            f.on("close", () => { clearTimeout(t); const b = Buffer.concat(sale); if (b.length > 1000) ok(b); else no(new Error("La grabación todavía no llega a ese instante")); });
            f.stdin.end(ps);
        });
    });
    c.fin = esta; esta.catch(() => { }).then(() => { c.n--; });
    return esta;
}
async function foto(idIsup, canal) {
    if (conVideo) return fotoDelVideo(idIsup, canal); // el grabador no da la captura por el túnel (7/12): se saca del video
    const b = await isapi(idIsup, `GET /ISAPI/Streaming/channels/${canal}01/picture`, null, 12000);
    const i = b.indexOf(Buffer.from([0xff, 0xd8])); const f = b.lastIndexOf(Buffer.from([0xff, 0xd9]));
    if (i < 0 || f < i) throw new Error("El equipo no devolvió una foto");
    return b.subarray(i, f + 2);
}

function estado() {
    const equipos = [], desconocidos = [];
    for (const [id, s] of sesiones) {
        const deviceId = deviceDe(id); const conectado = s.sesion != null;
        const comun = { idRegistro: id, conectado, desde: s.desde ? new Date(s.desde).toISOString() : null, modelo: s.ficha?.modelo || null, serie: s.ficha?.serie || null, firmware: s.ficha?.firmware || null, tipo: s.ficha?.tipo || null, canales: s.canales || [] };
        if (deviceId) equipos.push({ deviceId, ...comun, ip: conectado ? s.ip || null : null, eventos: s.eventos, ultimoEvento: s.ultimoEvento ? new Date(s.ultimoEvento).toISOString() : null, ultimoContacto: s.ultimoContacto ? new Date(s.ultimoContacto).toISOString() : null, cortes: s.cortes, suscrito: conectado && conAlarmas });
        else if (conectado || Date.now() - s.visto < 10 * 60_000) desconocidos.push({ id, ip: s.ip || "", visto: new Date(s.visto).toISOString(), marca: "Hikvision", modelo: comun.modelo, serie: comun.serie, tipo: comun.tipo, nombre: s.ficha?.nombre || s.nombre || null, conectado });
    }
    return { corre: !!hijo, escuchando, puerto: ajuste.puerto, puertoAlarmas: ajuste.puertoAlarmas, alarmas: conAlarmas, puertoVideo: ajuste.puertoVideo, video: conVideo, puertoGrabacion: ajuste.puertoGrabacion, grabacion: conGrabacion, direccion: ajuste.direccion, direccionIp, activo: ajuste.activo, error, desde: arranque ? new Date(arranque).toISOString() : null, equipos, desconocidos };
}

const servidor = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const json = (c, o) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    try {
        if (req.method === "GET" && u.pathname === "/estado") return json(200, estado());
        if (req.method === "POST" && u.pathname === "/releer") { await leerAjuste(); const ip = await resolver(); if (JSON.stringify([ajuste.activo, ajuste.puerto, ajuste.puertoAlarmas, ajuste.puertoVideo, ip, ajuste.clave]) !== firma) { log("cambió el ajuste: se reinicia la escucha"); if (hijo) parar(); else lanzar().catch(() => { }); } return json(200, { ok: true }); }
        if (req.method === "GET" && u.pathname === "/foto") {
            const id = ajuste.equipos[u.searchParams.get("deviceId") || ""]; if (!id) return json(404, { error: "Ese equipo no está adoptado por ISUP" });
            const inst = Number(u.searchParams.get("instante"));
            const b = inst > 0 && conGrabacion ? await fotoDelInstante(id, Number(u.searchParams.get("canal")) || 1, inst) : await foto(id, Number(u.searchParams.get("canal")) || 1);
            res.writeHead(200, { "content-type": "image/jpeg", "content-length": b.length }); return res.end(b);
        }
        const mv = /^\/vivo\/([^/]+)\/(\d+)\/([01])$/.exec(u.pathname);
        if (req.method === "GET" && mv) {
            const id = ajuste.equipos[mv[1]]; if (!id) return json(404, { error: "Ese equipo no está adoptado por ISUP" });
            const v = await abrirVivo(id, Number(mv[2]), Number(mv[3]));
            const f = conFfmpeg(["-an", "-c:v", "copy", "-f", "mpegts"]);
            const cerrar = () => { v.cortar(); try { f.kill("SIGKILL"); } catch { /* ya terminó */ } if (!res.writableEnded) res.end(); };
            res.writeHead(200, { "content-type": "video/mp2t", "cache-control": "no-store" });
            f.stdin.on("error", () => { }); v.datos.pipe(f.stdin); v.datos.resume(); f.stdout.pipe(res);
            v.datos.on("close", cerrar); f.on("close", cerrar); f.on("error", cerrar); req.on("close", cerrar); res.on("close", cerrar);
            return;
        }
        // La grabación de un canal: GET /grabacion/<equipo>/<canal>?desde=<ms>&hasta=<ms>. Sale el MPEG-PS tal cual llega.
        const mg = /^\/grabacion\/([^/]+)\/(\d+)$/.exec(u.pathname);
        if (req.method === "GET" && mg) {
            const id = ajuste.equipos[mg[1]]; if (!id) return json(404, { error: "Ese equipo no está adoptado por ISUP" });
            const desde = Number(u.searchParams.get("desde")), hasta = Number(u.searchParams.get("hasta"));
            if (!(hasta > desde) || hasta - desde > 3600_000) return json(400, { error: "desde y hasta, a lo sumo una hora" });
            const v = await abrirGrabacion(id, Number(mg[2]), desde, hasta);
            const cerrar = () => { v.cortar(); if (!res.writableEnded) res.end(); };
            // El códec va en la cabecera: está en el mapa del flujo (trama 00 00 01 BC; 0x1B es H.264 y 0x24 H.265). Quien arma el MP4 sabe así si puede pasarlo tal cual.
            let junto = Buffer.alloc(0), mandado = false;
            const largar = () => {
                if (mandado) return; mandado = true;
                let codec = ""; const i = junto.indexOf(Buffer.from([0, 0, 1, 0xbc]));
                if (i >= 0 && junto.length > i + 12) { const info = junto.readUInt16BE(i + 8); const e = i + 10 + info + 2; if (junto.length > e) codec = junto[e] === 0x24 ? "hevc" : junto[e] === 0x1b ? "h264" : ""; }
                res.writeHead(200, { "content-type": "video/MP2P", "cache-control": "no-store", "x-codec": codec });
                res.write(junto); junto = null; v.datos.pipe(res);
            };
            const espera = setTimeout(largar, 4000);
            // El equipo no avisa siempre que terminó: 2 s sin que llegue nada, habiendo llegado algo, es el final (30 s de grabación llegan en menos de un segundo).
            let ocio = null; const tocar = () => { clearTimeout(ocio); ocio = setTimeout(() => { clearTimeout(espera); if (!mandado && junto && junto.length) largar(); cerrar(); }, 2000); };
            v.datos.on("data", tocar); res.on("close", () => clearTimeout(ocio));
            v.datos.on("data", (d) => { if (mandado) return; junto = Buffer.concat([junto, d]); if (junto.length > 65536 || junto.indexOf(Buffer.from([0, 0, 1, 0xbc])) >= 0 && junto.length > 4096) { clearTimeout(espera); largar(); } });
            v.datos.resume();
            v.datos.on("close", () => { clearTimeout(espera); if (!mandado && junto && junto.length) largar(); cerrar(); }); req.on("close", cerrar); res.on("close", cerrar);
            return;
        }
        if (req.method === "POST" && u.pathname === "/isapi") {
            let c = ""; for await (const d of req) { c += d; if (c.length > 2e6) throw new Error("Pedido demasiado grande"); }
            const b = JSON.parse(c || "{}"); const id = b.idRegistro || ajuste.equipos[b.deviceId || ""]; if (!id) return json(404, { error: "Ese equipo no está adoptado por ISUP" });
            const r = await isapi(id, String(b.pedido || ""), b.cuerpo ? String(b.cuerpo) : null);
            return json(200, b.binario ? { ok: true, b64: r.toString("base64") } : { ok: true, texto: r.toString("utf8") });
        }
        json(404, { error: "No existe" });
    } catch (e) {
        // 13/12/2026: una grilla de 12 canales de un grabador dio 502 en todos durante unos segundos y no quedó
        // escrito por qué (go2rtc sólo anota «502»). Ahora queda el pedido y el motivo; el cuerpo de /isapi no se anota.
        log(`pedido ${req.method} ${String(req.url || "").split("?")[0].slice(0, 80)} falló: ${e.message || e}`);
        json(502, { error: e.message || "Falló" });
    }
});

servidor.listen(CONTROL, "127.0.0.1", () => log(`control en 127.0.0.1:${CONTROL}`));
lanzar().catch((e) => { error = e.message; });
// El nombre del centro puede cambiar de dirección (IP dinámica): si cambió, la escucha se reinicia con la nueva.
/*
 * La IP pública del centro cambia sola cada dos o tres días (medido: 17, 19, 22 y 25/12) y con ella se caen todos los
 * equipos a la vez. Esto se miraba cada 5 minutos, así que el Hikvision quedaba afuera hasta 5 minutos más de lo
 * necesario (25/12: salió 17:17:51, la escucha se reinició 17:21:27). Ahora se mira cada 20 s; una IP nueva tiene que
 * verse dos veces seguidas antes de reiniciar, para que una respuesta rara del DNS no corte a nadie. (29/12)
 */
let ipVista = null;
setInterval(async () => {
    try {
        await leerAjuste(); const ip = await resolver(); if (!hijo || !ip) return;
        if (JSON.stringify([ajuste.activo, ajuste.puerto, ajuste.puertoAlarmas, ajuste.puertoVideo, ip, ajuste.clave]) === firma) { ipVista = null; return; }
        if (ip !== direccionIp && ipVista !== ip) { ipVista = ip; return; }
        ipVista = null; log(`cambió la dirección o el ajuste (${ip}): se reinicia la escucha`); if (ip !== direccionIp) {
            motivoParada = "ip-centro";
            // Los Dahua tardan hasta 70 s en darse por caídos: se recalifica ahora y otra vez a los 3 minutos.
            anotarCorte(Cortes.porCambioDeIpDelCentro(prisma)); setTimeout(() => anotarCorte(Cortes.porCambioDeIpDelCentro(prisma)), 180_000).unref();
        }
        parar();
    } catch { /* se reintenta */ }
}, 20_000).unref();
const ultimosAlArrancar = Cortes.ultimosContactos(prisma).catch(() => null);
setTimeout(async () => anotarCorte(Cortes.alArrancar(prisma, { via: "isup", ultimos: await ultimosAlArrancar, equipos: Object.entries(ajuste.equipos || {}).map(([deviceId, id]) => { const s = sesiones.get(id); return { deviceId, conectadoDesde: s && s.sesion != null ? s.desde : null, ip: null }; }) })), 30_000).unref();
process.on("uncaughtException", (e) => log("error sin atender:", e?.message || e));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { parar(); setTimeout(() => process.exit(0), 300); });
