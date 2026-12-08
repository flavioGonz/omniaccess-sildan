import { spawn } from "child_process";
import { hostHttp } from "@/lib/host-http";
import type { NvrConn } from "@/lib/nvr-resolve";
import { pasamanosSdpH264, sdpCambiado, marcarSdpCambiado, esSdpCambiado } from "@/lib/rtsp-sdp";
import { configClips, filtroEscala, CRF_POR_CALIDAD, MARCA_AGUA_ANCHO, MARCA_AGUA_MARGEN, marcaEnEsquina, type ConfigClip } from "@/lib/clips";

/**
 * Cortar video de la grabación de un NVR: la URL RTSP de playback, el códec del canal y los
 * argumentos de ffmpeg.
 *
 * Vivía adentro de /api/nvr/playback. Salió de ahí para que el clip de una alerta y el que
 * un operador manda por WhatsApp (lib/clip-instante) salgan del MISMO corte que el que se ve
 * y se baja en el panel: antes el worker de despachos tenía su propio ffmpeg, atado a las
 * cámaras de fila del primer barrio, y en San Nicolás no producía nada. Es un módulo sólo de
 * servidor (lib/clips lo importa también una pantalla del navegador, y esto lanza procesos).
 */

// El NVR Hikvision (DS-7732NXI del primer barrio) interpreta starttime/endtime como HORA LOCAL
// del equipo aunque lleven sufijo Z (verificado: ContentMgmt/search devuelve los
// segmentos con hora local "Z"). Formateamos en la zona del NVR (America/Montevideo).
const NVR_TZ = "America/Montevideo";
export function fmtNvr(ms: number): string {
    const d = new Date(ms);
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: NVR_TZ, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).formatToParts(d);
    const g = (t: string) => parts.find((p) => p.type === t)?.value || "00";
    const hh = g("hour") === "24" ? "00" : g("hour");
    return `${g("year")}${g("month")}${g("day")}T${hh}${g("minute")}${g("second")}Z`;
}
export function fmtDahua(ms: number): string {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: NVR_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(new Date(ms));
    const g = (t: string) => parts.find((p) => p.type === t)?.value || "00";
    const hh = g("hour") === "24" ? "00" : g("hour");
    return `${g("year")}_${g("month")}_${g("day")}_${hh}_${g("minute")}_${g("second")}`;
}

// ── Códec del canal (cacheado): si el origen ya es H.264, lo pasamos DIRECTO al
// navegador con -c:v copy (remux puro, sin decode/scale/encode) → arranque casi
// instantáneo y CERO carga de GPU. Solo HEVC/H.265 necesita transcode (el navegador
// no lo reproduce en MP4). El códec de un canal es constante, así que cacheamos por
// (ip:ch) por 30 min. (ffprobe verificado: el H.264+/SmartCodec de estos NVR decodifica
// limpio; lo "corrupto" del restream RTSP de la lección de campo era de otra serie.)
export const DRI = "/dev/dri/renderD128";
let _gpu: boolean | null = null;
export function tieneGpu(): boolean {
    if (_gpu === null) { try { _gpu = require("fs").existsSync(DRI); } catch { _gpu = false; } }
    return _gpu!;
}

type CodecHit = { c: string; ts: number };
const codecCache: Map<string, CodecHit> = (globalThis as any).__nvrCodec ?? new Map<string, CodecHit>();
(globalThis as any).__nvrCodec = codecCache;
const CODEC_TTL = 30 * 60 * 1000;

