/**
 * La calidad de un flujo de video, leída del propio flujo (8/12, CCTV Flow).
 *
 * Nico: «muestra toda la info de calidad». Lo que hay para saberla sin preguntarle nada a la
 * cámara es lo que la cámara ya le dijo a go2rtc al abrir el RTSP: el SDP. De ahí sale el códec,
 * el perfil y el nivel, la resolución, los cuadros por segundo cuando los declara, el bitrate que
 * tiene configurado y el audio. (El caudal real lo mide CCTV Flow aparte, de los bytes que entran.)
 *
 * No se le pregunta a la cámara a propósito: CCTV Flow se refresca cada pocos segundos, y la regla
 * de la casa es no golpear equipos. Lo que el SDP no trae queda en null y la pantalla dice «—»:
 * mejor un dato que falta que uno inventado.
 *
 * Medido en el lab (8/12): las Hikvision mandan `a=x-dimensions:2688,1520` y `b=AS:5000`; las
 * Dahua no mandan dimensiones, así que la resolución se lee del SPS (el encabezado del video que
 * viaja en `sprop-parameter-sets` / `sprop-sps`), que es donde está de verdad.
 */

export type CalidadVideo = {
    /** H264 · H265 · MJPEG… como lo nombra el SDP, en mayúsculas. */
    codec: string | null;
    /** Main, High, Main 10… */
    perfil: string | null;
    /** «4.1», «5.0». */
    nivel: string | null;
    ancho: number | null;
    alto: number | null;
    fps: number | null;
    /** El bitrate que la cámara dice tener configurado para el video (kbps). No es lo medido. */
    kbpsDeclarado: number | null;
    /** «AAC 16 kHz», «G.711 A»… null = el flujo no trae audio. */
    audio: string | null;
};

const VACIA: CalidadVideo = { codec: null, perfil: null, nivel: null, ancho: null, alto: null, fps: null, kbpsDeclarado: null, audio: null };

// ── Bits ────────────────────────────────────────────────────────────────────────

/** base64 → bytes, sin Buffer (corre igual en el servidor y en una prueba). */
function deBase64(b64: string): Uint8Array | null {
    try {
        const bin = atob(b64.trim().replace(/-/g, "+").replace(/_/g, "/"));
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    } catch { return null; }
}

/** Saca los bytes de «prevención de emulación» (el 03 que sigue a 00 00): no son datos. */
function sinEmulacion(b: Uint8Array): Uint8Array {
    const out: number[] = [];
    for (let i = 0; i < b.length; i++) {
        if (i >= 2 && b[i] === 3 && b[i - 1] === 0 && b[i - 2] === 0) continue;
        out.push(b[i]);
    }
    return Uint8Array.from(out);
}

/** Lector de bits con los enteros de longitud variable de H.264/H.265 (exp-Golomb). Tira si se pasa. */
class Bits {
    private p = 0;
    constructor(private b: Uint8Array) { }
    u(n: number): number {
        let v = 0;
        for (let i = 0; i < n; i++) {
            const byte = this.b[this.p >> 3];
            if (byte === undefined) throw new Error("fin");
            v = v * 2 + ((byte >> (7 - (this.p & 7))) & 1);
            this.p++;
        }
        return v;
    }
    saltar(n: number) { this.p += n; if (this.p > this.b.length * 8) throw new Error("fin"); }
    ue(): number {
        let ceros = 0;
        while (this.u(1) === 0) { if (++ceros > 31) throw new Error("ue"); }
        return ceros ? (2 ** ceros - 1) + this.u(ceros) : 0;
    }
    se(): number { const k = this.ue(); return k & 1 ? (k + 1) / 2 : -(k / 2); }
}

type Sps = { perfil: string | null; nivel: string | null; ancho: number | null; alto: number | null; fps: number | null };

const PERFILES_264: Record<number, string> = { 66: "Baseline", 77: "Main", 88: "Extended", 100: "High", 110: "High 10", 122: "High 4:2:2", 244: "High 4:4:4" };
const CON_CROMA = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

