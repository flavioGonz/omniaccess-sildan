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
const { hayQueProbar, sigueVivo } = require("./lib-relevo-canal.js");
const Cortes = require("./lib-cortes.js");
// El historial de cortes no puede tirar el registro: si la base no contesta, se dice y se sigue.
const anotarCorte = (p) => p.catch((e) => dice(`no se pudo anotar el corte: ${e && e.message}`));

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
/** Cuándo se cortó por última vez cada equipo por haber entrado sin conexiones para el video. */
const cortePorVideo = new Map();
/** Equipos que alguna vez trajeron conexiones para el video (desde que arrancó el servicio). */
const tuvoVideo = new Set();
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
        ajuste = { activo: !!j.activo, puerto: puerto >= 1024 && puerto <= 65535 ? puerto : PUERTO_DEFECTO, equipos: j.equipos && typeof j.equipos === "object" ? j.equipos : {}, video: j.video === true };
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

/**
 * Al entrar, el grabador abre de golpe una conexión de más por canal, y las que nadie reclama las
 * cierra al minuto (medido el 1/12: 65 a los 25 s, 1 a los dos minutos: la única usada). Así que se
 * reclaman todas apenas llegan: se le pide un número de conexión y se lo ata a esa conexión. Quedan
 * listas para llevar el vivo de un canal cada una.
 */
const PASIVA = "Method:AddObject\r\nParameterName:Dahua.Device.Network.ControlConnection.Passive\r\nConnectProtocol:0\r\n";
function atarSub(c, su, intento = 0) {
    c.atando = (c.atando || Promise.resolve()).then(async () => {
        if (su.s.destroyed || su.conexion || c.s.destroyed) return;
        if (!c.sesion) { if (intento < 30) setTimeout(() => atarSub(c, su, intento + 1), 500).unref(); return; }
        const r = await c.f4(PASIVA); const id = (r.match(/ConnectionID:(\d+)/) || [])[1];
        if (!/FaultCode:OK/.test(r) || !id) return;
        const a = await su.f4(`Method:GetParameterNames\r\nParameterName:Dahua.Device.Network.ControlConnection.AckSubChannel\r\nSessionID:${c.sesion}\r\nConnectionID:${id}\r\n`);
        if (/FaultCode:OK/.test(a)) su.conexion = id; else su.s.destroy();
    }).catch(() => { });
}

