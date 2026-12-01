/**
 * Registro automático de Dahua: el grabador llama al centro, no al revés (SST, 1/12).
 *
 * Un grabador con «Registro automático» abre él una conexión hacia este puerto y se presenta con
 * un ID. Sobre ESA conexión —la abrió el equipo, así que en el sitio no hay puerto que abrir ni
 * VPN— se entra con su usuario (DVRIP) y se le habla en el mismo JSON-RPC que usa por HTTP:
 * suscripción a eventos, lectura y escritura de configuración.
 *
 * Qué hace hoy: mantiene el canal de cada grabador conocido, recibe sus eventos de perímetro y se
 * los pasa a dahua-events.js (el mismo camino que la escucha por HTTP: una detección, no dos), y
 * deja un control local para mandar llamadas por el canal. También atiende, en el mismo puerto, lo
 * que el grabador sube por HTTP (foto y evento), que por ahora sólo se guarda para estudiarlo.
 * Qué NO hace: video. El vivo y la grabación siguen yendo por RTSP/HTTP al sitio.
 *
 * Ajuste DAHUA_REGISTRO: { activo, puerto, equipos: { <id del grabador en OmniAccess>: <ID de registro> } }.
 * Se relee solo: cambiar el puerto desde Ajustes → Drivers → Dahua no pide reiniciar nada.
 */
try { require("dotenv").config({ quiet: true }); } catch { /* sin dotenv se usa el entorno */ }
const net = require("net");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PrismaClient } = require("@prisma/client");
const prisma = require("./lib-cifrado-datos").enPrisma(new PrismaClient());

const CLAVE = "DAHUA_REGISTRO";
const PUERTO_DEFECTO = 7000;
const CONTROL = Number(process.env.DAHUA_REGISTRO_CONTROL) || 8557;
const WEBHOOKS = `http://127.0.0.1:${process.env.WEBHOOK_PORT || 10000}`;
/** Los mismos eventos que escucha dahua-events.js. */
const CODIGOS = ["CrossLineDetection", "CrossRegionDetection", "IntrusionDetection", "CrossFenceDetection"];
const LATIDO_MS = 20_000, SILENCIO_MAX_MS = 70_000, PRESENTACION_MS = 12_000;
const DIR_SUBIDAS = path.join(__dirname, "data", "dahua-subidas"), SUBIDAS_MAX = 60;

const dice = (t) => console.log(`[dahua-registro] ${t}`);
const md5 = (s) => crypto.createHash("md5").update(s);
const MD5 = (s) => md5(s).digest("hex").toUpperCase();
/** El resumen viejo de Dahua (8 letras): el equipo lo sigue pidiendo pegado al nuevo. */
const gen1 = (p) => { const m = md5(p).digest(); let o = ""; for (let i = 0; i < 16; i += 2) { let j = (m[i] + m[i + 1]) % 62; j += j < 10 ? 48 : j < 36 ? 55 : 61; o += String.fromCharCode(j); } return o; };
const cabecera = (hex8, largo, cola8) => { const h = Buffer.alloc(32); Buffer.from(hex8, "hex").copy(h, 0); h.writeUInt32LE(largo, 4); Buffer.from(cola8, "hex").copy(h, 24); return h; };

let ajuste = { activo: false, puerto: PUERTO_DEFECTO, equipos: {} };
let servidor = null, puertoAbierto = null, errorPuerto = null;
/** Por grabador: el canal vivo y sus cuentas. */
const canales = new Map();
/** IDs que se presentaron y no son de ningún grabador cargado: se muestran para poder asignarlos. */
const desconocidos = new Map();
/** Un inicio de sesión rechazado no se repite con la misma clave: el equipo bloquea al usuario. */
const frenos = new Map();
const subidas = { total: 0, ultima: null };
/** Por grabador, aunque hoy no esté conectado: cuándo fue su último contacto y cuántas veces se cortó. */
const historial = new Map();
const anotarContacto = (deviceId, cortes = 0) => { const h = historial.get(deviceId) || { ultimo: null, cortes: 0 }; h.ultimo = Date.now(); h.cortes += cortes; historial.set(deviceId, h); };
/**
 * El puerto está abierto a internet. Quien manda basura (no se presenta como grabador, o sube por
 * HTTP sin ser la IP de un grabador conectado) suma faltas; pasadas FALTAS_MAX en VENTANA_MS, esa
 * IP queda afuera BLOQUEO_MS. Un grabador sin asignar NO suma: tiene que poder verse para darlo de alta.
 */
const FALTAS_MAX = 12, VENTANA_MS = 10 * 60_000, BLOQUEO_MS = 30 * 60_000, CONEXIONES_MAX_IP = 150, CONEXIONES_MAX = 2000;
const faltas = new Map();   // ip → { n, desde, hasta }
const abiertas = new Map(); // ip → conexiones vivas
let rechazadas = 0;
function falta(ip, porque) {
    const ahora = Date.now(); let f = faltas.get(ip);
    if (!f || ahora - f.desde > VENTANA_MS) f = { n: 0, desde: ahora, hasta: 0 };
    f.n++;
    if (f.n >= FALTAS_MAX && !f.hasta) { f.hasta = ahora + BLOQUEO_MS; dice(`${ip}: bloqueada 30 min (${porque})`); }
    faltas.set(ip, f);
    if (faltas.size > 5000) for (const [k, v] of faltas) if (ahora - v.desde > VENTANA_MS && v.hasta < ahora) faltas.delete(k);
}
const bloqueada = (ip) => { const f = faltas.get(ip); return !!f && f.hasta > Date.now(); };
const esDeUnGrabador = (ip) => { for (const c of canales.values()) if (c.ip === ip && c.desde && !c.s.destroyed) return true; return false; };