/** El SPS de H.264 (ITU-T H.264 §7.3.2.1). Lo que no llega a leerse queda en null. */
export function leerSps264(bytes: Uint8Array): Sps {
    const r: Sps = { perfil: null, nivel: null, ancho: null, alto: null, fps: null };
    try {
        const b = new Bits(sinEmulacion(bytes));
        b.saltar(8); // encabezado del NAL
        const perfil = b.u(8); b.saltar(8); const nivel = b.u(8);
        r.perfil = PERFILES_264[perfil] || `perfil ${perfil}`;
        r.nivel = (nivel / 10).toFixed(1);
        b.ue(); // seq_parameter_set_id
        let croma = 1;
        if (CON_CROMA.has(perfil)) {
            croma = b.ue();
            if (croma === 3) b.saltar(1);
            b.ue(); b.ue(); b.saltar(1);
            if (b.u(1)) { // matrices de escala: se recorren para saltearlas
                for (let i = 0; i < (croma !== 3 ? 8 : 12); i++) {
                    if (!b.u(1)) continue;
                    let ultimo = 8, sig = 8;
                    for (let j = 0; j < (i < 6 ? 16 : 64); j++) {
                        if (sig !== 0) sig = (ultimo + b.se() + 256) % 256;
                        ultimo = sig === 0 ? ultimo : sig;
                    }
                }
            }
        }
        b.ue(); // log2_max_frame_num
        const poc = b.ue();
        if (poc === 0) b.ue();
        else if (poc === 1) { b.saltar(1); b.se(); b.se(); const n = b.ue(); for (let i = 0; i < n; i++) b.se(); }
        b.ue(); b.saltar(1);
        const anchoMb = b.ue() + 1, altoMapa = b.ue() + 1;
        const soloCuadros = b.u(1);
        if (!soloCuadros) b.saltar(1);
        b.saltar(1);
        let izq = 0, der = 0, arr = 0, aba = 0;
        if (b.u(1)) { izq = b.ue(); der = b.ue(); arr = b.ue(); aba = b.ue(); }
        const unX = croma === 0 || croma === 3 ? 1 : 2;
        const unY = (croma === 1 ? 2 : 1) * (2 - soloCuadros);
        r.ancho = anchoMb * 16 - unX * (izq + der);
        r.alto = (2 - soloCuadros) * altoMapa * 16 - unY * (arr + aba);
        // VUI: sólo interesa el reloj (cuadros por segundo), y no todas las cámaras lo mandan.
        if (b.u(1)) {
            if (b.u(1) && b.u(8) === 255) b.saltar(32);
            if (b.u(1)) b.saltar(1);
            if (b.u(1)) { b.saltar(4); if (b.u(1)) b.saltar(24); }
            if (b.u(1)) { b.ue(); b.ue(); }
            if (b.u(1)) {
                const tic = b.u(32), escala = b.u(32);
                const fps = tic > 0 ? escala / (2 * tic) : 0;
                if (fps >= 1 && fps <= 240) r.fps = Math.round(fps * 100) / 100;
            }
        }
    } catch { /* SPS cortado o de una forma que no se conoce: queda lo leído hasta ahí */ }
    return r;
}

const PERFILES_265: Record<number, string> = { 1: "Main", 2: "Main 10", 3: "Main Still Picture", 4: "Range Extensions" };

/** El SPS de H.265 (ITU-T H.265 §7.3.2.2): perfil, nivel y tamaño. Los cuadros por segundo no se leen de acá. */
export function leerSps265(bytes: Uint8Array): Sps {
    const r: Sps = { perfil: null, nivel: null, ancho: null, alto: null, fps: null };
    try {
        const b = new Bits(sinEmulacion(bytes));
        b.saltar(16); // encabezado del NAL (dos bytes)
        b.saltar(4);
        const subcapas = b.u(3);
        b.saltar(1);
        b.saltar(3); // espacio de perfil y «tier»
        const perfil = b.u(5);
        b.saltar(32 + 48);
        const nivel = b.u(8);
        r.perfil = PERFILES_265[perfil] || `perfil ${perfil}`;
        r.nivel = (nivel / 30).toFixed(1);
        const conPerfil: boolean[] = [], conNivel: boolean[] = [];
        for (let i = 0; i < subcapas; i++) { conPerfil.push(!!b.u(1)); conNivel.push(!!b.u(1)); }
        if (subcapas > 0) b.saltar(2 * (8 - subcapas));
        for (let i = 0; i < subcapas; i++) { if (conPerfil[i]) b.saltar(88); if (conNivel[i]) b.saltar(8); }
        b.ue(); // sps_seq_parameter_set_id
        const croma = b.ue();
        if (croma === 3) b.saltar(1);
        const ancho = b.ue(), alto = b.ue();
        let izq = 0, der = 0, arr = 0, aba = 0;
        if (b.u(1)) { izq = b.ue(); der = b.ue(); arr = b.ue(); aba = b.ue(); }
        const unX = croma === 1 || croma === 2 ? 2 : 1, unY = croma === 1 ? 2 : 1;
        r.ancho = ancho - unX * (izq + der);
        r.alto = alto - unY * (arr + aba);
    } catch { /* idem */ }
    return r;
}

// ── SDP ─────────────────────────────────────────────────────────────────────────

const AUDIO_FIJO: Record<string, string> = { "0": "G.711 µ", "8": "G.711 A", "9": "G.722", "14": "MP3" };
const AUDIO_NOMBRE: Record<string, string> = { PCMU: "G.711 µ", PCMA: "G.711 A", "MPEG4-GENERIC": "AAC", "MP4A-LATM": "AAC", G722: "G.722", G726: "G.726", OPUS: "Opus" };

const numero = (v: string | undefined | null): number | null => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) && n > 0 ? n : null; };
const parametro = (fmtp: string, nombre: string): string | null => {
    const m = fmtp.match(new RegExp(`(?:^|[;\\s])${nombre}=([^;\\s]+)`, "i"));
    return m ? m[1] : null;
};

