"use client";
import { createPortal } from "react-dom";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Tooltip } from "react-tooltip";
import {
    ChevronRight, Folder, FolderOpen, FolderPlus, Pencil, Trash2, Layers, Inbox, Car, Radar, HardDrive, Cpu,
    KeyRound, Satellite, Siren, DoorOpen, ScanFace, Users,
    Eye, EyeOff, ChevronsDownUp, ChevronsUpDown, GripVertical, Check, X, Palette, MousePointerClick, PanelLeftClose, PanelLeftOpen,
    Power, PowerOff, ShieldCheck, Plus, Video, ChevronDown,
} from "lucide-react";
import { vistaDe } from "@/lib/vista-equipo";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Cajon, CajonContenido } from "@/components/ui/cajon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { diagnosticoDe } from "@/lib/salud-motivo";
/** Igual que en lib/apagado (no se importa de ahí: ese archivo usa la base y esto corre en el navegador). */
const APAGADO_SIN_AREA = "__sin_area";
import { sileo as toast } from "sileo";
import { crearArea, editarArea, borrarArea, borrarEquiposDeArea, resumenParaBorrar, leerAreas, moverArea, asignarEquipos, apagarGrupo, type Area, type EstadoAreas, type EquipoABorrar } from "@/app/actions/areas";

/** Lo que contesta `resumenParaBorrar`: cuántos son y cuáles, para poder mirarlos antes de borrar. */
type Resumen = { total: number; conDatos: number; vacios: number; equipos: EquipoABorrar[] };

/**
 * Árbol de áreas para agrupar equipos. Todo por arrastrar y soltar:
 *  - un equipo (desde la tabla o desde el árbol) sobre un área → queda en esa área;
 *  - un equipo sobre «Sin área» → sale de toda área;
 *  - un área sobre otra → pasa a ser sub-área; sobre el borde superior/inferior → se reordena;
 *  - un área sobre «Todas» → vuelve a la raíz.
 * Elegir un nodo filtra la tabla (el área y todas sus sub-áreas).
 */

export const MIME_EQUIPOS = "application/x-omni-equipos";
const MIME_AREA = "application/x-omni-area";
export const SIN_AREA = "__sin__";
export const TODAS = "__todas__";
const COLORES = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#0ea5e9", "#8b5cf6", "#ec4899", "#14b8a6"];

/**
 * El ícono de cada tipo, con el mismo color que su vista en Dispositivos (TYPE_META).
 *
 * Estaban sólo los tres primeros y el resto caía en el engranaje genérico: en el árbol, «Centrales
 * de alarma» y «Porteros» se veían iguales (17/11). Un tipo que no esté acá sigue andando con el
 * genérico; esto es sólo cómo se ve.
 */
export const ICONO_TIPO: Record<string, { I: any; c: string; t: string }> = {
    LPR_CAMERA: { I: Car, c: "text-amber-500", t: "Cámara LPR" },
    LPR_INTERIOR: { I: Car, c: "text-amber-500", t: "LPR interior" },
    CAMERA: { I: Radar, c: "text-red-500", t: "Cámara de intrusión" },
    VIDEO: { I: Video, c: "text-sky-500", t: "Cámara, sólo video" },
    NVR: { I: HardDrive, c: "text-sky-500", t: "NVR" },
    FACE_TERMINAL: { I: ScanFace, c: "text-teal-500", t: "Acceso facial" },
    QUEUE_COUNTER: { I: Users, c: "text-violet-500", t: "Contador de filas" },
    ALARM_HUB: { I: Siren, c: "text-red-500", t: "Central de alarma" },
    DOOR_INTERCOM: { I: DoorOpen, c: "text-cyan-500", t: "Portero" },
    ACCESS_CONTROL: { I: KeyRound, c: "text-indigo-500", t: "Control de acceso" },
    GPS: { I: Satellite, c: "text-emerald-500", t: "GPS" },
};
/** `tipoActual` cuando no hay un tipo elegido: el árbol cuenta todos los equipos. */
export const TODOS_LOS_TIPOS = "*";

export function IconoTipo({ tipo, size = 13, className }: { tipo: string; size?: number; className?: string }) {
    const m = ICONO_TIPO[tipo] || { I: Cpu, c: "text-muted-foreground", t: tipo };
    return <m.I size={size} className={cn(m.c, className)} />;
}

/** Arranca el arrastre de uno o más equipos, con una «pastilla» como imagen de arrastre. */
export function arrastrarEquipos(e: React.DragEvent, ids: string[], etiqueta: string) {
    e.dataTransfer.setData(MIME_EQUIPOS, JSON.stringify(ids));
    e.dataTransfer.setData("text/plain", etiqueta);
    e.dataTransfer.effectAllowed = "move";
    try {
        const p = document.createElement("div");
        p.textContent = ids.length > 1 ? `${ids.length} equipos` : etiqueta;
        p.style.cssText = "position:fixed;top:-100px;left:-100px;padding:6px 12px;border-radius:999px;background:#4f46e5;color:#fff;font:600 12px system-ui;box-shadow:0 8px 24px rgba(0,0,0,.35);white-space:nowrap";
        document.body.appendChild(p);
        e.dataTransfer.setDragImage(p, 12, 14);
        setTimeout(() => p.remove(), 0);
    } catch { }
}

/** ¿El equipo está en `areaId` o en alguna de sus sub-áreas? */
export function enArea(estado: EstadoAreas, deviceId: string, areaId: string): boolean {
    if (areaId === TODAS) return true;
    const a = estado.equipos[deviceId];
    if (areaId === SIN_AREA) return !a || !estado.areas.some((x) => x.id === a);
    let cur: string | null | undefined = a;
    for (let i = 0; cur && i < 100; i++) { if (cur === areaId) return true; cur = estado.areas.find((x) => x.id === cur)?.padre; }
    return false;
}

type Zona = "antes" | "dentro" | "despues";

/*
 * 29/10, Nico: «esta sección de áreas me encanta, pero está muy saturada». Cada fila tenía un
 * interruptor verde, una pastilla con el número, a veces otra roja con las alertas, y los equipos con
 * alertas con el nombre en rojo: veinte cosas pidiendo atención a la vez, y casi ninguna la merecía.
 * Ahora una fila en reposo dice sólo su nombre y cuántos equipos tiene, en gris; si algo de adentro
 * anda mal, un punto rojo. El interruptor y las acciones aparecen al pasar el mouse, y un área
 * apagada lo dice con un ícono chico, que es lo único que distingue su estado.
 */
