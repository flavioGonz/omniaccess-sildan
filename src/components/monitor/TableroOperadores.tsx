"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { X, Eye, EyeOff, Bot, Hand } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { PantallaDeCarga } from "@/components/brand/CargaOmni";
import { duracion } from "@/lib/tablero-reglas";
import type { Tablero } from "@/lib/tablero-operadores";
import type { EstadoVisible } from "@/lib/operadores-reglas";

/**
 * El tablero de supervisor (colas de operadores, etapa 4, 14/12/2026): quién está y con qué, cómo viene la
 * cola y cuánto se tarda en decidir hoy. Desde acá se le pasa un cliente a otro operador y se cambia el
 * estado de quien se fue sin pausarse. Se actualiza cada 10 s mientras está abierto.
 */
const ROTULO: Record<EstadoVisible, string> = { disponible: "Disponible", pausa: "En pausa", desconectado: "Desconectado", fuera: "Sin recibir" };
const PUNTO: Record<EstadoVisible, string> = { disponible: "bg-[var(--bien)]", pausa: "bg-amber-400", desconectado: "bg-foreground/30", fuera: "bg-foreground/30" };
const hace = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - +new Date(iso)) / 60_000)); return m < 1 ? "recién" : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`; };

export function TableroOperadores({ alCerrar, alCambiar }: { alCerrar: () => void; alCambiar: () => void }) {
    const [t, setT] = useState<Tablero | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [ocupado, setOcupado] = useState(false);
    const traer = useCallback(() => {
        fetch("/api/operador/tablero", { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`); return j as Tablero; })
            .then((j) => { setT(j); setError(null); })
            .catch((e) => setError(e instanceof Error ? e.message : "No se pudo leer el tablero."));
    }, []);
    useEffect(() => { traer(); const iv = setInterval(traer, 10_000); return () => clearInterval(iv); }, [traer]);
    useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [alCerrar]);

    const pedir = async (cuerpo: Record<string, string>, hecho: string) => {
        if (ocupado) return;
        setOcupado(true);
        try {
            const r = await fetch("/api/operador/tablero", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
            const j = await r.json().catch(() => null);
            if (!r.ok) { toast.error(j?.error || "No se pudo hacer"); return; }
            toast.success(hecho); traer(); alCambiar();
        } catch { toast.error("No se pudo hacer"); } finally { setOcupado(false); }
    };
    const destinos = (t?.equipo || []).filter((c) => c.estado !== "desconectado").map((c) => c.operador);
    const Selector = ({ clienteId, nombre, menos }: { clienteId: string; nombre: string; menos?: string }) => (
        <select aria-label={`Pasar ${nombre} a`} disabled={ocupado} value="" onChange={(e) => { const a = e.target.value; if (a) void pedir({ accion: "reasignar", clienteId, a }, `${nombre} asignado a ${a}`); }}
            className="h-7 rounded-md border border-foreground/15 bg-transparent px-1.5 text-[11.5px] font-semibold text-foreground">
            <option value="">Pasar a…</option>
            {destinos.filter((o) => o !== menos).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
    );
    const Cifra = ({ n, rotulo, tono }: { n: string | number; rotulo: string; tono?: "mal" | "aviso" }) => (
        <div className="rounded-xl border border-foreground/10 bg-foreground/[0.03] px-3 py-2.5">
            <div className={cn("text-[22px] font-bold tabular-nums leading-none", tono === "mal" && "text-[var(--mal)]", tono === "aviso" && "text-[var(--aviso-texto)]")}>{n}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{rotulo}</div>
        </div>
    );

    return createPortal(
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="fixed inset-0 z-[2700] bg-black/55 backdrop-blur-[2px] grid place-items-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) alCerrar(); }}>
            <motion.div role="dialog" aria-modal="true" aria-label="Tablero de operadores" initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.98 }} transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
                className="w-full max-w-[920px] max-h-[88vh] flex flex-col rounded-2xl border border-foreground/15 bg-background text-foreground shadow-2xl">
                <header className="shrink-0 flex items-center gap-3 px-5 py-3.5 border-b border-foreground/10">
                    <div className="min-w-0 flex-1">
                        <h2 className="text-[16px] font-bold">Tablero de operadores</h2>
                        <p className="text-[12px] text-muted-foreground">Quién está, qué tiene cada uno y cómo viene la cola. Se actualiza solo.</p>
                    </div>
                    <button type="button" onClick={alCerrar} aria-label="Cerrar" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 hover:text-foreground"><X size={16} /></button>
                </header>
                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
                    {!t && !error && <PantallaDeCarga texto="Armando el tablero" />}
                    {error && <p role="alert" className="rounded-lg border border-[color-mix(in_oklab,var(--mal)_40%,transparent)] bg-[color-mix(in_oklab,var(--mal)_10%,transparent)] px-3 py-2 text-[13px]">{error}</p>}
                    {t && (<>
                        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5" aria-label="La cola ahora">
                            <Cifra n={t.cola.sinDueno} rotulo="eventos sin dueño" tono={t.cola.sinDueno ? "mal" : undefined} />
                            <Cifra n={t.cola.masViejoMin === null ? "—" : duracion(t.cola.masViejoMin * 60)} rotulo="espera el más viejo sin dueño" tono={t.cola.masViejoMin && t.cola.masViejoMin > 5 ? "aviso" : undefined} />
                            <Cifra n={t.cola.asignadosSinAbrir} rotulo="clientes asignados sin abrir" tono={t.cola.asignadosSinAbrir ? "aviso" : undefined} />
                            <Cifra n={t.equipo.filter((c) => c.estado === "disponible").length} rotulo="operadores disponibles" tono={t.equipo.some((c) => c.estado === "disponible") ? undefined : "mal"} />
                        </section>

                        {t.cola.clientesSinDueno.length > 0 && (
                            <section aria-label="Clientes con eventos sin dueño">
                                <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground mb-1.5">Sin dueño</h3>
                                <div className="flex flex-wrap gap-2">
                                    {t.cola.clientesSinDueno.map((c) => (
                                        <div key={c.id} className="flex items-center gap-2 rounded-lg border border-foreground/10 pl-2.5 pr-1.5 py-1">
                                            <span className="text-[12.5px] font-semibold">{c.nombre}</span><span className="text-[11.5px] tabular-nums text-muted-foreground">{c.eventos}</span>
                                            <Selector clienteId={c.id} nombre={c.nombre} />
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )}

                        <section aria-label="El equipo">
                            <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground mb-1.5">Equipo</h3>
                            {t.equipo.length === 0 ? <p className="text-[13px] text-muted-foreground">Nadie abrió el panel en las últimas 12 horas.</p> : (
                                <div className="rounded-xl border border-foreground/10 divide-y divide-foreground/10">
                                    {t.equipo.map((c) => (
                                        <div key={c.operador} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
                                            <span className={cn("h-2 w-2 rounded-full shrink-0", PUNTO[c.estado])} />
                                            <div className="w-[150px] min-w-0">
                                                <div className="text-[13px] font-bold truncate">{c.operador}</div>
                                                <div className="text-[11px] text-muted-foreground truncate">{ROTULO[c.estado]}{c.motivo ? ` · ${c.motivo}` : ""}{c.estado !== "disponible" ? ` · ${hace(c.desde)}` : ""}</div>
                                            </div>
                                            <div className="w-[72px] text-[12px] tabular-nums"><b>{c.casos}</b> <span className="text-muted-foreground">evento{c.casos !== 1 ? "s" : ""}</span></div>
                                            <div className="min-w-0 flex-1 flex flex-wrap gap-1.5">
                                                {c.clientes.length === 0 ? <span className="text-[11.5px] text-muted-foreground">Sin clientes tomados</span> : c.clientes.map((k) => (
                                                    <span key={k.id} className="inline-flex items-center gap-1.5 rounded-lg bg-foreground/[0.06] pl-2 pr-1 py-0.5 text-[11.5px] font-semibold"
                                                        title={`${k.auto ? "Asignado por el reparto" : "Lo tomó a mano"} ${hace(k.desde)} · ${k.visto ? "ya lo abrió" : "todavía no lo abrió"}`}>
                                                        {k.auto ? <Bot size={11} className="text-muted-foreground" /> : <Hand size={11} className="text-muted-foreground" />}
                                                        {k.nombre} <span className="tabular-nums text-muted-foreground">{k.eventos}</span>
                                                        {k.visto ? <Eye size={11} className="text-[var(--bien-texto)]" /> : <EyeOff size={11} className="text-[var(--aviso-texto)]" />}
                                                        <Selector clienteId={k.id} nombre={k.nombre} menos={c.operador} />
                                                    </span>
                                                ))}
                                            </div>
                                            <select aria-label={`Estado de ${c.operador}`} disabled={ocupado} value="" onChange={(e) => { const v = e.target.value; if (v) void pedir({ accion: "estado", operador: c.operador, estado: v }, `${c.operador}: ${v === "PAUSA" ? "en pausa" : v === "FUERA" ? "sin recibir" : "disponible"}`); }}
                                                className="h-7 rounded-md border border-foreground/15 bg-transparent px-1.5 text-[11.5px] font-semibold text-foreground">
                                                <option value="">Cambiar estado…</option>
                                                <option value="DISPONIBLE">Disponible</option><option value="PAUSA">En pausa</option><option value="FUERA">Sin recibir</option>
                                            </select>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>

                        <section aria-label="Hoy">
                            <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground mb-1.5">Hoy</h3>
                            <div className="grid grid-cols-3 gap-2.5 mb-2.5">
                                <Cifra n={t.hoy.decididos} rotulo="eventos decididos" />
                                <Cifra n={duracion(t.hoy.medianaSeg)} rotulo="tardó la mitad en decidirse" />
                                <Cifra n={duracion(t.hoy.p90Seg)} rotulo="tardó el 90 %" />
                            </div>
                            {t.hoy.porOperador.length === 0 ? <p className="text-[13px] text-muted-foreground">Todavía nadie tomó ni decidió nada hoy.</p> : (
                                <table className="w-full text-[12.5px]">
                                    <thead><tr className="text-left text-[11px] text-muted-foreground"><th className="py-1 font-semibold">Operador</th><th className="font-semibold text-right">Tomó</th><th className="font-semibold text-right">Reales</th><th className="font-semibold text-right">Falsas</th><th className="font-semibold text-right">Pasó</th></tr></thead>
                                    <tbody>{t.hoy.porOperador.map((o) => (
                                        <tr key={o.operador} className="border-t border-foreground/10"><td className="py-1.5 font-semibold">{o.operador}</td><td className="text-right tabular-nums">{o.tomo}</td><td className="text-right tabular-nums">{o.reales}</td><td className="text-right tabular-nums">{o.falsas}</td><td className="text-right tabular-nums">{o.paso}</td></tr>
                                    ))}</tbody>
                                </table>
                            )}
                            <p className="mt-2 text-[11px] text-muted-foreground">«Tomó» y «decidió» cuentan acciones anotadas en la bitácora: decidir una cámara con varios eventos es una acción.</p>
                        </section>
                    </>)}
                </div>
            </motion.div>
        </motion.div>,
        document.body,
    );
}
