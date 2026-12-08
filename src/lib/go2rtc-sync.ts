import path from "path";
import fs from "fs";
import net from "net";
import { spawn } from "child_process";
import yaml from "js-yaml";
import { prisma } from "@/lib/prisma";
import { getChannelMap, resolveNvrById } from "@/lib/nvr-resolve";
import { usaPrincipal } from "@/lib/nvr-flujos";
import { flujosDelNvr } from "@/lib/nvr-flujos-servidor";
import { olvidarMotivo } from "@/lib/vivo-motivo-memoria";
import { probarRtsp } from "@/lib/rtsp-prueba";

/** ¿Responde el puerto RTSP de este host? (para decidir directo-a-cámara vs NVR). */
function tcpReachable(ip: string, port = 554, ms = 1500): Promise<boolean> {
    return new Promise((resolve) => {
        const s = new net.Socket();
        let done = false;
        const finish = (ok: boolean) => { if (done) return; done = true; try { s.destroy(); } catch { } resolve(ok); };
        s.setTimeout(ms);
        s.once("connect", () => finish(true));
        s.once("timeout", () => finish(false));
        s.once("error", () => finish(false));
        try { s.connect(port, ip); } catch { finish(false); }
    });
}

const CONFIG = process.env.GO2RTC_CONFIG || "/opt/OmniAccess/go2rtc.yaml";
const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";

export type Dev = {
    id: string;
    ip?: string | null;
    username?: string | null;
    password?: string | null;
    brand?: string | null;
    deviceType?: string | null;
    rtspUrl?: string | null;
};

