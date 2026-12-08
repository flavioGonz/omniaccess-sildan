// Captura el snapshot de la cámara de intrusión (directo a la cámara por su IP) y lo sube
// al bucket MinIO "intrusion", separado de LPR/Face. Actualiza Detection.snapshotPath.
const http = require("http");
const crypto = require("crypto");
const { PrismaClient } = require("@prisma/client");
const { uploadToS3 } = require("./lib-s3");
// Claves de los equipos cifradas en la base: se leen descifradas (lib-cifrado-datos, punto 5).
const prisma = require("./lib-cifrado-datos").enPrisma(new PrismaClient());

const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");

/*
 * Dónde va cada cosa en el bucket `intrusion` (1/12): por día, `AAAA/MM/DD/<detección>.<ext>`, en la
 * hora del sitio (UTC-3, sin horario de verano). Antes iba todo suelto en la raíz: con miles de
 * eventos no había forma de mirar «lo de ayer» desde el propio MinIO ni de sacar un día entero. La
 * foto (.jpg) y la ficha del evento (.json) llevan el mismo nombre, así una se encuentra desde la
 * otra. Las fotos que ya estaban en la raíz se siguen sirviendo: la ruta vive en Detection.snapshotPath.
 */
function claveDe(detId, ext, cuando = new Date()) {
    const t = new Date(new Date(cuando).getTime() - 3 * 3600 * 1000);
    const dos = (n) => String(n).padStart(2, "0");
    return `${t.getUTCFullYear()}/${dos(t.getUTCMonth() + 1)}/${dos(t.getUTCDate())}/${detId}.${ext}`;
}

/*
 * La ficha del evento, al lado de su foto (1/12, Mauricio: «usar bien MinIO, con su propio bucket,
 * guardar los eventos de intrusión también»). La base sigue siendo de donde lee la aplicación; esto
 * es la copia que vive con la evidencia: qué pasó, dónde, a qué hora y con qué foto, legible sin la
 * aplicación. Si falla no se pierde nada (el evento ya está en la base): se avisa en el log.
 */
async function guardarFichaEvento(ficha) {
    try {
        if (!ficha || !ficha.id) return null;
        const cuerpo = Buffer.from(JSON.stringify({ version: 1, ...ficha }, null, 2), "utf8");
        return await uploadToS3(cuerpo, claveDe(ficha.id, "json", ficha.timestamp || new Date()), "application/json", "intrusion");
    } catch (e) { console.log(`[captura] no se pudo guardar la ficha del evento ${ficha && ficha.id}: ${e && e.message}`); return null; }
}

