/**
 * Las fotos guardadas de los equipos, para la grilla de Dispositivos (lib/fotos-equipos-reglas dice
 * el porqué). Acá va lo que toca el disco y la red.
 *
 * La foto se la saca /api/snapshot, que ya sabe pedírsela a cada marca, caer al grabador y, si no,
 * a un cuadro de go2rtc; y que frena solo cuando el equipo rechaza la clave (lib/equipo-rechazo).
 * Se lo llama por dentro (127.0.0.1), como hacen los otros procesos del servidor.
 */
import fs from "fs/promises";
import os from "os";
import path from "path";
import { prisma } from "@/lib/prisma";
import { ANCHOS_FOTO, debeRenovar, esIdDeEquipo, SIN_FOTO, type AnchoFoto } from "@/lib/fotos-equipos-reglas";

const DIR = process.env.FOTOS_EQUIPOS_DIR || path.join(os.tmpdir(), "omniaccess-fotos-equipos");
const APP = (process.env.APP_INTERNAL_URL || `http://127.0.0.1:${process.env.PORT || 10001}`).replace(/\/$/, "");
/** Cuántas cámaras se fotografían a la vez. Pocas: es un pedido a cada cámara, y no hay apuro. */
const A_LA_VEZ = 3;
const ESPERA_FOTO_MS = 15_000;
const TOPE_COLA = 600;

type Estado = { cola: string[]; enCurso: Set<string>; fallos: Map<string, number>; pedidos: Map<string, number>; dirLista: boolean };
const g = globalThis as unknown as { __fotosEquipos?: Estado };
const estado = (): Estado => g.__fotosEquipos || (g.__fotosEquipos = { cola: [], enCurso: new Set(), fallos: new Map(), pedidos: new Map(), dirLista: false });

const ruta = (id: string, ancho: AnchoFoto) => path.join(DIR, `${id}_${ancho}.jpg`);

/** Cuándo se guardó la foto de cada equipo (ms), o null si no hay. */
async function fechas(ids: string[]): Promise<Record<string, number | null>> {
    const out: Record<string, number | null> = {};
    await Promise.all(ids.map(async (id) => { try { out[id] = Math.round((await fs.stat(ruta(id, 320))).mtimeMs); } catch { out[id] = null; } }));
    return out;
}

async function sacar(id: string): Promise<boolean> {
    const corte = new AbortController(); const t = setTimeout(() => corte.abort(), ESPERA_FOTO_MS);
    try {
        const r = await fetch(`${APP}/api/snapshot/${encodeURIComponent(id)}?w=640`, { cache: "no-store", signal: corte.signal });
        if (r.status !== 200 || !String(r.headers.get("content-type") || "").startsWith("image/")) return false;
        const original = Buffer.from(await r.arrayBuffer());
        if (original.length < 1000) return false;
        const sharp = (await import("sharp")).default;
        const e = estado();
        if (!e.dirLista) { await fs.mkdir(DIR, { recursive: true }); e.dirLista = true; }
        // La grande primero y la chica al final: la fecha de la chica es la que dice «hay foto nueva».
        for (const ancho of [...ANCHOS_FOTO].sort((a, b) => b - a)) {
            const jpg = await sharp(original).rotate().resize({ width: ancho, withoutEnlargement: true }).jpeg({ quality: 70, mozjpeg: true }).toBuffer();
            const tmp = `${ruta(id, ancho)}.${process.pid}.tmp`;
            await fs.writeFile(tmp, jpg);
            await fs.rename(tmp, ruta(id, ancho));
        }
        return true;
    } catch { return false; } finally { clearTimeout(t); }
}

function bombear() {
    const e = estado();
    while (e.enCurso.size < A_LA_VEZ && e.cola.length) {
        const id = e.cola.shift()!;
        if (e.enCurso.has(id)) continue;
        e.enCurso.add(id);
        void sacar(id).then((ok) => { if (ok) e.fallos.delete(id); else e.fallos.set(id, Date.now()); })
            .finally(() => { e.enCurso.delete(id); bombear(); });
    }
}

/**
 * Lo que la grilla pregunta: de cuándo es la foto de cada equipo, y cuántas se están sacando. De
 * paso deja pedidas las que faltan o vencieron (no espera por ellas).
 */
export async function fotosDeEquipos(idsPedidos: string[], forzar = false): Promise<{ fotos: Record<string, number | null>; pendientes: number; sinFoto: string[] }> {
    const ids = idsPedidos.filter(esIdDeEquipo);
    if (!ids.length) return { fotos: {}, pendientes: 0, sinFoto: [] };
    const [equipos, apagados] = await Promise.all([
        prisma.device.findMany({ where: { id: { in: ids } }, select: { id: true, deviceType: true, ip: true } }),
        import("@/lib/apagado").then((m) => m.equiposApagados()).catch(() => new Set<string>()),
    ]);
    // Sólo equipos que existen, tienen cámara y dirección, y no están en un área apagada.
    const conFoto = equipos.filter((d) => d.ip && !SIN_FOTO.has(String(d.deviceType)) && !apagados.has(d.id)).map((d) => d.id);
    const fotos = await fechas(conFoto);
    const e = estado(), ahora = Date.now();
    for (const id of conFoto) {
        if (e.enCurso.has(id) || e.cola.includes(id)) continue;
        if (!debeRenovar({ t: fotos[id], ahora, ultimoFallo: e.fallos.get(id), forzar, ultimoPedido: e.pedidos.get(id) })) continue;
        if (e.cola.length >= TOPE_COLA) break;
        e.cola.push(id); e.pedidos.set(id, ahora);
    }
    bombear();
    const enEspera = new Set([...e.enCurso, ...e.cola]);
    return {
        fotos,
        pendientes: conFoto.filter((id) => enEspera.has(id)).length,
        // Los que se probó hace poco y no dieron foto: la grilla lo dice en vez de quedarse «sacando».
        sinFoto: conFoto.filter((id) => fotos[id] == null && !enEspera.has(id) && e.fallos.has(id)),
    };
}

/** La foto guardada de un equipo, o null. */
export async function leerFotoDeEquipo(id: string, ancho: AnchoFoto): Promise<Buffer | null> {
    if (!esIdDeEquipo(id)) return null;
    try { return await fs.readFile(ruta(id, ancho)); } catch { return null; }
}
