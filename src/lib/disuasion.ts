import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { prisma } from "@/lib/prisma";
import { registrarGestion } from "@/lib/gestion-alarma";
import { sonarEnDahua, probarAltavoz, type Altavoz } from "@/lib/altavoz-dahua";

/**
 * DISUASIÓN de intrusión (2/12, SST): ante un evento, hacer sonar un mensaje por un altavoz del sitio.
 *
 * Las piezas:
 *  · un ALTAVOZ es un equipo (tipo SPEAKER) con su dirección y credencial, como cualquier otro;
 *  · a cada altavoz se le dice QUÉ CÁMARAS CUBRE: un evento de esas cámaras lo ofrece para disuadir;
 *  · los MENSAJES son audios que se suben una vez (mp3, wav, m4a…) y se convierten al formato del altavoz;
 *  · cada vez que suena queda en la bitácora del evento, con quién lo hizo.
 *
 * Quién puede: sonar pide el permiso «Disuadir por altavoz»; configurar, «Reglas de intrusión».
 * Por ahora sabe hablarle a un altavoz Dahua por HTTP (lib/altavoz-dahua), y OmniAccess tiene que
 * poder llegarle por la red. Sin probar con el equipo: lo que no ande se informa, no se disimula.
 *
 * Todo se guarda en el ajuste DISUASION (JSON) y los audios en disco, en DIR.
 */
const CLAVE = "DISUASION";
export const DIR = process.env.DISUASION_DIR || path.join(process.cwd(), "data", "disuasion");
export type Mensaje = { id: string; nombre: string; archivo: string; seg: number };
export type Cobertura = { camaras: string[]; todas: boolean };
export type Config = { mensajes: Mensaje[]; altavoces: Record<string, Cobertura>; porDefecto: string | null };
const VACIA: Config = { mensajes: [], altavoces: {}, porDefecto: null };

export async function leerConfig(): Promise<Config> {
    try {
        const f = await prisma.setting.findUnique({ where: { key: CLAVE } });
        const j = f?.value ? JSON.parse(f.value) : {};
        return { mensajes: Array.isArray(j.mensajes) ? j.mensajes : [], altavoces: j.altavoces && typeof j.altavoces === "object" ? j.altavoces : {}, porDefecto: j.porDefecto || null };
    } catch { return VACIA; }
}
async function guardarConfig(c: Config) {
    const value = JSON.stringify(c);
    await prisma.setting.upsert({ where: { key: CLAVE }, update: { value }, create: { key: CLAVE, value } });
}

function ffmpeg(args: string[], topeMs = 30000): Promise<boolean> {
    return new Promise((resolve) => {
        let listo = false; const fin = (v: boolean) => { if (!listo) { listo = true; resolve(v); } };
        try {
            const ff = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "ignore"] });
            const t = setTimeout(() => { try { ff.kill("SIGKILL"); } catch { } fin(false); }, topeMs);
            ff.on("close", (c) => { clearTimeout(t); fin(c === 0); }); ff.on("error", () => { clearTimeout(t); fin(false); });
        } catch { fin(false); }
    });
}

/** Sube un mensaje: guarda el original y lo deja convertido a G.711A (8 kHz, mono), que es lo que entiende el altavoz. */
export async function agregarMensaje(nombre: string, original: Buffer, extension: string): Promise<{ ok: true; mensaje: Mensaje } | { ok: false; error: string }> {
    const limpio = nombre.trim().slice(0, 60); if (!limpio) return { ok: false, error: "Falta el nombre del mensaje." };
    if (original.length < 200) return { ok: false, error: "El archivo está vacío." };
    if (original.length > 8 * 1024 * 1024) return { ok: false, error: "El audio pesa más de 8 MB: un mensaje de disuasión es corto." };
    fs.mkdirSync(DIR, { recursive: true });
    const id = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const ext = /^[a-z0-9]{2,5}$/i.test(extension) ? extension.toLowerCase() : "bin";
    const fuente = path.join(DIR, `${id}.orig.${ext}`), alaw = path.join(DIR, `${id}.alaw`), escucha = path.join(DIR, `${id}.mp3`);
    fs.writeFileSync(fuente, original);
    // Un poco más fuerte y parejo (loudnorm): afuera compite con el viento y el tránsito. Tope de 60 s.
    const ok = await ffmpeg(["-y", "-i", fuente, "-t", "60", "-af", "loudnorm=I=-14:TP=-1.5:LRA=7", "-ar", "8000", "-ac", "1", "-f", "alaw", alaw]);
    if (!ok || !fs.existsSync(alaw) || fs.statSync(alaw).size < 800) { for (const f of [fuente, alaw]) try { fs.unlinkSync(f); } catch { } return { ok: false, error: "No se pudo leer ese archivo como audio." }; }
    await ffmpeg(["-y", "-f", "alaw", "-ar", "8000", "-ac", "1", "-i", alaw, "-b:a", "48k", escucha]);      // para escucharlo en el navegador tal como va a sonar
    const mensaje: Mensaje = { id, nombre: limpio, archivo: `${id}.alaw`, seg: Math.round(fs.statSync(alaw).size / 800) / 10 };
    const c = await leerConfig(); c.mensajes.push(mensaje); if (!c.porDefecto) c.porDefecto = id;
    await guardarConfig(c);
    return { ok: true, mensaje };
}
export async function quitarMensaje(id: string) {
    const c = await leerConfig(); const m = c.mensajes.find((x) => x.id === id); if (!m) return;
    c.mensajes = c.mensajes.filter((x) => x.id !== id); if (c.porDefecto === id) c.porDefecto = c.mensajes[0]?.id || null;
    await guardarConfig(c);
    try { for (const f of fs.readdirSync(DIR)) if (f.startsWith(id + ".")) fs.unlinkSync(path.join(DIR, f)); } catch { }
}
export async function elegirPorDefecto(id: string) { const c = await leerConfig(); if (c.mensajes.some((m) => m.id === id)) { c.porDefecto = id; await guardarConfig(c); } }
export async function guardarCobertura(altavozId: string, cob: Cobertura) {
    const c = await leerConfig(); c.altavoces[altavozId] = { camaras: [...new Set((cob.camaras || []).map(String))].slice(0, 300), todas: !!cob.todas };
    await guardarConfig(c);
}
/** El audio para escuchar un mensaje desde el panel. */
export function archivoDeEscucha(id: string): string | null { const f = path.join(DIR, `${id.replace(/[^a-z0-9]/gi, "")}.mp3`); return fs.existsSync(f) ? f : null; }