function isapiCodecHik(conn: any, ch: string): Promise<string | null> {
    // Lee <videoCodecType> del canal por ISAPI (HTTP+Digest) ~200ms. Mucho mas barato
    // que abrir un RTSP de playback solo para sondear el codec.
    return new Promise((resolve) => {
        const p = spawn("curl", [
            "-s", "--digest", "-u", `${conn.user}:${conn.pass}`, "--max-time", "5",
            `http://${conn.ip}/ISAPI/Streaming/channels/${ch}01`,
        ], { stdio: ["ignore", "pipe", "ignore"] });
        let out = "";
        const killer = setTimeout(() => { try { p.kill("SIGKILL"); } catch { } resolve(null); }, 6000);
        p.stdout.on("data", (d: Buffer) => { out += d.toString(); });
        p.on("close", () => { clearTimeout(killer); const m = /<videoCodecType>([^<]+)</i.exec(out); resolve(m ? m[1] : null); });
        p.on("error", () => { clearTimeout(killer); resolve(null); });
    });
}
export async function getCodec(conn: any, ch: string): Promise<string | null> {
    const key = `${conn.ip}:${ch}`;
    const hit = codecCache.get(key);
    if (hit && Date.now() - hit.ts < CODEC_TTL) return hit.c;
    let c: string | null = null;
    if (String(conn.brand || "").toUpperCase().includes("DAHUA")) {
        c = "h264"; // los NVR Dahua de este sitio graban H.264
    } else {
        const raw = ((await isapiCodecHik({ ...conn, ip: await hostHttp(conn.ip) }, ch)) || "").toUpperCase();
        c = raw.includes("265") || raw.includes("HEVC") ? "hevc" : raw.includes("264") ? "h264" : null;
    }
    if (c) codecCache.set(key, { c, ts: Date.now() });
    return c;
}


/** codec: lo que graba el canal ("h264", "hevc"…; null si no se supo o se forzó la conversión). */
export type PlanDeCorte = { url: string; canCopy: boolean; codec: string | null; DEC: string[]; SWUP: string[]; VF: string; ENC: string[]; corregido: boolean };

/** URL de playback + cómo procesarla (copy si el canal graba H.264, transcode si HEVC). */
export async function planDeCorte(conn: NvrConn, ch: string, startMs: number, durSeg: number, opciones: { forceTx?: boolean; cfg?: ConfigClip } = {}): Promise<PlanDeCorte> {
    const forceTx = !!opciones.forceTx;
    const port = conn.rtspPort || "554";
    let url: string;
    let corregido = false;
    if (conn.brand === "DAHUA") {
        const s = fmtDahua(startMs), e = fmtDahua(startMs + durSeg * 1000);
        url = `rtsp://${conn.user}:${conn.pass}@${conn.ip}:${port}/cam/playback?channel=${ch}&starttime=${s}&endtime=${e}`;
    } else {
        const start = fmtNvr(startMs);
        const end = fmtNvr(startMs + durSeg * 1000);
        // `Streaming/tracks/<ch>01?starttime=`, que es la ruta de PLAYBACK de Hikvision. El 6/10
        // a la mañana esto se había cambiado a `Streaming/Channels/<ch>01?starttime=` porque
        // `tracks` contestaba 400: era que el rango no tenía grabación (400 es exactamente lo que
        // el NVR contesta a un rango vacío o futuro). `Channels` "reproducía" porque IGNORA el
        // rango y manda el VIVO: el visor mostraba 11:24 pidiendo las 05:55. Verificado el 6/10
        // con cuadros extraídos de los dos NVR (DS-7616NI-M2/16P V4.63 y DS-7616NXI-K2(D)
        // V4.83): `tracks` cae en el segundo pedido; `Channels` en la hora actual.
        url = `rtsp://${conn.user}:${conn.pass}@${conn.ip}:${port}/Streaming/tracks/${ch}01?starttime=${start}&endtime=${end}`;
        // Un canal cuyo SDP se aprendió que miente (anuncia H.265 y manda H.264): se lo pide por
        // el pasamanos que corrige el SDP, y lo que llega es H.264 (ver lib/rtsp-sdp).
        if (sdpCambiado(conn.ip, ch)) {
            try {
                const local = await pasamanosSdpH264(conn.ip, Number(port));
                url = `rtsp://${conn.user}:${conn.pass}@127.0.0.1:${local}/Streaming/tracks/${ch}01?starttime=${start}&endtime=${end}`;
                corregido = true;
            } catch { /* sin pasamanos se intenta derecho: fallará como antes, con su motivo */ }
        }
    }

    // ¿El origen es H.264? → remux directo (copy). ¿HEVC? → transcode.
    const srcCodec = forceTx ? null : corregido ? "h264" : await getCodec(conn, ch);
    const canCopy = !forceTx && srcCodec === "h264";

    // Decode por codec (solo ruta transcode): Dahua = H.264 -> GPU (VAAPI);
    // Hik HEVC -> decode por SOFTWARE (el VAAPI de HEVC de estos NVR corrompe: verde/gris).
    const isDahua = String(conn.brand || "").toUpperCase().includes("DAHUA");
    // Sin GPU no hay VAAPI: el contenedor de San Nicolás no tiene /dev/dri, y con los
    // argumentos de VAAPI ffmpeg moría al arrancar → TODO playback HEVC daba 502 (y acá
    // los dos NVR graban todo en H.265). Se decide por lo que hay en el equipo, no por
    // lo que tenía el del primer barrio: con GPU, VAAPI; sin GPU, libx264 ultrafast a 720p, que
    // en 8 núcleos rinde un clip a la vez sin despeinarse.
    const hayGpu = tieneGpu();
    // Resolución y calidad: Ajustes → Video del evento (lib/clips). Antes 720p y crf 26 fijos.
    const cfg = opciones.cfg || await configClips();
    const alto = cfg.altura || null;
    const DEC = isDahua && hayGpu ? ["-hwaccel", "vaapi", "-hwaccel_device", DRI, "-hwaccel_output_format", "vaapi"] : [];
    const SWUP = hayGpu && !isDahua ? ["-vaapi_device", DRI] : [];
    const VF = !hayGpu ? filtroEscala(cfg.altura) : isDahua ? (alto ? `scale_vaapi=w=-2:h=${alto}` : "scale_vaapi=w=-2:h=-2") : `${alto ? `scale=-2:${alto},` : ""}format=nv12,hwupload`;
    const ENC = hayGpu
        ? ["-c:v", "h264_vaapi", "-qp", String(CRF_POR_CALIDAD[cfg.calidad])]
        : ["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", String(CRF_POR_CALIDAD[cfg.calidad]), "-g", "25", "-threads", "4"];

    return { url, canCopy, codec: srcCodec, DEC, SWUP, VF, ENC, corregido };
}

