"use client";

import { lineasDe, zonasDe } from "@/lib/geom-intrusion";
import { useEffect, useRef, useState } from "react";
import { Girando as Loader2, IsotipoAnimado } from "@/components/brand/CargaOmni";
import type { Disposicion } from "@/lib/monitor/disposiciones";
import { colaDeSiluetas, ritmoParaAtraso, primerDatoDeVideo, relojDeAtraso, sostenDeHuecos } from "@/lib/siluetas-sincronia";
import { cn } from "@/lib/utils";
import { codecsVivo } from "@/lib/codec-vivo";
import { streamDeDireccion } from "@/lib/vivo-motivo";
import { KeyRound, RefreshCw, Server, Unplug, Cctv } from "lucide-react";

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
    /** La alta calidad es el mismo flujo de la cámara que el subflujo (lib/go2rtc-fuentes): no se abre dos veces. */
    hdIgual?: boolean;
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
    : `/go2rtc/api/stream.mp4?src=${encodeURIComponent(stream)}${convertido ? `&video=${codecsVivo()}` : ""}`;
export const ubicacion = (c: Canal) => [c.nvr, c.ch != null ? `CH ${c.ch}` : null].filter(Boolean).join(" · ") || "Cámara";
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
/**
 * LA CLAVE RECHAZADA NO SE REINTENTA (4/12, lib/vivo-motivo). Con una clave mal guardada, cada
 * reconexión es un ingreso fallido desde el servidor y la cámara termina bloqueándolo. Por eso:
 *  · SABIDO_ESPERA_MS: antes de abrir se pregunta si YA se sabe que esta cámara rechaza la clave
 *    (una consulta a la memoria del servidor, no a la cámara). Se espera poco: demorar el video de
 *    todas las cámaras sanas por esto no vale; si no contestó a tiempo, se abre igual.
 *  · MOTIVO_ESPERA_MS: en el primer fallo sin imagen, antes de insistir se averigua por qué. Si es
 *    la clave, se para y se dice; si es otra cosa, sigue reintentando como siempre.
 */
const SABIDO_ESPERA_MS = 400;
const MOTIVO_ESPERA_MS = 10_000;

/** Por qué no abre este stream, según el servidor, y —si es que no se llega— a qué dirección. `undefined`: no se sabe (o no contestó a tiempo). */
export async function pedirMotivo(stream: string, modo: "sabido" | "probar" | "forzar", ms = 5000): Promise<{ motivo: string | null; ip: string | null } | undefined> {
    try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
        const r = await fetch(`/api/monitor/camaras/motivo?stream=${encodeURIComponent(stream)}${modo === "sabido" ? "&sabido=1" : modo === "forzar" ? "&forzar=1" : ""}`, { cache: "no-store", signal: c.signal });
        clearTimeout(t);
        if (!r.ok) return undefined;
        const j = await r.json();
        return j?.sabido === false ? undefined : { motivo: j?.motivo ?? null, ip: typeof j?.ip === "string" ? j.ip : null };
    } catch { return undefined; }
}

/**
 * «NO SE LLEGA POR LA RED» (4/12, Nico: «cuando una cámara deja de responder por IP, animá un ícono
 * de red avisando que no se llega a esa IP de esa cámara, de una manera más premium»).
 *
 * Antes era la baldosa negra con un ícono quieto, o «Sin foto del canal». Ahora dice lo que pasa con
 * un dibujo: el servidor, tres puntos que salen a buscarla y no llegan, el cable suelto y la cámara
 * apagada; debajo, a qué dirección no se llega. Va sobre la superficie del tema, como la espera.
 * La animación es sólo opacidad y escala de tres puntos (globals.css, `oa-red-punto`).
 */