export function ArbolAreas({ estado, setEstado, devices, tiposVisibles, tipoActual, seleccion, onSeleccion, onAbrirEquipo, health = {}, alertasDe = {}, tipos = [], onTipo, estados = [], estadoActual = null, onEstado, estadoPie, colapsado = false, onColapsar, alBorrarEquipos }: {
    estado: EstadoAreas; setEstado: (e: EstadoAreas) => void; devices: any[]; tiposVisibles: string[]; tipoActual: string;
    seleccion: string; onSeleccion: (id: string) => void; onAbrirEquipo?: (d: any) => void; health?: Record<string, any>; alertasDe?: Record<string, any[]>;
    /** Filtros por tipo de equipo (debajo de las áreas). */
    tipos?: { tipo: string; rotulo: string; cuenta: number; alertas?: number }[]; onTipo?: (t: string) => void;
    /** Filtros por estado (debajo de los tipos, 15/12): se suman al tipo y al área. Tocar el elegido lo suelta. */
    estados?: { clave: string; rotulo: string; ayuda: string; cuenta: number; alerta?: boolean; icono: React.ComponentType<{ size?: number; className?: string }> }[];
    estadoActual?: string | null; onEstado?: (clave: string | null) => void;
    /** Una línea al pie del bloque de estado (de cuándo es el censo). */
    estadoPie?: React.ReactNode;
    colapsado?: boolean; onColapsar?: (v: boolean) => void;
    /** Se borraron equipos desde el árbol: la pantalla vuelve a traer la lista. */
    alBorrarEquipos?: () => void;
}) {
    const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
    /**
     * Cuál de los tres bloques tiene el lugar (15/12). Nico, con el árbol reducido a cuatro renglones
     * porque «Tipo de equipo» y «Estado» ocupaban quince fijos debajo: «áreas queda muy apretado,
     * debés expandir cada bloque al estar posicionado».
     *
     * Uno solo abierto a la vez. Con `areas`, los dos filtros quedan en un renglón cada uno que dice lo
     * que tienen elegido, y el árbol se lleva todo el alto. Se abre con un clic (o trabajando adentro
     * del árbol), no al pasar el mouse: bajar del árbol a «Estado» cruza «Tipo de equipo», y si ese se
     * abriera solo, empujaría «Estado» fuera de debajo del puntero. Queda como se dejó.
     */
    const [bloque, setBloqueState] = useState<Bloque>("areas");
    const setBloque = (b: Bloque) => { setBloqueState(b); try { localStorage.setItem("devices.bloque", b); } catch { } };
    useEffect(() => { const t = setTimeout(() => { try { const v = localStorage.getItem("devices.bloque"); if (v === "tipo" || v === "estado") setBloqueState(v); } catch { } }, 0); return () => clearTimeout(t); }, []);
    const [verEquipos, setVerEquipos] = useState(true);
    const [editando, setEditando] = useState<string | null>(null);
    const [borrando, setBorrando] = useState<string | null>(null);
    const [paleta, setPaleta] = useState<string | null>(null);
    const [sobre, setSobre] = useState<{ id: string; zona: Zona } | null>(null);
    const arrastrandoArea = useRef<string | null>(null);
    /** Lo que se está por apagar o prender (área, «Sin área» o tipo), esperando la confirmación. */
    const [pidiendo, setPidiendo] = useState<{ clave: string; titulo: string; apagar: boolean } | null>(null);
    /** Borrar un área con equipos adentro, o los equipos sin área: va con cartel, no con el «¿Borrar?» chico. */
    const [borrarPedido, setBorrarPedido] = useState<{ areaId: string | null; titulo: string; n: number } | null>(null);
    const [borrandoAhora, setBorrandoAhora] = useState<"vacios" | "todos" | null>(null);
    /** El resumen de lo que se va a borrar, con su clave: el cajón sólo lo dibuja (así se puede ver sin base). */
    const [resumenBorrar, setResumenBorrar] = useState<{ clave: string; r: Resumen } | null>(null);
    const [aplicando, setAplicando] = useState(false);
    const apagadas = useMemo(() => new Set(estado.apagadas || []), [estado.apagadas]);
    /** El área de arriba que está apagada (si la hay): las de abajo quedan apagadas con ella. */
    const apagadaPorArriba = (areaId: string): Area | null => {
        let cur = estado.areas.find((x) => x.id === areaId)?.padre;
        for (let i = 0; cur && i < 100; i++) { if (apagadas.has(cur)) return estado.areas.find((x) => x.id === cur) || null; cur = estado.areas.find((x) => x.id === cur)?.padre; }
        return null;
    };
    const esVista = (d: any, t: string) => vistaDe(d) === t;
    const afectados = (clave: string): any[] => clave.startsWith("tipo:") ? devices.filter((d) => esVista(d, clave.slice(5))) : devices.filter((d) => enArea(estado, d.id, clave === APAGADO_SIN_AREA ? SIN_AREA : clave));
    const confirmar = async () => {
        if (!pidiendo) return;
        setAplicando(true);
        try {
            const r = await apagarGrupo(pidiendo.clave, pidiendo.apagar);
            const { resumen, ...e } = r;
            setEstado(e);
            toast.success({ title: pidiendo.apagar ? `«${pidiendo.titulo}» apagada` : `«${pidiendo.titulo}» activa de nuevo`, description: `${resumen.cambiaron} ${resumen.cambiaron === 1 ? "equipo" : "equipos"} ${pidiendo.apagar ? "dejaron de consumirse" : "vuelven a consumirse"}` });
            setPidiendo(null);
        } catch (er: any) { toast.error({ title: "No se pudo", description: er?.message }); }
        finally { setAplicando(false); }
    };

    useEffect(() => { try { const v = JSON.parse(localStorage.getItem("areas.abiertas") || "[]"); setAbiertas(new Set(v)); setVerEquipos(localStorage.getItem("areas.verEquipos") !== "0"); } catch { } }, []);
    const guardarAbiertas = (s: Set<string>) => { setAbiertas(s); try { localStorage.setItem("areas.abiertas", JSON.stringify([...s])); } catch { } };
    const alternar = (id: string) => { const s = new Set(abiertas); s.has(id) ? s.delete(id) : s.add(id); guardarAbiertas(s); };

    // Por la vista y no por el tipo guardado (lib/vista-equipo): una «Sólo video» es CAMERA con ese modo.
    const visibles = useMemo(() => devices.filter((d) => tiposVisibles.includes(vistaDe(d))), [devices, tiposVisibles]);
    const hijas = (padre: string | null) => estado.areas.filter((a) => a.padre === padre).sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre));
    const equiposDe = (areaId: string) => visibles.filter((d) => estado.equipos[d.id] === areaId).sort((a, b) => a.name.localeCompare(b.name));
    const sinArea = visibles.filter((d) => enArea(estado, d.id, SIN_AREA));
    /** ¿El equipo entra en el tipo elegido? Sin tipo elegido (TODOS_LOS_TIPOS), todos. */
    const deTipo = (d: any) => tipoActual === TODOS_LOS_TIPOS || vistaDe(d) === tipoActual;
    const contar = (areaId: string) => visibles.filter((d) => deTipo(d) && enArea(estado, d.id, areaId)).length;
    /**
     * Cuántos equipos se llevaría borrar esa rama: TODOS los del árbol, no los del tipo que se está
     * mirando ni los de las vistas visibles. Borrar no respeta filtros, y el número del cartel tiene
     * que ser el que de verdad se va a borrar.
     */
    const aBorrar = (areaId: string | null) => devices.filter((d) => enArea(estado, d.id, areaId ?? SIN_AREA)).length;

    // Qué tiene guardado cada uno de los que se van a borrar. Se pide al abrir el cajón.
    const claveBorrar = borrarPedido ? String(borrarPedido.areaId) : "";
    useEffect(() => {
        if (!borrarPedido) return;
        let vivo = true;
        resumenParaBorrar(borrarPedido.areaId)
            .then((r) => { if (vivo) setResumenBorrar({ clave: claveBorrar, r }); })
            .catch(() => { if (vivo) setResumenBorrar({ clave: claveBorrar, r: { total: 0, conDatos: 0, vacios: 0, equipos: [] } }); });
        return () => { vivo = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [claveBorrar]);

    const ejecutar = async (p: Promise<EstadoAreas>, ok?: string) => {
        try { const e = await p; setEstado(e); if (ok) toast.success({ title: ok }); }
        catch (e: any) {
            // Pantalla abierta desde antes de un despliegue: la acción ya no existe en el servidor.
            // Decirlo y recargar, en vez de un «No se pudo» que no explica nada (22/10).
            if (/Failed to find Server Action|older or newer deployment|was not found on the server/i.test(String(e?.message))) {
                toast.error({ title: "Hay una versión nueva del panel", description: "Recargando la página: volvé a arrastrarlo." });
                setTimeout(() => window.location.reload(), 1200);
                return;
            }
            toast.error({ title: "No se pudo", description: e?.message });
        }
    };
    const nueva = async (padre: string | null) => {
        try {
            const e = await crearArea(padre ? "Nueva sub-área" : "Nueva área", padre);
            setEstado(e);
            const creada = e.areas[e.areas.length - 1];
            if (padre) guardarAbiertas(new Set([...abiertas, padre]));
            setEditando(creada.id);
        } catch (er: any) { toast.error({ title: "No se pudo crear", description: er?.message }); }
    };

    const zonaDe = (ev: React.DragEvent, esArea: boolean): Zona => {
        if (!esArea || !arrastrandoArea.current) return "dentro";
        const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
        const y = ev.clientY - r.top;
        return y < r.height * 0.28 ? "antes" : y > r.height * 0.72 ? "despues" : "dentro";
    };
    const aceptar = (ev: React.DragEvent) => ev.dataTransfer.types.includes(MIME_EQUIPOS) || ev.dataTransfer.types.includes(MIME_AREA);

    const soltar = async (ev: React.DragEvent, destino: string) => {
        ev.preventDefault();
        const zona = sobre?.zona || "dentro";
        setSobre(null);
        const eqs = ev.dataTransfer.getData(MIME_EQUIPOS);
        const area = ev.dataTransfer.getData(MIME_AREA);
        arrastrandoArea.current = null;
        if (eqs) {
            const ids: string[] = JSON.parse(eqs);
            const dest = destino === SIN_AREA || destino === TODAS ? null : destino;
            const nombre = dest ? estado.areas.find((a) => a.id === dest)?.nombre : null;
            await ejecutar(asignarEquipos(ids, dest), dest ? `${ids.length > 1 ? `${ids.length} equipos` : "Equipo"} en «${nombre}»` : "Equipo sin área");
            if (dest) guardarAbiertas(new Set([...abiertas, dest]));
            return;
        }
        if (area && area !== destino) {
            if (destino === TODAS || destino === SIN_AREA) { await ejecutar(moverArea(area, null)); return; }
            const d = estado.areas.find((a) => a.id === destino);
            if (!d) return;
            if (zona === "dentro") { await ejecutar(moverArea(area, destino)); guardarAbiertas(new Set([...abiertas, destino])); }
            else {
                const herm = hijas(d.padre).filter((h) => h.id !== area);
                const i = herm.findIndex((h) => h.id === destino);
                await ejecutar(moverArea(area, d.padre, zona === "antes" ? i : i + 1));
            }
        }
    };

    /** Sube desde el área de cada equipo marcado hasta la raíz. El tope evita un ciclo en datos rotos. */
    const ramasCon = (ids: string[]) => {
        const out = new Set<string>();
        const padre = new Map(estado.areas.map((a) => [a.id, a.padre]));
        for (const deviceId of ids) for (let id: string | null | undefined = estado.equipos[deviceId], n = 0; id && n < 50; id = padre.get(id), n++) out.add(id);
        return out;
    };
    /** Un equipo pide atención si tiene alertas o no contesta, salvo que esté apagado a propósito. */
    const mal = (d: any) => { const h = health[d.id]; return !h?.apagado && (!!alertasDe[d.id]?.length || h?.reachable === false); };
    const conProblema = useMemo(() => ramasCon(devices.filter(mal).map((d) => d.id)), [estado, devices, health, alertasDe]); // eslint-disable-line react-hooks/exhaustive-deps
    const props = (id: string, esArea: boolean) => ({
        onDragOver: (ev: React.DragEvent) => { if (!aceptar(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; const z = zonaDe(ev, esArea); if (sobre?.id !== id || sobre.zona !== z) setSobre({ id, zona: z }); },
        onDragLeave: (ev: React.DragEvent) => { if (!(ev.currentTarget as HTMLElement).contains(ev.relatedTarget as Node)) setSobre((s) => (s?.id === id ? null : s)); },
        onDrop: (ev: React.DragEvent) => soltar(ev, id),
    });

    const fila = (a: Area, nivel: number): React.ReactNode => {
        const sub = hijas(a.id);
        const eqs = verEquipos ? equiposDe(a.id) : [];
        const abierta = abiertas.has(a.id);
        const tieneHijos = sub.length > 0 || eqs.length > 0;
        const sel = seleccion === a.id;
        const z = sobre?.id === a.id ? sobre.zona : null;
        const arriba = apagadaPorArriba(a.id);
        const apagada = apagadas.has(a.id) || !!arriba;
        return (
            <div>
                <div {...props(a.id, true)}
                    draggable={editando !== a.id}
                    onDragStart={(ev) => { arrastrandoArea.current = a.id; ev.dataTransfer.setData(MIME_AREA, a.id); ev.dataTransfer.effectAllowed = "move"; ev.stopPropagation(); }}
                    onDragEnd={() => { arrastrandoArea.current = null; setSobre(null); }}
                    onClick={() => onSeleccion(a.id)}
                    className={cn("group relative flex items-center gap-1.5 h-8 pr-1.5 rounded-lg cursor-pointer select-none transition-colors",
                        sel ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)] text-foreground" : "hover:bg-accent/70 text-foreground/90",
                        z === "dentro" && "ring-2 ring-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_10%,transparent)]")}
                    style={{ paddingLeft: 6 + nivel * 14 }}>
                    {z === "antes" && <span className="absolute left-2 right-2 -top-px h-0.5 rounded bg-[var(--accion)]" />}
                    {z === "despues" && <span className="absolute left-2 right-2 -bottom-px h-0.5 rounded bg-[var(--accion)]" />}
                    <button type="button" onClick={(e) => { e.stopPropagation(); alternar(a.id); }} className={cn("h-5 w-5 grid place-items-center rounded text-muted-foreground hover:text-foreground", !tieneHijos && "invisible")}>
                        <ChevronRight size={13} className={cn("transition-transform duration-200", abierta && "rotate-90")} />
                    </button>
                    {abierta ? <FolderOpen size={15} style={{ color: apagada ? undefined : a.color }} className={cn("shrink-0", apagada && "text-muted-foreground/60")} /> : <Folder size={15} style={{ color: apagada ? undefined : a.color }} className={cn("shrink-0", apagada && "text-muted-foreground/60")} fill={apagada ? "none" : a.color} fillOpacity={0.18} />}
                    {editando === a.id ? (
                        <NombreEditable inicial={a.nombre} onListo={(n) => { setEditando(null); if (n && n !== a.nombre) ejecutar(editarArea(a.id, { nombre: n })); }} />
                    ) : (
                        <span className={cn("flex-1 min-w-0 truncate text-[12.5px] font-semibold", apagada && "text-muted-foreground")} onDoubleClick={(e) => { e.stopPropagation(); setEditando(a.id); }}>{a.nombre}</span>
                    )}
                    {/* Cuentas de los equipos gestionadas desde esta área (openspec usuarios-de-equipos). */}
                    {editando !== a.id && a.cuentas?.gestionada && <ShieldCheck size={12} className="tono-bien shrink-0" aria-label="Cuentas gestionadas" />}
                    {borrando === a.id ? (
                        <span className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <span className="text-[10.5px] text-red-500 font-semibold">¿Borrar?</span>
                            <button type="button" onClick={() => { setBorrando(null); ejecutar(borrarArea(a.id), "Área borrada: sus equipos pasaron al área de arriba"); if (seleccion === a.id) onSeleccion(TODAS); }} className="h-6 w-6 grid place-items-center rounded bg-red-500 text-white"><Check size={12} /></button>
                            <button type="button" onClick={() => setBorrando(null)} className="h-6 w-6 grid place-items-center rounded hover:bg-accent"><X size={12} /></button>
                        </span>
                    ) : (
                        <>
                            <span className="hidden group-hover:flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                                <button type="button" onClick={() => nueva(a.id)} data-tooltip-id="tt-areas" data-tooltip-content="Nueva sub-área" className="h-6 w-6 grid place-items-center rounded text-muted-foreground hover:text-foreground hover:bg-background"><FolderPlus size={12.5} /></button>
                                <button type="button" onClick={() => setEditando(a.id)} data-tooltip-id="tt-areas" data-tooltip-content="Renombrar (o doble clic)" className="h-6 w-6 grid place-items-center rounded text-muted-foreground hover:text-foreground hover:bg-background"><Pencil size={12} /></button>
                                <button type="button" onClick={() => setPaleta(paleta === a.id ? null : a.id)} data-tooltip-id="tt-areas" data-tooltip-content="Color" className="h-6 w-6 grid place-items-center rounded text-muted-foreground hover:text-foreground hover:bg-background"><Palette size={12} /></button>
                                <button type="button" onClick={() => { const n = aBorrar(a.id); if (n) setBorrarPedido({ areaId: a.id, titulo: a.nombre, n }); else setBorrando(a.id); }}
                                    data-tooltip-id="tt-areas" data-tooltip-content="Borrar el área. Si tiene equipos, pregunta si se borran con ella o quedan sin área." className="h-6 w-6 grid place-items-center rounded text-muted-foreground hover:text-red-500 hover:bg-background"><Trash2 size={12} /></button>
                            </span>
                            <span className="flex items-center gap-1.5 group-hover:hidden">
                                {!apagada && conProblema.has(a.id) && <Punto titulo="Hay equipos con alertas o sin respuesta" />}
                                {apagada && <PowerOff size={11} className="text-muted-foreground/70" aria-label="Apagada" />}
                                <Cuenta n={contar(a.id)} />
                            </span>
                            <span className="hidden group-hover:flex items-center pl-0.5">
                                <MiniInterruptor prendido={!apagada} bloqueado={!!arriba}
                                    titulo={arriba ? `Apagada con «${arriba.nombre}»: se reactiva desde ahí` : apagada ? `Apagada: OmniAccess no consume sus equipos. Tocá para reactivarla.` : `Apagar «${a.nombre}»: OmniAccess deja de consumir sus equipos`}
                                    onClick={() => setPidiendo({ clave: a.id, titulo: a.nombre, apagar: !apagadas.has(a.id) })} />
                            </span>
                        </>
                    )}
                </div>
                <AnimatePresence initial={false}>
                    {paleta === a.id && (
                        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                            <div className="flex gap-1.5 py-1.5" style={{ paddingLeft: 30 + nivel * 14 }}>
                                {COLORES.map((c) => <button key={c} type="button" onClick={() => { setPaleta(null); ejecutar(editarArea(a.id, { color: c })); }} className={cn("h-5 w-5 rounded-full ring-offset-2 ring-offset-background", a.color === c && "ring-2 ring-foreground/40")} style={{ background: c }} />)}
                            </div>
                        </motion.div>
                    )}
                    {abierta && tieneHijos && (
                        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden relative">
                            <span className="absolute top-0 bottom-1 w-px bg-border" style={{ left: 15 + nivel * 14 }} />
                            {sub.map((h) => <Fragment key={h.id}>{fila(h, nivel + 1)}</Fragment>)}
                            {eqs.map((d) => <Fragment key={d.id}>{hoja(d, nivel + 1)}</Fragment>)}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        );
    };

    const hoja = (d: any, nivel: number): React.ReactNode => {
        const h = health[d.id];
        return (
            <div draggable onDragStart={(ev) => { ev.stopPropagation(); arrastrarEquipos(ev, [d.id], d.name); }}
                onClick={() => onAbrirEquipo?.(d)}
                data-tooltip-id="tt-equipo" data-equipo-id={d.id} data-equipo-nombre={d.name} data-equipo-tipo={ICONO_TIPO[vistaDe(d) === "VIDEO" ? "VIDEO" : d.deviceType]?.t || d.deviceType}
                data-equipo-ip={d.ip || ""} data-equipo-foto={SIN_FOTO.has(d.deviceType) ? undefined : "1"}
                className={cn("group flex items-center gap-1.5 h-7 pr-2 rounded-md cursor-grab active:cursor-grabbing hover:bg-accent/60", (!deTipo(d) || h?.apagado) && "opacity-60")}
                style={{ paddingLeft: 26 + nivel * 14 }}>
                <GripVertical size={11} className="text-muted-foreground/40 group-hover:text-muted-foreground shrink-0 -ml-3.5" />
                <IconoTipo tipo={vistaDe(d) === "VIDEO" ? "VIDEO" : d.deviceType} size={12.5} className="shrink-0" />
                <span className="flex-1 min-w-0 truncate text-[12px] text-foreground/80">{d.name}</span>
                {h?.apagado ? <PowerOff size={10} className="text-muted-foreground/70 shrink-0" />
                    : mal(d) ? <Punto titulo={h?.reachable === false ? diagnosticoDe(h).rotulo : "Con alertas"} aviso={h?.reachable === false && diagnosticoDe(h).tono === "aviso"} />
                        : <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", h?.reachable ? "bg-[color-mix(in_oklab,var(--bien)_70%,transparent)]" : "bg-muted-foreground/25")} />}
            </div>
        );
    };

    const raiz = (id: string, I: any, titulo: string, cuenta: number, ayuda: string, claveApagado?: string, alBorrar?: () => void): React.ReactNode => {
        const z = sobre?.id === id;
        const apagada = !!claveApagado && apagadas.has(claveApagado);
        return (
            <div {...props(id, false)} onClick={() => onSeleccion(id)} data-tooltip-id="tt-areas" data-tooltip-content={ayuda}
                className={cn("group flex items-center gap-2 h-8 px-2.5 rounded-lg cursor-pointer select-none transition-colors",
                    seleccion === id ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)]" : "hover:bg-accent/70",
                    z && "ring-2 ring-[var(--accion)]")}>
                <I size={15} className="text-muted-foreground shrink-0" />
                <span className={cn("flex-1 text-[12.5px] font-semibold", apagada && "text-muted-foreground")}>{titulo}</span>
                {apagada && <PowerOff size={11} className="text-muted-foreground/70 group-hover:hidden" aria-label="Apagado" />}
                {alBorrar && (
                    <button type="button" onClick={(e) => { e.stopPropagation(); alBorrar(); }} data-tooltip-id="tt-areas"
                        data-tooltip-content="Borrar estos equipos de OmniAccess. Son los que quedaron sueltos al borrar sus áreas."
                        className="hidden group-hover:grid h-6 w-6 place-items-center rounded text-muted-foreground hover:text-red-500 hover:bg-background"><Trash2 size={12} /></button>
                )}
                <span className={cn(claveApagado && "group-hover:hidden")}><Cuenta n={cuenta} /></span>
                {claveApagado && <span className="hidden group-hover:flex"><MiniInterruptor prendido={!apagada} titulo={apagada ? `Apagado: OmniAccess no consume estos equipos. Tocá para reactivar.` : `Apagar «${titulo}»: OmniAccess deja de consumir estos equipos`}
                    onClick={() => setPidiendo({ clave: claveApagado, titulo, apagar: !apagada })} /></span>}
            </div>
        );
    };

    const raices = hijas(null);
    const todasAbiertas = estado.areas.length > 0 && estado.areas.every((a) => abiertas.has(a.id));
    const tipoElegido = tipos.find((t) => t.tipo === tipoActual);
    const alertasDeTipos = tipos.reduce((n, t) => n + (t.alertas || 0), 0);
    const filtros = tipos.length > 0 && (
        <BloquePlegable titulo="Tipo de equipo" abierto={bloque === "tipo"} alAlternar={() => setBloque(bloque === "tipo" ? "areas" : "tipo")}
            resumen={<>
                {tipoElegido ? <IconoTipo tipo={tipoElegido.tipo} size={13} className="shrink-0" /> : <Layers size={13} className="shrink-0 text-muted-foreground" />}
                <span className="truncate text-[12px] font-semibold text-foreground/85">{tipoElegido?.rotulo || "Todos"}</span>
                {!!(tipoElegido ? tipoElegido.alertas : alertasDeTipos) && <Punto titulo={`${tipoElegido ? tipoElegido.alertas : alertasDeTipos} con alertas o sin respuesta`} />}
                <Cuenta n={tipoElegido ? tipoElegido.cuenta : tipos.reduce((n, t) => n + t.cuenta, 0)} />
            </>}>
            {/* «Todos» (15/12, Nico: «un tipo de equipo Todos, para poder mostrar todo»): sin él, ver el
                parque entero pedía ir tipo por tipo. No lleva interruptor: apagar todo no es un tipo. */}
            {(() => {
                const activo = tipoActual === TODOS_LOS_TIPOS;
                const alertas = tipos.reduce((s, t) => s + (t.alertas || 0), 0);
                return (
                    <div role="button" tabIndex={0} onClick={() => onTipo?.(TODOS_LOS_TIPOS)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTipo?.(TODOS_LOS_TIPOS); } }}
                        className={cn("w-full flex items-center gap-2.5 h-8 px-2.5 rounded-lg transition-colors text-left cursor-pointer",
                            activo ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)]" : "hover:bg-accent/70")}>
                        <Layers size={14} className="shrink-0 text-muted-foreground" />
                        <span className={cn("flex-1 text-[12.5px] font-semibold", !activo && "text-foreground/85")}>Todos</span>
                        <span className="flex items-center gap-1.5">
                            {!!alertas && <Punto titulo={`${alertas} con alertas o sin respuesta`} />}
                            <Cuenta n={tipos.reduce((s, t) => s + t.cuenta, 0)} activo={activo} />
                        </span>
                    </div>
                );
            })()}
            {tipos.map((t) => {
                const activo = t.tipo === tipoActual; const m = ICONO_TIPO[t.tipo];
                return (
                    <div key={t.tipo} role="button" tabIndex={0} onClick={() => onTipo?.(t.tipo)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTipo?.(t.tipo); } }}
                        className={cn("group w-full flex items-center gap-2.5 h-8 px-2.5 rounded-lg transition-colors text-left cursor-pointer",
                            activo ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)]" : "hover:bg-accent/70")}>
                        <IconoTipo tipo={t.tipo} size={14} className={cn("shrink-0", apagadas.has(`tipo:${t.tipo}`) && "opacity-50")} />
                        <span className={cn("flex-1 text-[12.5px] font-semibold", !activo && "text-foreground/85", apagadas.has(`tipo:${t.tipo}`) && "text-muted-foreground")}>{t.rotulo}</span>
                        <span className="flex items-center gap-1.5 group-hover:hidden">
                            {!!t.alertas && <Punto titulo={`${t.alertas} con alertas o sin respuesta`} />}
                            {apagadas.has(`tipo:${t.tipo}`) && <PowerOff size={11} className="text-muted-foreground/70" aria-label="Apagadas" />}
                            <Cuenta n={t.cuenta} activo={activo} />
                        </span>
                        <span className="hidden group-hover:flex">
                            <MiniInterruptor prendido={!apagadas.has(`tipo:${t.tipo}`)}
                                titulo={apagadas.has(`tipo:${t.tipo}`) ? `Apagadas: OmniAccess no consume las ${t.rotulo.toLowerCase()}. Tocá para reactivar.` : `Apagar todas las ${t.rotulo.toLowerCase()}`}
                                onClick={() => setPidiendo({ clave: `tipo:${t.tipo}`, titulo: t.rotulo, apagar: !apagadas.has(`tipo:${t.tipo}`) })} />
                        </span>
                    </div>
                );
            })}
        </BloquePlegable>
    );
    /* El bloque «Estado» (15/12, Nico): lo que se le pregunta a un parque para aprontarlo. Se suma al
       tipo y al área elegidos; el número es de todo el parque. Un número en rojo es algo para atender. */
    const estadoElegido = estados.find((e) => e.clave === estadoActual);
    const filtrosEstado = estados.length > 0 && (
        <BloquePlegable titulo="Estado" abierto={bloque === "estado"} alAlternar={() => setBloque(bloque === "estado" ? "areas" : "estado")}
            /* Plegado no es vacío: con un filtro puesto, lo dice y se puede soltar ahí mismo; sin
               ninguno, muestra lo que hay para atender (los números en rojo del bloque). */
            resumen={estadoElegido ? (
                <button type="button" onClick={() => onEstado?.(null)} data-tooltip-id="tt-areas" data-tooltip-content="Soltar este filtro"
                    className="pointer-events-auto inline-flex h-6 min-w-0 items-center gap-1.5 rounded-full border border-[color-mix(in_oklab,var(--accion)_40%,transparent)] bg-[color-mix(in_oklab,var(--accion)_12%,transparent)] pl-2 pr-1.5 text-[11.5px] font-semibold tono-accion hover:bg-[color-mix(in_oklab,var(--accion)_20%,transparent)]">
                    <span className="truncate">{estadoElegido.rotulo}</span><span className="tabular-nums">{estadoElegido.cuenta}</span><X size={11} className="shrink-0" />
                </button>
            ) : estados.some((e) => e.alerta && e.cuenta) ? estados.filter((e) => e.alerta && e.cuenta).map((e) => (
                <span key={e.clave} className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums tono-mal" data-tooltip-id="tt-areas" data-tooltip-content={`${e.cuenta} · ${e.rotulo}`}><e.icono size={12} />{e.cuenta}</span>
            )) : <span className="text-[11.5px] text-muted-foreground">Sin filtro</span>}>
            {estados.map((e) => {
                const activo = e.clave === estadoActual; const Ico = e.icono;
                return (
                    <button key={e.clave} type="button" aria-pressed={activo} onClick={() => onEstado?.(activo ? null : e.clave)}
                        data-tooltip-id="tt-areas" data-tooltip-content={e.ayuda}
                        className={cn("w-full flex items-center gap-2.5 h-8 px-2.5 rounded-lg transition-colors text-left",
                            activo ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)]" : "hover:bg-accent/70", !e.cuenta && !activo && "opacity-55")}>
                        <Ico size={14} className={cn("shrink-0", e.alerta && e.cuenta ? "text-[var(--mal)]" : "text-muted-foreground")} />
                        <span className={cn("flex-1 text-[12.5px] font-semibold", !activo && "text-foreground/85")}>{e.rotulo}</span>
                        <span className={cn("min-w-[18px] text-right text-[11px] font-semibold tabular-nums", activo ? "tono-accion" : e.alerta && e.cuenta ? "tono-mal" : "text-muted-foreground")}>{e.cuenta}</span>
                    </button>
                );
            })}
            {estadoPie && <div className="px-2.5 pt-1.5 text-[10.5px] leading-snug text-muted-foreground">{estadoPie}</div>}
        </BloquePlegable>
    );

    if (colapsado) return (
        <aside className="w-[52px] shrink-0 rounded-xl border border-border/60 bg-card/50 flex flex-col items-center py-2 gap-1 sticky top-4">
            <button type="button" onClick={() => onColapsar?.(false)} data-tooltip-id="tt-areas" data-tooltip-content="Mostrar áreas y filtros"
                className="h-9 w-9 grid place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><PanelLeftOpen size={17} /></button>
            <span className="w-6 h-px bg-border my-1" />
            {tipos.length > 0 && (
                <button type="button" onClick={() => onTipo?.(TODOS_LOS_TIPOS)} data-tooltip-id="tt-areas" data-tooltip-content={`Todos (${tipos.reduce((s, t) => s + t.cuenta, 0)})`}
                    className={cn("h-9 w-9 grid place-items-center rounded-lg transition-colors", tipoActual === TODOS_LOS_TIPOS ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)] ring-1 ring-[var(--accion)]" : "hover:bg-accent")}>
                    <Layers size={16} className="text-muted-foreground" />
                </button>
            )}
            {tipos.map((t) => (
                <button key={t.tipo} type="button" onClick={() => onTipo?.(t.tipo)} data-tooltip-id="tt-areas" data-tooltip-content={`${t.rotulo} (${t.cuenta})`}
                    className={cn("relative h-9 w-9 grid place-items-center rounded-lg transition-colors", t.tipo === tipoActual ? "bg-[color-mix(in_oklab,var(--accion)_14%,transparent)] ring-1 ring-[var(--accion)]" : "hover:bg-accent")}>
                    <IconoTipo tipo={t.tipo} size={16} />
                    {!!t.alertas && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-red-500" />}
                </button>
            ))}
            <span className="w-6 h-px bg-border my-1" />
            {estado.areas.filter((a) => !a.padre).sort((a, b) => a.orden - b.orden).slice(0, 12).map((a) => (
                <button key={a.id} type="button" onClick={() => onSeleccion(seleccion === a.id ? TODAS : a.id)} data-tooltip-id="tt-areas" data-tooltip-content={a.nombre}
                    className={cn("h-8 w-8 grid place-items-center rounded-lg", seleccion === a.id ? "bg-accent ring-1 ring-border" : "hover:bg-accent/70")}>
                    <Folder size={15} style={{ color: a.color }} fill={a.color} fillOpacity={0.2} />
                </button>
            ))}
            <TooltipAreas />
        </aside>
    );

    return (
        <aside className="w-[272px] shrink-0 rounded-xl border border-border/60 bg-card/50 flex flex-col max-h-[calc(100vh-190px)] sticky top-4">
            <div className="flex items-center gap-1 px-3 h-11 border-b border-border/60">
                <span className="text-[13px] font-bold flex-1" data-tooltip-id="tt-areas" data-tooltip-content="Arrastrá equipos y áreas para reorganizar.">Áreas</span>
                <button type="button" onClick={() => { const v = !verEquipos; setVerEquipos(v); try { localStorage.setItem("areas.verEquipos", v ? "1" : "0"); } catch { } }}
                    data-tooltip-id="tt-areas" data-tooltip-content={verEquipos ? "Ocultar los equipos dentro del árbol" : "Mostrar los equipos dentro del árbol"}
                    className="h-7 w-7 grid place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">{verEquipos ? <Eye size={14} /> : <EyeOff size={14} />}</button>
                <button type="button" onClick={() => guardarAbiertas(todasAbiertas ? new Set() : new Set(estado.areas.map((a) => a.id)))}
                    data-tooltip-id="tt-areas" data-tooltip-content={todasAbiertas ? "Plegar todo" : "Desplegar todo"}
                    className="h-7 w-7 grid place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">{todasAbiertas ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}</button>
                <button type="button" onClick={() => onColapsar?.(true)} data-tooltip-id="tt-areas" data-tooltip-content="Contraer el panel para darle más lugar a la tabla"
                    className="h-7 w-7 grid place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><PanelLeftClose size={14} /></button>
                <button type="button" onClick={() => nueva(null)} data-tooltip-id="tt-areas" data-tooltip-content="Nueva área. Ej.: «Portería», «Perímetro Norte», «Club House»."
                    className="h-7 pl-1.5 pr-2 rounded-md tono-accion hover:bg-accent text-[12px] font-semibold inline-flex items-center gap-1"><Plus size={14} /> Nueva</button>
            </div>
            {/* El árbol se lleva el alto que dejan los filtros. Con uno abierto conserva al menos cinco
                renglones; y tocar adentro (elegir un área, desplegarla) le devuelve el lugar. */}
            <div className="flex-1 min-h-[168px] overflow-y-auto p-2 space-y-0.5" onPointerDownCapture={() => { if (bloque !== "areas") setBloque("areas"); }}>
                {raiz(TODAS, Layers, "Todas", visibles.filter(deTipo).length, "Todos los equipos. Soltá un área acá para llevarla a la raíz.")}
                {raices.map((a) => <Fragment key={a.id}>{fila(a, 0)}</Fragment>)}
                {estado.areas.length === 0 && (
                    <div className="mx-1 my-2 rounded-lg border border-dashed border-border p-3 text-center space-y-1.5">
                        <MousePointerClick size={18} className="mx-auto text-muted-foreground" />
                        <p className="text-[11.5px] text-muted-foreground leading-snug">Creá áreas (Portería, Perímetro Norte…) y arrastrá los equipos desde la tabla para agruparlos.</p>
                    </div>
                )}
                <div className="pt-1 mt-1 border-t border-border/50">
                    {raiz(SIN_AREA, Inbox, "Sin área", sinArea.filter(deTipo).length, "Equipos que todavía no están en ningún área. Soltá un equipo acá para sacarlo de su área.", APAGADO_SIN_AREA,
                        aBorrar(null) ? () => setBorrarPedido({ areaId: null, titulo: "Sin área", n: aBorrar(null) }) : undefined)}
                    {verEquipos && seleccion === SIN_AREA && sinArea.slice(0, 200).map((d) => <Fragment key={d.id}>{hoja(d, 0)}</Fragment>)}
                </div>
            </div>
            {filtros}
            {filtrosEstado}
            <ModalApagado pedido={pidiendo} equipos={pidiendo ? afectados(pidiendo.clave) : []} aplicando={aplicando} onConfirmar={confirmar} onCancelar={() => !aplicando && setPidiendo(null)} />
            <CajonBorrar pedido={borrarPedido} borrando={!!borrandoAhora} cual={borrandoAhora}
                resumen={resumenBorrar?.clave === claveBorrar ? resumenBorrar.r : null}
                onCancelar={() => !borrandoAhora && setBorrarPedido(null)}
                onSoloArea={async () => {
                    const p = borrarPedido; if (!p?.areaId) return;
                    setBorrarPedido(null);
                    await ejecutar(borrarArea(p.areaId), "Área borrada: sus equipos quedaron sin área");
                    if (seleccion === p.areaId) onSeleccion(TODAS);
                }}
                onConEquipos={async (soloVacios) => {
                    const p = borrarPedido; if (!p) return;
                    setBorrandoAhora(soloVacios ? "vacios" : "todos");
                    try {
                        if (p.areaId && !soloVacios) {
                            const e = await borrarArea(p.areaId, true);
                            setEstado(e);
                            toast.success({ title: `«${p.titulo}» borrada`, description: `Se borraron sus ${p.n} ${p.n === 1 ? "equipo" : "equipos"} de OmniAccess.` });
                            if (seleccion === p.areaId) onSeleccion(TODAS);
                        } else {
                            const r = await borrarEquiposDeArea(p.areaId, soloVacios);
                            if (r.error) throw new Error(r.error);
                            // Borrar un equipo también lo saca del ajuste de áreas: el árbol se vuelve a leer.
                            setEstado(await leerAreas());
                            toast.success({ title: `${r.borrados} ${r.borrados === 1 ? "equipo borrado" : "equipos borrados"}`, description: r.fallaron ? `${r.fallaron} no se pudieron borrar.` : undefined });
                        }
                        alBorrarEquipos?.();
                    } catch (e: any) {
                        toast.error({ title: "No se borró", description: e?.message });
                    } finally { setBorrandoAhora(null); setBorrarPedido(null); }
                }} />
            <TooltipAreas />
        </aside>
    );
}