/**
 * Tope de un corte a archivo: el que tenía el modo `whole=1` del playback. Un tramo H.264 en
 * copy sale en segundos; uno HEVC transcodificado por CPU anda a ~1× tiempo real en este CT,
 * así que un clip de 20–30 s entra y uno de minutos no (para eso está el streaming).
 */
export const CORTE_TOPE_MS = 45_000;

/**
 * Escribe a `destino` un MP4 completo (faststart) del tramo pedido. Es el modo `whole=1` del
 * playback: el que reproduce el WebView de Android y el que acepta WhatsApp. Devuelve si
 * quedó un archivo; no inventa nada si el NVR no tiene ese tramo.
 */
export async function cortarDesdeNvr(conn: NvrConn, ch: string, startMs: number, durSeg: number, destino: string, opciones: { forceTx?: boolean; cfg?: ConfigClip; topeMs?: number; marcaAgua?: string | null; hevcOk?: boolean } = {}): Promise<boolean> {
    // Un equipo Hikvision por ISUP («p2p:<ID>») no tiene dirección: lo grabado lo empuja él al centro (8/12). Mismo camino que el Dahua por P2P.
    if ((String(conn.brand).toUpperCase() === "HIKVISION" && String(conn.ip).startsWith("p2p:")) || await soloHttpDahua(conn)) return cortarPorHttpDahua(conn, ch, startMs, durSeg, destino, opciones.cfg || await configClips(), opciones.topeMs ?? CORTE_TOPE_MS * 2, { hevcOk: !!(opciones as any).hevcOk && !opciones.marcaAgua && !opciones.forceTx, marcaAgua: opciones.marcaAgua || null });
    const r = await cortarUnaVez(conn, ch, startMs, durSeg, destino, opciones);
    if (r.ok || r.corregido || !esSdpCambiado(r.salida)) return r.ok;
    // El SDP del canal mentía (anuncia H.265, manda H.264): se aprende y se corta otra vez por el pasamanos.
    marcarSdpCambiado(conn.ip, ch);
    return (await cortarUnaVez(conn, ch, startMs, durSeg, destino, opciones)).ok;
}

