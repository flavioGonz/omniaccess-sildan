"use client";

import { useCallback, useEffect, useState, type MutableRefObject } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, BellOff, Building2, Cctv, Loader2, Server } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTiempoReal } from "@/lib/tiempo-real";
import { toast } from "@/lib/avisos";

type Alcance = "todo" | "cliente" | "area" | "grabador" | "camara";
type Silencio = { alcance: Alcance; id: string; nombre: string; desde: number; hasta: number | null; por: string | null };
type Opcion = { alcance: Alcance; id: string; nombre: string; donde: string };
type Estado = { vigente: Silencio | null; opciones: Opcion[]; puede: boolean };

const ICONO: Partial<Record<Alcance, any>> = { camara: Cctv, grabador: Server, cliente: Building2 };
const CORTO: Record<Alcance, string> = { todo: "Todo", cliente: "Cliente", area: "Área", grabador: "Grabador", camara: "Esta cámara" };
const DE: Record<Alcance, string> = { todo: "Todos los avisos", cliente: "El cliente", area: "El área", grabador: "El grabador", camara: "Esta cámara" };
const cuando = (ms: number | null) => {
    if (!ms) return "hasta que la reactiven";
    const d = new Date(ms), h = d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toDateString() === new Date().toDateString() ? `hasta las ${h}` : `hasta el ${d.toLocaleDateString("es-UY", { weekday: "short" })} ${h}`;
};
/** Mañana a las 8:00 de acá. */
const manana8 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); };
const PLAZOS: { r: string; hasta: () => number | null }[] = [
    { r: "1 h", hasta: () => Date.now() + 3_600_000 },
    { r: "4 h", hasta: () => Date.now() + 4 * 3_600_000 },
    { r: "Mañana 8:00", hasta: manana8 },
    { r: "Sin plazo", hasta: () => null },
];
const suave = { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const };

/**
 * Silenciar los avisos desde la ficha de la detección (11/12, Mauricio: «la ventana modal también
 * debe tener la parte de silenciar las alertas»). Es donde uno decide «esta cámara hoy no»: se ve
 * la foto, se entiende que es viento o gente trabajando, y se la calla ahí mismo, sin ir a buscarla.
 *
 * Silenciado no es desarmado: el evento se sigue recibiendo y queda pendiente en la cola; lo que no
 * sale es el aviso (lib-silencios.js) ni la ventana con su sonido (AlertaIntrusionGlobal). Se elige qué callar (la cámara, su grabador o el cliente entero) y por cuánto.
 * `atajo`: la ficha le pone la tecla S — calla la cámara 1 h, o la reactiva si ya está callada.
 */