type Bloque = "areas" | "tipo" | "estado";

/**
 * Un bloque de filtros que se pliega a un renglón. Plegado dice lo que tiene adentro (`resumen`).
 * El botón que lo abre ocupa todo el renglón por detrás; el resumen va encima sin recibir clics,
 * salvo lo que se marque `pointer-events-auto` (el chip que suelta el filtro): así no queda un botón
 * adentro de otro.
 */
function BloquePlegable({ titulo, abierto, alAlternar, resumen, children }: { titulo: string; abierto: boolean; alAlternar: () => void; resumen: React.ReactNode; children: React.ReactNode }) {
    return (
        <section className="flex min-h-0 flex-col border-t border-border/60">
            <div className="group relative flex h-10 shrink-0 items-center gap-2 pl-[18px] pr-3">
                <button type="button" aria-expanded={abierto} aria-label={`${titulo}: ${abierto ? "plegar" : "desplegar"}`} onClick={alAlternar}
                    className="absolute inset-0 rounded-none transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accion)]" />
                <span className="pointer-events-none relative text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground group-hover:text-foreground">{titulo}</span>
                <span className="pointer-events-none relative flex min-w-0 flex-1 items-center justify-end gap-2">{!abierto && resumen}</span>
                <ChevronDown size={13} className={cn("pointer-events-none relative shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", abierto && "rotate-180")} />
            </div>
            {/* De 0fr a 1fr: el alto se anima sin medir nada. Cerrado queda fuera del tabulador (inert). */}
            <div className={cn("grid min-h-0 transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", abierto ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                <div inert={!abierto} className={cn("min-h-0", abierto ? "overflow-y-auto" : "overflow-hidden")}>
                    <div className="space-y-0.5 px-2 pb-2">{children}</div>
                </div>
            </div>
        </section>
    );
}

function NombreEditable({ inicial, onListo }: { inicial: string; onListo: (n: string | null) => void }) {
    const [v, setV] = useState(inicial);
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
    return (
        <input ref={ref} value={v} onChange={(e) => setV(e.target.value)} onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === "Enter") onListo(v.trim()); if (e.key === "Escape") onListo(null); }}
            onBlur={() => onListo(v.trim())}
            className="flex-1 min-w-0 h-6 rounded-md border border-[var(--accion)] bg-background px-1.5 text-[12.5px] font-semibold outline-none" />
    );
}