async function leerAjuste() {
    try {
        const fila = await prisma.setting.findUnique({ where: { key: CLAVE } });
        const j = fila ? JSON.parse(fila.value) : {};
        const puerto = Number(j.puerto);
        ajuste = { activo: !!j.activo, puerto: puerto >= 1024 && puerto <= 65535 ? puerto : PUERTO_DEFECTO, equipos: j.equipos && typeof j.equipos === "object" ? j.equipos : {} };
    } catch (e) { dice(`no se pudo leer el ajuste: ${e.message}`); }
}

function cerrarTodo() {
    for (const c of canales.values()) { try { c.s.destroy(); } catch { } }
    canales.clear();
    if (servidor) { try { servidor.close(); } catch { } servidor = null; }
    puertoAbierto = null;
}

async function acomodar() {
    await leerAjuste();
    if (!ajuste.activo) { if (servidor) { dice("apagado desde Ajustes"); cerrarTodo(); } errorPuerto = null; return; }
    if (servidor && puertoAbierto === ajuste.puerto) return;
    if (servidor) { dice(`el puerto cambió a ${ajuste.puerto}`); cerrarTodo(); }
    const s = net.createServer(alConectar);
    s.on("error", (e) => { errorPuerto = e.code === "EADDRINUSE" ? `El puerto ${ajuste.puerto} ya lo usa otro programa.` : e.message; dice(`no se pudo abrir el puerto ${ajuste.puerto}: ${e.message}`); if (servidor === s) { servidor = null; puertoAbierto = null; } });
    s.listen(ajuste.puerto, "0.0.0.0", () => { puertoAbierto = ajuste.puerto; errorPuerto = null; dice(`escuchando en el puerto ${ajuste.puerto}`); });
    servidor = s;
}

/** A qué grabador de OmniAccess corresponde un ID de registro. */
function grabadorDe(idRegistro) {
    for (const [deviceId, id] of Object.entries(ajuste.equipos)) if (String(id).trim() === idRegistro) return deviceId;
    return null;
}

