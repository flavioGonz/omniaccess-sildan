"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sileo as toast } from "sileo";
import { Camera, Crosshair, Plus, Search, Trash2, Waypoints, LocateFixed } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { getVisualTrackLinks, setVisualTrackLinks, type TrackLink } from "@/app/actions/detections";
import { idCanal, ubicacion, type Canal } from "@/components/monitor/camaras/piezas";
import { BotonPanel, Seccion, TarjetaElemento, Vacio, type Modulo } from "@/components/calibrador/piezas";
import { cn } from "@/lib/utils";

/**
 * Módulo «Visual Track» del calibrador único (1/12). Nico: «en el calibrador también debe existir
 * el ícono para configurar ahí también el visual track».
 *
 * El seguimiento visual ya se configuraba en dos lugares —la cámara abierta en el monitor (el
 * ícono de la mira) y la baldosa de la pared— y los dos piden estar mirando esa cámara en el
 * monitor. El calibrador es donde se viene a dejar lista una cámara, y ahí faltaba.
 *
 * Son LOS MISMOS datos (Setting VISUAL_TRACK_LINKS, por id de cámara, el punto en 0–1 del cuadro):
 * lo que se marca acá aparece en el monitor, en la pared y en la ficha de intrusión, y al revés.
 * No hay un formato nuevo ni una copia.
 *
 * Qué cambia respecto del monitor: acá se guarda con el botón «Guardar» del calibrador, como los
 * otros módulos, y no en cada movimiento — se puede acomodar todo y revertir. Los puntos no son
 * figuras del lienzo (que dibuja líneas y polígonos): van en una capa propia, encima.
 *
 * La lista de vecinas es la de la pared (/api/monitor/camaras): incluye los canales de un NVR que
 * no son equipo, que también se pueden enlazar.
 */
const COLOR = "#38bdf8";
const lim = (v: number) => Math.max(0, Math.min(1, v));
/** Dónde está un punto, en palabras: para la lista, que no muestra la escena. */
export const zonaDelCuadro = (x: number, y: number) => {
    const v = y < 0.34 ? "arriba" : y > 0.66 ? "abajo" : "al medio";
    const h = x < 0.34 ? "a la izquierda" : x > 0.66 ? "a la derecha" : "al centro";
    return v === "al medio" && h === "al centro" ? "en el centro" : `${v}, ${h}`;
};