/**
 * El tooltip del árbol va al <body>: el panel de áreas es sticky y arma su propio contexto de
 * apilado, así que montado adentro quedaba por detrás de la tabla de la derecha.
 */
function TooltipAreas() {
    const [listo, setListo] = useState(false);
    useEffect(() => setListo(true), []);
    if (!listo) return null;
    return createPortal(<>
        <Tooltip id="tt-areas" place="right" positionStrategy="fixed" className="!max-w-[260px] !text-[12px] !rounded-lg !z-[9999]" />
        {/*
          * Un equipo del árbol, con su mini foto (22/10, Nico: «al pasar el mouse encima de un canal, debe
          * mostrar una mini foto»). Es la del momento (go2rtc, cada minuto como mucho: la URL cambia con
          * el minuto); un NVR o una central no tienen imagen y muestran sólo el texto. Si la cámara no
          * contesta, la foto no aparece y se dice.
          */}
        <Tooltip id="tt-equipo" place="right" positionStrategy="fixed" delayShow={180} className="!p-0 !rounded-lg !z-[9999] !opacity-100 overflow-hidden"
            render={({ activeAnchor }) => {
                const a = activeAnchor as HTMLElement | null;
                if (!a) return null;
                const id = a.dataset.equipoId, conFoto = a.dataset.equipoFoto === "1";
                return (
                    <div className="w-[260px] text-[12px]">
                        {conFoto && id && <FotoTooltip key={id} id={id} />}
                        <div className="px-3 py-2 leading-snug">
                            <div className="font-semibold truncate">{a.dataset.equipoNombre}</div>
                            <div className="opacity-75 tabular-nums">{a.dataset.equipoTipo}{a.dataset.equipoIp ? ` · ${a.dataset.equipoIp}` : ""}</div>
                            <div className="opacity-60 text-[11px] mt-0.5">Arrastralo a otra área; clic para editar.</div>
                        </div>
                    </div>
                );
            }} />
    </>, document.body);
}

