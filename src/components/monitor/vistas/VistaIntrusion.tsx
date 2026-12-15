"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { MonitorUp, Search, Megaphone, PencilRuler, Server, Clock, Camera, ShieldAlert, ShieldCheck, ShieldQuestion, PanelRightOpen, Maximize2, ChevronRight, ChevronLeft, Ban, PlayCircle, ScanEye } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { useMarco, BarraDelMarco } from "@/components/monitor/MarcoMonitor";
import { fondoDe, type TonoFondo } from "@/lib/monitor/fondos";
import { usarDatos, hace, horaCorta, usarReloj } from "@/lib/monitor/cliente";
import { useTiempoReal } from "@/lib/tiempo-real";
import { CanalEnAlarma } from "@/components/intrusion/CanalEnAlarma";
import { GeomOverlay, metaDe, type Geom } from "@/components/intrusion/comun";
import { ResumenArmado } from "@/components/intrusion/HorarioArmado";
import { SUAVE, tocable, Ampliada, CajonPared } from "@/components/monitor/tactil";
import { BarraOperador } from "@/components/monitor/BarraOperador";
import { sonar } from "@/lib/sonido-monitor";
import { ackAlarms, setAttending, reclasificarComoFalsa, marcarDeteccion, tomarGestion } from "@/app/actions/detections";
import { getImagePath } from "@/lib/image-path";
import { fecha } from "@/lib/fechas";
import { conAncho } from "@/lib/ancho-foto";
import { AnalisisDeteccion } from "@/components/intrusion/AnalisisDeteccion";
import { VerGrabacion } from "@/components/video/VerGrabacion";
import { cn } from "@/lib/utils";
import { CapaAnalisis } from "@/components/vision/CapaAnalisis";
import { geomDeIntrusion, VEREDICTOS } from "@/lib/vision-capa";
import type { Verificacion } from "@/lib/verificacion";
import { TiraSitios, type SitiosVista } from "@/components/intrusion/TiraSitios";
import { FichaDeteccion as FichaGrande } from "@/components/intrusion/FichaDeteccion";
import { toast } from "@/lib/avisos";
import { BotonDisuadir, Hablar } from "@/components/intrusion/Disuasion";
import { Calibrador } from "@/components/calibrador/Calibrador";
import { getAnalyticsGeometryBatch } from "@/app/actions/detections";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ventanaFichaActual } from "@/lib/clip-evento";
import { IsotipoAnimado } from "@/components/brand/CargaOmni";
import { Vivo, vivoDe, reproduceH265, usaHls } from "@/components/monitor/camaras/piezas";

/**
 * La vista Intrusión de la pared y de la pantalla táctil del puesto.
 *
 * Calma cuando no pasa nada: el mosaico de las cámaras de intrusión con su línea, su zona y
 * el armado de cada regla. Cuando pasa algo, el canal en alarma toma el overlay rojo (la misma
 * pieza que el panel) y crece; las demás se corren.
 *
 * Hasta el 9/10 era sólo para mirar: nada se tocaba, la franja de la derecha no se movía y
 * la ventana de alerta tapaba todo sin forma de cerrarla. Ahora responde al dedo igual que
 * Control LPR (lo compartido vive en monitor/tactil):
 *
 *  · Sin fila de números arriba (9/10: ocupaba un sexto de la pantalla y no decía nada que
 *    no dijeran el canal en rojo y los filtros de la franja, que llevan su cuenta).
 *  · Tocar un canal abre la ficha de la cámara: el vivo grande con su línea, si está armada,
 *    cuántas lleva hoy y sus últimas detecciones.
 *  · La franja se desliza y cada detección abre su ficha: la captura, la hora exacta, su
 *    estado, la grabación de ese momento y el análisis (indicios y el mapa con el cruce).
 *  · Las fichas se cierran solas al minuto sin tocar.
 *
 * Lo que sigue siendo del panel: aceptar o resolver una alarma. Una pantalla de pared entra
 * con un enlace de sólo lectura y no decide nada.
 */

/** Cada cuánto se repite la consulta completa; el socket adelanta lo urgente, y esto es lo que hace que una alarma aceptada en el panel se apague acá. */
const INTERVALO_MS = 15_000;
/** Cadencia del snapshot de cada canal: más lenta sin alarma, para no castigar las cámaras. */
const SNAPSHOT_CALMA_MS = 8000;
const SNAPSHOT_ALARMA_MS = 4000;
/** El vivo de la ficha: una sola cámara, se puede mirar más seguido. */
const SNAPSHOT_FICHA_MS = 2000;
/** Cada cuánto vuelve a sonar una alarma en modo "repetir". */
const REPETIR_MS = 8000;
/** Sin tocar nada este tiempo, la ficha se cierra. */
const FICHA_SE_CIERRA_MS = 60_000;
/** Espacio entre baldosas. */
const HUECO = 12;
/** Más angosta que esto, una baldosa no se lee a 3 m: si no entran todas, el mosaico pasa de página. */
const BALDOSA_MIN = 300;
/** Cada cuánto pasa de página el mosaico (no pasa mientras hay una alarma o una ficha abierta). */
const PAGINA_MS = 15_000;

/**
 * Cuántas columnas y filas, y de qué alto, para que entren `n` baldosas 16:9 en `ancho`×`alto`
 * (la grande ocupa 2×2). Prueba de menos a más columnas y se queda con la primera en que entran
 * todas: la de baldosas más grandes. Si no entran ni con baldosas de BALDOSA_MIN, devuelve cuántas
 * van por página. Antes eran `auto-rows-fr` con a lo sumo 4 columnas: con 45 cámaras, 12 filas de
 * 55 px.
 */
function medirMosaico(ancho: number, alto: number, n: number, conGrande: boolean) {
    const celdas = n + (conGrande ? 3 : 0);
    const maxCols = Math.max(1, Math.floor((ancho + HUECO) / (BALDOSA_MIN + HUECO)));
    const filasQueEntran = (c: number) => { const w = (ancho - HUECO * (c - 1)) / c; return { w, f: Math.max(1, Math.floor((alto + HUECO) / (w * 9 / 16 + HUECO))) }; };
    for (let c = 1; c <= maxCols; c++) {
        const { w, f } = filasQueEntran(c);
        if (conGrande && (c < 2 || f < 2)) continue;
        if (c * f >= celdas) {
            const filas = Math.max(conGrande ? 2 : 1, Math.ceil(celdas / c));
            // Las filas estiran hasta llenar el alto, pero sin pasar de un 16:9 un poco más alto.
            const h = Math.min((alto - HUECO * (filas - 1)) / filas, w * 9 / 16 * 1.25);
            return { cols: c, filas, alto: h, porPagina: n };
        }
    }
    const c = Math.max(conGrande ? 2 : 1, maxCols);
    const { w, f } = filasQueEntran(c);
    const filas = Math.max(conGrande ? 2 : 1, f);
    const h = Math.min((alto - HUECO * (filas - 1)) / filas, w * 9 / 16 * 1.25);
    return { cols: c, filas, alto: h, porPagina: Math.max(1, c * filas - (conGrande ? 3 : 0)) };
}

