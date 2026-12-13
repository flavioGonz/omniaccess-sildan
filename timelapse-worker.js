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
 * 13/12/2026, lo que NO funcionó y por qué no está: se probó pedirle el cuadro del principal directo al grabador
 * con ffmpeg (por TCP, 45 s de paciencia) salteando go2rtc. Con el grabador de Avedil tampoco lo entrega («Invalid
 * data», y el subflujo sí, en 4 s): el límite está en ese grabador o en su enlace, no en go2rtc. Y la dirección
 * que devuelve la API de go2rtc trae la clave tapada, así que el intento daba 401 y empeoraba a las que sí andaban.
 */
/** Un cuadro del vivo de la cámara: primero el flujo principal, y si no entrega, el subflujo. → { jpeg } | { motivo } */
async function fotoDe(deviceId) {
    let motivo = "sin respuesta";
    for (const flujo of [`lpr_${deviceId}_hd`, `lpr_${deviceId}`]) {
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
        v = await prisma.timelapseVideo.findFirst({ where: { estado: "COLA" }, orderBy: { createdAt: "asc" }, include: { timelapse: { select: { nombre: true, inicio: true, hitos: true } } } });
        if (!v) return;
        const marcar = (data) => prisma.timelapseVideo.update({ where: { id: v.id }, data }).catch(() => null);
        if (!(await marcar({ estado: "ARMANDO", avance: 0, motivo: null }))) return;   // lo borraron mientras esperaba
        const op = V.limpiarOpciones(v.opciones);
        const tl = await prisma.timelapse.findUnique({ where: { id: v.timelapseId }, select: { camaras: true } });
        // Las cámaras del video: las elegidas en el editor que sigan siendo del timelapse, o la del pedido.
        const elegidas = op.camaras.filter((c) => tl && tl.camaras.includes(c));
        const camIds = elegidas.length ? elegidas : [v.deviceId];
        const nombres = Object.fromEntries((await prisma.device.findMany({ where: { id: { in: camIds } }, select: { id: true, name: true } }).catch(() => [])).map((d) => [d.id, d.name]));
        const porCamara = [];
        for (const id of camIds) {
            const filas = await prisma.timelapseFoto.findMany({ where: { timelapseId: v.timelapseId, deviceId: id, estado: "OK", excluida: false, clave: { not: null }, instante: { gte: v.desde, lt: v.hasta } }, orderBy: { instante: "asc" }, select: { clave: true, instante: true } });
            const fotos = filas.map((f) => ({ clave: f.clave, ms: f.instante.getTime() })).filter((f) => V.enFranja(f.ms, op));
            if (fotos.length) porCamara.push({ id, nombre: nombres[id] || "Cámara", fotos });
        }
        if (!porCamara.length || porCamara.reduce((a, c) => a + c.fotos.length, 0) < 2) { await marcar({ estado: "ERROR", motivo: "Con ese rango y esa franja no hay al menos dos fotos." }); return; }
        const { s3 } = await s3lib.clienteS3();
        carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "timelapse-"));
        const bajar = async (clave) => { try { const r = await s3.send(new GetObjectCommand({ Bucket: T.BUCKET, Key: clave })); return Buffer.from(await r.Body.transformToByteArray()); } catch { return null; } };
        const archivoDe = (n) => path.join(carpeta, `f_${String(n).padStart(5, "0")}.jpg`);
        const instantes = [], camaraPorFoto = [];
        let ultimo = 0, nota = null;
        const avanzar = async (hechos, total) => { const a = Math.floor((hechos / total) * 40); if (a - ultimo >= 5) { ultimo = a; await marcar({ avance: a }); } };

        if (porCamara.length > 1 && op.disposicion === "mosaico") {
            // ── MOSAICO: un cuadro por instante, con todas las cámaras a la vez. Lo compone sharp; después es un video como cualquiera. ──
            const sharp = require("sharp");
            const todos = V.cuadrosDeMosaico(porCamara), cuadros = V.repartir(todos);
            if (todos.length > cuadros.length) nota = `Había ${todos.length} instantes: se tomaron ${cuadros.length} repartidos parejo.`;
            const g = V.grillaMosaico(porCamara.length);
            const letra = Math.max(14, Math.round(g.celdaW / 44)), xml = (t) => String(t).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c]));
            // El nombre de cada cámara, en su celda: se dibuja una vez y se compone en cada cuadro.
            const rotulos = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${g.ancho}" height="${g.alto}">${porCamara.map((c, k) => { const n = xml(String(c.nombre).slice(0, 34)), w = Math.round(n.length * letra * 0.66 + letra * 1.2), h = Math.round(letra * 1.9), x = g.celdas[k].x + Math.round(letra * 0.7), y = g.celdas[k].y + g.celdaH - h - Math.round(letra * 0.7); return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.round(h / 3.2)}" fill="#0b0b0f" fill-opacity="0.72"/><text x="${x + Math.round(letra * 0.6)}" y="${y + Math.round(h * 0.68)}" font-family="Outfit, DejaVu Sans, sans-serif" font-weight="700" font-size="${letra}" fill="#fff">${n}</text>`; }).join("")}</svg>`);
            const celda = new Map();   // clave → la foto ya llevada al tamaño de la celda (la misma se repite mientras no haya otra)
            for (const cu of cuadros) {
                const capas = [];
                for (let k = 0; k < porCamara.length; k++) {
                    const f = cu.fotos[k]; if (!f) continue;
                    if (!celda.has(f.clave)) {
                        const b = await bajar(f.clave);
                        // «fill»: las celdas son 16:9 y las fotos de subflujo vienen apretadas; estirarlas a la celda las deja bien.
                        celda.set(f.clave, b ? await sharp(b).resize(g.celdaW, g.celdaH, { fit: "fill" }).toBuffer().catch(() => null) : null);
                        if (celda.size > porCamara.length * 3) celda.delete(celda.keys().next().value);
                    }
                    const img = celda.get(f.clave); if (img) capas.push({ input: img, left: g.celdas[k].x, top: g.celdas[k].y });
                }
                if (capas.length) {
                    await sharp({ create: { width: g.ancho, height: g.alto, channels: 3, background: "#0b0b0f" } }).composite([...capas, { input: rotulos, left: 0, top: 0 }]).jpeg({ quality: 92 }).toFile(archivoDe(instantes.length));
                    instantes.push(cu.ms);
                }
                await avanzar(instantes.length, cuadros.length);
            }
        } else if (porCamara.length > 1 && op.disposicion === "alternado") {
            // ── ALTERNADO: el tiempo corre una sola vez y la cámara cambia cada tantos segundos ──
            const todos = V.cuadrosDeMosaico(porCamara), base = V.repartir(todos);
            if (todos.length > base.length) nota = `Había ${todos.length} instantes: se tomaron ${base.length} repartidos parejo.`;
            const lista = V.cuadrosAlternados(base, porCamara.length, V.ritmoPara(base.length, op.duracionSeg), op.cambioSeg);
            for (const c of lista) {
                const b = await bajar(c.foto.clave);
                if (b) { fs.writeFileSync(archivoDe(instantes.length), b); instantes.push(c.ms); camaraPorFoto.push(porCamara[c.cam].nombre); }
                await avanzar(instantes.length, lista.length);
            }
        } else {
            // ── UNA cámara, o un RECORRIDO: una cámara después de la otra, cada una con su parte del total ──
            const tope = Math.max(2, Math.floor(V.FOTOS_MAX / porCamara.length));
            const lista = porCamara.flatMap((c) => { const r = V.repartir(c.fotos, tope); if (c.fotos.length > r.length) nota = `Había más fotos de las que entran: se tomaron repartidas parejo.`; return r.map((f) => ({ ...f, nombre: c.nombre })); });
            for (const f of lista) {
                // Una foto que ya no está en el almacén se saltea: el video sale con las que hay.
                const b = await bajar(f.clave);
                if (b) { fs.writeFileSync(archivoDe(instantes.length), b); instantes.push(f.ms); camaraPorFoto.push(f.nombre); }
                await avanzar(instantes.length, lista.length);
            }
        }
        if (instantes.length < 2) { await marcar({ estado: "ERROR", motivo: "Las fotos de ese rango ya no están en el almacén." }); return; }

        // Los recursos elegidos: el audio tal cual, los logos convertidos a PNG (ffmpeg no abre un WebP en lazo).
        const recurso = async (id) => (id ? prisma.timelapseRecurso.findUnique({ where: { id } }).catch(() => null) : null);
        let audio = null; const logos = {};
        const ra = op.audio ? await recurso(op.audio.id) : null;
        if (ra && ra.tipo === "AUDIO") { const b = await bajar(ra.clave); if (b) { const a = path.join(carpeta, `audio${path.extname(ra.clave) || ".mp3"}`); fs.writeFileSync(a, b); audio = { archivo: a, volumen: op.audio.volumen, desdeSeg: op.audio.desdeSeg }; } }
        for (const [k, id] of [["apertura", op.logoApertura], ["cierre", op.logoCierre]]) {
            const rl = await recurso(id); if (!rl || rl.tipo !== "LOGO") continue;
            const b = await bajar(rl.clave); if (!b) continue;
            try { const a = path.join(carpeta, `logo-${k}.png`); await require("sharp")(b).resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).png().toFile(a); logos[k] = a; } catch { /* un logo que no abre: va el de la casa */ }
        }
        const multi = porCamara.length > 1;
        const salida = path.join(carpeta, "video.mp4");
        const t0 = Date.now();
        const r = await V.armar({ carpeta, instantes, salida, audio, logos, inicio: v.timelapse.inicio, hitos: v.timelapse.hitos,
            camara: multi && op.disposicion === "mosaico" ? `${porCamara.length} cámaras` : porCamara[0].nombre,
            camaraPorFoto: multi && op.disposicion !== "mosaico" ? camaraPorFoto : null,
            // El encuadre es de UNA imagen: en un mosaico no aplica.
            opciones: { ...op, titulo: op.titulo || v.timelapse.nombre, ...(multi && op.disposicion === "mosaico" ? { recorte: null } : {}) }, alHijo: (h) => { hijoVideo = h; },
            alAvance: (x) => { const a = 40 + Math.floor(x * 55); if (a - ultimo >= 5) { ultimo = a; marcar({ avance: a }); } } });
        hijoVideo = null;
        const clave = `${v.timelapseId}/videos/${v.id}.mp4`;
        await s3.send(new PutObjectCommand({ Bucket: T.BUCKET, Key: clave, Body: fs.readFileSync(salida), ContentType: "video/mp4" }));
        await marcar({ estado: "LISTO", avance: 100, clave, bytes: r.bytes, fotos: instantes.length, segundos: r.segundos, ancho: r.ancho, alto: r.alto, motivo: nota });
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
