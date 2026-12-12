/**
 * Cuánto se guarda lo de los eventos de intrusión en el almacén (bucket propio, `intrusion`: la
 * foto y la ficha de cada evento). Mismo criterio que las fotos de las alarmas de central
 * (lib-retencion-alarmas.js): dos topes, porque cada uno falla distinto.
 *
 *  · por DÍAS, con la regla de ciclo de vida del bucket, que aplica MinIO solo;
 *  · por TAMAÑO, revisado por quien sube: una cámara mal calibrada dispara cientos de eventos en
 *    una noche y los días no la frenan.
 *
 * Hasta el 1/12 este bucket no tenía ninguno de los dos: crecía sin tope. Los valores por defecto,
 * medidos en SST ese día: una foto del subflujo pesa ~100 KB y la ficha ~1 KB; con 500 eventos por
 * día son ~50 MB por día, y 90 días ~4,5 GB. El grabador del sitio guarda 4 o 5 días de video: la
 * foto del almacén es lo único que queda del evento después, y un robo se reclama semanas más
 * tarde. Por eso 90 días. El tope de 10 GB es la red para la cámara en bucle.
 */
"use strict";

const AJUSTE_DIAS = "INTRUSION_FOTOS_DIAS";
const AJUSTE_TOPE_GB = "INTRUSION_FOTOS_TOPE_GB";
const DIAS_DEFECTO = 90, DIAS_MIN = 7, DIAS_MAX = 730;
const TOPE_GB_DEFECTO = 10, TOPE_GB_MIN = 1, TOPE_GB_MAX = 500;

const acotar = (v, min, max, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : def; };

/** Lo guardado, ya acotado. @returns {Promise<{ dias: number, topeGb: number }>} */
async function leerRetencion(prisma) {
    const filas = await prisma.setting.findMany({ where: { key: { in: [AJUSTE_DIAS, AJUSTE_TOPE_GB] } }, select: { key: true, value: true } }).catch(() => []);
    const v = (k) => (filas.find((f) => f.key === k) || {}).value;
    return { dias: acotar(v(AJUSTE_DIAS), DIAS_MIN, DIAS_MAX, DIAS_DEFECTO), topeGb: acotar(v(AJUSTE_TOPE_GB), TOPE_GB_MIN, TOPE_GB_MAX, TOPE_GB_DEFECTO) };
}

/** Aplica la regla de días y poda por tamaño. Devuelve qué hizo, en palabras, para el log. */
async function cuidarAlmacen(prisma) {
    const s3 = require("./lib-s3");
    const r = await leerRetencion(prisma);
    const dicho = [];
    const d = await s3.asegurarRetencion("intrusion", r.dias);
    if (d.creado) dicho.push(`bucket «${d.bucket}» creado`);
    if (d.cambio) dicho.push(`el bucket «${d.bucket}» borra lo de más de ${d.dias} días${d.antes ? ` (antes ${d.antes})` : " (no tenía regla)"}`);
    const p = await s3.podarPorTamano("intrusion", r.topeGb * 1e9);
    if (p.borrados) dicho.push(`pasó el tope de ${r.topeGb} GB: se borraron los ${p.borrados} archivos más viejos (${(p.liberados / 1e6).toFixed(0)} MB)`);
    dicho.push(...(await porCliente(prisma).catch((e) => [`retención por cliente: ${e && e.message}`])));
    dicho.push(...(await deDesarmados(prisma).catch((e) => [`retención de lo desarmado: ${e && e.message}`])));
    return { ...r, bucket: d.bucket, objetos: p.n, bytes: p.bytes, dicho };
}

/**
 * Retención POR CLIENTE (3/12, para crecer a varios sitios): un cliente cargado puede guardar MENOS
 * días que el general (su contrato dice 30, el general 90). Los días largos los pone el general, que
 * es la regla del bucket; esto borra antes lo de ese cliente: la foto, la ficha y las del entorno
 * de cada evento suyo más viejo que sus días. El evento queda en la base, sin foto.
 *
 * Medido en SST el 3/12: ~550 MB por día por sitio (fotos de ~390 KB). Con el tope de 10 GB, lo que
 * de verdad se guarda son ~18 días, no 90: el que manda hoy es el tope.
 */