function alConectar(s) {
    const ip = String(s.remoteAddress || "").replace(/^::ffff:/, "");
    const de = `${ip}:${s.remotePort}`;
    let totalAbiertas = 0; for (const n of abiertas.values()) totalAbiertas += n;
    if (bloqueada(ip) || (abiertas.get(ip) || 0) >= CONEXIONES_MAX_IP || totalAbiertas >= CONEXIONES_MAX) { rechazadas++; s.destroy(); return; }
    abiertas.set(ip, (abiertas.get(ip) || 0) + 1);
    s.once("close", () => { const n = (abiertas.get(ip) || 1) - 1; if (n > 0) abiertas.set(ip, n); else abiertas.delete(ip); });
    let buf = Buffer.alloc(0), modo = null, paso = "espera", sesion = 0, sec = 0, canal = null, cred = null;
    const espera = new Map();
    let subDe = null; const sub = { s, alOtro: null, usada: false };
    s.setNoDelay(true);
    // Quien no se presenta enseguida no es un grabador: se corta.
    const presentacion = setTimeout(() => { if (paso === "espera" && modo !== "web") { falta(ip, "no se presentó"); s.destroy(); } }, PRESENTACION_MS);
    presentacion.unref();

    const llamar = (method, params, object) => new Promise((ok) => {
        if (s.destroyed) return ok({ result: false, error: { message: "sin canal" } });
        const id = ++sec; const cuerpo = { method, params: params ?? null, id, session: sesion, ...(object != null ? { object } : {}) };
        const p = Buffer.from(JSON.stringify(cuerpo) + "\n\0"); const h = Buffer.alloc(32);
        h[0] = 0xf6; h.writeUInt32LE(p.length, 4); h.writeUInt32LE(id, 8); h.writeUInt32LE(p.length, 16); h.writeUInt32LE(sesion >>> 0, 24);
        const t = setTimeout(() => { espera.delete(id); ok({ result: false, error: { message: "el equipo no contestó en 15 s" } }); }, 15_000);
        espera.set(id, (j) => { clearTimeout(t); ok(j); });
        s.write(Buffer.concat([h, p]));
    });

    async function suscribir() {
        const r = await llamar("eventManager.attach", { codes: CODIGOS });
        if (canal) canal.suscrito = !!r.result;
        if (!r.result) dice(`${canal ? canal.nombre : de}: no aceptó la suscripción a eventos`);
    }
    /**
     * La suscripción a las FOTOS de los eventos (el servicio de capturas del equipo). Va en el código
     * y se pide en cada conexión: hecha a mano se perdía con cada reinicio (1/12). Lo que mande
     * llega como aviso con la imagen pegada (alAviso).
     */
    async function suscribirFotos() {
        const o = await llamar("snapManager.factory.instance", { channel: 0 });
        if (!o || !o.result) { if (canal) canal.fotos = false; return; }
        const r = await llamar("snapManager.attachFileProc", { proc: 1, filter: { Events: ["*"] }, format: "jpeg" }, o.result);
        if (canal) { canal.fotos = !!r.result; if (r.result && !canal.fotosDicho) { canal.fotosDicho = true; dice(`${canal.nombre}: suscripto a las fotos de los eventos`); } }
    }

    async function alRegistro(idRegistro) {
        const deviceId = grabadorDe(idRegistro);
        if (!deviceId) {
            if (!/^[A-Za-z0-9_.-]{1,48}$/.test(idRegistro)) { falta(ip, "ID de registro inválido"); s.destroy(); return; }
            desconocidos.set(idRegistro, { id: idRegistro, ip, visto: Date.now() });
            if (desconocidos.size > 30) desconocidos.delete(desconocidos.keys().next().value);
            paso = "quieto"; setTimeout(() => s.destroy(), 2000).unref(); return;
        }
        // Tras entrar, el grabador abre varias conexiones más: con el canal ya vivo no se usan.
        const previo = canales.get(deviceId);
        // Esas conexiones de más son las que el equipo ofrece para el video: quedan anotadas en el
        // canal principal (ociosas) para atarles un flujo cuando haga falta.
        if (previo && !previo.s.destroyed) {
            paso = "quieto"; subDe = previo; s.setKeepAlive(true, 30_000);
            (previo.ociosas = previo.ociosas || []).push(sub);
            s.once("close", () => { previo.ociosas = (previo.ociosas || []).filter((x) => x !== sub); });
            return;
        }
        const n = await prisma.device.findUnique({ where: { id: deviceId }, select: { id: true, name: true, username: true, password: true } }).catch(() => null);
        if (!n) { paso = "quieto"; return; }
        cred = { u: n.username || "admin", p: n.password || "" };
        const huella = MD5(`${cred.u}:${cred.p}`);
        if (frenos.get(deviceId) === huella) { paso = "quieto"; return; }
        canal = { s, llamar, deviceId, nombre: n.name, idRegistro, ip, desde: null, ultimo: Date.now(), eventos: 0, ultimoEvento: null, suscrito: false, huella, entrando: true };
        canales.set(deviceId, canal);
        paso = "desafio"; s.write(cabecera("a0010000", 0, "050201010000a1aa"));
    }

    function alPaquete(tipo, h, cuerpo) {
        if (canal) canal.ultimo = Date.now();
        if (subDe) { if (tipo !== 0xb4 && sub.alOtro) sub.alOtro(tipo, h, cuerpo); return; }
        if (tipo === 0xb4) { if (paso === "espera") { clearTimeout(presentacion); paso = "registro"; alRegistro(cuerpo.toString("latin1").replace(/\0+$/, "").trim()).catch((e) => dice(`registro: ${e.message}`)); } return; }
        if (tipo === 0xb0 && paso === "desafio") {
            const t = cuerpo.toString("latin1"); const realm = (t.match(/Realm:([^\r\n]*)/) || [])[1], random = (t.match(/Random:([^\r\n]*)/) || [])[1];
            if (!realm || !random) { dice(`${canal.nombre}: el equipo no mandó el desafío (firmware sin este inicio de sesión)`); s.destroy(); return; }
            const datos = Buffer.from(`${cred.u}&&${MD5(`${cred.u}:${random}:${MD5(`${cred.u}:${realm}:${cred.p}`)}`)}${gen1(cred.p)}`, "latin1");
            paso = "entrada"; s.write(Buffer.concat([cabecera("a0050000", datos.length, "050200080000a1aa"), datos])); return;
        }
        if (tipo === 0xb0 && paso === "entrada") {
            if (h[8] !== 0) { frenos.set(canal.deviceId, canal.huella); dice(`${canal.nombre}: rechazó el usuario o la clave. No se reintenta hasta que cambien en su ficha.`); canal.rechazo = true; s.destroy(); return; }
            sesion = h.readUInt32LE(16); paso = "vivo"; canal.sesion = sesion >>> 0; canal.entrando = false; canal.desde = Date.now(); frenos.delete(canal.deviceId);
            dice(`${canal.nombre}: canal abierto desde ${canal.ip} (ID ${canal.idRegistro})`);
            suscribir().catch(() => { });
            suscribirFotos().catch(() => { });
            const latido = setInterval(() => {
                if (s.destroyed) return clearInterval(latido);
                if (Date.now() - canal.ultimo > SILENCIO_MAX_MS) { dice(`${canal.nombre}: sin respuesta, se corta para que reconecte`); return s.destroy(); }
                llamar("global.keepAlive", { timeout: 60 });
                anotarContacto(canal.deviceId);
                // La suscripción que no entró se vuelve a pedir; y el último contacto queda en la ficha del equipo.
                if (!canal.suscrito) suscribir().catch(() => { });
                if (!canal.fotos) suscribirFotos().catch(() => { });
                if (!canal.guardado || Date.now() - canal.guardado > 60_000) { canal.guardado = Date.now(); prisma.device.updateMany({ where: { id: canal.deviceId }, data: { lastOnlinePush: new Date() } }).catch(() => { }); }
            }, LATIDO_MS);
            latido.unref();
            return;
        }
        if (tipo !== 0xf6 && paso === "vivo" && canal.alOtro) { canal.alOtro(tipo, h, cuerpo); return; }
        if (tipo === 0xf6) {
            // La trama puede traer, después del JSON, datos binarios (la lectura de un archivo): van aparte, en base64.
            const largoJson = h.readUInt32LE(16); const hayBin = largoJson > 0 && largoJson < cuerpo.length;
            let j = null; try { j = JSON.parse((hayBin ? cuerpo.subarray(0, largoJson) : cuerpo).toString("utf8").replace(/[\n\0]+$/, "")); } catch { return; }
            if (hayBin) j.binario = cuerpo.subarray(largoJson).toString("base64");
            if (j.method === "client.notifyEventStream") { for (const e of (j.params && j.params.eventList) || []) alEvento(canal, e); return; }
            const f = j.id != null && !j.method ? espera.get(j.id) : null; if (f) { espera.delete(j.id); f(j); return; }
            if (j.method) alAviso(canal, j);
        }
    }

    s.on("data", (d) => {
        buf = buf.length ? Buffer.concat([buf, d]) : d;
        if (modo === null && buf.length >= 5) modo = /^(POST|PUT|GET) /.test(buf.subarray(0, 5).toString("latin1")) ? "web" : "dvrip";
        if (modo === "web") { clearTimeout(presentacion); return alWeb(); }
        while (buf.length >= 32) {
            const largo = buf.readUInt32LE(4);
            if (largo > 16e6 || (paso === "espera" && buf[0] !== 0xb4)) { falta(ip, "no habla el protocolo del grabador"); s.destroy(); return; }
            if (buf.length < 32 + largo) break;
            const h = Buffer.from(buf.subarray(0, 32)), cuerpo = Buffer.from(buf.subarray(32, 32 + largo)); buf = buf.subarray(32 + largo);
            try { alPaquete(h[0], h, cuerpo); } catch (e) { dice(`paquete: ${e.message}`); }
        }
        if (buf.length > 32e6) s.destroy();
    });

    /** Lo que el grabador sube por HTTP (foto/evento): se guarda lo último para estudiarlo. */
    function alWeb() {
        for (;;) {
            const fin = buf.indexOf("\r\n\r\n"); if (fin < 0) { if (buf.length > 65536) s.destroy(); return; }
            const cabeza = buf.subarray(0, fin).toString("latin1"); const largo = +((cabeza.match(/content-length:\s*(\d+)/i) || [])[1] || 0);
            if (largo > 16e6) { s.destroy(); return; }
            if (buf.length < fin + 4 + largo) return;
            const cuerpo = buf.subarray(fin + 4, fin + 4 + largo); buf = buf.subarray(fin + 4 + largo);
            const linea = cabeza.split("\r\n")[0];
            // Sólo sube quien ya tiene su canal abierto: si no, cualquiera llenaría el disco.
            if (!esDeUnGrabador(ip)) { falta(ip, "subida HTTP de una IP que no es de un grabador"); s.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); return; }
            if (/^(POST|PUT) /.test(linea)) { guardarSubida(linea, cabeza, cuerpo, ip); pasarFoto(cuerpo, ip); }
            s.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nOK");
            if (!buf.length) return;
        }
    }

    s.on("close", () => {
        clearTimeout(presentacion);
        for (const f of espera.values()) f({ result: false, error: { message: "se cortó el canal" } });
        if (canal && canales.get(canal.deviceId) === canal) { canales.delete(canal.deviceId); if (canal.desde) { anotarContacto(canal.deviceId, 1); dice(`${canal.nombre}: se cortó el canal`); } }
    });
    s.on("error", () => { });
}