/** Los puntos sobre la escena: se arrastran. Va encima del lienzo (que en este módulo no dibuja nada). */
function CapaEnlaces({ links, nombreDe, seleccion, alElegir, alMover, alQuitar, editable }: {
    links: TrackLink[]; nombreDe: (id: string) => string | null; seleccion: string | null;
    /** Sin permiso para cambiar el seguimiento: los puntos se ven donde están y no se mueven ni se quitan. */
    editable: boolean;
    alElegir: (id: string | null) => void; alMover: (id: string, x: number, y: number) => void; alQuitar: (id: string) => void;
}) {
    const caja = useRef<HTMLDivElement>(null);
    const arrastrando = useRef<string | null>(null);
    const mover = (e: React.PointerEvent) => {
        const id = arrastrando.current, el = caja.current; if (!id || !el) return;
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
        alMover(id, lim((e.clientX - r.left) / r.width), lim((e.clientY - r.top) / r.height));
    };
    return (
        <div ref={caja} className={cn("absolute inset-0 z-10 touch-none select-none", !editable && "pointer-events-none")} onPointerMove={mover}
            onPointerUp={() => { arrastrando.current = null; }} onPointerDown={() => alElegir(null)}>
            {links.map((l) => {
                const nombre = nombreDe(l.to), sel = seleccion === l.to;
                return (
                    <div key={l.to} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%`, zIndex: sel ? 2 : 1 }}>
                        <div onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); arrastrando.current = l.to; alElegir(l.to); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
                            className={cn("flex h-10 items-center gap-1.5 rounded-full pl-2.5 text-white visor-panel ring-2", editable ? "cursor-move pr-1" : "pr-3.5", sel ? "ring-white" : "ring-[var(--accion-en-oscuro)]", !nombre && "opacity-60")}
                            title={nombre ? "Arrastrá hasta el punto por donde se sale hacia esta cámara" : "Esta cámara ya no está en la pared"}>
                            <Crosshair size={15} className="shrink-0 text-[var(--accion-en-oscuro)]" />
                            <span className="max-w-[180px] truncate text-[13px] font-semibold">{nombre || "Cámara que ya no está"}</span>
                            {editable && <button type="button" aria-label={`Quitar ${nombre || "el enlace"}`} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); alQuitar(l.to); }}
                                className="grid h-8 w-8 place-items-center rounded-full text-white/85 hover:bg-[var(--mal)]"><Trash2 size={14} /></button>}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

export function useVisualTrack(deviceId: string, activo: boolean, /** El rol puede cambiar el seguimiento (reglas de intrusión o ajustes); si no, se ve y no se toca. */ puedeEditar = true): Modulo {
    const [links, setLinks] = useState<TrackLink[] | null>(null);
    const [original, setOriginal] = useState("[]");
    const [canales, setCanales] = useState<Canal[] | null>(null);
    const [errorCanales, setErrorCanales] = useState(false);
    const [seleccion, setSeleccion] = useState<string | null>(null);
    const [buscar, setBuscar] = useState("");
    const [guardando, setGuardando] = useState(false);

    const cargar = useCallback(async () => {
        const l = await getVisualTrackLinks(deviceId).catch(() => [] as TrackLink[]);
        setLinks(l); setOriginal(JSON.stringify(l)); setSeleccion(null);
    }, [deviceId]);
    const traerCanales = useCallback(async () => {
        setErrorCanales(false);
        try {
            const d = await fetch("/api/monitor/camaras", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
            setCanales(Array.isArray(d?.canales) ? d.canales : []);
        } catch { setErrorCanales(true); }
    }, []);
    // Se lee al entrar al módulo, no al abrir el calibrador: la lista de la pared consulta los NVR.
    useEffect(() => { if (!activo || links) return; const t = setTimeout(() => { void cargar(); void traerCanales(); }, 0); return () => clearTimeout(t); }, [activo, links, cargar, traerCanales]);

    const porId = useMemo(() => new Map((canales || []).map((c) => [idCanal(c), c])), [canales]);
    const actuales = useMemo(() => links || [], [links]);
    const sucio = !!links && JSON.stringify(links) !== original;
    const candidatos = useMemo(() => {
        const q = buscar.trim().toLowerCase();
        return (canales || []).filter((c) => idCanal(c) !== deviceId && !actuales.some((l) => l.to === idCanal(c)) && (!q || `${c.nombre} ${ubicacion(c)}`.toLowerCase().includes(q)));
    }, [canales, deviceId, actuales, buscar]);

    const agregar = (c: Canal) => {
        const id = idCanal(c);
        // Nace en el centro, corrido un poco si ya hay otro ahí: dos puntos encimados parecen uno.
        const ocupados = actuales.filter((l) => Math.abs(l.x - 0.5) < 0.04).length;
        setLinks([...actuales, { to: id, x: 0.5, y: lim(0.5 + ocupados * 0.09) }]); setSeleccion(id); setBuscar("");
    };
    const quitar = (id: string) => { setLinks(actuales.filter((l) => l.to !== id)); setSeleccion((s) => (s === id ? null : s)); };
    const mover = (id: string, x: number, y: number) => setLinks((prev) => (prev || []).map((l) => (l.to === id ? { ...l, x, y } : l)));

    const guardar = async () => {
        if (!links) return;
        setGuardando(true);
        try {
            const r = await setVisualTrackLinks(deviceId, links).catch(() => ({ ok: false }));
            if (!r?.ok) { toast.error({ title: "No se pudo guardar el seguimiento visual", description: "Hace falta permiso para configurar reglas de intrusión o ajustes." }); return; }
            setOriginal(JSON.stringify(links));
            toast.success({ title: "Seguimiento visual guardado", description: links.length ? `${links.length} ${links.length === 1 ? "salida marcada" : "salidas marcadas"}. Ya se ve en el monitor y en la pared.` : "Esta cámara quedó sin salidas marcadas." });
        } finally { setGuardando(false); }
    };

    const panel = (
        <>
            <Seccion titulo="Visual Track" icono={Crosshair} ayuda="El seguimiento visual: desde el vivo de esta cámara se pasa a la cámara vecina tocando un ícono, sin buscarla en la pared.">
                <p className="text-[12px] leading-snug text-foreground/60">
                    Marcá <b className="text-foreground/85">por dónde se sale de esta escena</b> hacia cada cámara vecina: la puerta, la esquina, el final de la calle.
                    En el monitor aparece un ícono en ese punto; tocarlo abre la vecina y deja esta chica en una esquina para volver.
                </p>
                <p className="flex items-start gap-1.5 text-[11.5px] leading-snug text-foreground/45">
                    <Waypoints size={13} className="mt-0.5 shrink-0" />
                    <span>Es el mismo que se edita desde la cámara abierta en el monitor y desde la pared: lo que guardes acá se ve allá.</span>
                </p>
            </Seccion>

            <Seccion titulo={`Salidas de esta cámara${actuales.length ? ` · ${actuales.length}` : ""}`} icono={LocateFixed} ayuda="Cada salida es una cámara vecina y el punto de esta escena por donde se pasa a ella. Arrastrá el punto sobre la imagen para ubicarlo.">
                {!links ? <p className="flex items-center gap-2 text-[12px] text-foreground/55"><Loader2 size={13} className="animate-spin" /> Leyendo lo guardado…</p>
                    : !actuales.length ? <Vacio>Todavía no hay ninguna. Elegí una cámara vecina abajo: aparece en el centro de la imagen y la arrastrás hasta la salida.</Vacio>
                        : (
                            <div className="space-y-1">
                                {actuales.map((l) => {
                                    const c = porId.get(l.to);
                                    return (
                                        <TarjetaElemento key={l.to} color={COLOR} apagado={!!canales && !c} elegido={seleccion === l.to} alElegir={() => setSeleccion(seleccion === l.to ? null : l.to)}
                                            nombre={c?.nombre || (canales ? "Cámara que ya no está en la pared" : "…")} detalle={`${c ? `${ubicacion(c)} · ` : ""}${zonaDelCuadro(l.x, l.y)}`}
                                            extra={<span role="button" tabIndex={0} aria-label={`Quitar ${c?.nombre || "el enlace"}`} title="Quitar esta salida"
                                                onClick={(e) => { e.stopPropagation(); quitar(l.to); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); quitar(l.to); } }}
                                                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-foreground/45 hover:bg-red-500/15 hover:text-red-500"><Trash2 size={13} /></span>} />
                                    );
                                })}
                            </div>
                        )}
                {actuales.length > 0 && <p className="text-[11px] leading-snug text-foreground/45">Arrastrá cada punto sobre la imagen. Si alguno queda debajo de este panel, plegalo con la tecla P. Con «Vivo» arriba se ve pasar a alguien y se confirma que el punto cae en la salida.</p>}
            </Seccion>

            <Seccion titulo="Agregar una cámara vecina" icono={Plus} ayuda="Las cámaras de la pared: los equipos y los canales de cada grabador. No aparecen esta cámara ni las que ya están marcadas.">
                <label className="flex h-9 items-center gap-2 rounded-[6px] bg-foreground/[0.06] px-2.5 text-foreground/70 focus-within:ring-1 focus-within:ring-[var(--accion)]">
                    <Search size={14} className="shrink-0" />
                    <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar por nombre o grabador" aria-label="Buscar una cámara vecina"
                        className="min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-foreground/35" />
                </label>
                {errorCanales ? (
                    <div className="space-y-2">
                        <p className="text-[12px] text-red-500">No se pudo traer la lista de cámaras.</p>
                        <BotonPanel onClick={() => void traerCanales()}>Reintentar</BotonPanel>
                    </div>
                ) : !canales ? <p className="flex items-center gap-2 text-[12px] text-foreground/55"><Loader2 size={13} className="animate-spin" /> Trayendo las cámaras…</p>
                    : !candidatos.length ? <Vacio>{buscar.trim() ? "Ninguna cámara coincide con la búsqueda." : "No quedan cámaras para agregar."}</Vacio>
                        : (
                            <div className="max-h-[260px] space-y-0.5 overflow-y-auto pr-1">
                                {candidatos.slice(0, 60).map((c) => (
                                    <button key={idCanal(c)} type="button" onClick={() => agregar(c)} title="Agregarla: aparece en el centro de la imagen"
                                        className="group flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left hover:bg-foreground/[0.06]">
                                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-foreground/[0.06] text-foreground/60"><Camera size={13} /></span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-[12.5px] font-semibold text-foreground">{c.nombre}</span>
                                            <span className="block truncate text-[11px] text-foreground/45">{ubicacion(c)}</span>
                                        </span>
                                        <Plus size={14} className="shrink-0 text-foreground/30 group-hover:text-[var(--accion)]" />
                                    </button>
                                ))}
                                {candidatos.length > 60 && <p className="px-2.5 py-1 text-[11px] text-foreground/45">Hay {candidatos.length - 60} más: afiná la búsqueda.</p>}
                            </div>
                        )}
            </Seccion>
        </>
    );

    return {
        disponible: true,
        formas: [], seleccion, setSeleccion,
        herramienta: null, setHerramienta: () => { },
        dock: [],
        alCrear: () => { }, alCambiar: () => { },
        capa: activo && links ? <CapaEnlaces links={actuales} nombreDe={(id) => (canales ? porId.get(id)?.nombre || null : "…")} seleccion={seleccion} alElegir={setSeleccion} alMover={mover} alQuitar={quitar} editable={puedeEditar} /> : null,
        panel,
        sucio, guardando,
        guardar: puedeEditar ? guardar : undefined, revertir: () => { try { setLinks(JSON.parse(original)); } catch { setLinks([]); } setSeleccion(null); },
    };
}