/** Los tipos que no tienen una imagen que mostrar. */
const SIN_FOTO = new Set(["NVR", "ALARM_HUB", "QUEUE_COUNTER"]);

function FotoTooltip({ id }: { id: string }) {
    const [estado, setEstado] = useState<"cargando" | "ok" | "sin">("cargando");
    const minuto = Math.floor(Date.now() / 60_000);
    return (
        <div className="relative w-full aspect-video bg-black/80 grid place-items-center">
            {estado !== "sin" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={id} src={`/api/snapshot/${id}?w=320&t=${minuto}`} alt="" onLoad={() => setEstado("ok")} onError={() => setEstado("sin")}
                    className={cn("absolute inset-0 w-full h-full object-cover transition-opacity duration-200", estado === "ok" ? "opacity-100" : "opacity-0")} />
            )}
            {estado === "cargando" && <span className="text-[11px] text-white/60">Trayendo la imagen…</span>}
            {estado === "sin" && <span className="text-[11px] text-white/60">La cámara no devolvió imagen</span>}
        </div>
    );
}

/** Cuántos equipos: un número gris, sin pastilla (en el tipo elegido, en el azul de acción). */
function Cuenta({ n, activo }: { n: number; activo?: boolean }) {
    return <span className={cn("min-w-[18px] text-right text-[11px] font-semibold tabular-nums", activo ? "tono-accion" : "text-muted-foreground")}>{n}</span>;
}