async function porCliente(prisma) {
    const dicho = [];
    let clientes = [];
    try { clientes = (await require("./lib-clientes").clientes(prisma, true)).filter((c) => Number(c.retencionDias) > 0); } catch { return dicho; }
    if (!clientes.length) return dicho;
    const { clienteDe } = require("./lib-clientes");
    const equipos = await prisma.device.findMany({ select: { id: true } }).catch(() => []);
    const s3 = require("./lib-s3");
    const { s3: cli } = await s3.clienteS3();
    const bucket = await s3.bucketDe("intrusion");
    const { ListObjectsV2Command, DeleteObjectsCommand } = require("@aws-sdk/client-s3");
    for (const c of clientes) {
        const dias = acotar(c.retencionDias, 1, DIAS_MAX, 0); if (!dias) continue;
        const suyos = [];
        for (const e of equipos) { const x = await clienteDe(prisma, e.id).catch(() => null); if (x && x.id === c.id) suyos.push(e.id); }
        if (!suyos.length) continue;
        const viejos = await prisma.detection.findMany({ where: { deviceId: { in: suyos }, snapshotPath: { startsWith: `/api/files/${bucket}/` }, timestamp: { lt: new Date(Date.now() - dias * 86_400_000) } }, select: { id: true, snapshotPath: true }, take: 2000 }).catch(() => []);
        let archivos = 0;
        for (const d of viejos) {
            // `/api/files/intrusion/AAAA/MM/DD/<id>.jpg` → todo lo que empieza con `AAAA/MM/DD/<id>` (foto, ficha, entorno).
            const prefijo = d.snapshotPath.slice(`/api/files/${bucket}/`.length).replace(/\.[a-z0-9]+$/i, "");
            if (!prefijo.endsWith(d.id)) continue;
            const l = await cli.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefijo })).catch(() => null);
            const objs = (l && l.Contents || []).map((o) => ({ Key: o.Key }));
            if (objs.length) { await cli.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objs, Quiet: true } })).catch(() => { }); archivos += objs.length; }
            await prisma.detection.update({ where: { id: d.id }, data: { snapshotPath: null } }).catch(() => { });
        }
        if (viejos.length) dicho.push(`cliente «${c.nombre}» (${dias} días): ${viejos.length} eventos sin foto, ${archivos} archivos borrados`);
    }
    return dicho;
}

/**
 * Lo que llegó con el sitio DESARMADO se guarda poco (12/12, Mauricio: «si está desarmado, no queremos
 * esos eventos guardados cuando no estamos monitoreando, ¿no?» — eligió: guardarlos fuera de la vista y
 * con retención corta). Medido ese día en SST: unos 4.000 eventos desarmados por día contra 1.400
 * armados; tres de cada cuatro fotos del almacén eran de horas en que nadie mira, y como el que manda
 * es el tope de 10 GB, esas fotos le estaban sacando días a las que sí importan.
 *
 * Pasados los días de INTRUSION_DESARMADOS_DIAS (7 si no se puso otro) se borra la foto, la ficha y el
 * entorno de cada evento desarmado. El evento queda en la base, sin foto. De a tandas: la primera vez
 * hay mucho atrasado, y esto corre en el proceso que recibe los eventos.
 */
const AJUSTE_DESARMADOS = "INTRUSION_DESARMADOS_DIAS", DESARMADOS_DEFECTO = 7, TANDA_DESARMADOS = 2500;
async function deDesarmados(prisma) {
    const fila = await prisma.setting.findUnique({ where: { key: AJUSTE_DESARMADOS } }).catch(() => null);
    const dias = acotar(fila && fila.value, 1, 90, DESARMADOS_DEFECTO);
    const s3 = require("./lib-s3");
    const { s3: cli } = await s3.clienteS3();
    const bucket = await s3.bucketDe("intrusion");
    const { ListObjectsV2Command, DeleteObjectsCommand } = require("@aws-sdk/client-s3");
    const viejos = await prisma.detection.findMany({
        where: { ackKind: "desarmado", snapshotPath: { startsWith: `/api/files/${bucket}/` }, timestamp: { lt: new Date(Date.now() - dias * 86_400_000) } },
        select: { id: true, snapshotPath: true }, orderBy: { timestamp: "asc" }, take: TANDA_DESARMADOS,
    });
    let archivos = 0;
    for (const d of viejos) {
        const prefijo = d.snapshotPath.slice(`/api/files/${bucket}/`.length).replace(/\.[a-z0-9]+$/i, "");
        if (!prefijo.endsWith(d.id)) continue;
        const l = await cli.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefijo })).catch(() => null);
        const objs = (l && l.Contents || []).map((o) => ({ Key: o.Key }));
        if (objs.length) { await cli.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objs, Quiet: true } })).catch(() => { }); archivos += objs.length; }
        await prisma.detection.update({ where: { id: d.id }, data: { snapshotPath: null } }).catch(() => { });
    }
    return viejos.length ? [`eventos que llegaron desarmados, de más de ${dias} días: ${viejos.length} sin foto, ${archivos} archivos borrados${viejos.length === TANDA_DESARMADOS ? " (quedan más: sigue en la próxima vuelta)" : ""}`] : [];
}

module.exports = { porCliente, deDesarmados, AJUSTE_DIAS, AJUSTE_TOPE_GB, DIAS_DEFECTO, TOPE_GB_DEFECTO, leerRetencion, cuidarAlmacen };
