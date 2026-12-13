/**
 * El proceso que saca las fotos de los timelapses (12/12/2026, openspec timelapse, etapa 1).
 *
 * Cada vuelta mira qué timelapses están prendidos y, para el instante de la grilla que toca
 * (lib-timelapse.js), saca la foto de cada cámara que todavía no la tiene. La foto sale del vivo que
 * go2rtc ya tiene de cada cámara (`lpr_<id>_hd`, y si no entrega, el subflujo): por eso sirve igual
 * para cualquier marca y para las tres vías —dirección, P2P de Dahua e ISUP de Hikvision—, que es lo
 * que pidió Mauricio. Va al cubo `timelapse` del almacén y queda una fila por foto.
 *
 * Reglas de este proceso, cada una por algo:
 *  · DE A UNA: go2rtc saca la foto decodificando un cuadro con ffmpeg, y el servidor de SST tiene la CPU
 *    justa (11/12: 90 % con una grilla abierta). Nunca hay dos fotos sacándose a la vez.
 *  · Un hueco se ANOTA (estado FALTA, con el motivo) en vez de callarse: la pantalla lo muestra, y la
 *    etapa que sigue lo va a ir a buscar a la grabación.
 *  · Hay un TOPE de espacio (TIMELAPSE_TOPE_GB, 10 GB si no se puso otro): al pasarlo deja de sacar fotos
 *    y lo dice en su estado. No borra nada por su cuenta: borrar fotos de un timelapse lo decide una persona.
 *  · Con la característica apagada (FUNC_TIMELAPSE) no hace nada.
 */
"use strict";
require("dotenv").config({ path: require("path").join(__dirname, ".env") });
const { PrismaClient } = require("@prisma/client");
const prisma = require("./lib-cifrado-datos").enPrisma(new PrismaClient());
const T = require("./lib-timelapse");
const s3lib = require("./lib-s3");
const { PutObjectCommand, GetObjectCommand, CreateBucketCommand, HeadBucketCommand } = require("@aws-sdk/client-s3");
const V = require("./lib-timelapse-video");
const fs = require("fs"), os = require("os"), path = require("path");

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";
// 13/12: el flujo principal de un canal de grabador con enlace flojo tardó más de 20 s en dar un cuadro, y la foto
// caía al subflujo (704×576). Se le da más tiempo al principal: la calidad del video depende de esto.
const VUELTA_MS = 15_000, FOTO_ESPERA_MS = 45_000, FOTO_ESPERA_SUB_MS = 20_000, ESTADO = "TIMELAPSE_ESTADO";
const log = (...a) => console.log(new Date().toISOString(), "[timelapse]", ...a);
const contadores = { fotos: 0, faltas: 0, bytes: 0, ultimaMs: null, ultimoError: null };
let cubo = false, usado = { bytes: 0, t: 0 }, frenado = null;

async function asegurarCubo(s3) {
    if (cubo) return;
    try { await s3.send(new HeadBucketCommand({ Bucket: T.BUCKET })); }
    catch { await s3.send(new CreateBucketCommand({ Bucket: T.BUCKET })); log(`cubo «${T.BUCKET}» creado`); }
    cubo = true;
}

/*
 * LA FOTO DEL FLUJO PRINCIPAL, DIRECTO DEL EQUIPO (13/12/2026). Medido ese día con el grabador de Avedil: go2rtc
 * no llegaba a dar un cuadro del principal («read tcp… i/o timeout») y la foto caía al subflujo de 352×288, pero
 * ffmpeg hablando directo con el mismo grabador, por TCP y con paciencia, trajo el cuadro de 2560×1440. Para un
 * timelapse no hace falta que el video arranque rápido: hace falta UNA foto buena. Así que si la fuente del
 * principal es RTSP, se le pide el cuadro a ella; lo de go2rtc queda para las otras vías (P2P, ISUP) y de respaldo.
 */
