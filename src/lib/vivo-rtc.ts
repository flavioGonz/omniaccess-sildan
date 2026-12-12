/**
 * El vivo por WebRTC (11/12, Mauricio: «avanzamos con esto primero»).
 *
 * Por qué: el vivo de siempre es un MP4 que baja por HTTP, sobre TCP. TCP no descarta nada: si la red
 * se traba un segundo, ese segundo llega después y el video queda un segundo atrás; con varios
 * tirones, «quedó 20 s atrás del presente» y hay que cortar y abrir de nuevo. Medido en SST el 11/12
 * con los operadores mirando por internet: de 600 cortes anotados, 206 eran eso y 323 «sin video nuevo
 * en 8 s». WebRTC va por UDP y es de tiempo real: lo que no llegó a tiempo se descarta, y lo que se ve
 * es siempre el presente.
 *
 * Qué hace este archivo, y nada más:
 *   · decide si ESTE navegador puede (necesita recibir H.265 por WebRTC: casi todas las cámaras lo
 *     mandan, y sin eso go2rtc tendría que convertir en la CPU del servidor, que es lo que no se quiere);
 *   · abre la conexión contra go2rtc (una oferta por HTTP, `POST /go2rtc/api/webrtc?src=`, que pasa por
 *     el mismo control de sesión que el MP4) y le pone el video al elemento;
 *   · si no conecta, lo dice — quien lo usa (el componente Vivo) sigue con el MP4 de siempre — y,
 *     tras varias fallas seguidas, deja de intentarlo un rato para no demorar cada cámara.
 *
 * Está apagado hasta que el ajuste `VIVO_WEBRTC` lo prende (se lee una vez por página, de
 * /api/vivo/modo). Que funcione desde afuera depende de que el servidor sea alcanzable por UDP
 * (puerto 8555 de go2rtc): sin eso la conexión no se arma y todo sigue por MP4.
 */

const ESPERA_ICE_MS = 1200;       // juntar los candidatos propios antes de mandar la oferta
const ESPERA_CONEXION_MS = 7000;  // sin video en este tiempo: no conectó
const FALLAS_PARA_PAUSAR = 3;
const PAUSA_MS = 10 * 60_000;

let prendido: boolean | null = null;
let leyendo: Promise<void> | null = null;
let fallasSeguidas = 0, pausadoHasta = 0;

/** Lee una vez si el vivo por WebRTC está prendido en esta instalación. Nunca tarda más de 800 ms. */
export function prepararWebRTC(): Promise<void> {
    if (prendido !== null) return Promise.resolve();
    if (!leyendo) {
        leyendo = Promise.race([
            fetch("/api/vivo/modo", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => { prendido = !!j?.webrtc; }).catch(() => { prendido = false; }),
            new Promise<void>((r) => setTimeout(r, 800)),
        ]).then(() => { if (prendido === null) prendido = false; });
    }
    return leyendo;
}

let recibeH265: boolean | null = null;
/** ¿Este navegador recibe H.265 por WebRTC? (Chrome con decodificación por la placa de video; Safari.) */
function navegadorRecibeH265(): boolean {
    if (recibeH265 !== null) return recibeH265;
    try {
        const c = typeof RTCRtpReceiver !== "undefined" && RTCRtpReceiver.getCapabilities ? RTCRtpReceiver.getCapabilities("video")?.codecs || [] : [];
        recibeH265 = c.some((x) => /h265|hevc/i.test(x.mimeType));
    } catch { recibeH265 = false; }
    return recibeH265;
}

/** El nombre del flujo de go2rtc de una dirección de vivo, si esa dirección se puede pedir por WebRTC. */
export function flujoParaWebRTC(src: string): string | null {
    if (typeof window === "undefined" || prendido !== true || Date.now() < pausadoHasta) return null;
    if (typeof RTCPeerConnection === "undefined" || !navegadorRecibeH265()) return null;
    try {
        const u = new URL(src, window.location.href);
        if (!u.pathname.endsWith("/api/stream.mp4")) return null;            // HLS (Safari) sigue como está
        const v = u.searchParams.get("video");
        if (v && !/h265/i.test(v)) return null;                                // pedido «convertido» (sólo H.264): no es para acá
        const n = u.searchParams.get("src");
        return n && /^[A-Za-z0-9_-]{1,120}$/.test(n) ? n : null;
    } catch { return null; }
}

