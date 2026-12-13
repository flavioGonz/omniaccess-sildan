"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { FolderTree, Building2, Server, VideoOff, ChevronLeft, ChevronRight, ChevronDown, Cpu, MoreHorizontal, Zap, Image as ImageIcon, ShieldAlert, Car, Check, Plus, Pencil, AppWindow, Monitor, Timer, LogIn, LogOut, LayoutGrid, Rows3, Columns2, Gauge, X, Maximize2, History, Camera, ScanEye, Crosshair, ScanSearch } from "lucide-react";
import { Girando as Loader2, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { useMarco, BarraDelMarco, CORTE_BARRA } from "@/components/monitor/MarcoMonitor";
import { fondoDe, type TonoFondo } from "@/lib/monitor/fondos";
import type { ClaseBusqueda } from "@/lib/vivo-menu";
import { BuscarEnPared, canalesParaBuscar } from "@/components/monitor/camaras/BuscarEnPared";
import type { RutasParecidos } from "@/components/visor/BuscarParecidos";
import { sembrarAreas } from "@/lib/use-areas";
import { CasillaWeb } from "@/components/monitor/camaras/CasillaWeb";
import { esClaveWeb, idDeClaveWeb, type FuenteWeb } from "@/lib/monitor/fuentes-web";
import { usarDatos, horaCorta, hace, usarReloj } from "@/lib/monitor/cliente";
import { useTiempoReal } from "@/lib/tiempo-real";
import { metaDe } from "@/components/intrusion/comun";
import { SUAVE, tocable } from "@/components/monitor/tactil";
import LiveEdgeKeeper from "@/components/LiveEdgeKeeper";
import { CapaAnalisis } from "@/components/vision/CapaAnalisis";
import { geomDeIntrusion } from "@/lib/vision-capa";
import { getImagePath } from "@/lib/image-path";
import { conAncho } from "@/lib/ancho-foto";
import { DISPOSICIONES, disposicionPara, disposicionDe, disposicionDeGrilla, DISPOSICION_POR_DEFECTO, CLAVE_CANAL, type Casilla, type VistaCamaras as VistaGuardada } from "@/lib/monitor/disposiciones";
import { Vivo, Foto, Geometria, Glifo, Flotante, estiloCasilla, fotoDe, vivoDe, ubicacion, grupoDe, idCanal, reproduceH265, usaHls, FOTO_MS, type Canal, type Alerta, type Lectura, type Modo } from "@/components/monitor/camaras/piezas";
import { Recursos, useMedida, resumenDeRecursos } from "@/components/monitor/camaras/Recursos";
import { FichaCanal } from "@/components/monitor/camaras/Ficha";
import { BotonDisuadir, useTieneAltavoz } from "@/components/intrusion/Disuasion";
import { PasoVisionCanal, type PasoVision } from "@/components/monitor/camaras/PasoVision";
import { EnlacesBaldosa, cuadroCover, aCuadro, type Enlace } from "@/components/monitor/camaras/EnlacesBaldosa";
import { setVisualTrackLinks, type TrackLink } from "@/app/actions/detections";
import { EditorVista } from "@/components/monitor/camaras/Editor";
import { guardarVistaCamaras } from "@/app/actions/monitores";
import { abrirVentana, listarPantallas, hayVariasPantallasApi, clavePrefs, type Pantalla } from "@/components/monitor/camaras/ventanas";
import { proximoIntento, esCorteGeneral } from "@/lib/vivo-reintento";
import { cn } from "@/lib/utils";
import { useAlertasDeLista, CapaAlertaLista, MenuCanal, type AlertaLista, type ALaVista, type OpcionCanal, type AccionAlertaLista } from "@/components/monitor/camaras/AlertaDeLista";
import { ConfirmarAccion } from "@/components/DeleteConfirmDialog";

const NO_SE_GUARDO = "No se pudo guardar la decisión. Probá de nuevo o hacelo desde Gestión de alarmas.";
/** Decidir una alarma: lo mismo que en Gestión de alarmas (queda quién y cuándo en su bitácora). */
async function gestionarAlarma(id: string, cuerpo: Record<string, unknown>): Promise<boolean> {
    const r = await fetch("/api/alarmas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, atender: true, ...cuerpo }) }).catch(() => null);
    return !!r?.ok;
}
import { IconoPolicia } from "@/components/IconoPolicia";
import { MinInteriorDialog } from "@/components/MinInteriorDialog";
import { retirarDeListaNegra } from "@/app/actions/watchlist";
import { BandejaDeClips, useClipsGrabados } from "@/components/monitor/camaras/BandejaDeClips";
import { useFuncion } from "@/lib/funciones-cliente";
import { BellOff, Ban, CircleCheck, CircleX, Route } from "lucide-react";
import { SeguimientoChapa } from "@/components/seguimiento/SeguimientoChapa";

/**
 * La pared de video: los canales de los NVR y las cámaras sueltas, como en un NVR.
 *
 * El problema de fondo (medido el 15/10 en San Nicolás): todos los subflujos son H.265 a
 * 640×360. Un navegador que no decodifica H.265 necesita que el servidor convierta cada canal
 * a H.264 con su CPU — veinte canales a la vez es dejar al servidor sin aire para la lectura de
 * matrículas. Entonces cada pantalla decide sola: si su navegador reproduce H.265 todo va
 * directo (medido ese día en la PC de Nico: 16 canales directos, CPU del servidor en 6 %); si
 * no, a lo sumo MAX_CONVERTIDOS baldosas van convertidas y el resto es foto. Cada baldosa dice
 * cuál de las tres cosas es: una foto con aire de vivo sería una pantalla que miente.
 *
 * Dos maneras de mirar:
 *  · Automática: todos los canales (o los de un NVR) en la disposición elegida, por páginas.
 *    La cámara que detecta se pone roja y pasa a la primera casilla — la grande, si hay.
 *  · Una vista diseñada (Editor): la disposición y el canal de cada casilla, fijos. Se guardan
 *    en el servidor y las ve cualquier pantalla. Diseñarlas pide sesión con el permiso Monitores.
 *
 * Cada vista se puede desacoplar en otra ventana para otro monitor (ventanas.ts); cada ventana
 * guarda sus ajustes aparte. Arriba, lo que la pared le cuesta al servidor (Recursos).
 */

/** Cada cuánto se repite la lista de canales (y las detecciones). El socket adelanta lo urgente. */
const INTERVALO_MS = 30_000;
/** Cuándo se vuelve a pedir la lista si el servidor avisó que le faltaba algún grabador. */
const REPEDIR_INCOMPLETO_MS = 2500;
/** Cuántas casillas de espera dibuja como mucho el esqueleto (una pared de 64 no hace falta copiarla entera). */
const ESQUELETO_MAX = 16;
/** Después de esto sin datos, el esqueleto dice qué se está esperando. */
const ESQUELETO_AVISO_MS = 1500;
/** Cada cuánto se revisa si a algún vivo que falló ya le toca probar de nuevo (cuánto espera cada uno: lib/vivo-reintento). */
const REVISAR_FALLOS_MS = 2_000;
/** Tope de baldosas convertidas por pantalla cuando el navegador no reproduce H.265. */
const MAX_CONVERTIDOS = 4;
const PAGINA_SEG = [10, 20, 40] as const;
const PREFS_BASE = "omni.pared-camaras.v2";
/** Cuánto dura el destello de una baldosa LPR cuando lee una chapa. */
const DESTELLO_MS = 4000;
/** Cuántas chapas recientes entran en una baldosa chica y en una grande. */
const CHAPAS_CHICA = 2, CHAPAS_GRANDE = 4;
const AUTO = "auto";
/**
 * Cuánto se queda en la baldosa la captura de una detección con las siluetas de OmniVision,
 * desde que llega el análisis. Después vuelve el vivo (el borde rojo sigue los 2 minutos).
 * Es lo que se puede mostrar sin costo: ese análisis ya lo hace vision-worker para verificar.
 */
const CAPTURA_EN_BALDOSA_MS = 15_000;

type Datos = {
    /** OmniVision: carga medida contra su tope, cuántas cámaras analiza, y si quien mira puede cambiarlo. */
    vision?: { total: number; tope: number; medido: boolean; sinPlaca?: boolean; cuantas: number; puedeCambiar: boolean; /** false: OmniVision no contesta en esta instalación (no se ofrece buscar parecidos). */ viva?: boolean };
    canales: Canal[]; errores: { nvr: string; error: string }[]; go2rtc: boolean;
    /** Las áreas de Dispositivos, en el orden del árbol. */
    /** Chapas de la lista negra a la vista y sin atender (api/monitor/camaras). */
    listaALaVista?: ALaVista[];
    areas?: { id: string; nombre: string; padre: string | null; color: string; nivel: number }[]; clientes?: { id: string; nombre: string; color: string }[]; ventanaAlertaMs: number; ahora: string; vistas: VistaGuardada[]; puedeEditar: boolean;
    /** Las páginas web para las casillas `web:` (openspec pared-vms). */
    fuentes?: FuenteWeb[];
    /** Seguimiento visual: por idCanal, los enlaces a las cámaras vecinas. */
    seguimiento?: Record<string, { to: string; x: number; y: number }[]>;
    /** Faltó algún grabador o alguna línea (se siguen leyendo de fondo): se vuelve a pedir enseguida. */
    incompleto?: boolean };
/** colMovil: en el celular la pared es una lista que se desliza, de 1 o 2 columnas. */
type Prefs = { vista: string; disposicion: string; pagSeg: number; pausa: boolean; nvr: string; area: string; /** Cliente de Intrusión elegido, o "todos" (7/12). */ cliente?: string; colMovil: 1 | 2; tipo?: TipoCanal; /** Cámaras puestas a mano en casillas vacías de la vista automática (además de las que filtra). */ extras?: string[] };
/**
 * Por lo que hace la cámara (27/11, Nico: «no puedo filtrar y mostrar las cámaras LPR de
 * OmniVision; elijo el área LPR y falta una»). El área es dónde está; una LPR interior que vive en
 * el área de su calle no aparecía en «LPR». «Lee matrículas» junta las LPR de la cámara (ANPR) y
 * las que lee OmniVision por RTSP.
 */
type TipoCanal = "todos" | "lpr" | "intrusion";
const TIPOS_CANAL: { id: TipoCanal; rotulo: string }[] = [
    { id: "todos", rotulo: "Todos los tipos" },
    { id: "lpr", rotulo: "Leen matrículas (ANPR y OmniVision)" },
    { id: "intrusion", rotulo: "Vigilan una línea o una zona" },
];
type Celda = { casilla: Casilla; canal: Canal | null; claveFaltante?: string | null };

const PREFS_INICIALES: Prefs = { vista: AUTO, disposicion: DISPOSICION_POR_DEFECTO, pagSeg: 20, pausa: false, nvr: "todos", area: "todas", colMovil: 1 };
/** «Sin área» en el filtro de áreas. */
const SIN_AREA = "__sin_area";

/** Los ajustes de esta ventana; los parámetros de la dirección mandan sobre lo guardado. */
function leerPrefs(): { prefs: Prefs; canalSolo: string | null } {
    let p = { ...PREFS_INICIALES };
    try { p = { ...p, ...JSON.parse(localStorage.getItem(clavePrefs(PREFS_BASE)) || "{}") }; } catch { }
    let canalSolo: string | null = null;
    try {
        const q = new URLSearchParams(window.location.search);
        const g = disposicionDeGrilla(Number(q.get("grilla")));
        if (g) p.disposicion = g;
        if (q.get("disposicion") && DISPOSICIONES.some((d) => d.clave === q.get("disposicion"))) p.disposicion = q.get("disposicion")!;
        if (q.get("vista")) p.vista = q.get("vista")!;
        const c = q.get("canal"); if (c && CLAVE_CANAL.test(c) && !esClaveWeb(c)) canalSolo = c;
    } catch { }
    if (!DISPOSICIONES.some((d) => d.clave === p.disposicion)) p.disposicion = DISPOSICION_POR_DEFECTO;
    if (!PAGINA_SEG.includes(p.pagSeg as any)) p.pagSeg = PREFS_INICIALES.pagSeg;
    return { prefs: p, canalSolo };
}

/**
 * Botón de la barra de arriba, como los del calibrador (4/12): una píldora dentro de la cápsula de
 * vidrio (MarcoMonitor: CAPSULA_BARRA). Lo abierto o prendido es la píldora del color del texto
 * —negra en el tema claro, blanca en el oscuro—; el resto no tiene fondo hasta que se le pasa por
 * encima. Los íconos de adentro van con el color del botón (atenuados con opacidad), para que se
 * lean en los dos estados.
 */
function BotonBarra({ children, onClick, activo, titulo, className }: { children: React.ReactNode; onClick: () => void; activo?: boolean; titulo?: string; className?: string }) {
    return (
        <button type="button" onClick={onClick} title={titulo} aria-expanded={activo}
            className={cn("h-9 px-3 rounded-full inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-semibold whitespace-nowrap transition-colors", tocable,
                activo ? "bg-foreground text-background" : "text-foreground/75 hover:bg-foreground/[0.07] hover:text-foreground", className)}>
            {children}
        </button>
    );
}
function OpcionMenu({ children, onClick, elegida, className }: { children: React.ReactNode; onClick: () => void; elegida?: boolean; className?: string }) {
    return (
        <button type="button" onClick={onClick} className={cn("w-full flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] hover:bg-muted", elegida && "font-semibold", className)}>
            {children}
            {elegida && <Check size={15} className="ml-auto text-[var(--accion-en-oscuro)] shrink-0" />}
        </button>
    );
}

/** El modo de cada baldosa dice quién decodifica el video: la GPU del cliente (directo) o la CPU
 *  del servidor (convertido). El códec de origen va aparte (lo trae /codecs). */
const MODO_ROTULO: Record<Modo, { t: string; Ic: any; titulo: string; tono: string }> = {
    directo: { t: "GPU", Ic: Zap, titulo: "Render en la GPU de este equipo: el video va directo desde la cámara, sin convertir (no le cuesta CPU al servidor)", tono: "text-emerald-300" },
    convertido: { t: "CPU", Ic: Cpu, titulo: "Render con CPU del servidor: este navegador no reproduce H.265, así que el servidor lo convierte a H.264 (comparte CPU con la lectura de matrículas)", tono: "text-amber-300" },
    foto: { t: `Foto c/${FOTO_MS / 1000} s`, Ic: ImageIcon, titulo: "Foto que se renueva: este equipo no reproduce H.265 y el servidor ya convierte el máximo de canales", tono: "text-white/70" },
};

function ChapaMini({ l, nueva }: { l: Lectura; nueva?: boolean }) {
    const ok = l.decision === "GRANT" && !l.listaNegra;
    return (
        <span className={cn("inline-flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 bg-black/65 text-white text-[12px]", nueva && (ok ? "ring-2 ring-[var(--bien)]" : "ring-2 ring-[var(--mal)]"))}>
            <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", ok ? "bg-[var(--bien)]" : "bg-[var(--mal)]")} />
            {l.sentido === "EXIT" ? <LogOut size={11} className="text-white/55" /> : <LogIn size={11} className="text-white/55" />}
            <span className="font-bold tabular-nums tracking-wide">{l.plate || "SIN LEER"}</span>
            <span className="text-white/55 tabular-nums">{horaCorta(l.ts).slice(0, 5)}</span>
        </span>
    );
}

/**
 * Botón chico sobre la baldosa (aparecen al pasar el mouse). Corta el clic para que no abra
 * además la ficha, que es lo que hace tocar el resto de la baldosa.
 */
function AccionBaldosa({ children, titulo, onClick, href, activo }: { children: React.ReactNode; titulo: string; onClick?: () => void; href?: string; activo?: boolean }) {
    const cls = cn("w-8 h-8 rounded-full grid place-items-center transition-colors", activo ? "bg-white text-black" : "text-white/85 hover:text-white hover:bg-white/15");
    const cortar = (e: React.SyntheticEvent) => e.stopPropagation();
    if (href) return <a href={href} target="_blank" rel="noreferrer" title={titulo} aria-label={titulo} onClick={cortar} onPointerDown={cortar} className={cls}>{children}</a>;
    return <button type="button" title={titulo} aria-label={titulo} onPointerDown={cortar} onClick={(e) => { cortar(e); onClick?.(); }} className={cls}>{children}</button>;
}

/**
 * La captura de la detección con lo que vio OmniVision, sobre la baldosa durante
 * CAPTURA_EN_BALDOSA_MS. No se dibuja sobre el vivo: la persona ya se movió desde la captura, y
 * su silueta flotando en otro lugar del video sería una mentira. Lo dice el rótulo.
 */
function CapturaConSiluetas({ a, geom, ancho }: { a: Alerta; geom: Canal["geom"]; ancho: number }) {
    const [visible, setVisible] = useState(true);
    useEffect(() => { const k = setTimeout(() => setVisible(false), CAPTURA_EN_BALDOSA_MS); return () => clearTimeout(k); }, []);
    const src = conAncho(getImagePath(a.foto || null), ancho);
    if (!visible || !src) return null;
    return (
        <div className="absolute inset-0 bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
            <CapaAnalisis analisis={a.verif!.analisis} geom={geomDeIntrusion(geom)} ajuste="cover" etiquetas={false} />
            <span className="absolute top-12 left-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white/85 tabular-nums">
                Captura {horaCorta(a.ts)} · OmniVision
            </span>
        </div>
    );
}

/**
 * La foto del evento sobre el canal, mientras el mouse está encima de la hora del evento (11/12,
 * Mauricio: «como los eventos LPR: traerme la foto del evento sobre el canal sin abrirlo»). Con lo
 * que vio OmniVision si ya la verificó. Entra y sale con un fundido; mientras baja, el isotipo.
 * No recibe el mouse: salir de la hora la cierra, y el clic sigue abriendo el canal.
 */
function FotoDelEvento({ a, geom, ancho }: { a: { id: string; ts: string; foto?: string | null; verif?: Alerta["verif"] }; geom: Canal["geom"]; ancho: number }) {
    const src = conAncho(getImagePath(a.foto || null), ancho);
    const [lista, setLista] = useState(false);
    const [rota, setRota] = useState(false);
    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18, ease: "easeOut" }}
            className="absolute inset-0 z-[6] bg-neutral-950 pointer-events-none overflow-hidden">
            {src && !rota && (<>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="" draggable={false} onLoad={() => setLista(true)} onError={() => setRota(true)}
                    className={cn("absolute inset-0 w-full h-full object-cover transition-opacity duration-200", lista ? "opacity-100" : "opacity-0")} />
                {lista && a.verif?.analisis && <CapaAnalisis analisis={a.verif.analisis} geom={geomDeIntrusion(geom)} ajuste="cover" etiquetas={false} />}
                {!lista && <span className="absolute inset-0 grid place-items-center overflow-hidden esqueleto-brillo text-white/55"><IsotipoAnimado size={34} titulo="Trayendo la foto del evento" /></span>}
            </>)}
            {(!src || rota) && <span className="absolute inset-0 grid place-items-center text-[12.5px] font-semibold text-white/55">{src ? "No se pudo traer la foto de este evento" : "Este evento todavía no tiene foto"}</span>}
            <span className="absolute top-12 left-2 text-[11px] font-bold uppercase tracking-[0.14em] text-white tabular-nums [filter:drop-shadow(0_1px_6px_rgba(0,0,0,.9))]">
                Foto del evento · {horaCorta(a.ts)}{a.verif?.analisis ? " · OmniVision" : ""}
            </span>
        </motion.div>
    );
}