const { spawn } = require("child_process");
async function fuenteRtsp(flujo) {
    try {
        const r = await fetch(`${GO2RTC}/api/streams?src=${encodeURIComponent(flujo)}`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) return null;
        const u = ((await r.json()).producers || []).map((p) => String(p.url || "")).find((x) => /^rtsps?:\/\//i.test(x));
        return u ? u.split("#")[0] : null;
    } catch { return null; }
}
function cuadroDirecto(url, esperaMs = 60_000) {
    return new Promise((ok) => {
        const h = spawn("nice", ["-n", "19", "ffmpeg", "-hide_banner", "-loglevel", "error", "-rtsp_transport", "tcp", "-timeout", String(esperaMs * 1000), "-i", url, "-frames:v", "1", "-q:v", "2", "-f", "image2", "-c:v", "mjpeg", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
        const partes = []; let listo = false;
        const fin = (b) => { if (listo) return; listo = true; clearTimeout(t); try { h.kill("SIGKILL"); } catch { /* ya terminó */ } ok(b); };
        const t = setTimeout(() => fin(null), esperaMs + 5000);
        h.stdout.on("data", (d) => partes.push(d));
        h.on("error", () => fin(null));
        h.on("close", () => { const b = Buffer.concat(partes); fin(b.length > 1000 && b[0] === 0xff && b[1] === 0xd8 ? b : null); });
    });
}

/** Un cuadro de la cámara: el principal directo del equipo si es RTSP; si no, el vivo de go2rtc (principal y, si no entrega, subflujo). → { jpeg } | { motivo } */
async function fotoDe(deviceId) {
    let motivo = "sin respuesta";
    const directa = await fuenteRtsp(`lpr_${deviceId}_hd`);
    if (directa) { const jpeg = await cuadroDirecto(directa); if (jpeg) return { jpeg, flujo: "directo" }; }
    // Si el equipo no dio el principal ni hablándole directo, go2rtc tampoco lo va a dar: se va derecho al subflujo.
    for (const flujo of directa ? [`lpr_${deviceId}`] : [`lpr_${deviceId}_hd`, `lpr_${deviceId}`]) {
        try {
            const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(flujo)}`, { signal: AbortSignal.timeout(flujo.endsWith("_hd") ? FOTO_ESPERA_MS : FOTO_ESPERA_SUB_MS) });
            if (!r.ok) { motivo = r.status === 404 ? "la cámara no tiene vivo cargado" : `el vivo contestó ${r.status}`; continue; }
            const jpeg = Buffer.from(await r.arrayBuffer());
            // Un JPEG de verdad empieza con FF D8 y pesa más que un kilobyte.
            if (jpeg.length > 1000 && jpeg[0] === 0xff && jpeg[1] === 0xd8) return { jpeg, flujo };
            motivo = "el vivo no entregó una imagen";
        } catch (e) { motivo = /timeout|aborted/i.test(String(e && e.message)) ? "la cámara no entregó imagen a tiempo" : String((e && e.message) || e).slice(0, 80); }
    }
    return { motivo };
}

async function medirUsado() {
    if (Date.now() - usado.t < 5 * 60_000) return usado.bytes;
    const r = await prisma.timelapseFoto.aggregate({ _sum: { bytes: true } }).catch(() => null);
    usado = { bytes: Number((r && r._sum.bytes) || 0), t: Date.now() };
    return usado.bytes;
}

async function vuelta() {
    const prendida = ((await prisma.setting.findUnique({ where: { key: "FUNC_TIMELAPSE" } }).catch(() => null)) || {}).value === "true";
    if (!prendida) return { prendida: false };
    const lista = await prisma.timelapse.findMany({ where: { activo: true } });
    if (!lista.length) return { prendida: true, activos: 0 };
    const tope = Math.max(1, Number(((await prisma.setting.findUnique({ where: { key: "TIMELAPSE_TOPE_GB" } }).catch(() => null)) || {}).value) || T.TOPE_GB_DEFECTO) * 1e9;
    const hay = await medirUsado();
    frenado = hay >= tope ? `Se llegó al tope de ${(tope / 1e9).toFixed(0)} GB de fotos: no se sacan más hasta que se libere espacio o se suba el tope.` : null;
    if (frenado) return { prendida: true, activos: lista.length };
    const { s3 } = await s3lib.clienteS3();
    await asegurarCubo(s3);
    for (const t of lista) {
        const inst = T.instanteQueToca(t, Date.now());
        if (inst == null) continue;
        const ya = new Set((await prisma.timelapseFoto.findMany({ where: { timelapseId: t.id, instante: new Date(inst) }, select: { deviceId: true } })).map((f) => f.deviceId));
        for (const deviceId of t.camaras) {
            if (ya.has(deviceId)) continue;
            // Si el instante ya quedó atrás (la vuelta se atrasó), esa foto no se saca tarde: sería de otro momento.
            if (Date.now() - inst > t.cadaSeg * 1000) break;
            const t0 = Date.now();
            const f = await fotoDe(deviceId);
            const base = { timelapseId: t.id, deviceId, instante: new Date(inst) };
            try {
                if (f.jpeg) {
                    const clave = T.claveDe(t.id, deviceId, inst);
                    await s3.send(new PutObjectCommand({ Bucket: T.BUCKET, Key: clave, Body: f.jpeg, ContentType: "image/jpeg" }));
                    await prisma.timelapseFoto.create({ data: { ...base, estado: "OK", clave, bytes: f.jpeg.length, ...(V.tamanoJpeg(f.jpeg.subarray(0, 65536)) || {}) } });
                    contadores.fotos++; contadores.bytes += f.jpeg.length; usado.bytes += f.jpeg.length; contadores.ultimaMs = Date.now() - t0;
                } else {
                    await prisma.timelapseFoto.create({ data: { ...base, estado: "FALTA", motivo: f.motivo } });
                    contadores.faltas++;
                }
            } catch (e) {
                // La fila única (timelapse, cámara, instante) ya existe: otra vuelta la escribió. No es un error.
                if (!/Unique constraint/i.test(String(e && e.message))) { contadores.ultimoError = String((e && e.message) || e).slice(0, 160); log("no se pudo guardar una foto:", contadores.ultimoError); }
            }
        }
    }
    return { prendida: true, activos: lista.length };
}

/*
 * EL VIDEO (13/12/2026, Mauricio: «sí, continuá»). De a UNO, en su propia vuelta para que armar un video no
 * frene las fotos: toma el pedido más viejo de la cola, baja las fotos de esa cámara y ese rango a una
 * carpeta temporal, lo arma lib-timelapse-video.js (ffmpeg con prioridad baja) y lo sube al cubo, bajo la
 * carpeta del timelapse (así se borra con él). El avance queda en la fila: la pantalla lo va mostrando.
 */
let armando = false, hijoVideo = null;
async function pasoVideo() {
    if (armando) return; armando = true;
    let v = null, carpeta = null;
    try {
        v = await prisma.timelapseVideo.findFirst({ where: { estado: "COLA" }, orderBy: { createdAt: "asc" }, include: { timelapse: { select: { nombre: true } } } });
        if (!v) return;
        const marcar = (data) => prisma.timelapseVideo.update({ where: { id: v.id }, data }).catch(() => null);
        if (!(await marcar({ estado: "ARMANDO", avance: 0, motivo: null }))) return;   // lo borraron mientras esperaba
        const todas = await prisma.timelapseFoto.findMany({ where: { timelapseId: v.timelapseId, deviceId: v.deviceId, estado: "OK", excluida: false, clave: { not: null }, instante: { gte: v.desde, lt: v.hasta } }, orderBy: { instante: "asc" }, select: { clave: true, instante: true } });
        if (todas.length < 2) { await marcar({ estado: "ERROR", motivo: todas.length ? "Hay una sola foto en ese rango: hacen falta al menos dos." : "No hay fotos de esa cámara en ese rango." }); return; }
        const op = V.limpiarOpciones(v.opciones);
        const enHora = todas.filter((f) => V.enFranja(f.instante.getTime(), op));
        if (enHora.length < 2) { await marcar({ estado: "ERROR", motivo: "En esa franja horaria no hay al menos dos fotos." }); return; }
        const fotos = V.repartir(enHora);
        const { s3 } = await s3lib.clienteS3();
        carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "timelapse-"));
        const instantes = [];
        let ultimo = 0;
        for (const f of fotos) {
            // Una foto que ya no está en el almacén se saltea: el video sale con las que hay.
            try {
                const r = await s3.send(new GetObjectCommand({ Bucket: T.BUCKET, Key: f.clave }));
                fs.writeFileSync(path.join(carpeta, `f_${String(instantes.length).padStart(5, "0")}.jpg`), Buffer.from(await r.Body.transformToByteArray()));
                instantes.push(f.instante.getTime());
            } catch { /* sigue con la próxima */ }
            const a = Math.floor((instantes.length / fotos.length) * 40);
            if (a - ultimo >= 5) { ultimo = a; await marcar({ avance: a }); }
        }
        if (instantes.length < 2) { await marcar({ estado: "ERROR", motivo: "Las fotos de ese rango ya no están en el almacén." }); return; }
        const cam = await prisma.device.findUnique({ where: { id: v.deviceId }, select: { name: true } }).catch(() => null);
        const salida = path.join(carpeta, "video.mp4");
        const t0 = Date.now();
        const r = await V.armar({ carpeta, instantes, salida, camara: (cam && cam.name) || "", opciones: { ...op, titulo: op.titulo || v.timelapse.nombre }, alHijo: (h) => { hijoVideo = h; },
            alAvance: (x) => { const a = 40 + Math.floor(x * 55); if (a - ultimo >= 5) { ultimo = a; marcar({ avance: a }); } } });
        hijoVideo = null;
        const clave = `${v.timelapseId}/videos/${v.id}.mp4`;
        await s3.send(new PutObjectCommand({ Bucket: T.BUCKET, Key: clave, Body: fs.readFileSync(salida), ContentType: "video/mp4" }));
        await marcar({ estado: "LISTO", avance: 100, clave, bytes: r.bytes, fotos: instantes.length, segundos: r.segundos, ancho: r.ancho, alto: r.alto, motivo: enHora.length > fotos.length ? `Había ${enHora.length} fotos: se tomaron ${fotos.length} repartidas parejo.` : null });
        log(`video ${v.id}: ${instantes.length} fotos → ${r.ancho}×${r.alto}, ${r.segundos} s, ${(r.bytes / 1e6).toFixed(1)} MB, armado en ${Math.round((Date.now() - t0) / 1000)} s`);
    } catch (e) {
        hijoVideo = null;
        const motivo = String((e && e.message) || e).slice(0, 300);
        log("video:", motivo);
        if (v) await prisma.timelapseVideo.update({ where: { id: v.id }, data: { estado: "ERROR", motivo } }).catch(() => null);
    } finally {
        // La carpeta temporal es de este proceso (mkdtemp): se va siempre, salga bien o mal.
        if (carpeta) try { fs.rmSync(carpeta, { recursive: true, force: true }); } catch { /* queda en /tmp, el sistema la limpia */ }
        armando = false;
    }
}

let corriendo = false;
async function paso() {
    if (corriendo) return; corriendo = true;
    let r = {};
    try { r = await vuelta(); } catch (e) { contadores.ultimoError = String((e && e.message) || e).slice(0, 160); log("vuelta:", contadores.ultimoError); }
    try {
        const value = JSON.stringify({ t: new Date().toISOString(), ...r, frenado, usadoBytes: usado.bytes, ...contadores });
        await prisma.setting.upsert({ where: { key: ESTADO }, update: { value }, create: { key: ESTADO, value } });
    } catch { /* el estado es informativo */ }
    corriendo = false;
}

log(`arranca · una vuelta cada ${VUELTA_MS / 1000} s · fotos de ${GO2RTC}`);
paso(); setInterval(paso, VUELTA_MS);
// Un video que quedó «armando» es de un proceso que ya no existe (reinicio a mitad): vuelve a la cola.
prisma.timelapseVideo.updateMany({ where: { estado: "ARMANDO" }, data: { estado: "COLA", avance: 0 } }).catch(() => null).finally(() => { pasoVideo(); setInterval(pasoVideo, 10_000); });
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, async () => { try { if (hijoVideo) hijoVideo.kill("SIGKILL"); await prisma.$disconnect(); } finally { process.exit(0); } });