export type VivoRTC = { cerrar: () => void };

/**
 * Abre el flujo por WebRTC y lo pone en `video`. `alFallar(motivo)` se llama UNA vez si no conecta o
 * si, ya conectado, se corta; `alConectar` cuando la conexión quedó armada.
 */
export function abrirWebRTC(video: HTMLVideoElement, flujo: string, alFallar: (motivo: string, conectado: boolean, delOrigen?: boolean) => void, alConectar?: () => void): VivoRTC {
    let cerrado = false, conectado = false, avisado = false;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }], bundlePolicy: "max-bundle" });
    /*
     * `delOrigen`: go2rtc contestó 5xx a la oferta, que es «la cámara o el grabador no me dan video» (12/12,
     * un grabador nuevo por internet que corta el RTSP: ocho 500 seguidos en una grilla). Eso NO es que
     * WebRTC no ande —el MP4 de ese canal falla igual—, así que no cuenta para pausar WebRTC en toda la
     * página ni manda ese canal a MP4: se reintenta como cualquier corte.
     */
    const fallar = (motivo: string, delOrigen = false) => {
        if (cerrado || avisado) return; avisado = true;
        if (!conectado && !delOrigen) { if (++fallasSeguidas >= FALLAS_PARA_PAUSAR) { pausadoHasta = Date.now() + PAUSA_MS; fallasSeguidas = 0; } }
        alFallar(motivo, conectado, delOrigen);
    };
    const tope = setTimeout(() => { if (!conectado) fallar("WebRTC no conectó"); }, ESPERA_CONEXION_MS);
    let cortado: ReturnType<typeof setTimeout> | null = null;

    pc.addTransceiver("video", { direction: "recvonly" });
    pc.ontrack = (e) => { if (!cerrado) { video.srcObject = e.streams[0] || new MediaStream([e.track]); video.play().catch(() => { }); } };
    pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        if (s === "connected") { conectado = true; fallasSeguidas = 0; clearTimeout(tope); if (cortado) { clearTimeout(cortado); cortado = null; } alConectar?.(); }
        else if (s === "failed" || s === "closed") fallar(conectado ? "WebRTC se cortó" : "WebRTC no conectó");
        // «disconnected» suele volver solo: se le dan unos segundos antes de darlo por cortado.
        else if (s === "disconnected" && !cortado) cortado = setTimeout(() => fallar("WebRTC se cortó"), 5000);
    };

    (async () => {
        try {
            await pc.setLocalDescription(await pc.createOffer());
            // Sin «trickle»: se espera a tener los candidatos propios y va todo en una sola oferta.
            await new Promise<void>((listo) => {
                if (pc.iceGatheringState === "complete") return listo();
                const t = setTimeout(listo, ESPERA_ICE_MS);
                pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); listo(); } });
            });
            if (cerrado) return;
            const r = await fetch(`/go2rtc/api/webrtc?src=${encodeURIComponent(flujo)}`, { method: "POST", headers: { "Content-Type": "application/sdp" }, body: pc.localDescription?.sdp || "", cache: "no-store" });
            if (!r.ok) return fallar(r.status >= 500 ? "el equipo no entrega video" : `WebRTC: el servidor contestó ${r.status}`, r.status >= 500);
            const sdp = await r.text();
            if (cerrado) return;
            await pc.setRemoteDescription({ type: "answer", sdp });
        } catch (e) { fallar(`WebRTC: ${e instanceof Error ? e.message.slice(0, 60) : "no se pudo negociar"}`); }
    })();

    return {
        cerrar: () => {
            if (cerrado) return; cerrado = true;
            clearTimeout(tope); if (cortado) clearTimeout(cortado);
            try { pc.ontrack = null; pc.onconnectionstatechange = null; pc.close(); } catch { /* ya estaba cerrada */ }
            try { if (video.srcObject) { video.srcObject = null; } } catch { /* nada que soltar */ }
        },
    };
}