async function cortarUnaVez(conn: NvrConn, ch: string, startMs: number, durSeg: number, destino: string, opciones: { forceTx?: boolean; cfg?: ConfigClip; topeMs?: number; marcaAgua?: string | null }): Promise<{ ok: boolean; salida: string; corregido: boolean }> {
    const { url, canCopy, DEC, SWUP, VF, ENC, corregido } = await planDeCorte(conn, ch, startMs, durSeg, opciones);
    const cfg = opciones.cfg || await configClips();
    // Altura "tal cual graba el NVR" (0) no se conoce sin sondear: se asume 1080, la de estos equipos.
    const altoSalida = cfg.altura || 1080;
    const anchoSalida = Math.round(altoSalida * 16 / 9);
    const logoAncho = Math.round(anchoSalida * MARCA_AGUA_ANCHO / 2) * 2;
    const logoMargen = Math.round(anchoSalida * MARCA_AGUA_MARGEN);
    // Con logo: siempre por software (copy no puede dibujar nada encima, y VAAPI no compone un
    // PNG con transparencia). En San Nicolás ya se recodificaba (los NVR graban HEVC), así que
    // no agrega espera; donde se copiaba, cuesta un transcode de un clip corto.
    const args = opciones.marcaAgua
        ? ["-allowed_media_types", "video", "-rtsp_transport", "tcp", "-i", url, "-i", opciones.marcaAgua, "-t", String(durSeg),
           "-filter_complex",
           // El logo se dimensiona en píxeles a partir de la altura de salida (16:9 de las cámaras):
           // con scale2ref las variables main_w/iw quedaban al revés en este ffmpeg y el logo salía
           // a un 8 % y aplastado (visto el 7/10 en el primer clip enviado).
           `[1:v]scale=${logoAncho}:-1[m];` +
           `[0:v]scale=-2:${altoSalida},format=yuv420p[v];` +
           `[v][m]overlay=${marcaEnEsquina(logoMargen)},format=yuv420p`,
           "-an", "-c:v", "libx264", "-preset", "ultrafast", "-crf", String(CRF_POR_CALIDAD[cfg.calidad]), "-threads", "4",
           "-movflags", "+faststart", "-y", destino]
        : canCopy
        ? ["-allowed_media_types", "video", "-rtsp_transport", "tcp", "-i", url, "-t", String(durSeg),
           "-an", "-c:v", "copy", "-movflags", "+faststart", "-y", destino]
        : [...DEC, "-allowed_media_types", "video", "-rtsp_transport", "tcp", "-i", url, "-t", String(durSeg),
           "-an", ...SWUP, "-vf", VF, ...ENC, "-movflags", "+faststart", "-y", destino];
    return new Promise((resolve) => {
        const ff = spawn("ffmpeg", ["-v", "error", ...args], { stdio: ["ignore", "ignore", "pipe"] });
        let salida = "";
        ff.stderr.on("data", (d: Buffer) => {
            if (salida.length < 8000) salida += d.toString();
            // Con el SDP cambiado ffmpeg no termina nunca (espera un SPS que no va a ver): se corta ya.
            if (!corregido && esSdpCambiado(salida)) { try { ff.kill("SIGKILL"); } catch { } }
        });
        const killer = setTimeout(() => { try { ff.kill("SIGKILL"); } catch { } resolve({ ok: false, salida, corregido }); }, opciones.topeMs ?? CORTE_TOPE_MS);
        ff.on("close", (code) => { clearTimeout(killer); resolve({ ok: code === 0, salida, corregido }); });
        ff.on("error", () => { clearTimeout(killer); resolve({ ok: false, salida, corregido }); });
    });
}


/*
 * NVR Dahua alcanzable sólo por HTTP (el RTSP no está publicado; change openspec nvr-dahua-wizsense).
 * Lo grabado se baja con /cgi-bin/loadfile.cgi (startLoad por canal y rango de hora local) y se
 * pasa a MP4 H.264 con ffmpeg. Se recuerda un rato por NVR si su RTSP responde o no.
 */
