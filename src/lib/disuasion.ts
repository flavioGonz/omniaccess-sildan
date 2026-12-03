import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { prisma } from "@/lib/prisma";
import { registrarGestion } from "@/lib/gestion-alarma";
import { sonarEnDahua, probarAltavoz, type Altavoz } from "@/lib/altavoz-dahua";
import { esTerminal, probarTerminal, sonarEnTerminal, volumenTerminal, fijarVolumenTerminal, asegurarEnTerminal, pararTerminal } from "@/lib/altavoz-terminal";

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
/**
 * La regla de disuasión automática: con el sitio armado, al llegar un evento de una cámara cubierta
 * suena solo ese mensaje. La ejecuta el proceso de eventos (lib-disuasion-auto.js), no la web.
 */
export type Auto = { activo: boolean; mensaje: string | null; clase: "persona" | "vehiculo" | "todo"; esperaSeg: number };
export const AUTO_INICIAL: Auto = { activo: false, mensaje: null, clase: "persona", esperaSeg: 120 };
export type Config = { mensajes: Mensaje[]; altavoces: Record<string, Cobertura>; porDefecto: string | null; auto: Auto };
const VACIA: Config = { mensajes: [], altavoces: {}, porDefecto: null, auto: AUTO_INICIAL };

export async function leerConfig(): Promise<Config> {
    try {
        const f = await prisma.setting.findUnique({ where: { key: CLAVE } });
        const j = f?.value ? JSON.parse(f.value) : {};
        return { mensajes: Array.isArray(j.mensajes) ? j.mensajes : [], altavoces: j.altavoces && typeof j.altavoces === "object" ? j.altavoces : {}, porDefecto: j.porDefecto || null,
            auto: { ...AUTO_INICIAL, ...(j.auto && typeof j.auto === "object" ? j.auto : {}) } };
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

const SELECCION = { id: true, name: true, ip: true, port: true, username: true, password: true, brand: true } as const;
export async function altavoces() { return prisma.device.findMany({ where: { deviceType: "SPEAKER" as any }, select: SELECCION, orderBy: { name: "asc" } }); }
/** Los altavoces que cubren una cámara. */
export async function altavocesDeCamara(camaraId: string | null | undefined) {
    const [todos, c] = await Promise.all([altavoces(), leerConfig()]);
    return todos.filter((a) => { const cob = c.altavoces[a.id]; return !!cob && (cob.todas || (!!camaraId && cob.camaras.includes(camaraId))); });
}

// Un mensaje por vez en cada altavoz: el segundo corta al primero (lo que suena es lo último que se pidió).
const sonando = new Map<string, { cortar: boolean }>();
/**
 * El MP3 de buena calidad de un mensaje, para los altavoces que guardan el archivo y lo reproducen
 * ellos (la terminal VCS-SH30): sale del original que se subió, no del audio de 8 kHz. Se hace una vez.
 */
async function mp3DeCalidad(m: Mensaje): Promise<Buffer | null> {
    const id = m.id.replace(/[^a-z0-9]/gi, ""), hq = path.join(DIR, `${id}.hq.mp3`);
    if (!fs.existsSync(hq)) {
        const orig = fs.readdirSync(DIR).find((f) => f.startsWith(`${id}.orig.`));
        const ok = orig && await ffmpeg(["-y", "-i", path.join(DIR, orig), "-t", "60", "-af", "loudnorm=I=-14:TP=-1.5:LRA=7", "-ar", "44100", "-ac", "1", "-b:a", "128k", hq]);
        if (!ok || !fs.existsSync(hq)) { const comun = path.join(DIR, `${id}.mp3`); return fs.existsSync(comun) ? fs.readFileSync(comun) : null; }
    }
    return fs.readFileSync(hq);
}

async function sonar(a: { id: string; name: string; ip: string; port: number | null; username: string | null; password: string | null; brand: any }, audio: Buffer, m: Mensaje): Promise<{ ok: boolean; error?: string }> {
    if (String(a.brand).toUpperCase() !== "DAHUA") return { ok: false, error: `todavía no se sabe hablarle a un altavoz ${String(a.brand).toLowerCase()}` };
    // La terminal de difusión (DH-VCS-SH30) tiene su propia API: se le sube el mensaje y se le ordena reproducirlo.
    const t = { ip: a.ip, puerto: a.port && a.port !== 554 ? a.port : 80, usuario: a.username, clave: a.password };
    if (await esTerminal(t)) {
        const mp3 = await mp3DeCalidad(m); if (!mp3) return { ok: false, error: "no se pudo preparar el MP3 de ese mensaje" };
        return sonarEnTerminal(t, { nombre: `oa-${m.id.replace(/[^a-z0-9]/gi, "")}.mp3`, mp3, seg: m.seg });
    }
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
    const res = await Promise.all(lista.map(async (a) => ({ a, r: await sonar(a as any, audio, m) })));
    const sonaron = res.filter((x) => x.r.ok).map((x) => x.a.name), fallaron = res.filter((x) => !x.r.ok).map((x) => ({ altavoz: x.a.name, error: x.r.error || "no sonó" }));
    if (p.clave) await registrarGestion(p.clave, "DISUADIO", p.por, { deviceId: p.camaraId || null, detalle: `«${m.nombre}»${sonaron.length ? ` en ${sonaron.join(", ")}` : ""}${fallaron.length ? ` · no sonó en ${fallaron.map((f) => `${f.altavoz} (${f.error})`).join(", ")}` : ""}` });
    console.log(`[disuasion] «${m.nombre}» por ${p.por || "?"}: sonó en ${sonaron.join(", ") || "ninguno"}${fallaron.length ? ` · falló ${fallaron.map((f) => `${f.altavoz}: ${f.error}`).join("; ")}` : ""}`);
    return { ok: sonaron.length > 0, sonaron, fallaron, mensaje: m.nombre, error: sonaron.length ? undefined : fallaron[0]?.error };
}

/*
 * VOCEO (3/12, Mauricio: «tengo que poder hacer voceo en estos parlantes, en vivo, desde OmniAccess»).
 * El operador mantiene apretado «Hablar», y al soltar lo dicho sale por el altavoz: el navegador graba
 * el micrófono, lo manda acá, se pasa a G.711 y se entrega por el canal de audio de retorno ONVIF del
 * equipo (su RTSP en el 554, pista «sendonly»: medido contra el DH-VCS-SH30). El que habla con el
 * equipo es go2rtc, que ya sabe ese canal de retorno; acá sólo se le da el archivo.
 */
const GO2RTC = (process.env.GO2RTC_API || "http://127.0.0.1:1984").replace(/\/$/, "");
export async function vocear(p: { camaraId?: string | null; altavozId?: string | null; audio: Buffer; extension: string; clave?: string | null; por: string | null }): Promise<Resultado> {
    if (p.audio.length < 800) return { ok: false, sonaron: [], fallaron: [], error: "No llegó audio del micrófono." };
    if (p.audio.length > 3 * 1024 * 1024) return { ok: false, sonaron: [], fallaron: [], error: "El mensaje es demasiado largo (máximo 30 segundos)." };
    const lista = p.altavozId ? (await altavoces()).filter((a) => a.id === p.altavozId) : await altavocesDeCamara(p.camaraId);
    if (!lista.length) return { ok: false, sonaron: [], fallaron: [], error: p.altavozId ? "Ese altavoz no existe." : "Ningún altavoz cubre esa cámara." };
    fs.mkdirSync(DIR, { recursive: true });
    const id = `voz-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const ext = (p.extension || "webm").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "webm";
    const fuente = path.join(DIR, `${id}.${ext}`), wav = path.join(DIR, `${id}.wav`);
    fs.writeFileSync(fuente, p.audio);
    const borrar = () => { for (const f of [fuente, wav, path.join(DIR, `${id}.mp3`)]) try { fs.unlinkSync(f); } catch { } };
    // Voz: se recorta el silencio del arranque, se empareja el volumen y se limita a 30 s.
    const ok = await ffmpeg(["-y", "-i", fuente, "-t", "30", "-af", "highpass=f=120,loudnorm=I=-14:TP=-1.5:LRA=7", "-ar", "8000", "-ac", "1", "-c:a", "pcm_mulaw", wav], 20000);
    if (!ok || !fs.existsSync(wav) || fs.statSync(wav).size < 1600) { borrar(); return { ok: false, sonaron: [], fallaron: [], error: "No se pudo leer lo grabado por el micrófono." }; }
    const seg = Math.round(((fs.statSync(wav).size - 44) / 8000) * 10) / 10;
    // Para la terminal de difusión, lo dicho se le sube como un MP3 y lo reproduce ella: por el canal
    // de retorno ONVIF (8 kHz, paquetes sueltos) se oía entrecortado (3/12, Mauricio). Se borra al terminar.
    const mp3 = path.join(DIR, `${id}.mp3`);
    const hayMp3 = await ffmpeg(["-y", "-i", fuente, "-t", "30", "-af", "highpass=f=120,loudnorm=I=-14:TP=-1.5:LRA=7", "-ar", "44100", "-ac", "1", "-b:a", "96k", mp3], 20000) && fs.existsSync(mp3);
    const res = await Promise.all(lista.map(async (a) => {
        try {
            const t = { ip: a.ip, puerto: a.port && a.port !== 554 ? a.port : 80, usuario: a.username, clave: a.password };
            if (hayMp3 && String(a.brand).toUpperCase() === "DAHUA" && await esTerminal(t)) {
                const r = await sonarEnTerminal(t, { nombre: `${id}.mp3`, mp3: fs.readFileSync(mp3), seg, efimero: true });
                return { a, error: r.ok ? null : (r.error || "no salió") };
            }
            const nombre = `altavoz_${a.id}`;
            // El flujo del altavoz en go2rtc: su RTSP de audio, con el canal de retorno. Darlo de alta dos veces no hace nada.
            await fetch(`${GO2RTC}/api/streams?name=${encodeURIComponent(nombre)}&src=${encodeURIComponent(`rtsp://${a.ip}:554/audio`)}`, { method: "PUT", signal: AbortSignal.timeout(5000) });
            const r = await fetch(`${GO2RTC}/api/streams?dst=${encodeURIComponent(nombre)}&src=${encodeURIComponent(`ffmpeg:${wav}#audio=pcmu#input=file`)}`, { method: "POST", signal: AbortSignal.timeout(15000) });
            const j: any = await r.json().catch(() => null);
            if (!r.ok || !j || !(j.consumers || []).length) return { a, error: "el altavoz no abrió su canal de audio" };
            return { a, error: null as string | null };
        } catch (e: any) { return { a, error: /timeout|abort/i.test(String(e?.message)) ? "el altavoz no contestó" : "no se pudo hablar con el servicio de video" }; }
    }));
    setTimeout(borrar, Math.ceil(seg + 20) * 1000).unref?.();
    const sonaron = res.filter((x) => !x.error).map((x) => x.a.name), fallaron = res.filter((x) => x.error).map((x) => ({ altavoz: x.a.name, error: x.error as string }));
    if (p.clave) await registrarGestion(p.clave, "DISUADIO", p.por, { deviceId: p.camaraId || null, detalle: `voceo de ${seg} s${sonaron.length ? ` en ${sonaron.join(", ")}` : ""}${fallaron.length ? ` · no salió en ${fallaron.map((f) => `${f.altavoz} (${f.error})`).join(", ")}` : ""}` });
    console.log(`[disuasion] voceo de ${seg} s por ${p.por || "?"}: salió en ${sonaron.join(", ") || "ninguno"}${fallaron.length ? ` · falló ${fallaron.map((f) => `${f.altavoz}: ${f.error}`).join("; ")}` : ""}`);
    return { ok: sonaron.length > 0, sonaron, fallaron, mensaje: `voceo de ${seg} s`, error: sonaron.length ? undefined : fallaron[0]?.error };
}

/**
 * Guardar la regla automática. Al prenderla se deja el mensaje cargado en cada altavoz, porque quien
 * la ejecuta (el proceso de eventos) sólo ordena reproducir: no sube nada.
 */
export async function guardarAuto(a: Partial<Auto>): Promise<{ ok: boolean; error?: string; aviso?: string }> {
    const c = await leerConfig();
    const limpio = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) as Partial<Auto>;
    const auto: Auto = { ...c.auto, ...limpio, clase: (["persona", "vehiculo", "todo"] as const).includes(a.clase as any) ? (a.clase as Auto["clase"]) : c.auto.clase,
        esperaSeg: Math.max(30, Math.min(3600, Math.round(Number(a.esperaSeg ?? c.auto.esperaSeg)) || 120)) };
    const m = c.mensajes.find((x) => x.id === auto.mensaje) || c.mensajes.find((x) => x.id === c.porDefecto) || c.mensajes[0];
    if (auto.activo && !m) return { ok: false, error: "Primero subí o grabá un mensaje." };
    auto.mensaje = m ? m.id : null;
    let aviso: string | undefined;
    if (auto.activo && m) {
        const mp3 = await mp3DeCalidad(m); if (!mp3) return { ok: false, error: "No se pudo preparar el MP3 de ese mensaje." };
        const fallas: string[] = [];
        for (const x of await altavoces()) {
            if (!c.altavoces[x.id]) continue;
            const t = { ip: x.ip, puerto: x.port && x.port !== 554 ? x.port : 80, usuario: x.username, clave: x.password };
            if (!(await esTerminal(t))) { fallas.push(`${x.name} (este modelo no reproduce solo)`); continue; }
            const r = await asegurarEnTerminal(t, { nombre: `oa-${m.id.replace(/[^a-z0-9]/gi, "")}.mp3`, mp3 });
            if (!r.ok) fallas.push(`${x.name} (${r.error})`);
        }
        if (fallas.length) aviso = `No quedó cargado en ${fallas.join(", ")}.`;
    }
    c.auto = auto; await guardarConfig(c);
    return { ok: true, aviso };
}

/** Parar lo que suene: en un altavoz, o en los que cubren una cámara. */
export async function parar(p: { camaraId?: string | null; altavozId?: string | null; por: string | null }): Promise<{ ok: boolean; error?: string; parados: string[] }> {
    const lista = p.altavozId ? (await altavoces()).filter((a) => a.id === p.altavozId) : await altavocesDeCamara(p.camaraId);
    if (!lista.length) return { ok: false, error: "Ningún altavoz para parar.", parados: [] };
    const parados: string[] = [];
    for (const a of lista) {
        const previo = sonando.get(a.id); if (previo) previo.cortar = true;
        const t = { ip: a.ip, puerto: a.port && a.port !== 554 ? a.port : 80, usuario: a.username, clave: a.password };
        if (await esTerminal(t)) { const r = await pararTerminal(t); if (r.ok) parados.push(a.name); } else if (previo) parados.push(a.name);
    }
    console.log(`[disuasion] parar por ${p.por || "?"}: ${parados.join(", ") || "ninguno"}`);
    return { ok: parados.length > 0, parados, error: parados.length ? undefined : "El altavoz no contestó." };
}

/** El volumen de un altavoz (0 a 10), si el equipo lo deja manejar. */
async function terminalDe(altavozId: string) {
    const a = (await altavoces()).find((x) => x.id === altavozId); if (!a) return null;
    const t = { ip: a.ip, puerto: a.port && a.port !== 554 ? a.port : 80, usuario: a.username, clave: a.password };
    return (await esTerminal(t)) ? t : null;
}
export async function volumenDe(altavozId: string): Promise<number | null> { const t = await terminalDe(altavozId); const v = t ? await volumenTerminal(t) : null; return v ? v.salida : null; }
export async function fijarVolumenDe(altavozId: string, n: number): Promise<{ ok: boolean; error?: string }> {
    const t = await terminalDe(altavozId); if (!t) return { ok: false, error: "Este altavoz no deja manejar el volumen desde acá." };
    return fijarVolumenTerminal(t, n);
}

/** ¿Contesta el altavoz? (sin hacer ruido). */
export async function probar(altavozId: string): Promise<{ ok: boolean; error?: string }> {
    const a = (await altavoces()).find((x) => x.id === altavozId); if (!a) return { ok: false, error: "Ese altavoz no existe." };
    if (String(a.brand).toUpperCase() !== "DAHUA") return { ok: false, error: "Por ahora sólo altavoces Dahua." };
    const t = { ip: a.ip, puerto: a.port && a.port !== 554 ? a.port : 80, usuario: a.username, clave: a.password };
    if (await esTerminal(t)) return probarTerminal(t);
    return probarAltavoz(t);
}
