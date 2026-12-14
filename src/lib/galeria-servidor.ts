/**
 * La galería de las garitas y las cámaras del mapa: el disco y la base (9/12).
 *
 * Lo que se decide sin tocar nada está en lib/galeria. Acá:
 *
 *  · DÓNDE VIVE. En una carpeta del servidor (`GALERIA_DIR`; si no, `/datos/galeria` donde hay
 *    `/datos`, y si no, `galeria/` al lado de la aplicación). No en la base —un video de 300 MB no
 *    es una celda— y no en un servicio de afuera: es material de la instalación de un cliente.
 *
 *  · LA SUBIDA ES UN ARCHIVO QUE CRECE. Cada parte se agrega al final de `<subida>.parte` y al lado
 *    queda `<subida>.json` con lo que se sabe (de quién, para qué punto, cuánto falta). Sólo se
 *    acepta la parte que sigue: una repetida (el navegador reintentó y la primera sí había llegado)
 *    se contesta «ya está» sin escribir dos veces, y una salteada se rechaza.
 *
 *  · RECIÉN AL FINAL ES UN ÍTEM. Con el archivo entero se mide, se le saca la miniatura y se crea
 *    la fila. Una subida que se corta no deja nada a la vista, y lo que quedó a medias se barre a
 *    las seis horas.
 *
 *  · LA MINIATURA Y LA VISTA. La grilla no puede bajar veinte fotos de 8 MB: cada foto tiene una
 *    miniatura (480 px) y una vista (1920 px) en WebP; el original se guarda tal cual y es lo que
 *    se descarga. De un video se guarda un cuadro como miniatura, si ffmpeg está.
 */
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { spawn } from "child_process";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import {
    bytesDeParte, DISCO_LIBRE_MIN_BYTES, ITEMS_MAX_POR_PUNTO, nombreLimpio, NOTA_MAX, partesDe, pesoLegible,
    esClase, tipoDeArchivo, topeDe, type ClasePunto, type ItemGaleria, type ResumenGaleria, type TipoItem,
} from "@/lib/galeria";

export const carpetaGaleria = () =>
    process.env.GALERIA_DIR || (fs.existsSync("/datos") ? "/datos/galeria" : path.join(process.cwd(), "galeria"));
const carpetaSubidas = () => path.join(carpetaGaleria(), ".subiendo");
const SUBIDA_VIEJA_MS = 6 * 3_600_000;
const MINI_PX = 480, VISTA_PX = 1920;

/** Un error que se le puede decir tal cual a quien está subiendo. */
export class ErrorGaleria extends Error {
    constructor(mensaje: string, public estado = 400) { super(mensaje); }
}

type Subida = {
    clase: ClasePunto; punto: string; nombre: string; bytes: number; recibido: number;
    tipo: TipoItem; mime: string; ext: string; quien: string; al: number;
};

const aItem = (f: { id: string; tipo: string; nombre: string; mime: string; bytes: number; ancho: number | null; alto: number | null; duracion: number | null; nota: string | null; subidoPor: string | null; createdAt: Date }): ItemGaleria => ({
    id: f.id, tipo: f.tipo as TipoItem, nombre: f.nombre, mime: f.mime, bytes: f.bytes, ancho: f.ancho, alto: f.alto,
    duracion: f.duracion, nota: f.nota, subidoPor: f.subidoPor, cuando: f.createdAt.toISOString(),
});

// ── El punto existe ──────────────────────────────────────────────────────

/**
 * El nombre del punto, o `null` si no existe. Subirle material a un id inventado dejaría archivos
 * que ninguna pantalla muestra: se comprueba al empezar la subida, no al final.
 */
export async function nombreDelPunto(clase: ClasePunto, punto: string): Promise<string | null> {
    if (clase === "camara") {
        const d = await prisma.device.findUnique({ where: { id: punto }, select: { name: true } });
        return d ? d.name : null;
    }
    if (clase === "caja") {
        const c = await prisma.cajaConexion.findUnique({ where: { id: punto }, select: { nombre: true } });
        return c ? `Caja ${c.nombre}` : null;
    }
    if (clase === "punto") {
        // 14/12: los puntos viven en su tabla. El JSON queda de respaldo hasta que la migración corra.
        const pt = await prisma.puntoInstalacion.findUnique({ where: { id: punto }, select: { n: true, nota: true } });
        if (pt) return `Punto #${pt.n}${pt.nota ? ` · ${pt.nota}` : ""}`;
    }
    const fila = await prisma.setting.findUnique({ where: { key: "BARRIO_MAP" } });
    try {
        const mapa = JSON.parse(fila?.value || "{}");
        if (clase === "punto") {
            const pt = (mapa.puntos || []).find((x: { id?: string }) => x?.id === punto);
            return pt ? `Cámara #${pt.n}${pt.nota ? ` · ${pt.nota}` : ""}` : null;
        }
        const g = (mapa.garitas || []).find((x: { id?: string }) => x?.id === punto);
        return g ? String(g.name || "Puesto") : null;
    } catch { return null; }
}

