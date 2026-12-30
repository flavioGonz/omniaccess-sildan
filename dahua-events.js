// Ingesta de eventos de NVR Dahua (modelo pull: una conexión larga a eventManager.cgi?action=attach).
// Corre en el proceso webhooks (server.js). Usa global.io para emitir general_detection.
//
// 1/12 (SST): reescrito. Lo que pasaba:
//  · La conexión quedaba muda sin cerrarse (el NVR está detrás de internet: un corte del enlace o
//    un reinicio del grabador no siempre llega como "end") y nadie miraba el latido que se le pide
//    al equipo. El historial de intrusión estuvo vacío del 9/11 al 1/12 con el proceso "en línea".
//    Ahora hay un vigía: sin datos ni latido en 3 latidos, se corta y se vuelve a conectar.
//  · La foto se le pedía a la cámara por su IP privada (inalcanzable): 0 fotos. Ahora sale del vivo
//    de go2rtc; si no, del grabador por canal, y de la cámara sólo como último recurso.
//  · Del evento se leía el código y el canal, y se tiraba el resto: ahora se guarda qué fue lo que
//    cruzó (persona / vehículo), la regla del equipo y el sentido.
//  · Puerto 80 fijo: ahora el de la ficha del equipo.
//  · No respetaba el apagado del equipo ni disparaba las reglas de aviso (WhatsApp/Telegram), que
//    el camino de Hikvision sí hace.
const http = require("http");
const crypto = require("crypto");
const { PrismaClient } = require("@prisma/client");
// Claves de los equipos cifradas en la base: se leen descifradas (lib-cifrado-datos, punto 5).
const prisma = require("./lib-cifrado-datos").enPrisma(new PrismaClient());
const { disuadirSolo } = require("./lib-disuasion-auto");
const { captureForDevice, captureViaNvr, captureViaGo2rtc, captureViaRegistro, captureViaIsup, guardarFotoDe, guardarFichaEvento, capturarEntorno } = require("./lib-intrusion-capture");
const retencion = require("./lib-retencion-intrusion");