/** El paso de una página de la grilla a otra: se desliza y se funde hacia el lado al que se fue. */
const PASO_DE_PAGINA = {
    entra: (d: number) => ({ opacity: 0, x: d * 56, scale: 0.985 }),
    esta: { opacity: 1, x: 0, scale: 1, transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const } },
    sale: (d: number) => ({ opacity: 0, x: d * -36, scale: 0.985, transition: { duration: 0.14, ease: [0.4, 0, 1, 1] as const } }),
};

/** El tipo del arrastre de una baldosa sobre otra (seguimiento visual): sólo esto se acepta al soltar. */
const TIPO_ARRASTRE = "application/x-omni-canal";

/** Cuánto se ve, como mínimo, «enviando»; cuánto la confirmación; cuánto un error si nadie lo cierra. */
const PASO_VISION_MIN_MS = 1400;
const PASO_VISION_LISTO_MS = 2600;
const PASO_VISION_ERROR_MS = 9000;

function Baldosa({ celda, modo, codec, senal, alerta, lecturas, destello, alTocar, alResultado, hls, libre, dormida, alGrabacion, alVentana, alVision, pasoVision = null, alCerrarPaso, enlaces = [], editandoSeg = false, alSeguir, alSoltarCanal, alCambiarEnlaces, lista = null, alMenu, alElegirVacia, alSoltarEnVacia }: {
    /** Casilla vacía: abrir las cámaras para elegir una, o soltar una arrastrada (27/11). */
    alElegirVacia?: () => void; alSoltarEnVacia?: (clave: string) => void;
    celda: Celda; modo: Modo; alerta: Alerta | null; lecturas: Lectura[]; destello: Lectura | null;
    /** Una chapa de la lista negra en este canal: se resalta y se dibuja su vehículo en vivo (ver AlertaDeLista). */
    lista?: AlertaLista | null;
    /** El menú del canal (clic derecho): dónde se pidió. */
    alMenu?: (x: number, y: number) => void;
    alTocar: () => void; alResultado: (c: Canal, modo: Modo, ok: boolean) => void;
    hls: boolean;
    /** El códec de origen del canal (H.265/H.264), de go2rtc. Se muestra junto al modo GPU/CPU. */
    codec?: string | null;
    /** Lo que llega de verdad desde la cámara (medido en go2rtc): sin señal no se abre el video. */
    senal?: { estado: "ok" | "debil" | "sin"; kbps: number };
    /** En el celular: la baldosa no va en una casilla de la cuadrícula sino en una lista, a 16:9. */
    libre?: boolean;
    /** Fuera de la pantalla del celular: no abre video (datos y batería). */
    dormida?: boolean;
    /** Abrir el canal directo en su grabación (sólo si se sabe en qué NVR graba). */
    alGrabacion?: () => void;
    /** Abrir el canal solo en otra ventana (escritorio). */
    alVentana?: () => void;
    /** Mandarla a OmniVision o retirarla (sólo con permiso de Ajustes). */
    alVision?: () => void;
    /** Entrando o saliendo de OmniVision: el canal muestra el paso en lugar del video. */
    pasoVision?: PasoVision | null;
    alCerrarPaso?: () => void;
    /** Seguimiento visual: los enlaces de este canal, y si se están editando (arrastrar y soltar). */
    enlaces?: Enlace[]; editandoSeg?: boolean;
    alSeguir?: (destino: Canal) => void;
    alSoltarCanal?: (origenClave: string, x: number, y: number) => void;
    alCambiarEnlaces?: (links: TrackLink[]) => void;
}) {
    const [aspecto, setAspecto] = useState(16 / 9);
    const [encima, setEncima] = useState(false);
    // Directo: hasta que el video da su primer cuadro (o mientras se reconecta) se ve la foto del canal.
    const [vivoListo, setVivoListo] = useState(false);
    useEffect(() => { setVivoListo(false); }, [celda.canal?.clave, modo]);
    const ocupadoVision = pasoVision?.fase === "enviando" || pasoVision?.fase === "retirando";
    const c = celda.canal;
    /* El canal tiene un altavoz que lo cubre: lleva el ícono de disuadir (3/12). */
    const conAltavoz = useTieneAltavoz(c?.equipoId);
    const grande = celda.casilla.w > 1;
    if (!c) {
        /* Una casilla vacía invita a llenarla (27/11, Nico: «un canal vacío tendrá un botón en el centro
           para abrir el cajón de cámaras y poder elegir o arrastrar canales»). */
        return (
            <div style={estiloCasilla(celda.casilla)}
                onDragOver={alSoltarEnVacia ? (e) => { if (e.dataTransfer.types.includes(TIPO_ARRASTRE)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!encima) setEncima(true); } } : undefined}
                onDragLeave={() => setEncima(false)}
                onDrop={alSoltarEnVacia ? (e) => { e.preventDefault(); setEncima(false); const k = e.dataTransfer.getData(TIPO_ARRASTRE); if (k) alSoltarEnVacia(k); } : undefined}
                className={cn("relative min-h-0 rounded-[10px] grid place-items-center text-[12px] text-muted-foreground/70 transition-colors",
                    encima ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)] ring-2 ring-[var(--accion)]" : "bg-muted/60 ring-1 ring-border")}>
                <div className="flex flex-col items-center gap-2 px-3 text-center">
                    {celda.claveFaltante && <span>El canal de esta casilla ya no está</span>}
                    {alElegirVacia && (
                        <button type="button" onClick={alElegirVacia} className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--accion)] px-4 text-[13px] font-semibold text-white">
                            <Plus size={16} /> Elegir cámara
                        </button>
                    )}
                    {alElegirVacia && <span className="text-[11.5px] text-muted-foreground">o arrastrá una acá</span>}
                </div>
            </div>
        );
    }
    const caido = c.online === false;
    const m = alerta ? metaDe(alerta.tipo) : null;
    const captura = alerta?.verif?.analisis && alerta.foto ? alerta : null;
    /** El mouse está sobre la hora del evento: se ve su foto sobre el canal, sin abrirlo. */
    const [sobreEvento, setSobreEvento] = useState(false);
    const fotoEvento = sobreEvento ? alerta || c.ultima : null;
    const ult = !alerta && c.ultima ? metaDe(c.ultima.tipo) : null;
    const foto = fotoDe(c, grande ? 960 : 640);
    const r = MODO_ROTULO[modo];
    const okDestello = destello ? destello.decision === "GRANT" && !destello.listaNegra : null;
    return (
        <motion.div role="button" tabIndex={0} layout="position" onClick={alTocar} onKeyDown={(e) => { if (e.key === "Enter") alTocar(); }} transition={SUAVE}
            onContextMenu={alMenu ? (e) => { e.preventDefault(); alMenu(e.clientX, e.clientY); } : undefined} aria-label={`Abrir ${c.nombre}`} style={libre ? undefined : estiloCasilla(celda.casilla)}
            className={cn("group relative rounded-[10px] overflow-hidden bg-neutral-200 dark:bg-neutral-950 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accion-en-oscuro)]", libre ? "aspect-video w-full" : "min-h-0", tocable,
                alerta ? "ring-4 ring-[var(--mal)]" : destello ? (okDestello ? "ring-4 ring-[var(--bien)]" : "ring-4 ring-[var(--mal)]") : "ring-1 ring-white/10")}>
            {caido ? (
                <span className="absolute inset-0 grid place-items-center text-white/45">
                    <span className="flex flex-col items-center gap-2"><VideoOff size={grande ? 36 : 26} /><span className="text-[13px] font-semibold">Sin señal en el NVR</span></span>
                </span>
            ) : dormida ? null : (modo === "foto" || (modo === "directo" && senal?.estado === "sin")) ? (<>
                {foto ? <Foto src={foto} ms={FOTO_MS} className="absolute inset-0 w-full h-full object-cover" /> : null}
                {modo === "directo" && <span className="absolute left-2 bottom-2 z-[5] rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-amber-300">La cámara no envía video</span>}
            </>) : (<>
                {modo === "directo" && !vivoListo && foto && <Foto src={foto} ms={FOTO_MS} className="absolute inset-0 w-full h-full object-cover" />}
                {modo === "directo" && senal?.estado === "debil" && <span title={`Llegan ${senal.kbps} kbps desde la cámara: pocos cuadros por segundo. Es la cámara o su enlace al NVR.`} className="absolute left-2 bottom-2 z-[5] rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-amber-300">Señal débil en origen</span>}
                <Vivo src={vivoDe(c.stream, modo === "convertido", hls)}
                    alResultado={(ok) => { setVivoListo(ok); alResultado(c, modo, ok); }} alMedir={(w, h) => { if (w && h) setAspecto(w / h); }}
                    className={cn("absolute inset-0 w-full h-full object-cover", modo === "directo" && !vivoListo && "opacity-0")} />
            </>)}
            {c.geom && !caido && <Geometria geom={c.geom} alerta={!!alerta} ajuste="cover" />}
            {lista && !caido && !dormida && <CapaAlertaLista stream={c.stream} a={lista} grande={grande} />}
            {captura && <CapturaConSiluetas key={captura.id} a={captura} geom={c.geom} ancho={grande ? 960 : 640} />}
            <AnimatePresence>{fotoEvento && <FotoDelEvento key={fotoEvento.id} a={fotoEvento} geom={c.geom} ancho={grande ? 960 : 640} />}</AnimatePresence>
            {/* Editando el seguimiento: la baldosa entera se arrastra (lleva su canal) y recibe a las
                otras; donde se suelta, queda el ícono. Es una capa encima y no el motion.div, porque
                framer-motion se queda con onDragStart para su propio gesto. */}
            {editandoSeg && (
                <div draggable className={cn("absolute inset-0 z-[14] cursor-grab active:cursor-grabbing transition-colors", encima && "bg-[color-mix(in_oklab,var(--accion-en-oscuro)_22%,transparent)] ring-4 ring-inset ring-[var(--accion-en-oscuro)]")}
                    onClick={(e) => e.stopPropagation()}
                    onDragStart={(e) => { e.dataTransfer.setData(TIPO_ARRASTRE, c.clave); e.dataTransfer.effectAllowed = "link"; }}
                    onDragOver={(e) => { if (e.dataTransfer.types.includes(TIPO_ARRASTRE)) { e.preventDefault(); e.dataTransfer.dropEffect = "link"; if (!encima) setEncima(true); } }}
                    onDragLeave={() => setEncima(false)}
                    onDrop={(e) => {
                        e.preventDefault(); setEncima(false);
                        const origen = e.dataTransfer.getData(TIPO_ARRASTRE); if (!origen || origen === c.clave) return;
                        const b = e.currentTarget.getBoundingClientRect();
                        const p = aCuadro(cuadroCover(b.width, b.height, aspecto), e.clientX - b.left, e.clientY - b.top);
                        alSoltarCanal?.(origen, p.x, p.y);
                    }} />
            )}
            {!caido && (enlaces.length > 0 || editandoSeg) && (
                <EnlacesBaldosa enlaces={enlaces} aspecto={aspecto} editando={editandoSeg} chica={!grande && !libre}
                    alSeguir={(d) => alSeguir?.(d)}
                    alMover={(i, x, y) => alCambiarEnlaces?.(enlaces.map((e, j) => (j === i ? { ...e.link, x, y } : e.link)))}
                    alQuitar={(i) => alCambiarEnlaces?.(enlaces.filter((_, j) => j !== i).map((e) => e.link))} />
            )}
            <PasoVisionCanal paso={pasoVision} nombre={c.nombre} foto={foto} alCerrar={alCerrarPaso} />

            <div className="absolute top-0 inset-x-0 px-3 pt-2 pb-6 bg-gradient-to-b from-black/75 to-transparent flex items-start gap-2">
                <div className="min-w-0 flex-1">
                    <div className={cn("font-bold text-white leading-tight truncate", grande ? "text-[18px]" : "text-[14px]")}>{c.nombre}</div>
                    <div className="text-[11.5px] text-white/65 inline-flex items-center gap-1 truncate max-w-full">{c.nvr && <Server size={10} />} {ubicacion(c)}</div>
                </div>
                {/* OmniVision la analiza: queda a la vista siempre, no sólo al pasar el mouse. */}
                {c.vision?.analiza && (
                    <span title={`OmniVision analiza esta cámara${c.vision.porSeg != null ? ` · ${c.vision.porSeg.toLocaleString("es-UY", { maximumFractionDigits: 2 })} análisis por segundo` : ""}`}
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-full bg-[color-mix(in_oklab,var(--accion-en-oscuro)_30%,rgba(0,0,0,0.55))] text-white text-[11px] font-semibold shrink-0">
                        <ScanEye size={13} /> Omni
                        {/* Recién agregada: el motor la toma en su próxima vuelta y la medición tarda. */}
                        {!(c.vision.porSeg && c.vision.porSeg > 0) && <span className="w-1.5 h-1.5 rounded-full bg-[var(--accion-en-oscuro)] animate-pulse" aria-label="arrancando" />}
                    </span>
                )}
                {c.funcion && (
                    <span title={c.funcion === "lpr" ? "Lee matrículas" : "Vigila una línea o una zona"} className="grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white/80 shrink-0">
                        {c.funcion === "lpr" ? <Car size={14} /> : <ShieldAlert size={14} />}
                    </span>
                )}
            </div>
            {/* Los controles de la baldosa: aparecen al pasar el mouse, como los de la ficha. Con el
                dedo no hay «pasar»: tocar la baldosa abre la ficha, que los tiene todos. */}
            {/* 11/12 (Mauricio): abajo al centro, UNA sola barra. Arriba a la derecha tapaba lo que el canal dice de
                sí (OmniVision, si vigila una línea o una zona), que ahora queda siempre a la vista. Sube apenas
                al aparecer; va por encima de la fila de la hora del evento. */}
            <div className={cn("absolute bottom-10 left-1/2 -translate-x-1/2 z-[8] hidden [@media(hover:hover)]:flex items-center gap-0.5 rounded-full visor-panel p-0.5 opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-[opacity,transform] duration-200 ease-out", editandoSeg && "[@media(hover:hover)]:hidden")}>
                <AccionBaldosa titulo="Abrir a pantalla completa" onClick={alTocar}><Maximize2 size={15} /></AccionBaldosa>
                {alGrabacion && <AccionBaldosa titulo="Ver la grabación" onClick={alGrabacion}><History size={15} /></AccionBaldosa>}
                {conAltavoz && <BotonDisuadir compacto="baldosa" camaraId={c?.equipoId} />}
                {foto && <AccionBaldosa titulo="Abrir la foto de ahora en una pestaña" href={foto.replace(/[?&]w=\d+/, "")}><Camera size={15} /></AccionBaldosa>}
                {alVentana && <AccionBaldosa titulo="Abrir este canal solo en otra ventana (para otro monitor)" onClick={alVentana}><AppWindow size={15} /></AccionBaldosa>}
                {alVision && (
                    <AccionBaldosa titulo={c.vision?.analiza ? `Retirar de OmniVision${c.vision.porSeg != null ? ` (usa ${c.vision.porSeg.toLocaleString("es-UY", { maximumFractionDigits: 2 })} análisis/s)` : ""}` : "Analizar con OmniVision: siluetas, búsqueda, reglas y verificación"} onClick={alVision} activo={c.vision?.analiza}>
                        {ocupadoVision ? <Loader2 size={15} className="animate-spin" /> : <ScanEye size={15} />}
                    </AccionBaldosa>
                )}
            </div>

            <div className="absolute bottom-2 left-2 right-2 flex items-end gap-2">
                <div className="min-w-0 flex-1 flex flex-col items-start gap-1">
                    {alerta && m && (
                        <span onPointerEnter={() => setSobreEvento(true)} onPointerLeave={() => setSobreEvento(false)} className="relative z-[7] inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-bold pleno-mal max-w-full truncate"><m.Icon size={13} /> {m.label} · <span className="tabular-nums">{horaCorta(alerta.ts)}</span></span>
                    )}
                    {ult && c.ultima && (
                        <span onPointerEnter={() => setSobreEvento(true)} onPointerLeave={() => setSobreEvento(false)} className="relative z-[7] inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-semibold bg-black/60 text-white/75 max-w-full truncate"><ult.Icon size={12} /> {ult.label} · {hace(c.ultima.ts)}</span>
                    )}
                    {lecturas.slice(0, grande ? CHAPAS_GRANDE : CHAPAS_CHICA).map((l) => <ChapaMini key={l.id} l={l} nueva={destello?.id === l.id} />)}
                </div>
                {!caido && (
                    <span title={`${codec ? `Códec de origen: ${codec}. ` : ""}${r.titulo}`} className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold shrink-0 backdrop-blur-sm">
                        {codec && <span className="text-white/85 tabular-nums">{codec}</span>}
                        {codec && <span className="h-0.5 w-0.5 rounded-full bg-white/35" />}
                        <span className={cn("inline-flex items-center gap-1", r.tono)}>{r.Ic ? <r.Ic size={11} /> : <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />} {r.t}</span>
                    </span>
                )}
            </div>
        </motion.div>
    );
}

