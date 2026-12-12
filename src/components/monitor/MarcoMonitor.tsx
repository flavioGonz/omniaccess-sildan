"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { esVentanaDesacoplada } from "@/components/monitor/camaras/ventanas";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2, Volume2, VolumeX, WifiOff, RefreshCw, AlertTriangle, Link2Off, Cctv, ChevronUp, ChevronDown } from "lucide-react";
import { useTiempoReal } from "@/lib/tiempo-real";
import { usarDatos } from "@/lib/monitor/cliente";
import { bloqueado as audioBloqueado, habilitar as habilitarAudio } from "@/lib/sonido-monitor";
import { cn } from "@/lib/utils";
import { ZONA } from "@/lib/fechas";

/**
 * El marco de toda vista de pantalla.
 *
 * Una pantalla de pared no tiene a nadie que la mire de cerca ni que la toque. Por eso
 * lo que importa acá no es el menú (no hay) sino tres cosas: que se lea de lejos, que se
 * sepa SIEMPRE si está viva, y que arranque sola.
 *
 *  · Vitalidad: tres estados. "En vivo" (socket conectado y algún dato en el último
 *    minuto), "Reconectando" (socket caído hace menos de un minuto) y "Sin datos hace N
 *    min", que pinta el encabezado entero de ámbar: una pantalla congelada no puede
 *    confundirse con un barrio tranquilo.
 *  · Pantalla completa al primer gesto, y el cursor y los botones se esconden a los 5 s.
 *  · Oscuro fijo: el `div.dark` de afuera hace que los tokens y los `dark:` apliquen sin
 *    tocar la preferencia del panel en ese navegador.
 *  · Táctil: la misma vista puede estar en una tablet o en una pantalla táctil del puesto.
 *    Ahí no hay mouse que mover para que aparezcan los botones, así que con un puntero
 *    "grueso" (dedo) los controles quedan siempre a la vista y miden 48 px, el cursor no se
 *    esconde, y la página no se deja arrastrar ni recargar con el gesto de tirar hacia abajo.
 */

/** Sin datos ni socket por más de esto, la pantalla lo dice en ámbar. */
const SIN_DATOS_MS = 60_000;
/** Cursor y botones se esconden tras este tiempo quieto. */
const OCULTAR_CURSOR_MS = 5000;
/**
 * Cada cuánto el marco repite su propia lectura (nombre del barrio, ajustes, funciones). Era cada
 * 5 min; con las funciones de la instalación una vista apagada tiene que volver sola en un minuto.
 */
const INTERVALO_MARCO_MS = 60 * 1000;

type Ajustes = { sonido: Record<string, string>; rotacion: { vistas: string[]; segundos: number } };
type Marco = {
    barrio: string;
    /** Funciones de la instalación ya efectivas (Intrusión, Recepción y Gestión de alarmas). null = todavía no se sabe. */
    funciones: Record<string, boolean> | null;
    ajustes: Ajustes | null;
    pantalla: { enlaceId: string; vista: string } | null;
    /** Llamar cada vez que llega un dato: es lo que sostiene "En vivo". */
    latir: () => void;
    /** Hay un dedo y no un mouse: las vistas agrandan lo tocable y no dependen del hover. */
    tactil: boolean;
    /** La vista está dentro del panel (con su menú al costado), no en una pared. */
    embebido: boolean;
    conectado: boolean;
    /** El nombre de la vista para el encabezado; lo pone cada vista. */
    setTitulo: (t: string) => void;
    /** El color de toda la pantalla (encabezado incluido); lo pone la vista LPR con cada lectura. null = el normal. */
    setFondo: (c: string | null) => void;
    silencio: boolean;
    audioBloqueado: boolean;
    /** Quien mira entró al panel con el permiso del monitor de intrusión: puede confirmar y resolver desde acá. */
    puedeDecidir: boolean;
    /**
     * El lugar del encabezado, entre el título y «En vivo», donde una vista puede poner sus
     * controles (con BarraDelMarco). Lo pidió la pared de cámaras el 15/10: dos filas arriba
     * (encabezado + barra de la vista) le comían al video una franja entera.
     */
    barra: HTMLElement | null;
    setUsaBarra: (v: boolean) => void;
    /**
     * La vista necesita la barra en su propia fila, abajo, en vez de flotando arriba (la consola de
     * intrusión: tiene columnas de trabajo hasta el borde y el mouse no para nunca, así que una barra
     * flotante le taparía la cola todo el tiempo).
     */
    setBarraEnFila: (v: boolean) => void;
    /** La vista sabe verse en claro: el marco deja de forzar el tema oscuro y sigue el del operador. */
    setSigueTema: (v: boolean) => void;
};
/**
 * Si la barra está guardada: en el navegador (para que dure al recargar) y en memoria (por si el
 * navegador no deja guardar). Es un almacén chico con sus oyentes, para leerlo con
 * useSyncExternalStore: el servidor no lo sabe, y así no hay diferencia al hidratar.
 */