/** Un evento del grabador va por el mismo camino que los de la escucha por HTTP (dahua-events.js). */
function alEvento(canal, e) {
    if (!canal || !e || !CODIGOS.includes(e.Code)) return;
    if (e.Action === "Stop") return;
    canal.eventos++; canal.ultimoEvento = Date.now();
    const cuerpo = JSON.stringify({ nvrId: canal.deviceId, code: e.Code, action: e.Action, index: e.Index, data: e.Data || null });
    const r = http.request(`${WEBHOOKS}/internal/dahua-evento`, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(cuerpo) }, timeout: 8000 }, (x) => x.resume());
    r.on("error", (err) => dice(`no se pudo pasar el evento a webhooks: ${err.message}`)); r.on("timeout", () => r.destroy());
    r.end(cuerpo);
}

/** Lo que el equipo manda por su cuenta y no es un evento de la suscripción (p. ej. la foto del evento). Se anota para estudiarlo. */
const avisos = [];
function alAviso(canal, j) {
    const bin = j.binario ? Buffer.from(j.binario, "base64") : null;
    const a = { al: new Date().toISOString(), equipo: canal && canal.nombre, metodo: j.method, params: JSON.stringify(j.params || null).slice(0, 1500), bytes: bin ? bin.length : 0, archivo: null };
    if (bin && bin.length > 500) {
        try { fs.mkdirSync(DIR_SUBIDAS, { recursive: true }); const jpg = bin.indexOf(Buffer.from([0xff, 0xd8, 0xff])); a.archivo = `aviso-${Date.now()}.${jpg >= 0 ? "jpg" : "bin"}`; fs.writeFileSync(path.join(DIR_SUBIDAS, a.archivo), jpg > 0 ? bin.subarray(jpg) : bin); } catch { }
    }
    avisos.push(a); if (avisos.length > 60) avisos.shift();
}

/**
 * La subida con foto: una parte con el JSON del evento (canal y código) y otra con el JPEG. Se le
 * pasa a webhooks para que sea la foto de esa detección.
 */