/** Algo de adentro pide atención (alertas o sin respuesta): un punto, no un número. */
function Punto({ titulo, aviso }: { titulo: string; /** Está en la red y hay que hacer algo en él (clave, colgado): ámbar y no rojo. */ aviso?: boolean }) {
    return <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", aviso ? "bg-[var(--aviso)]" : "bg-[var(--mal)]")} role="img" aria-label={titulo} data-tooltip-id="tt-areas" data-tooltip-content={titulo} />;
}

/**
 * El interruptor chico de un área (o «Sin área», o un tipo): prendida = OmniAccess consume sus
 * equipos. No cambia nada al tocarlo: abre la confirmación (ModalApagado).
 */
function MiniInterruptor({ prendido, onClick, titulo, bloqueado }: { prendido: boolean; onClick: () => void; titulo: string; bloqueado?: boolean }) {
    return (
        <button type="button" role="switch" aria-checked={prendido} aria-label={titulo} disabled={bloqueado}
            onClick={(e) => { e.stopPropagation(); if (!bloqueado) onClick(); }}
            data-tooltip-id="tt-areas" data-tooltip-content={titulo}
            className={cn("relative h-4 w-7 shrink-0 rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed",
                prendido ? "bg-[var(--bien)]" : "bg-muted-foreground/35")}>
            <span className={cn("absolute top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-all", prendido ? "left-[14px]" : "left-0.5")} />
        </button>
    );
}