export function SilencioEnFicha({ equipo, atajo }: { equipo: string; atajo?: MutableRefObject<(() => void) | null> }) {
    const [e, setE] = useState<Estado | null>(null);
    const [falla, setFalla] = useState(false);
    const [alcance, setAlcance] = useState<Alcance | null>(null);
    const [ocupado, setOcupado] = useState<string | null>(null);

    const traer = useCallback(() => {
        fetch(`/api/intrusion/silencios?equipo=${encodeURIComponent(equipo)}`, { cache: "no-store" })
            .then((r) => r.json()).then((j) => { if (j?.ok) { setE({ vigente: j.vigente || null, opciones: j.opciones || [], puede: !!j.puede }); setFalla(false); } else setFalla(true); })
            .catch(() => setFalla(true));
    }, [equipo]);
    useEffect(() => { setE(null); setFalla(false); setAlcance(null); traer(); }, [traer]);
    useTiempoReal("intrusion_silencios", traer);
    // Un silencio con plazo vence solo: se vuelve a mirar cuando toca, para no mostrar «silenciada» de más.
    useEffect(() => {
        const h = e?.vigente?.hasta; if (!h) return;
        const t = setTimeout(traer, Math.min(Math.max(h - Date.now() + 1500, 1500), 2_000_000_000));
        return () => clearTimeout(t);
    }, [e?.vigente?.hasta, traer]);

    const elegida = e?.opciones.find((o) => o.alcance === alcance) || e?.opciones[0] || null;

    const callar = useCallback(async (o: Opcion, hasta: number | null, rotulo: string) => {
        setOcupado(rotulo);
        try {
            const r = await fetch("/api/intrusion/silencios", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ alcance: o.alcance, id: o.id, hasta }) });
            const j = await r.json().catch(() => null);
            if (r.ok && j?.ok) toast.success(`${o.nombre}: avisos silenciados ${cuando(hasta)}`);
            else toast.error(j?.error || "No se pudo silenciar");
        } catch { toast.error("No se pudo silenciar: sin respuesta del servidor"); }
        setOcupado(null); traer();
    }, [traer]);
    const reactivar = useCallback(async (s: Silencio) => {
        setOcupado("reactivar");
        try {
            const r = await fetch(`/api/intrusion/silencios?alcance=${s.alcance}&id=${encodeURIComponent(s.id)}`, { method: "DELETE" });
            const j = await r.json().catch(() => null);
            if (r.ok && j?.ok) toast.success(`${s.nombre || DE[s.alcance]} vuelve a avisar`); else toast.error(j?.error || "No se pudo reactivar");
        } catch { toast.error("No se pudo reactivar: sin respuesta del servidor"); }
        setOcupado(null); traer();
    }, [traer]);

    // La tecla S de la ficha: lo de todos los días, sin elegir nada.
    useEffect(() => {
        if (!atajo) return;
        atajo.current = () => {
            if (!e?.puede || ocupado) return;
            if (e.vigente) void reactivar(e.vigente);
            else if (e.opciones[0]) void callar(e.opciones[0], Date.now() + 3_600_000, "1 h");
        };
        return () => { atajo.current = null; };
    }, [atajo, e, ocupado, callar, reactivar]);

    if (falla && !e) return <p className="text-[12.5px] text-white/55">No se pudo leer si esta cámara avisa.</p>;
    if (!e) return <p className="text-[12.5px] text-white/45 flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Mirando si avisa…</p>;

    const v = e.vigente;
    return (
        <AnimatePresence mode="wait" initial={false}>
            {v ? (
                <motion.div key="callada" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={suave}
                    className="flex items-center gap-3 rounded-xl bg-amber-400/10 ring-1 ring-amber-400/25 px-3 py-2.5">
                    <span className="h-8 w-8 shrink-0 rounded-full bg-amber-400/15 text-amber-300 flex items-center justify-center"><BellOff size={15} /></span>
                    <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-amber-200 truncate">Silenciada {cuando(v.hasta)}</div>
                        <div className="text-[11.5px] text-white/55 truncate">
                            {v.alcance === "camara" ? "Esta cámara" : `${DE[v.alcance]}${v.nombre && v.alcance !== "todo" ? ` ${v.nombre}` : ""}`}{v.por ? ` · la silenció ${v.por}` : ""}. Queda en la cola; no salta ni avisa.
                        </div>
                    </div>
                    {e.puede && (
                        <button type="button" disabled={!!ocupado} onClick={() => reactivar(v)}
                            className="shrink-0 h-8 px-3 rounded-lg text-[12px] font-bold bg-emerald-500/90 text-white hover:bg-emerald-500 active:scale-[0.97] transition disabled:opacity-50 inline-flex items-center gap-1.5">
                            {ocupado === "reactivar" ? <Loader2 size={13} className="animate-spin" /> : <Bell size={13} />} Volver a avisar
                        </button>
                    )}
                </motion.div>
            ) : (
                <motion.div key="avisa" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={suave}>
                    <div className="flex items-center justify-between gap-3">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-white/80"><Bell size={13} className="text-emerald-400" /> Avisa cada detección</span>
                        {e.puede && e.opciones.length > 1 && (
                            <div role="radiogroup" aria-label="Qué silenciar" className="flex rounded-lg bg-white/[0.06] p-0.5">
                                {e.opciones.map((o) => {
                                    const I = ICONO[o.alcance] || Cctv, on = elegida?.alcance === o.alcance;
                                    return (
                                        <button key={o.alcance} type="button" role="radio" aria-checked={on} onClick={() => setAlcance(o.alcance)} title={o.alcance === "camara" ? o.nombre : `${CORTO[o.alcance]}: ${o.nombre}`}
                                            className={cn("relative h-6 px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 max-w-[132px] transition-colors", on ? "text-white" : "text-white/55 hover:text-white/85")}>
                                            {on && <motion.span layoutId="silencio-alcance" transition={suave} className="absolute inset-0 rounded-md bg-white/14" />}
                                            <I size={11} className="relative shrink-0" /><span className="relative truncate">{o.alcance === "camara" ? "Esta cámara" : o.nombre}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                    {e.puede && elegida ? (
                        <>
                            <div className="grid grid-cols-4 gap-1.5 mt-2">
                                {PLAZOS.map((p) => (
                                    <button key={p.r} type="button" disabled={!!ocupado} onClick={() => callar(elegida, p.hasta(), p.r)}
                                        className="h-8 rounded-lg text-[12px] font-semibold bg-white/[0.07] text-white/90 hover:bg-amber-400/20 hover:text-amber-100 active:scale-[0.97] transition disabled:opacity-50 inline-flex items-center justify-center gap-1">
                                        {ocupado === p.r ? <Loader2 size={12} className="animate-spin" /> : null}{p.r}
                                    </button>
                                ))}
                            </div>
                            <p className="text-[11px] text-white/45 mt-1.5 leading-snug">
                                Silenciar {elegida.alcance === "camara" ? "esta cámara" : elegida.alcance === "cliente" ? `todo ${elegida.nombre}` : `el grabador ${elegida.nombre}`}: sus eventos quedan en la cola, sin ventana ni sonido, y no sale el aviso.
                            </p>
                        </>
                    ) : e.puede ? <p className="text-[11.5px] text-white/45 mt-1">Este equipo no está entre los que se pueden silenciar.</p> : null}
                </motion.div>
            )}
        </AnimatePresence>
    );
}