const enc = encodeURIComponent;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const G = require("../../lib-go2rtc.js") as {
    guardarConfig: (f: typeof fs, ruta: string, texto: string) => { borrados: number };
    configLegible: (texto: string, doc: unknown) => boolean;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- el yaml de go2rtc no tiene tipo propio
type DocGo2rtc = any;
/**
 * Leer go2rtc.yaml, cambiarlo y guardarlo, en un solo paso sin `await` en el medio (dos guardados
 * a la vez no se pisan) y sin poder dejarlo roto (lib-go2rtc.js: guardarConfig). `cambiar` devuelve
 * false si no cambió nada, y entonces no se escribe.
 */
function cambiarConfig(cambiar: (doc: DocGo2rtc) => boolean | void): void {
    const texto = fs.existsSync(CONFIG) ? fs.readFileSync(CONFIG, "utf8") : "";
    const doc: DocGo2rtc = (texto ? yaml.load(texto) : null) || {};
    if (!G.configLegible(texto, doc)) throw new Error("go2rtc.yaml no se pudo leer bien; no se toca");
    if (!doc.streams || typeof doc.streams !== "object") doc.streams = {};
    if (cambiar(doc) === false) return;
    G.guardarConfig(fs, CONFIG, yaml.dump(doc, { lineWidth: 400 }));
}

/** RTSP directo a una cámara (LPR), por marca. */
export function rtspDirect(dev: Dev, channel: string): string {
    const user = dev.username || "admin";
    const pass = dev.password || "";
    const cred = pass ? `${enc(user)}:${enc(pass)}@` : `${enc(user)}@`;
    const marca = String(dev.brand || "").toUpperCase();
    // Intelbras usa las mismas rutas que Dahua.
    if (marca === "DAHUA" || marca === "INTELBRAS") {
        return `rtsp://${cred}${dev.ip}:554/cam/realmonitor?channel=1&subtype=${channel === "102" ? 1 : 0}`;
    }
    // Akuvox (porteros): una sola ruta, según su documentación; el RTSP hay que habilitarlo en el equipo.
    if (marca === "AKUVOX") return `rtsp://${cred}${dev.ip}:554/live/ch00_0`;
    return `rtsp://${cred}${dev.ip}:554/Streaming/Channels/${channel}`;
}

/** RTSP de un canal a través de la NVR (para cámaras colgadas de un NVR). */
export function rtspViaNvr(nvr: { ip: string; user: string; pass: string; rtspPort: string; brand: string }, ch: number, hd: boolean): string {
    const cred = nvr.pass ? `${enc(nvr.user)}:${enc(nvr.pass)}@` : `${enc(nvr.user)}@`;
    const port = nvr.rtspPort || "554";
    if (String(nvr.brand).toUpperCase() === "DAHUA") {
        return `rtsp://${cred}${nvr.ip}:${port}/cam/realmonitor?channel=${ch}&subtype=${hd ? 0 : 1}`;
    }
    return `rtsp://${cred}${nvr.ip}:${port}/Streaming/Channels/${ch}${hd ? "01" : "02"}`;
}

/**
 * ¿Ese RTSP entrega video de verdad? Se le pide a ffprobe que lo abra y diga qué trae.
 *
 * 21/10, Otto Villa: el puerto 554 de las cámaras estaba abierto, pero las LPR contestaban
 * «453 Not Enough Bandwidth» al SETUP (ya tenían tomadas todas sus conexiones: el NVR y el
 * sistema que había antes) y otra contestaba datos que no son video. Con «el puerto responde»
 * se elegía el directo y el vivo quedaba en 500. El NVR, en cambio, entregaba esos canales bien.
 */
const PRUEBA_RTSP_MS = 8000;
export function rtspResponde(url: string, ms = PRUEBA_RTSP_MS): Promise<boolean> {
    return new Promise((resolve) => {
        let out = "", listo = false;
        const fin = (ok: boolean) => { if (listo) return; listo = true; try { p.kill("SIGKILL"); } catch { } resolve(ok); };
        const p = spawn("ffprobe", ["-v", "error", "-rtsp_transport", "tcp", "-select_streams", "v:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", "-i", url], { stdio: ["ignore", "pipe", "ignore"] });
        const t = setTimeout(() => fin(false), ms);
        p.stdout.on("data", (d: Buffer) => { out += d.toString(); });
        p.on("close", () => { clearTimeout(t); fin(/video/.test(out)); });
        p.on("error", () => { clearTimeout(t); fin(false); });
    });
}

/**
 * El RTSP para una cámara: directo si de verdad entrega video; si no, y la cámara graba en un NVR
 * dado de alta, el de su canal en el NVR (101 → principal, 102 → secundario). Sin NVR, el directo.
 */
export async function rtspDeCamara(dev: Dev, canal: "101" | "102"): Promise<{ url: string; via: "directo" | "nvr" }> {
    const directo = rtspDirect(dev, canal);
    if (dev.ip && await rtspResponde(directo)) return { url: directo, via: "directo" };
    try {
        const e = dev.ip ? (await getChannelMap())[dev.ip] : null;
        const nvr = e?.ch ? await resolveNvrById(e.nvrId) : null;
        if (nvr && e) return { url: rtspViaNvr(nvr, e.ch, canal === "101"), via: "nvr" };
    } catch { /* sin mapa: queda el directo */ }
    return { url: directo, via: "directo" };
}

// El segundo origen de cada stream es un ffmpeg que transcodifica a H.264 (los canales
// H.265 no se ven en el navegador). `#hardware=vaapi` sólo si hay GPU: en el contenedor
// de San Nicolás no existe /dev/dri y con vaapi el productor moría en silencio → vivo en
// negro para cualquier cámara guardada desde la UI. Se mira el equipo, no la rama.
const DRI = "/dev/dri/renderD128";
let _gpu: boolean | null = null;
function transcode(n: string): string {
    if (_gpu === null) { try { _gpu = fs.existsSync(DRI); } catch { _gpu = false; } }
    return `ffmpeg:${n}#video=h264${_gpu ? "#hardware=vaapi" : ""}`;
}

/** Un stream con un solo origen y sin transcode (el anillo de dispatch-worker copia lo que llega). */
async function writeStreamSolo(name: string, src: string): Promise<void> {
    try { cambiarConfig((doc) => { doc.streams[name] = [src]; }); }
    catch (e) { console.error("[go2rtc-sync] yaml:", (e as any)?.message); }
    try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000);
        await fetch(`${GO2RTC}/api/streams?name=${enc(name)}&src=${enc(src)}`, { method: "PUT", signal: c.signal });
        clearTimeout(t);
    } catch { }
}

/**
 * Quita streams de go2rtc (del yaml y en caliente). Lo usa el apagado de un área (lib/apagado):
 * un equipo apagado no tiene vivo, y go2rtc no le abre conexiones a la cámara.
 */