function pasarFoto(cuerpo, ip) {
    const ini = cuerpo.indexOf(Buffer.from([0xff, 0xd8, 0xff])); if (ini < 0) return;
    const fin = cuerpo.lastIndexOf(Buffer.from([0xff, 0xd9])); if (fin <= ini) return;
    const texto = cuerpo.subarray(0, ini).toString("utf8"); const a = texto.indexOf("{"), b = texto.lastIndexOf("}");
    let j = null; try { j = JSON.parse(texto.slice(a, b + 1)); } catch { return; }
    const ev = (j.Events && j.Events[0]) || {}; const code = ev.Code || (ev.Data && ev.Data.Code);
    let deviceId = null; for (const c of canales.values()) if (c.ip === ip && c.desde && !c.s.destroyed) { deviceId = c.deviceId; break; }
    if (!deviceId || j.Channel == null || !code) return;
    subidas.fotos = (subidas.fotos || 0) + 1;
    const jpg = cuerpo.subarray(ini, fin + 2);
    const r = http.request(`${WEBHOOKS}/internal/dahua-foto?nvrId=${encodeURIComponent(deviceId)}&canal=${Number(j.Channel)}&code=${encodeURIComponent(code)}`, { method: "POST", headers: { "Content-Type": "image/jpeg", "Content-Length": jpg.length }, timeout: 15000 }, (x) => x.resume());
    r.on("error", (e) => dice(`no se pudo pasar la foto a webhooks: ${e.message}`)); r.on("timeout", () => r.destroy());
    r.end(jpg);
}

function guardarSubida(linea, cabeza, cuerpo, ip) {
    subidas.total++; subidas.ultima = { al: new Date().toISOString(), linea, bytes: cuerpo.length, ip };
    try {
        fs.mkdirSync(DIR_SUBIDAS, { recursive: true });
        const base = path.join(DIR_SUBIDAS, String(Date.now()));
        fs.writeFileSync(base + ".txt", cabeza); fs.writeFileSync(base + ".bin", cuerpo);
        const viejos = fs.readdirSync(DIR_SUBIDAS).sort(); for (const f of viejos.slice(0, Math.max(0, viejos.length - SUBIDAS_MAX * 2))) fs.unlinkSync(path.join(DIR_SUBIDAS, f));
    } catch (e) { dice(`no se pudo guardar la subida: ${e.message}`); }
    dice(`subida HTTP de ${ip}: ${linea} (${cuerpo.length} B)`);
}

/**
 * Leer la grabación del grabador POR EL CANAL (1/12): el equipo deja buscar sus archivos y leerlos
 * de a tramos por el mismo JSON-RPC. Con eso hay foto del evento —y, más adelante, clip y
 * reproducción— sin llegar al grabador. Medido en el NVR5464-EI: tramos de hasta ~32 KB, unos
 * 15 ms cada uno (≈2 MB/s), más que el flujo principal.
 */
