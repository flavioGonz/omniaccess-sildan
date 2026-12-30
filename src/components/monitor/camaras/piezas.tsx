"use client";

import { lineasDe, zonasDe } from "@/lib/geom-intrusion";
import { useEffect, useId, useRef, useState } from "react";
import { Girando as Loader2, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { abrirWebRTC, flujoParaWebRTC, prepararWebRTC, type VivoRTC } from "@/lib/vivo-rtc";
import { useGrabadorCaido } from "@/lib/grabadores-caidos";
import { Unplug } from "lucide-react";
import type { Disposicion } from "@/lib/monitor/disposiciones";
import { colaDeSiluetas, ritmoParaAtraso, primerDatoDeVideo, relojDeAtraso, sostenDeHuecos } from "@/lib/siluetas-sincronia";
import { cn } from "@/lib/utils";
import { codecsVivo } from "@/lib/codec-vivo";

/** Lo que trae /api/monitor/camaras de cada canal (ver la ruta para el porqué de cada campo). */
export type Alerta = { id: string; tipo: string; ts: string;
    /** La captura de la detección y lo que OmniVision vio en ella (sólo las de la consulta, no las del socket). */
    foto?: string | null; verif?: { veredicto: string | null; analisis: any } | null };
/**
 * `foto`: la captura de esa lectura (la pila de la ficha del canal la muestra).
 *
 * `lista`/`requerida`/`sigue`/`vistaHasta` los agrega el servidor cuando esa chapa está vigilada
 * (ver `vigilanciaDeLecturas` en /api/monitor/camaras): es lo que le permite al seguimiento visual
 * avisar en la cámara vecina y decir si todavía la ve. `listaNegra` sale del texto del evento y
 * queda para lo de antes; `lista` es la que se consultó contra la lista ahora.
 */
export type Lectura = {
    id: string; ts: string; plate: string | null; decision: string; sentido: string; listaNegra: boolean; foto?: string | null;
    lista?: "negra" | "amarilla"; requerida?: boolean; sigue?: boolean; vistaHasta?: string | null;
};
export type Punto = { x: number; y: number };
export type Canal = {
    clave: string; nombre: string; nvrId: string | null; nvr: string | null; ch: number | null; online: boolean | null;
    stream: string; equipoId: string | null; alerta: Alerta | null;
    /** El cliente (Intrusión → Clientes) de la cámara o de su grabador. */
    clienteId?: string | null;
    /** La alta calidad es el mismo flujo de la cámara que el subflujo (lib/go2rtc-fuentes): no se abre dos veces. */
    hdIgual?: boolean;
    /** Por dónde llega el video (lo dice la API mirando la fuente del flujo). */
    via?: "p2p" | "nvr-web" | "nvr" | "directo";
    /** Área de Dispositivos (la del equipo o la de su NVR). */
    areaId?: string | null;
    funcion: "intrusion" | "lpr" | null; geom: { line: Punto[]; field: Punto[] } | null; ultima: Alerta | null; lecturas: Lectura[];
    /** Si OmniVision la analiza (todo: registro, reglas, verificación, lecturas) y lo que cuesta, medido. */
    vision?: { analiza: boolean; porSeg: number | null };
};
export type Modo = "directo" | "convertido" | "foto";

/** Cadencia de la foto en las baldosas que no van en vivo. */
export const FOTO_MS = 8000;
/**
 * Sin imagen en este tiempo, el vivo se da por fallido. 20 s y no 12: abrir 16 canales a la vez
 * contra un NVR por internet (Nicolás, 12/11) tardaba hasta ~12 s en dar el último primer cuadro,
 * y los que llegaban tarde quedaban marcados como fallidos y caían a CPU o a foto.
 */
const VIVO_ESPERA_MS = 20_000;
/** El códec que se pregunta: H.265 Main, nivel 3.1 (alcanza para 640×360 y sobra). */
const TIPOS_H265 = ['video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="hev1.1.6.L93.B0"'];

export function reproduceH265(): boolean {
    try {
        const v = document.createElement("video");
        const ms = (window as any).MediaSource;
        return TIPOS_H265.some((t) => v.canPlayType(t) === "probably" || !!ms?.isTypeSupported?.(t));
    } catch { return false; }
}

export const fotoDe = (c: Canal, ancho = 640) => c.equipoId
    ? `/api/snapshot/${c.equipoId}?w=${ancho}`
    : c.nvrId && c.ch != null ? `/api/monitor/camaras/foto?nvr=${encodeURIComponent(c.nvrId)}&ch=${c.ch}&w=${ancho}` : null;
/**
 * Safari (y todo navegador de iPhone, que por dentro es Safari) no abre el MP4 continuo de
 * go2rtc: se le da HLS, que reproduce nativo. Medido el 15/10 en SN: con `&mp4` go2rtc arma HLS
 * en fMP4 con el H.265 tal cual (hvc1), y con `&video=${codecsVivo()}` lo convierte (avc1). En Chrome se
 * sigue con MP4: menos demora que HLS, que trabaja por segmentos.
 */
export function usaHls(): boolean {
    try {
        const v = document.createElement("video");
        const ua = navigator.userAgent;
        return !!v.canPlayType("application/vnd.apple.mpegurl") && !/Chrome|Chromium|Android|Edg\//.test(ua);
    } catch { return false; }
}
export const vivoDe = (stream: string, convertido: boolean, hls = false) => hls
    ? `/go2rtc/api/stream.m3u8?src=${encodeURIComponent(stream)}${convertido ? `&video=${codecsVivo()}` : "&mp4"}`
    /*
     * «&video» a secas = el video tal cual, sin pedir audio (1/12). Sin ningún filtro go2rtc sale a
     * buscar también audio en las otras fuentes del flujo (la conversión por ffmpeg) y recién
     * contesta cuando esa búsqueda vence. Medido sobre un subflujo ya abierto: 2,4 a 2,6 s al primer
     * dato sin filtro, 0,12 s con «&video». Era la espera de cada baldosa y de cada alta calidad.
     */
    : `/go2rtc/api/stream.mp4?src=${encodeURIComponent(stream)}${convertido ? `&video=${codecsVivo()}` : "&video"}`;
/** Por dónde llega el video de un canal, en palabras (1/12: «indicar en cada canal si es directa o vía NVR por P2P»). */
export const VIA_ROTULO: Record<NonNullable<Canal["via"]>, { corto: string; largo: string }> = {
    p2p: { corto: "P2P", largo: "Por P2P: el grabador abre la conexión hacia el centro y manda el video por ahí. No hay puertos abiertos en el sitio." },
    "nvr-web": { corto: "NVR · web", largo: "Por el grabador, entrando a su puerto web: OmniAccess va al sitio." },
    nvr: { corto: "NVR", largo: "Por el grabador (RTSP): OmniAccess va al sitio." },
    directo: { corto: "Directa", largo: "Directo a la cámara (RTSP), sin pasar por el grabador." },
};
export const ubicacion = (c: Canal) => [c.nvr, c.ch != null ? `CH ${c.ch}` : null, c.via ? `vía ${VIA_ROTULO[c.via].corto}` : null].filter(Boolean).join(" · ") || "Cámara";
export const grupoDe = (c: Canal) => c.nvr || "Cámaras sueltas";
/**
 * El id de la cámara para todo lo que se guarda por cámara (seguimiento visual, OmniVision): el
 * del equipo, o `nvrch-<nvr>-<ch>` para un canal de NVR que no es equipo — el mismo nombre que su
 * stream en go2rtc.
 */
export const idCanal = (c: Pick<Canal, "equipoId" | "nvrId" | "ch">) => c.equipoId || `nvrch-${c.nvrId}-${c.ch}`;

/**
 * Lo que mantiene un vivo andando solo (12/11, Nico: «cada vez que abro una cámara y vuelvo atrás
 * se loopean las cámaras, tengo que darle F5; debemos asegurar que se van a poder ver 24 hs en
 * tiempo real»).
 *
 * El <video> abría la conexión una vez y nunca más miraba si seguía llegando imagen. Y el vivo es
 * una descarga que no termina, que pasa por go2rtc y por la aplicación: cualquier corte en el
 * medio (un reinicio de la aplicación —cada despliegue—, go2rtc que rearma el stream, el grabador
 * que renegocia, la red) la deja colgada con el último cuadro, o repitiendo lo que tenía en el
 * búfer, hasta apretar F5. En una pared que tiene que estar 24 horas eso pasa seguro.
 *
 *  · VIGIA_MS: cada cuánto se mira si el video avanzó.
 *  · QUIETO_MS: sin avanzar este tiempo (y con la pestaña a la vista), se vuelve a conectar.
 *    «Avanzar» es que llegue video nuevo, no que se mueva el reloj: cuando go2rtc rearma un stream
 *    (el grabador cortó y volvió), el navegador puede quedarse repitiendo lo que tenía — el reloj
 *    camina y en la pantalla se ve un loop. Por eso se mira hasta dónde llega lo descargado, y
 *    también que el reloj no vuelva para atrás.
 *  · ATRASO_MAX_S: si lo que se ve quedó más atrás que esto de lo último que llegó, se salta al
 *    final: un vivo atrasado medio minuto no es un vivo.
 *  · REINTENTO_*: la espera entre reconexiones crece hasta un tope, para no golpear a un
 *    grabador caído, y vuelve al mínimo cuando el video arranca.
 *
 * 13/11 (Nico: «cada poco tiempo tengo estos pantallazos negros»). Reconectar vaciaba el <video>
 * en el acto, y hasta que la conexión nueva traía su primer cuadro —un segundo y medio de espera
 * más lo que tarda en abrir la alta calidad de un grabador— la pantalla quedaba en negro, con las
 * siluetas dibujadas encima de nada. Ahora, antes de soltar la conexión, se guarda el último
 * cuadro en un <canvas> que queda a la vista hasta que el video nuevo tiene imagen, con un aviso
 * si tarda (un cuadro quieto que parece vivo sería peor que el negro). Y el primer reintento después
 * de haber tenido imagen sale enseguida (REINTENTO_PRIMERO_MS). Cada corte queda anotado con su
 * motivo en la consola y en `window.__vivoCortes`, para poder decir por qué se cortó.
 */
const VIGIA_MS = 2000;
const QUIETO_MS = 8000;
/** Cuántas revisiones seguidas (una cada VIGIA_MS) acelerado sin que el atraso baje, para darlo por no recuperable. */
const SIN_PROGRESO_VUELTAS = 5;
const REINTENTO_MIN_MS = 1500;
const REINTENTO_MAX_MS = 30_000;
const REINTENTO_PRIMERO_MS = 400;
/** Cuánto se muestra el cuadro guardado sin decir nada: un corte más corto que esto no se nota. */
const AVISO_CONGELADO_MS = 1500;
let serieVivo = 0;
/** Los últimos cortes de los vivos de esta pestaña: cuándo, de qué stream y por qué. */
function anotarCorte(src: string, motivo: string) {
    try {
        const stream = /[?&]src=([^&]+)/.exec(src)?.[1] || src;
        const w = window as unknown as { __vivoCortes?: { t: string; stream: string; motivo: string }[] };
        (w.__vivoCortes ||= []).push({ t: new Date().toISOString(), stream: decodeURIComponent(stream), motivo });
        if (w.__vivoCortes.length > 100) w.__vivoCortes.shift();
        console.info(`[vivo] ${decodeURIComponent(stream)}: se reconecta (${motivo})`);
        /* Y al servidor (30/11): los cortes quedaban sólo en la pestaña de quien miraba, y cuando Nico dijo
           «se trancan» no había de dónde leer por qué. Un aviso suelto, sin esperar respuesta. */
        try { navigator.sendBeacon?.("/api/monitor/camaras/corte", new Blob([JSON.stringify({ stream: decodeURIComponent(stream), motivo })], { type: "application/json" })); } catch { /* sin aviso, el video sigue */ }
    } catch { /* anotar no puede romper el video */ }
}

/**
 * Un <video> de go2rtc que avisa si arrancó o no, se reconecta solo si se corta y suelta la
 * conexión al desmontarse.
 *
 * Cada conexión pide una dirección propia (`_=<n>.<intento>`): al reconectar, el navegador no
 * puede contestar con lo que le quedó guardado del intento anterior. go2rtc ignora el parámetro.
 * (Se probó si dos <video> con la misma dirección —la baldosa y la ficha del mismo canal—
 * compartían la descarga y se pisaban al cerrar una: no, cada uno abre la suya.)
 */
export function Vivo({ src, alResultado, className, alMedir, alAtraso, carga = true }: { src: string; alResultado?: (ok: boolean) => void; className?: string;
    /** false: quien lo monta ya muestra su propia carga (la consola de intrusión, el HD sobre el SD): un solo isotipo por cuadro, nunca dos. */
    carga?: boolean;
    /** El tamaño real del video, cuando se sabe: lo usan las siluetas para caer donde van. */
    alMedir?: (ancho: number, alto: number) => void;
    /**
     * Cómo preguntarle a este video cuánto atrasa (null al desmontar). La función contesta en ms;
     * null si no se sabe, Infinity si está detenido (abriendo, reconectando o sin datos). La ficha
     * la usa para mostrar las siluetas a la hora del video (lib/siluetas-sincronia).
     */
    alAtraso?: (medir: (() => number | null) | null) => void }) {
    const ref = useRef<HTMLVideoElement>(null);
    /** El último cuadro, mientras se reconecta, y el aviso de que eso no es el vivo. */
    const lienzo = useRef<HTMLCanvasElement>(null);
    const aviso = useRef<HTMLSpanElement>(null);
    /** El esqueleto de «abriendo»: a la vista desde que se pide el video hasta su primer cuadro. */
    const abriendo = useRef<HTMLSpanElement>(null);
    const avisar = useRef(alResultado); avisar.current = alResultado;
    const medir = useRef(alMedir); medir.current = alMedir;
    const darAtraso = useRef(alAtraso); darAtraso.current = alAtraso;
    /**
     * El grabador de esta cámara no está llamando al centro (30/12): no hay video que pedir. En vez de reintentar
     * para siempre contra un 500, el cuadro lo dice, con desde cuándo. Cuando el grabador vuelve, se conecta solo.
     */
    const caido = useGrabadorCaido(src);
    const afuera = !!caido;
    useEffect(() => {
        if (afuera) return;
        const v = ref.current; if (!v) return;
        const id = ++serieVivo;
        // HLS (Safari) se mantiene al día solo y carga por segmentos: no se le corrige el atraso a mano.
        const hls = src.includes(".m3u8");
        let avisado = false, vivo = true, intento = 0, espera = REINTENTO_MIN_MS, conImagen = false;
        let ultimoT = -1, ultimoFin = -1, ultimoAvance = Date.now(), reintento: ReturnType<typeof setTimeout> | null = null;
        let avisoT: ReturnType<typeof setTimeout> | null = null;
        /*
         * WebRTC (lib/vivo-rtc, 11/12): si está prendido y este navegador puede, el vivo se pide primero
         * así —tiempo real, no acumula atraso—. Si no conecta, ESTE video sigue por el MP4 de siempre y no
         * lo vuelve a intentar. `enRtc` cambia dos cosas de acá abajo: no hay colchón que medir (lo que
         * llega se muestra) y «llegó video» se sabe porque el reloj camina.
         */
        let rtc: VivoRTC | null = null, enRtc = false, sinRtc = false, rtcConImagen = false, cortesRtc = 0, origenCaido = false;
        const soltarRtc = () => { if (rtc) { rtc.cerrar(); rtc = null; } enRtc = false; };
        const descongelar = () => {
            if (avisoT) { clearTimeout(avisoT); avisoT = null; }
            if (lienzo.current) lienzo.current.style.display = "none";
            if (aviso.current) aviso.current.style.display = "none";
        };
        /** Guarda en el lienzo lo que el video está mostrando ahora, y lo deja a la vista. */
        const congelar = () => {
            const c = lienzo.current;
            if (!c || !v.videoWidth || c.style.display === "block") return;
            try {
                c.width = v.videoWidth; c.height = v.videoHeight;
                c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
                c.style.display = "block";
                avisoT = setTimeout(() => { if (aviso.current) aviso.current.style.display = "flex"; }, AVISO_CONGELADO_MS);
            } catch { /* sin cuadro guardado se ve el negro de antes */ }
        };

        // Cuánto atrasa lo que se ve respecto del presente: se saca de cada cuadro que se presenta
        // (ver relojDeAtraso: lo que informa el <video> de su colchón no dice la verdad).
        const reloj = relojDeAtraso();
        type ConCuadros = HTMLVideoElement & { requestVideoFrameCallback?: (f: (ahora: number, m: { mediaTime: number; presentationTime?: number }) => void) => number; cancelVideoFrameCallback?: (n: number) => void };
        const vc = v as ConCuadros;
        let pedido = 0;
        const alCuadro = (ahora: number, m: { mediaTime: number; presentationTime?: number }) => {
            if (!vivo) return;
            reloj.cuadro(m.presentationTime ?? ahora, m.mediaTime);
            pedido = vc.requestVideoFrameCallback!(alCuadro);
        };
        // Sin esa función (navegadores viejos) o en HLS no se mide: todo sigue como antes, sin sincronizar.
        const mide = !hls && typeof vc.requestVideoFrameCallback === "function";
        if (mide) pedido = vc.requestVideoFrameCallback!(alCuadro);
        const atrasoMs = (): number | null => (!mide ? null : reintento || v.readyState < 2 ? Infinity : reloj.atrasoMs(performance.now()));
        darAtraso.current?.(atrasoMs);
        let sonda: AbortController | null = null;
        let sobraAntes: number | null = null, sinProgreso = 0;

        const conectar = () => {
            if (!vivo) return;
            reloj.reiniciar();
            reintento = null; conImagen = false;
            ultimoT = -1; ultimoFin = -1; ultimoAvance = Date.now();
            // Hasta el primer cuadro el <video> no se pinta (12/12, Mauricio: «sigo teniendo canales oscuros en tema claro»):
            // con un flujo de WebRTC enchufado y todavía sin imagen, el navegador dibuja el recuadro NEGRO, y tapaba
            // el fondo de la casilla y la foto del canal. Vuelve a verse en ok(), con el primer cuadro.
            v.style.visibility = "hidden";
            const flujo = sinRtc ? null : flujoParaWebRTC(src);
            if (flujo) {
                enRtc = true; rtcConImagen = false;
                rtc = abrirWebRTC(v, flujo, (motivo, conectado, delOrigen) => {
                    if (!vivo) return;
                    // El equipo no entrega video: no es culpa de WebRTC, se reintenta con la espera de siempre.
                    if (delOrigen) { origenCaido = true; reconectar(motivo); }
                    // No llegó a conectar: este video va por MP4. Se cortó después de andar: se reintenta igual, por WebRTC.
                    else if (!conectado) { sinRtc = true; soltarRtc(); conectar(); }
                    else reconectar(motivo);
                });
                return;
            }
            const direccion = `${src}${src.includes("?") ? "&" : "?"}_=${id}.${intento++}`;
            // Sólo si alguien va a usar el atraso total (la ficha, para las siluetas): cuándo llega el
            // primer cuadro, leído aparte y en el mismo instante (ver primerDatoDeVideo). Unos KB por apertura.
            if (mide && darAtraso.current) {
                sonda?.abort(); const s = sonda = new AbortController();
                void primerDatoDeVideo(`${direccion}&sonda=1`, s.signal).then((t) => { if (t != null && vivo && sonda === s) reloj.abrio(t); });
            }
            v.src = direccion;
            v.play().catch(() => { });
        };
        /** Se cortó o no avanza: soltar la conexión vieja y abrir otra, esperando cada vez un poco más. */
        const reconectar = (motivo: string) => {
            if (!vivo || reintento) return;
            anotarCorte(src, motivo);
            const teniaImagen = conImagen;
            if (teniaImagen) congelar();
            // WebRTC que conectó y no mostró ni un cuadro (el navegador negoció H.265 y no lo decodifica), o que
            // ya se cortó tres veces: ESTE video sigue por MP4. Sin esto reintentaría por WebRTC para siempre.
            if (enRtc && !origenCaido && (!rtcConImagen || ++cortesRtc >= 3)) sinRtc = true;
            origenCaido = false;
            soltarRtc();
            try { v.pause(); v.removeAttribute("src"); v.load(); } catch { }
            // Venía andando: el primer reintento sale enseguida. Si ese también falla, ya se espera cada vez más.
            reintento = setTimeout(conectar, teniaImagen ? REINTENTO_PRIMERO_MS : espera);
            if (!teniaImagen) espera = Math.min(REINTENTO_MAX_MS, espera * 2);
        };
        const ok = () => {
            if (v.videoWidth) medir.current?.(v.videoWidth, v.videoHeight);
            espera = REINTENTO_MIN_MS; ultimoAvance = Date.now(); conImagen = true; if (enRtc) rtcConImagen = true; v.style.visibility = "";
            descongelar();
            if (abriendo.current) abriendo.current.style.opacity = "0";
            if (!avisado) { avisado = true; avisar.current?.(true); }
        };
        // Al padre se le avisa UNA vez (decide el modo de la baldosa con eso); reconectar, se sigue siempre.
        const mal = () => { if (!avisado) { avisado = true; avisar.current?.(false); } };
        const corte = (e: Event) => { mal(); reconectar(e.type === "ended" ? "el stream terminó" : `error del video${v.error?.code ? ` ${v.error.code}` : ""}`); };
        const to = setTimeout(mal, VIVO_ESPERA_MS);

        const vigia = setInterval(() => {
            // Con la pestaña oculta el navegador frena el video a propósito: eso no es un corte.
            if (document.hidden || reintento) { ultimoAvance = Date.now(); return; }
            const t = v.currentTime;
            let fin = -1;
            try { const b = v.buffered; if (b.length) fin = b.end(b.length - 1); } catch { }
            // El reloj volvió para atrás sin que nadie lo pidiera: está repitiendo lo viejo.
            if (conImagen && ultimoT > 1 && t < ultimoT - 1) { reconectar("el reloj volvió para atrás"); return; }
            // HLS baja por segmentos de varios segundos: para él alcanza con que el reloj camine.
            const llegoVideo = hls || enRtc ? t !== ultimoT : fin > ultimoFin + 0.05;
            ultimoT = t;
            if (llegoVideo) {
                ultimoFin = fin; ultimoAvance = Date.now();
                // Al día (lib/siluetas-sincronia): si atrasa, se reproduce un poco más rápido hasta
                // recuperarlo. Antes había un salto al presente «con más de 6 s de colchón» que no se
                // disparaba nunca (ese colchón, como lo informa el navegador, no dice el atraso): el
                // vivo perdía un poco en cada tirón de la red y no lo recuperaba.
                if (mide && !enRtc) {
                    // Sólo se persigue lo que atrasa DE MÁS que al arrancar (lo que dejó un tirón de la red):
                    // el atraso de arranque no se gasta (ver relojDeAtraso).
                    const sobra = reloj.sobraMs(performance.now());
                    // Acelerado y sin bajar en SIN_PROGRESO_VUELTAS revisiones: ese atraso no era de lo guardado
                    // (cambió el camino). Se acepta, para no quedar acelerando contra nada.
                    if (sobra != null && v.playbackRate > 1) { sinProgreso = sobraAntes != null && sobraAntes - sobra < 50 ? sinProgreso + 1 : 0; if (sinProgreso >= SIN_PROGRESO_VUELTAS) { reloj.aceptar(); sinProgreso = 0; } } else sinProgreso = 0;
                    sobraAntes = sobra;
                    const s2 = reloj.sobraMs(performance.now());
                    const ritmo = s2 == null ? v.playbackRate : ritmoParaAtraso(s2 / 1000, v.playbackRate);
                    // Demasiado atrás para perseguirlo: se abre de nuevo, que arranca en el presente.
                    if (ritmo == null) { reconectar(`quedó ${Math.round((sobra || 0) / 1000)} s atrás del presente`); return; }
                    try { if (v.playbackRate !== ritmo) { v.playbackRate = ritmo; reloj.ritmo(ritmo); } } catch { /* un video que no deja cambiar el ritmo sigue como estaba */ }
                }
                return;
            }
            // Antes del primer cuadro se espera lo mismo que para darlo por fallido: la alta calidad
            // de un grabador tarda varios segundos en abrir, y cortarla a los 8 era no dejarla abrir nunca.
            if (Date.now() - ultimoAvance > (conImagen ? QUIETO_MS : VIVO_ESPERA_MS + VIGIA_MS)) reconectar(conImagen ? `sin video nuevo en ${QUIETO_MS / 1000} s` : "no llegó a abrir");
        }, VIGIA_MS);
        // Al volver a la pestaña, el reloj de «quieto» empieza de nuevo: se le da tiempo a retomar.
        const visible = () => { ultimoAvance = Date.now(); if (!document.hidden && v.paused && !reintento) v.play().catch(() => { }); };

        v.addEventListener("loadeddata", ok); v.addEventListener("error", corte); v.addEventListener("ended", corte);
        document.addEventListener("visibilitychange", visible);
        // Se espera (a lo sumo 0,8 s, y sólo la primera vez de la página) a saber si WebRTC está prendido.
        void prepararWebRTC().then(() => { if (vivo) conectar(); });
        return () => {
            vivo = false;
            soltarRtc();
            darAtraso.current?.(null);
            sonda?.abort();
            if (pedido) try { vc.cancelVideoFrameCallback?.(pedido); } catch { }
            clearTimeout(to); clearInterval(vigia); if (reintento) clearTimeout(reintento);
            descongelar();
            v.removeEventListener("loadeddata", ok); v.removeEventListener("error", corte); v.removeEventListener("ended", corte);
            document.removeEventListener("visibilitychange", visible);
            // Sin esto el navegador mantiene la descarga abierta y go2rtc sigue sirviendo el canal.
            try { v.pause(); v.removeAttribute("src"); v.load(); } catch { }
        };
    }, [src, afuera]);
    return (
        <>
            <video ref={ref} muted playsInline autoPlay disablePictureInPicture className={className} style={afuera ? { visibility: "hidden" } : undefined} />
            {caido && (
                <span role="status" className="absolute inset-0 z-[1] flex flex-col items-center justify-center gap-1.5 bg-black/45 px-3 text-center text-white pointer-events-none animate-in fade-in duration-300 [text-shadow:0_1px_6px_rgba(0,0,0,.8)]">
                    <Unplug size={22} strokeWidth={1.75} aria-hidden />
                    <span className="text-[11px] font-bold uppercase tracking-[0.16em]">Grabador sin conexión</span>
                    <span className="max-w-full truncate text-[11px] opacity-85 tabular-nums">{caido.grabador} · desde {new Date(caido.desde).toLocaleString("es-UY", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                </span>
            )}
            {/* El último cuadro mientras se reconecta: mismo lugar y mismo ajuste que el video. */}
            <canvas ref={lienzo} className={className} style={{ display: "none" }} aria-hidden />
            {/* Abriendo: el esqueleto con el isotipo al centro, sobre lo que haya debajo (la foto del canal),
                hasta el primer cuadro (11/12, Mauricio: «todos los loaders: el logo animado, en el centro, con
                skeleton; no chips»). Sin fondo propio: no tapa la foto, la barre el brillo. */}
            {carga && !afuera && <span ref={abriendo} aria-hidden className="absolute inset-0 z-[1] grid place-items-center overflow-hidden esqueleto-brillo pointer-events-none transition-opacity duration-300 text-neutral-700 [filter:drop-shadow(0_1px_6px_rgba(255,255,255,.9))] dark:text-white dark:[filter:drop-shadow(0_2px_8px_rgba(0,0,0,.8))]">
                <IsotipoAnimado size={34} titulo="Abriendo el video" />
            </span>}
            {/* Reconectando: lo mismo, sobre el último cuadro guardado, con su leyenda (ya no es una píldora). */}
            <span ref={aviso} style={{ display: "none" }} role="status" className="absolute inset-0 z-[1] flex-col items-center justify-center gap-2 overflow-hidden esqueleto-brillo pointer-events-none text-white [filter:drop-shadow(0_2px_8px_rgba(0,0,0,.85))]">
                <IsotipoAnimado size={34} titulo="Reconectando el video" />
                <span className="text-[10.5px] font-bold uppercase tracking-[0.18em]">Reconectando</span>
            </span>
        </>
    );
}

/** Foto que se renueva sola. La nueva sólo reemplaza a la vieja cuando terminó de bajar. */
export function Foto({ src, ms, className }: { src: string; ms: number; className?: string }) {
    const [k, setK] = useState(() => Date.now());
    const [mostrada, setMostrada] = useState<string | null>(null);
    const [falla, setFalla] = useState(false);
    useEffect(() => { const iv = setInterval(() => setK(Date.now()), ms); return () => clearInterval(iv); }, [ms]);
    useEffect(() => { setMostrada(null); setFalla(false); }, [src]);
    const pedida = `${src}${src.includes("?") ? "&" : "?"}t=${k}`;
    return (
        <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {mostrada && <img src={mostrada} alt="" draggable={false} className={className} />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img key={pedida} src={pedida} alt="" className="hidden" onLoad={() => { setMostrada(pedida); setFalla(false); }} onError={() => setFalla(true)} />
            {!mostrada && !falla && <span className="absolute inset-0 grid place-items-center overflow-hidden bg-neutral-200 text-neutral-500 dark:bg-neutral-900 dark:text-white/55 esqueleto-brillo"><IsotipoAnimado size={34} titulo="Cargando la foto del canal" /></span>}
            {/* 13/12 (Mauricio, tercera captura): ESTE era el negro que quedaba en tema claro — el fondo de la foto del canal mientras baja. */}
            {!mostrada && falla && <span className="absolute inset-0 grid place-items-center text-neutral-500 dark:text-white/40 text-[13px]">Sin foto del canal</span>}
        </>
    );
}

/**
 * La línea y la zona de la cámara, sobre su video. Las coordenadas vienen en 0–100 del cuadro
 * de la cámara (16:9). GeomOverlay de intrusión estira el dibujo a la baldosa entera, que sólo
 * coincide si la baldosa es 16:9; acá el SVG copia el ajuste del video — `slice` es
 * object-cover y `meet` es object-contain — así la línea cae donde la cámara la tiene.
 */
export function Geometria({ geom, alerta, ajuste }: { geom: { line: Punto[]; field: Punto[]; lines?: Punto[][]; fields?: Punto[][] }; alerta: boolean; ajuste: "cover" | "contain" }) {
    /*
     * El mismo lenguaje que la analítica de la bandeja (1/12, Mauricio: «esas líneas y zonas deben
     * ser más premium»): la zona con un velo y un rayado fino, su borde caminando; la línea con su
     * halo y sus extremos marcados; todo con un filete oscuro debajo para leerse sobre cualquier
     * escena. El color dice qué es (zona = el de alarma, línea = el de aviso) y con una detección
     * en curso sube de intensidad y late. Los rótulos van sólo en la ficha: en la baldosa tapan.
     */
    const id = useId().replace(/[^a-zA-Z0-9]/g, "");
    const P = (x: Punto) => [x.x * 1.6, x.y * 0.9] as const;
    const p = (q: Punto[]) => q.map((x) => P(x).map((n) => n.toFixed(1)).join(",")).join(" ");
    const zonas = zonasDe(geom), lineas = lineasDe(geom);
    const grande = ajuste === "contain";
    const rotulo = (texto: string, x: number, y: number, color: string) => {
        const ancho = texto.length * 1.25 + 2.4;
        const rx = Math.max(0.6, Math.min(160 - ancho - 0.6, x)), ry = Math.max(0.6, Math.min(90 - 4.2, y));
        return (
            <g transform={`translate(${rx.toFixed(1)},${ry.toFixed(1)})`}>
                <rect width={ancho} height={3.6} rx={0.9} fill={color} />
                <text x={1.2} y={2.62} fontSize={2.1} fontWeight={700} fill="#fff" style={{ fontFamily: "inherit" }}>{texto}</text>
            </g>
        );
    };
    return (
        <svg viewBox="0 0 160 90" preserveAspectRatio={ajuste === "cover" ? "xMidYMid slice" : "xMidYMid meet"} className={cn("absolute inset-0 w-full h-full pointer-events-none", alerta && "oa-geom-alerta")} aria-hidden="true">
            <defs>
                <pattern id={`r${id}`} width="2.4" height="2.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2="2.4" stroke="var(--mal)" strokeWidth="0.5" strokeOpacity={alerta ? 0.55 : 0.3} />
                </pattern>
            </defs>
            {zonas.map((z, i) => (
                <g key={`z${i}`}>
                    <polygon points={p(z)} fill="var(--mal)" fillOpacity={alerta ? 0.2 : 0.07} className="oa-geom-velo" />
                    <polygon points={p(z)} fill={`url(#r${id})`} />
                    <polygon points={p(z)} fill="none" stroke="#000" strokeOpacity="0.5" strokeWidth={grande ? 5 : 3.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    <polygon points={p(z)} fill="none" stroke="var(--mal)" strokeWidth={grande ? 2.5 : 1.75} strokeLinejoin="round" strokeDasharray="10 7" vectorEffect="non-scaling-stroke" className={grande || alerta ? "oa-analitica-trazo" : undefined} />
                    {grande && z.map((v, n) => { const [x, y] = P(v); return <circle key={n} cx={x} cy={y} r={0.75} fill="#fff" stroke="var(--mal)" strokeWidth={2} vectorEffect="non-scaling-stroke" />; })}
                    {grande && (() => { const arriba = z.reduce((a, b) => (b.y < a.y ? b : a)); const [x, y] = P(arriba); return rotulo(zonas.length > 1 ? `Zona ${i + 1}` : "Zona de intrusión", x - 2, y - 4.6, "var(--mal)"); })()}
                </g>
            ))}
            {lineas.map((l, i) => {
                const a = P(l[0]), b = P(l[l.length - 1]);
                return (
                    <g key={`l${i}`}>
                        <polyline points={p(l)} fill="none" stroke="var(--aviso)" strokeOpacity={alerta ? 0.45 : 0.22} strokeWidth={grande ? 12 : 8} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="oa-geom-velo" />
                        <polyline points={p(l)} fill="none" stroke="#000" strokeOpacity="0.55" strokeWidth={grande ? 6 : 4.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                        <polyline points={p(l)} fill="none" stroke="var(--aviso)" strokeWidth={grande ? 3 : 2.25} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                        {[a, b].map(([x, y], n) => <circle key={n} cx={x} cy={y} r={grande ? 1 : 0.9} fill="var(--aviso)" stroke="#000" strokeOpacity="0.6" strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
                        {grande && rotulo(lineas.length > 1 ? `Línea ${i + 1}` : "Línea de cruce", (a[0] + b[0]) / 2 - 8, (a[1] + b[1]) / 2 - 5.4, "color-mix(in oklab, var(--aviso) 78%, #000)")}
                    </g>
                );
            })}
        </svg>
    );
}

/** El dibujo de una disposición, como los íconos de división de pantalla de un NVR. */
export function Glifo({ d, tam = 22, className }: { d: Disposicion; tam?: number; className?: string }) {
    const W = 24, H = 16, g = 1.4;
    const cw = (W - g * (d.cols - 1)) / d.cols, ch = (H - g * (d.filas - 1)) / d.filas;
    return (
        <svg width={tam} height={(tam * H) / W} viewBox={`0 0 ${W} ${H}`} className={className} aria-hidden>
            {d.casillas.map((c, i) => (
                <rect key={i} x={c.x * (cw + g)} y={c.y * (ch + g)} width={c.w * cw + (c.w - 1) * g} height={c.h * ch + (c.h - 1) * g}
                    rx={1} fill="currentColor" opacity={c.w > 1 ? 0.95 : 0.55} />
            ))}
        </svg>
    );
}

/** El posicionamiento de una casilla en la cuadrícula CSS. */
export const estiloCasilla = (c: { x: number; y: number; w: number; h: number }) =>
    ({ gridColumn: `${c.x + 1} / span ${c.w}`, gridRow: `${c.y + 1} / span ${c.h}` }) as React.CSSProperties;

/**
 * Un menú flotante propio. No se usa ui/popover: se monta en <body>, fuera del `dark` del marco
 * de la pared, y salía en tema claro sobre una pantalla negra.
 */
export function Flotante({ abierto, alCerrar, children, className, lado = "izquierda" }: {
    abierto: boolean; alCerrar: () => void; children: React.ReactNode; className?: string; lado?: "izquierda" | "derecha";
}) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!abierto) return;
        const fuera = (e: PointerEvent) => { if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) alCerrar(); };
        const esc = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar(); };
        window.addEventListener("pointerdown", fuera); window.addEventListener("keydown", esc);
        return () => { window.removeEventListener("pointerdown", fuera); window.removeEventListener("keydown", esc); };
    }, [abierto, alCerrar]);
    if (!abierto) return null;
    return (
        /* Fondo OPACO y por encima de todo (11/12, Mauricio: «quedan como transparentes y por detrás, no se
           pueden usar»). En la pared, `--card` es un blanco al 8 %: servía sobre el encabezado, pero desde que
           la barra flota sobre los videos el menú se leía a través. `data-flotante` le dice a la barra que
           hay un menú abierto, para que no se esconda sola mientras se elige. */
        <div ref={ref} data-flotante className={cn("absolute top-[calc(100%+8px)] group-data-[abajo=si]/barra:top-auto group-data-[abajo=si]/barra:bottom-[calc(100%+10px)] z-[60] rounded-[14px] border border-foreground/10 bg-popover text-popover-foreground p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.45)] animate-in fade-in-0 zoom-in-95 duration-150",
            lado === "izquierda" ? "left-0" : "right-0", className)}>
            {children}
        </div>
    );
}

/**
 * Las siluetas del canal en vivo (/api/monitor/camaras/siluetas, por EventSource). Devuelve el
 * análisis que corresponde a lo que el video está mostrando, lo que tardó y si el servidor no dio
 * lugar (tope de canales a la vez). `activo` en false no abre nada: la GPU no trabaja para una
 * ficha que no las muestra.
 *
 * `atrasoMs`: cuánto colchón lleva el video que se ve (lo recibido y todavía no mostrado). Con eso
 * cada análisis se muestra cuando el video llega a su instante, y no apenas llega: si no, las
 * siluetas van adelantadas al video por todo su colchón (lib/siluetas-sincronia). Sin análisis
 * para ese instante no se devuelve ninguno: dibujar los viejos sería mentir.
 */
export function useSiluetasEnVivo(stream: string | null, activo: boolean, atrasoMs?: () => number | null,
    /** Pedir también las matrículas de los vehículos (el servidor lee la alta calidad: sólo cuando ya se la está mirando). */
    conChapas = false) {
    const [analisis, setAnalisis] = useState<any | null>(null);
    const [ms, setMs] = useState<number | null>(null);
    const [estado, setEstado] = useState<"apagado" | "conectando" | "vivo" | "ocupado" | "error" | "sin-vision">("apagado");
    const atraso = useRef(atrasoMs); atraso.current = atrasoMs;
    useEffect(() => {
        if (!stream || !activo) { setAnalisis(null); setEstado("apagado"); return; }
        /*
         * Al cambiar de canal, lo del anterior se borra YA (16/11, Nico, pasando de cámara con las
         * flechas: «me lleva fantasmas de siluetas del canal anterior al nuevo»). El análisis viejo
         * quedaba en pantalla hasta que llegaba el primer cuadro del canal nuevo, y con el flujo
         * tardando en conectar eran varios segundos de siluetas de autos sobre un cerco.
         */
        setAnalisis(null); setMs(null);
        setEstado("conectando");
        const cola = colaDeSiluetas<{ analisis: any; ms: number }>();
        // Cómo viene llegando el análisis de este canal: de eso sale cuánto se sostiene una silueta en un hueco.
        const sosten = sostenDeHuecos();
        let es: EventSource | null = null;
        const abrir = () => {
            es = new EventSource(`/api/monitor/camaras/siluetas?stream=${encodeURIComponent(stream)}${conChapas ? "&chapas=1" : ""}`);
            // Sin lugar (tope de canales a la vez): el servidor lo dice y se cierra; sin cerrar acá,
            // EventSource reintentaría solo para siempre.
            es.addEventListener("ocupado", () => { es?.close(); setEstado("ocupado"); });
            // Este servidor no tiene OmniVision: no se reintenta.
            es.addEventListener("sin-vision", () => { es?.close(); setEstado("sin-vision"); });
            es.addEventListener("cuadro", (e: MessageEvent) => {
                const d = JSON.parse(e.data);
                cola.llegar(Number(d.t) || Date.now(), Number(d.ms) || 0, { analisis: d.analisis, ms: d.ms }, Date.now());
                sosten.llego(Date.now());
                setEstado("vivo");
            });
            es.onerror = () => { if (es?.readyState === EventSource.CLOSED) { setEstado("error"); } };
        };
        abrir();
        // En cada cuadro de pantalla se mira cuál toca; el estado cambia sólo cuando cambia el análisis
        // (a lo sumo diez veces por segundo, igual que antes). Con la pestaña oculta el navegador no
        // llama y no se gasta nada.
        let raf = 0, mostrado: { analisis: any; ms: number } | null = null;
        /** El último análisis de verdad que se mostró, y hasta cuándo se lo sostiene si hay un hueco. */
        let ultimo: { analisis: any; ms: number } | null = null, ultimoEn = 0;
        /** «Nada a la vista», con la forma del último análisis: la capa sigue montada (y con ella el objeto tocado y su menú). */
        let vacio: { analisis: any; ms: number } | null = null;
        const paso = () => {
            const ahora = Date.now();
            const e = cola.elegir(ahora, atraso.current?.() ?? null);
            let toca = e ? e.dato : null;
            if (toca) { ultimo = toca; ultimoEn = ahora; vacio = null; }
            else if (ultimo) {
                /* Un hueco (lib/siluetas-sincronia, sostenDeHuecos): el canal llega de a ráfagas, o el video se
                   detuvo a juntar datos. La última silueta se sostiene lo que viene durando el hueco en este
                   canal; después se borra, pero la capa no se desmonta: desmontarla soltaba el objeto tocado
                   y le cerraba el menú. */
                if (ahora - ultimoEn <= sosten.cuantoMs()) toca = ultimo;
                else toca = vacio ||= { analisis: { ...ultimo.analisis, objetos: [] }, ms: ultimo.ms };
            }
            if (toca !== mostrado) { mostrado = toca; setAnalisis(toca ? toca.analisis : null); if (toca && toca !== vacio) setMs(toca.ms); }
            raf = requestAnimationFrame(paso);
        };
        raf = requestAnimationFrame(paso);
        return () => { cancelAnimationFrame(raf); cola.vaciar(); sosten.vaciar(); es?.close(); };
    }, [stream, activo, conChapas]);
    return { analisis, ms, estado };
}