const _rtspDahua: Map<string, { ok: boolean; al: number }> = (globalThis as any).__rtspDahua ?? new Map();
(globalThis as any).__rtspDahua = _rtspDahua;
export async function soloHttpDahua(conn: NvrConn): Promise<boolean> {
    if (String((conn as any).brand || "").toUpperCase() !== "DAHUA") return false;
    const puerto = Number((conn as any).rtspPort) || 554;
    const k = `${conn.ip}:${puerto}`;
    const c = _rtspDahua.get(k);
    if (c && Date.now() - c.al < 10 * 60_000) return !c.ok;
    const net = await import("net");
    const ok = await new Promise<boolean>((res) => {
        const so = new net.Socket(); let fin = false;
        const listo = (v: boolean) => { if (fin) return; fin = true; try { so.destroy(); } catch { } res(v); };
        so.setTimeout(2500); so.once("connect", () => listo(true)); so.once("timeout", () => listo(false)); so.once("error", () => listo(false));
        try { so.connect(puerto, conn.ip); } catch { listo(false); }
    });
    _rtspDahua.set(k, { ok, al: Date.now() });
    return !ok;
}

/*
 * Medido el 12/11 contra el NVR5464-EI (graba H.265 4096×1860 a 20 fps; el sub-stream es MJPEG y no
 * se graba): bajar 10 s por loadfile tarda ~0,4 s; lo caro es decodificar el 4K por CPU.
 *   - copia H.265 (quien mira dijo que lo reproduce, hevc=1): 0,2 s
 *   - libx264 720p ultrafast: 5,0 s → con skip_loop_filter + fast_bilinear + hilos auto: 4,2 s
 * Y el mismo tramo se pide varias veces (el visor reintenta, se descarga, se manda): se guarda 10 min.
 */