// ── Leer ─────────────────────────────────────────────────────────────────

export async function itemsDelPunto(clase: ClasePunto, punto: string): Promise<ItemGaleria[]> {
    const filas = await prisma.galeriaItem.findMany({ where: { clase, puntoId: punto }, orderBy: { createdAt: "desc" } });
    return filas.map(aItem);
}

export async function resumenGaleria(): Promise<ResumenGaleria> {
    const grupos = await prisma.galeriaItem.groupBy({ by: ["clase", "puntoId"], _count: { _all: true } });
    const out: ResumenGaleria = { garita: {}, camara: {}, punto: {}, caja: {} };
    for (const g of grupos) if (esClase(g.clase)) out[g.clase][g.puntoId] = g._count._all;
    return out;
}

/** Dónde está en disco lo que se pide de un ítem. Cae al original si la versión chica no existe. */
export async function archivoDeItem(id: string, que: "mini" | "vista" | "original"): Promise<{ ruta: string; mime: string; nombre: string; bytes: number } | null> {
    const f = await prisma.galeriaItem.findUnique({ where: { id } });
    if (!f) return null;
    const original = path.join(carpetaGaleria(), f.archivo);
    const candidatos = que === "mini" ? [derivado(original, "mini")] : que === "vista" && f.tipo === "foto" ? [derivado(original, "vista")] : [];
    for (const ruta of candidatos) {
        const st = await fsp.stat(ruta).catch(() => null);
        if (st?.isFile()) return { ruta, mime: "image/webp", nombre: f.nombre, bytes: st.size };
    }
    // La miniatura de un video que no se pudo sacar no se reemplaza por el video entero.
    if (que === "mini" && f.tipo === "video") return null;
    const st = await fsp.stat(original).catch(() => null);
    return st?.isFile() ? { ruta: original, mime: f.mime, nombre: f.nombre, bytes: st.size } : null;
}

const derivado = (original: string, cual: "mini" | "vista") => original.replace(/\.[^.]+$/, `.${cual}.webp`);

// ── Subir ────────────────────────────────────────────────────────────────