const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");
function parseWWW(h) {
    const o = {};
    (h || "").replace(/(\w+)=(?:"([^"]*)"|([^,]*))/g, (m, k, q, v) => { o[k] = q !== undefined ? q : (v || "").trim(); return m; });
    return o;
}
function digestHeader(user, pass, method, uri, wa) {
    const p = parseWWW(wa);
    const nc = "00000001", cnonce = crypto.randomBytes(8).toString("hex");
    const ha1 = md5(`${user}:${p.realm}:${pass}`);
    const ha2 = md5(`${method}:${uri}`);
    const qop = p.qop ? p.qop.split(",")[0] : undefined;
    const resp = qop ? md5(`${ha1}:${p.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
    let h = `Digest username="${user}", realm="${p.realm}", nonce="${p.nonce}", uri="${uri}", response="${resp}"`;
    if (p.opaque) h += `, opaque="${p.opaque}"`;
    if (qop) h += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
    return h;
}

/*
 * Qué eventos del grabador son una detección de perímetro, y como qué tipo se guardan (los tipos
 * que ya conocen el Monitor de Intrusión y el historial). El movimiento (VideoMotion, SmartMotion*)
 * queda afuera a propósito: en el NVR de Nicolás son unos 15 por minuto y taparían lo que importa.
 */
const CODE_MAP = {
    CrossLineDetection: "LINECROSS",
    CrossRegionDetection: "INTRUSION",
    IntrusionDetection: "INTRUSION",
    CrossFenceDetection: "LINECROSS",
    // Cámaras térmicas (30/12): se pidieron estos dos códigos a los dos grabadores con dirección y los dos siguieron
    // mandando latidos y eventos como siempre, así que pedirlos no rompe a los que no tienen térmicas.
    // No se vio llegar ninguno todavía: no hubo un fuego con qué probar.
    FireWarning: "FUEGO",
    HeatImagingTemper: "CALOR",
};
/** El fuego no espera al horario: estos tipos avisan con el sitio armado o desarmado. Un silencio puesto a mano sí los calla. */
const SIEMPRE_AVISA = new Set(["FUEGO", "CALOR"]);
const CODIGOS = Object.keys(CODE_MAP);
/** Cada cuánto se le pide un latido al equipo, y cuánto silencio se tolera antes de reconectar. */
const LATIDO_S = 15;
const SILENCIO_MAX_MS = LATIDO_S * 3 * 1000 + 5000;
/** El mismo canal y tipo no se repite dentro de este tiempo (una persona parada en la línea). */
const REPETICION_MS = 8000;
const REINTENTO_MIN_MS = 5000, REINTENTO_MAX_MS = 60000;

const lastEmit = {};
const estado = {}; // por NVR: { gen, req, ultimo, espera, conectado }
let deps = { estaApagado: async () => false, notificarPorReglas: async () => { } };

const hostDe = (ip) => String(ip || "").replace(/^https?:\/\//, "").split("/")[0].split(":")[0];

/** persona | vehículo, en la convención del resto del sistema (label: human | vehicle). */
function claseDe(data) {
    const o = (data && (data.Object || (Array.isArray(data.Objects) ? data.Objects[0] : null))) || {};
    const t = String(o.ObjectType || o.Category || "").toLowerCase();
    if (!t) return null;
    if (t.includes("human") || t.includes("person")) return "human";
    if (t.includes("vehicle") || t.includes("car") || t.includes("motor")) return "vehicle";
    return null;
}

/**
 * Separa el flujo multipart del equipo en cuerpos enteros. Cada parte trae su Content-Length, así
 * que no se adivina dónde termina un evento (antes se buscaba con una expresión regular sobre un
 * búfer que se recortaba, y el JSON del evento se perdía).
 */
function lectorDePartes(alCuerpo) {
    let buf = Buffer.alloc(0);
    return (chunk) => {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        for (;;) {
            const fin = buf.indexOf("\r\n\r\n");
            if (fin < 0) { if (buf.length > 262144) buf = buf.subarray(buf.length - 4096); return; }
            const cab = buf.subarray(0, fin).toString("latin1");
            const m = /Content-Length:\s*(\d+)/i.exec(cab);
            if (!m) { buf = buf.subarray(fin + 4); continue; }
            const largo = parseInt(m[1], 10), desde = fin + 4;
            if (buf.length < desde + largo) return;
            const cuerpo = buf.subarray(desde, desde + largo).toString("utf8");
            buf = buf.subarray(desde + largo);
            try { alCuerpo(cuerpo); } catch (e) { /* un evento mal formado no corta el flujo */ }
        }
    };
}

function alCuerpo(nvr, cuerpo) {
    const m = /^\s*Code=([A-Za-z0-9_]+);action=(\w+);index=(\d+)(?:;data=([\s\S]*))?/.exec(cuerpo);
    if (!m) return; // latido
    const [, code, action, idx, crudo] = m;
    if (action === "Stop") return;
    const gtype = CODE_MAP[code]; if (!gtype) return;
    const st = estado[nvr.id]; if (st) { st.eventos++; st.ultimoEvento = Date.now(); }
    let data = null;
    if (crudo) { try { data = JSON.parse(crudo); } catch { data = null; } }
    onEvent(nvr, code, gtype, parseInt(idx, 10), data).catch((e) => console.error("[dahua-events] evento:", e && e.message));
}

function attach(nvr) {
    const st = estado[nvr.id] = estado[nvr.id] || { gen: 0, req: null, ultimo: 0, espera: REINTENTO_MIN_MS, conectado: false, desde: null, cortes: 0, eventos: 0, ultimoEvento: null, motivo: null };
    const gen = ++st.gen;
    st.nvr = nvr;
    const path = `/cgi-bin/eventManager.cgi?action=attach&codes=%5B${CODIGOS.join(",")}%5D&heartbeat=${LATIDO_S}`;
    const user = nvr.username || "admin", pass = nvr.password || "";
    const host = hostDe(nvr.ip), port = Number(nvr.httpPort) || 80;
    const caido = (porque) => {
        if (gen !== st.gen) return; // ya hay otra conexión en curso
        if (st.conectado) { console.log(`[dahua-events] se cortó ${host} (${nvr.name}): ${porque}`); st.cortes++; }
        st.conectado = false; st.motivo = String(porque || "sin respuesta");
        try { st.req && st.req.destroy(); } catch { }
        retry(nvr);
    };
    const doReq = (authHeader) => {
        const req = http.request({ host, port, path, method: "GET", headers: authHeader ? { Authorization: authHeader } : {} }, (res) => {
            if (gen !== st.gen) { res.destroy(); return; }
            if (res.statusCode === 401 && !authHeader) {
                const wa = res.headers["www-authenticate"];
                res.resume();
                if (wa) doReq(digestHeader(user, pass, "GET", path, wa)); else caido("401 sin desafío");
                return;
            }
            if (res.statusCode !== 200) { res.resume(); return caido(`HTTP ${res.statusCode}`); }
            console.log(`[dahua-events] attach OK ${host}:${port} (${nvr.name}) — ${CODIGOS.length} códigos, latido ${LATIDO_S} s`);
            st.conectado = true; st.ultimo = Date.now(); st.espera = REINTENTO_MIN_MS; st.desde = Date.now(); st.motivo = null;
            try { res.socket && res.socket.setKeepAlive(true, 20000); } catch { }
            const leer = lectorDePartes((cuerpo) => alCuerpo(nvr, cuerpo));
            res.on("data", (chunk) => { st.ultimo = Date.now(); leer(chunk); });
            res.on("end", () => caido("el equipo cerró"));
            res.on("error", (e) => caido(e && e.message));
        });
        st.req = req;
        req.setTimeout(20000, () => { if (!st.conectado) caido("no contestó"); });
        req.on("error", (e) => caido(e && e.message));
        req.end();
    };
    doReq(null);
}

/** El vigía: una conexión que dejó de mandar hasta el latido está muerta aunque no lo sepa. */
setInterval(() => {
    const ahora = Date.now();
    for (const id of Object.keys(estado)) {
        const st = estado[id];
        if (st.conectado && ahora - st.ultimo > SILENCIO_MAX_MS) {
            console.log(`[dahua-events] sin latido en ${Math.round((ahora - st.ultimo) / 1000)} s (${st.nvr && st.nvr.name}): se reconecta`);
            st.conectado = false; st.cortes++; st.motivo = "dejó de mandar el latido";
            try { st.req && st.req.destroy(); } catch { }
            if (st.nvr) retry(st.nvr);
        }
    }
}, 10000).unref();

let CH_MAP_CACHE = null, CH_MAP_TS = 0;
async function channelMap() {
    if (CH_MAP_CACHE && Date.now() - CH_MAP_TS < 30000) return CH_MAP_CACHE;
    try {
        const row = await prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } });
        CH_MAP_CACHE = row ? JSON.parse(row.value) : {}; CH_MAP_TS = Date.now();
    } catch { CH_MAP_CACHE = CH_MAP_CACHE || {}; }
    return CH_MAP_CACHE;
}

async function onEvent(nvr, code, gtype, idx, data, origen = "dahua") {
    const ch = idx + 1; // Dahua index 0-based -> canal
    const key = `${nvr.id}:${ch}:${gtype}`;
    const now = Date.now();
    if (lastEmit[key] && now - lastEmit[key] < REPETICION_MS) return;
    lastEmit[key] = now;
    let camId = null, camName = null, camDev = null;
    try {
        const map = await channelMap();
        for (const ip of Object.keys(map)) {
            const e = map[ip];
            if ((e.nvr || e.nvrId) === nvr.id && Number(e.ch) === ch) {
                const cam = await prisma.device.findFirst({ where: { ip }, select: { id: true, name: true, ip: true, brand: true, username: true, password: true, httpPort: true } });
                if (cam) { camId = cam.id; camName = cam.name; camDev = cam; }
                break;
            }
        }
    } catch { }
    const deviceId = camId || nvr.id;
    if (await deps.estaApagado(deviceId).catch(() => false)) return;
    const clase = claseDe(data);
    const detalles = { origen, nvr: nvr.name, nvrId: nvr.id, canal: ch, regla: (data && data.Name) || null, accion: (data && data.Action) || null, sentido: (data && data.Direction) || null };
    // Lo que la analítica vio, para dibujarlo sobre la foto: zona o línea de la regla y el recuadro
    // del objeto. El equipo da las coordenadas de 0 a 8191; se guardan de 0 a 1.
    try {
        const n = (v) => Math.min(1, Math.max(0, Number(v) / 8191));
        const pts = (a) => (Array.isArray(a) && a.length >= 2 && a.length <= 40 ? a.filter((p) => Array.isArray(p) && p.length >= 2).map((p) => [+n(p[0]).toFixed(4), +n(p[1]).toFixed(4)]) : null);
        const o = (data && (data.Object || (Array.isArray(data.Objects) ? data.Objects[0] : null))) || null;
        const bb = o && Array.isArray(o.BoundingBox) && o.BoundingBox.length === 4 ? o.BoundingBox.map((v) => +n(v).toFixed(4)) : null;
        const dibujo = { zona: pts(data && data.DetectRegion), linea: pts(data && data.DetectLine), caja: bb && bb[2] > bb[0] && bb[3] > bb[1] ? bb : null };
        if (dibujo.zona || dibujo.linea || dibujo.caja) detalles.dibujo = dibujo;
    } catch { /* sin dibujo el evento vale igual */ }
    // Sitio desarmado (lib-armado): el evento se guarda con su foto, pero no salta ni avisa ni queda pendiente.
    // El horario es el del CLIENTE de ese equipo si tiene uno propio; si no, el general.
    const cliente = await require("./lib-clientes").clienteDe(prisma, nvr.id, camId).catch(() => null);
    // Y si la CÁMARA tiene lo suyo (apagada, o con horario y calendario propios, 12/12), eso entra en la cuenta: estadoDeEquipo.
    let arm = await require("./lib-armado").estadoDeEquipo(prisma, cliente && cliente.id, camId || deviceId).catch(() => ({ armado: true }));
    if (!arm.armado && SIEMPRE_AVISA.has(gtype)) { detalles.avisoIgual = arm.motivo || "desarmado"; arm = { ...arm, armado: true }; }
    if (!arm.armado) detalles.desarmado = arm.motivo || "desarmado";
    try {
        const det = await prisma.detection.create({ data: { deviceId, type: gtype, eventType: code, label: camId ? clase : (clase || `canal ${ch} sin mapear`), details: JSON.stringify(detalles), timestamp: new Date(),
            ...(arm.armado ? {} : { acknowledged: true, ackKind: "desarmado", ackAt: new Date() }) } });
        // Que el reparto a operadores corra ya (lib-colas-aviso.js), sin esperar la vuelta del vigía. Lo que llegó con el sitio desarmado no espera a nadie.
        if (arm.armado) { try { require("./lib-colas-aviso").llegoEvento(); } catch { } }
        prisma.device.updateMany({ where: { id: { in: [deviceId, nvr.id] } }, data: { lastOnlinePush: new Date() } }).catch(() => { });
        // Silenciado (lib-silencios): el evento entra a la cola y queda pendiente, pero no se impone
        // (ni ventana ni sonido) — 11/12, Mauricio: «si están pausados, el popup no debe saltar».
        const callado = arm.armado ? await require("./lib-silencios").deEvento(prisma, { deviceId, nvrId: nvr.id }).catch(() => null) : null;
        if (global.io && arm.armado) global.io.emit("general_detection", { id: det.id, deviceId: det.deviceId, deviceName: camName || nvr.name, type: gtype, eventType: code, label: clase, timestamp: det.timestamp, source: origen, nvr: nvr.name, channel: ch, ...(callado ? { silenciada: true } : {}) });
        console.log(`[dahua-events] ${gtype} ${code} nvr=${nvr.name} ch=${ch} cam=${camName || "?"}${clase ? " " + clase : ""}${detalles.regla ? " regla=" + detalles.regla : ""}${arm.armado ? "" : " (desarmado: no avisa)"}`);
        const avisar = (foto) => !arm.armado ? Promise.resolve() : deps.notificarPorReglas({
            modulo: "INTRUSION", evento: gtype, deviceId, deviceName: camName || nvr.name, nvrId: nvr.id,
            clase, snapshotPath: foto || null, extra: { detectionId: det.id, eventType: code },
        }).catch(() => { });
        // La foto: del vivo que go2rtc ya tiene (1-2 s); si no, del grabador por canal; la cámara
        // directa (IP privada detrás del NVR) queda como último recurso.
        // Si ninguna de las dos llega al grabador, la foto sale de su grabación por el canal de registro.
        // Antes de cada intento se mira si ya llegó la foto que manda el propio grabador (recibirFoto):
        // esa es la del instante del evento y no se pisa con una sacada después.
        // Disuasión automática: con el sitio armado y la regla prendida, el altavoz de esa cámara suena solo.
        if (camId && arm.armado) disuadirSolo(prisma, { camId, clase, detId: det.id }).then((t) => { if (t) console.log(`[dahua-events] disuasión del evento de ch=${ch}: ${t}`); }).catch(() => { });
        // El entorno: un cuadro de cada cámara vecina (visual track) en este mismo instante, sin esperar a la foto.
        if (camId) capturarEntorno(det.id, det.timestamp, camId).then((n) => { if (n) console.log(`[dahua-events] entorno del evento de ch=${ch}: ${n} cámara(s) vecina(s)`); }).catch(() => { });
        recientes.push({ id: det.id, nvrId: nvr.id, ch, gtype, t: Date.now() }); if (recientes.length > 200) recientes.shift();
        const nativa = (p) => p || (fotosNativas.has(det.id) ? fotosNativas.get(det.id) : null);
        captureViaGo2rtc(camId, det.id)
            // Un equipo Hikvision por ISUP (7/12): la foto se le pide por su propio túnel, en el momento.
            .then((p) => nativa(p) || (origen === "hikvision" ? captureViaIsup(nvr, ch, det.id) : null))
            .then((p) => (origen === "hikvision" && !p ? Promise.reject(new Error("sin foto")) : p))
            // Por su dirección sólo si esa dirección está contestando: con el grabador entrando sólo por
            // P2P (2/12, el nombre del sitio dejó de resolver) cada foto esperaba ahí en vano.
            .then((p) => nativa(p) || (direccionViva(nvr.id) ? captureViaNvr(nvr, ch, det.id) : null))
            .then((p) => nativa(p) || captureViaRegistro(nvr, ch, det.id, det.timestamp.getTime()))
            .then((p) => nativa(p) || (camDev ? captureForDevice(camDev, det.id) : null))
            .then((p) => nativa(p))
            .then((p) => { if (p && global.io) global.io.emit("detection_snapshot", { id: det.id, snapshotPath: p }); avisar(p); if (p) mejorarFoto(nvr, ch, det); else fotoTardia(nvr, ch, det); return p; })
            .catch(() => { avisar(null); return null; })
            // La ficha del evento va al almacén, al lado de su foto (o sola, si no hubo foto).
            .then((p) => guardarFichaEvento({
                id: det.id, timestamp: det.timestamp, tipo: gtype, evento: code, clase,
                camara: camName || null, deviceId: camId || null, grabador: nvr.name, grabadorId: nvr.id, canal: ch,
                regla: detalles.regla, accion: detalles.accion, sentido: detalles.sentido, foto: p || null,
            }));
    } catch (e) { console.error("[dahua-events] create:", e.message); }
}

const retryTimers = {};
function retry(nvr) {
    if (retryTimers[nvr.id]) return;
    const st = estado[nvr.id];
    const espera = st ? st.espera : REINTENTO_MIN_MS;
    if (st) st.espera = Math.min(REINTENTO_MAX_MS, espera * 2);
    retryTimers[nvr.id] = setTimeout(async () => {
        retryTimers[nvr.id] = null;
        // Se vuelve a leer la ficha: pudo cambiar la clave, el puerto o el dominio mientras estaba caído.
        let actual = nvr;
        try { actual = (await prisma.device.findUnique({ where: { id: nvr.id }, select: SELECCION })) || null; } catch { actual = nvr; }
        if (!actual) { console.log(`[dahua-events] ${nvr.name} ya no existe: se deja de escuchar`); delete estado[nvr.id]; return; }
        if (estado[nvr.id]) estado[nvr.id].nvr = actual;
        attach(actual);
    }, espera);
}

const SELECCION = { id: true, ip: true, name: true, username: true, password: true, httpPort: true, brand: true };

/** El almacén de los eventos: que tenga su regla de días y no pase su tope (lib-retencion-intrusion). */
async function cuidarAlmacen() {
    try {
        const r = await retencion.cuidarAlmacen(prisma);
        for (const x of r.dicho) console.log(`[dahua-events] almacén: ${x}`);
        console.log(`[dahua-events] almacén «${r.bucket}»: ${r.objetos} archivos, ${(r.bytes / 1e6).toFixed(1)} MB · se guarda ${r.dias} días, tope ${r.topeGb} GB`);
    } catch (e) { console.log("[dahua-events] almacén: no se pudo revisar la retención:", e && e.message); }
}
let almacenCuidado = false;

async function start(d) {
    if (d) deps = { ...deps, ...d };
    if (!almacenCuidado) { almacenCuidado = true; setTimeout(cuidarAlmacen, 30_000).unref(); setInterval(cuidarAlmacen, 6 * 3600_000).unref(); }
    try {
        const nvrs = await prisma.device.findMany({ where: { deviceType: "NVR", brand: "DAHUA" }, select: SELECCION });
        if (!nvrs.length) { console.log("[dahua-events] sin NVR Dahua"); return; }
        for (const n of nvrs) {
            // Un grabador P2P no tiene dirección a la que ir: llama él (dahua-registro.js) y sus eventos entran por ahí.
            if (String(n.ip || "").startsWith("p2p:")) { console.log(`[dahua-events] ${n.name}: es P2P, no se lo va a buscar`); continue; } console.log(`[dahua-events] iniciando ${n.ip}`); attach(n); }
    } catch (e) { console.error("[dahua-events] start:", e.message); setTimeout(() => start(), 10000); }
}

/** Para el panel de salud: si cada grabador está escuchando y cuándo llegó lo último. */
function estadoDeEscucha() {
    const ahora = Date.now();
    return Object.keys(estado).map((id) => {
        const st = estado[id];
        // «Escuchando» es conectado Y con latido reciente: una conexión abierta y muda no cuenta.
        const escuchando = !!st.conectado && ahora - st.ultimo <= SILENCIO_MAX_MS;
        return {
            id, nombre: (st.nvr && st.nvr.name) || null, escuchando,
            ultimoLatido: st.ultimo ? new Date(st.ultimo).toISOString() : null,
            desde: st.conectado && st.desde ? new Date(st.desde).toISOString() : null,
            ultimoEvento: st.ultimoEvento ? new Date(st.ultimoEvento).toISOString() : null,
            eventos: st.eventos, cortes: st.cortes, motivo: escuchando ? null : (st.motivo || "sin conexión"),
        };
    });
}

/**
 * Un evento que llegó por el canal del registro automático (dahua-registro.js) en vez de por la
 * escucha HTTP. Sigue el mismo camino: si las dos vías traen el mismo evento, la repetición por
 * canal y tipo (REPETICION_MS) deja una sola detección.
 */
/** Las últimas detecciones, para ponerle a cada una la foto que el grabador manda unos segundos después. */
const recientes = [];
/**
 * La foto del evento, en la calidad de la cámara (1/12, Mauricio: «la foto del evento Dahua parece
 * de mala calidad»). La primera sale del subflujo que ya está abierto: llega en un segundo pero es
 * chica (704×576). Unos segundos después, cuando el grabador ya guardó ese instante, se saca el
 * cuadro de su grabación por el canal de registro —el flujo principal, en el instante del evento— y
 * reemplaza a la primera. Si el grabador mandó su propia foto, esa manda y no se toca.
 */
/** ¿La dirección propia del grabador está contestando? (La escucha directa conectada y con latido.) */
function direccionViva(nvrId) {
    const st = estado[nvrId];
    return !!st && !!st.conectado && Date.now() - st.ultimo <= SILENCIO_MAX_MS;
}

/*
 * Un evento que quedó SIN foto (2/12, SST: el canal 11, 24 de 37 en tres horas). En las cámaras con
 * mal enlace al grabador la grabación llega tarde: a los 16 s que se esperan en el momento todavía
 * «no llega a ese instante». Se vuelve a buscar el cuadro del instante más tarde, sin tener a nadie
 * esperando: a los 45 s y a los 2 minutos y medio. Si entretanto llegó la foto del grabador, no se toca.
 */
function fotoTardia(nvr, ch, det) {
    if (String(nvr.brand || "").toUpperCase() === "HIKVISION") return fotoDeGrabacionIsup(nvr, ch, det, [15_000, 60_000], false);
    for (const espera of [45_000, 150_000]) setTimeout(async () => {
        try {
            if (fotosNativas.has(det.id)) return;
            const ya = await prisma.detection.findUnique({ where: { id: det.id }, select: { snapshotPath: true } }).catch(() => null);
            if (!ya || ya.snapshotPath) return;
            const p = await captureViaRegistro(nvr, ch, det.id, det.timestamp.getTime());
            if (!p) return;
            console.log(`[dahua-events] foto tardía del evento de ch=${ch} (a los ${Math.round(espera / 1000)} s)`);
            if (global.io) global.io.emit("detection_snapshot", { id: det.id, snapshotPath: p });
        } catch { /* queda sin foto */ }
    }, espera).unref();
}

/*
 * Un equipo Hikvision por ISUP (8/12): la primera foto sale del vivo y llega uno o dos segundos tarde. Cuando la
 * grabación ya tiene ese instante se la cambia por el cuadro exacto. `mejora`: ya había foto (se cambia) o no había (se pone).
 */
function fotoDeGrabacionIsup(nvr, ch, det, esperas, mejora) {
    let hecho = false;
    for (const espera of esperas) setTimeout(async () => {
        try {
            if (hecho) return;
            if (!mejora) { const ya = await prisma.detection.findUnique({ where: { id: det.id }, select: { snapshotPath: true } }).catch(() => null); if (!ya || ya.snapshotPath) return; }
            const p = await captureViaIsup(nvr, ch, det.id, det.timestamp.getTime(), "-hd");
            if (!p) return;
            hecho = true;
            if (global.io) global.io.emit("detection_snapshot", { id: det.id, snapshotPath: p });
        } catch { /* queda la foto que había */ }
    }, espera).unref();
}

function mejorarFoto(nvr, ch, det) {
    if (String(nvr.brand || "").toUpperCase() === "HIKVISION") return fotoDeGrabacionIsup(nvr, ch, det, [12_000, 40_000], true);
    setTimeout(async () => {
        try {
            if (fotosNativas.has(det.id)) return;
            const p = await captureViaRegistro(nvr, ch, det.id, det.timestamp.getTime(), "-hd");
            if (!p) return;
            if (fotosNativas.has(det.id)) { await prisma.detection.update({ where: { id: det.id }, data: { snapshotPath: fotosNativas.get(det.id) } }).catch(() => { }); return; }
            if (global.io) global.io.emit("detection_snapshot", { id: det.id, snapshotPath: p });
        } catch { /* queda la primera foto */ }
    }, 7000).unref();
}

const fotosNativas = new Map(); // id de detección → ruta de la foto que mandó el grabador
let fotosRecibidas = 0;
/**
 * La foto que el propio grabador sube con el evento (dahua-registro.js la recibe por HTTP). Es la
 * del instante del evento, sacada por el equipo: pasa a ser LA foto de esa detección, aunque ya
 * tuviera una tomada del vivo. Si la detección todavía no existe (la foto llegó antes), se espera.
 */
async function recibirFoto({ nvrId, canal, code }, jpg) {
    const gtype = CODE_MAP[code]; const ch = Number(canal) + 1;
    if (!nvrId || !gtype || !(ch > 0)) return false;
    for (let i = 0; i < 6; i++) {
        const d = [...recientes].reverse().find((r) => r.nvrId === nvrId && r.ch === ch && r.gtype === gtype && Date.now() - r.t < 60_000 && !fotosNativas.has(r.id));
        if (d) {
            const p = await guardarFotoDe(d.id, jpg); if (!p) return false;
            fotosNativas.set(d.id, p); if (fotosNativas.size > 400) fotosNativas.delete(fotosNativas.keys().next().value);
            // Queda dicho en la detección: sólo sobre ESTA foto (la del instante) el recuadro del objeto cae donde corresponde.
            try { const f = await prisma.detection.findUnique({ where: { id: d.id }, select: { details: true } }); const j = f && f.details ? JSON.parse(f.details) : {}; j.fotoNativa = true; await prisma.detection.update({ where: { id: d.id }, data: { details: JSON.stringify(j) } }); } catch { /* sin la marca no se dibuja el recuadro */ }
            fotosRecibidas++;
            if (global.io) global.io.emit("detection_snapshot", { id: d.id, snapshotPath: p, origen: "grabador" });
            console.log(`[dahua-events] foto del grabador para el evento de ch=${ch} (${gtype}) · ${jpg.length} B`);
            return true;
        }
        await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
}
const porRegistro = {}; // por NVR: { eventos, ultimo }
async function recibirDeRegistro({ nvrId, code, action, index, data, origen }) {
    if (!nvrId || action === "Stop") return false;
    const gtype = CODE_MAP[code]; if (!gtype) return false;
    let nvr = estado[nvrId] && estado[nvrId].nvr;
    if (!nvr) { try { nvr = await prisma.device.findUnique({ where: { id: nvrId }, select: SELECCION }); } catch { nvr = null; } }
    if (!nvr) return false;
    const c = porRegistro[nvrId] = porRegistro[nvrId] || { eventos: 0, ultimo: null };
    c.eventos++; c.ultimo = Date.now();
    await onEvent(nvr, code, gtype, parseInt(index, 10) || 0, data || null, origen === "hikvision" ? "hikvision" : "dahua");
    return true;
}

module.exports = { start, estadoDeEscucha, recibirDeRegistro, recibirFoto };