const DIR_CLIPS_DAHUA = "/tmp/omni-clips-dahua";
const VIGENCIA_CLIP_MS = 10 * 60_000;
async function cortarPorHttpDahua(conn: NvrConn, ch: string, startMs: number, durSeg: number, destino: string, cfg: ConfigClip, topeMs: number, o: { hevcOk: boolean; marcaAgua: string | null }): Promise<boolean> {
    const fs = await import("fs");
    const crypto = await import("crypto");
    const { authenticatedRequest } = await import("@/lib/digest-auth");
    const local = (ms: number) => fmtDahua(ms).replace(/^(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})$/, "$1-$2-$3 $4:$5:$6");
    const q = (x: string) => encodeURIComponent(x);
    const alto = Math.min(cfg.altura || 720, 1080);
    const modo = o.marcaAgua ? `marca:${o.marcaAgua}:${alto}` : o.hevcOk ? "hevc" : `h264:${alto}:${cfg.calidad}`;
    const seg = Math.floor(startMs / 1000);
    const clave = crypto.createHash("sha1").update(`${conn.ip}|${ch}|${seg}|${durSeg}|${modo}`).digest("hex");
    fs.mkdirSync(DIR_CLIPS_DAHUA, { recursive: true });
    const cache = `${DIR_CLIPS_DAHUA}/${clave}.mp4`;
    try { const st = fs.statSync(cache); if (Date.now() - st.mtimeMs < VIGENCIA_CLIP_MS && st.size > 1000) { fs.copyFileSync(cache, destino); return true; } } catch { }
    // Limpieza de lo vencido (barata: pocos archivos).
    try { for (const f of fs.readdirSync(DIR_CLIPS_DAHUA)) { const pth = `${DIR_CLIPS_DAHUA}/${f}`; if (Date.now() - fs.statSync(pth).mtimeMs > VIGENCIA_CLIP_MS) fs.unlinkSync(pth); } } catch { }
    const tmp = `${destino}.dav`;
    try {
        // Por P2P si el grabador lo tiene (1/12): se lee de su disco por el canal que él abrió, sin llegar
        // al sitio. `startMs` ya viene corrido a la hora del grabador y el servicio de registro hace su
        // propia cuenta: se le pasa el instante sin correr.
        let listo = false, sobra = 0, formato = "dhav", codec = "hevc";
        const { videoPorRegistro, grabacionPorRegistro } = await import("@/lib/registro-video");
        const soloP2P = String(conn.ip).startsWith("p2p:");
        if (conn.nvrId && soloP2P && String(conn.brand).toUpperCase() === "HIKVISION") {
            const { grabacionPorIsup } = await import("@/lib/hik-isup");
            const g = await grabacionPorIsup(conn.nvrId, ch, startMs, startMs + durSeg * 1000, AbortSignal.timeout(Math.max(30000, topeMs)));
            if ("cuerpo" in g) { const b = Buffer.from(await new Response(g.cuerpo).arrayBuffer()); if (b.length >= 2000) { fs.writeFileSync(tmp, b); listo = true; formato = "mpeg"; codec = g.codec; } }
        } else if (conn.nvrId && await videoPorRegistro(conn.nvrId, soloP2P)) {
            const { relojDelGrabador } = await import("@/lib/reloj-grabador");
            const nuestro = startMs - (await relojDelGrabador(conn.nvrId).catch(() => 0)) * 1000;
            const g = await grabacionPorRegistro(conn.nvrId, ch, nuestro, nuestro + durSeg * 1000, AbortSignal.timeout(Math.max(30000, topeMs)));
            if ("cuerpo" in g) { const b = Buffer.from(await new Response(g.cuerpo).arrayBuffer()); if (b.length >= 2000) { fs.writeFileSync(tmp, b); listo = true; if (g.inicioMs != null && nuestro - g.inicioMs >= 1000) sobra = Math.min(30, (nuestro - g.inicioMs) / 1000); } }
        }
        if (!listo) {
            if (soloP2P) return false;
            const dav: ArrayBuffer = await authenticatedRequest("GET", `/cgi-bin/loadfile.cgi?action=startLoad&channel=${ch}&startTime=${q(local(startMs))}&endTime=${q(local(startMs + durSeg * 1000))}`,
                { ip: conn.ip, username: conn.user, password: conn.pass, authType: "DIGEST" } as any, { responseType: "arraybuffer", timeout: Math.max(30000, topeMs) });
            if (!dav || (dav as any).byteLength < 2000) return false;
            fs.writeFileSync(tmp, Buffer.from(dav));
        }
        const rapido = ["-skip_loop_filter", "all", "-threads", "0"];
        const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", String(CRF_POR_CALIDAD[cfg.calidad]), "-threads", "0"];
        let args: string[];
        if (o.marcaAgua) {
            const ancho = Math.round(alto * 16 / 9);
            const logoAncho = Math.round(ancho * MARCA_AGUA_ANCHO / 2) * 2, margen = Math.round(ancho * MARCA_AGUA_MARGEN);
            args = [...rapido, "-f", formato, "-i", tmp, "-i", o.marcaAgua, "-t", String(durSeg), "-filter_complex",
                `[1:v]scale=${logoAncho}:-1[m];[0:v]scale=-2:${alto}:flags=fast_bilinear,format=yuv420p[v];[v][m]overlay=x=W-w-${margen}:y=H-h-${margen},format=yuv420p`,
                "-an", ...x264, "-movflags", "+faststart", "-y", cache];
        } else if (o.hevcOk && codec) {
            args = ["-f", formato, "-i", tmp, "-t", String(durSeg), "-an", "-c:v", "copy", ...(codec === "hevc" ? ["-tag:v", "hvc1"] : []), "-movflags", "+faststart", "-y", cache];
        } else {
            // Lo que el corte trajo de más al principio se descarta: el clip arranca donde se pidió y el instante del evento cae donde se espera.
            args = [...rapido, "-f", formato, "-i", tmp, ...(sobra ? ["-ss", sobra.toFixed(2)] : []), "-t", String(durSeg), "-an", "-vf", `scale=-2:${alto}:flags=fast_bilinear`, ...x264, "-movflags", "+faststart", "-y", cache];
        }
        const ok = await new Promise<boolean>((resolve) => {
            const ff = spawn("ffmpeg", ["-v", "error", ...args], { stdio: ["ignore", "ignore", "ignore"] });
            const tope = setTimeout(() => { try { ff.kill("SIGKILL"); } catch { } resolve(false); }, topeMs);
            ff.on("close", (code) => { clearTimeout(tope); resolve(code === 0); });
            ff.on("error", () => { clearTimeout(tope); resolve(false); });
        });
        if (ok) fs.copyFileSync(cache, destino); else { try { fs.unlinkSync(cache); } catch { } }
        return ok;
    } catch (e) {
        console.error("[clip-nvr] HTTP Dahua:", (e as any)?.message || e);
        return false;
    } finally { try { fs.unlinkSync(tmp); } catch { } }
}