export function SinRed({ titulo = "La cámara no responde", detalle }: { titulo?: string; detalle?: React.ReactNode }) {
    return (
        <div className="absolute inset-0 grid place-items-center bg-muted text-center" data-sin-red>
            <div className="oa-carga-asoma flex max-w-[94%] flex-col items-center gap-2 px-2">
                <span className="flex items-center gap-2 text-foreground/45" aria-hidden>
                    <Server size={17} />
                    <span className="flex items-center gap-1">{[0, 1, 2].map((i) => <span key={i} className="oa-red-punto h-1.5 w-1.5 rounded-full bg-[var(--aviso)]" style={{ animationDelay: `${i * 0.2}s` }} />)}</span>
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--aviso-suave)] text-[var(--aviso-texto)]"><Unplug size={18} /></span>
                    <Cctv size={17} className="opacity-60" />
                </span>
                <span className="text-[12.5px] font-semibold leading-tight text-foreground">{titulo}</span>
                {detalle && <span className="text-[11px] leading-snug text-muted-foreground">{detalle}</span>}
            </div>
        </div>
    );
}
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
/**
 * Cómo le va a un vivo en este navegador, para diagnosticar (4/12, Nico: «algo de la conexión a la
 * cámara para diagnóstico: delay, ms, bitrate»). Todo sale del propio <video>, sin pedirle nada más
 * a nadie: cuánto está llegando, cuántos cuadros por segundo muestra, cuánto tiene guardado sin
 * mostrar (el retraso que agrega este reproductor) y cuántas veces tuvo que reconectar.
 * `kbps` sólo lo informan Chrome y Edge; en los demás queda en null.
 */
export type DiagVivo = { kbps: number | null; fps: number | null; retrasoMs: number | null; ancho: number | null; alto: number | null; perdidos: number | null; reconexiones: number };