const SELECCION = { id: true, name: true, ip: true, port: true, username: true, password: true, brand: true, areaId: true } as const;
export async function altavoces() { return prisma.device.findMany({ where: { deviceType: "SPEAKER" as any }, select: SELECCION, orderBy: { name: "asc" } }); }
/** Los altavoces que cubren una cámara. */
export async function altavocesDeCamara(camaraId: string | null | undefined) {
    const [todos, c] = await Promise.all([altavoces(), leerConfig()]);
    return todos.filter((a) => { const cob = c.altavoces[a.id]; return !!cob && (cob.todas || (!!camaraId && cob.camaras.includes(camaraId))); });
}

// Un mensaje por vez en cada altavoz: el segundo corta al primero (lo que suena es lo último que se pidió).
const sonando = new Map<string, { cortar: boolean }>();
async function sonar(a: { id: string; name: string; ip: string; port: number | null; username: string | null; password: string | null; brand: any }, audio: Buffer): Promise<{ ok: boolean; error?: string }> {
    if (String(a.brand).toUpperCase() !== "DAHUA") return { ok: false, error: `todavía no se sabe hablarle a un altavoz ${String(a.brand).toLowerCase()}` };
    const previo = sonando.get(a.id); if (previo) previo.cortar = true;
    const mio = { cortar: false }; sonando.set(a.id, mio);
    const destino: Altavoz = { ip: a.ip, puerto: a.port && a.port !== 554 ? a.port : 80, usuario: a.username, clave: a.password };
    const r = await sonarEnDahua(destino, audio, mio);
    if (sonando.get(a.id) === mio) sonando.delete(a.id);
    return r;
}

export type Resultado = { ok: boolean; sonaron: string[]; fallaron: { altavoz: string; error: string }[]; mensaje?: string; error?: string };
/**
 * Hace sonar un mensaje. `camaraId` elige los altavoces que la cubren; `altavozId`, uno puntual
 * (la prueba desde su ficha). Si viene `clave` (la del evento), queda en su bitácora.
 */
export async function disuadir(p: { camaraId?: string | null; altavozId?: string | null; mensajeId?: string | null; clave?: string | null; por: string | null }): Promise<Resultado> {
    const c = await leerConfig();
    const m = c.mensajes.find((x) => x.id === (p.mensajeId || c.porDefecto)) || c.mensajes[0];
    if (!m) return { ok: false, sonaron: [], fallaron: [], error: "No hay ningún mensaje cargado. Subí uno en la ficha de un altavoz." };
    let audio: Buffer; try { audio = fs.readFileSync(path.join(DIR, m.archivo)); } catch { return { ok: false, sonaron: [], fallaron: [], error: "El audio de ese mensaje ya no está en el servidor." }; }
    const lista = p.altavozId ? (await altavoces()).filter((a) => a.id === p.altavozId) : await altavocesDeCamara(p.camaraId);
    if (!lista.length) return { ok: false, sonaron: [], fallaron: [], error: p.altavozId ? "Ese altavoz no existe." : "Ningún altavoz cubre esa cámara." };
    const res = await Promise.all(lista.map(async (a) => ({ a, r: await sonar(a as any, audio) })));
    const sonaron = res.filter((x) => x.r.ok).map((x) => x.a.name), fallaron = res.filter((x) => !x.r.ok).map((x) => ({ altavoz: x.a.name, error: x.r.error || "no sonó" }));
    if (p.clave) await registrarGestion(p.clave, "DISUADIO", p.por, { deviceId: p.camaraId || null, detalle: `«${m.nombre}»${sonaron.length ? ` en ${sonaron.join(", ")}` : ""}${fallaron.length ? ` · no sonó en ${fallaron.map((f) => `${f.altavoz} (${f.error})`).join(", ")}` : ""}` });
    console.log(`[disuasion] «${m.nombre}» por ${p.por || "?"}: sonó en ${sonaron.join(", ") || "ninguno"}${fallaron.length ? ` · falló ${fallaron.map((f) => `${f.altavoz}: ${f.error}`).join("; ")}` : ""}`);
    return { ok: sonaron.length > 0, sonaron, fallaron, mensaje: m.nombre, error: sonaron.length ? undefined : fallaron[0]?.error };
}

/** ¿Contesta el altavoz? (sin hacer ruido). */
export async function probar(altavozId: string): Promise<{ ok: boolean; error?: string }> {
    const a = (await altavoces()).find((x) => x.id === altavozId); if (!a) return { ok: false, error: "Ese altavoz no existe." };
    if (String(a.brand).toUpperCase() !== "DAHUA") return { ok: false, error: "Por ahora sólo altavoces Dahua." };
    return probarAltavoz({ ip: a.ip, puerto: a.port && a.port !== 554 ? a.port : 80, usuario: a.username, clave: a.password });
}