const PLURAL_TIPO: Record<string, [string, string]> = { CAMERA: ["cámara de intrusión", "cámaras de intrusión"], LPR_CAMERA: ["cámara LPR", "cámaras LPR"], NVR: ["NVR", "NVR"] };

/** Lo que pasa al apagar o reactivar, dicho antes de hacerlo, con cuántos equipos y de qué tipo. */
function ModalApagado({ pedido, equipos, aplicando, onConfirmar, onCancelar }: {
    pedido: { clave: string; titulo: string; apagar: boolean } | null; equipos: any[]; aplicando: boolean; onConfirmar: () => void; onCancelar: () => void;
}) {
    const porTipo = new Map<string, number>();
    for (const d of equipos) { const t = d.deviceType === "LPR_INTERIOR" ? "LPR_CAMERA" : d.deviceType; porTipo.set(t, (porTipo.get(t) || 0) + 1); }
    const apagar = !!pedido?.apagar;
    const hayNvr = (porTipo.get("NVR") || 0) > 0;
    const PARA = apagar ? [
        "Su video en vivo: se cierran sus streams y go2rtc deja de conectarse a las cámaras.",
        "OmniVision no las analiza: ni detecciones, ni reglas, ni búsqueda.",
        "omni-lpr no lee sus matrículas.",
        "No se les consulta la salud ni se sondean sus eventos.",
    ] : [
        "Se vuelve a registrar su video en vivo.",
        "OmniVision y omni-lpr las vuelven a mirar (si estaban elegidas).",
        "Vuelve la consulta de salud y el sondeo de eventos.",
    ];
    const QUEDA = [
        "No se borra nada: equipos, reglas, calibraciones y áreas quedan como están.",
        "Las cámaras y el NVR siguen grabando como siempre: los clips de la grabación siguen disponibles.",
        "Las alarmas que una cámara mande por su cuenta pueden seguir llegando al receptor.",
        ...(hayNvr ? ["Un NVR apagado no se consulta (salud, canales); sus grabaciones siguen sirviendo para los clips."] : []),
    ];
    return (
        <Dialog open={!!pedido} onOpenChange={(o) => { if (!o) onCancelar(); }}>
            <DialogContent showCloseButton={false} className="sm:max-w-[460px] p-0 gap-0 overflow-hidden rounded-[14px]">
                <div className="px-6 pt-6 pb-4 flex items-start gap-3.5">
                    <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full", apagar ? "bg-[color-mix(in_oklab,var(--mal)_14%,transparent)] tono-mal" : "bg-[color-mix(in_oklab,var(--bien)_14%,transparent)] tono-bien")}>
                        {apagar ? <PowerOff size={20} /> : <Power size={20} />}
                    </span>
                    <div className="min-w-0">
                        <DialogTitle className="text-[17px] font-bold leading-tight">{apagar ? "Apagar" : "Reactivar"} «{pedido?.titulo}»</DialogTitle>
                        <DialogDescription className="text-[12.5px] text-muted-foreground mt-1">
                            {equipos.length ? <>{equipos.length} {equipos.length === 1 ? "equipo" : "equipos"}: {[...porTipo.entries()].map(([t, n]) => `${n} ${(PLURAL_TIPO[t] || [t, t])[n === 1 ? 0 : 1]}`).join(" · ")}</> : "Hoy no tiene equipos; los que se agreguen quedan " + (apagar ? "apagados." : "activos.")}
                        </DialogDescription>
                    </div>
                </div>
                {equipos.length > 0 && (
                    <div className="px-6 pb-3 flex flex-wrap gap-1.5">
                        {equipos.slice(0, 8).map((d) => <span key={d.id} className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-muted text-[11px] font-semibold max-w-[200px]"><IconoTipo tipo={d.deviceType === "LPR_INTERIOR" ? "LPR_CAMERA" : d.deviceType} size={11} /><span className="truncate">{d.name}</span></span>)}
                        {equipos.length > 8 && <span className="inline-flex items-center h-6 px-2 rounded-full bg-muted text-[11px] text-muted-foreground">y {equipos.length - 8} más</span>}
                    </div>
                )}
                <div className="px-6 py-4 space-y-4 border-t border-border bg-card/40">
                    <div>
                        <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">{apagar ? "OmniAccess deja de" : "OmniAccess vuelve a"}</div>
                        <ul className="space-y-1.5">{PARA.map((t) => <li key={t} className="flex gap-2 text-[12.5px] leading-snug"><span className={cn("mt-[0.45em] h-1.5 w-1.5 rounded-full shrink-0", apagar ? "bg-[var(--mal)]" : "bg-[var(--bien)]")} />{t}</li>)}</ul>
                    </div>
                    {apagar && (
                        <div>
                            <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">Lo que no cambia</div>
                            <ul className="space-y-1.5">{QUEDA.map((t) => <li key={t} className="flex gap-2 text-[12.5px] leading-snug text-muted-foreground"><Check size={13} className="mt-0.5 shrink-0" />{t}</li>)}</ul>
                        </div>
                    )}
                    {apagar && <p className="text-[12px] text-muted-foreground">Se reactiva cuando quieras con el mismo interruptor.</p>}
                </div>
                <div className="px-6 py-4 border-t border-border flex items-center justify-end gap-2">
                    <button type="button" onClick={onCancelar} disabled={aplicando} className="h-9 px-3.5 rounded-[6px] text-[12.5px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50">Cancelar</button>
                    <button type="button" onClick={onConfirmar} disabled={aplicando}
                        className={cn("h-9 px-4 rounded-[6px] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60", apagar ? "pleno-mal hover:brightness-110" : "bg-[var(--accion)] text-white hover:brightness-110")}>
                        {aplicando ? <Loader2 size={14} className="animate-spin" /> : apagar ? <PowerOff size={14} /> : <Power size={14} />}
                        {apagar ? `Apagar ${equipos.length || ""} ${equipos.length === 1 ? "equipo" : "equipos"}`.replace("  ", " ") : `Reactivar ${equipos.length || ""} ${equipos.length === 1 ? "equipo" : "equipos"}`.replace("  ", " ")}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

/**
 * Borrar un área con equipos adentro, o los equipos que quedaron sin área.
 *
 * Existe porque borrar un área NO borraba equipos y eso sorprende (17/11, Nico: «eliminé áreas
 * enteras, pero veo que aún siguen persistiendo equipos de esas áreas»). El «¿Borrar?» chico de
 * al lado del área alcanzaba para una carpeta vacía; con equipos adentro hay dos cosas distintas
 * que se pueden querer, y la segunda no se deshace. Así que se pregunta cuál, con el número de
 * equipos a la vista y qué se lleva cada uno.
 */
export function CajonBorrar({ pedido, borrando, cual, resumen, onSoloArea, onConEquipos, onCancelar }: {
    pedido: { areaId: string | null; titulo: string; n: number } | null;
    borrando: boolean;
    /** Cuál de los dos borrados está corriendo: el spinner va en el botón que se apretó, no en los dos. */
    cual: "vacios" | "todos" | null;
    /** Lo lee el árbol; acá sólo se dibuja. Null = todavía no llegó. */
    resumen: Resumen | null;
    onSoloArea: () => void; onConEquipos: (soloVacios: boolean) => void; onCancelar: () => void;
}) {
    const esArea = !!pedido?.areaId;
    const n = pedido?.n || 0;
    const equipos = `${n} ${n === 1 ? "equipo" : "equipos"}`;
    const conDatos = resumen?.equipos.filter((e) => e.datos) || [];
    const vacios = resumen?.equipos.filter((e) => !e.datos) || [];

    return (
        <Cajon open={!!pedido} onOpenChange={(o) => { if (!o && !borrando) onCancelar(); }}>
            <CajonContenido ancho="angosto" sinCerrar={borrando}
                titulo={esArea ? `Borrar «${pedido?.titulo}»` : `Borrar los ${equipos} sin área`}
                descripcion={esArea
                    ? `Tiene ${equipos} adentro, contando sus sub-áreas.`
                    : "Son los que no están en ningún área — entre ellos, los que quedaron sueltos al borrar sus áreas."}
                pie={
                    <div className="flex flex-col gap-2 w-full">
                        {/* La limpieza segura primero cuando hay de los dos: es lo que casi siempre se quiere. */}
                        {!!resumen?.vacios && !!resumen?.conDatos && (
                            <Button onClick={() => onConEquipos(true)} disabled={borrando} className="h-10 w-full rounded-full">
                                {cual === "vacios" ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                                Borrar sólo {resumen.vacios === 1 ? "el vacío" : `los ${resumen.vacios} vacíos`}
                            </Button>
                        )}
                        <button type="button" onClick={() => onConEquipos(false)} disabled={borrando}
                            className="h-10 w-full rounded-full pleno-mal text-[13px] font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60">
                            {cual === "todos" ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                            {esArea ? <>Borrar el área y sus {equipos}</> : <>Borrar los {equipos}</>}
                        </button>
                        {esArea && (
                            <button type="button" onClick={onSoloArea} disabled={borrando}
                                className="h-10 w-full rounded-full border border-border text-[13px] font-semibold hover:bg-accent disabled:opacity-60">
                                Borrar sólo el área (los equipos quedan sin área)
                            </button>
                        )}
                        <button type="button" onClick={onCancelar} disabled={borrando}
                            className="h-9 w-full rounded-full text-[13px] font-semibold text-muted-foreground hover:bg-accent disabled:opacity-60">Cancelar</button>
                    </div>
                }>
                <div className="space-y-3">
                    <p className="text-[12.5px] leading-snug">
                        Borrar un equipo lo saca de <b>todo OmniAccess</b>: sus eventos y lecturas, sus detecciones,
                        sus reglas de OmniVision, su lugar en el mapa y sus streams. Queda sólo el registro en
                        Auditoría. <b className="tono-mal">No se puede deshacer.</b>
                    </p>

                    {resumen === null ? (
                        <p className="text-[12px] text-muted-foreground inline-flex items-center gap-1.5">
                            <Loader2 size={11} className="animate-spin" /> Mirando qué tiene guardado cada uno…
                        </p>
                    ) : (
                        <>
                            {/* Los que tienen datos, con nombre: es lo que separa una limpieza de un destrozo, y
                                un número solo no deja mirarlos. */}
                            {conDatos.length > 0 && (
                                <section className="rounded-[10px] border border-[color-mix(in_oklab,var(--aviso)_34%,transparent)] overflow-hidden">
                                    <div className="chip-aviso rounded-none border-0 px-3 py-2 text-[11.5px] font-bold uppercase tracking-wider">
                                        {conDatos.length} con datos guardados
                                    </div>
                                    <div className="divide-y divide-border max-h-56 overflow-y-auto">
                                        {conDatos.map((e) => <FilaEquipo key={e.id} e={e} />)}
                                    </div>
                                    <p className="px-3 py-2 text-[12px] leading-snug text-muted-foreground border-t border-border">
                                        Tienen lecturas, eventos, detecciones o entrenamientos. Entre los sueltos suele
                                        haber cámaras que están trabajando.
                                    </p>
                                </section>
                            )}

                            {vacios.length > 0 && (
                                <section className="rounded-[10px] border border-border overflow-hidden">
                                    <div className="px-3 py-2 text-[11.5px] font-bold uppercase tracking-wider text-muted-foreground bg-muted/40">
                                        {vacios.length} {vacios.length === 1 ? "vacío" : "vacíos"} · nunca registraron nada
                                    </div>
                                    <div className="divide-y divide-border max-h-40 overflow-y-auto">
                                        {vacios.map((e) => <FilaEquipo key={e.id} e={e} />)}
                                    </div>
                                </section>
                            )}

                            {n > 10 && <p className="text-[12px] text-muted-foreground">Son {equipos}: puede tardar un rato.</p>}
                        </>
                    )}
                </div>
            </CajonContenido>
        </Cajon>
    );
}

function FilaEquipo({ e }: { e: EquipoABorrar }) {
    return (
        <div className="flex items-center gap-2 px-3 py-1.5">
            <IconoTipo tipo={e.tipo} size={13} className="shrink-0" />
            <span className="flex-1 min-w-0 truncate text-[12.5px] font-semibold">{e.nombre}</span>
            {e.ip && <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">{e.ip}</span>}
        </div>
    );
}