export function Vivo({ src, alResultado, className, alMedir, alAtraso, alSinClave, alSinRed, alDiag }: { src: string; alResultado?: (ok: boolean) => void; className?: string;
    /** Con esto puesto, cada dos segundos cuenta cómo le va (DiagVivo). Sin esto no se calcula nada. */
    alDiag?: (d: DiagVivo) => void;
    /** La cámara rechaza la clave guardada y el visor dejó de insistir (o dejó de ser así): la baldosa deja de esperar. */
    alSinClave?: (si: boolean) => void;
    /** No se llega por la red al equipo (con su dirección, si se sabe), o volvió (null). El visor sigue intentando. */
    alSinRed?: (v: { ip: string | null } | null) => void;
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
    const avisar = useRef(alResultado); avisar.current = alResultado;
    const medir = useRef(alMedir); medir.current = alMedir;
    const darAtraso = useRef(alAtraso); darAtraso.current = alAtraso;
    const avisarClave = useRef(alSinClave); avisarClave.current = alSinClave;
    const diagnosticar = useRef(alDiag); diagnosticar.current = alDiag;
    const avisarRed = useRef(alSinRed); avisarRed.current = alSinRed;
    /** La cámara rechaza la clave guardada: no se insiste. `vuelta` cambia cuando alguien aprieta «Probar de nuevo». */
    const [sinClave, setSinClave] = useState(false);
    const [probando, setProbando] = useState(false);
    const [vuelta, setVuelta] = useState(0);
    /** Quedó pedido «Probar de nuevo»: la próxima apertura le pide al servidor una prueba nueva, una sola vez. */
    const forzar = useRef(false);
    useEffect(() => {
        const v = ref.current; if (!v) return;
        const id = ++serieVivo;
        const stream = streamDeDireccion(src);
        let parado = false, preguntado = false, averiguando = false, sinRed = false;
        /** No se llega al equipo: se le cuenta a quien lo muestra, y se sigue intentando (la red puede volver). */
        const anotarSinRed = (ip: string | null) => { sinRed = true; avisarRed.current?.({ ip }); };
        // HLS (Safari) se mantiene al día solo y carga por segmentos: no se le corrige el atraso a mano.
        const hls = src.includes(".m3u8");
        let avisado = false, vivo = true, intento = 0, espera = REINTENTO_MIN_MS, conImagen = false;
        let ultimoT = -1, ultimoFin = -1, ultimoAvance = Date.now(), reintento: ReturnType<typeof setTimeout> | null = null;
        let avisoT: ReturnType<typeof setTimeout> | null = null;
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
                avisoT = setTimeout(() => { if (aviso.current) aviso.current.style.display = "grid"; }, AVISO_CONGELADO_MS);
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
            if (!vivo || parado) return;
            reloj.reiniciar();
            reintento = null; conImagen = false;
            ultimoT = -1; ultimoFin = -1; ultimoAvance = Date.now();
            const direccion = `${src}${src.includes("?") ? "&" : "?"}_=${id}.${intento++}`;
            // Sólo si alguien va a usar el atraso total (la ficha, para las siluetas): cuándo llega el
            // primer cuadro, y si ya era viejo al llegar, leído aparte y en el mismo instante (ver primerDatoDeVideo):
            // un segundo y medio del mismo canal por apertura.
            if (mide && darAtraso.current) {
                sonda?.abort(); const s = sonda = new AbortController();
                void primerDatoDeVideo(`${direccion}&sonda=1`, s.signal, undefined, (ms) => { if (vivo && sonda === s) reloj.eraViejo(ms); }).then((t) => { if (t != null && vivo && sonda === s) reloj.abrio(t); });
            }
            v.src = direccion;
            v.play().catch(() => { });
        };
        /** Se cortó o no avanza: soltar la conexión vieja y abrir otra, esperando cada vez un poco más. */
        const reconectar = (motivo: string) => {
            if (!vivo || reintento || parado) return;
            anotarCorte(src, motivo);
            const teniaImagen = conImagen;
            if (teniaImagen) congelar();
            try { v.pause(); v.removeAttribute("src"); v.load(); } catch { }
            // Venía andando: el primer reintento sale enseguida. Si ese también falla, ya se espera cada vez más.
            reintento = setTimeout(conectar, teniaImagen ? REINTENTO_PRIMERO_MS : espera);
            if (!teniaImagen) espera = Math.min(REINTENTO_MAX_MS, espera * 2);
        };
        const ok = () => {
            if (v.videoWidth) medir.current?.(v.videoWidth, v.videoHeight);
            espera = REINTENTO_MIN_MS; ultimoAvance = Date.now(); conImagen = true;
            descongelar();
            if (!avisado) { avisado = true; avisar.current?.(true); }
            if (sinRed) { sinRed = false; avisarRed.current?.(null); }
        };
        // Al padre se le avisa UNA vez (decide el modo de la baldosa con eso); reconectar, se sigue siempre.
        const mal = () => { if (!avisado && !parado) { avisado = true; avisar.current?.(false); } };
        const to = setTimeout(mal, VIVO_ESPERA_MS);
        /** La clave no entra: se suelta la conexión y no se vuelve a abrir hasta que alguien lo pida. */
        const parar = () => {
            parado = true;
            if (reintento) { clearTimeout(reintento); reintento = null; }
            clearTimeout(to);
            try { v.pause(); v.removeAttribute("src"); v.load(); } catch { }
            descongelar();
            setSinClave(true); avisarClave.current?.(true);
        };
        /**
         * El primer fallo sin haber tenido imagen: antes de insistir (y antes de avisarle al padre, que
         * con eso cambia de modo y abre otra conexión) se averigua por qué. Mientras tanto no se
         * reintenta: `reintento` ocupado frena al vigía y a reconectar.
         */
        const averiguar = (nombre: string, motivo: string) => {
            averiguando = true;
            anotarCorte(src, motivo);
            try { v.pause(); v.removeAttribute("src"); v.load(); } catch { }
            const seguir = () => { averiguando = false; mal(); reintento = setTimeout(conectar, espera); espera = Math.min(REINTENTO_MAX_MS, espera * 2); };
            // Red de seguridad: si la respuesta no llega, se sigue como siempre.
            reintento = setTimeout(() => { reintento = null; if (vivo && averiguando) seguir(); }, MOTIVO_ESPERA_MS + 1000);
            void pedirMotivo(nombre, "probar", MOTIVO_ESPERA_MS).then((m) => {
                if (!vivo || !averiguando) return;
                if (reintento) { clearTimeout(reintento); reintento = null; }
                if (m?.motivo === "clave") { averiguando = false; parar(); return; }
                if (m?.motivo === "sin-conexion") anotarSinRed(m.ip);
                // El servidor dice que ahora abre: o fue un tropiezo, o acaba de pasar el vivo a su grabador
                // (vivo-motivo-servidor). Se abre de nuevo enseguida y sin avisarle al padre, que con un
                // «falló» cambiaría de modo sin necesidad. Si vuelve a fallar, ya sigue el camino de siempre.
                if (m && m.motivo === null) { averiguando = false; reintento = setTimeout(conectar, REINTENTO_PRIMERO_MS); return; }
                seguir();
            });
        };
        const corte = (e: Event) => {
            if (averiguando || parado) return;
            const motivo = e.type === "ended" ? "el stream terminó" : `error del video${v.error?.code ? ` ${v.error.code}` : ""}`;
            if (!conImagen && !preguntado && stream) { preguntado = true; averiguar(stream, motivo); return; }
            mal(); reconectar(motivo);
        };

        let diagAntes: { t: number; bytes: number | null; cuadros: number | null } | null = null;
        const vigia = setInterval(() => {
            // El diagnóstico, sólo si alguien lo pidió: lo que cambió desde la vuelta anterior.
            if (diagnosticar.current) {
                const ahoraD = performance.now();
                const q = typeof v.getVideoPlaybackQuality === "function" ? v.getVideoPlaybackQuality() : null;
                const bytes = (v as unknown as { webkitVideoDecodedByteCount?: number }).webkitVideoDecodedByteCount ?? null;
                let finD = -1; try { const b = v.buffered; if (b.length) finD = b.end(b.length - 1); } catch { }
                if (diagAntes && ahoraD > diagAntes.t) {
                    const dt = (ahoraD - diagAntes.t) / 1000;
                    diagnosticar.current({
                        kbps: bytes != null && diagAntes.bytes != null && bytes >= diagAntes.bytes ? Math.round(((bytes - diagAntes.bytes) * 8) / dt / 1000) : null,
                        fps: q && diagAntes.cuadros != null && q.totalVideoFrames >= diagAntes.cuadros ? Math.round((q.totalVideoFrames - diagAntes.cuadros) / dt) : null,
                        // El atraso de verdad lo sabe el reloj (sólo se mide cuando alguien lo pidió: la ficha). Si no, el colchón.
                        retrasoMs: (() => { const tot = mide && darAtraso.current ? reloj.atrasoMs(ahoraD) : null; return tot != null && Number.isFinite(tot) ? Math.round(tot) : finD >= 0 && v.readyState >= 2 ? Math.max(0, Math.round((finD - v.currentTime) * 1000)) : null; })(),
                        ancho: v.videoWidth || null, alto: v.videoHeight || null, perdidos: q ? q.droppedVideoFrames : null, reconexiones: Math.max(0, intento - 1),
                    });
                }
                diagAntes = { t: ahoraD, bytes, cuadros: q ? q.totalVideoFrames : null };
            }
            // Con la pestaña oculta el navegador frena el video a propósito: eso no es un corte.
            if (document.hidden || reintento || parado) { ultimoAvance = Date.now(); return; }
            const t = v.currentTime;
            let fin = -1;
            try { const b = v.buffered; if (b.length) fin = b.end(b.length - 1); } catch { }
            // El reloj volvió para atrás sin que nadie lo pidiera: está repitiendo lo viejo.
            if (conImagen && ultimoT > 1 && t < ultimoT - 1) { reconectar("el reloj volvió para atrás"); return; }
            // HLS baja por segmentos de varios segundos: para él alcanza con que el reloj camine.
            const llegoVideo = hls ? t !== ultimoT : fin > ultimoFin + 0.05;
            ultimoT = t;
            if (llegoVideo) {
                ultimoFin = fin; ultimoAvance = Date.now();
                // Al día (lib/siluetas-sincronia): si atrasa, se reproduce un poco más rápido hasta
                // recuperarlo. Antes había un salto al presente «con más de 6 s de colchón» que no se
                // disparaba nunca (ese colchón, como lo informa el navegador, no dice el atraso): el
                // vivo perdía un poco en cada tirón de la red y no lo recuperaba.
                if (mide) {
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
        // Antes de abrir: ¿ya se sabe que esta cámara rechaza la clave? Después de «Probar de nuevo»
        // se le pide al servidor que lo pruebe otra vez (una sola vez), y ahí sí se espera la respuesta.
        void (async () => {
            if (stream) {
                const pedido = forzar.current; forzar.current = false;
                const m = pedido ? await pedirMotivo(stream, "forzar", MOTIVO_ESPERA_MS) : await pedirMotivo(stream, "sabido", SABIDO_ESPERA_MS);
                if (!vivo) return;
                setProbando(false);
                if (m?.motivo === "clave") { preguntado = true; parar(); return; }
                // Ya se sabe que no se llega: se dice desde el arranque, y se intenta igual.
                if (m?.motivo === "sin-conexion") anotarSinRed(m.ip);
            }
            setSinClave(false); avisarClave.current?.(false);
            conectar();
        })();
        return () => {
            vivo = false;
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
    }, [src, vuelta]);
    return (
        <>
            <video ref={ref} muted playsInline autoPlay disablePictureInPicture className={className} />
            {sinClave && (
                /* Con los colores del tema, como la espera (EsperaVideo): no hay imagen que oscurecer. */
                <div className="absolute inset-0 grid place-items-center bg-muted text-center" data-vivo-sin-clave>
                    <div className="flex max-w-[94%] flex-col items-center gap-1 px-2">
                        <KeyRound size={20} className="text-[var(--aviso)]" />
                        <span className="text-[12.5px] font-semibold text-foreground">La clave guardada no entra</span>
                        <span className="text-[11px] leading-snug text-muted-foreground">Se dejó de insistir para no bloquear la cámara. Corregila en la ficha del equipo.</span>
                        <button type="button" disabled={probando} onClick={(e) => { e.stopPropagation(); forzar.current = true; setProbando(true); setVuelta((n) => n + 1); }}
                            className="mt-1.5 inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-foreground/[0.08] px-2.5 text-[11.5px] font-semibold text-foreground hover:bg-foreground/[0.14] disabled:opacity-60">
                            {probando ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} {probando ? "Probando…" : "Probar de nuevo"}
                        </button>
                    </div>
                </div>
            )}
            {/* El último cuadro mientras se reconecta: mismo lugar y mismo ajuste que el video. */}
            <canvas ref={lienzo} className={className} style={{ display: "none" }} aria-hidden />
{/* El aviso de que lo que se ve no es el vivo (4/12, Nico: «debe ser el logo completo, en el centro,
                avisando de esa reconexión; más premium»). Antes era una pastilla chica abajo, fácil de no ver sobre
                un cuadro quieto que parece vivo. Ahora ocupa el centro: un velo sobre el último cuadro, el
                isotipo entero animado y qué está pasando. */}
            <span ref={aviso} style={{ display: "none" }} role="status" className="pointer-events-none absolute inset-0 place-items-center bg-black/45">
                <span className="oa-carga-asoma flex flex-col items-center gap-2 px-3 text-center text-white">
                    <IsotipoAnimado size={38} titulo="Reconectando el video" />
                    <span className="text-[12.5px] font-semibold leading-tight">Reconectando el video</span>
                    <span className="text-[10.5px] leading-tight text-white/65">Se ve el último cuadro</span>
                </span>
            </span>
        </>
    );
}

/**
 * LA ESPERA DE UN CANAL DE VIDEO (4/12, Nico: «mientras carga el canal de video, que tenga el logo
 * completo de loader animado de OmniAccess; en vez de ser negro, debe adaptarse al tema claro y ser
 * tipo skeleton loader; premium, cuidando el rendimiento»).
 *
 * Antes era la baldosa negra con una rueda chica en el medio, igual en el tema claro que en el
 * oscuro. Ahora es una superficie del tema (`--muted`) con un brillo que la recorre y el isotipo
 * entero animado; en las baldosas con lugar, la marca debajo.
 *
 * EL RENDIMIENTO, que acá importa porque una pared tiene dieciséis a la vez:
 *  · el brillo es una franja que se MUEVE (transform), no un fondo que se redibuja: lo resuelve la
 *    placa de video sin repintar la baldosa (globals.css, `.vid-espera`);
 *  · la espera se desmonta cuando llega la imagen: no queda nada animándose debajo del video;
 *  · el isotipo aparece con una demora corta: un canal que abre enseguida no lo llega a dibujar;
 *  · con «reducir movimiento», el brillo se apaga y del isotipo sólo late el punto.
 */
export function EsperaVideo({ className }: { className?: string }) {
    return (
        <div aria-hidden className={cn("vid-espera @container pointer-events-none absolute inset-0 grid place-items-center", className)}>
            <div className="oa-carga-asoma relative flex flex-col items-center gap-2.5 text-foreground/55">
                <IsotipoAnimado size={40} titulo="Cargando el video" className="@max-[200px]:h-7 @max-[200px]:w-7" />
                <span className="hidden @[280px]:block pl-[0.32em] text-[9.5px] font-bold tracking-[0.32em] text-foreground/45">OMNIACCESS</span>
            </div>
        </div>
    );
}

/**
 * Foto que se renueva sola. La nueva sólo reemplaza a la vieja cuando terminó de bajar.
 * `alEstado` le cuenta a quien la pone si todavía espera, si ya hay foto o si no llegó; con
 * `sinEspera` no dibuja su propia espera (la baldosa de la pared pone la suya, una sola).
 */
export function Foto({ src, ms, className, alEstado, sinEspera }: { src: string; ms: number; className?: string; alEstado?: (e: "espera" | "lista" | "falla") => void; sinEspera?: boolean }) {
    const [k, setK] = useState(() => Date.now());
    const [mostrada, setMostrada] = useState<string | null>(null);
    const [falla, setFalla] = useState(false);
    useEffect(() => { const iv = setInterval(() => setK(Date.now()), ms); return () => clearInterval(iv); }, [ms]);
    useEffect(() => { setMostrada(null); setFalla(false); }, [src]);
    const contar = useRef(alEstado); contar.current = alEstado;
    const estado = mostrada ? "lista" : falla ? "falla" : "espera";
    useEffect(() => { contar.current?.(estado); }, [estado]);
    const pedida = `${src}${src.includes("?") ? "&" : "?"}t=${k}`;
    return (
        <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {mostrada && <img src={mostrada} alt="" draggable={false} className={className} />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img key={pedida} src={pedida} alt="" className="hidden" onLoad={() => { setMostrada(pedida); setFalla(false); }} onError={() => setFalla(true)} />
            {!mostrada && !falla && !sinEspera && <EsperaVideo />}
            {!mostrada && falla && <span className="absolute inset-0 grid place-items-center text-white/40 text-[13px]">Sin foto del canal</span>}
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
    const p = (q: Punto[]) => q.map((x) => `${(x.x * 1.6).toFixed(1)},${(x.y * 0.9).toFixed(1)}`).join(" ");
    const linea = alerta ? "#f87171" : "#38bdf8";
    return (
        <svg viewBox="0 0 160 90" preserveAspectRatio={ajuste === "cover" ? "xMidYMid slice" : "xMidYMid meet"} className="absolute inset-0 w-full h-full pointer-events-none">
            {zonasDe(geom).map((z, i) => <polygon key={`z${i}`} points={p(z)} fill={alerta ? "rgba(239,68,68,0.28)" : "rgba(244,63,94,0.12)"} stroke={alerta ? "#ef4444" : "#f43f5e"} strokeWidth={0.5} vectorEffect="non-scaling-stroke" />)}
            {lineasDe(geom).map((l, i) => <polyline key={`l${i}`} points={p(l)} fill="none" stroke={linea} strokeWidth={2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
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
        <div ref={ref} className={cn("absolute top-[calc(100%+6px)] z-40 rounded-[14px] border border-border bg-card p-1.5 shadow-[var(--sombra-flotante)]",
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