const TRAMO = 32000;
const pad = (n) => String(n).padStart(2, "0");
/** La hora local del EQUIPO para un instante nuestro: sus archivos se buscan en su hora. */
async function horaDelEquipo(c, instanteMs) {
    if (!c.desfase || Date.now() - c.desfase.al > 10 * 60_000) {
        const r = await c.llamar("global.getCurrentTime");
        const t = r && r.params && r.params.time; if (!t) throw new Error("el equipo no dio su hora");
        c.desfase = { ms: Date.parse(t.replace(" ", "T") + "Z") - Date.now(), al: Date.now() };
    }
    const d = new Date(instanteMs + c.desfase.ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
async function leerGrabacion(c, canal, instanteMs, bytesMax) {
    const cuando = await horaDelEquipo(c, instanteMs);
    const b = await c.llamar("mediaFileFind.factory.create"); const buscador = b && b.result; if (!buscador) throw new Error("el equipo no deja buscar grabaciones");
    let infos = [];
    try {
        await c.llamar("mediaFileFind.findFile", { condition: { Channel: canal - 1, StartTime: await horaDelEquipo(c, instanteMs - 90_000), EndTime: await horaDelEquipo(c, instanteMs + 90_000), Types: ["dav"], Flags: ["*"], Events: ["*"] } }, buscador);
        const r = await c.llamar("mediaFileFind.findNextFile", { count: 8 }, buscador); infos = (r.params && r.params.infos) || [];
    } finally { c.llamar("mediaFileFind.destroy", null, buscador); }
    const cubre = infos.filter((i) => i.FilePath && i.StartTime <= cuando && i.EndTime >= cuando);
    if (!cubre.length) throw new Error(infos.length ? "la grabación todavía no llega a ese instante" : "no hay grabación de ese canal en ese momento");
    // El subflujo, si se graba, pesa mucho menos y alcanza para una foto.
    const info = cubre.find((i) => /extra/i.test(i.VideoStream || "")) || cubre[0];
    const a = await c.llamar("mediaFile.factory.create"); const archivo = a && a.result; if (!archivo) throw new Error("el equipo no deja leer archivos");
    try {
        const ab = await c.llamar("mediaFile.open", { filename: info.FilePath }, archivo); if (!ab.result) throw new Error("no se pudo abrir la grabación");
        const sk = await c.llamar("mediaFile.seekByTime", { time: cuando }, archivo); if (!sk.result) throw new Error("la grabación todavía no llega a ese instante");
        const partes = []; let total = 0;
        while (total < bytesMax) {
            const r = await c.llamar("mediaFile.read", { count: TRAMO }, archivo);
            if (!r.binario) break;
            const t = Buffer.from(r.binario, "base64"); if (!t.length) break; partes.push(t); total += t.length;
        }
        if (!total) throw new Error("la grabación todavía no llega a ese instante");
        return Buffer.concat(partes);
    } finally { await c.llamar("mediaFile.close", null, archivo); c.llamar("mediaFile.destroy", null, archivo); }
}
/**
 * El cuadro del INSTANTE del evento, como JPEG. Se decodifican los segundos de antes y se guarda el
 * último cuadro: así el decodificador ya pasó por un cuadro completo. Tomar el primero daba manchas
 * rosas o verdes cuando el tramo arrancaba a mitad de un grupo (los equipos con compresión
 * inteligente espacian mucho los cuadros completos). (1/12)
 */
function cuadroDe(dav) {
    return new Promise((ok, mal) => {
        const base = path.join(require("os").tmpdir(), `dahua-foto-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
        const tmp = base + ".jpg", muestra = base + ".rgb";
        // Dos salidas: la foto (queda el último cuadro) y una miniatura cruda de cada cuadro, para juzgar si el último es una imagen de verdad.
        const f = require("child_process").spawn("ffmpeg", ["-v", "error", "-y", "-f", "dhav", "-i", "pipe:0",
            "-vf", "scale='min(1920,iw)':-2", "-q:v", "4", "-update", "1", tmp,
            "-vf", "scale=32:18", "-pix_fmt", "rgb24", "-f", "rawvideo", muestra], { stdio: ["pipe", "ignore", "pipe"] });
        let errores = 0; f.stderr.on("data", (d) => { errores += String(d).split("\n").length - 1; });
        const t = setTimeout(() => { f.kill("SIGKILL"); }, 40_000);
        const fin = (e) => {
            clearTimeout(t);
            let j = null, m = null; try { j = fs.readFileSync(tmp); } catch { } try { m = fs.readFileSync(muestra); } catch { }
            try { fs.unlinkSync(tmp); } catch { } try { fs.unlinkSync(muestra); } catch { }
            if (!(j && j.length > 1000 && j[0] === 0xff && j[1] === 0xd8)) return mal(e || new Error("no se pudo sacar un cuadro de la grabación"));
            // Un cuadro que el decodificador no pudo armar sale liso (verde, gris o rosa): pocos tonos distintos.
            // Eso no es una foto del evento y no se entrega (1/12, canales 11 y 36).
            const N = 32 * 18 * 3; const ult = m && m.length >= N ? m.subarray(m.length - N) : null;
            const tonos = ult ? new Set(Array.from({ length: 32 * 18 }, (_, k) => (ult[k * 3] << 16) | (ult[k * 3 + 1] << 8) | ult[k * 3 + 2])).size : 0;
            if (ult && tonos < 150) return mal(new Error(`la grabación de ese canal no se puede decodificar (cuadro liso, ${errores} errores)`));
            ok(j);
        };
        f.on("error", (e) => fin(e)); f.on("close", () => fin(null));
        f.stdin.on("error", () => { }); f.stdin.end(dav);
    });
}
/**
 * Un tramo de la grabación de un canal, entre dos instantes, tal cual está en el disco del equipo
 * (contenedor de Dahua). Se pregunta en qué byte cae cada instante y se lee de uno a otro. Con eso
 * se arma el clip del evento sin llegar al grabador.
 */
const TRAMO_MAX_BYTES = 60_000_000;
async function tramoDeGrabacion(c, canal, desdeMs, hastaMs) {
    const ini = await horaDelEquipo(c, desdeMs), fin = await horaDelEquipo(c, hastaMs);
    const b = await c.llamar("mediaFileFind.factory.create"); const buscador = b && b.result; if (!buscador) throw new Error("el equipo no deja buscar grabaciones");
    let infos = [];
    try {
        await c.llamar("mediaFileFind.findFile", { condition: { Channel: canal - 1, StartTime: await horaDelEquipo(c, desdeMs - 90_000), EndTime: await horaDelEquipo(c, hastaMs + 90_000), Types: ["dav"], Flags: ["*"], Events: ["*"] } }, buscador);
        const r = await c.llamar("mediaFileFind.findNextFile", { count: 8 }, buscador); infos = (r.params && r.params.infos) || [];
    } finally { c.llamar("mediaFileFind.destroy", null, buscador); }
    const cubre = infos.filter((i) => i.FilePath && i.StartTime <= ini && i.EndTime > ini);
    if (!cubre.length) throw new Error(infos.length ? "la grabación todavía no llega a ese instante" : "no hay grabación de ese canal en ese momento");
    const info = cubre.find((i) => /extra/i.test(i.VideoStream || "")) || cubre[0];
    // Si el archivo termina antes (grabación por evento, o el corte de la hora), se entrega hasta donde hay.
    const finReal = info.EndTime < fin ? info.EndTime : fin;
    const a = await c.llamar("mediaFile.factory.create"); const archivo = a && a.result; if (!archivo) throw new Error("el equipo no deja leer archivos");
    try {
        const ab = await c.llamar("mediaFile.open", { filename: info.FilePath }, archivo); if (!ab.result) throw new Error("no se pudo abrir la grabación");
        const posDe = async (t) => { const s = await c.llamar("mediaFile.seekByTime", { time: t }, archivo); if (!s.result) return null; const p = await c.llamar("mediaFile.getPosition", null, archivo); return p.params && Number.isFinite(p.params.position) ? p.params.position : null; };
        const hasta = await posDe(finReal), desde = await posDe(ini);
        if (desde == null || hasta == null || hasta <= desde) throw new Error("la grabación todavía no llega a ese instante");
        const total = Math.min(hasta - desde, TRAMO_MAX_BYTES); const partes = []; let leido = 0;
        while (leido < total) {
            const r = await c.llamar("mediaFile.read", { count: Math.min(TRAMO, total - leido) }, archivo);
            if (!r.binario) break;
            const t = Buffer.from(r.binario, "base64"); if (!t.length) break; partes.push(t); leido += t.length;
        }
        if (!leido) throw new Error("no se pudo leer la grabación");
        return { dav: Buffer.concat(partes), flujo: info.VideoStream || "Main" };
    } finally { await c.llamar("mediaFile.close", null, archivo); c.llamar("mediaFile.destroy", null, archivo); }
}
function tramoPorCanal(deviceId, canal, desdeMs, hastaMs) {
    const c = canales.get(deviceId);
    if (!c || !c.desde || c.s.destroyed) return Promise.reject(new Error("ese grabador no tiene el canal abierto"));
    if (!(hastaMs > desdeMs) || hastaMs - desdeMs > 120_000) return Promise.reject(new Error("el tramo tiene que durar entre 1 s y 2 min"));
    const previa = fotosEnCurso.get(deviceId) || Promise.resolve();
    const esta = previa.catch(() => { }).then(() => tramoDeGrabacion(c, canal, desdeMs, hastaMs));
    fotosEnCurso.set(deviceId, esta);
    return esta;
}

const fotosEnCurso = new Map(); // por grabador: de a una, para no pisarle el disco
async function fotoPorCanal(deviceId, canal, instanteMs) {
    const c = canales.get(deviceId);
    if (!c || !c.desde || c.s.destroyed) throw new Error("ese grabador no tiene el canal abierto");
    const previa = fotosEnCurso.get(deviceId) || Promise.resolve();
    const esta = previa.catch(() => { }).then(async () => {
        // La grabación va unos segundos atrás del evento: si todavía no llegó, se espera y se reintenta.
        let ultimo = null;
        for (let i = 0; i < 4; i++) {
            try { return await cuadroDe((await tramoDeGrabacion(c, canal, instanteMs - 8000, instanteMs + 500)).dav); }
            catch (e) { ultimo = e; if (!/todavía no llega|sacar un cuadro/.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 4000)); }
        }
        throw ultimo;
    });
    fotosEnCurso.set(deviceId, esta);
    return esta;
}

function estado() {
    const ahora = Date.now();
    return {
        al: new Date(ahora).toISOString(), activo: ajuste.activo, puerto: ajuste.puerto, escuchando: !!servidor && puertoAbierto === ajuste.puerto, error: errorPuerto,
        equipos: Object.entries(ajuste.equipos).map(([deviceId, idRegistro]) => {
            const c = canales.get(deviceId); const vivo = !!c && !!c.desde && !c.s.destroyed;
            return {
                deviceId, idRegistro, conectado: vivo, ip: c ? c.ip : null, desde: vivo ? new Date(c.desde).toISOString() : null,
                ultimoContacto: vivo ? new Date(c.ultimo).toISOString() : (historial.get(deviceId) && historial.get(deviceId).ultimo ? new Date(historial.get(deviceId).ultimo).toISOString() : null),
                cortes: (historial.get(deviceId) || { cortes: 0 }).cortes,
                suscrito: vivo ? c.suscrito : false, fotos: vivo ? !!c.fotos : false, eventos: c ? c.eventos : 0, ultimoEvento: c && c.ultimoEvento ? new Date(c.ultimoEvento).toISOString() : null,
                rechazo: frenos.has(deviceId),
            };
        }),
        desconocidos: [...desconocidos.values()].filter((d) => ahora - d.visto < 15 * 60_000 && !grabadorDe(d.id)).map((d) => ({ id: d.id, ip: d.ip, visto: new Date(d.visto).toISOString() })),
        subidas,
        seguridad: { rechazadas, bloqueadas: [...faltas.entries()].filter(([, f]) => f.hasta > ahora).map(([ip, f]) => ({ ip, hasta: new Date(f.hasta).toISOString() })).slice(0, 50) },
    };
}

// El control: sólo desde la propia máquina. Lo usan la app (estado) y los drivers (llamadas por el canal).
http.createServer((q, r) => {
    const fin = (c, o) => { r.writeHead(c, { "Content-Type": "application/json" }); r.end(JSON.stringify(o)); };
    const de = String(q.socket.remoteAddress || "");
    if (!(de === "127.0.0.1" || de === "::1" || de === "::ffff:127.0.0.1")) return fin(403, {});
    if (q.method === "GET" && q.url === "/estado") return fin(200, estado());
    if (q.method === "GET" && q.url === "/avisos") return fin(200, avisos);
    if (q.method === "POST" && q.url === "/releer") { acomodar().then(() => fin(200, estado())); return; }
    if (q.method === "POST" && q.url === "/rpc") {
        let b = ""; q.on("data", (d) => { b += d; if (b.length > 2e6) q.destroy(); });
        q.on("end", async () => {
            let a = null; try { a = JSON.parse(b); } catch { return fin(400, { error: "JSON inválido" }); }
            const c = canales.get(a.deviceId);
            if (!c || !c.desde || c.s.destroyed) return fin(503, { error: "Ese grabador no tiene el canal abierto." });
            fin(200, await c.llamar(a.method, a.params, a.object));
        });
        return;
    }
    // La foto de un canal en un instante, sacada de la grabación del equipo por el canal.
    if (q.method === "POST" && q.url === "/foto") {
        let b = ""; q.on("data", (d) => { b += d; if (b.length > 1e4) q.destroy(); });
        q.on("end", () => {
            let a = null; try { a = JSON.parse(b); } catch { return fin(400, { error: "JSON inválido" }); }
            fotoPorCanal(String(a.deviceId), Number(a.canal), Number(a.instanteMs) || Date.now())
                .then((jpg) => { r.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": jpg.length }); r.end(jpg); })
                .catch((e) => fin(503, { error: e.message }));
        });
        return;
    }
    // Un tramo de la grabación de un canal (para el clip del evento). Devuelve el archivo del equipo tal cual.
    if (q.method === "POST" && q.url === "/tramo") {
        let b = ""; q.on("data", (d) => { b += d; if (b.length > 1e4) q.destroy(); });
        q.on("end", () => {
            let a = null; try { a = JSON.parse(b); } catch { return fin(400, { error: "JSON inválido" }); }
            const t0 = Date.now();
            tramoPorCanal(String(a.deviceId), Number(a.canal), Number(a.desdeMs), Number(a.hastaMs))
                .then((x) => { r.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": x.dav.length, "X-Flujo": x.flujo, "X-Lectura-Ms": String(Date.now() - t0) }); r.end(x.dav); })
                .catch((e) => fin(503, { error: e.message }));
        });
        return;
    }
    // Diagnóstico: manda una trama cruda por el canal y junta lo que el equipo conteste que no sea JSON.
    if (q.method === "POST" && q.url === "/crudo") {
        let b = ""; q.on("data", (d) => { b += d; if (b.length > 1e5) q.destroy(); });
        q.on("end", () => {
            let a = null; try { a = JSON.parse(b); } catch { return fin(400, { error: "JSON inválido" }); }
            const c = canales.get(a.deviceId);
            if (!c || !c.desde || c.s.destroyed) return fin(503, { error: "Ese grabador no tiene el canal abierto." });
            const vistos = []; let bytes = 0; const partes = [];
            c.alOtro = (tipo, h, cuerpo) => { bytes += cuerpo.length; if (vistos.length < 40) vistos.push({ tipo: tipo.toString(16), cab: h.toString("hex"), largo: cuerpo.length, ini: cuerpo.subarray(0, 300).toString("hex") }); if (a.archivo && bytes < 20e6) partes.push(cuerpo); };
            for (const hex of [].concat(a.hex || [])) c.s.write(Buffer.from(String(hex).replace(/\s+/g, ""), "hex"));
            const f4 = (t) => { const b = Buffer.from(String(t).replace(/\{SESION\}/g, String(c.sesion)), "latin1"); const h = Buffer.alloc(32); h[0] = 0xf4; h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b]); };
            for (const t of [].concat(a.f4 || [])) c.s.write(f4(t));
            const libres = (c.ociosas || []).filter((x) => !x.s.destroyed);
            const vistosSub = []; let bytesSub = 0; const partesSub = []; let su = null;
            if (a.subF4 || a.subHex) {
                su = libres[Number(a.subIndice) || 0];
                if (su) {
                    su.alOtro = (tipo, h, cuerpo) => { bytesSub += cuerpo.length; if (vistosSub.length < 12) vistosSub.push({ tipo: tipo.toString(16), cab: h.toString("hex"), largo: cuerpo.length, ini: cuerpo.subarray(0, 200).toString("latin1") }); if (a.archivoSub && bytesSub < 40e6) partesSub.push(Buffer.concat([h, cuerpo])); };
                    setTimeout(() => { for (const t of [].concat(a.subF4 || [])) su.s.write(f4(t)); for (const hx of [].concat(a.subHex || [])) su.s.write(Buffer.from(String(hx).replace(/\{SESION8\}/g, Buffer.from(Uint32Array.of(c.sesion).buffer).toString("hex")).replace(/\s+/g, ""), "hex")); }, Number(a.subDemoraMs) || 0);
                    setTimeout(() => { for (const t of [].concat(a.f4Despues || [])) c.s.write(f4(t)); }, Number(a.despuesMs) || 800);
                }
            }
            setTimeout(() => {
                c.alOtro = null;
                for (const hex of [].concat(a.alFinal || [])) { try { c.s.write(Buffer.from(String(hex).replace(/\s+/g, ""), "hex")); } catch { } }
                if (a.archivo && partes.length) { try { fs.writeFileSync(path.join("/tmp", path.basename(String(a.archivo))), Buffer.concat(partes)); } catch { } }
                for (const t of [].concat(a.f4AlFinal || [])) { try { c.s.write(f4(t)); } catch { } }
                if (su) { su.alOtro = null; if (a.archivoSub && partesSub.length) { try { fs.writeFileSync(path.join("/tmp", path.basename(String(a.archivoSub))), Buffer.concat(partesSub)); } catch { } } }
                fin(200, { sesion: c.sesion, ociosas: libres.length, paquetes: vistos.length, bytes, vistos: vistos.map((v) => ({ ...v, txt: Buffer.from(v.ini, "hex").toString("latin1") })), sub: su ? { paquetes: vistosSub.length, bytes: bytesSub, vistos: vistosSub } : null });
            }, Math.min(20000, Number(a.esperaMs) || 4000));
        });
        return;
    }
    fin(404, {});
}).listen(CONTROL, "127.0.0.1", () => dice(`control en 127.0.0.1:${CONTROL}`));

acomodar();
setInterval(() => { acomodar().catch(() => { }); }, 20_000);
process.on("uncaughtException", (e) => dice(`excepción: ${e && e.message}`));
process.on("unhandledRejection", (e) => dice(`promesa: ${e && e.message}`));