async function libreEnDisco(dir: string): Promise<number | null> {
    try { const s = await fsp.statfs(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; }
}

/** Lo que quedó a medias de subidas que nadie terminó. Se llama al empezar una nueva. */
async function barrerSubidasViejas() {
    const dir = carpetaSubidas();
    for (const n of await fsp.readdir(dir).catch(() => [] as string[])) {
        const p = path.join(dir, n);
        const st = await fsp.stat(p).catch(() => null);
        if (st && Date.now() - st.mtimeMs > SUBIDA_VIEJA_MS) await fsp.rm(p, { force: true }).catch(() => { });
    }
}

/**
 * Recibe UNA parte. Devuelve cuánto va recibido y, si era la última, el ítem ya creado.
 * `datos` llega acotado por la ruta (nunca más que una parte).
 */
export async function recibirParte(o: {
    subida: string; parte: number; datos: Buffer; quien: string;
    /** Sólo se usan en la parte 0: de ahí en más manda lo que quedó anotado. */
    clase: ClasePunto; punto: string; nombre: string; bytes: number;
}): Promise<{ recibido: number; bytes: number; item?: ItemGaleria }> {
    const dir = carpetaSubidas();
    const rutaDatos = path.join(dir, `${o.subida}.parte`), rutaFicha = path.join(dir, `${o.subida}.json`);

    let s: Subida;
    if (o.parte === 0 && !fs.existsSync(rutaFicha)) {
        const t = tipoDeArchivo(o.datos);
        if (!t) throw new ErrorGaleria("No es una foto ni un video que la galería acepte (JPG, PNG, WebP, MP4, MOV, WebM).", 415);
        if ("rechazo" in t) throw new ErrorGaleria(t.rechazo, 415);
        if (!Number.isInteger(o.bytes) || o.bytes <= 0) throw new ErrorGaleria("El archivo está vacío.");
        if (o.bytes > topeDe(t.tipo)) throw new ErrorGaleria(`${t.tipo === "foto" ? "La foto" : "El video"} pesa ${pesoLegible(o.bytes)} y el tope es ${pesoLegible(topeDe(t.tipo))}.`, 413);
        if (!(await nombreDelPunto(o.clase, o.punto))) throw new ErrorGaleria(o.clase === "garita" ? "Ese puesto ya no está en el mapa." : o.clase === "camara" ? "Ese equipo ya no existe." : o.clase === "caja" ? "Esa caja ya no está en el mapa." : "Ese punto ya no está en el mapa.", 404);
        if (await prisma.galeriaItem.count({ where: { clase: o.clase, puntoId: o.punto } }) >= ITEMS_MAX_POR_PUNTO) throw new ErrorGaleria(`Este punto ya tiene ${ITEMS_MAX_POR_PUNTO} fotos y videos. Borrá alguno antes de subir más.`, 409);
        await fsp.mkdir(dir, { recursive: true });
        const libre = await libreEnDisco(dir);
        if (libre != null && libre - o.bytes < DISCO_LIBRE_MIN_BYTES) throw new ErrorGaleria("El servidor tiene poco disco libre: no se aceptan subidas hasta liberar lugar.", 507);
        await barrerSubidasViejas();
        s = { clase: o.clase, punto: o.punto, nombre: nombreLimpio(o.nombre, t.ext), bytes: o.bytes, recibido: 0, tipo: t.tipo, mime: t.mime, ext: t.ext, quien: o.quien, al: Date.now() };
        await fsp.writeFile(rutaDatos, Buffer.alloc(0));
    } else {
        try { s = JSON.parse(await fsp.readFile(rutaFicha, "utf8")); } catch { throw new ErrorGaleria("Esa subida no existe o venció. Empezá de nuevo.", 410); }
        // La subida es de quien la empezó: el id lo inventa el navegador y no alcanza con conocerlo.
        if (s.quien !== o.quien) throw new ErrorGaleria("Esa subida es de otra persona.", 403);
    }

    const total = partesDe(s.bytes);
    if (!Number.isInteger(o.parte) || o.parte < 0 || o.parte >= total) throw new ErrorGaleria("Parte fuera de rango.");
    const esperada = Math.floor(s.recibido / bytesDeParte(s.bytes, 0));
    // Ya estaba: la respuesta de antes se perdió y el navegador la mandó otra vez.
    if (o.parte < esperada) return { recibido: s.recibido, bytes: s.bytes };
    if (o.parte > esperada) throw new ErrorGaleria(`Falta la parte ${esperada + 1} antes de esta.`, 409);
    if (o.datos.length !== bytesDeParte(s.bytes, o.parte)) throw new ErrorGaleria("La parte no tiene el tamaño que corresponde.");

    await fsp.appendFile(rutaDatos, o.datos);
    s.recibido += o.datos.length;
    if (s.recibido < s.bytes) {
        await fsp.writeFile(rutaFicha, JSON.stringify(s));
        return { recibido: s.recibido, bytes: s.bytes };
    }

    // Llegó entero. Si lo que sigue falla, no queda nada a medias a la vista.
    try {
        const item = await cerrarSubida(s, rutaDatos);
        return { recibido: s.bytes, bytes: s.bytes, item };
    } finally {
        await fsp.rm(rutaDatos, { force: true }).catch(() => { });
        await fsp.rm(rutaFicha, { force: true }).catch(() => { });
    }
}

async function cerrarSubida(s: Subida, rutaDatos: string): Promise<ItemGaleria> {
    const st = await fsp.stat(rutaDatos);
    if (st.size !== s.bytes) throw new ErrorGaleria("El archivo llegó incompleto. Subilo de nuevo.");
    // El id de la fila es también el nombre del archivo: no hay nombre de usuario en ninguna ruta.
    const fila = await prisma.galeriaItem.create({
        data: { clase: s.clase, puntoId: s.punto, tipo: s.tipo, archivo: "", nombre: s.nombre, mime: s.mime, bytes: s.bytes, subidoPor: s.quien },
    });
    const relativo = path.join(s.clase, s.punto, `${fila.id}.${s.ext}`);
    const destino = path.join(carpetaGaleria(), relativo);
    try {
        await fsp.mkdir(path.dirname(destino), { recursive: true });
        // rename es instantáneo: la subida y la galería están en la misma carpeta, o sea en el mismo disco.
        await fsp.rename(rutaDatos, destino);
        const medida = s.tipo === "foto" ? await procesarFoto(destino) : await procesarVideo(destino);
        const final = await prisma.galeriaItem.update({ where: { id: fila.id }, data: { archivo: relativo, ...medida } });
        return aItem(final);
    } catch (e) {
        await prisma.galeriaItem.delete({ where: { id: fila.id } }).catch(() => { });
        await borrarArchivos(destino);
        // Una foto que no se puede abrir no es una foto, aunque empiece como una.
        throw e instanceof ErrorGaleria ? e : new ErrorGaleria(s.tipo === "foto" ? "La foto está dañada: no se pudo abrir." : "No se pudo guardar el video.", 422);
    }
}

/** Miniatura y vista de una foto, derechas (la orientación del celular viene en el EXIF). */
async function procesarFoto(ruta: string): Promise<{ ancho: number | null; alto: number | null }> {
    const m = await sharp(ruta).metadata();
    const girada = (m.orientation || 1) >= 5;
    const ancho = (girada ? m.height : m.width) || null, alto = (girada ? m.width : m.height) || null;
    await sharp(ruta).rotate().resize(MINI_PX, MINI_PX, { fit: "inside", withoutEnlargement: true }).webp({ quality: 72 }).toFile(derivado(ruta, "mini"));
    await sharp(ruta).rotate().resize(VISTA_PX, VISTA_PX, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toFile(derivado(ruta, "vista"));
    return { ancho, alto };
}

const correr = (cmd: string, args: string[], ms: number) => new Promise<{ ok: boolean; salida: string }>((resolver) => {
    let salida = "", listo = false;
    const fin = (ok: boolean) => { if (!listo) { listo = true; clearTimeout(t); resolver({ ok, salida }); } };
    let p: ReturnType<typeof spawn>;
    try { p = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] }); } catch { return resolver({ ok: false, salida }); }
    const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch { } fin(false); }, ms);
    p.stdout?.on("data", (d) => { if (salida.length < 20_000) salida += d.toString(); });
    p.on("error", () => fin(false));
    p.on("close", (c) => fin(c === 0));
});