function parseWWW(h) { const o = {}; (h || "").replace(/(\w+)=(?:"([^"]*)"|([^,]*))/g, (m, k, q, v) => { o[k] = q !== undefined ? q : (v || "").trim(); return m; }); return o; }
function digestHeader(user, pass, method, uri, wa) {
    const p = parseWWW(wa); const nc = "00000001", cnonce = crypto.randomBytes(8).toString("hex");
    const ha1 = md5(`${user}:${p.realm}:${pass}`), ha2 = md5(`${method}:${uri}`);
    const qop = p.qop ? p.qop.split(",")[0] : undefined;
    const resp = qop ? md5(`${ha1}:${p.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
    let h = `Digest username="${user}", realm="${p.realm}", nonce="${p.nonce}", uri="${uri}", response="${resp}"`;
    if (p.opaque) h += `, opaque="${p.opaque}"`;
    if (qop) h += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
    return h;
}
function getBinary(ip, path, user, pass, timeout = 3500, port = 80) {
    return new Promise((resolve) => {
        const doReq = (auth) => {
            const req = http.request({ host: ip, port, path, method: "GET", timeout, headers: auth ? { Authorization: auth } : {} }, (res) => {
                if (res.statusCode === 401 && !auth) {
                    const wa = res.headers["www-authenticate"]; res.resume();
                    if (wa) doReq(digestHeader(user, pass, "GET", path, wa)); else resolve(null);
                    return;
                }
                if (res.statusCode !== 200) { res.resume(); return resolve(null); }
                const chunks = []; res.on("data", (c) => chunks.push(c)); res.on("end", () => resolve(Buffer.concat(chunks))); res.on("error", () => resolve(null));
            });
            req.on("timeout", () => { try { req.destroy(); } catch {} resolve(null); });
            req.on("error", () => resolve(null));
            req.end();
        };
        doReq(null);
    });
}

// Captura directa a la cámara por su IP (Hik ISAPI picture / Dahua snapshot.cgi) y sube a intrusion.
async function captureForDevice(dev, detId) {
    try {
        if (!dev || !dev.ip) return null;
        const brand = String(dev.brand || "").toUpperCase();
        const user = dev.username || "admin", pass = dev.password || "";
        const path = brand === "DAHUA" ? "/cgi-bin/snapshot.cgi?channel=1" : "/ISAPI/Streaming/channels/101/picture";
        // El puerto web de la ficha (21/10): los equipos detrás de un NAT no siempre están en el 80.
        const host = String(dev.ip).replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
        const buf = await getBinary(host, path, user, pass, 3500, Number(dev.httpPort) || 80);
        if (!buf || buf.length < 1000) return null;
        const p = await uploadToS3(buf, claveDe(detId, "jpg"), "image/jpeg", "intrusion");
        await prisma.detection.update({ where: { id: detId }, data: { snapshotPath: p } }).catch(() => {});
        return p;
    } catch (e) { return null; }
}

/*
 * La foto de un canal pedida al GRABADOR (Dahua: /cgi-bin/snapshot.cgi?channel=N, canal desde 1).
 * Las cámaras detrás de un NVR remoto tienen IP privada (192.168.x del sitio): pedirles la foto a
 * ellas no llega nunca, y por eso los eventos de intrusión de un NVR Dahua quedaban sin imagen
 * (SST, 1/12: 21 eventos, 0 fotos). El NVR sí contesta, en 2 a 6 s.
 */
async function captureViaNvr(nvr, canal, detId) {
    try {
        if (!nvr || !nvr.ip || !(canal > 0)) return null;
        const host = String(nvr.ip).replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
        const esJpeg = (b) => !!b && b.length >= 1000 && b[0] === 0xff && b[1] === 0xd8;
        const pedir = () => getBinary(host, `/cgi-bin/snapshot.cgi?channel=${canal}`, nvr.username || "admin", nvr.password || "", 15000, Number(nvr.httpPort) || 80);
        // Un segundo intento: con varios eventos juntos el grabador a veces no contesta el primero.
        let buf = await pedir();
        if (!esJpeg(buf)) buf = await pedir();
        if (!esJpeg(buf)) { console.log(`[captura] ${nvr.name || host} canal ${canal}: el grabador no dio la foto (${buf ? buf.length + " bytes" : "sin respuesta"})`); return null; }
        const p = await uploadToS3(buf, claveDe(detId, "jpg"), "image/jpeg", "intrusion");
        await prisma.detection.update({ where: { id: detId }, data: { snapshotPath: p } }).catch(() => {});
        return p;
    } catch (e) { console.log(`[captura] canal ${canal}: ${e && e.message}`); return null; }
}

/*
 * La foto sacada de la GRABACIÓN del grabador por su canal de registro automático
 * (dahua-registro.js): no necesita llegar al grabador, así que sirve también cuando el sitio no
 * tiene puertos abiertos o el grabador no contesta el snapshot.
 */
const REGISTRO = `http://127.0.0.1:${process.env.DAHUA_REGISTRO_CONTROL || 8557}`;
async function captureViaRegistro(nvr, canal, detId, instanteMs, sufijo = "") {
    try {
        if (!nvr || !nvr.id || !(canal > 0)) return null;
        const r = await fetch(`${REGISTRO}/foto`, { method: "POST", body: JSON.stringify({ deviceId: nvr.id, canal, instanteMs: instanteMs || Date.now() }), signal: AbortSignal.timeout(60000) });
        if (!r.ok) { const j = await r.json().catch(() => null); if (j && j.error && !/canal abierto/.test(j.error)) console.log(`[captura] ${nvr.name || nvr.id} canal ${canal} por registro: ${j.error}`); return null; }
        const buf = Buffer.from(await r.arrayBuffer());
        if (!(buf.length >= 1000 && buf[0] === 0xff && buf[1] === 0xd8)) return null;
        // Con sufijo queda en otro archivo: quien ya mostraba la foto anterior ve que cambió y la vuelve a pedir.
        const p = await uploadToS3(buf, claveDe(`${detId}${sufijo}`, "jpg"), "image/jpeg", "intrusion");
        await prisma.detection.update({ where: { id: detId }, data: { snapshotPath: p } }).catch(() => {});
        return p;
    } catch (e) { return null; }
}

/** La foto de un canal de un equipo Hikvision que entra por ISUP (hik-registro.js): se la pide al equipo por su túnel. */
const ISUP = `http://127.0.0.1:${process.env.HIK_ISUP_CONTROL || 8558}`;
async function captureViaIsup(nvr, canal, detId, instanteMs = 0, sufijo = "") {
    try {
        if (!nvr || !nvr.id || !(canal > 0)) return null;
        // Con `instanteMs`, el cuadro de ese instante sacado de la grabación (8/12); sin él, uno del vivo.
        const r = await fetch(`${ISUP}/foto?deviceId=${encodeURIComponent(nvr.id)}&canal=${canal}${instanteMs ? `&instante=${Math.floor(instanteMs)}` : ""}`, { signal: AbortSignal.timeout(instanteMs ? 45000 : 15000) });
        if (!r.ok) { const j = await r.json().catch(() => null); if (!instanteMs || !/todavía no llega|en espera/.test((j && j.error) || "")) console.log(`[captura] ${nvr.name || nvr.id} canal ${canal} por ISUP: ${(j && j.error) || r.status}`); return null; }
        const buf = Buffer.from(await r.arrayBuffer());
        if (!(buf.length >= 1000 && buf[0] === 0xff && buf[1] === 0xd8)) return null;
        const p = await uploadToS3(buf, claveDe(`${detId}${sufijo}`, "jpg"), "image/jpeg", "intrusion");
        await prisma.detection.update({ where: { id: detId }, data: { snapshotPath: p } }).catch(() => {});
        return p;
    } catch (e) { return null; }
}

/*
 * La foto sacada del vivo que go2rtc ya tiene armado para la cámara (`lpr_<id>`, el subflujo): es
 * lo que usa /api/snapshot y contesta en uno o dos segundos. Va primero porque el grabador, pedido
 * por snapshot.cgi, no siempre responde (SST, 1/12: los canales 11 y 36 no dieron foto en dos
 * intentos de 15 s mientras otros tardaban 2 a 7 s).
 */
const GO2RTC = (process.env.GO2RTC_API || "http://127.0.0.1:1984").replace(/\/$/, "");
async function captureViaGo2rtc(camId, detId) {
    try {
        if (!camId) return null;
        const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=lpr_${encodeURIComponent(camId)}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
        if (!r.ok) return null;
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length < 1000 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
        const p = await uploadToS3(buf, claveDe(detId, "jpg"), "image/jpeg", "intrusion");
        await prisma.detection.update({ where: { id: detId }, data: { snapshotPath: p } }).catch(() => {});
        return p;
    } catch (e) { return null; }
}

/*
 * El ENTORNO del evento (3/12, Mauricio: «si una cámara tiene cámaras de visual track agregadas,
 * cuando un evento ocurre debe traer de la cámara principal y de las de visual track, para ver el
 * entorno»). En el mismo instante en que llega el evento se saca un cuadro del vivo de cada cámara
 * vecina (las del seguimiento visual de la que disparó) y se guarda al lado de la foto del evento,
 * con un nombre que se puede calcular: <evento>-e-<vecina>.jpg. Así la bandeja las muestra sin
 * esperar a nadie. Los enlaces se leen cada minuto, no en cada evento.
 */
let enlacesVT = { t: 0, v: {} };
async function vecinasDe(camId) {
    if (!camId) return [];
    if (Date.now() - enlacesVT.t > 60_000) {
        try { const r = await prisma.setting.findUnique({ where: { key: "VISUAL_TRACK_LINKS" } }); enlacesVT = { t: Date.now(), v: JSON.parse((r && r.value) || "{}") || {} }; }
        catch { enlacesVT = { t: Date.now(), v: enlacesVT.v || {} }; }
    }
    const a = Array.isArray(enlacesVT.v[camId]) ? enlacesVT.v[camId] : [];
    return [...new Set(a.map((l) => l && String(l.to)).filter((x) => x && /^[\w-]{1,100}$/.test(x) && x !== camId))].slice(0, 6);
}
const claveEntorno = (detId, vecinaId, cuando) => claveDe(`${detId}-e-${vecinaId}`, "jpg", cuando);
async function capturarEntorno(detId, cuando, camId) {
    const vecinas = await vecinasDe(camId);
    if (!vecinas.length) return 0;
    const hechas = await Promise.all(vecinas.map(async (v) => {
        try {
            const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=lpr_${encodeURIComponent(v)}`, { cache: "no-store", signal: AbortSignal.timeout(9000) });
            if (!r.ok) return 0;
            const buf = Buffer.from(await r.arrayBuffer());
            if (buf.length < 1000 || buf[0] !== 0xff || buf[1] !== 0xd8) return 0;
            await uploadToS3(buf, claveEntorno(detId, v, cuando), "image/jpeg", "intrusion");
            return 1;
        } catch { return 0; }
    }));
    return hechas.reduce((a, b) => a + b, 0);
}

/** Guardar como foto del evento una imagen que ya se tiene (la que mandó el propio grabador). */
async function guardarFotoDe(detId, buf) {
    if (!(buf && buf.length >= 1000 && buf[0] === 0xff && buf[1] === 0xd8)) return null;
    const p = await uploadToS3(buf, claveDe(detId, "jpg"), "image/jpeg", "intrusion");
    await prisma.detection.update({ where: { id: detId }, data: { snapshotPath: p } }).catch(() => {});
    return p;
}

module.exports = { capturarEntorno, vecinasDe, captureForDevice, captureViaNvr, captureViaGo2rtc, captureViaRegistro, captureViaIsup, guardarFotoDe, guardarFichaEvento, claveDe };
