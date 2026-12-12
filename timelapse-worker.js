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
const { PutObjectCommand, CreateBucketCommand, HeadBucketCommand } = require("@aws-sdk/client-s3");

const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";
const VUELTA_MS = 15_000, FOTO_ESPERA_MS = 25_000, ESTADO = "TIMELAPSE_ESTADO";
const log = (...a) => console.log(new Date().toISOString(), "[timelapse]", ...a);
const contadores = { fotos: 0, faltas: 0, bytes: 0, ultimaMs: null, ultimoError: null };
let cubo = false, usado = { bytes: 0, t: 0 }, frenado = null;

async function asegurarCubo(s3) {
    if (cubo) return;
    try { await s3.send(new HeadBucketCommand({ Bucket: T.BUCKET })); }
    catch { await s3.send(new CreateBucketCommand({ Bucket: T.BUCKET })); log(`cubo «${T.BUCKET}» creado`); }
    cubo = true;
}

/** Un cuadro del vivo de la cámara: primero el flujo principal, y si no entrega, el subflujo. → { jpeg } | { motivo } */
async function fotoDe(deviceId) {
    let motivo = "sin respuesta";
    for (const flujo of [`lpr_${deviceId}_hd`, `lpr_${deviceId}`]) {
        try {
            const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(flujo)}`, { signal: AbortSignal.timeout(FOTO_ESPERA_MS) });
            if (!r.ok) { motivo = r.status === 404 ? "la cámara no tiene vivo cargado" : `el vivo contestó ${r.status}`; continue; }
            const jpeg = Buffer.from(await r.arrayBuffer());
            // Un JPEG de verdad empieza con FF D8 y pesa más que un kilobyte.
            if (jpeg.length > 1000 && jpeg[0] === 0xff && jpeg[1] === 0xd8) return { jpeg, flujo };
            motivo = "el vivo no entregó una imagen";
        } catch (e) { motivo = /timeout|aborted/i.test(String(e && e.message)) ? `la cámara no entregó imagen en ${FOTO_ESPERA_MS / 1000} s` : String((e && e.message) || e).slice(0, 80); }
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
                    await prisma.timelapseFoto.create({ data: { ...base, estado: "OK", clave, bytes: f.jpeg.length } });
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
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, async () => { try { await prisma.$disconnect(); } finally { process.exit(0); } });
