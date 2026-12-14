"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Coffee, Headset, LayoutDashboard, PowerOff, Users } from "lucide-react";
import { TableroOperadores } from "@/components/monitor/TableroOperadores";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { MOTIVOS_PAUSA, type EstadoVisible } from "@/lib/operadores-reglas";

/**
 * El estado del operador y el de sus compañeros, arriba de la cola (colas de operadores, etapa 2, 14/12/2026).
 * Un toque para ponerse en pausa (con el motivo) o volver; al pausarse, lo suyo vuelve a la cola y los demás
 * se enteran. Si no queda nadie disponible se dice en rojo: es cuando se pierden eventos.
 */
export type Companero = { operador: string; estado: EstadoVisible; motivo: string | null; desde: string; casos: number };

const ROTULO: Record<EstadoVisible, string> = { disponible: "Disponible", pausa: "En pausa", desconectado: "Desconectado", fuera: "Sin recibir" };
const PUNTO: Record<EstadoVisible, string> = { disponible: "bg-[var(--bien)]", pausa: "bg-amber-400", desconectado: "bg-foreground/30", fuera: "bg-foreground/30" };
const minutosDesde = (iso: string) => Math.max(0, Math.round((Date.now() - +new Date(iso)) / 60_000));

export function BarraOperador({ yo, esAdmin, equipo, colas, sinDueno, alCambiar }: {
    /** Los dos interruptores de la etapa 3 (reparto automático y aviso de lo que espera); `null` si no se pudieron leer. */
    colas: { reparto: boolean; escalar: boolean } | null;
    yo: string | null; esAdmin: boolean;
    /** `null`: el servidor no pudo leer el equipo. No se muestra como «no hay nadie». */
    equipo: Companero[] | null;
    /** Eventos esperando sin dueño: con cero disponibles, es lo que se está perdiendo. */
    sinDueno: number;
    alCambiar: () => void;
}) {
    const [abierto, setAbierto] = useState(false);
    const [ocupado, setOcupado] = useState(false);
    const [tablero, setTablero] = useState(false);
    const caja = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!abierto) return;
        const afuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false); };
        const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(false); };
        document.addEventListener("mousedown", afuera); document.addEventListener("keydown", tecla);
        return () => { document.removeEventListener("mousedown", afuera); document.removeEventListener("keydown", tecla); };
    }, [abierto]);

    if (!yo) return null;
    const mio = equipo?.find((c) => c.operador === yo) || null;
    const otros = (equipo || []).filter((c) => c.operador !== yo && c.estado !== "desconectado");
    const disponibles = (equipo || []).filter((c) => c.estado === "disponible").length;
    const estado: EstadoVisible | null = mio?.estado || null;

    const pedir = async (nuevo: "DISPONIBLE" | "PAUSA" | "FUERA", motivo?: string) => {
        if (ocupado) return;
        setOcupado(true); setAbierto(false);
        try {
            const r = await fetch("/api/operador/estado", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ estado: nuevo, motivo }) });
            const j = await r.json().catch(() => null);
            if (!r.ok) { toast.error(j?.error || "No se pudo cambiar tu estado"); return; }
            toast.success(nuevo === "PAUSA" ? `En pausa${motivo ? ` · ${motivo}` : ""}${j?.liberados ? ` · ${j.liberados} evento${j.liberados !== 1 ? "s" : ""} volvieron a la cola` : ""}` : nuevo === "FUERA" ? "Dejaste de recibir eventos" : "Estás disponible");
            alCambiar();
        } catch { toast.error("No se pudo cambiar tu estado"); } finally { setOcupado(false); }
    };
    const ajustar = async (cual: "reparto" | "escalar", valor: boolean) => {
        if (ocupado) return;
        setOcupado(true);
        try {
            const r = await fetch("/api/operador/ajustes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ [cual]: valor }) });
            const j = await r.json().catch(() => null);
            if (!r.ok) { toast.error(j?.error || "No se pudo guardar"); return; }
            toast.success(cual === "reparto" ? (valor ? "Reparto automático prendido: lo que no tiene dueño se asigna solo" : "Reparto automático apagado: cada uno toma de la cola") : (valor ? "Lo que espera sin dueño con alguien en la imagen se avisa en pantalla y por Telegram" : "Ya no se avisa lo que espera sin dueño"));
            alCambiar();
        } catch { toast.error("No se pudo guardar"); } finally { setOcupado(false); }
    };
    const opcion = "w-full flex items-center gap-2 h-8 px-2.5 rounded-md text-[12.5px] font-semibold text-left hover:bg-foreground/[0.07] transition-colors";

    return (
        <div className="shrink-0 border-b border-foreground/10">
            <div className="flex items-center gap-2 p-1.5">
                <div ref={caja} className="relative">
                    <button type="button" onClick={() => setAbierto((v) => !v)} disabled={ocupado} aria-haspopup="menu" aria-expanded={abierto}
                        className={cn("h-7 pl-2 pr-1.5 rounded-md inline-flex items-center gap-1.5 text-[11.5px] font-bold border transition-colors",
                            estado === "disponible" ? "border-[color-mix(in_oklab,var(--bien)_40%,transparent)] bg-[color-mix(in_oklab,var(--bien)_12%,transparent)] text-[var(--bien-texto)]"
                                : estado === "pausa" ? "border-amber-400/40 bg-amber-400/10 text-[var(--aviso-texto)]" : "border-foreground/15 text-muted-foreground")}>
                        <span className={cn("h-2 w-2 rounded-full", estado ? PUNTO[estado] : "bg-foreground/30", estado === "disponible" && "animate-pulse")} />
                        {estado ? ROTULO[estado] : "Estado: no se sabe"}
                        {estado === "pausa" && mio && <span className="font-normal tabular-nums opacity-80">· {minutosDesde(mio.desde)} min</span>}
                        {colas?.reparto && <span className="font-normal opacity-80" title="El reparto automático está prendido">· auto</span>}
                        <ChevronDown size={12} className={cn("transition-transform", abierto && "rotate-180")} />
                    </button>
                    <AnimatePresence>
                        {abierto && (
                            <motion.div role="menu" initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }} transition={{ duration: 0.14 }}
                                className="absolute left-0 top-8 z-[2600] w-[250px] rounded-xl border border-foreground/15 bg-popover text-popover-foreground shadow-2xl p-1.5">
                                <button type="button" role="menuitem" onClick={() => pedir("DISPONIBLE")} className={opcion}><Headset size={13} className="text-[var(--bien-texto)]" /> Disponible {estado === "disponible" && <Check size={13} className="ml-auto" />}</button>
                                <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Ponerme en pausa</div>
                                {MOTIVOS_PAUSA.map((m) => (
                                    <button key={m} type="button" role="menuitem" onClick={() => pedir("PAUSA", m)} className={opcion}><Coffee size={13} className="text-[var(--aviso-texto)]" /> {m} {estado === "pausa" && mio?.motivo === m && <Check size={13} className="ml-auto" />}</button>
                                ))}
                                {esAdmin && <>
                                    <div className="my-1 h-px bg-foreground/10" />
                                    <button type="button" role="menuitem" onClick={() => pedir("FUERA")} className={opcion}><PowerOff size={13} className="text-muted-foreground" /> No recibir eventos {estado === "fuera" && <Check size={13} className="ml-auto" />}</button>
                                </>}
                                <p className="px-2.5 pt-1.5 pb-1 text-[10.5px] leading-snug text-muted-foreground">En pausa, lo que tenés tomado vuelve a la cola y tus compañeros reciben el aviso.</p>
                                {esAdmin && <>
                                    <div className="my-1 h-px bg-foreground/10" />
                                    <div className="px-2.5 pt-1 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Reparto del centro</div>
                                    {colas === null ? <p className="px-2.5 pb-1 text-[11px] text-muted-foreground">No se pudieron leer los ajustes.</p> : (<>
                                        <Interruptor rotulo="Asignar solo" ayuda="Lo que no tiene dueño va al disponible con menos carga; si no lo abre, pasa a otro" puesto={colas.reparto} alCambiar={(v) => ajustar("reparto", v)} />
                                        <Interruptor rotulo="Avisar lo que nadie atiende" ayuda="Con alguien en la imagen, más de 3 min sin que nadie lo abra: en pantalla y por Telegram" puesto={colas.escalar} alCambiar={(v) => ajustar("escalar", v)} />
                                    </>)}
                                </>}
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
                {esAdmin && <button type="button" onClick={() => setTablero(true)} aria-label="Tablero de operadores" title="Tablero de operadores: quién está, qué tiene cada uno y los tiempos de hoy"
                    className="h-7 w-7 shrink-0 grid place-items-center rounded-md border border-foreground/15 text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] transition-colors"><LayoutDashboard size={13} /></button>}
                <div className="min-w-0 flex-1 flex items-center gap-1 overflow-x-auto [scrollbar-width:none]" aria-label="Compañeros en el turno">
                    {equipo === null ? <span className="text-[11px] text-muted-foreground">No se pudo leer el equipo</span>
                        : otros.length === 0 ? <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1"><Users size={11} /> Sin compañeros conectados</span>
                            : otros.map((c) => (
                                <span key={c.operador} title={`${c.operador} · ${ROTULO[c.estado]}${c.motivo ? ` (${c.motivo})` : ""}${c.estado === "pausa" ? ` hace ${minutosDesde(c.desde)} min` : ""}${c.casos ? ` · ${c.casos} evento${c.casos !== 1 ? "s" : ""}` : ""}`}
                                    className="shrink-0 h-6 pl-1.5 pr-2 rounded-full bg-foreground/[0.06] inline-flex items-center gap-1.5 text-[11px] font-semibold">
                                    <span className={cn("h-1.5 w-1.5 rounded-full", PUNTO[c.estado])} />
                                    <span className="max-w-[84px] truncate">{c.operador}</span>
                                    {c.casos > 0 && <span className="tabular-nums text-muted-foreground">{c.casos}</span>}
                                </span>
                            ))}
                </div>
            </div>
            <AnimatePresence>{tablero && <TableroOperadores alCerrar={() => setTablero(false)} alCambiar={alCambiar} />}</AnimatePresence>
            <AnimatePresence initial={false}>
                {equipo !== null && disponibles === 0 && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
                        <div role="alert" className="mx-1.5 mb-1.5 rounded-lg bg-[color-mix(in_oklab,var(--mal)_14%,transparent)] border border-[color-mix(in_oklab,var(--mal)_40%,transparent)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--mal-texto,var(--mal))]">
                            Ningún operador disponible{sinDueno > 0 ? ` · ${sinDueno} evento${sinDueno !== 1 ? "s" : ""} sin dueño` : ""}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

function Interruptor({ rotulo, ayuda, puesto, alCambiar }: { rotulo: string; ayuda: string; puesto: boolean; alCambiar: (v: boolean) => void }) {
    return (
        <button type="button" role="switch" aria-checked={puesto} onClick={() => alCambiar(!puesto)} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left hover:bg-foreground/[0.07] transition-colors">
            <span className="min-w-0 flex-1"><span className="block text-[12.5px] font-semibold">{rotulo}</span><span className="block text-[10.5px] leading-snug text-muted-foreground">{ayuda}</span></span>
            <span className={cn("relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors", puesto ? "bg-[var(--bien)]" : "bg-foreground/20")}>
                <span className={cn("inline-block h-3 w-3 rounded-full bg-white transition-transform", puesto ? "translate-x-3.5" : "translate-x-0.5")} />
            </span>
        </button>
    );
}