export async function quitarStreams(nombres: string[]): Promise<void> {
    if (!nombres.length) return;
    try {
        if (fs.existsSync(CONFIG)) cambiarConfig((doc) => {
            let cambio = false;
            for (const n of nombres) if (n in doc.streams) { delete doc.streams[n]; cambio = true; }
            return cambio;
        });
    } catch (e) { console.error("[go2rtc-sync] yaml:", (e as any)?.message); }
    for (const n of nombres) {
        try {
            const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000);
            await fetch(`${GO2RTC}/api/streams?src=${enc(n)}`, { method: "DELETE", signal: c.signal });
            clearTimeout(t);
        } catch { }
    }
}

async function writeStreams(name: string, nameHd: string, sd: string, hd: string): Promise<void> {
    // La cámara se volvió a guardar (quizá con la clave corregida): lo averiguado de por qué no abría
    // su vivo ya no vale (lib/vivo-motivo), y el visor tiene que volver a intentar.
    olvidarMotivo(name);
    // 1) Persistir en go2rtc.yaml
    try {
        cambiarConfig((doc) => {
            doc.streams[name] = [sd, transcode(name)];
            doc.streams[nameHd] = [hd, transcode(nameHd)];
        });
    } catch (e) { console.error("[go2rtc-sync] yaml:", (e as any)?.message); }
    // 2) En caliente por la API — registrar RTSP crudo + productor ffmpeg de transcode a H264
    //    (sin el transcode, los canales H265 devuelven 500 a stream.mp4?video=h264 y el navegador no reproduce)
    const put = async (n: string, ...srcs: string[]) => {
        try {
            const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000);
            const qs = srcs.map((x) => `src=${enc(x)}`).join("&"); // go2rtc: un solo PUT fija TODAS las fuentes
            await fetch(`${GO2RTC}/api/streams?name=${enc(n)}&${qs}`, { method: "PUT", signal: c.signal });
            clearTimeout(t);
        } catch { }
    };
    await put(name, sd, transcode(name));
    await put(nameHd, hd, transcode(nameHd));
}

/**
 * Registra (o actualiza) el stream go2rtc de una cámara. Cubre:
 *  - LPR_CAMERA Hikvision: RTSP directo a la cámara (como siempre).
 *  - CAMERA (colgada de un NVR): RTSP a través de la NVR + canal (marca de la NVR),
 *    robusto aunque la cámara física sea de otra marca.
 * Nombre del stream: lpr_<id> (SD) y lpr_<id>_hd (HD) — compatible con el visor.
 */
/** ¿El RTSP del NVR entrega video? Se recuerda un rato por NVR (con 64 canales no se prueba 64 veces). */
const _rtspNvr: Map<string, { ok: boolean; al: number }> = (globalThis as any).__rtspNvr ?? new Map();
(globalThis as any).__rtspNvr = _rtspNvr;
async function nvrRtspResponde(nvr: { ip: string; user: string; pass: string; rtspPort: string; brand: string }, ch: number): Promise<boolean> {
    const k = `${nvr.ip}:${nvr.rtspPort || 554}`;
    const c = _rtspNvr.get(k);
    if (c && Date.now() - c.al < 10 * 60_000) return c.ok;
    const ok = (await tcpReachable(nvr.ip, Number(nvr.rtspPort) || 554, 2000)) && (await rtspResponde(rtspViaNvr(nvr, ch, false)));
    _rtspNvr.set(k, { ok, al: Date.now() });
    return ok;
}
/*
 * Vivo de un canal de NVR Dahua sin RTSP publicado (sólo el puerto 80, p. ej. por internet).
 * Antes iba por el MJPEG del sub-stream (/cgi-bin/mjpg/video.cgi) y ffmpeg lo pasaba a H.264 por
 * CPU: ~12 s al primer cuadro y un proceso ffmpeg por cámara. Ahora va por el RTSP que el NVR
 * ofrece dentro de un WebSocket en el 80 (`/rtspoverwebsocket`, el del web V5), a través del
 * puente local `dahua-puente.js` (PM2 `dahua-puente`): go2rtc recibe el H.265/H.264 original
 * y lo entrega tal cual al navegador que lo reproduce. El transcode a H.264 queda sólo como
 * respaldo para el navegador que no decodifica H.265.
 * Change openspec nvr-dahua-wizsense, tarea 2.2.
 */