/** El tamaño de un elemento, al píxel, siguiendo sus cambios. */
function useTamano<T extends HTMLElement>() {
    const ref = useRef<T>(null);
    const [t, setT] = useState({ w: 0, h: 0 });
    useEffect(() => {
        const el = ref.current; if (!el) return;
        const ro = new ResizeObserver(([e]) => setT({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, t] as const;
}

type Det = { id: string; deviceId: string | null; deviceName: string | null; nvrName?: string | null; ch?: number | null; type: string; snapshotPath: string | null; timestamp: string; acknowledged?: boolean; ackKind?: string | null; label?: string | null;
    /** Lo que vio omni-vision en la captura y su veredicto (vision-analisis.js → lib/verificacion). */
    verif?: Verificacion | null;
    /** Quién lo tiene tomado (él o su cliente), y si soy yo: lo pone la vista con lo que dijo el servidor. */
    dueno?: string | null; mio?: boolean };
/** Una verificación tarda unos segundos (cola de vision-worker): antes de esto se dice «verificando», después «sin verificar». */
const VERIFICANDO_MS = 2 * 60_000;

/** El veredicto de omni-vision, como pastilla. Nunca decide: la alarma la acepta una persona. */
/** omni-vision todavía la está mirando: sin veredicto, con foto posible y dentro del plazo. */
const verificando = (d: Det) => !d.verif?.veredicto && d.verif?.estado !== "SIN_FOTO" && d.verif?.estado !== "ERROR" && Date.now() - +new Date(d.timestamp) <= VERIFICANDO_MS;
function Veredicto({ d, grande }: { d: Det; grande?: boolean }) {
    const v = d.verif?.veredicto ? VEREDICTOS[d.verif.veredicto] : null;
    const cls = grande ? "px-3 py-1 text-[13px]" : "px-2 py-0.5 text-[11px]";
    if (!v) {
        if (d.verif?.estado === "SIN_FOTO" || d.verif?.estado === "ERROR" || Date.now() - +new Date(d.timestamp) > VERIFICANDO_MS) return null;
        return <span className={cn("inline-flex items-center gap-1 rounded-full border border-white/25 bg-black/50 text-white/80 font-semibold", cls)}><Loader2 size={grande ? 13 : 10} className="animate-spin" /> verificando</span>;
    }
    return <span className={cn("inline-flex items-center gap-1 rounded-full border font-bold uppercase", cls, `chip-${v.tono}`)}><ScanEye size={grande ? 14 : 11} /> {v.rotulo}</span>;
}
type Cam = { clienteId?: string | null; id: string; name: string; nvrName: string | null; ch: number | null; geom: Geom | null; horarios: any; ultima: Det | null };
type Alarma = { deviceId: string; id: string; type: string; ts: string; /** A esa cámara la alcanza un silencio: se ve y queda pendiente, pero no suena ni pone la pared en rojo. */ silenciada?: boolean };
type Hoy = { total: number; reales: number; falsas: number };
type Datos = { camaras: Cam[]; pendientes: Alarma[]; atendiendo: string[]; franja: Det[]; ahora: string; hoy?: Hoy; incompleto?: boolean; sitios?: SitiosVista | null;
    /** Cuántas veces disparó cada cámara en la última hora con el sitio armado (sólo la consola). */
    ruido?: Record<string, number>;
    /** Colas de operadores (14/12): quién soy, si puedo quitarle un cliente a otro, qué cliente tiene quién, y el dueño de cada detección. */
    equipo?: import("@/components/monitor/BarraOperador").Companero[] | null; yo?: string | null; esAdmin?: boolean; tomados?: Record<string, { operador: string; desde: string; auto?: boolean; visto?: boolean }>; colas?: { reparto: boolean; escalar: boolean } | null; operadores?: Record<string, string> };
/** Desde cuántos disparos por hora una cámara se marca como ruidosa. */
const RUIDOSA_POR_HORA = 8;

/*
 * La franja ya no es «todo, por hora» (11/12, Mauricio: mejorar mucho esta sección). Con 500 eventos
 * por hora en los picos, una lista cronológica entierra en segundos lo que importa. Dos cambios:
 *
 *  · EPISODIOS: los disparos seguidos de una misma cámara son un solo renglón con su cuenta («×5 ·
 *    09:44–09:49»). Lo representa el más fuerte según omni-vision y, a igualdad, el más nuevo.
 *  · PRIORIDAD: arriba lo que está sin atender y omni-vision confirmó; después «hay alguien»; después
 *    lo que todavía se está verificando; abajo, atenuado, lo que no muestra a nadie. Lo ya decidido
 *    (real o falsa) va al final, por hora. omni-vision ordena y atenúa: nunca saca nada de la lista.
 */
/** Dos disparos de la misma cámara con menos de esto entre sí son el mismo episodio. */
const EPISODIO_MS = 3 * 60_000;
type Episodio = { clave: string; rep: Det; todos: Det[]; desde: string; hasta: string; rango: number };
const FUERZA: Record<string, number> = { CONFIRMADA: 0, PRESENTE: 1, ANIMAL: 3, NADA: 3 };
/** 0 confirmada · 1 hay alguien · 2 sin veredicto todavía · 3 no se ve a nadie (o un animal). */
const fuerzaDe = (d: Det) => (d.verif?.veredicto ? FUERZA[d.verif.veredicto] ?? 2 : 2);
function episodiosDe(lista: Det[]): Episodio[] {
    const orden = [...lista].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const abiertos = new Map<string, Det[]>(), grupos: Det[][] = [];
    for (const d of orden) {
        const k = d.deviceId || d.id, g = abiertos.get(k);
        // Mismo episodio: misma cámara, pegado en el tiempo y con el mismo estado de atención (lo pendiente no se esconde detrás de lo ya decidido).
        if (g && +new Date(g[g.length - 1].timestamp) - +new Date(d.timestamp) <= EPISODIO_MS && !!g[0].acknowledged === !!d.acknowledged) g.push(d);
        else { const n = [d]; abiertos.set(k, n); grupos.push(n); }
    }
    return grupos.map((g) => {
        const rep = [...g].sort((a, b) => fuerzaDe(a) - fuerzaDe(b) || b.timestamp.localeCompare(a.timestamp))[0];
        // Lo decidido va al final (4); lo pendiente, por lo que vio omni-vision.
        return { clave: g[0].id, rep, todos: g, desde: g[g.length - 1].timestamp, hasta: g[0].timestamp, rango: rep.acknowledged ? 4 : fuerzaDe(rep) };
    }).sort((a, b) => a.rango - b.rango || b.hasta.localeCompare(a.hasta));
}
type Filtro = "todas" | "pendientes" | "reales" | "falsas" | "vision" | "mias" | "libres" | "ajenas";

const FILTROS: { v: Filtro; l: string }[] = [{ v: "todas", l: "Todas" }, { v: "mias", l: "Míos" }, { v: "libres", l: "Sin dueño" }, { v: "ajenas", l: "De otros" }, { v: "pendientes", l: "Sin confirmar" }, { v: "vision", l: "Con alguien" }, { v: "reales", l: "Reales" }, { v: "falsas", l: "Falsas" }];
const CLASE: Record<string, string> = { human: "Persona", vehicle: "Vehículo" };

/** El estado de una detección, en el mismo idioma que el panel. */
const estadoDe = (d: Det) => !d.acknowledged
    ? { t: "Sin confirmar", c: "chip-aviso", Ic: ShieldQuestion }
    : d.ackKind === "false" ? { t: "Falsa", c: "chip-quieto", Ic: Ban }
        // Lo que llegó con el sitio desarmado se guarda «aceptado», pero nadie lo confirmó: no es «real» (11/12).
        : d.ackKind === "desarmado" ? { t: "Desarmado", c: "chip-quieto", Ic: ShieldQuestion } : { t: "Real", c: "chip-mal", Ic: ShieldAlert };
/** «Con alguien»: omni-vision vio una persona o un vehículo (confirmada o «hay alguien»). */
const pasa = (d: Det, f: Filtro) => f === "todas" ? true : f === "mias" ? !!d.mio && !d.acknowledged : f === "libres" ? !d.acknowledged && !d.dueno : f === "ajenas" ? !d.acknowledged && !!d.dueno && !d.mio : f === "vision" ? d.verif?.veredicto === "CONFIRMADA" || d.verif?.veredicto === "PRESENTE" : f === "pendientes" ? !d.acknowledged : f === "reales" ? d.acknowledged && d.ackKind !== "false" && d.ackKind !== "desarmado" : d.acknowledged && d.ackKind === "false";
/** La captura de la detección al ancho en que se ve; si no tiene, la foto de la cámara. */
const fotoDe = (d: Det, ancho = 480) => conAncho(getImagePath(d.snapshotPath), ancho) || (d.deviceId ? `/api/snapshot/${d.deviceId}?w=${ancho}&t=${d.id}` : null);
const fotoGrande = (d: Det) => getImagePath(d.snapshotPath) || (d.deviceId ? `/api/snapshot/${d.deviceId}?t=${d.id}` : null);

/** Los nombres que vienen de un NVR traen a veces entidades HTML («Ext. -&gt; Fco. Simon»). */
const legible = (t: string | null | undefined) => String(t ?? "").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&");

/**
 * Un canal del mosaico. `compacta`: la baldosa es chica (muchas cámaras) y lleva sólo el nombre y
 * la última detección, en una línea cada uno — el 23/10 con 45 cámaras las baldosas medían 55 px de
 * alto y el nombre, el estado y la barra de abajo se pisaban.
 */
function Canal({ cam, pendientes, confirmada, grande, compacta, alTocar }: { cam: Cam; pendientes: Alarma[]; confirmada: boolean; grande: boolean; compacta: boolean; alTocar: () => void }) {
    const enAlarma = pendientes.length > 0 || confirmada;
    const [k, setK] = useState(0);
    useEffect(() => { const iv = setInterval(() => setK((x) => x + 1), enAlarma ? SNAPSHOT_ALARMA_MS : SNAPSHOT_CALMA_MS); return () => clearInterval(iv); }, [enAlarma]);
    const m = cam.ultima ? metaDe(cam.ultima.type) : null;
    const nombre = legible(cam.name);
    return (
        <motion.button type="button" layout onClick={alTocar} aria-label={`Ver la cámara ${nombre}`} transition={{ type: "spring", stiffness: 260, damping: 30 }}
            className={cn("relative min-h-0 min-w-0 rounded-xl overflow-hidden bg-neutral-900 ring-1 ring-white/10 text-left", tocable, grande ? "col-span-2 row-span-2" : "", enAlarma && "ring-2 ring-[var(--mal)]")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/snapshot/${cam.id}?w=${grande ? 960 : 640}&t=${k}`} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
            <GeomOverlay geom={cam.geom} alert={enAlarma} />
            {enAlarma && (
                <CanalEnAlarma escala={grande ? "pared" : "panel"} estado={pendientes.length ? "pendiente" : "confirmada"}
                    tipo={pendientes.length ? metaDe(pendientes[0].type).label : m ? m.label : "Intrusión"}
                    desde={pendientes.length ? pendientes[0].ts : cam.ultima?.timestamp || null} eventos={pendientes.length}
                    camara={`${nombre}${cam.nvrName ? ` · ${cam.nvrName}` : ""}${cam.ch != null ? ` · CH ${cam.ch}` : ""}`} />
            )}
            <div className={cn("absolute top-0 inset-x-0 bg-gradient-to-b from-black/85 via-black/40 to-transparent z-[42]", compacta ? "px-3 pt-2 pb-5" : "px-4 pt-3 pb-8")}>
                <div className={cn("font-bold text-white drop-shadow leading-tight truncate", grande ? "text-[28px]" : compacta ? "text-[15px]" : "text-[19px]")}>{nombre}</div>
                {!compacta && cam.nvrName && <div className="mt-0.5 text-[13px] text-white/70 truncate inline-flex items-center gap-1 max-w-full"><Server size={12} className="shrink-0" /> {cam.nvrName}{cam.ch != null ? ` · CH ${cam.ch}` : ""}</div>}
                {!compacta && cam.horarios && <div className="mt-1 [&_span]:!text-[12px]"><ResumenArmado h={cam.horarios} /></div>}
            </div>
            {!enAlarma && (
                <div className={cn("absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 to-transparent flex items-center gap-1.5 text-white/80 z-[42] min-w-0", compacta ? "px-3 pt-4 pb-1.5 text-[12px]" : "px-4 pt-6 pb-2.5 text-[14px]")}>
                    {cam.ultima && m
                        ? <><m.Icon size={compacta ? 12 : 15} className={cn("shrink-0", m.cls.split(" ")[0])} /> <span className="font-semibold truncate">{m.label}</span> <span className="text-white/55 tabular-nums whitespace-nowrap">· {horaCorta(cam.ultima.timestamp)}{compacta ? "" : ` · ${hace(cam.ultima.timestamp)}`}</span></>
                        : <span className="text-white/45 truncate">Sin detecciones</span>}
                    {!compacta && <span className="ml-auto grid h-9 w-9 place-items-center rounded-lg bg-black/45 text-white/85 shrink-0" aria-hidden><PanelRightOpen size={16} /></span>}
                </div>
            )}
        </motion.button>
    );
}

/** Un renglón de la franja: la captura, qué fue, de qué cámara, la hora exacta y su estado. */
function Renglon({ d, geom, alTocar, veces = 1, desde, hasta, tenue }: { d: Det; geom?: Geom | null; alTocar: () => void; veces?: number; desde?: string; hasta?: string; tenue?: boolean }) {
    const m = metaDe(d.type);
    const e = estadoDe(d);
    const foto = fotoDe(d, 400);
    // Desde el primer disparo del episodio (usarReloj, arriba, vuelve a pintar cada tanto).
    const esperaMin = Math.max(0, Math.floor((Date.now() - +new Date(desde || d.timestamp)) / 60_000));
    return (
        <motion.button type="button" layout="position" onClick={alTocar} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={SUAVE}
            className={cn("relative w-full rounded-xl overflow-hidden bg-neutral-900 ring-1 aspect-[16/7] shrink-0 text-left", tocable,
                // Sin atender y con alguien a la vista: se nota desde lejos. Sin nadie: atenuado, pero sigue ahí.
                !d.acknowledged && d.verif?.veredicto === "CONFIRMADA" ? "ring-2 ring-[var(--mal)]" : "ring-white/10", tenue && "opacity-55 saturate-50")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {foto && <img src={foto} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />}
            {foto && d.verif?.analisis && <CapaAnalisis analisis={d.verif.analisis} geom={geomDeIntrusion(geom)} ajuste="cover" etiquetas={false} />}
            <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
            <span className="absolute top-2 left-2"><Veredicto d={d} /></span>
            {d.acknowledged ? (
                <span className={cn("absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-bold uppercase", e.c)}><e.Ic size={11} /> {e.t}</span>
            ) : (
                // El reloj de atención: cuánto lleva sin que nadie decida. Sube de tono solo (2 y 5 minutos).
                <span className={cn("absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-bold uppercase tabular-nums",
                    esperaMin >= 5 ? "chip-mal animate-pulse" : esperaMin >= 2 ? "chip-aviso" : e.c)}><Clock size={11} /> sin atender{esperaMin >= 1 ? ` · ${esperaMin < 60 ? `${esperaMin} min` : `${Math.floor(esperaMin / 60)} h`}` : ""}</span>
            )}
            <div className={cn("absolute bottom-2 left-3", veces > 1 ? "right-14" : "right-3")}>
                <div className="flex items-center gap-1.5 text-[14px] font-bold text-white"><m.Icon size={14} className={m.cls.split(" ")[0]} /> {m.label}{d.label && CLASE[d.label] ? <span className="font-semibold text-white/70">· {CLASE[d.label]}</span> : null}</div>
                <div className="text-[12.5px] text-white/75 truncate">{legible(d.deviceName) || "—"} · <span className="tabular-nums font-semibold text-white/90">{veces > 1 && desde ? `${horaCorta(desde)}–` : ""}{horaCorta(hasta || d.timestamp)}</span> · {hace(hasta || d.timestamp)}</div>
            </div>
            {veces > 1 && <span className="absolute bottom-2 right-2 min-w-[30px] h-[26px] px-2 rounded-full bg-black/70 border border-white/25 text-white text-[13px] font-bold tabular-nums grid place-items-center" title={`${veces} detecciones seguidas de esta cámara`}>×{veces}</span>}
        </motion.button>
    );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
 * LA CONSOLA DE ESCRITORIO (11/12, Mauricio, con la foto del puesto de SST: «está diseñado muy
 * táctil; en esta instancia no es táctil, no lo necesitamos»).
 *
 * El puesto es un monitor de escritorio a un brazo de distancia, con mouse y teclado, y las cámaras
 * ya están en vivo en los monitores de al lado. Entonces esta pantalla no repite el mosaico: es la
 * mesa donde se deciden los eventos. Tres columnas —la cola, el evento elegido, la decisión— en
 * tamaños de escritorio, sin cajones que se cierran solos ni ventanas que tapan todo.
 *
 *  · Un evento nuevo NO abre una ventana: entra en la cola, suena y, si nadie está trabajando otro
 *    (30 s sin tocar nada), queda elegido. El rojo es el borde y la cabecera, no la pantalla entera.
 *  · Teclado: ↑ ↓ recorren · A real · F falsa · T tomar · S silenciar la cámara · C clip · Enter ficha.
 *  · Clic derecho en un renglón: las mismas acciones.
 *
 * La vista táctil de arriba queda para las pantallas que se tocan (useMarco().tactil).
 * ───────────────────────────────────────────────────────────────────────────────────────────── */
const SIGUE_SOLA_MS = 30_000;
/** El color del ícono del tipo de evento sobre un PANEL (no sobre imagen): los de `metaDe` son tonos claros pensados para ir encima de la foto y en tema claro no se leen. */
const TINTA_EN_PANEL: Record<string, string> = { "text-red-300": "text-[var(--mal-texto)]", "text-amber-300": "text-[var(--aviso-texto)]", "text-sky-300": "text-[var(--info-texto)]", "text-slate-300": "text-muted-foreground" };
const TECLA = "inline-grid place-items-center min-w-[18px] h-[18px] px-1 rounded border border-foreground/20 bg-foreground/5 text-[10px] font-bold text-foreground/70 leading-none";

/**
 * El esqueleto de carga de un canal o de una captura: el fondo con brillo y el isotipo animado al
 * centro (11/12, Mauricio: «skeleton loader premium con el logo animado cada vez que recarga un
 * canal»). Se va con un fundido cuando lo de abajo ya tiene imagen.
 */
function Cargando({ visto, texto }: { visto: boolean; texto?: string }) {
    return (
        <span aria-hidden={visto} className={cn("absolute inset-0 grid place-items-center bg-neutral-900 esqueleto-brillo overflow-hidden transition-opacity duration-300 pointer-events-none", visto ? "opacity-0" : "opacity-100")}>
            <span className="flex flex-col items-center gap-2 text-white/55">
                <IsotipoAnimado size={46} />
                {texto && <span className="text-[11px] font-semibold uppercase tracking-[0.14em]">{texto}</span>}
            </span>
        </span>
    );
}
/**
 * El aviso de «estoy trabajando» sobre una imagen que ya se ve: el isotipo animado y su leyenda, SIN
 * caja de fondo (11/12, Mauricio: «el fondo de ese loader no me gusta, retíraselo»). Se lee por la
 * sombra, no por un recuadro que tapa la imagen.
 */
function LoaderCentro({ texto, tam = 52 }: { texto: string; tam?: number }) {
    return (
        <motion.span initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-center gap-2.5 text-white [filter:drop-shadow(0_2px_10px_rgba(0,0,0,.85))]">
            <IsotipoAnimado size={tam} titulo={texto} />
            <span className="text-[11.5px] font-bold uppercase tracking-[0.18em]">{texto}</span>
        </motion.span>
    );
}
/** Una foto que entra con su esqueleto: mientras baja se ve el isotipo, y aparece con un fundido. */
function FotoConCarga({ src, className, onDoubleClick }: { src: string; className?: string; onDoubleClick?: () => void }) {
    const [lista, setLista] = useState(false);
    const [rota, setRota] = useState(false);
    useEffect(() => { setLista(false); setRota(false); }, [src]);
    return (<>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {!rota && <img src={src} alt="" draggable={false} onLoad={() => setLista(true)} onError={() => setRota(true)} onDoubleClick={onDoubleClick}
            className={cn("absolute inset-0 w-full h-full transition-opacity duration-300", lista ? "opacity-100" : "opacity-0", className)} />}
        {rota ? <span className="absolute inset-0 grid place-items-center text-[12px] text-muted-foreground">Sin imagen</span> : <Cargando visto={lista} />}
    </>);
}
/**
 * La cámara AHORA, en video (11/12, Mauricio: «debe ser video en vivo, ¿no?»). Era una foto cada 2 s.
 * El vivo es el de go2rtc (`lpr_<cámara>`), en H.265 tal cual si el navegador lo reproduce. Si el
 * video no arranca (cámara sin flujo, P2P caído) no queda negro: vuelve a la foto que se refresca,
 * y lo dice.
 */
function VivoConsola({ deviceId, alTocar, ayuda }: { deviceId: string; alTocar: () => void; ayuda: string }) {
    const [estado, setEstado] = useState<"abriendo" | "vivo" | "foto">("abriendo");
    const [k, setK] = useState(0);
    /*
     * El video se pide recién cuando la cámara lleva un momento elegida (11/12). Recorriendo la cola con
     * las flechas, cada renglón abría un vivo y lo cortaba al instante, y go2rtc 1.9.15 tiene un error
     * conocido: a veces se cae entero cuando un cliente corta un MP4 que recién arranca («panic on close
     * stream»), y con él se cortan unos segundos TODOS los vivos de la sala. Menos aperturas inútiles,
     * menos caídas. Mientras tanto se ve una foto de la cámara debajo del esqueleto.
     */
    const [arrancar, setArrancar] = useState(false);
    useEffect(() => { const t = setTimeout(() => setArrancar(true), 1500); return () => clearTimeout(t); }, []);
    const src = useMemo(() => vivoDe(`lpr_${deviceId}`, !reproduceH265(), usaHls()), [deviceId]);
    useEffect(() => { if (estado !== "foto") return; const iv = setInterval(() => setK((x) => x + 1), SNAPSHOT_FICHA_MS); return () => clearInterval(iv); }, [estado]);
    // Si a los 12 s el video no dio señal, se pasa a la foto: un canal que no abre no puede quedar cargando para siempre.
    useEffect(() => { if (estado !== "abriendo" || !arrancar) return; const t = setTimeout(() => setEstado((e) => (e === "abriendo" ? "foto" : e)), 12_000); return () => clearTimeout(t); }, [estado, arrancar]);
    return (
        <button type="button" onClick={alTocar} className="absolute inset-0 text-left" title={ayuda}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {estado === "abriendo" && <img src={`/api/snapshot/${deviceId}?w=960`} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover opacity-60" />}
            {estado !== "foto" && arrancar && <Vivo carga={false} src={src} alResultado={(ok) => setEstado(ok ? "vivo" : "foto")} className="absolute inset-0 w-full h-full object-cover" />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {estado === "foto" && <img src={`/api/snapshot/${deviceId}?w=960&t=${k}`} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover" />}
            <span className={cn("absolute inset-0 grid place-items-center pointer-events-none transition-opacity duration-300", estado === "abriendo" ? "opacity-100" : "opacity-0")}>
                <LoaderCentro texto="Conectando el vivo" tam={42} />
            </span>
            <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 text-[10.5px] font-bold uppercase tracking-wider text-white">
                <span className={cn("h-1.5 w-1.5 rounded-full", estado === "vivo" ? "bg-red-500 animate-pulse" : "bg-white/50")} /> {estado === "vivo" ? "En vivo" : estado === "foto" ? "Foto cada 2 s · sin video" : "En vivo"}
            </span>
        </button>
    );
}

function RenglonCola({ e, elegido, alElegir, alMenu, sitio, porHora }: { e: Episodio; elegido: boolean; alElegir: () => void; alMenu: (x: number, y: number) => void;
    /** El cliente de la cámara (no se muestra si ya se está viendo uno solo). */
    sitio?: string | null;
    /** Disparos de la cámara en la última hora, si pasa de ruidosa. */
    porHora?: number }) {
    const d = e.rep, m = metaDe(d.type), foto = fotoDe(d, 200);
    // Lo que tiene otro operador se ve apagado y dice quién; lo mío, marcado.
    const ajeno = !!d.dueno && !d.mio && !d.acknowledged;
    const esperaMin = Math.max(0, Math.floor((Date.now() - +new Date(e.desde)) / 60_000));
    const ref = useRef<HTMLButtonElement>(null);
    useEffect(() => { if (elegido) ref.current?.scrollIntoView({ block: "nearest" }); }, [elegido]);
    return (
        <button ref={ref} type="button" onClick={alElegir} onContextMenu={(ev) => { ev.preventDefault(); alElegir(); alMenu(ev.clientX, ev.clientY); }} aria-current={elegido}
            className={cn("oa-caso-nuevo group relative w-full flex items-center gap-2.5 pl-2.5 pr-2 py-1.5 rounded-lg text-left border transition-colors",
                elegido ? "bg-foreground/10 border-foreground/25" : "border-transparent hover:bg-foreground/[0.05]", (e.rango === 3 || ajeno) && !elegido && "opacity-55")}>
            <span className={cn("absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full", e.rango === 0 ? "bg-[var(--mal)]" : e.rango === 1 ? "bg-amber-400" : e.rango === 2 ? "bg-foreground/30" : "bg-transparent")} />
            <span className="relative w-[76px] h-[43px] rounded-md overflow-hidden bg-neutral-800 shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {foto && <img src={foto} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />}
                {e.todos.length > 1 && <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-white text-[10px] font-bold tabular-nums">×{e.todos.length}</span>}
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                    <m.Icon size={12} className={cn("shrink-0", TINTA_EN_PANEL[m.cls.split(" ")[0]] || "text-muted-foreground")} /><span className="truncate">{legible(d.deviceName) || "—"}</span>
                </span>
                <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground mt-0.5">
                    <span className="truncate">{sitio ? `${sitio} · ` : ""}{m.label}{d.label && CLASE[d.label] ? ` · ${CLASE[d.label]}` : ""}</span>
                    <span className="tabular-nums shrink-0">· {e.todos.length > 1 ? `${horaCorta(e.desde)}–` : ""}{horaCorta(e.hasta)}</span>
                    {!!porHora && <span className="shrink-0 px-1 rounded bg-amber-500/15 text-[var(--aviso-texto)] text-[10px] font-bold tabular-nums" title={`Esta cámara disparó ${porHora} veces en la última hora`}>{porHora}/h</span>}
                    {!d.acknowledged && d.dueno && <span className={cn("shrink-0 max-w-[96px] truncate px-1.5 rounded text-[10px] font-bold", d.mio ? "bg-[color-mix(in_oklab,var(--accion-en-oscuro)_20%,transparent)] text-[var(--accion-en-oscuro)]" : "bg-foreground/10 text-muted-foreground")} title={d.mio ? "Lo tenés vos" : `Lo atiende ${d.dueno}`}>{d.mio ? "Mío" : d.dueno}</span>}
                </span>
            </span>
            <span className="flex flex-col items-end gap-1 shrink-0">
                <Veredicto d={d} />
                {d.acknowledged
                    ? <span className={cn("text-[10px] font-bold uppercase", d.ackKind === "real" || !d.ackKind ? "tono-mal" : "text-muted-foreground")}>{d.ackKind === "false" ? "Falsa" : d.ackKind === "desarmado" ? "Desarmado" : "Real"}</span>
                    : <span className={cn("text-[10.5px] font-bold tabular-nums", esperaMin >= 5 ? "tono-mal animate-pulse" : esperaMin >= 2 ? "text-[var(--aviso-texto)]" : "text-muted-foreground")}>{esperaMin < 1 ? "recién" : esperaMin < 60 ? `${esperaMin} min` : `${Math.floor(esperaMin / 60)} h`}</span>}
            </span>
        </button>
    );
}

function Consola({ datos, error, episodios: todos, filtro, setFiltro, camaras, porCamara, atendiendo, puedeDecidir, recargar, quitarVivas, cliente, setCliente }: {
    cliente: string | null; setCliente: (id: string | null) => void;
    datos: Datos | null | undefined; error: string | null | undefined; episodios: Episodio[]; filtro: Filtro; setFiltro: (f: Filtro) => void;
    camaras: Cam[]; porCamara: Map<string, Alarma[]>; atendiendo: Set<string>; puedeDecidir: boolean; recargar: () => void; quitarVivas: (deviceId: string) => void;
}) {
    // La consola trabaja hasta el borde y con el mouse siempre en movimiento: la barra del marco va en su fila, abajo, no flotando arriba.
    const { setBarraEnFila, setSigueTema } = useMarco();
    // La consola sigue el tema del operador (11/12, Mauricio: «que se adapte a light theme»): el marco deja de
    // forzar el oscuro mientras está abierta. Lo que va SOBRE imagen o video sigue blanco sobre negro, a propósito.
    useEffect(() => { setBarraEnFila(true); setSigueTema(true); return () => { setBarraEnFila(false); setSigueTema(false); }; }, [setBarraEnFila, setSigueTema]);
    // El cliente elegido en la tira: se ve sólo lo suyo (la cola, las cuentas y el resumen). El servidor ya
    // manda la cola de ese cliente; el filtro de acá cubre el instante entre el clic y la respuesta.
    const clienteDe = useMemo(() => new Map(camaras.map((c) => [c.id, c.clienteId || null])), [camaras]);
    const delCliente = useMemo(() => (cliente ? todos.filter((e) => e.rep.deviceId && clienteDe.get(e.rep.deviceId) === cliente) : todos), [todos, cliente, clienteDe]);
    const episodios = delCliente;
    const cuenta = (f: Filtro) => episodios.filter((e) => e.todos.some((d) => pasa(d, f))).length;
    const visibles = useMemo(() => episodios.filter((e) => e.todos.some((d) => pasa(d, filtro))), [episodios, filtro]);
    const [clave, setClave] = useState<string | null>(null);
    const tocado = useRef(0);
    const elegir = (k: string) => { tocado.current = Date.now(); setClave(k); };
    // El elegido se sigue por su CÁMARA y su estado: el episodio cambia de clave cuando le entra un disparo nuevo.
    const sel = useMemo(() => visibles.find((e) => e.clave === clave) || null, [visibles, clave]);
    const selCam = useRef<string | null>(null);
    useEffect(() => { if (sel) selCam.current = `${sel.rep.deviceId}|${!!sel.rep.acknowledged}`; }, [sel]);
    useEffect(() => {
        if (!visibles.length) { if (clave) setClave(null); return; }
        const primero = visibles[0];
        if (!sel) {
            // Se perdió (creció el episodio, se decidió, cambió el filtro): el mismo de antes si sigue; si no, el primero.
            const mismo = selCam.current ? visibles.find((e) => `${e.rep.deviceId}|${!!e.rep.acknowledged}` === selCam.current) : null;
            setClave((mismo || primero).clave);
        } else if (primero.clave !== sel.clave && primero.rango <= 1 && sel.rango > primero.rango && Date.now() - tocado.current > SIGUE_SOLA_MS) {
            setClave(primero.clave); // algo más fuerte entró y nadie está trabajando: pasa al frente
        }
    }, [visibles, sel, clave]);

    const d = sel?.rep || null;
    const cam = d ? camaras.find((c) => c.id === d.deviceId) || null : null;
    // De quién es el evento elegido (colas de operadores, 14/12): sobre lo que tiene otro no se decide.
    const dueno = d && !d.acknowledged ? d.dueno || null : null;
    const ajeno = !!dueno && !d?.mio;
    // «Lo vi» (etapa 3): al abrir un evento de un cliente que el reparto me asignó, se le dice al servidor para
    // que no se lo ofrezca a otro. Una vez por cliente; si falla, el próximo evento que abra lo vuelve a intentar.
    const acusados = useRef(new Set<string>());
    const clienteDelElegido = cam ? (cam as { clienteId?: string | null }).clienteId || null : null;
    const tomadoElegido = clienteDelElegido ? datos?.tomados?.[clienteDelElegido] : undefined;
    useEffect(() => {
        if (!clienteDelElegido || !tomadoElegido || tomadoElegido.operador !== datos?.yo || tomadoElegido.visto || acusados.current.has(clienteDelElegido)) return;
        acusados.current.add(clienteDelElegido);
        fetch("/api/operador/acuse", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clienteId: clienteDelElegido }) })
            .then((r) => { if (!r.ok) acusados.current.delete(clienteDelElegido); }).catch(() => { acusados.current.delete(clienteDelElegido); });
    }, [clienteDelElegido, tomadoElegido, datos?.yo]);
    /*
     * El segundo monitor (11/12): la consola le dice a la ventana de video qué cámara mirar. Se avisa
     * cuando el evento lleva un momento elegido —no en cada flecha—, por lo mismo que el vivo de acá:
     * abrir y cortar videos seguidos es lo que tira a go2rtc. La ventana, al abrir, pide el foco actual.
     */
    const foco = useRef<BroadcastChannel | null>(null);
    const focoActual = useRef<{ deviceId: string | null; clienteId: string | null; nombre: string | null; t: number } | null>(null);
    useEffect(() => {
        try {
            const c = new BroadcastChannel("oa-intrusion-foco"); foco.current = c;
            c.onmessage = (ev) => { if (ev.data?.pide && focoActual.current) c.postMessage(focoActual.current); };
            return () => { foco.current = null; c.close(); };
        } catch { /* sin BroadcastChannel no hay segundo monitor enlazado */ }
    }, []);
    const camFoco = d?.deviceId || null, nombreFoco = d?.deviceName || null;
    // Con un cliente elegido, el segundo monitor trae las cámaras de ese cliente; sin cliente, la cámara del evento.
    useEffect(() => {
        if (!camFoco && !cliente) return;
        // El segundo monitor trae las cámaras del CLIENTE del evento que se está verificando (11/12, Mauricio:
        // «debe mostrar las cámaras del cliente o área que reportó la intrusión»): el elegido en la tira o,
        // si no hay, el de la cámara del evento. Sólo una cámara sin cliente se muestra sola.
        const clienteFoco = cliente || (camFoco ? clienteDe.get(camFoco) || null : null);
        const antes = focoActual.current;
        // Lo mismo que ya se mandó (este efecto corre en cada relectura): no se repite.
        if (antes && antes.deviceId === camFoco && antes.clienteId === clienteFoco) return;
        /*
         * El segundo monitor sigue lo que el operador ELIGE (11/12, «queda en loop»). La cola pasa sola al
         * frente cuando entra algo más fuerte y nadie está trabajando; si cada uno de esos saltos se llevara
         * el video a otro cliente, la ventana de al lado estaría siempre abriendo cámaras. Un salto solo de
         * la cola se sigue únicamente dentro del mismo cliente (cambia cuál va en grande, no qué cámaras hay).
         */
        const aMano = Date.now() - tocado.current < 3000;
        if (antes && !aMano && antes.clienteId !== clienteFoco) return;
        const t = setTimeout(() => { focoActual.current = { deviceId: camFoco, clienteId: clienteFoco, nombre: nombreFoco, t: Date.now() }; try { foco.current?.postMessage(focoActual.current); } catch { } }, 900);
        return () => clearTimeout(t);
    }, [camFoco, nombreFoco, cliente, clienteDe]);
    /*
     * Editar la analítica del canal desde acá (11/12, Mauricio: «un botón de editar por canal, con cruces
     * de línea o zonas, y guardar eso en los dispositivos de forma persistente»). Es el calibrador del
     * panel, el mismo: dibuja la línea o la zona sobre la cámara y la guarda EN el equipo (o en su
     * grabador). Pide el permiso «Reglas de intrusión». Al cerrar se relee la geometría para que la
     * consola muestre lo nuevo.
     */
    const [editando, setEditando] = useState<{ id: string; name: string } | null>(null);
    const puedeEditar = !!datos?.sitios?.puedeReglas;
    const editar = () => { if (puedeEditar && d?.deviceId) { tocado.current = Date.now(); setEditando({ id: d.deviceId, name: legible(d.deviceName) || "Cámara" }); } };
    const cerrarEdicion = () => { const id = editando?.id; setEditando(null); if (id) void getAnalyticsGeometryBatch([id], true).catch(() => null).then(() => recargar()); };
    // Buscar un cliente por nombre (son más de los que entran en la tira). «/» abre el buscador.
    const [buscando, setBuscando] = useState(false);
    const [qCliente, setQCliente] = useState("");
    const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const hallados = (datos?.sitios?.sitios || []).filter((x) => !qCliente.trim() || sinTildes(x.nombre).includes(sinTildes(qCliente.trim())));
    const elegirCliente = (id: string | null) => { tocado.current = Date.now(); setCliente(id); setBuscando(false); setQCliente(""); };
    // Qué va en el bloque grande: la captura (la evidencia) o el vivo. Vuelve a la captura al cambiar de cámara.
    const [arriba, setArriba] = useState<"captura" | "vivo">("captura");
    useEffect(() => { setArriba("captura"); }, [camFoco]);
    const abrirVideo = () => { try { window.open("/monitor/camaras?sigue=intrusion", "oa-video-verificacion", "popup=yes,width=1600,height=900"); } catch { } };
    const pendientesCam = d?.deviceId ? porCamara.get(d.deviceId) || [] : [];
    const confirmada = !!d?.deviceId && atendiendo.has(d.deviceId);
    const silencio = d?.deviceId ? datos?.sitios?.camarasSilenciadas?.find((s) => s.id === d.deviceId) : undefined;
    const puedeSilenciar = !!datos?.sitios?.puede;
    const [ocupado, setOcupado] = useState<string | null>(null);
    const [ficha, setFicha] = useState(false);
    const [grabacion, setGrabacion] = useState(false);
    const [ampliada, setAmpliada] = useState<string | null>(null);
    const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
    /*
     * La grabación del momento se ve EN el canal del evento (11/12, Mauricio: «el botón grabaciones no
     * debe abrir este modal; debe mostrar la grabación en el canal de intrusión»). Se pide el tramo al
     * grabador (los segundos de antes y después que dice Ajustes) y se reproduce en bucle sobre la
     * captura. Se pide a mano (C): un corte por cada evento que pasa por el centro cargaría el servidor.
     * El reproductor con línea de tiempo sigue existiendo, pero como botón aparte dentro del video.
     */
    const [clip, setClip] = useState<{ estado: "no" | "cargando" | "listo" | "sin"; url?: string; motivo?: string }>({ estado: "no" });
    const pedido = useRef(0);
    useEffect(() => { pedido.current++; setClip({ estado: "no" }); setGrabacion(false); setFicha(false); }, [clave]);
    const verGrabacion = () => {
        tocado.current = Date.now();
        if (clip.estado !== "no") { pedido.current++; setClip({ estado: "no" }); return; } // otra vez C: vuelve a la foto
        if (!d?.deviceId) return;
        const n = ++pedido.current, v = ventanaFichaActual();
        setClip({ estado: "cargando" });
        fetch("/api/clip/instante", { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ deviceId: d.deviceId, instante: new Date(d.timestamp).getTime(), antes: v.antes, despues: v.despues, para: "alerta", nvrId: null, ch: d.ch ?? cam?.ch ?? null }) })
            .then(async (r) => { const j = await r.json().catch(() => ({})); if (n !== pedido.current) return; setClip(j?.ok && j.url ? { estado: "listo", url: j.url } : { estado: "sin", motivo: j?.motivo || `el servidor respondió ${r.status}` }); })
            .catch(() => { if (n === pedido.current) setClip({ estado: "sin", motivo: "no se pudo pedir" }); });
    };

    const correr = async (que: string, f: () => Promise<unknown>) => { if (ocupado) return; setOcupado(que); tocado.current = Date.now(); try { await f(); } catch { toast.error("No se pudo hacer"); } finally { setOcupado(null); recargar(); } };
    const decidir = (kind: "real" | "false") => {
        if (!puedeDecidir || !d?.deviceId) return;
        if (ajeno) { toast.error(`Lo atiende ${dueno}`); return; }
        const id = d.deviceId;
        void correr(kind, async () => {
            // Con algo pendiente en la cámara se acepta la alarma entera (como en el panel); si ya estaba decidido, se corrige esta detección.
            if (pendientesCam.length || !d.acknowledged) { const r = await ackAlarms(id, kind); if (!r.ok && r.motivo) { toast.error(r.motivo); return; } if (kind === "real") await setAttending(id, true).catch(() => null); quitarVivas(id); }
            else await marcarDeteccion(d.id, kind);
        });
    };
    const cerrarAtencion = (como: "resuelta" | "falsa") => { if (!puedeDecidir || !d?.deviceId) return; const id = d.deviceId; void correr(como, async () => { await setAttending(id, false); if (como === "falsa") await reclasificarComoFalsa(id).catch(() => null); }); };
    const tomar = () => { if (!puedeDecidir || !d) return; void correr("tomar", async () => { const r = await tomarGestion(`d:${d.id}`, d.deviceId); if (r?.ok) toast.success(r.cliente ? `Tomaste ${r.cliente}${r.cuantas ? ` · ${r.cuantas} evento${r.cuantas !== 1 ? "s" : ""} son tuyos` : ""}` : "Tomada"); else if (r?.motivo) toast.error(r.motivo); }); };
    const silenciar = (hasta: number | null | false) => {
        if (!puedeSilenciar || !d?.deviceId) return;
        const id = d.deviceId, nombre = legible(d.deviceName) || "La cámara";
        void correr("silenciar", async () => {
            const r = hasta === false ? await fetch(`/api/intrusion/silencios?alcance=camara&id=${encodeURIComponent(id)}`, { method: "DELETE" })
                : await fetch("/api/intrusion/silencios", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ alcance: "camara", id, hasta }) });
            if (r.ok) toast.success(hasta === false ? `${nombre} vuelve a avisar` : `${nombre}: avisos silenciados${hasta ? " 1 h" : ""}`); else toast.error("No se pudo cambiar el aviso");
        });
    };
    const mover = (paso: number) => { if (!visibles.length) return; const i = Math.max(0, visibles.findIndex((e) => e.clave === clave)); elegir(visibles[Math.min(visibles.length - 1, Math.max(0, i + paso))].clave); };

    // Teclado. No actúa mientras se escribe en un campo ni con una ventana abierta encima.
    const acciones = useRef({ mover, decidir, tomar, silenciar, setFicha, verGrabacion, silencio, ficha, grabacion, d, setBuscando, editar, editando });
    acciones.current = { mover, decidir, tomar, silenciar, setFicha, verGrabacion, silencio, ficha, grabacion, d, setBuscando, editar, editando };
    useEffect(() => {
        const alTeclear = (ev: KeyboardEvent) => {
            const a = acciones.current, t = ev.target as HTMLElement | null;
            if (ev.ctrlKey || ev.metaKey || ev.altKey || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return;
            if (a.ficha || a.grabacion || a.editando) return; // la ficha grande, la grabación y el calibrador tienen sus propias teclas
            const tecla = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
            if (tecla === "/") { ev.preventDefault(); a.setBuscando(true); }
            else if (tecla === "ArrowDown" || tecla === "j") { ev.preventDefault(); a.mover(1); }
            else if (tecla === "ArrowUp" || tecla === "k") { ev.preventDefault(); a.mover(-1); }
            else if (!a.d) return;
            else if (tecla === "a") a.decidir("real");
            else if (tecla === "f") a.decidir("false");
            else if (tecla === "t") a.tomar();
            else if (tecla === "s") a.silenciar(a.silencio ? false : Date.now() + 3_600_000);
            else if (tecla === "c") a.verGrabacion();
            else if (tecla === "e") a.editar();
            else if (tecla === "Enter") { ev.preventDefault(); a.setFicha(true); }
        };
        window.addEventListener("keydown", alTeclear);
        return () => window.removeEventListener("keydown", alTeclear);
    }, []);
    useEffect(() => { if (!menu) return; const c = () => setMenu(null); window.addEventListener("click", c); window.addEventListener("keydown", c); return () => { window.removeEventListener("click", c); window.removeEventListener("keydown", c); }; }, [menu]);

    const nombreSitio = (deviceId: string | null) => { const id = deviceId ? clienteDe.get(deviceId) : null; return id ? datos?.sitios?.sitios.find((x) => x.id === id)?.nombre || null : null; };
    // El cliente del evento elegido, con su estado: para callarlo o desarmarlo sin ir a buscarlo a la tira.
    const sitioSel = d?.deviceId ? datos?.sitios?.sitios.find((x) => x.id === clienteDe.get(d.deviceId!)) || null : null;
    const ruidoSel = d?.deviceId ? datos?.ruido?.[d.deviceId] || 0 : 0;
    const delSitio = (que: string, url: string, init: RequestInit, hecho: string) => correr(que, async () => { const r = await fetch(url, { ...init, headers: { "content-type": "application/json" } }); const j = await r.json().catch(() => ({})); if (j?.ok) toast.success(hecho); else toast.error(j?.error || "No se pudo cambiar"); });
    const sinAtender = episodios.filter((e) => !e.rep.acknowledged).length;
    const fuertes = episodios.filter((e) => e.rango <= 1).length;
    const v = d?.verif?.veredicto ? VEREDICTOS[d.verif.veredicto] : null;
    const geom = cam?.geom;
    const otras = d ? episodios.filter((e) => e.rep.deviceId === d.deviceId && e.clave !== sel?.clave).slice(0, 6) : [];
    const Boton = ({ que, onClick, tecla, children, tono, disabled }: { que: string; onClick: () => void; tecla?: string; children: React.ReactNode; tono?: "mal" | "bien" | "aviso"; disabled?: boolean }) => (
        <button type="button" onClick={onClick} disabled={disabled || !!ocupado}
            className={cn("h-8 px-3 rounded-lg text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors",
                tono === "mal" ? "bg-[var(--mal)] text-white hover:brightness-110" : tono === "bien" ? "bg-emerald-600 text-white hover:bg-emerald-500" : tono === "aviso" ? "bg-amber-500/15 text-[var(--aviso-texto)] hover:bg-amber-500/25" : "bg-foreground/8 text-foreground hover:bg-foreground/14")}>
            {ocupado === que ? <Loader2 size={13} className="animate-spin" /> : children}{tecla && <span className={TECLA}>{tecla}</span>}
        </button>
    );

    return (
        <div className="absolute inset-0 flex flex-col gap-2 p-2 select-text">
            {/* El resumen y la tira de sitios van DENTRO del encabezado del marco (11/12, Mauricio: «el header
                le quita espacio»): eran dos filas arriba —la del marco y la de la consola— y ahora es una. */}
            <BarraDelMarco>
            <div className="flex items-center gap-2.5 min-w-0 w-full pl-3 pr-2">
                <div className={cn("shrink-0 inline-flex items-center gap-2 h-8 px-2.5 rounded-lg text-[12px] font-bold", fuertes ? "bg-[var(--mal)] text-white" : sinAtender ? "bg-amber-500/15 text-[var(--aviso-texto)]" : "bg-emerald-500/12 text-[var(--bien-texto)]")}>
                    {fuertes || sinAtender ? <ShieldAlert size={15} /> : <ShieldCheck size={15} />}
                    {fuertes ? `${fuertes} con alguien · ${sinAtender} sin atender` : sinAtender ? `${sinAtender} sin atender` : "Todo atendido"}
                </div>
                <Popover open={buscando} onOpenChange={(a) => { setBuscando(a); if (!a) setQCliente(""); }}>
                    <PopoverTrigger asChild>
                        <button type="button" title="Buscar un cliente ( / )" className={cn("shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-semibold", cliente ? "bg-[color-mix(in_oklab,var(--accion-en-oscuro)_22%,transparent)] text-foreground" : "bg-foreground/8 hover:bg-foreground/14 text-muted-foreground")}>
                            <Search size={13} /> {cliente ? datos?.sitios?.sitios.find((x) => x.id === cliente)?.nombre || "Cliente" : "Cliente"}
                        </button>
                    </PopoverTrigger>
                    <PopoverContent align="start" sideOffset={8} className="w-[320px] p-2">
                        <input autoFocus value={qCliente} onChange={(e) => setQCliente(e.target.value)} placeholder="Buscar un cliente…" aria-label="Buscar un cliente"
                            onKeyDown={(e) => { if (e.key === "Enter" && hallados[0]) elegirCliente(hallados[0].id); }}
                            className="w-full h-9 px-3 rounded-lg bg-muted/60 outline-none text-[13px] placeholder:text-muted-foreground focus:ring-2 focus:ring-[var(--accion)]/40" />
                        <div className="mt-1.5 max-h-[320px] overflow-y-auto">
                            <button type="button" onClick={() => elegirCliente(null)} className={cn("w-full flex items-center gap-2 px-2 h-9 rounded-md text-left text-[13px] hover:bg-muted/70", !cliente && "font-bold")}>Todos los clientes</button>
                            {hallados.map((x) => (
                                <button key={x.id} type="button" onClick={() => elegirCliente(x.id)} className={cn("w-full flex items-center gap-2 px-2 h-9 rounded-md text-left text-[13px] hover:bg-muted/70", cliente === x.id && "font-bold bg-muted/60")}>
                                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: x.color || "#64748b" }} />
                                    <span className="flex-1 truncate">{x.nombre}</span>
                                    <span className={cn("text-[11px] shrink-0", x.armado.armado ? "text-emerald-500" : "text-amber-500")}>{x.armado.armado ? "armado" : "desarmado"}{x.silencio ? " · silenciado" : ""}</span>
                                    {x.pendientes > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--mal)] text-white text-[10.5px] font-bold tabular-nums grid place-items-center shrink-0">{x.pendientes}</span>}
                                </button>
                            ))}
                            {!hallados.length && <p className="px-2 py-2 text-[12px] text-muted-foreground">Ningún cliente con ese nombre.</p>}
                        </div>
                        <p className="px-2 pt-1.5 text-[11px] text-muted-foreground border-t border-border mt-1.5">Acá se ven sus intrusiones; en el segundo monitor, sus cámaras.</p>
                    </PopoverContent>
                </Popover>
                <div className="min-w-0 flex-1"><TiraSitios datos={datos?.sitios} puede={!!datos?.sitios?.puede} alCambiar={recargar} compacta elegido={cliente} alElegir={(id) => { tocado.current = Date.now(); setCliente(id); }} /></div>
                <button type="button" onClick={abrirVideo} title="Abrir el video en otra ventana, para el segundo monitor: muestra en vivo y en grande la cámara del evento elegido acá"
                    className="shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-foreground/8 hover:bg-foreground/14 text-[12px] font-semibold"><MonitorUp size={14} /> <span className="hidden 2xl:inline">Video en otro monitor</span></button>
            </div>
            </BarraDelMarco>

            <div className="flex-1 min-h-0 grid gap-3" style={{ gridTemplateColumns: "minmax(300px, 340px) minmax(0, 1fr) minmax(260px, 300px)" }}>
                {/* ── La cola ── */}
                <section className="min-h-0 flex flex-col rounded-xl border border-foreground/10 bg-foreground/[0.025]" aria-label="Cola de eventos">
                    {puedeDecidir && <BarraOperador yo={datos?.yo || null} esAdmin={!!datos?.esAdmin} equipo={datos?.equipo ?? null} colas={datos?.colas ?? null} sinDueno={cuenta("libres")} alCambiar={recargar} />}
                    <div className="shrink-0 flex items-center gap-1 p-1.5 border-b border-foreground/10 overflow-x-auto [scrollbar-width:none]">
                        {FILTROS.map((f) => (
                            <button key={f.v} type="button" onClick={() => setFiltro(f.v)} aria-pressed={filtro === f.v}
                                className={cn("h-7 px-2.5 rounded-md text-[11.5px] font-semibold whitespace-nowrap", filtro === f.v ? "bg-foreground/12 text-foreground" : "text-muted-foreground hover:text-foreground")}>
                                {f.l} <span className="tabular-nums opacity-60">{cuenta(f.v)}</span>
                            </button>
                        ))}
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto p-1 flex flex-col gap-0.5">
                        {visibles.map((e) => <RenglonCola key={e.clave} e={e} elegido={e.clave === sel?.clave} alElegir={() => elegir(e.clave)} alMenu={(x, y) => setMenu({ x, y })}
                            sitio={cliente ? null : nombreSitio(e.rep.deviceId)} porHora={e.rep.deviceId && (datos?.ruido?.[e.rep.deviceId] || 0) >= RUIDOSA_POR_HORA ? datos!.ruido![e.rep.deviceId] : undefined} />)}
                        {!datos && !error && <p className="p-3 text-[12.5px] text-muted-foreground">Cargando…</p>}
                        {error && !datos && <p className="p-3 text-[12.5px] tono-mal">No se pudo leer el monitor: {error}</p>}
                        {datos && !visibles.length && <p className="p-3 text-[12.5px] text-muted-foreground">{cliente ? `Sin detecciones recientes de ${datos.sitios?.sitios.find((x) => x.id === cliente)?.nombre || "este cliente"}${filtro === "todas" ? "" : " con este filtro"}.` : filtro === "todas" ? "Sin detecciones recientes." : "Ninguna con este filtro."}</p>}
                    </div>
                    <div className="shrink-0 px-2.5 py-1.5 border-t border-foreground/10 text-[10.5px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                        <span className={TECLA}>↑</span><span className={TECLA}>↓</span> recorrer · clic derecho: acciones · ordenadas por prioridad
                    </div>
                </section>

                {/* ── El evento elegido ── */}
                <section className={cn("min-h-0 flex flex-col gap-2 rounded-xl border p-2", d && !d.acknowledged && sel!.rango === 0 ? "border-[var(--mal)]" : "border-foreground/10")} aria-label="Evento elegido">
                    {!d ? <div className="flex-1 grid place-items-center text-[14px] text-muted-foreground">Elegí un evento de la cola.</div> : (
                    /* Al cambiar de evento, el centro entra con un fundido corto: se nota que es OTRO sin marear. */
                    <motion.div key={sel!.clave} initial={{ opacity: 0, scale: 0.985, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }} className="flex-1 min-h-0 flex flex-col gap-2">
                        {/* La captura ocupa el ancho en 16:9 (como sale de la cámara) y lo de abajo se queda con el resto: sin franjas negras. */}
                        <div className="relative shrink w-full rounded-lg overflow-hidden bg-neutral-900" style={{ aspectRatio: "16 / 9", maxHeight: "72%" }}>
                            {fotoGrande(d) && <FotoConCarga src={fotoGrande(d)!} onDoubleClick={() => setAmpliada(fotoGrande(d))} className="object-cover" />}
                            {fotoGrande(d) && d.verif?.analisis && clip.estado === "no" && <CapaAnalisis analisis={d.verif.analisis} geom={geomDeIntrusion(geom)} ajuste="cover" />}
                            {/* El vivo, arriba, cuando se lo tocó: tapa la captura, que pasa al cuadro de abajo. */}
                            {arriba === "vivo" && d.deviceId && (
                                <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }} className="absolute inset-0 z-20 bg-neutral-900">
                                    <VivoConsola key={`g-${d.deviceId}`} deviceId={d.deviceId} alTocar={() => setArriba("captura")} ayuda="Clic para volver a la captura" />
                                    <button type="button" onClick={() => setArriba("captura")} className="absolute bottom-2 left-2 h-7 px-2.5 rounded-full bg-black/65 border border-white/20 text-white text-[11.5px] font-semibold hover:bg-black/85">Volver a la captura</button>
                                </motion.div>
                            )}
                            {/* La grabación del momento, en este mismo canal y en bucle. */}
                            {clip.estado === "listo" && clip.url && (
                                <motion.video initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }} key={clip.url} src={clip.url} autoPlay muted loop playsInline controls onError={() => setClip({ estado: "sin", motivo: "el navegador no pudo reproducirla" })}
                                    className="absolute inset-0 w-full h-full object-cover bg-black" />
                            )}
                            {clip.estado === "cargando" && <div className="absolute inset-0 grid place-items-center bg-black/30"><LoaderCentro texto="Trayendo la grabación del grabador" /></div>}
                            {clip.estado === "sin" && (
                                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="absolute inset-0 grid place-items-center bg-black/45">
                                    <div className="flex flex-col items-center gap-2 text-white max-w-[80%] text-center [filter:drop-shadow(0_2px_10px_rgba(0,0,0,.85))]">
                                        <Ban size={26} className="text-amber-400" />
                                        <span className="text-[12px] font-bold uppercase tracking-[0.16em]">Sin grabación de ese momento</span>
                                        <span className="text-[12.5px] text-white/85">{clip.motivo}</span>
                                        <button type="button" onClick={() => { setClip({ estado: "no" }); setGrabacion(true); }} className="mt-1.5 h-8 px-3.5 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-[12px] font-semibold transition-colors">Buscar en la línea de tiempo</button>
                                    </div>
                                </motion.div>
                            )}
                            {clip.estado !== "no" && (
                                <div className="absolute bottom-2 left-2 flex items-center gap-1.5 z-10">
                                    {clip.estado === "listo" && <span className="h-7 px-2.5 rounded-full bg-black/65 border border-white/20 text-white text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5"><PlayCircle size={12} /> Grabación del momento · en bucle</span>}
                                    <button type="button" onClick={verGrabacion} className="h-7 px-2.5 rounded-full bg-black/65 border border-white/20 text-white text-[11.5px] font-semibold hover:bg-black/85 inline-flex items-center gap-1.5">Volver a la foto <span className={TECLA}>C</span></button>
                                    {clip.estado === "listo" && <button type="button" onClick={() => setGrabacion(true)} className="h-7 px-2.5 rounded-full bg-black/65 border border-white/20 text-white text-[11.5px] font-semibold hover:bg-black/85">Línea de tiempo</button>}
                                </div>
                            )}
                            {/* Mientras omni-vision la mira, se dice en el centro de la imagen y con el isotipo, no en una
                                pastilla chica en la esquina (11/12, Mauricio). La foto se sigue viendo detrás. */}
                            {clip.estado !== "no" ? null : verificando(d) ? (
                                <div className="absolute inset-0 grid place-items-center pointer-events-none"><LoaderCentro texto="OmniVision está verificando" /></div>
                            ) : <div className="absolute top-2 left-2 flex items-center gap-1.5"><Veredicto d={d} grande /></div>}
                            <div className="absolute top-2 right-2 flex items-center gap-1.5">
                                {sel!.todos.length > 1 && <span className="h-7 px-2 rounded-full bg-black/65 border border-white/20 text-white text-[12px] font-bold tabular-nums inline-flex items-center">×{sel!.todos.length} · {horaCorta(sel!.desde)}–{horaCorta(sel!.hasta)}</span>}
                                {puedeEditar && <button type="button" onClick={editar} title="Editar la línea o la zona de este canal y guardarla en el equipo ( E )" className="h-7 px-2.5 rounded-full bg-black/65 border border-white/20 text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 hover:bg-black/85"><PencilRuler size={12} /> Editar</button>}
                                <button type="button" onClick={() => setAmpliada(fotoGrande(d))} title="Ver la captura grande (doble clic)" className="w-7 h-7 rounded-full bg-black/65 border border-white/20 text-white grid place-items-center hover:bg-black/85"><Maximize2 size={13} /></button>
                            </div>
                        </div>
                        <div className="flex-1 min-h-[120px] grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
                            {/* Tocar el vivo lo sube al bloque grande (11/12, Mauricio); acá queda la captura para volver. */}
                            <div className="relative rounded-lg overflow-hidden bg-neutral-900">
                                {arriba === "vivo" ? (
                                    <button type="button" onClick={() => setArriba("captura")} className="absolute inset-0 text-left" title="Volver a poner la captura arriba">
                                        {fotoGrande(d) && <FotoConCarga src={fotoGrande(d)!} className="object-cover" />}
                                        {fotoGrande(d) && d.verif?.analisis && <CapaAnalisis analisis={d.verif.analisis} geom={geomDeIntrusion(geom)} ajuste="cover" etiquetas={false} />}
                                        <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 text-[10.5px] font-bold uppercase tracking-wider text-white"><Camera size={11} /> Captura del evento</span>
                                    </button>
                                ) : d.deviceId && <VivoConsola key={d.deviceId} deviceId={d.deviceId} alTocar={() => setArriba("vivo")} ayuda="La cámara ahora · clic para verla en el bloque grande" />}
                            </div>
                            <div className="relative rounded-lg overflow-hidden bg-neutral-900">
                                {d.verif?.analisis?.propio && fotoGrande(d) ? (<>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <FotoConCarga src={`/api/monitor/intrusion/verificacion/${d.id}`} onDoubleClick={() => setAmpliada(`/api/monitor/intrusion/verificacion/${d.id}`)} className="object-cover" />
                                    <CapaAnalisis analisis={d.verif.analisis.propio} geom={geomDeIntrusion(geom)} ajuste="cover" etiquetas={false} />
                                    <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 text-[10.5px] font-bold uppercase tracking-wider text-white"><ScanEye size={11} /> Segunda mirada · {d.verif.propio?.despuesS ?? "?"} s después</span>
                                </>) : (
                                    <button type="button" onClick={verGrabacion} className="absolute inset-0 grid place-items-center text-muted-foreground hover:text-foreground hover:bg-white/5">
                                        <span className="inline-flex flex-col items-center gap-1.5 text-[12.5px] font-semibold"><PlayCircle size={26} /> Ver la grabación del momento <span className={TECLA}>C</span></span>
                                    </button>
                                )}
                            </div>
                        </div>
                    </motion.div>)}
                </section>

                {/* ── Contexto y decisión ── */}
                <section className="min-h-0 flex flex-col gap-2 overflow-y-auto" aria-label="Decisión">
                    {d && (<>
                        <motion.div key={`dato-${sel!.clave}`} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }} className="rounded-xl border border-foreground/10 bg-foreground/[0.025] p-3">
                            <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{metaDe(d.type).label}{d.label && CLASE[d.label] ? ` · ${CLASE[d.label]}` : ""}</div>
                            <div className="text-[17px] font-bold leading-tight mt-0.5 break-words">{legible(d.deviceName) || "—"}</div>
                            {(cam?.nvrName || d.nvrName) && <div className="text-[12px] text-muted-foreground inline-flex items-center gap-1 mt-0.5"><Server size={11} /> {cam?.nvrName || d.nvrName}{(cam?.ch ?? d.ch) != null ? ` · CH ${cam?.ch ?? d.ch}` : ""}</div>}
                            <div className="text-[12.5px] mt-2 tabular-nums"><b>{fecha(d.timestamp)} · {horaCorta(d.timestamp)}</b> <span className="text-muted-foreground">· {hace(d.timestamp)}</span></div>
                            <div className="text-[12px] text-muted-foreground mt-1.5 leading-snug">
                                {v ? <><b className="text-foreground">{v.rotulo}.</b> {v.explica}</> : d.verif?.estado === "SIN_FOTO" ? "Sin captura: OmniVision no pudo mirarla." : "OmniVision todavía no la miró."} Es una ayuda: decide una persona.
                            </div>
                            {silencio && <div className="text-[12px] text-[var(--aviso-texto)] font-semibold mt-1.5 inline-flex items-center gap-1"><Ban size={12} /> Avisos de esta cámara silenciados</div>}
                        </motion.div>

                        <div className="rounded-xl border border-foreground/10 bg-foreground/[0.025] p-3 space-y-2">
                            {!puedeDecidir ? <p className="text-[12px] text-muted-foreground">Esta pantalla sólo muestra. Para decidir, entrá al panel con el permiso de atender intrusión.</p> : confirmada && !pendientesCam.length ? (<>
                                <div className="text-[12px] font-semibold text-[var(--aviso-texto)]">Intrusión confirmada · sin resolver</div>
                                <div className="grid grid-cols-2 gap-2">
                                    <Boton que="falsa" onClick={() => cerrarAtencion("falsa")}><Ban size={13} /> Era falsa</Boton>
                                    <Boton que="resuelta" tono="bien" onClick={() => cerrarAtencion("resuelta")}><ShieldCheck size={13} /> Resuelta</Boton>
                                </div>
                            </>) : ajeno ? (
                                <div className="rounded-lg border border-foreground/10 bg-foreground/[0.04] px-3 py-2.5">
                                    <p className="text-[13px] font-bold">Lo atiende {dueno}</p>
                                    <p className="text-[11.5px] text-muted-foreground mt-0.5">Este cliente está tomado: sus eventos le llegan a {dueno} y no suenan acá.{datos?.esAdmin ? " Como administrador podés tomárselo; queda registrado." : ""}</p>
                                </div>
                            ) : (<>
                                <div className="grid grid-cols-2 gap-2">
                                    <Boton que="false" tecla="F" onClick={() => decidir("false")}><Ban size={13} /> Falsa</Boton>
                                    <Boton que="real" tecla="A" tono="mal" onClick={() => decidir("real")}><ShieldAlert size={13} /> Real</Boton>
                                </div>
                                {pendientesCam.length > 1 && <p className="text-[11px] text-muted-foreground">Decide las {pendientesCam.length} pendientes de esta cámara.</p>}
                            </>)}
                            <div className="grid grid-cols-2 gap-2">
                                {puedeDecidir && (!ajeno || datos?.esAdmin) && !d?.mio && <Boton que="tomar" tecla="T" onClick={tomar}>{ajeno ? `Tomárselo a ${dueno}` : "Tomar"}</Boton>}
                                {puedeSilenciar && <Boton que="silenciar" tecla="S" tono={silencio ? "bien" : "aviso"} onClick={() => silenciar(silencio ? false : Date.now() + 3_600_000)}>{silencio ? "Reactivar" : "Silenciar 1 h"}</Boton>}
                                <Boton que="clip" tecla="C" onClick={verGrabacion}><PlayCircle size={13} /> {clip.estado === "no" ? "Grabación" : "Foto"}</Boton>
                                {puedeDecidir && <Boton que="ficha" tecla="↵" onClick={() => setFicha(true)}><PanelRightOpen size={13} /> Ficha</Boton>}
                                {puedeEditar && <Boton que="editar" tecla="E" onClick={editar}><PencilRuler size={13} /> Editar analítica</Boton>}
                            </div>
                            {/* Disuasión: el altavoz que cubre esta cámara (un mensaje grabado, o hablar por el micrófono).
                                Los dos botones se muestran solos si hay altavoz para la cámara y el rol lo permite. */}
                            {d.deviceId && (
                                <div className="flex items-center gap-2 flex-wrap pt-1 [&:not(:has(button))]:hidden">
                                    <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground inline-flex items-center gap-1"><Megaphone size={12} /> Disuasión</span>
                                    <BotonDisuadir camaraId={d.deviceId} clave={`d:${d.id}`} />
                                    <Hablar camaraId={d.deviceId} clave={`d:${d.id}`} />
                                </div>
                            )}
                        </div>

                        {ruidoSel >= RUIDOSA_POR_HORA && !silencio && (
                            <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.07] p-3">
                                <div className="text-[12.5px] font-semibold text-[var(--aviso-texto)]">Cámara ruidosa · {ruidoSel} disparos en la última hora</div>
                                <p className="text-[11.5px] text-muted-foreground mt-0.5 leading-snug">Suele ser la regla mal calibrada, viento o gente trabajando. Silenciala un rato o revisá su línea en el calibrador.</p>
                                {puedeSilenciar && <div className="grid grid-cols-2 gap-2 mt-2">
                                    <Boton que="silenciar" tono="aviso" onClick={() => silenciar(Date.now() + 3_600_000)}>Silenciar 1 h</Boton>
                                    <Boton que="silenciar4" tono="aviso" onClick={() => silenciar(Date.now() + 4 * 3_600_000)}>Silenciar 4 h</Boton>
                                </div>}
                            </div>
                        )}
                        {sitioSel && (
                            <div className="rounded-xl border border-foreground/10 bg-foreground/[0.025] p-3">
                                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Cliente</div>
                                <div className="flex items-center gap-2 mt-0.5">
                                    <span className="text-[14px] font-bold truncate flex-1">{sitioSel.nombre}</span>
                                    {!cliente && <button type="button" onClick={() => { tocado.current = Date.now(); setCliente(sitioSel.id); }} className="text-[11.5px] font-semibold text-[var(--accion-en-oscuro)] hover:underline shrink-0">Ver sólo este</button>}
                                </div>
                                {datos?.tomados?.[sitioSel.id] && <div className="text-[12px] mt-1 font-semibold text-[var(--accion-en-oscuro)]">{datos.tomados[sitioSel.id].operador === datos.yo ? "Lo atendés vos" : `Lo atiende ${datos.tomados[sitioSel.id].operador}`}<span className="font-normal text-muted-foreground"> · desde las {horaCorta(datos.tomados[sitioSel.id].desde)}</span></div>}
                                <div className="text-[12px] mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                                    <span className={sitioSel.armado.armado ? "text-[var(--bien-texto)] font-semibold" : "text-[var(--aviso-texto)] font-semibold"}>{sitioSel.armado.armado ? "Armado" : "Desarmado"}<span className="font-normal text-muted-foreground"> · {sitioSel.armado.motivo}</span></span>
                                    <span className={sitioSel.silencio ? "text-[var(--aviso-texto)] font-semibold" : "text-muted-foreground"}>{sitioSel.silencio ? "Avisos silenciados" : "Avisa"}{sitioSel.pendientes ? ` · ${sitioSel.pendientes} sin atender` : ""}</span>
                                </div>
                                {puedeSilenciar && <div className="grid grid-cols-2 gap-2 mt-2">
                                    {sitioSel.silencio
                                        ? <Boton que="sitio-avisa" tono="bien" onClick={() => delSitio("sitio-avisa", `/api/intrusion/silencios?alcance=${sitioSel.silencio!.alcance}&id=${encodeURIComponent(sitioSel.silencio!.id)}`, { method: "DELETE" }, `${sitioSel.nombre} vuelve a avisar`)}>Volver a avisar</Boton>
                                        : <Boton que="sitio-calla" tono="aviso" onClick={() => delSitio("sitio-calla", "/api/intrusion/silencios", { method: "POST", body: JSON.stringify({ alcance: "cliente", id: sitioSel.id, hasta: Date.now() + 3_600_000 }) }, `${sitioSel.nombre}: avisos silenciados 1 h`)}>Silenciar 1 h</Boton>}
                                    {sitioSel.propio
                                        ? <Boton que="sitio-arma" onClick={() => delSitio("sitio-arma", `/api/intrusion/armado?cliente=${encodeURIComponent(sitioSel.id)}`, { method: "POST", body: JSON.stringify({ accion: sitioSel.armado.armado ? "desarmar" : "armar" }) }, `${sitioSel.nombre}: ${sitioSel.armado.armado ? "desarmado" : "armado"}`)}>{sitioSel.armado.armado ? "Desarmar" : "Armar"}</Boton>
                                        : <span className="text-[11px] text-muted-foreground self-center leading-tight">Sigue el horario general</span>}
                                </div>}
                            </div>
                        )}
                        {otras.length > 0 && (
                            <div className="rounded-xl border border-foreground/10 bg-foreground/[0.025] p-2">
                                <div className="px-1 pb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Más de esta cámara</div>
                                {otras.map((e) => (
                                    <button key={e.clave} type="button" onClick={() => elegir(e.clave)} className="w-full flex items-center gap-2 px-1.5 py-1 rounded-md text-left hover:bg-foreground/[0.06]">
                                        <span className="text-[12px] tabular-nums font-semibold shrink-0">{horaCorta(e.hasta)}</span>
                                        <span className="text-[11.5px] text-muted-foreground truncate flex-1">{metaDe(e.rep.type).label}{e.todos.length > 1 ? ` ×${e.todos.length}` : ""}</span>
                                        <Veredicto d={e.rep} />
                                    </button>
                                ))}
                            </div>
                        )}
                    </>)}
                </section>
            </div>

            {menu && d && (
                <div className="fixed z-[2600] min-w-[190px] rounded-lg border border-border bg-popover text-popover-foreground p-1 text-[12.5px] shadow-xl" style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 220) }} role="menu">
                    {([
                        puedeDecidir && ["Es real", "A", () => decidir("real")], puedeDecidir && ["Falsa alarma", "F", () => decidir("false")], puedeDecidir && ["Tomar", "T", tomar],
                        puedeSilenciar && [silencio ? "Reactivar avisos de la cámara" : "Silenciar la cámara 1 h", "S", () => silenciar(silencio ? false : Date.now() + 3_600_000)],
                        puedeSilenciar && !silencio && ["Silenciar hasta reactivar", "", () => silenciar(null)],
                        puedeEditar && ["Editar la línea o la zona", "E", editar],
                        [clip.estado === "no" ? "Ver la grabación acá" : "Volver a la foto", "C", verGrabacion], puedeDecidir && ["Abrir la ficha", "↵", () => setFicha(true)],
                    ].filter(Boolean) as [string, string, () => void][]).map(([t, tecla, f]) => (
                        <button key={t} type="button" role="menuitem" onClick={f} className="w-full flex items-center justify-between gap-4 px-2.5 h-8 rounded-md text-left hover:bg-foreground/10">{t}{tecla && <span className={TECLA}>{tecla}</span>}</button>
                    ))}
                </div>
            )}
            {grabacion && d?.deviceId && <VerGrabacion deviceId={d.deviceId} nombre={d.deviceName} instanteMs={new Date(d.timestamp).getTime()} canal={d.ch ?? cam?.ch ?? null} onClose={() => setGrabacion(false)} />}
            {ficha && d && (
                <FichaGrande det={{ id: d.id, deviceId: d.deviceId, deviceName: d.deviceName, type: d.type, eventType: null, snapshotPath: d.snapshotPath, timestamp: d.timestamp, label: d.label || null, acknowledged: !!d.acknowledged, ackKind: d.ackKind || null }}
                    geom={geom || undefined} zCapa={2450} onClose={() => { setFicha(false); recargar(); }}
                    hasAlarm={pendientesCam.length > 0} onResolveAlarm={(_id, kind) => { setFicha(false); decidir(kind); }}
                    enAtencion={confirmada && !pendientesCam.length} onCerrarAtencion={(_id, como) => { setFicha(false); cerrarAtencion(como); }} />
            )}
            {editando && <Calibrador device={editando} modulo="intrusion" onClose={cerrarEdicion} />}
            <Ampliada src={ampliada} alCerrar={() => setAmpliada(null)} />
        </div>
    );
}

export function VistaIntrusion() {
    const { latir, setTitulo, setFondo, ajustes, silencio, puedeDecidir, tactil } = useMarco();
    useEffect(() => { setTitulo("Intrusión"); }, [setTitulo]);
    usarReloj();
    // El cliente elegido en la tira de la consola: la cola se pide ya filtrada al servidor.
    const [cliente, setCliente] = useState<string | null>(null);
    const { datos, error, recargar } = usarDatos<Datos>(tactil ? "/api/monitor/intrusion" : `/api/monitor/intrusion?consola=1${cliente ? `&cliente=${encodeURIComponent(cliente)}` : ""}`, INTERVALO_MS, latir);
    const [vivas, setVivas] = useState<Alarma[]>([]);
    const [nuevas, setNuevas] = useState<Det[]>([]);
    const [filtro, setFiltro] = useState<Filtro>("todas");
    const [camId, setCamId] = useState<string | null>(null);
    const [det, setDet] = useState<Det | null>(null);
    const [ampliada, setAmpliada] = useState<string | null>(null);
    useEffect(() => { if (datos) { setVivas(datos.pendientes); setNuevas([]); } }, [datos]);
    // La geometría y los horarios se leen de las cámaras en segundo plano (ISAPI): mientras falten,
    // el servidor avisa `incompleto` y se vuelve a preguntar pronto para que los overlays entren en
    // segundos, sin esperar la vuelta de 15 s. El primer pintado ya tiene cámaras, detecciones y alarmas.
    useEffect(() => {
        if (!datos?.incompleto) return;
        const t = setTimeout(() => recargar(), 2500);
        return () => clearTimeout(t);
    }, [datos?.incompleto, datos?.ahora, recargar]);
    // El socket adelanta la alarma: no se espera a la próxima consulta para ponerse rojo.
    useTiempoReal("general_detection", (d: any) => {
        if (!d?.id || !d.deviceId || d.type === "MOTION") return;
        setVivas((p) => (p.some((a) => a.id === d.id) ? p : [{ id: d.id, deviceId: d.deviceId, type: d.type, ts: d.timestamp || new Date().toISOString(), silenciada: !!d.silenciada }, ...p]));
        setNuevas((p) => (p.some((x) => x.id === d.id) ? p : [{ id: d.id, deviceId: d.deviceId, deviceName: d.deviceName || null, type: d.type, snapshotPath: d.snapshotPath || null, timestamp: d.timestamp || new Date().toISOString(), acknowledged: false, label: d.label || null }, ...p]));
        latir();
        setTimeout(recargar, 1500);
    });
    // omni-vision terminó de mirar una captura: se trae para dibujar las siluetas y el veredicto.
    useTiempoReal("detection_verified", () => { recargar(); });
    useTiempoReal("detection_snapshot", (d: any) => { if (d?.id && d.snapshotPath) setNuevas((p) => p.map((x) => (x.id === d.id ? { ...x, snapshotPath: d.snapshotPath } : x))); });

    const porCamara = useMemo(() => { const m = new Map<string, Alarma[]>(); for (const a of vivas) m.set(a.deviceId, [...(m.get(a.deviceId) || []), a]); return m; }, [vivas]);
    const atendiendo = useMemo(() => new Set(datos?.atendiendo || []), [datos]);
    // El fondo dice el estado de la pared con el mismo criterio que LPR y alarmas (lib/monitor/fondos):
    // rojo mientras haya una intrusión sin atender; ámbar si sólo quedan cámaras ya tomadas por alguien.
    // Lo silenciado no pone la pared en rojo (15/12): silenciar es «no me lo impongas», y el rojo es imponer.
    const tonoPared: TonoFondo | null = vivas.some((a) => !a.silenciada) ? "mal" : atendiendo.size ? "aviso" : null;
    // En escritorio (la consola) el rojo es el borde del evento y la cabecera: no se tiñe la pantalla entera.
    useEffect(() => { setFondo(tactil ? fondoDe(tonoPared, tonoPared === "mal") : null); }, [tonoPared, setFondo, tactil]);
    useEffect(() => () => setFondo(null), [setFondo]);
    const camaras = datos?.camaras || [];
    // La cámara en alarma más reciente va al lugar grande.
    const grandeId = useMemo(() => {
        const conAlarma = camaras.filter((c) => porCamara.has(c.id) || atendiendo.has(c.id));
        if (!conAlarma.length) return null;
        conAlarma.sort((a, b) => (porCamara.get(b.id)?.[0]?.ts || "").localeCompare(porCamara.get(a.id)?.[0]?.ts || ""));
        return conAlarma[0].id;
    }, [camaras, porCamara, atendiendo]);
    const ordenadas = useMemo(() => grandeId ? [camaras.find((c) => c.id === grandeId)!, ...camaras.filter((c) => c.id !== grandeId)] : camaras, [camaras, grandeId]);

    // La franja: lo que llegó por el socket arriba de lo que trajo la consulta, sin repetir.
    const clienteDeCam = useMemo(() => new Map((datos?.camaras || []).map((c) => [c.id, (c as { clienteId?: string | null }).clienteId || null])), [datos]);
    /** Quién tiene una detección: quien la tomó, o quien tiene tomado a su cliente (lo que acaba de entrar todavía no se repartió). */
    const duenoDe = useCallback((id: string, deviceId: string | null) => {
        const cl = deviceId ? clienteDeCam.get(deviceId) : null;
        return datos?.operadores?.[id] || (cl ? datos?.tomados?.[cl]?.operador : null) || null;
    }, [datos, clienteDeCam]);
    const franja = useMemo(() => {
        const base = datos?.franja || [];
        const ids = new Set(base.map((x) => x.id));
        return [...nuevas.filter((x) => !ids.has(x.id)), ...base].map((x) => { const dueno = duenoDe(x.id, x.deviceId); return { ...x, dueno, mio: !!dueno && dueno === datos?.yo }; });
    }, [datos, nuevas, duenoDe]);
    // Alguien tomó o soltó un cliente: se avisa a los demás y la cola se actualiza ya, sin esperar la próxima consulta.
    useTiempoReal("caso_tomado", (x: { operador?: string; texto?: string; auto?: boolean; cliente?: string; cuantas?: number; silenciado?: boolean }) => {
        // Lo que el reparto me asignó a mí se dice fuerte y suena: es mío desde ahora, y si no lo abro se le ofrece a otro.
        // Salvo que todo lo asignado esté silenciado: entra a la cola callado, sin ventana ni sonido para nadie.
        if (x?.silenciado) { /* callado */ }
        else if (x?.auto && x.operador === datos?.yo) { toast.success(`Te asignaron ${x.cliente || "un cliente"}${x.cuantas ? ` · ${x.cuantas} evento${x.cuantas !== 1 ? "s" : ""}` : ""}`); sonar("alarma"); }
        else if (x?.texto && x.operador !== datos?.yo) toast.info(x.texto);
        recargar();
    });
    useTiempoReal("caso_reofrecido", (x: { operador?: string; de?: string; texto?: string; cliente?: string; silenciado?: boolean }) => {
        if (x?.silenciado) { /* callado */ }
        else if (x?.operador === datos?.yo) { toast.success(`Te pasaron ${x.cliente || "un cliente"}: ${x.de} no lo abrió`); sonar("alarma"); }
        else if (x?.texto) toast.info(x.texto);
        recargar();
    });
    // Lo confirmado que espera sin dueño: a todos los que pueden atender, y suena.
    useTiempoReal("eventos_sin_dueno", (x: { texto?: string }) => { if (x?.texto && puedeDecidir) { toast.error(x.texto); sonar("alarma"); } });
    useTiempoReal("colas_ajustes", (x: { por?: string; texto?: string }) => { if (x?.texto && x.por !== datos?.yo) toast.info(x.texto); recargar(); });
    useTiempoReal("caso_soltado", (x: { operador?: string; texto?: string }) => { if (x?.texto && x.operador !== datos?.yo) toast.info(x.texto); recargar(); });
    // Un compañero se puso en pausa, volvió o se desconectó: lo suyo vuelve a la cola y hay que verlo ya.
    useTiempoReal("operador_estado", (x: { operador?: string; texto?: string }) => { if (x?.texto && x.operador !== datos?.yo) toast.info(x.texto); recargar(); });
    // La pausa que se pasó del tope se le avisa a los administradores.
    useTiempoReal("pausa_larga", (x: { texto?: string }) => { if (x?.texto && datos?.esAdmin) toast.info(x.texto); });
    // Episodios por prioridad (ver arriba). Un episodio pasa un filtro si alguna de sus detecciones lo pasa.
    const episodios = useMemo(() => episodiosDe(franja), [franja]);
    const visibles = useMemo(() => episodios.filter((e) => e.todos.some((d) => pasa(d, filtro))), [episodios, filtro]);
    const cuenta = (f: Filtro) => episodios.filter((e) => e.todos.some((d) => pasa(d, f))).length;
    const alternar = (f: Filtro) => setFiltro((x) => (x === f ? "todas" : f));

    // Sonido según el ajuste: una vez por alarma nueva, o repetir mientras haya pendientes.
    const modo = ajustes?.sonido?.intrusion || "off";
    const sonadas = useRef(new Set<string>());
    useEffect(() => {
        if (modo === "off" || silencio) return;
        // Lo que es de otro operador no suena acá (14/12): ya tiene quien lo atienda.
        // Ni lo silenciado (15/12: la consola no miraba la marca y sonaba igual; la ventana flotante sí la respetaba).
        const mias = vivas.filter((a) => { if (a.silenciada) return false; const o = duenoDe(a.id, a.deviceId); return !o || o === datos?.yo; });
        const nuevasAl = mias.filter((a) => !sonadas.current.has(a.id));
        if (nuevasAl.length) { sonar("alarma"); nuevasAl.forEach((a) => sonadas.current.add(a.id)); }
        if (modo !== "repetir" || !mias.length) return;
        const iv = setInterval(() => sonar("alarma"), REPETIR_MS);
        return () => clearInterval(iv);
    }, [vivas, modo, silencio, duenoDe, datos?.yo]);

    const n = camaras.length;
    const [mosaicoRef, tam] = useTamano<HTMLDivElement>();
    const lay = useMemo(() => medirMosaico(tam.w, tam.h, n, !!grandeId), [tam.w, tam.h, n, grandeId]);
    const paginas = Math.max(1, Math.ceil(n / lay.porPagina));
    const [pagina, setPagina] = useState(0);
    const pag = grandeId ? 0 : Math.min(pagina, paginas - 1);
    const enPagina = ordenadas.slice(pag * lay.porPagina, pag * lay.porPagina + lay.porPagina);
    const compacta = tam.w > 0 && (tam.w - HUECO * (lay.cols - 1)) / lay.cols < 420;
    const camAbierta = camId ? camaras.find((c) => c.id === camId) || null : null;
    const abrirCamara = useCallback((id: string) => { setDet(null); setCamId(id); }, []);
    // Pasa de página solo, salvo con una alarma (se queda en la primera, que la tiene grande) o una ficha abierta.
    const quieto = !!grandeId || !!camId || !!det;
    useEffect(() => {
        if (paginas <= 1 || quieto) return;
        const iv = setInterval(() => setPagina((p) => (p + 1) % paginas), PAGINA_MS);
        return () => clearInterval(iv);
    }, [paginas, quieto]);

    // Sin dedo, la consola de escritorio (ver arriba). La pantalla que se toca sigue con el mosaico.
    if (!tactil) return <Consola datos={datos} error={error} episodios={episodios} filtro={filtro} setFiltro={setFiltro} camaras={camaras} cliente={cliente} setCliente={setCliente} porCamara={porCamara} atendiendo={atendiendo}
        puedeDecidir={puedeDecidir} recargar={recargar} quitarVivas={(id) => setVivas((p) => p.filter((a) => a.deviceId !== id))} />;

    return (
        <div className="absolute inset-0 flex flex-col p-4">
            <div className="flex-1 min-h-0 flex gap-4">
                <div className="flex-1 min-w-0 flex flex-col gap-2">
                    <TiraSitios datos={datos?.sitios} puede={!!datos?.sitios?.puede} alCambiar={recargar} />
                    <div ref={mosaicoRef} className="flex-1 min-h-0 relative">
                        {!datos && !error && <div className="absolute inset-0 grid place-items-center text-[20px] text-muted-foreground">Cargando cámaras…</div>}
                        {error && !datos && <div className="absolute inset-0 grid place-items-center text-[20px] text-[var(--mal-texto)]">No se pudo leer el monitor: {error}</div>}
                        {datos && n === 0 && <div className="absolute inset-0 grid place-items-center text-[20px] text-muted-foreground">No hay cámaras de intrusión dadas de alta.</div>}
                        {tam.w > 0 && n > 0 && (
                            <AnimatePresence mode="wait" initial={false}>
                                <motion.div key={pag} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -30 }} transition={SUAVE}
                                    className="absolute inset-0 grid content-center"
                                    style={{ gap: HUECO, gridTemplateColumns: `repeat(${lay.cols}, minmax(0, 1fr))`, gridAutoRows: `${Math.floor(lay.alto)}px` }}>
                                    {enPagina.map((c) => <Canal key={c.id} cam={c} pendientes={porCamara.get(c.id) || []} confirmada={atendiendo.has(c.id)} grande={c.id === grandeId} compacta={compacta && c.id !== grandeId} alTocar={() => abrirCamara(c.id)} />)}
                                </motion.div>
                            </AnimatePresence>
                        )}
                    </div>
                    {paginas > 1 && (
                        <div className="shrink-0 flex items-center justify-center gap-3 text-[14px] text-muted-foreground">
                            <button type="button" onClick={() => setPagina((p) => (p - 1 + paginas) % paginas)} disabled={!!grandeId} aria-label="Página anterior" className={cn("grid h-10 w-10 place-items-center rounded-xl bg-card border border-border disabled:opacity-40", tocable)}><ChevronLeft size={18} /></button>
                            <div className="flex items-center gap-1.5">
                                {Array.from({ length: paginas }, (_, i) => <span key={i} className={cn("h-2 rounded-full transition-all", i === pag ? "w-6 bg-[var(--accion-en-oscuro)]" : "w-2 bg-white/25")} />)}
                            </div>
                            <span className="tabular-nums">{grandeId ? "Quieta en la alarma" : `${pag + 1} de ${paginas} · ${n} cámaras · pasa cada ${PAGINA_MS / 1000} s`}</span>
                            <button type="button" onClick={() => setPagina((p) => (p + 1) % paginas)} disabled={!!grandeId} aria-label="Página siguiente" className={cn("grid h-10 w-10 place-items-center rounded-xl bg-card border border-border disabled:opacity-40", tocable)}><ChevronRight size={18} /></button>
                        </div>
                    )}
                </div>

                {/* La franja: se desliza con el dedo y se filtra. Cada detección abre su ficha. */}
                <aside className="w-[340px] shrink-0 flex flex-col gap-2 min-h-0">
                    <div className="flex items-center justify-between px-1">
                        <span className="text-[13px] font-bold uppercase tracking-[0.14em] text-muted-foreground" title="Arriba lo que está sin atender y omni-vision confirmó; abajo, lo que no muestra a nadie y lo ya decidido.">Detecciones · por prioridad</span>
                        <span className="text-[13px] text-muted-foreground tabular-nums">{visibles.length}</span>
                    </div>
                    <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] shrink-0 pb-1">
                        {FILTROS.map((f) => (
                            <button key={f.v} type="button" onClick={() => setFiltro(f.v)} aria-pressed={filtro === f.v}
                                className={cn("h-11 px-3.5 rounded-full border text-[14px] font-semibold whitespace-nowrap", tocable,
                                    filtro === f.v ? "border-[var(--accion-en-oscuro)] bg-[color-mix(in_oklab,var(--accion-en-oscuro)_18%,transparent)] text-foreground" : "border-border text-muted-foreground")}>
                                {f.l} <span className="tabular-nums opacity-70">{cuenta(f.v)}</span>
                            </button>
                        ))}
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col gap-2 pr-1 snap-y">
                        <AnimatePresence initial={false}>
                            {visibles.map((e) => <Renglon key={e.clave} d={e.rep} veces={e.todos.length} desde={e.desde} hasta={e.hasta} tenue={e.rango === 3}
                                geom={camaras.find((c) => c.id === e.rep.deviceId)?.geom} alTocar={() => setDet(e.rep)} />)}
                        </AnimatePresence>
                        {datos && visibles.length === 0 && <div className="text-[15px] text-muted-foreground px-1 py-4 inline-flex items-center gap-2"><Clock size={16} /> {filtro === "todas" ? "Sin detecciones recientes" : "Ninguna con este filtro"}</div>}
                    </div>
                </aside>
            </div>

            <FichaCamara cam={camAbierta} pendientes={camAbierta ? porCamara.get(camAbierta.id) || [] : []} confirmada={!!camAbierta && atendiendo.has(camAbierta.id)}
                alCerrar={() => setCamId(null)} alAmpliar={setAmpliada} alVerDeteccion={(d) => { setCamId(null); setDet(d); }}
                silencio={camAbierta ? datos?.sitios?.camarasSilenciadas?.find((s) => s.id === camAbierta.id) : undefined}
                silenciar={datos?.sitios?.puede ? async (hasta) => {
                    if (!camAbierta) return;
                    const r = hasta === false
                        ? await fetch(`/api/intrusion/silencios?alcance=camara&id=${encodeURIComponent(camAbierta.id)}`, { method: "DELETE" })
                        : await fetch("/api/intrusion/silencios", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ alcance: "camara", id: camAbierta.id, hasta }) });
                    if (r.ok) recargar();
                } : undefined}
                decidir={puedeDecidir ? async (accion) => {
                    if (!camAbierta) return;
                    const id = camAbierta.id;
                    if (accion === "real" || accion === "false") { await ackAlarms(id, accion); if (accion === "real") await setAttending(id, true); setVivas((p) => p.filter((a) => a.deviceId !== id)); }
                    else { await setAttending(id, false); if (accion === "era-falsa") await reclasificarComoFalsa(id); }
                    recargar();
                } : undefined} />
            <FichaDeteccion d={det} geom={det ? camaras.find((c) => c.id === det.deviceId)?.geom : null} alCerrar={() => setDet(null)} alAmpliar={setAmpliada} alVerCamara={(id) => abrirCamara(id)}
                marcar={puedeDecidir ? async (id, kind) => { const r = await marcarDeteccion(id, kind); if (r.ok) { setDet((d) => (d && d.id === id ? { ...d, acknowledged: true, ackKind: kind } : d)); recargar(); } } : undefined} />
            <Ampliada src={ampliada} alCerrar={() => setAmpliada(null)} />
        </div>
    );
}

/** Tres números chicos lado a lado. */
function Cifras({ items }: { items: { l: string; v: number | null; c?: string }[] }) {
    return (
        <div className="grid grid-cols-3 gap-2">
            {items.map((x) => (
                <div key={x.l} className="rounded-xl bg-card border border-border px-3 py-2.5">
                    <div className={cn("text-[26px] font-bold tabular-nums leading-none", x.c)}>{x.v ?? "—"}</div>
                    <div className="text-[12.5px] text-muted-foreground mt-1">{x.l}</div>
                </div>
            ))}
        </div>
    );
}

/**
 * La ficha de una cámara: el vivo grande con su línea y su zona, si está en alarma y si está
 * armada, los números de hoy y sus últimas detecciones. Se lee de /api/monitor/intrusion/camara.
 */
type Decision = "real" | "false" | "resuelta" | "era-falsa";

function FichaCamara({ cam, pendientes, confirmada, alCerrar, alAmpliar, alVerDeteccion, decidir, silencio, silenciar }: {
    cam: Cam | null; pendientes: Alarma[]; confirmada: boolean; alCerrar: () => void; alAmpliar: (f: string) => void; alVerDeteccion: (d: Det) => void;
    /** Sólo con sesión del panel y permiso de intrusión (ver monitor/layout). Sin esto, la ficha no decide. */
    decidir?: (accion: Decision) => Promise<void>;
    /** Esta cámara está callada una por una (lib-silencios): hasta cuándo. undefined = avisa. */
    silencio?: { hasta: number | null };
    /** Callar o volver a avisar SÓLO esta cámara. Sólo con sesión y permiso de armar. `false` = reactivar. */
    silenciar?: (hasta: number | null | false) => Promise<void>;
}) {
    const [callando, setCallando] = useState(false);
    const callar = async (h: number | null | false) => { if (!silenciar) return; setCallando(true); try { await silenciar(h); } finally { setCallando(false); } };
    const [haciendo, setHaciendo] = useState<Decision | null>(null);
    const hacer = async (a: Decision) => { if (!decidir) return; setHaciendo(a); try { await decidir(a); } finally { setHaciendo(null); } };
    const [info, setInfo] = useState<{ detecciones: Det[]; hoy: Hoy } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [k, setK] = useState(0);
    const id = cam?.id || null;
    useEffect(() => {
        if (!id) return;
        setInfo(null); setError(null);
        fetch(`/api/monitor/intrusion/camara?id=${encodeURIComponent(id)}`, { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `El servidor respondió ${r.status}`); setInfo(j); })
            .catch((e) => setError(e?.message || "sin respuesta"));
        const iv = setInterval(() => setK((x) => x + 1), SNAPSHOT_FICHA_MS);
        return () => clearInterval(iv);
    }, [id]);
    const enAlarma = pendientes.length > 0 || confirmada;
    const vivo = id ? `/api/snapshot/${id}?w=960&t=${k}` : "";
    return (
        <CajonPared abierto={!!cam} titulo="Ficha de la cámara" alCerrar={alCerrar} cierraSoloMs={FICHA_SE_CIERRA_MS} ancho={640}>
            {cam && (
                <div className="p-5 space-y-5">
                    <div>
                        <div className="text-[26px] font-bold leading-tight">{legible(cam.name)}</div>
                        {cam.nvrName && <div className="text-[15px] text-muted-foreground inline-flex items-center gap-1.5 mt-0.5"><Server size={14} /> {cam.nvrName}{cam.ch != null ? ` · CH ${cam.ch}` : ""}</div>}
                    </div>
                    <button type="button" onClick={() => alAmpliar(`/api/snapshot/${cam.id}?t=${Date.now()}`)}
                        className={cn("relative block w-full aspect-video rounded-2xl overflow-hidden bg-neutral-900", tocable)} aria-label="Ver el vivo grande">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={vivo} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
                        <GeomOverlay geom={cam.geom} alert={enAlarma} />
                        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 text-[12px] font-bold uppercase tracking-wider text-white"><span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" /> Vivo</span>
                        <span className="absolute bottom-3 right-3 grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white"><Maximize2 size={18} /></span>
                    </button>

                    {/* El estado, en una frase y en su tono. */}
                    <div className={cn("rounded-2xl px-4 py-3.5 flex items-center gap-3", enAlarma ? (pendientes.length ? "pleno-mal" : "pleno-aviso") : "bg-card border border-border")}>
                        {enAlarma ? <ShieldAlert size={28} className="shrink-0" /> : <ShieldCheck size={28} className="shrink-0 tono-bien" />}
                        <div className="min-w-0">
                            <div className="text-[18px] font-bold leading-tight">{pendientes.length ? `Intrusión detectada · ${pendientes.length} sin confirmar` : confirmada ? "Intrusión confirmada · sin resolver" : "Sin alarma"}</div>
                            <div className={cn("text-[14px] mt-0.5", enAlarma ? "opacity-90" : "text-muted-foreground")}>{enAlarma ? (decidir ? "Decidí desde acá: queda registrado igual que en el panel." : "Se confirma y se resuelve desde el panel de OmniAccess.") : "La cámara avisa sola si algo cruza su línea o entra a su zona."}</div>
                        </div>
                    </div>
                    {decidir && enAlarma && (
                        <div className="grid grid-cols-2 gap-2">
                            {pendientes.length ? (<>
                                <BotonDecision onClick={() => hacer("false")} cargando={haciendo === "false"} Icono={Ban} texto="Falsa alarma" />
                                <BotonDecision onClick={() => hacer("real")} cargando={haciendo === "real"} Icono={ShieldAlert} texto="Es real: la atiendo" tono="mal" />
                            </>) : (<>
                                <BotonDecision onClick={() => hacer("era-falsa")} cargando={haciendo === "era-falsa"} Icono={Ban} texto="Era falsa alarma" />
                                <BotonDecision onClick={() => hacer("resuelta")} cargando={haciendo === "resuelta"} Icono={ShieldCheck} texto="Resuelta" tono="accion" />
                            </>)}
                        </div>
                    )}
                    {(silencio || silenciar) && (
                        <div className="rounded-xl bg-neutral-900 px-4 py-3">
                            <div className="text-[12px] font-bold uppercase tracking-[0.14em] text-white/55 mb-1.5">Avisos de esta cámara</div>
                            {silencio ? (
                                <div className="flex items-center gap-3">
                                    <span className="flex-1 text-[15px] font-semibold text-amber-400">Silenciada {silencio.hasta ? `hasta ${new Date(silencio.hasta).toLocaleString("es-UY", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}` : "hasta que la reactiven"}</span>
                                    {silenciar && <button type="button" disabled={callando} onClick={() => callar(false)} className={cn("h-11 px-4 rounded-xl text-[14px] font-bold bg-emerald-600 text-white disabled:opacity-40", tocable)}>Volver a avisar</button>}
                                </div>
                            ) : (
                                <div className="grid grid-cols-3 gap-2">
                                    {([["1 h", () => Date.now() + 3_600_000], ["4 h", () => Date.now() + 4 * 3_600_000], ["Hasta reactivar", () => null]] as [string, () => number | null][]).map(([r, h]) => (
                                        <button key={r} type="button" disabled={callando} onClick={() => callar(h())} className={cn("h-11 rounded-xl text-[14px] font-semibold bg-white/8 text-white hover:bg-amber-500/20 disabled:opacity-40", tocable)}>Silenciar {r}</button>
                                    ))}
                                </div>
                            )}
                            <p className="text-[12.5px] text-white/55 mt-1.5">Silenciada, sus eventos siguen saltando acá; lo que no sale es el aviso{(info?.hoy.total ?? 0) >= 20 ? ` · hoy lleva ${info!.hoy.total} detecciones` : ""}.</p>
                        </div>
                    )}
                    {cam.horarios && <div className="rounded-xl bg-neutral-900 px-4 py-3 [&_span]:!text-[13px]"><div className="text-[12px] font-bold uppercase tracking-[0.14em] text-white/55 mb-1">Armado</div><ResumenArmado h={cam.horarios} /></div>}

                    <Cifras items={[{ l: "Detecciones hoy", v: info?.hoy.total ?? null }, { l: "Reales hoy", v: info?.hoy.reales ?? null, c: info?.hoy.reales ? "tono-mal" : undefined }, { l: "Falsas hoy", v: info?.hoy.falsas ?? null }]} />

                    <div>
                        <div className="text-[13px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-2">Últimas detecciones de esta cámara</div>
                        {error ? <p className="text-[15px] tono-mal">No se pudieron leer: {error}</p>
                            : !info ? <div className="py-6 grid place-items-center text-muted-foreground"><Loader2 size={22} className="animate-spin" /></div>
                                : info.detecciones.length === 0 ? <p className="text-[15px] text-muted-foreground">Todavía no detectó nada.</p>
                                    : <div className="rounded-2xl border border-border divide-y divide-border overflow-hidden">
                                        {info.detecciones.map((d) => {
                                            const m = metaDe(d.type); const e = estadoDe(d); const f = fotoDe(d, 240);
                                            return (
                                                <button key={d.id} type="button" onClick={() => alVerDeteccion(d)} className={cn("w-full flex items-center gap-3 px-3 py-2.5 text-left bg-card min-h-[64px]", tocable)}>
                                                    <span className="relative w-24 h-14 rounded-lg overflow-hidden bg-neutral-900 shrink-0">
                                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                                        {f && <img src={f} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />}
                                                    </span>
                                                    <span className="min-w-0 flex-1">
                                                        <span className="flex items-center gap-1.5 text-[15px] font-semibold"><m.Icon size={14} className={m.cls.split(" ")[0]} /> {m.label}{d.label && CLASE[d.label] ? <span className="text-muted-foreground font-normal">· {CLASE[d.label]}</span> : null}</span>
                                                        <span className="block text-[13px] text-muted-foreground tabular-nums">{fecha(d.timestamp)} · {horaCorta(d.timestamp)} · {hace(d.timestamp)}</span>
                                                    </span>
                                                    <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-bold uppercase shrink-0", e.c)}>{e.t}</span>
                                                    <ChevronRight size={18} className="text-muted-foreground shrink-0" />
                                                </button>
                                            );
                                        })}
                                    </div>}
                    </div>
                </div>
            )}
        </CajonPared>
    );
}

/** La ficha de una detección: la captura, qué fue, cuándo exactamente, de qué cámara y su estado. */
function FichaDeteccion({ d: d0, geom, alCerrar, alAmpliar, alVerCamara, marcar }: { d: Det | null; geom?: Geom | null; alCerrar: () => void; alAmpliar: (f: string) => void; alVerCamara: (id: string) => void; marcar?: (id: string, kind: "real" | "false") => Promise<void> }) {
    /* La verificación de una detección abierta desde la ficha de la cámara no viene en la franja:
       se pide aparte, y se vuelve a pedir cuando vision-worker avisa que la terminó. */
    const [verif, setVerif] = useState<Verificacion | null>(null);
    const pedir = useCallback(() => {
        if (!d0?.id) return;
        fetch(`/api/monitor/intrusion/verificacion?ids=${encodeURIComponent(d0.id)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).then((j: Record<string, Verificacion>) => setVerif(j?.[d0.id] || null)).catch(() => { });
    }, [d0?.id]);
    useEffect(() => { setVerif(null); if (d0 && !d0.verif?.analisis) pedir(); }, [d0?.id]); // eslint-disable-line react-hooks/exhaustive-deps
    useTiempoReal("detection_verified", (x: any) => { if (x?.id && x.id === d0?.id) pedir(); });
    const d = d0 ? { ...d0, verif: d0.verif?.analisis ? d0.verif : verif || d0.verif } : null;
    const [grabacion, setGrabacion] = useState(false);
    useEffect(() => { setGrabacion(false); }, [d?.id]);
    const [haciendo, setHaciendo] = useState<"real" | "false" | null>(null);
    const hacer = async (k: "real" | "false") => { if (!marcar || !d) return; setHaciendo(k); try { await marcar(d.id, k); } finally { setHaciendo(null); } };
    const m = d ? metaDe(d.type) : null;
    const e = d ? estadoDe(d) : null;
    const foto = d ? fotoGrande(d) : null;
    return (
        // Mientras se mira la grabación la ficha no se cierra sola: nadie toca la pantalla mientras mira un video.
        <CajonPared abierto={!!d} titulo="Ficha de la detección" alCerrar={alCerrar} cierraSoloMs={grabacion ? undefined : FICHA_SE_CIERRA_MS} ancho={760}>
            {d && m && e && (
                <div className="p-5 space-y-5">
                    <button type="button" disabled={!foto} onClick={() => foto && alAmpliar(foto)}
                        className={cn("relative block w-full aspect-video rounded-2xl overflow-hidden bg-neutral-900", foto && tocable)}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {foto ? <img src={foto} alt="" draggable={false} className="absolute inset-0 w-full h-full object-contain bg-black" /> : <span className="absolute inset-0 grid place-items-center text-white/30"><Camera size={40} /></span>}
                        {foto && d.verif?.analisis && <CapaAnalisis analisis={d.verif.analisis} geom={geomDeIntrusion(geom)} />}
                        <span className="absolute top-3 left-3"><Veredicto d={d} grande /></span>
                        {foto && <span className="absolute bottom-3 right-3 grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white"><Maximize2 size={18} /></span>}
                    </button>
                    {/* Doble verificación: el cuadro que sacó omni-vision del canal, segundos después. */}
                    {d.verif?.analisis?.propio && (
                        <button type="button" onClick={() => alAmpliar(`/api/monitor/intrusion/verificacion/${d.id}`)} className={cn("relative block w-full aspect-video rounded-2xl overflow-hidden bg-neutral-900", tocable)}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/monitor/intrusion/verificacion/${d.id}`} alt="" draggable={false} className="absolute inset-0 w-full h-full object-contain bg-black" />
                            <CapaAnalisis analisis={d.verif.analisis.propio} geom={geomDeIntrusion(geom)} />
                            <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/60 border border-white/20 text-white text-[13px] font-semibold">
                                <ScanEye size={14} /> Cuadro propio · {d.verif.propio?.despuesS ?? "?"} s después{d.verif.propio ? ` · ${VEREDICTOS[d.verif.propio.veredicto].rotulo.toLowerCase()}` : ""}
                            </span>
                        </button>
                    )}
                    <div className="flex items-start gap-3">
                        <span className={cn("grid h-14 w-14 place-items-center rounded-2xl shrink-0", m.cls)}><m.Icon size={26} /></span>
                        <div className="min-w-0 flex-1">
                            <div className="text-[24px] font-bold leading-tight">{m.label}{d.label && CLASE[d.label] ? ` · ${CLASE[d.label]}` : ""}</div>
                            <div className="text-[16px] text-muted-foreground mt-0.5">{legible(d.deviceName) || "Cámara"}</div>
                        </div>
                        <span className={cn("inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[13px] font-bold uppercase shrink-0", e.c)}><e.Ic size={14} /> {e.t}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-xl bg-card border border-border px-4 py-3">
                            <div className="text-[12.5px] text-muted-foreground">Hora exacta</div>
                            <div className="text-[28px] font-bold tabular-nums leading-tight">{horaCorta(d.timestamp)}</div>
                            <div className="text-[13px] text-muted-foreground">{fecha(d.timestamp)} · {hace(d.timestamp)}</div>
                        </div>
                        <div className="rounded-xl bg-card border border-border px-4 py-3">
                            <div className="text-[12.5px] text-muted-foreground">Estado</div>
                            <div className="text-[18px] font-bold leading-tight mt-1">{!d.acknowledged ? "Esperando confirmación" : d.ackKind === "false" ? "Archivada como falsa alarma" : "Confirmada como real"}</div>
                            <div className="text-[13px] text-muted-foreground mt-0.5">{marcar ? "Se puede corregir abajo" : "Se decide desde el panel"}</div>
                        </div>
                    </div>
                    {marcar && (
                        <div className="grid grid-cols-2 gap-2">
                            {d.ackKind !== "false" && <BotonDecision onClick={() => hacer("false")} cargando={haciendo === "false"} Icono={Ban} texto={d.acknowledged ? "Era falsa alarma" : "Falsa alarma"} />}
                            {(d.ackKind === "false" || !d.acknowledged) && <BotonDecision onClick={() => hacer("real")} cargando={haciendo === "real"} Icono={ShieldAlert} texto={d.acknowledged ? "Era real" : "Fue real"} tono="mal" />}
                        </div>
                    )}
                    {d.deviceId && (
                        <div className="grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setGrabacion(true)} className={cn("h-14 rounded-2xl bg-[var(--accion)] text-white text-[16px] font-bold inline-flex items-center justify-center gap-2", tocable)}>
                                <PlayCircle size={20} /> Ver la grabación
                            </button>
                            <button type="button" onClick={() => alVerCamara(d.deviceId!)} className={cn("h-14 rounded-2xl bg-muted text-foreground text-[16px] font-semibold inline-flex items-center justify-center gap-2", tocable)}>
                                <Camera size={20} /> La cámara en vivo
                            </button>
                        </div>
                    )}
                    {d.verif?.veredicto && (
                        <div className="rounded-xl bg-card border border-border px-4 py-3 flex items-start gap-3">
                            <ScanEye size={20} className="mt-0.5 shrink-0 text-muted-foreground" />
                            <div className="min-w-0">
                                <div className="text-[16px] font-bold">omni-vision: {VEREDICTOS[d.verif.veredicto].rotulo}{d.verif.fuente === "propio" ? " (en el cuadro propio)" : ""}</div>
                                <div className="text-[14px] text-muted-foreground leading-snug">{VEREDICTOS[d.verif.veredicto].explica}{d.verif.tocan.some(Boolean) ? " En rojo, la parte que toca." : ""} Es una ayuda: la alarma la decide una persona.</div>
                                {d.verif.aviso === "RETENIDO" && <div className="text-[14px] mt-1 font-semibold">El aviso por WhatsApp/Telegram no salió: sólo se vio {d.verif.veredicto === "ANIMAL" ? "un animal" : "la escena vacía"}.</div>}
                            </div>
                        </div>
                    )}
                    <AnalisisDeteccion id={d.id} grande />
                    {grabacion && d.deviceId && <VerGrabacion deviceId={d.deviceId} nombre={d.deviceName} instanteMs={new Date(d.timestamp).getTime()} canal={d.ch ?? null} onClose={() => setGrabacion(false)} />}
                </div>
            )}
        </CajonPared>
    );
}

/** Un botón de decisión de 56 px: grande para el dedo, con su espera mientras el servidor contesta. */
function BotonDecision({ onClick, cargando, Icono, texto, tono }: { onClick: () => void; cargando: boolean; Icono: any; texto: string; tono?: "mal" | "accion" }) {
    return (
        <button type="button" onClick={onClick} disabled={cargando}
            className={cn("h-14 rounded-2xl text-[16px] font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60", tocable, tono === "mal" ? "pleno-mal" : tono === "accion" ? "bg-[var(--accion)] text-white" : "bg-muted text-foreground")}>
            {cargando ? <Loader2 size={20} className="animate-spin" /> : <Icono size={20} />} {texto}
        </button>
    );
}