const CLAVE_BARRA_GUARDADA = "omni-monitor-barra-guardada";
let barraEnMemoria: boolean | null = null;
const oyentesBarra = new Set<() => void>();
const oirBarraGuardada = (f: () => void) => { oyentesBarra.add(f); return () => { oyentesBarra.delete(f); }; };
const leerBarraGuardada = (): boolean => { if (barraEnMemoria != null) return barraEnMemoria; try { return localStorage.getItem(CLAVE_BARRA_GUARDADA) === "1"; } catch { return false; } };
const guardarBarra = (v: boolean) => { barraEnMemoria = v; try { localStorage.setItem(CLAVE_BARRA_GUARDADA, v ? "1" : "0"); } catch { } oyentesBarra.forEach((f) => f()); };
/** Para useSyncExternalStore: si una ventana es desacoplada no cambia mientras vive. */
const sinCambios = () => () => { };
const Ctx = createContext<Marco | null>(null);
export const useMarco = () => { const c = useContext(Ctx); if (!c) throw new Error("useMarco fuera de MarcoMonitor"); return c; };

/**
 * Lo de adentro sólo con la función prendida (Intrusión, alarmas). Mientras no se sabe, no se dibuja:
 * una alerta de intrusión que aparece un instante y se va en una instalación sin intrusión es peor
 * que aparecer un segundo tarde donde sí está.
 */
export function SiFuncion({ id, children }: { id: string; children: React.ReactNode }) {
    const { funciones } = useMarco();
    return funciones?.[id] ? <>{children}</> : null;
}

/**
 * LAS CÁPSULAS DE LA BARRA (4/12, Nico: «esta barra superior debe ser como la que tenemos en el
 * calibrador de cámaras, con ese estilo; adaptarse a tema claro u oscuro»).
 *
 * La barra del calibrador no es una franja: son cápsulas de vidrio que flotan sobre la imagen, y lo
 * elegido es una píldora del color del texto (negra en el tema claro, blanca en el oscuro). La pared
 * de cámaras usa lo mismo: el encabezado deja de ser una franja con borde y pasa a ser UNA cápsula
 * compacta al centro, con el título, los controles de la vista y el estado (la primera versión eran
 * tres cápsulas, y Nico: «son 3 barras y queda feo, debe ser una sola compacta»). Los colores salen del tema
 * (`--popover`, `--foreground`), así que sirve igual en el panel claro, en el oscuro y en la pared.
 *
 * El desenfoque es el que ya tenía la franja (xl), no el 2xl del calibrador: acá hay video moviéndose
 * debajo todo el tiempo, y cada cuadro hay que volver a desenfocarlo.
 */
export const VIDRIO_BARRA = "pointer-events-auto border border-foreground/10 bg-popover/85 backdrop-blur-xl shadow-[var(--sombra-flotante)]";
export const CAPSULA_BARRA = `${VIDRIO_BARRA} flex h-12 items-center gap-0.5 rounded-full p-1.5`;
/** El separador fino entre grupos dentro de una cápsula. */
export const CORTE_BARRA = "mx-1 h-6 w-px shrink-0 bg-foreground/10";

/** Dibuja `children` dentro del encabezado del marco, en la misma fila que el título y la hora. */
export function BarraDelMarco({ children }: { children: React.ReactNode }) {
    const { barra, setUsaBarra } = useMarco();
    useEffect(() => { setUsaBarra(true); return () => setUsaBarra(false); }, [setUsaBarra]);
    return barra ? createPortal(children, barra) : null;
}

/**
 * `embebido` (21/10, Monitor CCTV en el menú del panel): la misma vista de pared, pero dentro del
 * panel. Ocupa el alto de su lugar en vez de la pantalla entera, no pide pantalla completa al
 * primer toque (en el panel se toca todo el tiempo), y el botón de pantalla completa agranda sólo
 * el marco, no la página con el menú.
 */