const PUERTO_PUENTE = Number(process.env.DAHUA_PUENTE_PUERTO || 8556);
const ARCHIVO_PUENTE = path.join(process.cwd(), "data", "dahua-puente.json");
function registrarEnPuente(id: string, nvr: { ip: string; user: string; pass: string }, hostPuerto: string) {
    try {
        const [host, puerto] = hostPuerto.split(":");
        fs.mkdirSync(path.dirname(ARCHIVO_PUENTE), { recursive: true });
        let doc: any = {};
        try { doc = JSON.parse(fs.readFileSync(ARCHIVO_PUENTE, "utf8")); } catch { }
        const nuevo = { host, port: Number(puerto) || 80, user: nvr.user || "admin", pass: nvr.pass || "" };
        if (JSON.stringify(doc[id]) === JSON.stringify(nuevo)) return;
        doc[id] = nuevo;
        fs.writeFileSync(ARCHIVO_PUENTE, JSON.stringify(doc, null, 2), { mode: 0o600 });
        try { fs.chmodSync(ARCHIVO_PUENTE, 0o600); } catch { }
    } catch (e) { console.error("[go2rtc-sync] puente dahua:", (e as any)?.message); }
}
/*
 * El subflujo de un canal Dahua por el puente queda abierto siempre (`preload` de go2rtc): armar
 * una sesión contra el NVR por internet tarda, y con la pared entera abriéndose a la vez los
 * últimos canales tardaban más de 10 s. Abierto de antemano, la baldosa arranca en el acto.
 * Costo: el ancho de banda del subflujo de cada canal, constante, del NVR a este servidor.
 */
function precargar(name: string) {
    try {
        cambiarConfig((doc) => {
            if (!doc.preload || typeof doc.preload !== "object") doc.preload = {};
            if (doc.preload[name]) return false;
            doc.preload[name] = "video";
        });
    } catch (e) { console.error("[go2rtc-sync] preload:", (e as any)?.message); }
}
async function vivoPuenteDahua(nvrId: string, nvr: { ip: string; user: string; pass: string }, ch: number): Promise<{ sd: string; hd: string }> {
    const { hostHttp } = await import("@/lib/host-http");
    registrarEnPuente(nvrId, nvr, await hostHttp(nvr.ip));
    const base = `rtsp://127.0.0.1:${PUERTO_PUENTE}/${nvrId}/cam/realmonitor?channel=${ch}`;
    // #timeout=30: el NVR atiende el armado de cada sesión de a una; con muchos canales abriéndose a
    // la vez, los últimos tardan más que los 5 s que go2rtc espera por defecto y entraban en un
    // bucle de cortar y reintentar (12/11: sólo 16 de 35 canales fluían).
    return { sd: `${base}&subtype=1#timeout=30`, hd: `${base}&subtype=0#timeout=30` };
}