/**
 * De un video: cuánto mide, cuánto dura y un cuadro de miniatura. Todo es «si se puede»: sin
 * ffmpeg, o con un video que ffmpeg no entiende, el video se guarda igual y se ve sin miniatura.
 */
async function procesarVideo(ruta: string): Promise<{ ancho: number | null; alto: number | null; duracion: number | null }> {
    let ancho: number | null = null, alto: number | null = null, duracion: number | null = null;
    const sonda = await correr("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:format=duration", "-of", "json", ruta], 20_000);
    if (sonda.ok) {
        try {
            const j = JSON.parse(sonda.salida), v = j.streams?.[0];
            const giro = Math.abs(Number(v?.side_data_list?.[0]?.rotation) || 0) % 180 === 90;
            ancho = Number(giro ? v?.height : v?.width) || null; alto = Number(giro ? v?.width : v?.height) || null;
            const d = Number(j.format?.duration); duracion = Number.isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : null;
        } catch { }
    }
    const jpg = ruta.replace(/\.[^.]+$/, ".cuadro.jpg");
    // Un segundo adentro (el primer cuadro suele ser negro); si el video es más corto, el primero.
    for (const desde of duracion != null && duracion < 1.5 ? ["0"] : ["1", "0"]) {
        const r = await correr("ffmpeg", ["-v", "error", "-y", "-ss", desde, "-i", ruta, "-frames:v", "1", "-vf", `scale=${MINI_PX}:-2`, "-q:v", "5", jpg], 30_000);
        if (r.ok && fs.existsSync(jpg)) break;
    }
    if (fs.existsSync(jpg)) {
        await sharp(jpg).webp({ quality: 72 }).toFile(derivado(ruta, "mini")).catch(() => { });
        await fsp.rm(jpg, { force: true }).catch(() => { });
    }
    return { ancho, alto, duracion };
}

// ── Cambiar y borrar ─────────────────────────────────────────────────────

export async function anotarItem(id: string, nota: string): Promise<ItemGaleria | null> {
    const limpia = String(nota ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, NOTA_MAX);
    const f = await prisma.galeriaItem.update({ where: { id }, data: { nota: limpia || null } }).catch(() => null);
    return f ? aItem(f) : null;
}

async function borrarArchivos(original: string) {
    for (const p of [original, derivado(original, "mini"), derivado(original, "vista")]) await fsp.rm(p, { force: true }).catch(() => { });
}

/** Borra un ítem: la fila y sus archivos. Devuelve lo que era, para la auditoría. */
export async function borrarItem(id: string): Promise<{ clase: string; punto: string; nombre: string } | null> {
    const f = await prisma.galeriaItem.findUnique({ where: { id } });
    if (!f) return null;
    await prisma.galeriaItem.delete({ where: { id } });
    if (f.archivo) await borrarArchivos(path.join(carpetaGaleria(), f.archivo));
    return { clase: f.clase, punto: f.puntoId, nombre: f.nombre };
}

/**
 * Borra todo el material de un punto: cuando se borra la garita del mapa o el equipo de todos
 * lados. Devuelve cuántos eran. La carpeta del punto se va entera (también lo que hubiera quedado
 * suelto), pero sólo esa: `punto` ya pasó por `esPuntoId` y no puede salirse de su lugar.
 */
export async function borrarGaleriaDelPunto(clase: ClasePunto, punto: string): Promise<number> {
    const { count } = await prisma.galeriaItem.deleteMany({ where: { clase, puntoId: punto } });
    await fsp.rm(path.join(carpetaGaleria(), clase, punto), { recursive: true, force: true }).catch(() => { });
    return count;
}