/** Le pregunta al canal principal si sigue ahí; si en 5 s no contesta nada, lo cierra para que entre la llamada nueva. */
const relevos = new Map();
function relevar(previo, ipNueva) {
    const ya = relevos.get(previo.deviceId);
    if (ya) return ya.then((r) => (r === "relevado" ? "otro" : r));
    const p = (async () => {
        const pregunta = Date.now();
        try { previo.llamar("global.keepAlive", { timeout: 60 }); } catch { /* ya cerrado */ }
        for (let i = 0; i < 20 && previo.ultimo < pregunta && !previo.s.destroyed; i++) await new Promise((ok) => setTimeout(ok, 250));
        if (sigueVivo({ ultimoMs: previo.ultimo, preguntaMs: pregunta, esElCanal: canales.get(previo.deviceId) === previo })) return "vivo";
        dice(`${previo.nombre}: llamó de nuevo desde ${ipNueva} y el canal que había (${previo.ip}) no contesta: se releva`);
        anotarContacto(previo.deviceId, 1); canales.delete(previo.deviceId);
        anotarCorte(Cortes.abrir(prisma, { deviceId: previo.deviceId, via: "dahua", inicio: new Date(previo.ultimo), causa: "relevo", ipAntes: previo.ip }));
        try { previo.s.destroy(); } catch { /* ya cerrado */ }
        return "relevado";
    })().finally(() => relevos.delete(previo.deviceId));
    relevos.set(previo.deviceId, p); return p;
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
    let subDe = null; const sub = { s, alOtro: null, usada: false, desde: Date.now() };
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

    /**
     * Las órdenes de texto del protocolo (tramas 0xf4): por ahí se pide el video. Cada una lleva su
     * número y la respuesta vuelve con el mismo.
     */
    const esperaF4 = new Map(); let secF4 = 100;
    const f4 = (texto) => new Promise((ok) => {
        if (s.destroyed) return ok("");
        const id = ++secF4; const b = Buffer.from(`TransactionID:${id}\r\n${texto}\r\n`, "latin1"); const h = Buffer.alloc(32); h[0] = 0xf4; h.writeUInt32LE(b.length, 4);
        const t = setTimeout(() => { esperaF4.delete(id); ok(""); }, 6000);
        esperaF4.set(id, (r) => { clearTimeout(t); ok(r); });
        s.write(Buffer.concat([h, b]));
    });
    sub.f4 = f4;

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
        let previo = canales.get(deviceId);
        // Relevo del canal muerto (29/12, el porqué en lib-relevo-canal.js): antes de tomar esta llamada por una
        // conexión más para el video, se mira si el canal que hay sigue contestando.
        if (previo && !previo.s.destroyed && previo.desde && hayQueProbar({ ipNueva: ip, ipCanal: previo.ip, calladoMs: Date.now() - previo.ultimo, latidoMs: LATIDO_MS })) {
            const r = await relevar(previo, ip);
            if (s.destroyed) return;
            // Otra llamada del mismo equipo ya hizo el relevo: ésta se cierra y el equipo la vuelve a abrir cuando entre.
            if (r === "otro") { paso = "quieto"; setTimeout(() => s.destroy(), 500).unref(); return; }
            previo = canales.get(deviceId);
        }
        // Esas conexiones de más son las que el equipo ofrece para el video: quedan anotadas en el
        // canal principal (ociosas) para atarles un flujo cuando haga falta.
        if (previo && !previo.s.destroyed) {
            paso = "quieto"; subDe = previo; s.setKeepAlive(true, 30_000);
            (previo.ociosas = previo.ociosas || []).push(sub); atarSub(previo, sub);
            /*
             * Latido propio de cada conexión de video (7/12): una cámara suelta cierra las tres a los 61 s justos de
             * abrirlas, estén en uso o no, si por ellas no le llega nada. El grabador no lo exige, pero no le molesta.
             * Es el paquete de 32 bytes que empieza en 0xA1 del protocolo binario de Dahua.
             */
            const pulso = setInterval(() => { if (s.destroyed) return clearInterval(pulso); const h = Buffer.alloc(32); h[0] = 0xa1; try { s.write(h); } catch { /* se cerró */ } }, 20_000);
            pulso.unref(); s.once("close", () => clearInterval(pulso));
            s.once("close", () => {
                previo.ociosas = (previo.ociosas || []).filter((x) => x !== sub);
                // En un equipo de pocas conexiones (una cámara suelta trae 3) cada una que se va importa: queda anotado cuándo y cómo.
                if (!previo.s.destroyed && previo.ociosas.length < 8) dice(`${previo.nombre}: se cerró una conexión de video (${sub.ocupada ? "en uso" : sub.lleva ? "ya usada" : "sin estrenar"}, vivió ${Math.round((Date.now() - (sub.desde || Date.now())) / 1000)} s); le quedan ${previo.ociosas.filter((x) => x.conexion).length}`);
            });
            return;
        }
        const n = await prisma.device.findUnique({ where: { id: deviceId }, select: { id: true, name: true, username: true, password: true } }).catch(() => null);
        if (!n) { paso = "quieto"; return; }
        cred = { u: n.username || "admin", p: n.password || "" };
        const huella = MD5(`${cred.u}:${cred.p}`);
        if (frenos.get(deviceId) === huella) { paso = "quieto"; return; }
        canal = { s, llamar, f4, deviceId, nombre: n.name, idRegistro, ip, desde: null, ultimo: Date.now(), eventos: 0, ultimoEvento: null, suscrito: false, huella, entrando: true };
        canales.set(deviceId, canal);
        paso = "desafio"; s.write(cabecera("a0010000", 0, "050201010000a1aa"));
    }

    function alPaquete(tipo, h, cuerpo) {
        if (canal) canal.ultimo = Date.now();
        if (tipo === 0xf4 && esperaF4.size) {
            const t = cuerpo.toString("latin1"); const f = esperaF4.get(+((t.match(/TransactionID:(\d+)/) || [])[1] || 0));
            if (f) { esperaF4.delete(+((t.match(/TransactionID:(\d+)/) || [])[1])); f(t); return; }
        }
        if (subDe) { if (tipo === 0xbc) { if (sub.alVideo) sub.alVideo(cuerpo, h); else sub.sobrante = (sub.sobrante || 0) + cuerpo.length; } else if (tipo !== 0xb4 && sub.alOtro) sub.alOtro(tipo, h, cuerpo); return; }
        if (tipo === 0xb4) { if (paso === "espera") { clearTimeout(presentacion); paso = "registro"; alRegistro(cuerpo.toString("latin1").replace(/\0+$/, "").trim()).catch((e) => dice(`registro: ${e.message}`)); } return; }
        if (tipo === 0xb0 && paso === "desafio") {
            const t = cuerpo.toString("latin1"); const realm = (t.match(/Realm:([^\r\n]*)/) || [])[1], random = (t.match(/Random:([^\r\n]*)/) || [])[1];
            if (!realm || !random) { dice(`${canal.nombre}: el equipo no mandó el desafío (firmware sin este inicio de sesión)`); s.destroy(); return; }
            const datos = Buffer.from(`${cred.u}&&${MD5(`${cred.u}:${random}:${MD5(`${cred.u}:${realm}:${cred.p}`)}`)}${gen1(cred.p)}`, "latin1");
            paso = "entrada"; s.write(Buffer.concat([cabecera("a0050000", datos.length, "050200080000a1aa"), datos])); return;
        }
        if (tipo === 0xb0 && paso === "entrada") {
            if (h[8] !== 0) { frenos.set(canal.deviceId, canal.huella); dice(`${canal.nombre}: rechazó el usuario o la clave. No se reintenta hasta que cambien en su ficha.`); canal.rechazo = true; s.destroy(); return; }
            sesion = h.readUInt32LE(16); paso = "vivo"; canal.sesion = sesion >>> 0; canal.entrando = false; canal.desde = Date.now(); frenos.delete(canal.deviceId); anotarCorte(Cortes.cerrar(prisma, { deviceId: canal.deviceId, fin: new Date(), ipDespues: ip }));
            dice(`${canal.nombre}: canal abierto desde ${canal.ip} (ID ${canal.idRegistro})`);
            suscribir().catch(() => { });
            suscribirFotos().catch(() => { });
            const latido = setInterval(() => {
                if (s.destroyed) return clearInterval(latido);
                if (Date.now() - canal.ultimo > SILENCIO_MAX_MS) { dice(`${canal.nombre}: sin respuesta, se corta para que reconecte`); canal.motivo = "silencio"; return s.destroy(); }
                llamar("global.keepAlive", { timeout: 60 });
                anotarContacto(canal.deviceId);
                // La suscripción que no entró se vuelve a pedir; y el último contacto queda en la ficha del equipo.
                if (!canal.suscrito) suscribir().catch(() => { });
                if (!canal.fotos) suscribirFotos().catch(() => { });
                /*
                 * Sin conexiones para el video (2/12): el equipo las abre al entrar, pero después de un
                 * reinicio NUESTRO a veces vuelve con el canal principal solo —eventos y fotos sí, vivo y
                 * grabación no— y se quedaba así hasta que algo lo hiciera entrar de nuevo (medido: 14
                 * minutos sin video, hasta que al sitio le cambió la IP). Si pasa, se corta una vez para
                 * que entre de cero. No más de una vez cada diez minutos: si no las trae, no es por esto.
                 */
                // Sólo a quien ALGUNA VEZ las trajo (7/12): una cámara suelta no las abre al entrar (medido con una
                // DH-P3D-3F-PV-P: eventos y fotos sí, ninguna conexión de video) y cortarla cada diez minutos no arregla nada.
                if ((canal.ociosas || []).some((x) => !x.s.destroyed && x.conexion)) tuvoVideo.add(canal.deviceId);
                if (ajuste.video && tuvoVideo.has(canal.deviceId) && Date.now() - canal.desde > 45_000 && !(canal.ociosas || []).some((x) => !x.s.destroyed && x.conexion)
                    && Date.now() - (cortePorVideo.get(canal.deviceId) || 0) > 600_000) {
                    cortePorVideo.set(canal.deviceId, Date.now());
                    dice(`${canal.nombre}: entró sin conexiones para el video, se corta para que entre de nuevo`);
                    canal.motivo = "sin-video"; return s.destroy();
                }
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
            if (hayBin) {
                // El binario queda crudo para quien lee de a mucho (grabaciones) y en base64 para el control por HTTP.
                const crudo = cuerpo.subarray(largoJson);
                Object.defineProperty(j, "bin", { value: crudo, enumerable: false });
                Object.defineProperty(j, "binario", { get: () => crudo.toString("base64"), enumerable: true });
            }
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
        // Sus conexiones de video se cierran con él (7/12): una cámara suelta ofrece sólo 3, y si quedaban abiertas de
        // este lado, al volver a entrar no abría ninguna («Sin foto del canal», y un corte cada tres minutos sin arreglo).
        if (canal) for (const x of canal.ociosas || []) { try { x.s.destroy(); } catch { } }
        if (canal && canales.get(canal.deviceId) === canal) { canales.delete(canal.deviceId); if (canal.desde) { anotarContacto(canal.deviceId, 1); dice(`${canal.nombre}: se cortó el canal`); anotarCorte(Cortes.abrir(prisma, { deviceId: canal.deviceId, via: "dahua", inicio: new Date(canal.ultimo), causa: canal.motivo || "cierre", ipAntes: canal.ip })); } }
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
/*
 * El equipo redondea lo pedido a una potencia de dos y avanza eso en el archivo, pero en una trama
 * no entran más de ~32.660 bytes: pidiendo 32.000 avanzaba 32.768 y entregaba 102 menos. Faltaban
 * 102 bytes cada 32 KB: los cuadros chicos salían enteros y los grandes (los cuadros clave) rotos,
 * y por eso la grabación leída por el canal se veía verde y rosa (1/12). De a 16.384 entra justo.
 */
const TRAMO = 16384, RACHA = 16 * TRAMO, HILOS = 6;
/**
 * Lee un rango de bytes de un archivo del equipo y lo entrega EN ORDEN, tan rápido como dé el enlace.
 *
 * Con varios pedidos en vuelo sobre el mismo archivo abierto el equipo los atiende desordenados
 * (medido: 34 de 335 bloques cruzados de a pares). Entonces el archivo se abre varias veces y cada
 * apertura lee su racha de corrido, un pedido por vez: las rachas van en paralelo y se entregan en
 * orden, la primera a medida que llega.
 */
async function leerRango(c, ruta, desde, hasta, alPedazo, sigue = () => true) {
    const total = hasta - desde; if (total <= 0) return 0;
    let nRachas = Math.ceil(total / RACHA);
    const abiertos = (await Promise.all(Array.from({ length: Math.min(HILOS, nRachas) }, async () => {
        const a = await c.llamar("mediaFile.factory.create"); if (!a || !a.result) return null;
        const ab = await c.llamar("mediaFile.open", { filename: ruta }, a.result);
        if (!ab.result) { c.llamar("mediaFile.destroy", null, a.result); return null; }
        return a.result;
    }))).filter(Boolean);
    if (!abiertos.length) throw new Error("no se pudo abrir la grabación");
    const colas = new Map(); let sig = 0, entregando = 0, leido = 0, corte = false; const esperan = [];
    const avisar = () => { for (const f of esperan.splice(0)) f(); };
    const esperar = () => new Promise((ok) => esperan.push(ok));
    const obrero = async (archivo) => {
        while (!corte) {
            if (sig >= nRachas) return;
            if (sig - entregando >= abiertos.length * 2) { await esperar(); continue; }
            const r = sig++; const q = { partes: [], fin: false }; colas.set(r, q);
            const ini = desde + r * RACHA, tope = Math.min(RACHA, total - r * RACHA); let n = 0;
            const s = await c.llamar("mediaFile.seekData", { offset: ini }, archivo);
            if (!s.result) { q.fin = true; nRachas = Math.min(nRachas, r); avisar(); return; }
            while (n < tope && !corte) {
                const x = await c.llamar("mediaFile.read", { count: TRAMO }, archivo); const t = x && x.bin;
                if (!t || !t.length) { nRachas = Math.min(nRachas, r + 1); break; }
                q.partes.push(n + t.length > tope ? t.subarray(0, tope - n) : t); n += t.length; avisar();
                if (t.length < TRAMO) { nRachas = Math.min(nRachas, r + 1); break; }
            }
            q.fin = true; avisar();
        }
    };
    const obreros = abiertos.map(obrero);
    try {
        for (; entregando < nRachas && !corte; entregando++) {
            for (;;) {
                const q = colas.get(entregando);
                if (q) { while (q.partes.length) { const t = q.partes.shift(); leido += t.length; await alPedazo(t); if (!sigue()) { corte = true; break; } } if (corte || q.fin) break; }
                if (entregando >= nRachas) break;
                await esperar();
            }
            colas.delete(entregando); avisar();
        }
    } finally {
        corte = true; avisar(); await Promise.allSettled(obreros);
        for (const a of abiertos) { c.llamar("mediaFile.close", null, a).then(() => c.llamar("mediaFile.destroy", null, a)); }
    }
    return leido;
}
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
/**
 * La grabación de una CÁMARA con tarjeta (8/12). Un grabador deja leer sus archivos de a pedazos
 * («mediaFile»); una cámara no tiene eso («InterfaceNotFound») y entrega lo grabado como lo hace con
 * el vivo: se le ordena por el canal principal («PlayBack.download») que lo mande por una de sus
 * conexiones de video, y llega en tramas 0xBB con los cuadros DHAV tal cual están en la tarjeta. La
 * última trama viene vacía, con 0x12 en el byte 15. Lo manda a ritmo de reproducción: 40 s de
 * grabación tardan 40 s. (Visto en el intercambio del SDK oficial de Dahua con una DH-P3D-3F-PV.)
 * `ini` y `fin`, en la hora del equipo («AAAA-MM-DD HH:MM:SS»), dentro del archivo `info`.
 */
const noLeeArchivos = (r) => !(r && r.result) && /InterfaceNotFound/i.test(JSON.stringify((r && r.error) || ""));
async function porReproduccion(c, canal, info, ini, fin, alPedazo, sigue = () => true, bytesMax = Infinity) {
    const libres = (c.ociosas || []).filter((x) => !x.s.destroyed && !x.ocupada && x.conexion);
    const su = libres.find((x) => !x.lleva) || libres.sort((a, b) => (a.usada || 0) - (b.usada || 0))[0];
    if (!su) throw new Error("no le quedan conexiones libres para el video");
    su.ocupada = true; su.usada = Date.now();
    const aTexto = (t) => { const m = /^(\d+)-(\d+)-(\d+) (\d+):(\d+):(\d+)/.exec(String(t)); return m ? m.slice(1).map(Number).join("&") : ""; };
    const tipo = (info.Events || []).some((e) => /Motion/i.test(e)) ? 2 : (info.Flags || []).some((f) => /Event|Alarm/i.test(f)) ? 1 : 0;
    let id = null, total = 0;
    try {
        // Siempre con un número de conexión nuevo: la conexión queda con lo último que llevó.
        const r = await c.f4(PASIVA); id = (r.match(/ConnectionID:(\d+)/) || [])[1];
        const a = id ? await su.f4(`Method:GetParameterNames\r\nParameterName:Dahua.Device.Network.ControlConnection.AckSubChannel\r\nSessionID:${c.sesion}\r\nConnectionID:${id}\r\n`) : "";
        if (!/FaultCode:OK/.test(a)) throw new Error("la conexión de video no se pudo preparar");
        su.conexion = id; su.lleva = "grabacion";
        let termino = false, ultimo = Date.now(), cola = Promise.resolve(), avisar = () => { };
        su.alOtro = (t, h, cuerpo) => {
            if (t !== 0xbb) return;
            ultimo = Date.now();
            if (!cuerpo.length) { if (h[15] === 0x12) { termino = true; avisar(); } return; }
            total += cuerpo.length; const b = Buffer.from(cuerpo);
            cola = cola.then(() => alPedazo(b)).catch(() => { termino = true; });
            if (total >= bytesMax) { termino = true; avisar(); }
        };
        const o = await c.f4(`Method:GetParameterNames\r\nParameterName:Dahua.Device.Network.PlayBack.download\r\nchannel:${canal}\r\nConnectionID:${id}\r\nStartTime:${aTexto(ini)}\r\nEndTime:${aTexto(fin)}\r\nDriveNo:${Number(info.Disk) || 0}\r\nClusterNo:${Number(info.Cluster) || 0}\r\nHint:0\r\nType:${tipo}\r\nIsTime:1\r\nOffLength:0\r\nRecordStream:0\r\nUkey:\r\nFileDir:${info.FilePath}\r\n`);
        if (!/FaultCode:OK/.test(o)) throw new Error("el equipo no entrega esa grabación");
        // Hasta la trama de cierre; o 8 s sin que llegue nada (20 s si todavía no empezó), o que quien mira se vaya.
        while (!termino && sigue() && !su.s.destroyed && !c.s.destroyed && Date.now() - ultimo < (total ? 8000 : 20000)) await new Promise((ok) => { avisar = ok; setTimeout(ok, 500); });
        await cola;
        return total;
    } finally {
        su.alOtro = null;
        if (id) c.f4(`Method:GetParameterNames\r\nParameterName:Dahua.Device.Network.PlayBack.Stop\r\nchannel:${canal}\r\nConnectionID:${id}\r\n`).then(() => { su.ocupada = false; }); else su.ocupada = false;
    }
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
    // El flujo principal: de acá salen la foto y el clip del evento, y tienen que verse bien.
    const info = cubre.find((i) => !/extra/i.test(i.VideoStream || "")) || cubre[0];
    const a = c.sinArchivos ? null : await c.llamar("mediaFile.factory.create"); const archivo = a && a.result;
    if (!archivo && (c.sinArchivos || noLeeArchivos(a))) {
        c.sinArchivos = true; const partes = [];
        const hasta = await horaDelEquipo(c, instanteMs + 4000);
        const n = await porReproduccion(c, canal, info, cuando, hasta < info.EndTime ? hasta : info.EndTime, (t) => { partes.push(t); }, () => true, bytesMax);
        if (!n) throw new Error("la grabación todavía no llega a ese instante");
        return Buffer.concat(partes);
    }
    if (!archivo) throw new Error("el equipo no deja leer archivos");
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
/**
 * Deja el tramo en cuadros ENTEROS. El tramo se corta por posición en el archivo, así que su último
 * cuadro suele venir por la mitad: el decodificador igual lo dibuja —la parte de arriba bien y el
 * resto liso— y, como la foto es «el último cuadro», salía cortada (2/12, Mauricio: «algunas
 * capturas de eventos salen así de cortadas»). Cada cuadro DHAV dice su largo en el byte 12 y
 * termina en «dhav» + ese mismo largo: lo que no cierre así, no va.
 */
function soloCuadrosEnteros(dav) {
    let i = dav.indexOf("DHAV"), fin = -1, ini = i;
    while (i >= 0 && i + 24 <= dav.length) {
        const L = dav.readUInt32LE(i + 12);
        if (L < 32 || L > 8_000_000) { i = dav.indexOf("DHAV", i + 4); continue; }          // no era una cabecera: se busca la siguiente
        if (i + L > dav.length) break;                                                        // el último, a medias
        if (dav.toString("latin1", i + L - 8, i + L - 4) !== "dhav" || dav.readUInt32LE(i + L - 4) !== L) { i = dav.indexOf("DHAV", i + 4); continue; }
        fin = i + L; i = dav.indexOf("DHAV", fin) === fin ? fin : dav.indexOf("DHAV", fin);
    }
    return fin > 0 ? dav.subarray(ini, fin) : dav;
}

function cuadroDe(davCrudo) {
    const dav = soloCuadrosEnteros(davCrudo);
    return new Promise((ok, mal) => {
        const base = path.join(require("os").tmpdir(), `dahua-foto-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
        const tmp = base + ".jpg", muestra = base + ".rgb";
        // Dos salidas: la foto (queda el último cuadro) y una miniatura cruda de cada cuadro, para juzgar si el último es una imagen de verdad.
        const f = require("child_process").spawn("ffmpeg", ["-v", "error", "-y", "-f", "dhav", "-i", "pipe:0",
            "-vf", "scale='min(2560,iw)':-2", "-q:v", "3", "-update", "1", tmp,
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
            // Y uno armado a medias tiene imagen arriba y una franja lisa abajo: tampoco es la foto del evento.
            // (Se compara con el resto del cuadro para no descartar un piso o un cielo parejos de verdad.)
            const fila = (y) => new Set(Array.from({ length: 32 }, (_, x) => { const k = (y * 32 + x) * 3; return (ult[k] << 16) | (ult[k + 1] << 8) | ult[k + 2]; })).size;
            if (ult && fila(17) <= 2 && fila(16) <= 2 && fila(15) <= 2 && tonos >= 150) {
                const mismo = (y) => { const k = y * 32 * 3; return (ult[k] << 16) | (ult[k + 1] << 8) | ult[k + 2]; };
                if (mismo(17) === mismo(16) && mismo(16) === mismo(15)) return mal(new Error("no se pudo sacar un cuadro de la grabación (salió incompleto)"));
            }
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
    /*
     * Sirve cualquier archivo que PISE el tramo pedido, no sólo el que ya estaba grabando en su arranque
     * (11/12, Mauricio: «no trae el clip, pero en la línea de tiempo sí anda»). Una cámara que graba por
     * evento en su tarjeta empieza el archivo CON el evento: el clip pide «unos segundos antes», ningún
     * archivo cubría ese arranque y se contestaba «todavía no llega» teniendo la grabación ahí. Ahora se
     * corta desde donde el archivo empieza. Entre varios, el que contiene el instante del medio (el evento).
     */
    const medio = await horaDelEquipo(c, (desdeMs + hastaMs) / 2);
    const pisan = infos.filter((i) => i.FilePath && i.EndTime > ini && i.StartTime < fin).sort((x, y) => (x.StartTime < y.StartTime ? -1 : 1));
    if (!pisan.length) {
        // «Todavía no llega» sólo si el tramo es de hace instantes; si no, el equipo no grabó ese momento
        // (una cámara que graba por evento deja huecos), y se dice hasta dónde llegó lo anterior.
        const previo = infos.filter((i) => i.EndTime <= ini).sort((x, y) => (x.EndTime < y.EndTime ? 1 : -1))[0];
        if (Date.now() - hastaMs < 120_000) throw new Error("la grabación todavía no llega a ese instante");
        throw new Error(previo ? `el equipo no grabó ese momento (graba por evento: lo anterior termina a las ${String(previo.EndTime).slice(11)})` : "no hay grabación de ese canal en ese momento");
    }
    // El flujo principal: de acá salen la foto y el clip del evento, y tienen que verse bien.
    const principales = pisan.filter((i) => !/extra/i.test(i.VideoStream || ""));
    const candidatos = principales.length ? principales : pisan;
    const info = candidatos.find((i) => i.StartTime <= medio && i.EndTime > medio) || candidatos[0];
    const iniPedido = ini;
    // Si el archivo empieza después o termina antes (grabación por evento, o el corte de la hora), se entrega lo que hay.
    const iniReal = info.StartTime > iniPedido ? info.StartTime : iniPedido;
    const finReal = info.EndTime < fin ? info.EndTime : fin;
    const a = c.sinArchivos ? null : await c.llamar("mediaFile.factory.create"); const archivo = a && a.result;
    if (!archivo && (c.sinArchivos || noLeeArchivos(a))) {
        c.sinArchivos = true; const partes = [];
        const n = await porReproduccion(c, canal, info, iniReal, finReal, (t) => { partes.push(t); }, () => true, TRAMO_MAX_BYTES);
        if (!n) throw new Error("no se pudo leer la grabación");
        return { dav: Buffer.concat(partes), flujo: info.VideoStream || "Main" };
    }
    if (!archivo) throw new Error("el equipo no deja leer archivos");
    try {
        const ab = await c.llamar("mediaFile.open", { filename: info.FilePath }, archivo); if (!ab.result) throw new Error("no se pudo abrir la grabación");
        const posDe = async (t) => { const s = await c.llamar("mediaFile.seekByTime", { time: t }, archivo); if (!s.result) return null; const p = await c.llamar("mediaFile.getPosition", null, archivo); return p.params && Number.isFinite(p.params.position) ? p.params.position : null; };
        const hasta = await posDe(finReal), desde = await posDe(iniReal);
        if (desde == null || hasta == null || hasta <= desde) throw new Error("la grabación todavía no llega a ese instante");
        const total = Math.min(hasta - desde, TRAMO_MAX_BYTES); const partes = [];
        const leido = await leerRango(c, info.FilePath, desde, desde + total, (t) => { partes.push(t); });
        if (!leido) throw new Error("no se pudo leer la grabación");
        return { dav: Buffer.concat(partes), flujo: info.VideoStream || "Main" };
    } finally { await c.llamar("mediaFile.close", null, archivo); c.llamar("mediaFile.destroy", null, archivo); }
}
/* ───────────────────────── Video por el canal: vivo y grabación ───────────────────────── */

/**
 * Parte un flujo DHAV (el envoltorio de Dahua) en cuadros. Cada cuadro: «DHAV», tipo (0xFD clave,
 * 0xFC común, 0xF0 audio, 0xF1 datos), largo en el byte 12, y una cola «dhav» + largo.
 */
function partidorDhav(alCuadro) {
    let b = Buffer.alloc(0);
    return (d) => {
        b = b.length ? Buffer.concat([b, d]) : d;
        for (;;) {
            const i = b.indexOf("DHAV"); if (i < 0) { if (b.length > 3) b = b.subarray(b.length - 3); return; }
            if (i) b = b.subarray(i);
            if (b.length < 24) return;
            const L = b.readUInt32LE(12);
            if (L < 32 || L > 8e6) { b = b.subarray(4); continue; }
            if (b.length < L) return;
            if (b.toString("latin1", L - 8, L - 4) !== "dhav") { b = b.subarray(4); continue; }
            const tipo = b[4], ext = b[22];
            alCuadro(tipo, b.subarray(24 + ext, L - 8), b.subarray(0, L));
            b = b.subarray(L);
        }
    };
}

/*
 * Algunas cámaras (3/12, SST, canal 37) empiezan cada cuadro clave H.265 con un aviso (SEI, tipo 39)
 * ANTES de los parámetros del video (VPS, tipo 32). go2rtc reconoce el video por lo primero que lee, y
 * con ese aviso adelante no lo reconoce nunca: «unsupported header», el canal sin vivo y sin foto, y
 * cada pedido de foto colgado para siempre adentro de go2rtc. Se le saca lo que venga antes del VPS.
 */
const INICIO = Buffer.from([0, 0, 0, 1]);
function sinSeiInicial(b) {
    if (b.length < 8 || b.readUInt32BE(0) !== 1) return b;
    const tipo = (b[4] >> 1) & 0x3f;
    if (tipo !== 39 && tipo !== 40) return b;
    for (let i = b.indexOf(INICIO, 4); i >= 0 && i < 2048; i = b.indexOf(INICIO, i + 4)) if (((b[i + 4] >> 1) & 0x3f) === 32) return b.subarray(i);
    return b;
}

/** Canales cuyo subflujo no trae video: «grabador/canal» → hasta cuándo ir directo por el principal. */
const subSinVideo = new Map();
const vivos = new Set();
/**
 * El VIVO de un canal por el canal que abrió el grabador (1/12). El equipo, además de la conexión
 * principal, deja abiertas otras de más: son para esto. Se le pide un número de conexión
 * (ControlConnection.Passive), se lo ata a una de esas conexiones (AckSubChannel) y se le ordena
 * mandar por ahí el canal (Monitor.General). El video llega en tramas 0xBC con cuadros DHAV.
 * `flujo`: 0 principal, 1 secundario. Devuelve cómo cortarlo.
 */
async function abrirVivo(c, canal, flujo, alVideo, extra) {
    const orden = (estado, id) => `Method:GetParameterNames\r\nParameterName:Dahua.Device.Network.Monitor.${(extra && (extra.match(/^pn=(\w+);/) || [])[1]) || "General"}\r\nchannel:${canal - 1}\r\nstate:${estado}\r\nConnectionID:${id}\r\n${extra ? extra.replace(/^pn=\w+;/, "") : `stream:${flujo}`}\r\n`;
    /*
     * Una conexión queda con el canal y el flujo del primer pedido que llevó: pedirle después otro
     * entrega lo mismo de antes (medido el 1/12: dos pedidos distintos, la misma imagen). Se prefiere
     * la que ya llevó este mismo canal y flujo; si no, una sin estrenar; y si no queda ninguna, se
     * le pide al equipo un número de conexión nuevo para la que hace más que no se usa.
     */
    const clave = `${canal}/${flujo}`;
    const libres = (c.ociosas || []).filter((x) => !x.s.destroyed && !x.ocupada && x.conexion);
    const su = libres.find((x) => x.lleva === clave) || libres.find((x) => !x.lleva) || libres.sort((a, b) => (a.usada || 0) - (b.usada || 0))[0];
    if (!su) {
        /*
         * Sin ninguna (7/12, cámara suelta): antes de darse por vencido se le PIDE una al equipo. El pedido «Passive»
         * es justamente eso; si el equipo abre una conexión nueva, entra sola por alConectar y queda atada.
         */
        if (!(c.ociosas || []).some((x) => !x.s.destroyed && x.conexion) && Date.now() - (c.pidioSub || 0) > 20_000) {
            c.pidioSub = Date.now(); const antes = (c.ociosas || []).length;
            const r = await c.f4(PASIVA).catch((e) => String(e && e.message));
            for (let i = 0; i < 16 && !(c.ociosas || []).some((x) => !x.s.destroyed && x.conexion && !x.ocupada); i++) await new Promise((ok) => setTimeout(ok, 250));
            dice(`${c.nombre}: sin conexiones de video, se le pidió una → ${String(r).replace(/\s+/g, " ").slice(0, 90)} · llegaron ${(c.ociosas || []).length - antes}`);
            if ((c.ociosas || []).some((x) => !x.s.destroyed && x.conexion && !x.ocupada)) return abrirVivo(c, canal, flujo, alVideo, extra);
        }
        throw new Error("no le quedan conexiones libres para el video");
    }
    su.ocupada = true; su.usada = Date.now();
    if (su.lleva && su.lleva !== clave && process.env.DAHUA_REUSO !== "mismo") {
        const r = await c.f4(PASIVA); const id = (r.match(/ConnectionID:(\d+)/) || [])[1];
        const a = id ? await su.f4(`Method:GetParameterNames\r\nParameterName:Dahua.Device.Network.ControlConnection.AckSubChannel\r\nSessionID:${c.sesion}\r\nConnectionID:${id}\r\n`) : "";
        if (!/FaultCode:OK/.test(a)) { su.ocupada = false; throw new Error("la conexión de video no se pudo reusar"); }
        su.conexion = id;
    }
    su.lleva = clave;
    try {
        su.alVideo = alVideo;
        const r = await c.f4(orden(1, su.conexion));
        if (!/FaultCode:OK/.test(r)) throw new Error("el equipo no entrega ese canal en vivo");
        const v = { deviceId: c.deviceId, canal, flujo, desde: Date.now() }; vivos.add(v);
        let cortado = false;
        // Al cortar se sacan los avisos de cierre: quedaban uno por cada vivo abierto, colgados del canal
        // principal para siempre (3/12: el proceso crecía hasta los 200 MB y pm2 lo reiniciaba, cortando
        // el video de toda la instalación cada 12 minutos con la pared de cámaras abierta).
        // Lo mismo con los avisos que cuelga quien pidió el vivo (`alCerrarse`): quedaban para siempre, uno por vivo
        // (10/12: «11 close listeners added to [Socket]» a cada rato, y el proceso otra vez arriba de 290 MB).
        const avisos = [];
        const cortar = () => { if (cortado) return; cortado = true; vivos.delete(v); su.alVideo = null; su.s.off("close", cortar); c.s.off("close", cortar); for (const f of avisos.splice(0)) { su.s.off("close", f); c.s.off("close", f); } c.f4(orden(0, su.conexion)).then(() => { su.ocupada = false; }); };
        su.s.once("close", cortar); c.s.once("close", cortar);
        return { cortar, alCerrarse: (f) => { avisos.push(f); su.s.once("close", f); c.s.once("close", f); } };
    } catch (e) { su.alVideo = null; su.ocupada = false; throw e; }
}

/**
 * La GRABACIÓN de un canal desde un instante, de corrido y siguiendo de un archivo al otro. Se lee
 * tan rápido como dé el enlace (no en tiempo real): quien la reproduce la tiene antes de mirarla.
 */
async function grabacionSeguida(c, canal, desdeMs, hastaMs, alPedazo, sigue) {
    const b = await c.llamar("mediaFileFind.factory.create"); const buscador = b && b.result; if (!buscador) throw new Error("el equipo no deja buscar grabaciones");
    let infos = [];
    try {
        await c.llamar("mediaFileFind.findFile", { condition: { Channel: canal - 1, StartTime: await horaDelEquipo(c, desdeMs - 5000), EndTime: await horaDelEquipo(c, hastaMs + 5000), Types: ["dav"], Flags: ["*"], Events: ["*"] } }, buscador);
        const r = await c.llamar("mediaFileFind.findNextFile", { count: 16 }, buscador); infos = (r.params && r.params.infos) || [];
    } finally { c.llamar("mediaFileFind.destroy", null, buscador); }
    const ini = await horaDelEquipo(c, desdeMs), fin = await horaDelEquipo(c, hastaMs);
    const sirven = infos.filter((i) => i.FilePath && i.EndTime > ini && i.StartTime < fin && !/extra/i.test(i.VideoStream || "")).sort((x, y) => (x.StartTime < y.StartTime ? -1 : 1));
    if (!sirven.length) { const e = new Error("no hay grabación de ese canal en ese momento"); e.sinGrabacion = true; throw e; }
    let total = 0;
    for (const info of sirven) {
        if (!sigue()) break;
        const a = c.sinArchivos ? null : await c.llamar("mediaFile.factory.create"); const archivo = a && a.result;
        if (!archivo && (c.sinArchivos || noLeeArchivos(a))) {
            c.sinArchivos = true;
            total += await porReproduccion(c, canal, info, info.StartTime >= ini ? info.StartTime : ini, info.EndTime <= fin ? info.EndTime : fin, alPedazo, sigue);
            continue;
        }
        if (!archivo) throw new Error("el equipo no deja leer archivos");
        try {
            const ab = await c.llamar("mediaFile.open", { filename: info.FilePath }, archivo); if (!ab.result) continue;
            const posDe = async (t) => { const s = await c.llamar("mediaFile.seekByTime", { time: t }, archivo); if (!s.result) return null; const p = await c.llamar("mediaFile.getPosition", null, archivo); return p.params && Number.isFinite(p.params.position) ? p.params.position : null; };
            let hasta = info.EndTime <= fin ? null : await posDe(fin);
            if (hasta == null) { const l = await c.llamar("mediaFile.getLength", null, archivo); hasta = (l.params && l.params.length) || 0; }
            // El último movimiento deja el archivo parado en el arranque: de ahí se lee.
            const desde = await posDe(info.StartTime >= ini ? info.StartTime : ini);
            if (desde == null) continue;
            if (hasta <= desde) continue;
            total += await leerRango(c, info.FilePath, desde, desde + Math.min(hasta - desde, 600e6), alPedazo, sigue);
        } finally { await c.llamar("mediaFile.close", null, archivo); c.llamar("mediaFile.destroy", null, archivo); }
    }
    if (!total) { const e = new Error("la grabación todavía no llega a ese instante"); e.sinGrabacion = true; throw e; }
    return total;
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
            // Desde un poco antes (el corte arranca en el cuadro clave anterior) hasta apenas pasado el evento: queda el último cuadro.
            try { return await cuadroDe((await tramoDeGrabacion(c, canal, instanteMs - 1500, instanteMs + 400)).dav); }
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
                rechazo: frenos.has(deviceId), paraVideo: vivo ? (c.ociosas || []).filter((x) => !x.s.destroyed && x.conexion).length : 0, sobrante: vivo ? (c.ociosas || []).reduce((n, x) => n + (x.sobrante || 0), 0) : 0, sinAtar: vivo ? (c.ociosas || []).filter((x) => !x.s.destroyed && !x.conexion).length : 0,
            };
        }),
        desconocidos: [...desconocidos.values()].filter((d) => ahora - d.visto < 15 * 60_000 && !grabadorDe(d.id)).map((d) => ({ id: d.id, ip: d.ip, visto: new Date(d.visto).toISOString() })),
        subidas,
        video: { vivos: [...vivos].map((v) => ({ deviceId: v.deviceId, canal: v.canal, flujo: v.flujo, desde: new Date(v.desde).toISOString() })) },
        seguridad: { rechazadas, bloqueadas: [...faltas.entries()].filter(([, f]) => f.hasta > ahora).map(([ip, f]) => ({ ip, hasta: new Date(f.hasta).toISOString() })).slice(0, 50) },
    };
}

// El control: sólo desde la propia máquina. Lo usan la app (estado) y los drivers (llamadas por el canal).
http.createServer((q, r) => {
    // Si ya se contestó o quien pedía se fue, no se vuelve a contestar (2/12: el aviso «el canal no mandó
    // video» llegaba después de cerrado el pedido y dejaba una excepción en el registro).
    const fin = (c, o) => { if (r.headersSent || r.writableEnded || r.destroyed) return; r.writeHead(c, { "Content-Type": "application/json" }); r.end(JSON.stringify(o)); };
    const de = String(q.socket.remoteAddress || "");
    if (!(de === "127.0.0.1" || de === "::1" || de === "::ffff:127.0.0.1")) return fin(403, {});
    // Con la memoria del proceso (3/12): para ver de un vistazo si crece, sin ir a pm2. «conexiones»
    // cuenta todo lo que tiene abierto con los equipos; «vivos», los videos que alguien está mirando.
    if (q.method === "GET" && q.url === "/estado") {
        const m = process.memoryUsage(), mb = (n) => Math.round(n / 1048576);
        return fin(200, { ...estado(), proceso: { arribaMin: Math.round(process.uptime() / 60), memoriaMB: { total: mb(m.rss), js: mb(m.heapUsed), bufferes: mb(m.external + (m.arrayBuffers || 0)) }, vivos: vivos.size, porElPrincipal: [...subSinVideo].filter(([, h]) => h > Date.now()).map(([k]) => Number(k.split("/")[1])).sort((a, b) => a - b), conexiones: [...abiertas.values()].reduce((a, b) => a + b, 0) } });
    }
    if (q.method === "GET" && q.url === "/avisos") return fin(200, avisos);
    /*
     * El vivo de un canal: GET /vivo/<grabador>/<canal>/<0|1>[?dhav=1]. Sale el video tal cual lo manda
     * la cámara (H.265 o H.264 sin envoltorio, que es lo que go2rtc lee solo), desde el primer cuadro
     * clave. Con ?dhav=1, el flujo DHAV entero. Se corta cuando quien lee cierra.
     */
    const mv = q.method === "GET" && /^\/vivo\/([\w-]+)\/(\d+)\/([01])(\?.*)?$/.exec(q.url);
    if (mv) {
        const c = canales.get(mv[1]);
        if (!c || !c.desde || c.s.destroyed) return fin(503, { error: "Ese grabador no tiene el canal abierto." });
        const entero = /dhav=1/.test(mv[4] || ""); let arranco = false, cabeza = false, v = null, cerrado = false;
        const mandar = (b) => { if (!cabeza) { cabeza = true; r.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" }); } if (r.writableLength < 2e6) r.write(b); };
        const partir = partidorDhav((tipo, carga0, cuadro) => {
            if (tipo !== 0xfd && tipo !== 0xfc && tipo !== 0xfe) { if (entero && arranco) mandar(cuadro); return; }
            const carga = tipo === 0xfd ? sinSeiInicial(carga0) : carga0;
            if (!arranco) {
                if (tipo !== 0xfd) return; arranco = true;
                // El primer cuadro clave va dos veces: go2rtc gasta el primero en reconocer el video y
                // recién arranca con el siguiente, que en una cámara de pocos cuadros tarda segundos
                // (y el navegador recibía un 500 por la espera).
                if (!entero) mandar(carga);
            }
            mandar(entero ? cuadro : carga);
        });
        const cerrar = () => { if (cerrado) return; cerrado = true; if (v) v.cortar(); try { r.end(); } catch { } };
        q.on("close", cerrar); r.on("close", cerrar);
        const extra = process.env.DAHUA_REGISTRO_PRUEBAS ? ((mv[4] || "").match(/extra=([^&]+)/) || [])[1] : null;
        // ?crudo=1: los bytes tal como llegan del equipo, sin partir en cuadros (para diagnosticar un canal
        // que «parece una foto»: si acá hay más que cuadros clave, el que pierde es el partidor).
        const crudo = /crudo=1/.test(mv[4] || "");
        /*
         * Un canal cuyo SUBFLUJO no trae video aunque el principal sí (3/12, SST, canal 36: el grabador
         * lo da por conectado y por el secundario no manda un solo cuadro). A los 4 s sin video se pide
         * el principal por la misma respuesta: pesa más, pero el operador ve la cámara en vez de un 500.
         */
        /*
         * Y se RECUERDA (3/12, a la noche: en dos horas el canal 4 pasó 73 veces por el respaldo y el
         * 11, 60: cada foto y cada vivo de esas cámaras esperaba 4 s para enterarse de lo mismo). Un
         * canal que tuvo que ir por el principal va directo por el principal durante 10 minutos; pasado
         * eso se le vuelve a probar el subflujo, por si volvió.
         */
        let respaldo = false;
        const claveSub = `${c.deviceId}/${mv[2]}`, pedidoSub = Number(mv[3]) === 1 && !crudo;
        const directoAlPrincipal = pedidoSub && (subSinVideo.get(claveSub) || 0) > Date.now();
        if (pedidoSub && !directoAlPrincipal) setTimeout(() => {
            if (arranco || cerrado || cabeza) return;
            respaldo = true;
            const viejo = v; v = null; if (viejo) viejo.cortar();
            abrirVivo(c, Number(mv[2]), 0, partir, null).then((x) => {
                v = x; if (cerrado) { x.cortar(); return; }
                x.alCerrarse(cerrar);
                // Se recuerda sólo si el principal SÍ trajo video: una cámara que no manda nada por ninguno
                // de los dos no es «sin subflujo», es una cámara caída, y hay que seguir probándole los dos.
                setTimeout(() => {
                    if (!arranco) return;
                    if (!subSinVideo.has(claveSub)) dice(`${c.nombre}: el canal ${mv[2]} no manda video por el subflujo, va el principal (se recuerda 10 min)`);
                    subSinVideo.set(claveSub, Date.now() + 10 * 60_000);
                }, 6000).unref();
            }).catch(() => { });
        }, 4000).unref();
        // Si el subflujo sí trajo video, se olvida la marca.
        if (pedidoSub && !directoAlPrincipal && subSinVideo.has(claveSub)) setTimeout(() => { if (arranco && !respaldo) { subSinVideo.delete(claveSub); dice(`${c.nombre}: el canal ${mv[2]} volvió a mandar video por el subflujo`); } }, 3900).unref();
        abrirVivo(c, Number(mv[2]), directoAlPrincipal ? 0 : Number(mv[3]), crudo ? (d) => { arranco = true; mandar(d); } : partir, extra ? decodeURIComponent(extra) : null).then((x) => { if (respaldo) x.cortar(); else { v = x; if (cerrado) x.cortar(); else x.alCerrarse(cerrar); } setTimeout(() => { if (!arranco) { if (!cabeza) fin(504, { error: "el canal no mandó video" }); cerrar(); } }, 12_000).unref(); })
            .catch((e) => {
                if (!cabeza) fin(503, { error: e.message }); cerrado = true;
                /*
                 * Sin conexión útil para el video (3/12: amaneció con 14 de 65, todas ya usadas por otro
                 * canal, y pedirles otro canal no anda: toda la instalación sin vivo hasta reiniciar a
                 * mano). El equipo sólo abre conexiones al entrar, así que se lo hace entrar de nuevo:
                 * 12 s de corte y vuelve con las 65. No más de una vez cada tres minutos.
                 */
                // Sólo si no tiene NINGUNA: con todas ocupadas (una cámara de dos lentes vista en dos pantallas) cortarla tira lo que sí anda.
                const ninguna = !(c.ociosas || []).some((x) => !x.s.destroyed && x.conexion);
                if ((/no se pudo reusar/.test(e.message) || (/no le quedan conexiones/.test(e.message) && ninguna)) && Date.now() - (cortePorVideo.get(c.deviceId) || 0) > 180_000) {
                    cortePorVideo.set(c.deviceId, Date.now());
                    dice(`${c.nombre || c.deviceId}: sin conexiones útiles para el video (${e.message}), se corta para que entre de nuevo`);
                    try { c.s.destroy(); } catch { }
                }
            });
        return;
    }
    // Qué tiene grabado un canal entre dos instantes: GET /tramos/<grabador>/<canal>?desde=<ms>&hasta=<ms> → { tramos: [[desdeMs, hastaMs]] }
    const mt = q.method === "GET" && /^\/tramos\/([\w-]+)\/(\d+)\?desde=(\d+)&hasta=(\d+)$/.exec(q.url);
    if (mt) {
        const c = canales.get(mt[1]);
        if (!c || !c.desde || c.s.destroyed) return fin(503, { error: "Ese grabador no tiene el canal abierto." });
        (async () => {
            const b = await c.llamar("mediaFileFind.factory.create"); const buscador = b && b.result; if (!buscador) throw new Error("el equipo no deja buscar grabaciones");
            const tramos = [];
            try {
                const ok = await c.llamar("mediaFileFind.findFile", { condition: { Channel: Number(mt[2]) - 1, StartTime: await horaDelEquipo(c, Number(mt[3])), EndTime: await horaDelEquipo(c, Number(mt[4])), Types: ["dav"], Flags: ["*"], Events: ["*"] } }, buscador);
                const aMs = (t) => Date.parse(String(t).replace(" ", "T") + "Z") - c.desfase.ms;
                // De a 48 y no de a 100 (11/12): la lista viaja en un solo mensaje y un XVR chico no manda
                // uno de más de ~32 KB — con 100 archivos (canal con mucho movimiento) no contestaba
                // nunca, el pedido vencía a los 15 s y el canal figuraba «sin grabación» teniendo el disco lleno.
                const DE_A = 48;
                for (let vuelta = 0; ok.result && vuelta < 60; vuelta++) {
                    const r = await c.llamar("mediaFileFind.findNextFile", { count: DE_A }, buscador); const infos = (r.params && r.params.infos) || [];
                    if (r.result === false) throw new Error((r.error && r.error.message) || "el equipo no devolvió la lista de grabaciones");
                    for (const i of infos) if (!/extra/i.test(i.VideoStream || "") && i.StartTime && i.EndTime) tramos.push([aMs(i.StartTime), aMs(i.EndTime)]);
                    if (infos.length < DE_A) break;
                }
            } finally { c.llamar("mediaFileFind.destroy", null, buscador); }
            tramos.sort((x, y) => x[0] - y[0]);
            fin(200, { tramos });
        })().catch((e) => fin(503, { error: e.message }));
        return;
    }
    // La grabación de un canal, de corrido: GET /grabacion/<grabador>/<canal>?desde=<ms>&hasta=<ms>. Sale DHAV.
    const mg = q.method === "GET" && /^\/grabacion\/([\w-]+)\/(\d+)\?desde=(\d+)&hasta=(\d+)$/.exec(q.url);
    if (mg) {
        const c = canales.get(mg[1]);
        if (!c || !c.desde || c.s.destroyed) return fin(503, { error: "Ese grabador no tiene el canal abierto." });
        let cabeza = false, vivo = true; q.on("close", () => { vivo = false; }); r.on("close", () => { vivo = false; });
        grabacionSeguida(c, Number(mg[2]), Number(mg[3]), Number(mg[4]), async (b) => {
            if (!cabeza) {
                // El códec va en la cabecera (se mira el primer cuadro): quien arma el MP4 sabe si puede pasarlo tal cual.
                cabeza = true; const i = b.indexOf(Buffer.from([0, 0, 0, 1])); const n = i >= 0 && i < 400 ? b[i + 4] : -1;
                const codec = n < 0 ? "" : (((n >> 1) & 0x3f) >= 32 && ((n >> 1) & 0x3f) <= 34) || ((((n >> 1) & 0x3f) === 39 || ((n >> 1) & 0x3f) === 40) && b[i + 5] === 1) ? "hevc" : (n & 0x1f) === 7 || (n & 0x1f) === 9 ? "h264" : "";
                // Y la hora del primer cuadro (el envoltorio la trae, al segundo): el corte arranca en un cuadro clave, no donde se pidió.
                let inicio = "";
                if (b.length >= 24 && b.toString("latin1", 0, 4) === "DHAV" && c.desfase) {
                    const v = b.readUInt32LE(16), t = Date.UTC((v >>> 26) + 2000, ((v >>> 22) & 15) - 1, (v >>> 17) & 31, (v >>> 12) & 31, (v >>> 6) & 63, v & 63);
                    if (Number.isFinite(t)) inicio = String(t - c.desfase.ms);
                }
                r.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Codec": codec, "X-Inicio-Ms": inicio });
            }
            if (!r.write(b) && vivo) await new Promise((ok) => { const f = () => { r.off("drain", f); r.off("close", f); ok(); }; r.once("drain", f); r.once("close", f); });
        }, () => vivo).then(() => { try { r.end(); } catch { } })
            .catch((e) => { if (!cabeza) fin(e.sinGrabacion ? 404 : 503, { error: e.message }); else { try { r.end(); } catch { } } });
        return;
    }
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
// A los 30 s de arrancar ya volvieron los que iban a volver enseguida: se anota qué dejó el reinicio (lib-cortes.js).
const ultimosAlArrancar = Cortes.ultimosContactos(prisma).catch(() => null);
setTimeout(async () => anotarCorte(Cortes.alArrancar(prisma, { via: "dahua", ultimos: await ultimosAlArrancar, equipos: Object.keys(ajuste.equipos || {}).map((deviceId) => { const c = canales.get(deviceId); return { deviceId, conectadoDesde: c && c.desde ? c.desde : null, ip: c ? c.ip : null }; }) })), 30_000).unref();
process.on("uncaughtException", (e) => dice(`excepción: ${e && e.message}`));
process.on("unhandledRejection", (e) => dice(`promesa: ${e && e.message}`));