export async function syncLprStream(dev: Dev): Promise<void> {
    try {
        if (!dev) return;

        const name = `lpr_${dev.id}`;
        const nameHd = `${name}_hd`;

        // Un equipo de un área apagada no tiene vivo (lib/apagado): guardarlo no se lo vuelve a abrir.
        const { equiposApagados } = await import("@/lib/apagado");
        if ((await equiposApagados()).has(dev.id)) { await quitarStreams([name, nameHd]); return; }

        // Cámaras interiores (intrusión de San Nicolás): traen su RTSP escrito a mano
        // (cualquier marca/canal), se usa tal cual y no se arma desde la IP. El mismo
        // origen va a las dos entradas, y writeStreams ya agrega el transcode a H264.
        if (dev.deviceType === "LPR_INTERIOR") {
            if (!dev.rtspUrl || !dev.rtspUrl.trim()) return;
            await writeStreams(name, nameHd, dev.rtspUrl.trim(), dev.rtspUrl.trim());
            return;
        }

        if (!dev.ip) return;

        /*
         * Bosch (20/10, contador de filas del Hospital Británico en el lab): `?inst=1` es el primer
         * flujo y `?inst=2` el segundo; `h26x=4` le pide H.264. Antes una Bosch no tenía receta y
         * guardarla desde la ficha no registraba su vivo. Un contador de filas además tiene
         * `bosch_<ip>`, el stream que graba el anillo de clips de las alertas de fila (dispatch-worker).
         */
        if (String(dev.brand || "").toUpperCase() === "BOSCH") {
            const cred = dev.password ? `${enc(dev.username || "service")}:${enc(dev.password)}@` : dev.username ? `${enc(dev.username)}@` : "";
            const sd = `rtsp://${cred}${dev.ip}:554/?inst=2&h26x=4`, hd = `rtsp://${cred}${dev.ip}:554/?inst=1&h26x=4`;
            await writeStreams(name, nameHd, sd, hd);
            if (dev.deviceType === "QUEUE_COUNTER") await writeStreamSolo(`bosch_${dev.ip.replace(/\./g, "_")}`, sd);
            return;
        }

        // Un portero o un control de acceso con cámara tiene vivo como una cámara común (13/11: el
        // portero de Otto es un canal de su NVR; al pasarlo de CAMERA a Portero, guardarlo dejaba de
        // registrar su stream).
        if (dev.deviceType === "CAMERA" || dev.deviceType === "DOOR_INTERCOM" || dev.deviceType === "ACCESS_CONTROL") {
            // resolver NVR + canal por el mapa
            try {
                const map = await getChannelMap();
                const entry = map[dev.ip];
                if (entry && entry.ch) {
                    const nvr = await resolveNvrById(entry.nvrId);
                    if (nvr) {
                        // VIVO SD: directo a la cámara si su RTSP responde (menos latencia + descarga al NVR);
                        //          si no responde (cámara aislada detrás del NVR), cae al NVR.
                        // VIVO HD: siempre por el NVR (el main es H265 y se transcodifica igual).
                        // «Responde» es que entrega video, no que el puerto esté abierto (ver rtspResponde).
                        const direct = (await tcpReachable(dev.ip, 554, 1500)) && (await rtspResponde(rtspDirect(dev, "102")));
                        // NVR Dahua sin el RTSP publicado (sólo el 80, p. ej. por internet): el vivo va por el
                        // RTSP que el NVR ofrece dentro de un WebSocket en el 80 (ver vivoPuenteDahua).
                        if (!direct && entry.nvrId && String(nvr.brand).toUpperCase() === "DAHUA" && !(await nvrRtspResponde(nvr, entry.ch))) {
                            const { sd, hd } = await vivoPuenteDahua(entry.nvrId, nvr, entry.ch);
                            console.log(`[go2rtc-sync] ${dev.ip} vivo por el puente RTSP-WebSocket del NVR Dahua (sin 554)`);
                            await writeStreams(name, nameHd, sd, hd);
                            precargar(name);
                            return;
                        }
                        const sd = direct ? rtspDirect(dev, "102") : rtspViaNvr(nvr, entry.ch, false);
                        console.log(`[go2rtc-sync] ${dev.ip} SD=${direct ? "directo-cámara" : "vía-NVR"}`);
                        await writeStreams(name, nameHd, sd, rtspViaNvr(nvr, entry.ch, true));
                        return;
                    }
                }
            } catch { }
            // sin mapeo: intentar directo por marca
            await writeStreams(name, nameHd, rtspDirect(dev, "102"), rtspDirect(dev, "101"));
            return;
        }

        // LPR: sólo Hikvision (flota del primer barrio); otras marcas quedan manuales.
        if (dev.deviceType !== "LPR_CAMERA") return;
        if (dev.brand && dev.brand !== "HIKVISION") return;
        // Directo si entrega video; si no (conexiones agotadas, 453), por su canal en el NVR.
        const [sdL, hdL] = [await rtspDeCamara(dev, "102"), await rtspDeCamara(dev, "101")];
        await writeStreams(name, nameHd, sdL.url, hdL.url);
    } catch (e) {
        console.error("[go2rtc-sync] failed:", (e as any)?.message);
    }
}

/**
 * Vivo de un canal de NVR que todavía no es un equipo: la vista previa al importar y los puertos
 * de la cabecera del NVR. Se registra en go2rtc sólo en memoria (no en el yaml): es para mirar,
 * no una cámara dada de alta. Tomado de Los Olivos (main), con el transcode de esta instalación.
 * Devuelve el id con que se arma el nombre del stream (`lpr_<id>`), como el de un equipo.
 */
export async function registrarCanalNvr(nvrId: string, ch: number): Promise<string | null> {
    const nvr = await resolveNvrById(nvrId);
    if (!nvr || !ch) return null;
    const id = `nvrch-${nvrId}-${ch}`;
    const name = `lpr_${id}`;
    // Un canal sin subflujo en el grabador (lib/nvr-flujos) sale del principal: pedirle el 102 da 404
    // y el vivo quedaba en negro. Se sabe por la lista de flujos del grabador, no probando.
    const sinSub = String(nvr.brand || "").toUpperCase() !== "DAHUA" && usaPrincipal(await flujosDelNvr(nvrId).catch(() => null), ch);
    await ponerEnMemoria(name, rtspViaNvr(nvr, ch, sinSub));
    await ponerEnMemoria(`${name}_hd`, rtspViaNvr(nvr, ch, true));
    return id;
}