/** La calidad que declara un SDP (el de la cámara, como lo guarda go2rtc). Nunca tira. */
export function calidadDeSdp(sdp: string | null | undefined): CalidadVideo {
    const c: CalidadVideo = { ...VACIA };
    if (!sdp) return c;
    // Cada medio va desde su «m=» hasta el siguiente.
    const medios: string[][] = [];
    for (const l of String(sdp).split(/\r?\n/)) {
        const t = l.trim();
        if (t.startsWith("m=")) medios.push([t]); else if (medios.length) medios[medios.length - 1].push(t);
    }
    for (const lineas of medios) {
        const cab = lineas[0].match(/^m=(\w+)\s+\d+\s+\S+\s+(.+)$/);
        if (!cab) continue;
        const tipo = cab[1].toLowerCase(), cargas = cab[2].split(/\s+/);
        const dato = (re: RegExp) => { for (const l of lineas) { const m = l.match(re); if (m) return m; } return null; };
        const mapa = dato(/^a=rtpmap:\d+\s+([^/\s]+)(?:\/(\d+))?/i);

        if (tipo === "audio" && !c.audio) {
            const nombre = mapa ? mapa[1].toUpperCase() : null;
            const base = nombre ? (AUDIO_NOMBRE[nombre] || nombre) : (AUDIO_FIJO[cargas[0]] || null);
            const hz = mapa ? numero(mapa[2]) : null;
            // El G.711 es siempre 8 kHz: decirlo no agrega nada.
            c.audio = base && hz && !/^G\.711/.test(base) ? `${base} ${hz % 1000 === 0 ? hz / 1000 : (hz / 1000).toFixed(1)} kHz` : base;
            continue;
        }
        if (tipo !== "video" || c.codec) continue;

        const nombre = mapa ? mapa[1].toUpperCase() : cargas[0] === "26" ? "MJPEG" : null;
        c.codec = nombre === "HEVC" ? "H265" : nombre === "JPEG" ? "MJPEG" : nombre;
        c.kbpsDeclarado = numero(dato(/^b=AS:(\d+)/i)?.[1]);
        const cuadros = numero(dato(/^a=framerate:([\d.]+)/i)?.[1]);
        if (cuadros && cuadros <= 240) c.fps = Math.round(cuadros * 100) / 100;
        const dim = dato(/^a=x-dimensions:\s*(\d+)\s*,\s*(\d+)/i) || dato(/^a=framesize:\d+\s+(\d+)-(\d+)/i);
        if (dim) { c.ancho = numero(dim[1]); c.alto = numero(dim[2]); }

        const fmtp = dato(/^a=fmtp:\d+\s+(.+)$/i)?.[1] || "";
        let sps: Sps | null = null;
        if (c.codec === "H264") {
            const juego = parametro(fmtp, "sprop-parameter-sets");
            const bytes = juego ? deBase64(juego.split(",")[0]) : null;
            if (bytes) sps = leerSps264(bytes);
            if (!sps?.perfil) { // sin SPS, al menos el perfil y el nivel que declara
                const pl = parametro(fmtp, "profile-level-id");
                if (pl && /^[0-9a-f]{6}$/i.test(pl)) {
                    const perfil = parseInt(pl.slice(0, 2), 16), nivel = parseInt(pl.slice(4, 6), 16);
                    sps = { perfil: PERFILES_264[perfil] || `perfil ${perfil}`, nivel: (nivel / 10).toFixed(1), ancho: null, alto: null, fps: null };
                }
            }
        } else if (c.codec === "H265") {
            const bytes = parametro(fmtp, "sprop-sps");
            const b = bytes ? deBase64(bytes) : null;
            if (b) sps = leerSps265(b);
        }
        if (sps) {
            c.perfil = sps.perfil; c.nivel = sps.nivel;
            // La resolución del SPS es la del video; la declarada (x-dimensions) sólo si el SPS no la dio.
            if (sps.ancho && sps.alto && sps.ancho <= 16384 && sps.alto <= 16384) { c.ancho = sps.ancho; c.alto = sps.alto; }
            if (!c.fps && sps.fps) c.fps = sps.fps;
        }
    }
    return c;
}

/** «2688×1520» → cómo se le dice: 4 MP, 1080p, 4K… Para que la tabla se lea de un vistazo. */
export function nombreDeResolucion(ancho: number | null, alto: number | null): string | null {
    if (!ancho || !alto) return null;
    const lado = Math.min(ancho, alto), largo = Math.max(ancho, alto);
    if (largo >= 3800 && lado >= 2100) return "4K";
    if (largo === 1920 && lado === 1080) return "1080p";
    if (largo === 1280 && lado === 720) return "720p";
    const mp = (ancho * alto) / 1e6;
    if (mp >= 1.5) return `${Math.round(mp)} MP`;
    if (lado >= 480) return `${lado}p`;
    return "baja";
}