/** El veredicto de OmniVision que confirma una detección (hay alguien en la captura). */
const VEREDICTO_CONFIRMADO = "PRESENTE";

export function VistaCamaras() {
    const { latir, setTitulo, setFondo, pantalla, embebido } = useMarco();
    usarReloj(5000);
    const { datos, error, recargar } = usarDatos<Datos>("/api/monitor/camaras", INTERVALO_MS, latir);

    // Lo que sabe este navegador y cómo quiere ver esta ventana. null = primer render (servidor).
    const [h265, setH265] = useState<boolean | null>(null);
    const [prefs, setPrefsState] = useState<Prefs | null>(null);
    const [canalSolo, setCanalSolo] = useState<string | null>(null);
    /** El cliente que manda la consola de intrusión a esta ventana (?sigue=intrusion). No se guarda en las preferencias. */
    const [sigueCliente, setSigueCliente] = useState<string | null>(null);
    /** La cámara del evento que se verifica en la consola: va primera (la grande) en el mosaico de su cliente. */
    const [sigueCamara, setSigueCamara] = useState<string | null>(null);
    const [dispAMano, setDispAMano] = useState<{ cliente: string; clave: string } | null>(null);
    const [hls, setHls] = useState(false);
    useEffect(() => { setH265(reproduceH265()); setHls(usaHls()); const l = leerPrefs(); setPrefsState(l.prefs); setCanalSolo(l.canalSolo); }, []);
    /*
     * El segundo monitor de la consola de intrusión (11/12, Mauricio: «en un monitor la bandeja de
     * intrusión y en el otro el módulo CCTV para video verificar»). Abierta con ?sigue=intrusion, esta
     * ventana muestra sola, en grande y en vivo, la cámara del evento que está elegido en la consola:
     * la consola lo avisa por un canal entre pestañas del mismo navegador (BroadcastChannel). Al abrir
     * pide el foco actual, así no arranca vacía. No guarda nada: es el estado de esta ventana.
     */
    useEffect(() => {
        let sigue = false;
        try { sigue = new URLSearchParams(window.location.search).get("sigue") === "intrusion"; } catch { }
        if (!sigue) return;
        let canal: BroadcastChannel | null = null;
        try {
            canal = new BroadcastChannel("oa-intrusion-foco");
            canal.onmessage = (ev) => {
                const id = ev.data?.deviceId, cl = ev.data?.clienteId;
                // Con un cliente elegido en la consola, acá van las cámaras de ESE cliente (el mosaico); sin
                // cliente, la cámara del evento sola y en grande.
                if (typeof cl === "string" && /^cl_[\w-]{4,40}$/.test(cl)) { setSigueCliente(cl); setSigueCamara(typeof id === "string" ? id : null); setCanalSolo(null); setPagina(0); }
                else if (ev.data && "clienteId" in ev.data) { setSigueCliente(null); setSigueCamara(typeof id === "string" && /^[\w-]{6,60}$/.test(id) ? id : null); }
            };
            canal.postMessage({ pide: true });
        } catch { /* sin BroadcastChannel: queda como una pared común */ }
        return () => { try { canal?.close(); } catch { } };
    }, []);

    // El códec de origen de cada stream (de go2rtc), para que cada baldosa diga qué trae la cámara.
    // El modo GPU/CPU lo decide este navegador; el códec no se puede saber del lado del cliente.
    const [codecs, setCodecs] = useState<Record<string, string | null>>({});
    const [senales, setSenales] = useState<Record<string, { estado: "ok" | "debil" | "sin"; kbps: number }>>({});
    // Hasta saber la señal de cada cámara no se abre ningún video: así una cámara que no manda nada
    // no alcanza a pedir su video (500 de go2rtc) en los primeros segundos de la pared.
    const [senalLista, setSenalLista] = useState(false);
    useEffect(() => {
        let vivo = true;
        const cargar = () => fetch("/api/monitor/camaras/codecs", { cache: "no-store" }).then((r) => r.ok ? r.json() : {}).then((j) => { if (!vivo) return; const { _senal, ...c } = (j || {}) as any; setCodecs(c); setSenales(_senal || {}); setSenalLista(true); }).catch(() => { });
        cargar();
        const iv = setInterval(cargar, INTERVALO_MS);
        return () => { vivo = false; clearInterval(iv); };
    }, []);
    // Celular: menos de 768 px de ancho. La pared pasa a ser una lista con un menú abajo.
    const [movil, setMovil] = useState(false);
    useEffect(() => {
        try { const mq = window.matchMedia("(max-width: 767px)"); const leer = () => setMovil(mq.matches); leer(); mq.addEventListener?.("change", leer); return () => mq.removeEventListener?.("change", leer); } catch { }
    }, []);
    // Qué baldosas de la lista del celular están a la vista: sólo esas abren video.
    const [aLaVista, setALaVista] = useState<Set<string>>(new Set());
    const observador = useMemo(() => (typeof window === "undefined" || !("IntersectionObserver" in window)) ? null : new IntersectionObserver((entradas) => {
        setALaVista((prev) => {
            const n = new Set(prev);
            for (const e of entradas) { const k = (e.target as HTMLElement).dataset.clave; if (!k) continue; if (e.isIntersecting) n.add(k); else n.delete(k); }
            return n;
        });
    }, { rootMargin: "120px 0px" }), []);
    useEffect(() => () => observador?.disconnect(), [observador]);
    const observar = useCallback((el: HTMLElement | null) => { if (el && observador) observador.observe(el); }, [observador]);
    const setPrefs = useCallback((cambio: Partial<Prefs>) => setPrefsState((p) => {
        const n = { ...(p || PREFS_INICIALES), ...cambio };
        try { localStorage.setItem(clavePrefs(PREFS_BASE), JSON.stringify(n)); } catch { }
        return n;
    }), []);

    // Cuántos vivos arrancaron y cuántos no, por canal y modo: la prueba de verdad.
    const [resultados, setResultados] = useState<Record<string, boolean>>({});
    /**
     * Los vivos que fallaron: cuándo, cuántas veces seguidas y con qué azar (de eso sale cuándo se
     * prueba de nuevo: lib/vivo-reintento). `probando` = ya se lo está probando otra vez; la cuenta
     * de veces se conserva hasta que arranque, para que la espera crezca.
     */
    const fallos = useRef<Map<string, { desde: number; veces: number; azar: number; probando: boolean }>>(new Map());
    /** Si ahora mismo es un corte general (se calcula más abajo, con lo que hay en pantalla). */
    const corteGeneralRef = useRef(false);
    const alResultado = useCallback((c: Canal, modo: Modo, ok: boolean) => {
        const k = `${c.clave}|${modo}`;
        if (ok) {
            fallos.current.delete(k);
            // Arrancó una en medio de un corte general: volvió el video. Las demás no esperan su turno
            // (que tras un corte largo ya era de minutos): se prueban en la próxima revisión.
            if (corteGeneralRef.current) for (const f of fallos.current.values()) if (!f.probando) { f.veces = 1; f.desde = 0; }
        } else {
            const veces = (fallos.current.get(k)?.veces || 0) + 1;
            fallos.current.set(k, { desde: Date.now(), veces, azar: Math.random(), probando: false });
        }
        setResultados((r) => (r[k] === ok ? r : { ...r, [k]: ok }));
    }, []);
    // Un vivo que no arrancó una vez no queda en foto hasta el próximo F5 (12/11: la pared tiene que
    // aguantar 24 horas). Cumplida su espera se olvida el fallo y la baldosa vuelve a intentar en vivo.
    useEffect(() => {
        const iv = setInterval(() => {
            const ahora = Date.now();
            const vencidos = [...fallos.current].filter(([, f]) => !f.probando && ahora > proximoIntento(f, corteGeneralRef.current)).map(([k]) => k);
            if (!vencidos.length) return;
            for (const k of vencidos) fallos.current.get(k)!.probando = true;
            setResultados((r) => { const n = { ...r }; for (const k of vencidos) delete n[k]; return n; });
        }, REVISAR_FALLOS_MS);
        return () => clearInterval(iv);
    }, []);
    /** Probar ya todos los vivos que fallaron (el botón del aviso de corte general): lo que antes se hacía recargando la página. */
    const reintentarVivos = useCallback(() => {
        fallos.current.clear();
        setResultados((r) => Object.fromEntries(Object.entries(r).filter(([, ok]) => ok)));
    }, []);

    // Lo que llega por el socket, sin esperar la próxima vuelta.
    const [alertasVivas, setAlertasVivas] = useState<Record<string, Alerta>>({});
    const [lecturasVivas, setLecturasVivas] = useState<Record<string, Lectura[]>>({});
    const [destellos, setDestellos] = useState<Record<string, Lectura>>({});
    useTiempoReal("general_detection", (d: any) => {
        if (!d?.id || !d.deviceId || d.type === "MOTION") return;
        setAlertasVivas((p) => ({ ...p, [d.deviceId]: { id: d.id, tipo: d.type, ts: d.timestamp || new Date().toISOString() } }));
        latir();
        // Si quien avisó es un NVR (canal sin mapear), el canal lo resuelve la consulta.
        setTimeout(recargar, 1500);
    });
    // OmniVision terminó de mirar una captura: la consulta trae sus siluetas para la baldosa.
    useTiempoReal("detection_verified", () => { recargar(); });
    useTiempoReal("access_event", (e: any) => {
        const dev = e?.deviceId || e?.device?.id;
        if (!e?.id || !dev) return;
        const l: Lectura = { id: e.id, ts: e.timestamp || new Date().toISOString(), plate: (e.plateDetected || e.plateNumber || "").toUpperCase() || null, decision: e.decision || "DENY", sentido: e.direction || "ENTRY", listaNegra: /lista negra/i.test(e.details || ""), foto: e.snapshotPath || e.imagePath || null };
        setLecturasVivas((p) => ({ ...p, [dev]: [l, ...(p[dev] || []).filter((x) => x.id !== l.id)].slice(0, CHAPAS_GRANDE * 2) }));
        setDestellos((p) => ({ ...p, [dev]: l }));
        setTimeout(() => setDestellos((p) => { if (p[dev]?.id !== l.id) return p; const n = { ...p }; delete n[dev]; return n; }), DESTELLO_MS);
        latir();
    });
    const ventana = datos?.ventanaAlertaMs || 120_000;
    const alertaDe = useCallback((c: Canal): Alerta | null => {
        // La del socket no trae captura ni análisis: si es la misma detección, vale la de la consulta.
        const viva = c.equipoId && alertasVivas[c.equipoId]?.id !== c.alerta?.id ? alertasVivas[c.equipoId] : undefined;
        const a = [c.alerta, viva].filter(Boolean).sort((x, y) => +new Date(y!.ts) - +new Date(x!.ts))[0] || null;
        return a && Date.now() - +new Date(a.ts) < ventana ? a : null;
    }, [alertasVivas, ventana]);
    const lecturasDe = useCallback((c: Canal): Lectura[] => {
        if (c.funcion !== "lpr" && !(c.equipoId && lecturasVivas[c.equipoId])) return [];
        const vivas = c.equipoId ? lecturasVivas[c.equipoId] || [] : [];
        const ids = new Set(vivas.map((x) => x.id));
        return [...vivas, ...c.lecturas.filter((x) => !ids.has(x.id))];
    }, [lecturasVivas]);

    const todos = datos?.canales || [];
    // Lista negra en un canal: cuál se resalta, y el menú del canal (clic derecho).
    const { porEquipo: listas, quitar: quitarLista } = useAlertasDeLista(datos?.listaALaVista, todos);
    const [menuCanal, setMenuCanal] = useState<{ x: number; y: number; clave: string } | null>(null);
    const [consultaMin, setConsultaMin] = useState<string | null>(null);
    /** «Seguirlo»: la matrícula cuyo seguimiento está abierto (components/seguimiento). */
    const [siguiendo, setSiguiendo] = useState<string | null>(null);
    // Los clips de «Grabar»: los arma el servidor y quedan en la bandeja de quien los pidió (una pantalla de pared no graba).
    const grabados = useClipsGrabados(!pantalla);
    /** Por qué está abierto el seguimiento cuando nadie lo pidió (ver «se abre solo», más abajo). */
    const [siguiendoPorque, setSiguiendoPorque] = useState<string | null>(null);
    /** Retirar de la lista negra desde el vivo: se confirma en un cajón (ahí no hay segundo clic como en el menú del cuadro). */
    const [retirando, setRetirando] = useState<{ plate: string; l: AlertaLista | null; canal: string } | null>(null);
    const seguirChapa = useCallback((plate: string) => { setSiguiendoPorque(null); setSiguiendo(plate); }, []);
    /*
     * Las decisiones sobre una alerta de lista, en un solo lugar: las usan el menú del cuadro y el
     * menú del vehículo en el vivo (14/11). Devuelven null si salió bien, o qué pasó.
     * `desde` es dónde se decidió («la pared de cámaras (LPR Entrada)»): va a la bitácora.
     */
    /** Desactivar. Ya aceptada como real: se apaga la alarma activa. Si no, se da por atendida sin veredicto. */
    const desactivarLista = useCallback(async (l: AlertaLista, desde: string): Promise<string | null> => {
        const ok = l.real
            ? !!(await fetch("/api/avisos/activas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: l.clave }) }).catch(() => null))?.ok
            : await gestionarAlarma(l.clave, { nota: `Desactivada desde ${desde}` });
        if (!ok) return l.real ? "No se pudo desactivar la alarma." : NO_SE_GUARDO;
        quitarLista(l.clave);
        return null;
    }, [quitarLista]);
    /** Retirar la chapa de la lista negra (pide el permiso «vigilancia»: sin él la acción no llega a correr y la llamada falla). */
    const retirarLista = useCallback(async (plate: string, l: AlertaLista | null, desde: string): Promise<string | null> => {
        if (!plate) return "Todavía no se le leyó la matrícula.";
        const r = await retirarDeListaNegra(plate, desde).catch(() => ({ ok: false, error: "No se pudo retirar: tu rol no tiene permiso sobre las listas, o se cortó la conexión.", por: undefined as string | undefined }));
        if (!r.ok) return r.error || "No se pudo retirar de la lista negra.";
        if (l) { await gestionarAlarma(l.clave, { nota: `Retirada de la lista negra por ${r.por || "el operador"}` }); quitarLista(l.clave); }
        return null;
    }, [quitarLista]);
    /*
     * «Seguirlo» se abre solo cuando aparece una REQUERIDA (13/11, Nico: «un seguimiento más
     * cercano sobre esa detección»; 14/11: lo que faltaba de la v1). Con una chapa confirmada por
     * el Ministerio no se espera a que el guardia busque el menú: el cajón dice dónde está, desde
     * cuándo y por dónde pasó, y de ahí se abre la cámara o la llegada.
     *
     * Con medida:
     *   - sólo las que llegan con la pantalla abierta (`enVivo`): al entrar a la pared no salta un
     *     cajón por cada alerta que ya estaba pendiente — esas ya resaltan su cuadro;
     *   - una vez por alerta: cerrado, no vuelve a abrirse por la misma;
     *   - no pisa un seguimiento que ya está abierto, ni se abre en una pantalla de pared sin
     *     operador (nadie lo cerraría).
     */
    const yaAbiertas = useRef<Set<string>>(new Set());
    useEffect(() => {
        if (pantalla) return;
        for (const [dev, l] of Object.entries(listas)) {
            if (!l.requerida || !l.enVivo || !l.plate || yaAbiertas.current.has(l.clave)) continue;
            yaAbiertas.current.add(l.clave);
            if (siguiendo) continue;
            const canal = todos.find((k) => k.equipoId === dev)?.nombre;
            setSiguiendoPorque(`Se abrió solo: ${canal ? `${canal} acaba de leerla` : "acaba de leerse"} y está requerida.`);
            setSiguiendo(l.plate);
            break;
        }
    }, [listas]); // eslint-disable-line react-hooks/exhaustive-deps
    const ministerioOn = useFuncion("LPR_MIN_INTERIOR") === true;
    const porClave = useMemo(() => new Map(todos.map((c) => [c.clave, c])), [todos]);
    const nvrs = useMemo(() => [...new Set(todos.map(grupoDe))], [todos]);
    const guardada = !sigueCliente && prefs && prefs.vista !== AUTO ? datos?.vistas.find((v) => v.id === prefs.vista) || null : null;
    const modoVista: "solo" | "guardada" | "auto" = canalSolo ? "solo" : guardada ? "guardada" : "auto";
    /*
     * Siguiendo a la consola (11/12, Mauricio: «el segundo monitor queda en loop»): la grilla es del
     * tamaño de las cámaras de ESE cliente, no la de 16 con casillas vacías.
     */
    /*
     * Una cámara sin cliente: va sola, a pantalla completa. Su casilla se busca por el equipo, no se arma
     * la clave a mano (11/12: un canal de grabador no se llama «dev:<id>», y la ventana mostraba «El canal
     * de esta casilla ya no está» en vez del video).
     */
    useEffect(() => {
        if (sigueCliente || !sigueCamara) return;
        const c = todos.find((x) => x.stream === `lpr_${sigueCamara}` || x.equipoId === sigueCamara || x.clave === `dev:${sigueCamara}`);
        if (c) setCanalSolo(c.clave);
    }, [sigueCliente, sigueCamara, todos]);
    const delClienteSeguido = useMemo(() => (sigueCliente ? todos.filter((c) => c.clienteId === sigueCliente).length : 0), [todos, sigueCliente]);
    /*
     * Siguiendo a un cliente la grilla se arma sola según cuántas cámaras tiene… salvo que el operador
     * elija otra (11/12, Mauricio: «no anda cambiar la grilla en el segundo monitor»: la automática
     * pisaba siempre lo que se elegía en el menú). Lo elegido vale para ESE cliente; con el evento de
     * otro cliente la grilla vuelve a armarse sola.
     */
    const elegidaAMano = dispAMano && dispAMano.cliente === sigueCliente ? dispAMano.clave : null;
    const disp = modoVista === "auto" && delClienteSeguido > 0 ? (elegidaAMano ? disposicionDe(elegidaAMano) : disposicionPara(delClienteSeguido)) : disposicionDe(modoVista === "solo" ? "1" : guardada ? guardada.disposicion : prefs?.disposicion);
    /*
     * Uno o VARIOS grabadores a la vez (4/12, Nico, sobre el filtro de NVR: «permití selección múltiple»).
     * Van en el mismo ajuste de siempre (`nvr`), uno por renglón: una ventana que tenía guardado un solo
     * grabador sigue mostrando ese. `filtro` es cómo se dice: «todos», los nombres, o cuántos son.
     */
    const nvrsElegidos = useMemo(() => (prefs?.nvr && prefs.nvr !== "todos" ? prefs.nvr.split("\n").filter((n) => nvrs.includes(n)) : []), [prefs?.nvr, nvrs]);
    const filtro = nvrsElegidos.length === 0 ? "todos" : nvrsElegidos.length <= 2 ? nvrsElegidos.join(" + ") : `${nvrsElegidos.length} grabadores`;
    /*
     * Por área de Dispositivos (21/10, Nico: «filtrar las cámaras por áreas también acá»). Un área
     * incluye las de adentro; un canal sin equipo cuenta en el área de su NVR. Se combina con el NVR.
     */
    /* Por cliente (7/12, Mauricio: «debe tener un filtro de clientes también»): el de la cámara o el de su grabador. */
    const clientes = datos?.clientes || [];
    const clientePedido = sigueCliente || prefs?.cliente;
    const clienteSel = clientePedido && clientes.some((c) => c.id === clientePedido) ? clientePedido : "todos";
    const areas = datos?.areas || [];
    const areaSel = prefs?.area && (prefs.area === "todas" || prefs.area === SIN_AREA || areas.some((a) => a.id === prefs.area)) ? prefs.area : "todas";
    const bajoArea = useMemo(() => {
        const m = new Map<string, Set<string>>();
        for (const a of areas) { const set = new Set([a.id]); let cambio = true; while (cambio) { cambio = false; for (const b of areas) if (b.padre && set.has(b.padre) && !set.has(b.id)) { set.add(b.id); cambio = true; } } m.set(a.id, set); }
        return m;
    }, [areas]);
    const enArea = useCallback((c: Canal, area: string) => area === "todas" ? true : area === SIN_AREA ? !c.areaId || !bajoArea.has(c.areaId) : !!c.areaId && !!bajoArea.get(area)?.has(c.areaId), [bajoArea]);
    const tipoSel: TipoCanal = prefs?.tipo === "lpr" || prefs?.tipo === "intrusion" ? prefs.tipo : "todos";
    const deTipo = useCallback((c: Canal, t: TipoCanal) => t === "todos" || c.funcion === t, []);
    const nombreArea = [areaSel === "todas" ? null : areaSel === SIN_AREA ? "Sin área" : areas.find((a) => a.id === areaSel)?.nombre || null,
        tipoSel === "lpr" ? "LPR" : tipoSel === "intrusion" ? "Intrusión" : null].filter(Boolean).join(" · ") || null;

    // Automática: las que detectan van primero (a la casilla grande, si hay); el resto en el orden del NVR.
    const ordenados = useMemo(() => {
        const base = todos.filter((c) => (nvrsElegidos.length === 0 || nvrsElegidos.includes(grupoDe(c))) && (clienteSel === "todos" || c.clienteId === clienteSel) && enArea(c, areaSel) && deTipo(c, tipoSel));
        // Las elegidas a mano para una casilla vacía (ver CajonCanales) van además de las del filtro.
        const ya = new Set(base.map((c) => c.clave));
        const f = [...base, ...(prefs?.extras || []).map((k) => todos.find((c) => c.clave === k)).filter((c): c is Canal => !!c && !ya.has(c.clave))];
        /*
         * Siguiendo a la consola, las cámaras NO se reordenan con cada evento (11/12): con dos cámaras de un
         * cliente disparando por turnos, cambiaban de casilla cada vez y los dos videos volvían a abrir —el
         * «loop»—. Quedan en el orden del grabador, con la del evento que se está verificando primera, en la grande.
         */
        if (sigueCliente) {
            const base2 = todos.filter((c) => c.clienteId === sigueCliente);
            const i = sigueCamara ? base2.findIndex((c) => c.clave === `dev:${sigueCamara}` || c.stream === `lpr_${sigueCamara}`) : -1;
            return i > 0 ? [base2[i], ...base2.slice(0, i), ...base2.slice(i + 1)] : base2;
        }
        const con = f.filter((c) => alertaDe(c)).sort((a, b) => +new Date(alertaDe(b)!.ts) - +new Date(alertaDe(a)!.ts));
        return [...con, ...f.filter((c) => !alertaDe(c))];
    }, [todos, nvrsElegidos, clienteSel, alertaDe, enArea, areaSel, deTipo, tipoSel, prefs?.extras, sigueCliente, sigueCamara]);
    const enVista = useMemo(() => new Set((modoVista === "guardada" && guardada ? guardada.canales.filter(Boolean) as string[] : ordenados.map((c) => c.clave))), [modoVista, guardada, ordenados]);
    const porPagina = disp.casillas.length;
    const paginas = modoVista === "auto" ? Math.max(1, Math.ceil(ordenados.length / porPagina)) : 1;
    const [pagina, setPagina] = useState(0);
    // Hacia dónde se pasó de página (1 adelante, −1 atrás): la grilla entra desde ese lado (13/12, Mauricio:
    // «mejorá la transición entre grillas cuando vamos para adelante y para atrás»).
    const [dirPag, setDirPag] = useState(1);
    const hayAlerta = ordenados.some((c) => alertaDe(c));
    const pausada = !!prefs?.pausa;
    /** Editando el seguimiento visual (arrastrar cámaras unas sobre otras): la página no pasa sola. */
    const [editandoSeg, setEditandoSeg] = useState(false);
    /** «Buscar parecidos» abierto (y desde qué canal): mientras tanto la página no pasa sola. Ver más abajo. */
    // `clase` y `caja`: abierto desde el menú de un objeto tocado en el vivo (ya se sabe qué es y dónde está).
    const [buscar, setBuscar] = useState<{ canal: Canal | null; clase?: ClaseBusqueda; caja?: number[] } | null>(null);
    // La ficha a pantalla completa, por clave (así se actualiza con cada vuelta de datos).
    const [abiertaClave, setAbiertaClave] = useState<string | null>(null);
    useEffect(() => { if (hayAlerta) setPagina(0); }, [hayAlerta]);
    // Mismo criterio de fondo que las demás paredes (lib/monitor/fondos): una detección en pantalla es
    // ámbar (hay que mirarla); si OmniVision confirmó que hay alguien, roja (hay que atenderla).
    const tonoPared: TonoFondo | null = !hayAlerta ? null
        : ordenados.some((c) => alertaDe(c)?.verif?.veredicto === VEREDICTO_CONFIRMADO) ? "mal" : "aviso";
    useEffect(() => { setFondo(fondoDe(tonoPared)); }, [tonoPared, setFondo]);
    useEffect(() => () => setFondo(null), [setFondo]);
    // Con una ficha abierta la página tampoco pasa sola (13/11): la pared seguía rotando DEBAJO de la
    // ficha —cada vuelta, una docena de vivos nuevos que nadie ve— y al cerrar se volvía a otra
    // página, con todas las baldosas recién abiertas. La ficha se cierra sola a los 3 min sin tocar.
    useEffect(() => {
        if (modoVista !== "auto" || paginas <= 1 || pausada || hayAlerta || editandoSeg || buscar || abiertaClave) return;
        const iv = setInterval(() => { setDirPag(1); setPagina((p) => (p + 1) % paginas); }, (prefs?.pagSeg || 20) * 1000);
        return () => clearInterval(iv);
    }, [modoVista, paginas, pausada, hayAlerta, prefs?.pagSeg, editandoSeg, buscar, abiertaClave]);
    const pag = Math.min(pagina, paginas - 1);

    const celdas: Celda[] = useMemo(() => {
        if (modoVista === "solo") return [{ casilla: disp.casillas[0], canal: porClave.get(canalSolo!) || null, claveFaltante: canalSolo }];
        if (modoVista === "guardada") return disp.casillas.map((casilla, i) => { const k = guardada!.canales[i]; return { casilla, canal: k ? porClave.get(k) || null : null, claveFaltante: k }; });
        const lista = ordenados.slice(pag * porPagina, pag * porPagina + porPagina);
        return disp.casillas.map((casilla, i) => ({ casilla, canal: lista[i] || null }));
    }, [modoVista, disp, porClave, canalSolo, guardada, ordenados, pag, porPagina]);
    // En el celular no hay casillas ni páginas: la lista entera de la vista, y sólo se mira lo visible.
    const lista: Canal[] = useMemo(() => modoVista === "solo" ? celdas.map((x) => x.canal).filter(Boolean) as Canal[]
        : modoVista === "guardada" ? (guardada!.canales.map((k) => (k ? porClave.get(k) : null)).filter(Boolean) as Canal[]) : ordenados, [modoVista, celdas, guardada, porClave, ordenados]);
    const enPantalla = movil ? lista : celdas.map((x) => x.canal).filter(Boolean) as Canal[];

    useEffect(() => {
        setTitulo(modoVista === "solo" ? (porClave.get(canalSolo!)?.nombre || "Cámara") : guardada ? `Cámaras · ${guardada.nombre}` : "Cámaras");
    }, [setTitulo, modoVista, guardada, canalSolo, porClave]);

    // Qué es cada baldosa: directo si el navegador puede (y ese canal no falló); si no, las
    // primeras MAX_CONVERTIDOS van convertidas —las grandes primero— y el resto es foto.
    const modos = useMemo(() => {
        const m = new Map<string, Modo>();
        let convertidos = 0;
        const orden = movil ? lista.filter((c) => aLaVista.has(c.clave)) : [...celdas].filter((x) => x.canal).sort((a, b) => b.casilla.w - a.casilla.w).map((x) => x.canal!);
        for (const c of orden) {
            // Con un navegador que reproduce H.265 la baldosa va SIEMPRE directa (GPU de este equipo):
            // si tarda o se corta se reintenta, nunca se pasa a convertir en la CPU del servidor,
            // que es el mismo flujo y sólo agrega carga (12/11, «no queremos CPU»).
            if (h265 && c.online !== false) { m.set(c.clave, "directo"); continue; }
            if (convertidos < MAX_CONVERTIDOS && c.online !== false && resultados[`${c.clave}|convertido`] !== false) { m.set(c.clave, "convertido"); convertidos++; continue; }
            m.set(c.clave, "foto");
        }
        return m;
    }, [celdas, h265, resultados, movil, lista, aLaVista]);

    // Hay cámaras, pero los filtros de grabador y área no dejan ninguna.
    const sinPorFiltro = modoVista === "auto" && !!datos && datos.canales.length > 0 && ordenados.length === 0 && (filtro !== "todos" || clienteSel !== "todos" || areaSel !== "todas" || tipoSel !== "todos");
    // Cuántas baldosas de la pantalla están sin su vivo porque falló: las que tienen un fallo anotado
    // y no están reproduciendo en el modo que les tocó. No cuentan las que van en foto por el tope de
    // convertidas, ni la que no abre directo pero sí convertida. La que se está probando de nuevo
    // sigue contando hasta que arranque: si no, el corte «se terminaba» cada vez que se reintentaba.
    const sinVideo = enPantalla.filter((c) => {
        if (c.online === false || !(fallos.current.has(`${c.clave}|directo`) || fallos.current.has(`${c.clave}|convertido`))) return false;
        const m = modos.get(c.clave) || "foto";
        return m === "foto" || resultados[`${c.clave}|${m}`] !== true;
    }).length;
    const corteGeneral = esCorteGeneral(sinVideo, enPantalla.length);
    corteGeneralRef.current = corteGeneral;

    const directos = Object.entries(resultados).filter(([k]) => k.endsWith("|directo")).map(([, v]) => v);
    const directosOk = directos.filter(Boolean).length;
    const directosMal = directos.filter((x) => !x).length;

    /** Si la ficha se abrió desde el control «grabación» de una baldosa: el instante donde arranca. */
    const [grabacionInicial, setGrabacionInicial] = useState<number | null>(null);
    /** De qué cámara se vino por el seguimiento visual (para volver). */
    const [origenClave, setOrigenClave] = useState<string | null>(null);
    const abierta = abiertaClave ? porClave.get(abiertaClave) || null : null;
    const mover = useCallback((paso: 1 | -1) => {
        if (!abiertaClave || !enPantalla.length) return;
        const i = enPantalla.findIndex((c) => c.clave === abiertaClave);
        setAbiertaClave(enPantalla[(i + paso + enPantalla.length) % enPantalla.length].clave);
    }, [abiertaClave, enPantalla]);

    // Menús de la barra.
    const [menu, setMenu] = useState<null | "vista" | "disposicion" | "nvr" | "cliente" | "area" | "paginas" | "ventanas" | "recursos">(null);
    // Los recursos del servidor, para el resumen de la barra y su desplegable (una sola consulta para los dos).
    // En el panel los recursos no van en la barra (12/12, Mauricio): están en el menú del costado, y ni se piden.
    const medida = useMedida(!movil && !embebido);
    const recursos = resumenDeRecursos(medida.m, medida.error, h265, directosOk, directosMal);
    const cerrarMenu = useCallback(() => setMenu(null), []);
    const alternar = (m: NonNullable<typeof menu>) => setMenu((x) => (x === m ? null : m));
    const [editando, setEditando] = useState<VistaGuardada | null>(null);
    /**
     * «Buscar parecidos» (openspec pared-vms): abierto, y desde qué canal si se abrió desde su ficha.
     * Va por /api/monitor/camaras, que también abre a un enlace de pantalla (decisión de Nico, 23/10);
     * con enlace, el resultado se queda en la foto (la grabación y compartir piden una persona).
     */
    /*
     * «Buscar parecidos» sólo se ofrece donde hay en qué buscar (12/12, Mauricio: «si no está activo en la
     * instancia, no debe mostrarlo»): OmniVision tiene que contestar Y estar mirando las cámaras de corrido.
     * En SST corre en CPU y sólo mira «por evento»: ninguna cámara deja registro continuo, y el botón
     * abría una búsqueda que no podía encontrar nada.
     */
    const puedeBuscar = datos?.vision?.viva !== false && !datos?.vision?.sinPlaca;
    const rutasBuscar = useMemo<RutasParecidos>(() => ({
        buscar: "/api/monitor/camaras/buscar", imagen: "/api/monitor/camaras/imagen",
        chapas: pantalla ? null : "/api/vision/parecidos/chapas", limitado: !!pantalla,
    }), [pantalla]);
    useEffect(() => { if (datos?.areas?.length) sembrarAreas(datos.areas); }, [datos?.areas]);
    // El servidor respondió sin esperar a algún grabador (lib/monitor/sin-esperar): se vuelve a pedir
    // enseguida en vez de esperar la vuelta de 30 s, así los canales que faltaban aparecen solos.
    useEffect(() => { if (!datos?.incompleto) return; const k = setTimeout(recargar, REPEDIR_INCOMPLETO_MS); return () => clearTimeout(k); }, [datos, recargar]);
    const fuentesPorId = useMemo(() => new Map((datos?.fuentes || []).map((f) => [f.id, f])), [datos?.fuentes]);
    const [pantallas, setPantallas] = useState<Pantalla[] | null>(null);
    const [aviso, setAviso] = useState<string | null>(null);
    /** El panel para llenar una casilla vacía (ver CajonCanales) y la casilla elegida. */
    const [cajonCanales, setCajonCanales] = useState<{ casilla: number | null } | null>(null);
    /** Por canal: en qué paso está su entrada o salida de OmniVision (se dibuja en el canal mismo). */
    const [pasosVision, setPasosVision] = useState<Record<string, PasoVision>>({});
    /**
     * Seguimiento visual en la pared: lo que dice el servidor más lo que se cambió acá (se guarda
     * enseguida; esto evita esperar la próxima recarga para verlo). `editandoSeg` prende el modo
     * de arrastrar cámaras unas sobre otras.
     */
    const [segLocal, setSegLocal] = useState<Record<string, TrackLink[]>>({});
    const seguimiento = useMemo(() => ({ ...(datos?.seguimiento || {}), ...segLocal }), [datos?.seguimiento, segLocal]);
    const porIdCanal = useMemo(() => new Map(todos.map((c) => [idCanal(c), c])), [todos]);
    const enlacesDe = useCallback((c: Canal): Enlace[] => (seguimiento[idCanal(c)] || [])
        .map((link) => { const destino = porIdCanal.get(link.to); return destino ? { link, destino, alarma: !!alertaDe(destino) } : null; })
        .filter((x): x is Enlace => !!x), [seguimiento, porIdCanal, alertaDe]);
    const guardarSeg = async (c: Canal, links: TrackLink[]) => {
        const id = idCanal(c), antes = seguimiento[id] || [];
        setSegLocal((s) => ({ ...s, [id]: links }));
        const r = await setVisualTrackLinks(id, links).catch(() => ({ ok: false }));
        if (!r.ok) { setSegLocal((s) => ({ ...s, [id]: antes })); setAviso("No se pudo guardar el seguimiento visual: hace falta entrar al panel con sesión."); }
    };
    /** Soltar la cámara `origen` sobre `c` en (x, y) del cuadro de `c`: enlace nuevo, o mover el que ya había. */
    const enlazar = (c: Canal, origenClave: string, x: number, y: number) => {
        const o = porClave.get(origenClave); if (!o || o.clave === c.clave) return;
        const to = idCanal(o), actuales = seguimiento[idCanal(c)] || [];
        const n = actuales.some((l) => l.to === to) ? actuales.map((l) => (l.to === to ? { to, x, y } : l)) : [...actuales, { to, x, y }];
        void guardarSeg(c, n);
    };
    const ponerPaso = useCallback((clave: string, paso: PasoVision | null) => setPasosVision((s) => {
        const n = { ...s }; if (paso) n[clave] = paso; else delete n[clave]; return n;
    }), []);
    useEffect(() => { if (!aviso) return; const t = setTimeout(() => setAviso(null), 6000); return () => clearTimeout(t); }, [aviso]);

    const paramsVista = (): Record<string, string> => modoVista === "solo" ? { canal: canalSolo! } : guardada ? { vista: guardada.id } : { vista: AUTO, disposicion: disp.clave };
    const nombreVentana = () => (modoVista === "solo" ? `canal-${canalSolo}` : guardada ? `vista-${guardada.id}` : `auto-${Date.now().toString(36)}`);
    const desacoplar = (pantalla?: Pantalla | null) => {
        if (!abrirVentana(paramsVista(), nombreVentana(), pantalla)) setAviso("El navegador bloqueó la ventana: permití las ventanas emergentes para este sitio y probá de nuevo.");
        setMenu(null);
    };
    const detectarPantallas = async () => {
        const p = await listarPantallas();
        if (!p) setAviso("El navegador no dio acceso a los monitores. Abrí la ventana común y arrastrala al otro monitor.");
        setPantallas(p);
    };

    if (editando) {
        return (
            <EditorVista inicial={editando} canales={todos} fuentes={datos?.fuentes || []} alSalir={(r) => {
                setEditando(null);
                if (r === "borrada") setPrefs({ vista: AUTO });
                else if (r) setPrefs({ vista: r.id });
                recargar();
            }} />
        );
    }


    const nombreVista = modoVista === "solo" ? (porClave.get(canalSolo!)?.nombre || "Una cámara") : guardada ? guardada.nombre : [nombreArea, filtro === "todos" ? null : filtro].filter(Boolean).join(" · ") || "Todas las cámaras";
    // Los NVR que no contestan van en su menú, apagados y con el porqué: un aviso fijo arriba
    // (como era hasta el 15/10) le sacaba una fila al video para algo que no se puede arreglar desde acá.
    const nvrsCaidos = datos?.errores || [];

    // Lo que hay en cada menú: el mismo contenido en el menú flotante (escritorio) y en la hoja de abajo (celular).
    const opcionesVista = (
        <>
            <OpcionMenu onClick={() => { setPrefs({ vista: AUTO }); setPagina(0); setMenu(null); }} elegida={modoVista === "auto"}>
                <LayoutGrid size={16} className="text-muted-foreground" /> <span className="flex-1">Automática <span className="text-muted-foreground font-normal">· todos los canales</span></span>
            </OpcionMenu>
            {(datos?.vistas || []).length > 0 && <div className="my-1 h-px bg-border" />}
            {(datos?.vistas || []).map((v) => (
                <OpcionMenu key={v.id} onClick={() => { setPrefs({ vista: v.id }); setMenu(null); }} elegida={guardada?.id === v.id}>
                    <Glifo d={disposicionDe(v.disposicion)} tam={20} className="text-muted-foreground shrink-0" />
                    <span className="truncate">{v.nombre}</span>
                    <span className="text-[12px] text-muted-foreground tabular-nums">{v.canales.filter(Boolean).length}</span>
                </OpcionMenu>
            ))}
            {datos?.puedeEditar && !movil && (<>
                <div className="my-1 h-px bg-border" />
                {guardada && <OpcionMenu onClick={() => { setEditando(guardada); setMenu(null); }}><Pencil size={15} className="text-muted-foreground" /> Editar «{guardada.nombre}»</OpcionMenu>}
                <OpcionMenu onClick={() => {
                    const d = disposicionDe(modoVista === "auto" ? disp.clave : DISPOSICION_POR_DEFECTO);
                    // Arranca con lo que se está viendo: casi siempre se diseña a partir de eso.
                    setEditando({ id: "", nombre: "", disposicion: d.clave, canales: d.casillas.map((_, i) => (modoVista === "auto" ? celdas[i]?.canal?.clave : null) || null) });
                    setMenu(null);
                }}><Plus size={15} className="text-muted-foreground" /> Nueva vista</OpcionMenu>
            </>)}
            {datos && !datos.puedeEditar && !movil && <p className="px-2.5 py-1.5 text-[12px] text-muted-foreground">Diseñar vistas pide entrar al panel con el permiso Monitores.</p>}
            {movil && datos?.puedeEditar && <p className="px-2.5 py-1.5 text-[12px] text-muted-foreground">Las vistas se diseñan desde una pantalla grande.</p>}
        </>
    );
    const opcionesCliente = (
        <>
            <OpcionMenu onClick={() => { setPrefs({ cliente: "todos" }); setPagina(0); setMenu(null); }} elegida={clienteSel === "todos"}>
                <span className="flex-1 truncate">Todos los clientes</span>
                <span className="text-[12px] text-muted-foreground tabular-nums">{todos.length}</span>
            </OpcionMenu>
            {clientes.map((c) => (
                <OpcionMenu key={c.id} onClick={() => { setPrefs({ cliente: c.id }); setPagina(0); setMenu(null); }} elegida={clienteSel === c.id}>
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c.color || "var(--muted-foreground)" }} />
                    <span className="flex-1 truncate">{c.nombre}</span>
                    <span className="text-[12px] text-muted-foreground tabular-nums">{todos.filter((x) => x.clienteId === c.id).length}</span>
                </OpcionMenu>
            ))}
        </>
    );
    const nombreCliente = clienteSel === "todos" ? null : clientes.find((c) => c.id === clienteSel)?.nombre || null;
    const opcionesNvr = (
        <>
            {["todos", ...nvrs].map((n) => (
                <OpcionMenu key={n} elegida={n === "todos" ? nvrsElegidos.length === 0 : nvrsElegidos.includes(n)}
                    // «Todos» limpia y cierra; un grabador se suma o se saca y el menú queda abierto, para elegir otro.
                    onClick={() => {
                        if (n === "todos") { setPrefs({ nvr: "todos" }); setMenu(null); }
                        else { const s = nvrsElegidos.includes(n) ? nvrsElegidos.filter((x) => x !== n) : [...nvrsElegidos, n]; setPrefs({ nvr: s.length ? s.join("\n") : "todos" }); }
                        setPagina(0);
                    }}>
                    <span className="flex-1 truncate">{n === "todos" ? "Todos los NVR" : n}</span>
                    <span className="text-[12px] text-muted-foreground tabular-nums">{n === "todos" ? todos.length : todos.filter((c) => grupoDe(c) === n).length}</span>
                </OpcionMenu>
            ))}
            {nvrsCaidos.map((e) => (
                <div key={e.nvr} title={e.error} className="flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[13px] text-muted-foreground">
                    <span className="h-2 w-2 rounded-full bg-[var(--mal)] shrink-0" />
                    <span className="flex-1 truncate">{e.nvr}</span>
                    <span className="text-[12px]">no responde</span>
                </div>
            ))}
            <p className="px-2.5 pt-1.5 pb-0.5 text-[11.5px] text-muted-foreground">Se pueden elegir varios a la vez.</p>
        </>
    );
    const hayNvrs = nvrs.length > 1 || nvrsCaidos.length > 0;
    const haySinArea = todos.some((c) => enArea(c, SIN_AREA));
    const opcionesArea = (
        <>
            <p className="px-2 pt-1 pb-1 text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Qué hacen</p>
            {TIPOS_CANAL.map((t) => {
                const n = todos.filter((c) => deTipo(c, t.id) && enArea(c, areaSel)).length;
                if (t.id !== "todos" && !n) return null;
                return (
                    <OpcionMenu key={t.id} onClick={() => { setPrefs({ tipo: t.id }); setPagina(0); setMenu(null); }} elegida={tipoSel === t.id}>
                        <span className="flex-1 truncate">{t.rotulo}</span>
                        <span className="text-[12px] text-muted-foreground tabular-nums">{n}</span>
                    </OpcionMenu>
                );
            })}
            <p className="mt-1 border-t border-border px-2 pt-2 pb-1 text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Dónde están</p>
            <OpcionMenu onClick={() => { setPrefs({ area: "todas" }); setPagina(0); setMenu(null); }} elegida={areaSel === "todas"}>
                <span className="flex-1 truncate">Todas las áreas</span>
                <span className="text-[12px] text-muted-foreground tabular-nums">{todos.length}</span>
            </OpcionMenu>
            {areas.map((a) => {
                const n = todos.filter((c) => enArea(c, a.id)).length;
                if (!n) return null;
                return (
                    <OpcionMenu key={a.id} onClick={() => { setPrefs({ area: a.id }); setPagina(0); setMenu(null); }} elegida={areaSel === a.id}>
                        <span className="flex items-center gap-2 flex-1 min-w-0" style={{ paddingLeft: a.nivel * 12 }}>
                            <span className="h-2.5 w-2.5 rounded-[3px] shrink-0" style={{ background: a.color }} />
                            <span className="truncate">{a.nombre}</span>
                        </span>
                        <span className="text-[12px] text-muted-foreground tabular-nums">{n}</span>
                    </OpcionMenu>
                );
            })}
            {(prefs?.extras?.length || 0) > 0 && (
                <OpcionMenu onClick={() => { setPrefs({ extras: [] }); setPagina(0); setMenu(null); }} elegida={false}>
                    <span className="flex-1 truncate text-muted-foreground">Quitar las {prefs!.extras!.length} puestas a mano</span>
                </OpcionMenu>
            )}
            {haySinArea && (
                <OpcionMenu onClick={() => { setPrefs({ area: SIN_AREA }); setPagina(0); setMenu(null); }} elegida={areaSel === SIN_AREA}>
                    <span className="flex-1 truncate text-muted-foreground">Sin área</span>
                    <span className="text-[12px] text-muted-foreground tabular-nums">{todos.filter((c) => enArea(c, SIN_AREA)).length}</span>
                </OpcionMenu>
            )}
        </>
    );

    /**
     * Mandar a OmniVision o retirar (PUT /api/vision/camaras/<id>, permiso Ajustes). El servidor
     * decide si hay cupo: si no, contesta 409 con el porqué y se muestra tal cual.
     */
    const ponerEnVision = async (c: Canal) => {
        if (pasosVision[c.clave]) return; // ya hay un pedido de este canal en curso
        const analiza = !c.vision?.analiza;
        ponerPaso(c.clave, { fase: analiza ? "enviando" : "retirando" });
        // El pedido tarda decenas de ms: sin un mínimo, el cartel parpadea y no se llega a leer.
        const minimo = new Promise((r) => setTimeout(r, PASO_VISION_MIN_MS));
        let fallo: string | null = null;
        try {
            const r = await fetch(`/api/vision/camaras/${encodeURIComponent(idCanal(c))}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ analiza, nombre: `${c.nombre}${c.nvr ? ` · ${c.nvr}` : ""}` }) });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) fallo = j.error || `El servidor respondió ${r.status}.`;
        } catch { fallo = "No hubo respuesta del servidor. Probá de nuevo."; }
        await minimo;
        if (fallo) { ponerPaso(c.clave, { fase: "error", texto: fallo }); setTimeout(() => setPasosVision((s) => (s[c.clave]?.fase === "error" ? (({ [c.clave]: _, ...resto }) => resto)(s) : s)), PASO_VISION_ERROR_MS); return; }
        await recargar();
        ponerPaso(c.clave, { fase: analiza ? "listo" : "retirado" });
        setTimeout(() => setPasosVision((s) => (s[c.clave]?.fase === "listo" || s[c.clave]?.fase === "retirado" ? (({ [c.clave]: _, ...resto }) => resto)(s) : s)), PASO_VISION_LISTO_MS);
    };

    /*
     * Poner una cámara en una casilla vacía (27/11). En una vista guardada se guarda en ESA casilla (si
     * se puede editar); en la automática se suma a la lista, además de lo que deja el filtro.
     */
    const ponerEnCasilla = async (i: number | null, clave: string) => {
        if (modoVista === "guardada" && guardada) {
            if (!datos?.puedeEditar) { setAviso("Esta vista la puede cambiar quien edita las vistas."); return; }
            const canales = [...guardada.canales];
            const destino = i ?? canales.findIndex((x) => !x || !porClave.get(x));
            if (destino < 0) { setAviso("No hay casillas vacías en esta vista."); return; }
            const j = canales.indexOf(clave); if (j >= 0 && j !== destino) canales[j] = null;
            canales[destino] = clave;
            const r = await guardarVistaCamaras({ ...guardada, canales }).catch(() => null);
            if (!r || (r as { ok?: boolean }).ok === false) { setAviso("No se pudo guardar la vista."); return; }
            await recargar();
        } else if (modoVista === "auto") {
            if (ordenados.some((c) => c.clave === clave)) { setAviso("Esa cámara ya está en la vista."); return; }
            setPrefs({ extras: [...(prefs?.extras || []), clave] });
        }
        setCajonCanales(null);
    };

    const baldosa = (celda: Celda, i: number, libre = false) => !celda.canal && esClaveWeb(celda.claveFaltante) ? (
        <CasillaWeb key={`${celda.claveFaltante}-${i}`} casilla={celda.casilla} clave={celda.claveFaltante} libre={libre} fuente={fuentesPorId.get(idDeClaveWeb(celda.claveFaltante)) || null} />
    ) : (
        <Baldosa key={celda.canal?.clave || `vacia-${i}`} celda={celda} modo={celda.canal ? modos.get(celda.canal.clave) || "foto" : "foto"} codec={celda.canal ? (codecs[celda.canal.stream] ?? null) : null} senal={celda.canal ? senales[celda.canal.stream] : undefined} hls={hls} libre={libre}
            dormida={!senalLista || (libre && !!celda.canal && !aLaVista.has(celda.canal.clave))}
            alerta={celda.canal ? alertaDe(celda.canal) : null} lecturas={celda.canal ? lecturasDe(celda.canal) : []}
            lista={celda.canal?.equipoId ? listas[celda.canal.equipoId] || null : null}
            alMenu={celda.canal && !editandoSeg ? (x, y) => setMenuCanal({ x, y, clave: celda.canal!.clave }) : undefined}
            destello={celda.canal?.equipoId ? destellos[celda.canal.equipoId] || null : null}
            alTocar={() => { if (celda.canal && !editandoSeg) { setGrabacionInicial(null); setAbiertaClave(celda.canal.clave); } }} alResultado={alResultado}
            enlaces={celda.canal ? enlacesDe(celda.canal) : []} editandoSeg={editandoSeg && !libre}
            alSeguir={(d) => { if (!celda.canal) return; setOrigenClave(celda.canal.clave); setGrabacionInicial(null); setAbiertaClave(d.clave); }}
            alSoltarCanal={(origen, x, y) => { if (celda.canal) enlazar(celda.canal, origen, x, y); }}
            alCambiarEnlaces={(n) => { if (celda.canal) void guardarSeg(celda.canal, n); }}
            alGrabacion={celda.canal?.nvrId && celda.canal.ch != null ? () => { const k = celda.canal!; const a = alertaDe(k); setGrabacionInicial(a ? +new Date(a.ts) - 5000 : Date.now() - 60_000); setAbiertaClave(k.clave); } : undefined}
            alVentana={!movil && celda.canal ? () => { const k = celda.canal!; if (!abrirVentana({ canal: k.clave }, `canal-${k.clave}`, null)) setAviso("El navegador bloqueó la ventana: permití las ventanas emergentes para este sitio."); } : undefined}
            /* Sin el botón de agregar/retirar de OmniVision en la pared (27/11, Nico: «no ayuda ahí, se pueden
               cometer errores»): queda en la ficha del canal. */
            pasoVision={celda.canal ? pasosVision[celda.canal.clave] || null : null}
            alCerrarPaso={celda.canal ? () => ponerPaso(celda.canal!.clave, null) : undefined}
            alElegirVacia={!celda.canal && !libre && modoVista !== "solo" ? () => setCajonCanales({ casilla: i }) : undefined}
            alSoltarEnVacia={!celda.canal && !libre && modoVista !== "solo" ? (k) => void ponerEnCasilla(i, k) : undefined} />
    );

    const estados = (
        <>
            {!datos && !error && <Esqueleto casillas={movil ? 4 : Math.min(ESQUELETO_MAX, disp.cols * disp.filas)} movil={movil} />}
            {error && !datos && (
                <div className="col-span-full row-span-full grid place-items-center text-center py-16">
                    <div>
                        <div className="text-[18px] text-[var(--mal-texto)]">No se pudo leer la lista de canales: {error}</div>
                        <button type="button" onClick={recargar} className={cn("mt-3 h-11 px-4 rounded-[6px] bg-[var(--accion)] text-white font-semibold", tocable)}>Reintentar</button>
                    </div>
                </div>
            )}
            {datos && todos.length === 0 && <div className="col-span-full row-span-full grid place-items-center py-16 text-[18px] text-muted-foreground">No hay canales para mostrar.</div>}
        </>
    );

    return (
        <div className="absolute inset-0 flex flex-col overflow-hidden">
            <LiveEdgeKeeper />
            {cajonCanales && !movil && (
                <CajonCanales canales={todos} enVista={enVista} casilla={cajonCanales.casilla}
                    alPoner={(k) => void ponerEnCasilla(cajonCanales.casilla, k)} alCerrar={() => setCajonCanales(null)} />
            )}
            {/* Escritorio: los controles van en el encabezado del marco, en la misma fila que el título y la hora. */}
            {!movil && (
                <BarraDelMarco>
                    {/* Una sola fila compacta dentro de la cápsula del marco (4/12, Nico: «son 3 barras y queda feo, debe
                        ser una sola compacta; expandirse si es necesario o tener sub elementos»). En la barra queda lo de
                        todos los días —la vista, cómo se divide, el filtro, la página, buscar—; los medidores se resumen
                        en un botón que los despliega, y el seguimiento y las ventanas van en «Más». Un rótulo aparece
                        sólo cuando dice algo: el del filtro, si hay uno puesto. */}
                    <div className="flex items-center gap-0.5 min-w-0">
                        {modoVista !== "solo" && (<>
                            <div className="relative shrink-0">
                                <BotonBarra onClick={() => alternar("vista")} activo={menu === "vista"} titulo="Elegir o diseñar una vista">
                                    <LayoutGrid size={15} className="opacity-60" /> <span className="max-w-[180px] truncate">{nombreVista}</span> <ChevronDown size={14} className="opacity-60" />
                                </BotonBarra>
                                <Flotante abierto={menu === "vista"} alCerrar={cerrarMenu} className="w-[300px]">{opcionesVista}</Flotante>
                            </div>
                            {modoVista === "auto" && (<>
                                <div className="relative shrink-0">
                                    <BotonBarra onClick={() => alternar("disposicion")} activo={menu === "disposicion"} titulo="Cómo se divide la pantalla">
                                        <Glifo d={disp} tam={22} /> <ChevronDown size={14} className="opacity-60" />
                                    </BotonBarra>
                                    <Flotante abierto={menu === "disposicion"} alCerrar={cerrarMenu} className="w-[264px]">
                                        <div className="grid grid-cols-3 gap-1">
                                            {DISPOSICIONES.map((d) => (
                                                <button key={d.clave} type="button" onClick={() => { if (sigueCliente) setDispAMano({ cliente: sigueCliente, clave: d.clave }); else setPrefs({ disposicion: d.clave }); setPagina(0); setMenu(null); }} aria-pressed={disp.clave === d.clave}
                                                    className={cn("flex flex-col items-center gap-1.5 rounded-[8px] py-2.5 transition-colors",
                                                        disp.clave === d.clave ? "bg-[color-mix(in_oklab,var(--accion-en-oscuro)_20%,transparent)] text-[var(--accion-en-oscuro)]" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                                                    <Glifo d={d} tam={34} />
                                                    <span className="text-[11px] font-semibold">{d.nombre}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </Flotante>
                                </div>
                                <div className="relative shrink-0">
                                    <BotonBarra onClick={() => alternar("area")} activo={menu === "area"} titulo={`Mostrar las cámaras de un tipo (LPR, intrusión) o de un área de Dispositivos${nombreArea ? `. Ahora: ${nombreArea}` : ""}`} className="px-2.5">
                                        {/* El nombre del filtro ya lo dice el botón de la vista: acá alcanza con que el ícono se prenda. */}
                                        <FolderTree size={15} className={nombreArea ? "text-[var(--accion)]" : "opacity-60"} />
                                    </BotonBarra>
                                    <Flotante abierto={menu === "area"} alCerrar={cerrarMenu} className="w-[280px] max-h-[60vh] overflow-y-auto">{opcionesArea}</Flotante>
                                </div>
                                {clientes.length > 0 && (
                                    <div className="relative shrink-0">
                                        <BotonBarra onClick={() => alternar("cliente")} activo={menu === "cliente"} titulo={`Mostrar las cámaras de un solo cliente${nombreCliente ? `. Ahora: ${nombreCliente}` : ""}`} className="px-2.5">
                                            <Building2 size={15} className={nombreCliente ? "text-[var(--accion)]" : "opacity-60"} />
                                        </BotonBarra>
                                        <Flotante abierto={menu === "cliente"} alCerrar={cerrarMenu} className="w-[260px] max-h-[60vh] overflow-y-auto">{opcionesCliente}</Flotante>
                                    </div>
                                )}
                                {hayNvrs && (
                                    <div className="relative shrink-0">
                                        <BotonBarra onClick={() => alternar("nvr")} activo={menu === "nvr"} titulo={`Mostrar los canales de uno o varios grabadores${filtro === "todos" ? "" : `. Ahora: ${nvrsElegidos.join(", ")}`}`} className="px-2.5">
                                            <Server size={15} className={filtro === "todos" ? "opacity-60" : "text-[var(--accion)]"} />
                                            {nvrsCaidos.length > 0 && <span className="h-2 w-2 rounded-full bg-[var(--mal)]" title={`${nvrsCaidos.length} sin respuesta`} />}
                                        </BotonBarra>
                                        <Flotante abierto={menu === "nvr"} alCerrar={cerrarMenu} className="w-[260px]">{opcionesNvr}</Flotante>
                                    </div>
                                )}
                                {paginas > 1 && (
                                    <div className="relative flex items-center shrink-0">
                                        <span className={CORTE_BARRA} />
                                        <BotonBarra onClick={() => alternar("paginas")} activo={menu === "paginas"} className="px-2"
                                            titulo={`Página ${pag + 1} de ${paginas}. ${pausada || hayAlerta ? "Queda fija" : `Pasa cada ${prefs?.pagSeg || 20} s`}. Tocá para cambiarlo.`}>
                                            <span className="tabular-nums">{pag + 1}/{paginas}</span>
                                            {!(pausada || hayAlerta) && <Timer size={12} className="opacity-60" />}
                                        </BotonBarra>
                                        <Flotante abierto={menu === "paginas"} alCerrar={cerrarMenu} className="w-[200px] left-9">
                                            <OpcionMenu onClick={() => { setPrefs({ pausa: true }); setMenu(null); }} elegida={pausada}>Quedarse en esta página</OpcionMenu>
                                            {PAGINA_SEG.map((s) => <OpcionMenu key={s} onClick={() => { setPrefs({ pausa: false, pagSeg: s }); setMenu(null); }} elegida={!pausada && prefs?.pagSeg === s}>Pasar cada {s} s</OpcionMenu>)}
                                        </Flotante>
                                    </div>
                                )}
                            </>)}
                            <span className={CORTE_BARRA} />
                        </>)}
                        {puedeBuscar && <BotonBarra onClick={() => setBuscar({ canal: null })} activo={!!buscar} className="px-2.5" titulo="Buscar parecidos: una persona, un vehículo, un objeto o un animal, desde un canal o una foto del celular">
                            <ScanSearch size={16} className="text-[var(--accion)]" />
                        </BotonBarra>}
                        {!embebido && <div className="relative shrink-0">
                            <BotonBarra onClick={() => alternar("recursos")} activo={menu === "recursos"} titulo={recursos.titulo} className="px-2.5">
                                <Cpu size={15} className="opacity-60" /> <span className="tabular-nums">{recursos.cpu}</span>
                                {(recursos.tono === "aviso" || recursos.tono === "mal") && <span className="h-2 w-2 rounded-full" style={{ background: `var(--${recursos.tono})` }} />}
                            </BotonBarra>
                            <Flotante abierto={menu === "recursos"} alCerrar={cerrarMenu} lado="derecha" className="w-[440px] p-3">
                                <p className="pb-2 text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Recursos del servidor</p>
                                <Recursos h265={h265} directosOk={directosOk} directosMal={directosMal} envolver medida={medida} />
                            </Flotante>
                        </div>}
                        {editandoSeg && (
                            <BotonBarra onClick={() => setEditandoSeg(false)} activo titulo="Terminar de editar el seguimiento visual"><Crosshair size={15} /> Listo</BotonBarra>
                        )}
                        <div className="relative shrink-0">
                            <BotonBarra onClick={() => alternar("ventanas")} activo={menu === "ventanas"} titulo="Más: seguimiento visual y abrir la vista en otra ventana" className="px-2.5">
                                <MoreHorizontal size={16} />
                            </BotonBarra>
                            <Flotante abierto={menu === "ventanas"} alCerrar={cerrarMenu} lado="derecha" className="w-[300px]">
                                {datos?.puedeEditar && modoVista !== "solo" && (<>
                                    <OpcionMenu onClick={() => { setEditandoSeg((x) => !x); setMenu(null); }} elegida={editandoSeg}><Crosshair size={15} className="text-muted-foreground" /> Seguimiento visual: enlazar cámaras</OpcionMenu>
                                    <div className="my-1 h-px bg-border" />
                                </>)}
                                <OpcionMenu onClick={() => desacoplar(null)}><AppWindow size={15} className="text-muted-foreground" /> Abrir «{nombreVista}» en otra ventana</OpcionMenu>
                                    {hayVariasPantallasApi() && (<>
                                        <div className="my-1 h-px bg-border" />
                                        {!pantallas ? (
                                            <OpcionMenu onClick={detectarPantallas}><Monitor size={15} className="text-muted-foreground" /> Detectar los monitores</OpcionMenu>
                                        ) : pantallas.map((p) => (
                                            <OpcionMenu key={p.id} onClick={() => desacoplar(p)}>
                                                <Monitor size={15} className="text-muted-foreground" />
                                                <span className="flex-1 truncate">Abrir en {p.nombre}{p.principal ? " (principal)" : ""}</span>
                                                <span className="text-[11px] text-muted-foreground tabular-nums">{p.width}×{p.height}</span>
                                            </OpcionMenu>
                                        ))}
                                    </>)}
                                    <p className="px-2.5 py-1.5 text-[12px] text-muted-foreground">Cada ventana guarda su vista y su disposición. En la ventana nueva, el primer toque la pone en pantalla completa.</p>
                            </Flotante>
                        </div>
                    </div>
                </BarraDelMarco>
            )}

            {editandoSeg && !movil && (
                <div className="shrink-0 px-3 pt-3">
                    <div className="rounded-[10px] border border-[color-mix(in_oklab,var(--accion-en-oscuro)_45%,transparent)] bg-[color-mix(in_oklab,var(--accion-en-oscuro)_10%,transparent)] px-3 py-2 text-[13px] flex items-center gap-3">
                        <Crosshair size={16} className="text-[var(--accion-en-oscuro)] shrink-0" />
                        <span className="flex-1">Arrastrá una cámara y soltala <b>sobre otra</b>, en el punto de la escena por donde se pasa a ella: queda un ícono ahí. Los íconos se mueven arrastrándolos y se quitan con la ✕.</span>
                        <button type="button" onClick={() => setEditandoSeg(false)} className="h-8 px-3 rounded-full bg-[var(--accion)] text-white text-[12.5px] font-semibold shrink-0">Listo</button>
                    </div>
                </div>
            )}
            {(aviso || corteGeneral || sinPorFiltro || (datos && !datos.go2rtc) || (!canalSolo && prefs && prefs.vista !== AUTO && !guardada && datos)) && (
                <div className="shrink-0 px-3 pt-3 flex flex-col gap-2">
                    {aviso && <div className="rounded-[10px] chip-aviso border px-3 py-2 text-[13px]">{aviso}</div>}
                    {/* Muchas a la vez no es una cámara: es el servidor de video sin llegar a ellas. Se dice, y se
                        ofrece lo que antes se resolvía con F5. (Si go2rtc directamente no responde, lo dice el aviso de abajo.) */}
                    {corteGeneral && !(datos && !datos.go2rtc) && (
                        <div role="status" className="rounded-[10px] chip-aviso border px-3 py-2 text-[13px] flex items-center gap-3">
                            <span className="flex-1">No llega el video de {sinVideo} de las {enPantalla.length} cámaras de esta pantalla. Se vuelve a probar solo cada 20 segundos; no hace falta recargar.</span>
                            <button type="button" onClick={reintentarVivos} className="h-8 px-3 rounded-[6px] bg-[var(--accion)] text-white text-[12.5px] font-semibold shrink-0">Reintentar ahora</button>
                        </div>
                    )}
                    {datos && !datos.go2rtc && <div className="rounded-[10px] chip-mal border px-3 py-2 text-[13px]">El servidor de video (go2rtc) no responde: los vivos no van a abrir.</div>}
                    {/* Los dos filtros juntos no dejan ninguna cámara (13/11: grabador de un barrio con el área de otro
                        → la pared quedaba con todas las casillas vacías y sin una palabra; pareció que el módulo no andaba). */}
                    {sinPorFiltro && (
                        <div role="status" className="rounded-[10px] chip-aviso border px-3 py-2 text-[13px] flex items-center gap-3">
                            <span className="flex-1">Ninguna cámara coincide con lo elegido arriba ({[filtro !== "todos" ? `grabador «${filtro}»` : null, areaSel !== "todas" ? `área «${areaSel === SIN_AREA ? "sin área" : areas.find((x) => x.id === areaSel)?.nombre || "elegida"}»` : null, tipoSel !== "todos" ? `tipo «${tipoSel === "lpr" ? "LPR" : "intrusión"}»` : null].filter(Boolean).join(" y ")}).</span>
                            <button type="button" onClick={() => setPrefs({ nvr: "todos", cliente: "todos", area: "todas", tipo: "todos" })} className="h-8 px-3 rounded-[6px] bg-[var(--accion)] text-white text-[12.5px] font-semibold shrink-0">Ver todas las cámaras</button>
                        </div>
                    )}
                    {!canalSolo && prefs && prefs.vista !== AUTO && !guardada && datos && <div className="rounded-[10px] chip-aviso border px-3 py-2 text-[13px]">Esa vista ya no existe: se muestra la automática.</div>}
                </div>
            )}

            {movil ? (
                /* Celular: una lista que se desliza, de 1 o 2 columnas; el menú va abajo, al alcance del pulgar. */
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 pt-2 pb-[calc(84px+env(safe-area-inset-bottom))]">
                    <div className={cn("grid gap-2", prefs?.colMovil === 2 ? "grid-cols-2" : "grid-cols-1")}>
                        {estados}
                        {datos && h265 !== null && lista.map((c, i) => (
                            <div key={c.clave} ref={observar} data-clave={c.clave}>{baldosa({ casilla: { x: 0, y: 0, w: 1, h: 1 }, canal: c }, i, true)}</div>
                        ))}
                    </div>
                </div>
            ) : (
                // La página que se va sale primero (corto) y recién después entra la nueva, desde el lado hacia el que
                // se pasó: nunca hay dos grillas montadas a la vez, que serían el doble de videos abiertos en un
                // servidor con la CPU justa.
                <AnimatePresence mode="wait" initial={false} custom={dirPag}>
                    <motion.div key={`${modoVista}:${pag}`} custom={dirPag} variants={PASO_DE_PAGINA} initial="entra" animate="esta" exit="sale"
                        className="flex-1 min-h-0 grid gap-2 p-3" style={{ gridTemplateColumns: `repeat(${disp.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${disp.filas}, minmax(0, 1fr))` }}>
                        {estados}
                        {datos && h265 !== null && todos.length > 0 && celdas.map((celda, i) => baldosa(celda, i))}
                    </motion.div>
                </AnimatePresence>
            )}

            {movil && modoVista !== "solo" && (
                <MenuInferior
                    items={[
                        { k: "vista", Icono: LayoutGrid, rotulo: guardada ? guardada.nombre : "Vista", activo: menu === "vista", onClick: () => alternar("vista") },
                        { k: "col", Icono: prefs?.colMovil === 2 ? Columns2 : Rows3, rotulo: prefs?.colMovil === 2 ? "2 columnas" : "1 columna", onClick: () => setPrefs({ colMovil: prefs?.colMovil === 2 ? 1 : 2 }) },
                        ...(modoVista === "auto" ? [{ k: "area", Icono: FolderTree, rotulo: nombreArea || "Áreas", activo: menu === "area", onClick: () => alternar("area") }] : []),
                        ...(modoVista === "auto" && clientes.length > 0 ? [{ k: "cliente", Icono: Building2, rotulo: nombreCliente || "Clientes", activo: menu === "cliente", onClick: () => alternar("cliente") }] : []),
                        ...(modoVista === "auto" && hayNvrs ? [{ k: "nvr", Icono: Server, rotulo: filtro === "todos" ? "NVR" : filtro, activo: menu === "nvr", onClick: () => alternar("nvr"), punto: nvrsCaidos.length > 0 }] : []),
                        ...(puedeBuscar ? [{ k: "buscar", Icono: ScanSearch, rotulo: "Buscar", activo: !!buscar, onClick: () => setBuscar({ canal: null }) }] : []),
                        { k: "recursos", Icono: Gauge, rotulo: "Servidor", activo: menu === "recursos", onClick: () => alternar("recursos") },
                    ]} />
            )}
            {movil && (
                <Hoja abierta={menu === "vista" || menu === "nvr" || menu === "cliente" || menu === "area" || menu === "recursos"} titulo={menu === "vista" ? "Vista" : menu === "cliente" ? "Cliente" : menu === "nvr" ? "Grabador" : menu === "area" ? "Área" : "Lo que usa el servidor"} alCerrar={cerrarMenu}>
                    {menu === "vista" && opcionesVista}
                    {menu === "cliente" && opcionesCliente}
                    {menu === "area" && opcionesArea}
                    {menu === "nvr" && opcionesNvr}
                    {menu === "recursos" && <div className="flex flex-wrap gap-1.5"><Recursos h265={h265} directosOk={directosOk} directosMal={directosMal} envolver /></div>}
                </Hoja>
            )}

            {/* El menú del canal (clic derecho en un cuadro). Lo de la alerta primero; lo del canal, después. */}
            {menuCanal && (() => {
                const c = porClave.get(menuCanal.clave);
                if (!c) return null;
                const l = c.equipoId ? listas[c.equipoId] || null : null;
                const a = alertaDe(c);
                const gestionar = async (id: string, cuerpo: Record<string, unknown>) => { const ok = await gestionarAlarma(id, cuerpo); if (!ok) setAviso(NO_SE_GUARDO); return ok; };
                const ops: OpcionCanal[] = [];
                // Una pantalla de pared (sin sesión de operador) no decide nada: sólo navega.
                if (!pantalla && l) {
                    if (!l.real) ops.push({ clave: "aceptar", rotulo: "Aceptar la alerta: es real", Icono: CircleCheck, tono: "bien", alElegir: () => gestionar(l.clave, { resultado: "real" }) });
                    ops.push({
                        clave: "desactivar", rotulo: "Desactivar la alerta", Icono: BellOff,
                        alElegir: async () => { const m = await desactivarLista(l, `la pared de cámaras (${c.nombre})`); if (m) setAviso(m); },
                    });
                    ops.push({
                        clave: "retirar", rotulo: `Retirar ${l.plate} de la lista negra`, Icono: Ban, tono: "mal", confirmar: `¿Sacar ${l.plate} de la lista negra? Confirmar`,
                        alElegir: async () => { const m = await retirarLista(l.plate, l, `la pared de cámaras (${c.nombre})`); if (m) setAviso(m); },
                    });
                    if (ministerioOn) ops.push({ clave: "ministerio", rotulo: `Consultar ${l.plate} al Ministerio`, Icono: IconoPolicia, alElegir: () => setConsultaMin(l.plate) });
                }
                // Seguir: la chapa en alerta o, si no hay, la última que leyó este canal.
                const chapaParaSeguir = l?.plate || lecturasDe(c).find((x) => x.plate)?.plate || null;
                if (chapaParaSeguir) ops.push({ clave: "seguir", rotulo: `Seguir ${chapaParaSeguir}`, Icono: Route, alElegir: () => seguirChapa(chapaParaSeguir) });
                if (!pantalla && a) {
                    const m = metaDe(a.tipo);
                    ops.push({ clave: "real", rotulo: `${m.label}: es real`, Icono: CircleCheck, tono: "bien", separa: ops.length > 0, alElegir: () => gestionar(`d:${a.id}`, { resultado: "real" }) });
                    ops.push({ clave: "falsa", rotulo: `${m.label}: falsa alarma`, Icono: CircleX, alElegir: () => gestionar(`d:${a.id}`, { resultado: "falsa" }) });
                }
                ops.push({ clave: "abrir", rotulo: "Abrir a pantalla completa", Icono: Maximize2, separa: ops.length > 0, alElegir: () => { setGrabacionInicial(null); setAbiertaClave(c.clave); } });
                if (c.nvrId && c.ch != null) ops.push({ clave: "grabacion", rotulo: "Ver la grabación", Icono: History, alElegir: () => { setGrabacionInicial(a ? +new Date(a.ts) - 5000 : l ? +new Date(l.ts) - 15_000 : Date.now() - 60_000); setAbiertaClave(c.clave); } });
                if (!movil) ops.push({ clave: "ventana", rotulo: "Abrir en otra ventana", Icono: AppWindow, alElegir: () => { if (!abrirVentana({ canal: c.clave }, `canal-${c.clave}`, null)) setAviso("El navegador bloqueó la ventana: permití las ventanas emergentes para este sitio."); } });
                return <MenuCanal x={menuCanal.x} y={menuCanal.y} titulo={c.nombre} sub={l ? `${l.requerida ? "Requerida por la policía" : "Lista negra"} · ${l.plate}` : a ? metaDe(a.tipo).label : ubicacion(c)} opciones={ops} alCerrar={() => setMenuCanal(null)} />;
            })()}
            {/* Pasar de página: una flecha a cada costado de la grilla, no en la barra (11/12, Mauricio). */}
            {paginas > 1 && !abierta && (<>
                <button type="button" onClick={() => { setDirPag(-1); setPagina((p) => (p - 1 + paginas) % paginas); }} title={`Página anterior (${pag + 1} de ${paginas})`} aria-label="Página anterior"
                    className={"visor-panel absolute top-1/2 -translate-y-1/2 z-10 grid h-14 w-11 place-items-center rounded-full text-white/85 hover:text-white hover:scale-105 active:scale-95 transition-[transform,opacity] duration-200 left-2 opacity-55 hover:opacity-100"}><ChevronLeft size={24} /></button>
                <button type="button" onClick={() => { setDirPag(1); setPagina((p) => (p + 1) % paginas); }} title={`Página siguiente (${pag + 1} de ${paginas})`} aria-label="Página siguiente"
                    className={"visor-panel absolute top-1/2 -translate-y-1/2 z-10 grid h-14 w-11 place-items-center rounded-full text-white/85 hover:text-white hover:scale-105 active:scale-95 transition-[transform,opacity] duration-200 right-2 opacity-55 hover:opacity-100"}><ChevronRight size={24} /></button>
            </>)}
            {consultaMin && <MinInteriorDialog plate={consultaMin} open onOpenChange={(o) => { if (!o) setConsultaMin(null); }} />}
            {retirando && (
                <ConfirmarAccion id={retirando.plate} open onOpenChange={(o) => { if (!o) setRetirando(null); }}
                    title={`Retirar ${retirando.plate} de la lista negra`} etiquetaAccion="Retirar de la lista negra"
                    description={`${retirando.plate} deja de estar en la lista negra: no vuelve a dar alerta y se quita de las cámaras que la tienen cargada. Queda anotado quién la retiró y desde dónde.`}
                    onDelete={async () => { const m = await retirarLista(retirando.plate, retirando.l, `el vivo de ${retirando.canal}`); return m ? { success: false, error: m } : { success: true }; }}
                    onSuccess={() => setRetirando(null)} />
            )}
            {siguiendo && (
                <SeguimientoChapa plate={siguiendo} porque={siguiendoPorque} alCerrar={() => { setSiguiendo(null); setSiguiendoPorque(null); }}
                    alVer={(deviceId, instante) => {
                        const k = todos.find((x) => x.equipoId === deviceId);
                        if (!k) { setAviso("Esa cámara no está entre los canales de la pared."); return; }
                        setGrabacionInicial(instante); setAbiertaClave(k.clave);
                    }} />
            )}
            {!pantalla && <BandejaDeClips clips={grabados.clips} alQuitar={grabados.quitar} alReintentar={grabados.reintentar} elevada={!!abierta} />}
            <FichaCanal alSeguirChapa={seguirChapa} alGrabado={pantalla ? undefined : grabados.encolar} tecladoAjeno={!!retirando} c={abierta && senales[abierta.stream]?.estado === "sin" ? { ...abierta, sinVideo: true } as any : abierta}
                lista={abierta?.equipoId ? listas[abierta.equipoId] || null : null}
                alAlertaLista={abierta ? async (accion: AccionAlertaLista, plate: string) => {
                    const l = abierta.equipoId ? listas[abierta.equipoId] || null : null;
                    if (accion === "retirar") { setRetirando({ plate: plate || l?.plate || "", l, canal: abierta.nombre }); return null; }
                    if (!l) return "Esa alerta ya no está activa.";
                    if (accion === "aceptar") return (await gestionarAlarma(l.clave, { resultado: "real" })) ? null : NO_SE_GUARDO;
                    return desactivarLista(l, `el vivo de ${abierta.nombre}`);
                } : undefined} grabacionInicial={grabacionInicial} h265={!!h265 && (abierta ? resultados[`${abierta.clave}|directo`] !== false : true)} hls={hls}
                alerta={abierta ? alertaDe(abierta) : null} lecturas={abierta ? lecturasDe(abierta) : []}
                alCerrar={() => { setAbiertaClave(null); setOrigenClave(null); }} alMover={enPantalla.length > 1 ? mover : null}
                canales={todos} seguimiento={seguimiento} alGuardarSeguimiento={(id, n) => setSegLocal((s) => ({ ...s, [id]: n }))} puedeEditar={!!datos?.puedeEditar} alertaDe={alertaDe}
                alSeguir={(d) => { setOrigenClave(abiertaClave); setGrabacionInicial(null); setAbiertaClave(d.clave); }}
                origen={origenClave ? porClave.get(origenClave) || null : null}
                alVolverOrigen={() => { if (origenClave) { setAbiertaClave(origenClave); setOrigenClave(null); } }}
                alSoltarOrigen={() => setOrigenClave(null)}
                alVision={datos?.vision?.puedeCambiar && abierta ? () => ponerEnVision(abierta) : undefined}
                pasoVision={abierta ? pasosVision[abierta.clave] || null : null} alCerrarPaso={abierta ? () => ponerPaso(abierta.clave, null) : undefined}
                alBuscar={abierta && puedeBuscar ? (de) => setBuscar({ canal: abierta, clase: de?.clase, caja: de?.caja }) : undefined}
                alVentana={!movil && abierta ? () => { if (!abrirVentana({ canal: abierta.clave }, `canal-${abierta.clave}`, null)) setAviso("El navegador bloqueó la ventana: permití las ventanas emergentes para este sitio."); } : undefined} />

            <BuscarEnPared abierto={!!buscar} canalInicial={buscar?.canal || null} claseInicial={buscar?.clase || null} cajaInicial={buscar?.caja || null} rutas={rutasBuscar} alCerrar={() => setBuscar(null)}
                canales={canalesParaBuscar(enPantalla.length ? [...enPantalla, ...todos] : todos)} />
        </div>
    );
}

/** El menú de abajo del celular: cuatro botones con ícono y rótulo, al alcance del pulgar. */
function MenuInferior({ items }: { items: { k: string; Icono: any; rotulo: string; activo?: boolean; onClick: () => void; punto?: boolean }[] }) {
    return (
        <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-border bg-card/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]">
            <div className="grid h-[68px]" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
                {items.map((x) => (
                    <button key={x.k} type="button" onClick={x.onClick} aria-expanded={x.activo}
                        className={cn("relative flex flex-col items-center justify-center gap-1 min-w-0 px-1 text-[11px] font-semibold", tocable, x.activo ? "text-[var(--accion-en-oscuro)]" : "text-muted-foreground")}>
                        <x.Icono size={22} />
                        <span className="max-w-full truncate">{x.rotulo}</span>
                        {x.punto && <span className="absolute top-3 left-[calc(50%+8px)] h-2 w-2 rounded-full bg-[var(--mal)]" />}
                    </button>
                ))}
            </div>
        </nav>
    );
}

/** Hoja que sube desde abajo, para los menús del celular. */
function Hoja({ abierta, titulo, alCerrar, children }: { abierta: boolean; titulo: string; alCerrar: () => void; children: React.ReactNode }) {
    return (
        <AnimatePresence>
            {abierta && (<>
                <motion.button key="fondo" type="button" aria-label="Cerrar" onClick={alCerrar} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={SUAVE}
                    className="fixed inset-0 z-40 bg-black/55" />
                <motion.div key="hoja" role="dialog" aria-label={titulo} initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={SUAVE}
                    className="fixed inset-x-0 bottom-0 z-50 max-h-[75dvh] overflow-y-auto rounded-t-[14px] border-t border-border bg-card px-3 pt-2 pb-[calc(16px+env(safe-area-inset-bottom))] shadow-[var(--sombra-flotante)]">
                    <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border" />
                    <div className="flex items-center mb-1">
                        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground px-1">{titulo}</span>
                        <button type="button" onClick={alCerrar} aria-label="Cerrar" className="ml-auto grid h-10 w-10 place-items-center rounded-full hover:bg-muted"><X size={18} /></button>
                    </div>
                    {children}
                </motion.div>
            </>)}
        </AnimatePresence>
    );
}

/**
 * Lo que se ve mientras llega la lista de canales (30/10, Nico: «demora mucho en cargar con ese
 * loader feo, deseo skeleton loader o algo más premium»). Antes era una rueda en el medio de una
 * pantalla negra: no decía qué se esperaba ni cuánto faltaba. Ahora la pared ya tiene su forma —
 * las casillas de la disposición elegida, con el mismo brillo de espera que un video que arranca
 * (`.vid-surface`) — y, si tarda, dice qué está haciendo.
 */
function Esqueleto({ casillas, movil }: { casillas: number; movil: boolean }) {
    const [lento, setLento] = useState(false);
    useEffect(() => { const k = setTimeout(() => setLento(true), ESQUELETO_AVISO_MS); return () => clearTimeout(k); }, []);
    return (
        <>
            {Array.from({ length: casillas }, (_, i) => (
                <motion.div key={i} aria-hidden className={cn("vid-surface rounded-[10px] border border-border/60 relative", movil && "aspect-video")}
                    initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.35, delay: Math.min(i, 11) * 0.035, ease: [0.32, 0.72, 0, 1] }}>
                    <div className="absolute left-3 bottom-3 flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-muted-foreground/25" />
                        <span className="h-2.5 rounded-full bg-muted-foreground/20" style={{ width: `${56 + ((i * 37) % 60)}px` }} />
                    </div>
                    <span className="absolute right-3 top-3 h-4 w-10 rounded-[5px] bg-muted-foreground/15" />
                </motion.div>
            ))}
            <span className="sr-only" role="status">Cargando las cámaras</span>
            <AnimatePresence>
                {lento && (
                    <motion.div className="pointer-events-none absolute inset-0 z-20 grid place-items-center"
                        initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
                        {/* Al centro, con el isotipo, sin píldora (11/12, Mauricio: los loaders no son chips). */}
                        <div className="flex flex-col items-center gap-2.5 text-foreground/80">
                            <IsotipoAnimado size={52} titulo="Leyendo los canales de los grabadores" />
                            <span className="text-[11.5px] font-bold uppercase tracking-[0.18em]">Leyendo los canales de los grabadores</span>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </>
    );
}

/**
 * Las cámaras, en un panel al costado que NO tapa la pared (27/11): se busca, se toca una para
 * ponerla en la casilla vacía que se eligió, o se la arrastra a cualquier casilla vacía. No es un
 * cajón modal a propósito: con uno modal no se puede soltar sobre la pared.
 */
function CajonCanales({ canales, enVista, casilla, alPoner, alCerrar }: {
    canales: Canal[]; enVista: Set<string>; casilla: number | null;
    alPoner: (clave: string) => void; alCerrar: () => void;
}) {
    const [q, setQ] = useState("");
    const lista = useMemo(() => {
        const t = q.trim().toLowerCase();
        return canales.filter((c) => !t || `${c.nombre} ${c.nvr || ""}`.toLowerCase().includes(t))
            .sort((a, b) => Number(enVista.has(a.clave)) - Number(enVista.has(b.clave)) || a.nombre.localeCompare(b.nombre));
    }, [canales, q, enVista]);
    return (
        <aside className="absolute right-3 top-3 bottom-3 z-40 flex w-[320px] flex-col overflow-hidden rounded-[14px] border border-border bg-popover/95 shadow-[var(--sombra-flotante)] backdrop-blur-xl">
            <div className="flex items-center gap-2 border-b border-border px-3.5 py-3">
                <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-bold">Elegir cámara</p>
                    <p className="text-[11.5px] text-muted-foreground">{casilla != null ? "Tocá una para ponerla en la casilla, o arrastrala a otra vacía." : "Arrastrá una cámara a una casilla vacía."}</p>
                </div>
                <button type="button" onClick={alCerrar} title="Cerrar" className="grid h-8 w-8 place-items-center rounded-full hover:bg-muted"><X size={16} /></button>
            </div>
            <div className="px-3 pt-3">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o NVR" autoFocus
                    className="h-9 w-full rounded-[6px] border border-border bg-background px-3 text-[13px] outline-none focus:border-[var(--accion)]" />
            </div>
            <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
                {lista.map((c) => {
                    const ya = enVista.has(c.clave);
                    const foto = fotoDe(c, 320);
                    return (
                        <li key={c.clave}>
                            <button type="button" draggable={!ya} disabled={ya}
                                onDragStart={(e) => { e.dataTransfer.setData(TIPO_ARRASTRE, c.clave); e.dataTransfer.effectAllowed = "copy"; }}
                                onClick={() => alPoner(c.clave)}
                                className={cn("flex w-full items-center gap-2.5 rounded-[10px] p-1.5 text-left transition-colors", ya ? "opacity-45" : "cursor-grab hover:bg-muted active:cursor-grabbing")}>
                                <span className="relative h-12 w-20 shrink-0 overflow-hidden rounded-[6px] bg-neutral-900">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    {foto && <img src={foto} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />}
                                    {c.online === false && <span className="absolute inset-0 grid place-items-center bg-black/60 text-white/70"><VideoOff size={14} /></span>}
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[13px] font-semibold">{c.nombre}</span>
                                    <span className="block truncate text-[11.5px] text-muted-foreground">{ya ? "Ya está en la vista" : ubicacion(c)}</span>
                                </span>
                                {c.funcion && <span className="shrink-0 text-muted-foreground" title={c.funcion === "lpr" ? "Lee matrículas" : "Vigila una línea o una zona"}>{c.funcion === "lpr" ? <Car size={14} /> : <ShieldAlert size={14} />}</span>}
                            </button>
                        </li>
                    );
                })}
                {!lista.length && <li className="px-2 py-6 text-center text-[12.5px] text-muted-foreground">Ninguna cámara coincide.</li>}
            </ul>
        </aside>
    );
}