/** Registra un stream en go2rtc sólo en memoria (no en el yaml), con su conversión a H.264 de respaldo. */
async function ponerEnMemoria(n: string, src: string): Promise<boolean> {
    try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000);
        const r = await fetch(`${GO2RTC}/api/streams?name=${enc(n)}&src=${enc(src)}&src=${enc(transcode(n))}`, { method: "PUT", signal: c.signal });
        clearTimeout(t);
        return r.ok;
    } catch { return false; }
}

/**
 * EL VIVO DE UNA CÁMARA, POR SU GRABADOR, CUANDO EL DIRECTO NO ABRE (4/12).
 *
 * Nico: «si la cámara no entrega flujo directo porque sus credenciales individuales no andan, ¿el
 * video no debería irse a buscar al NVR?». Sí, y ya se hacía (rtspDeCamara), pero con dos huecos:
 *  · sólo se decidía AL GUARDAR la cámara: una que dejaba de contestar después se quedaba en negro;
 *  · una cámara con un RTSP propio cargado se saltaba la decisión entera. Medido en el lab: de 74
 *    cámaras, 22 ya salían por su NVR por tener la clave rechazada; Perimetral 36, con RTSP propio,
 *    seguía con el directo y la clave mala, y su grabador (NVR .123) entregaba el canal sin problema.
 *
 * Esto lo decide EN EL MOMENTO: lo llama quien acaba de comprobar que el RTSP registrado no abre
 * (vivo-motivo-servidor). Si la cámara está en el mapa de canales y su grabador entrega ese canal,
 * el stream se registra de nuevo con el del grabador.
 *
 * QUEDA EN LA MEMORIA de go2rtc, no en el yaml: es un reemplazo mientras el directo no ande, no un
 * cambio de la cámara. Guardarla (con la clave corregida) vuelve a decidir desde cero.
 *
 * CUIDADO CON EL GRABADOR: si es el grabador el que rechaza la clave, no se le prueba una vez por
 * cada una de sus dieciséis cámaras. Se recuerda media hora.
 */
const NVR_RECHAZA_MS = 30 * 60_000;
const nvrRechaza = new Map<string, number>();
export type PorNvr = "ok" | "ya" | "sin-nvr" | "no-entrega";
export async function vivoPorNvr(deviceId: string, origenActual: string | null): Promise<PorNvr> {
    const dev = await prisma.device.findUnique({ where: { id: deviceId }, select: { ip: true, name: true, deviceType: true } });
    if (!dev?.ip || String(dev.deviceType) === "NVR") return "sin-nvr";
    const e = (await getChannelMap())[dev.ip];
    const nvr = e?.ch ? await resolveNvrById(e.nvrId) : null;
    if (!nvr || !e) return "sin-nvr";
    const sinSub = String(nvr.brand || "").toUpperCase() !== "DAHUA" && !!e.nvrId && usaPrincipal(await flujosDelNvr(e.nvrId).catch(() => null), e.ch);
    const sd = rtspViaNvr(nvr, e.ch, sinSub), hd = rtspViaNvr(nvr, e.ch, true);
    // Ya salía del grabador y es eso lo que no abre: no hay a dónde más ir.
    const actual = String(origenActual || "").replace(/\/+$/, "");
    if (actual && (actual === sd || actual === hd)) return "ya";
    const clave = e.nvrId || nvr.ip;
    const rechazo = nvrRechaza.get(clave);
    if (rechazo && Date.now() - rechazo < NVR_RECHAZA_MS) return "no-entrega";
    const m = await probarRtsp(sd);
    if (m === "clave") nvrRechaza.set(clave, Date.now());
    if (m !== null) return "no-entrega";
    const name = `lpr_${deviceId}`;
    if (!(await ponerEnMemoria(name, sd))) return "no-entrega";
    await ponerEnMemoria(`${name}_hd`, hd);
    console.log(`[go2rtc-sync] ${dev.name}: el directo no abre; el vivo pasa a salir de su grabador, canal ${e.ch}`);
    return "ok";
}