export function MarcoMonitor({ children, puedeDecidir = false, embebido = false, tituloFijo, autoOcultar = false }: {
    children: React.ReactNode; puedeDecidir?: boolean; embebido?: boolean;
    /** Embebido: el nombre de la entrada del menú (p. ej. «Monitor CCTV») en vez del de la vista. */ tituloFijo?: string;
    /**
     * La barra de arriba flota sobre la vista y se esconde sola con el mouse quieto (27/11, Nico, en
     * el Monitor CCTV: «los controles superiores deben ocultarse automáticamente»). Las cámaras ocupan
     * todo el alto; la barra vuelve al mover el mouse o tocar una tecla, y no se va mientras el mouse
     * está encima (o encima de uno de sus menús).
     */
    autoOcultar?: boolean;
}) {
    const raiz = useRef<HTMLDivElement>(null);
    const [titulo, setTitulo] = useState("");
    const [fondoPedido, setFondo] = useState<string | null>(null);
    // El color de fondo según lo que se detecta es de la pared de video (/admin/monitores → /monitor): en el
    // Monitor CCTV del panel la interfaz no se tiñe (8/12, Mauricio); la alerta ya se ve en el borde de la baldosa.
    const fondo = embebido ? null : fondoPedido;
    const [ultimoDato, setUltimoDato] = useState<number>(() => Date.now());
    const [desconectadoDesde, setDesconectadoDesde] = useState<number | null>(null);
    const [ahora, setAhora] = useState(() => Date.now());
    const [lleno, setLleno] = useState(false);
    const [quieto, setQuieto] = useState(false);
    const [sobreBarra, setSobreBarra] = useState(false);
    /* El silencio se lee del navegador DESPUÉS de montar (26/11): leerlo al crear el estado hacía que
       el servidor dibujara el parlante y el navegador el parlante tachado, y React tiraba el error
       de hidratación #418 en toda pantalla silenciada. */
    const [silencio, setSilencio] = useState(false);
    useEffect(() => { try { if (localStorage.getItem("oa.monitor.silencio") === "1") setTimeout(() => setSilencio(true), 0); } catch { } }, []);
    const [bloqueado, setBloqueado] = useState(true);
    const [tactil, setTactil] = useState(false);
    /* La hora se dibuja recién en el navegador: la del servidor (al armar la página) nunca
       coincide al segundo con la del cliente, y React lo marcaba como error de hidratación. */
    const [montado, setMontado] = useState(false);
    const [barra, setBarra] = useState<HTMLDivElement | null>(null);
    const [usaBarra, setUsaBarra] = useState(false);
    const [barraEnFila, setBarraEnFila] = useState(false);
    const [sigueTema, setSigueTema] = useState(false);
    /**
     * Una ventana desacoplada del panel (la del segundo monitor) usa el tema del panel, claro u oscuro
     * (4/12, Nico: «el monitor que abro aparte, para tener dos monitores, no se adapta al tema claro»).
     * El oscuro fijo es para la pantalla de pared, que se abre con un enlace y queda prendida todo el día.
     * Se lee con useSyncExternalStore porque el servidor no sabe qué ventana es: así no hay diferencia al hidratar.
     */
    const delPanel = useSyncExternalStore(sinCambios, esVentanaDesacoplada, () => false);
    /**
     * La barra, guardada a mano (4/12, Nico: «debe tener un ícono para ocultarla al clic»). Queda una
     * pestaña chica arriba para volver a sacarla. Se recuerda en este navegador: quien la guarda es
     * porque quiere ver las cámaras enteras, y eso no cambia al recargar.
     */
    const barraGuardada = useSyncExternalStore(oirBarraGuardada, leerBarraGuardada, () => false);
    /** La vista puso sus controles en el encabezado (la pared de cámaras): la barra va en cápsulas, como la del calibrador. */
    const capsulas = usaBarra;
    useEffect(() => { setMontado(true); }, []);
    useEffect(() => {
        try {
            const mq = window.matchMedia("(any-pointer: coarse)");
            const leer = () => setTactil(mq.matches);
            leer(); mq.addEventListener?.("change", leer);
            return () => mq.removeEventListener?.("change", leer);
        } catch { /* sin matchMedia: se asume mouse */ }
    }, []);
    const latir = useCallback(() => setUltimoDato(Date.now()), []);

    const { datos: marco, revocado } = usarDatos<{ barrio: string; ajustes: Ajustes; funciones?: Record<string, boolean>; pantalla: Marco["pantalla"] }>("/api/monitor/marco", INTERVALO_MARCO_MS, latir);

    // Cualquier evento del socket cuenta como señal de vida.
    const { conectado } = useTiempoReal("access_event", latir);
    useTiempoReal("general_detection", latir);
    useEffect(() => { if (conectado) setDesconectadoDesde(null); else setDesconectadoDesde((d) => d ?? Date.now()); }, [conectado]);

    useEffect(() => { const iv = setInterval(() => setAhora(Date.now()), 1000); return () => clearInterval(iv); }, []);

    // Pantalla completa al primer gesto; cursor oculto tras 5 s quieto.
    useEffect(() => {
        let reloj: any = null;
        const despertar = () => { setQuieto(false); clearTimeout(reloj); reloj = setTimeout(() => setQuieto(true), OCULTAR_CURSOR_MS); };
        const primerGesto = async () => {
            if (!embebido && !document.fullscreenElement) { try { await document.documentElement.requestFullscreen(); } catch { } }
            if (await habilitarAudio()) setBloqueado(false);
        };
        const cambioLleno = () => setLleno(!!document.fullscreenElement);
        // pointerdown también despierta: un dedo no genera pointermove si no arrastra.
        window.addEventListener("pointermove", despertar); window.addEventListener("pointerdown", despertar); window.addEventListener("keydown", despertar);
        window.addEventListener("pointerdown", primerGesto); window.addEventListener("keydown", primerGesto);
        document.addEventListener("fullscreenchange", cambioLleno);
        despertar(); setBloqueado(audioBloqueado());
        return () => { clearTimeout(reloj); window.removeEventListener("pointermove", despertar); window.removeEventListener("pointerdown", despertar); window.removeEventListener("keydown", despertar); window.removeEventListener("pointerdown", primerGesto); window.removeEventListener("keydown", primerGesto); document.removeEventListener("fullscreenchange", cambioLleno); };
    }, [embebido]);

    const sinDatos = ahora - ultimoDato > SIN_DATOS_MS && (!conectado || ahora - ultimoDato > SIN_DATOS_MS * 2);
    const reconectando = !conectado && !sinDatos;
    const minutosSin = Math.max(1, Math.floor((ahora - ultimoDato) / 60000));

    const valor = useMemo<Marco>(() => ({
        barrio: marco?.barrio || "OmniAccess", ajustes: marco?.ajustes || null, funciones: marco?.funciones || null, pantalla: marco?.pantalla || null,
        latir, tactil, embebido, conectado, setTitulo, setFondo, silencio, audioBloqueado: bloqueado, puedeDecidir, barra, setUsaBarra, setBarraEnFila, setSigueTema,
    }), [marco, latir, tactil, embebido, conectado, silencio, bloqueado, puedeDecidir, barra]);

    const hora = new Date(ahora).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: ZONA });
    const fecha = new Date(ahora).toLocaleDateString("es-UY", { weekday: "long", day: "numeric", month: "long", timeZone: ZONA });

    const alternarLleno = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await (embebido && raiz.current ? raiz.current : document.documentElement).requestFullscreen(); } catch { } };
    const alternarSilencio = () => { const v = !silencio; setSilencio(v); try { localStorage.setItem("oa.monitor.silencio", v ? "1" : "0"); } catch { } };

    if (revocado) {
        return (
            <div className="dark min-h-screen bg-background text-foreground grid place-items-center p-8">
                <div className="max-w-lg text-center space-y-4">
                    <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-[var(--aviso-suave)] text-[var(--aviso-texto)]"><Link2Off size={40} /></span>
                    <h1 className="text-[32px] font-bold">Este enlace ya no abre la pantalla</h1>
                    <p className="text-[18px] text-muted-foreground">Fue revocado desde el panel, o la sesión venció. Pedile a un administrador un enlace nuevo en Monitores.</p>
                    <p className="text-[14px] text-muted-foreground/70 tabular-nums">{hora}</p>
                </div>
            </div>
        );
    }

    return (
        <Ctx.Provider value={valor}>
            <div ref={raiz} className={cn("overflow-hidden relative", embebido ? "h-full" : cn("h-[100dvh]", !delPanel && !sigueTema && "dark"), " bg-background text-foreground flex flex-col select-none overscroll-none touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[background-color] duration-700", quieto && !tactil && !embebido && "cursor-none")}
                style={fondo ? ({
                    // Con una lectura en pantalla, TODA la interfaz toma su color: el fondo y también cada
                    // panel (card, muted, borde), que pasan a ser velos claros sobre ese color en vez de negro.
                    backgroundColor: fondo, "--background": fondo,
                    "--card": "rgba(255,255,255,0.07)", "--muted": "rgba(255,255,255,0.11)", "--accent": "rgba(255,255,255,0.14)",
                    "--secondary": "rgba(255,255,255,0.11)", "--border": "rgba(255,255,255,0.20)", "--input": "rgba(255,255,255,0.20)",
                    "--popover": `color-mix(in oklab, ${fondo} 85%, #000)`, "--muted-foreground": "rgba(255,255,255,0.72)",
                } as React.CSSProperties) : undefined}>
                {/* Encabezado: barrio, vista, vitalidad y reloj. En "sin datos" se pinta ENTERO de ámbar. */}
                {/* En el panel (embebido) el encabezado se achica: se lee a 50 cm, no a 4 m, y el panel
                    ya tiene su menú y su marca. El tema es el del panel (claro u oscuro), no el oscuro fijo. */}
                {/* SST (11/12, Mauricio: «subila arriba del todo, tipo overlay, sin que ocupe una fila como ahora, que le
                    quita espacio a la grilla»): la cápsula FLOTA arriba, sobre la vista, y se esconde sola con el mouse
                    quieto para no tapar los nombres de la primera fila. El 8/12 se había pedido abajo, y ocupaba su fila.
                    Una vista que la necesita en fila la pide (`setBarraEnFila`, la consola de intrusión): ahí sigue abajo,
                    y `data-abajo` hace que sus desplegables abran hacia arriba. */}
                <header onPointerEnter={() => setSobreBarra(true)} onPointerLeave={() => setSobreBarra(false)} data-abajo={capsulas && !tactil && barraEnFila ? "si" : undefined}
                    className={capsulas
                        /* En cápsula (la pared de cámaras) el encabezado no tiene fondo: es el lugar donde flota la barra. */
                        ? cn("group/barra pointer-events-none shrink-0 flex items-center px-3 h-[64px]",
                            !tactil && (barraEnFila ? "order-last" : "absolute inset-x-0 top-0 z-[70] transition-[transform,opacity] duration-300 ease-out"),
                            // Con un menú abierto no se esconde: se estaría yendo de abajo de la mano.
                            !barraEnFila && !tactil && quieto && !sobreBarra && !sinDatos && !barraGuardada && "-translate-y-full opacity-0 has-[[data-flotante]]:translate-y-0 has-[[data-flotante]]:opacity-100",
                            // Guardada: no ocupa lugar ni se esconde sola; queda la pestaña, siempre a mano.
                            barraGuardada && (tactil || barraEnFila ? "!h-0 relative z-40" : "!h-0"))
                        : cn("shrink-0 flex items-center border-b transition-colors", embebido ? "gap-3 px-4 h-[52px]" : "gap-4 lg:gap-5 px-4 lg:px-6 h-[50px]",
                            sinDatos ? "bg-[var(--aviso)] text-[#16120a] border-transparent" : fondo ? "bg-black/20 border-white/15" : "bg-card/60 border-border",
                            autoOcultar && !tactil && "absolute inset-x-0 top-0 z-40 backdrop-blur-xl shadow-[var(--sombra-flotante)] transition-[transform,opacity] duration-300",
                            autoOcultar && !tactil && !sinDatos && !fondo && "bg-card/85",
                            autoOcultar && !tactil && quieto && !sobreBarra && !sinDatos && "-translate-y-full opacity-0 pointer-events-none")}>
                    {capsulas ? (
                        /* UNA sola cápsula, al centro: qué pantalla es, los controles de la vista, y el estado con la
                           hora y los botones del marco. Lo que anda bien no se anuncia: «en vivo» es un punto verde;
                           sólo cuando reconecta o se queda sin datos aparece el texto, en ámbar. */
                        <>
                        {/* Guardada: la cápsula sigue montada (los controles de la vista viven adentro) pero no se ve;
                            en su lugar queda la pestaña para volver a sacarla. */}
                        {barraGuardada && (
                            <button type="button" onClick={() => guardarBarra(false)} title="Mostrar la barra" aria-label="Mostrar la barra"
                                className={cn(VIDRIO_BARRA, "absolute left-1/2 grid h-6 w-12 -translate-x-1/2 place-items-center text-foreground/70 hover:text-foreground", tactil || !barraEnFila ? "top-0 rounded-b-[10px] border-t-0" : "bottom-0 rounded-t-[10px] border-b-0")}>
                                {tactil || !barraEnFila ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                            </button>
                        )}
                        <div className={cn(CAPSULA_BARRA, "mx-auto min-w-0 max-w-full", tactil && "h-auto min-h-12", barraGuardada && "hidden")}>
                            <span title={embebido ? valor.barrio : titulo || undefined} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-foreground/[0.07] text-foreground/80"><Cctv size={16} /></span>
                            <span className="hidden xl:inline max-w-[200px] truncate pl-1.5 pr-1 text-[13px] font-bold">{embebido ? tituloFijo || titulo || "Monitor" : valor.barrio}</span>
                            <span className={CORTE_BARRA} />
                            <div ref={setBarra} className="flex min-w-0 items-center" />
                            <span className={CORTE_BARRA} />
                            {sinDatos ? <span className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--aviso)] px-2.5 text-[11.5px] font-bold text-[#16120a]"><AlertTriangle size={14} /> Sin datos hace {minutosSin} min</span>
                                : reconectando ? <span className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 text-[11.5px] font-bold text-[var(--aviso-texto)]"><RefreshCw size={13} className="animate-spin" /> Reconectando</span>
                                    : <span title="En vivo" aria-label="En vivo" className="grid h-9 w-5 shrink-0 place-items-center"><span className="h-2 w-2 rounded-full bg-[var(--bien)] animate-pulse" /></span>}
                            {/* En el panel la hora no va (12/12, Mauricio: compactar la barra del Monitor CCTV): ahí está el reloj de la computadora. */}
                            {!embebido && <span className="shrink-0 px-1.5 text-[14px] font-bold leading-none tabular-nums" suppressHydrationWarning>{montado ? hora : "--:--:--"}</span>}
                            <button onClick={alternarSilencio} title={silencio ? "Activar sonido" : "Silenciar esta pantalla"} aria-label={silencio ? "Activar sonido" : "Silenciar"}
                                className={cn("grid shrink-0 place-items-center rounded-full text-foreground/65 hover:bg-foreground/[0.08] hover:text-foreground active:scale-95 transition-transform duration-150", tactil ? "h-12 w-12" : "h-9 w-9")}>{silencio ? <VolumeX size={tactil ? 22 : 16} /> : <Volume2 size={tactil ? 22 : 16} />}</button>
                            <button onClick={alternarLleno} title={lleno ? "Salir de pantalla completa" : "Pantalla completa"} aria-label="Pantalla completa"
                                className={cn("grid shrink-0 place-items-center rounded-full text-foreground/65 hover:bg-foreground/[0.08] hover:text-foreground active:scale-95 transition-transform duration-150", tactil ? "h-12 w-12" : "h-9 w-9")}>{lleno ? <Minimize2 size={tactil ? 22 : 16} /> : <Maximize2 size={tactil ? 22 : 16} />}</button>
                            <button onClick={() => guardarBarra(true)} title="Ocultar la barra (queda una pestaña en el borde para volver a mostrarla)" aria-label="Ocultar la barra"
                                className={cn("grid shrink-0 place-items-center rounded-full text-foreground/65 hover:bg-foreground/[0.08] hover:text-foreground active:scale-95 transition-transform duration-150", tactil ? "h-12 w-12" : "h-9 w-9")}>{tactil ? <ChevronUp size={22} /> : <ChevronDown size={16} />}</button>
                        </div>
                        </>
                    ) : (<>
                    <div className={cn("min-w-0 flex items-baseline gap-3", usaBarra && "md:shrink-0 md:max-w-[300px]")}>
                        {embebido ? (
                            <>
                                <span className="text-[16px] font-bold tracking-[-0.01em] truncate">{tituloFijo || titulo || "Monitor"}</span>
                                <span className={cn("text-[12px] truncate", sinDatos ? "opacity-80" : "text-muted-foreground")}>{valor.barrio}</span>
                            </>
                        ) : (
                            <>
                                <span className="text-[18px] font-bold tracking-[-0.01em] truncate">{valor.barrio}</span>
                                {titulo && <span className={cn("text-[15px] font-semibold truncate", sinDatos ? "opacity-80" : "text-muted-foreground")}>· {titulo}</span>}
                            </>
                        )}
                    </div>
                    {/* Los controles de la vista, si los pone (BarraDelMarco). Fuera de escritorio no: en
                        un celular no entran en la fila, y la vista los lleva abajo. */}
                    <div ref={setBarra} className={cn("min-w-0 flex-1 items-center", usaBarra ? "hidden md:flex" : "hidden")} />
                    <div className={cn("ml-auto flex items-center gap-2 font-bold whitespace-nowrap", embebido ? "text-[11px] uppercase tracking-[0.1em]" : "text-[12px] lg:text-[13px] uppercase tracking-[0.12em]", usaBarra && "md:ml-0", !sinDatos && (reconectando ? "text-[var(--aviso-texto)]" : "text-[var(--bien-texto)]"))}>
                        {sinDatos ? <><AlertTriangle size={embebido ? 15 : 18} /> Sin datos hace {minutosSin} min</>
                            : reconectando ? <><RefreshCw size={embebido ? 13 : 15} className="animate-spin" /> Reconectando</>
                                : <><span className={cn("rounded-full bg-[var(--bien)] animate-pulse", embebido ? "h-2 w-2" : "h-2.5 w-2.5")} /> En vivo</>}
                    </div>
                    <div className="flex items-baseline gap-3 tabular-nums">
                        {!embebido && <span className={cn("hidden text-[14px] capitalize whitespace-nowrap", usaBarra ? "min-[2200px]:inline" : "lg:inline", sinDatos ? "opacity-80" : "text-muted-foreground")} suppressHydrationWarning>{montado ? fecha : ""}</span>}
                        {!embebido && <span className="font-bold leading-none text-[22px] lg:text-[24px]" suppressHydrationWarning>{montado ? hora : "--:--:--"}</span>}
                    </div>
                    <div className={cn("flex items-center gap-1 transition-opacity duration-300", quieto && !tactil && !embebido ? "opacity-0" : "opacity-100")}>
                        <button onClick={alternarSilencio} title={silencio ? "Activar sonido" : "Silenciar esta pantalla"} aria-label={silencio ? "Activar sonido" : "Silenciar"}
                            className={cn("grid place-items-center rounded-xl hover:bg-accent active:scale-95 active:bg-accent transition-transform duration-150", tactil ? "h-12 w-12" : embebido ? "h-8 w-8 rounded-lg" : "h-9 w-9 rounded-lg")}>{silencio ? <VolumeX size={tactil ? 24 : embebido ? 16 : 18} /> : <Volume2 size={tactil ? 24 : embebido ? 16 : 18} />}</button>
                        <button onClick={alternarLleno} title={lleno ? "Salir de pantalla completa" : "Pantalla completa"} aria-label="Pantalla completa"
                            className={cn("grid place-items-center rounded-xl hover:bg-accent active:scale-95 active:bg-accent transition-transform duration-150", tactil ? "h-12 w-12" : embebido ? "h-8 w-8 rounded-lg" : "h-9 w-9 rounded-lg")}>{lleno ? <Minimize2 size={tactil ? 24 : embebido ? 16 : 18} /> : <Maximize2 size={tactil ? 24 : embebido ? 16 : 18} />}</button>
                    </div>
                    </>)}
                </header>
                {bloqueado && !silencio && (
                    <div className={cn("shrink-0 bg-[var(--info-suave)] text-[var(--info-texto)] font-semibold text-center", embebido ? "text-[12px] py-1" : "text-[15px] py-1.5")}>{embebido ? "Tocá la pantalla para habilitar el sonido" : "Tocá la pantalla para habilitar el sonido y la pantalla completa"}</div>
                )}
                <main className="flex-1 min-h-0 relative overflow-y-auto overscroll-contain">{children}</main>
                {!conectado && (
                    <div className={cn(embebido ? "absolute" : "fixed", "bottom-4 left-4 z-30")} ><div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-card border border-border text-[14px] text-muted-foreground"><WifiOff size={16} /> Sin conexión en vivo: se actualiza por consulta</div></div>
                )}
            </div>
        </Ctx.Provider>
    );
}
