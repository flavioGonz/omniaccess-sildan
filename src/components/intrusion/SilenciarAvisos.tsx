"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, BellOff, Search, X, Building2, MapPin, Server, Cctv, Globe2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useTiempoReal } from "@/lib/tiempo-real";
import { toast } from "@/lib/avisos";

type Alcance = "todo" | "cliente" | "area" | "grabador" | "camara";
type Silencio = { alcance: Alcance; id: string; nombre: string; desde: number; hasta: number | null; por: string | null };
type Silenciable = { alcance: Alcance; id: string; nombre: string; donde: string };

const ICONO: Record<Alcance, any> = { todo: Globe2, cliente: Building2, area: MapPin, grabador: Server, camara: Cctv };
const ROTULO: Record<Alcance, string> = { todo: "Todo", cliente: "Cliente", area: "Área", grabador: "Grabador", camara: "Cámara" };
const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const cuando = (ms: number | null) => {
    if (!ms) return "hasta que lo reactiven";
    const d = new Date(ms), hoy = new Date();
    const h = d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toDateString() === hoy.toDateString() ? `hasta las ${h}` : `hasta el ${d.toLocaleDateString("es-UY", { weekday: "short" })} ${h}`;
};
/** Mañana a las 8:00 de acá. */
const manana8 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); };
const PLAZOS: { r: string; hasta: () => number | null }[] = [
    { r: "1 h", hasta: () => Date.now() + 3_600_000 },
    { r: "4 h", hasta: () => Date.now() + 4 * 3_600_000 },
    { r: "Hasta mañana 8:00", hasta: manana8 },
    { r: "Hasta que lo reactive", hasta: () => null },
];

/**
 * Silenciar avisos por nivel (11/12, Mauricio: «en cada dispositivo, en cada sitio, en cada
 * cliente, en cada área… simple»). Un botón, un buscador y cuatro plazos. Lo silenciado se sigue
 * viendo en el monitor: lo que no sale es el aviso (WhatsApp y demás). Por WhatsApp es lo mismo:
 * «silenciar <nombre> 2 h», «reactivar <nombre>», «silencios».
 */
export function SilenciarAvisos() {
    const [silencios, setSilencios] = useState<Silencio[]>([]);
    const [catalogo, setCatalogo] = useState<Silenciable[]>([]);
    const [puede, setPuede] = useState(false);
    const [listo, setListo] = useState(false);
    const [q, setQ] = useState("");
    const [elegido, setElegido] = useState<Silenciable | null>(null);
    const [ocupado, setOcupado] = useState(false);

    const traer = useCallback(() => {
        fetch("/api/intrusion/silencios", { cache: "no-store" }).then((r) => r.json()).then((j) => {
            if (j?.ok) { setSilencios(j.silencios || []); setCatalogo(j.catalogo || []); setPuede(!!j.puede); setListo(true); }
        }).catch(() => { });
    }, []);
    useEffect(() => { traer(); const iv = setInterval(traer, 60_000); return () => clearInterval(iv); }, [traer]);
    useTiempoReal("intrusion_silencios", traer);

    const hallados = useMemo(() => {
        const t = sinTildes(q.trim());
        const ya = new Set(silencios.map((s) => `${s.alcance}:${s.id}`));
        const libres = catalogo.filter((c) => !ya.has(`${c.alcance}:${c.id}`));
        if (!t) return libres.filter((c) => c.alcance === "todo" || c.alcance === "cliente").slice(0, 8);
        return libres.filter((c) => sinTildes(`${c.nombre} ${c.donde} ${ROTULO[c.alcance]}`).includes(t)).slice(0, 8);
    }, [q, catalogo, silencios]);

    const silenciar = async (c: Silenciable, hasta: number | null) => {
        setOcupado(true);
        try {
            const j = await fetch("/api/intrusion/silencios", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ alcance: c.alcance, id: c.id, hasta }) }).then((r) => r.json());
            if (j?.ok) { setSilencios(j.silencios); setElegido(null); setQ(""); toast.success(`${c.nombre}: avisos silenciados ${cuando(hasta)}`); }
            else toast.error(j?.error || "No se pudo silenciar");
        } catch { toast.error("No se pudo silenciar"); }
        finally { setOcupado(false); }
    };
    const reactivar = async (s: Silencio) => {
        setOcupado(true);
        try {
            const j = await fetch(`/api/intrusion/silencios?alcance=${s.alcance}&id=${encodeURIComponent(s.id)}`, { method: "DELETE" }).then((r) => r.json());
            if (j?.ok) { setSilencios(j.silencios); toast.success(`${s.nombre} vuelve a avisar`); }
            else toast.error(j?.error || "No se pudo reactivar");
        } catch { toast.error("No se pudo reactivar"); }
        finally { setOcupado(false); }
    };

    if (!listo) return null;
    const hay = silencios.length;
    const todo = silencios.some((s) => s.alcance === "todo");
    return (
        <Popover onOpenChange={(a) => { if (!a) { setElegido(null); setQ(""); } }}>
            <PopoverTrigger asChild>
                <button type="button" title={hay ? `Avisos silenciados: ${silencios.map((s) => s.nombre).join(", ")}` : "Todos los avisos están llegando. Tocar para silenciar una cámara, un área, un grabador o un cliente."}
                    className={cn("inline-flex items-center gap-1.5 h-[34px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap", hay ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-muted/60 text-muted-foreground hover:text-foreground")}>
                    {hay ? <BellOff size={14} /> : <Bell size={14} />}
                    {todo ? "Avisos silenciados" : hay ? `${hay} ${hay === 1 ? "silenciado" : "silenciados"}` : "Avisos"}
                </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[380px] p-0 overflow-hidden">
                <div className="px-4 py-3 border-b border-border">
                    <div className="text-[13px] font-bold">Avisos de intrusión</div>
                    <p className="text-[12px] text-muted-foreground leading-snug mt-0.5">
                        Silenciado, el evento se sigue viendo acá y queda pendiente; lo que no sale es el aviso (WhatsApp y demás).
                    </p>
                </div>

                {hay > 0 && (
                    <div className="px-2 py-2 border-b border-border max-h-[220px] overflow-y-auto">
                        {silencios.map((s) => { const Ic = ICONO[s.alcance]; return (
                            <div key={`${s.alcance}:${s.id}`} className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg">
                                <span className="w-7 h-7 rounded-lg grid place-items-center bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0"><Ic size={14} /></span>
                                <div className="min-w-0 flex-1">
                                    <div className="text-[12.5px] font-semibold truncate">{s.nombre}</div>
                                    <div className="text-[11px] text-muted-foreground truncate">{ROTULO[s.alcance]} · {cuando(s.hasta)}{s.por ? ` · ${s.por}` : ""}</div>
                                </div>
                                {puede && <button type="button" disabled={ocupado} onClick={() => reactivar(s)}
                                    className="h-7 px-2.5 rounded-md text-[11.5px] font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-40 inline-flex items-center gap-1 shrink-0"><Bell size={12} /> Reactivar</button>}
                            </div>
                        ); })}
                    </div>
                )}

                {!puede ? (
                    <p className="px-4 py-3 text-[11.5px] text-muted-foreground">Tu rol no incluye «Armar y desarmar el sitio», que es el permiso para silenciar avisos.</p>
                ) : elegido ? (
                    <div className="px-4 py-3">
                        <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                                <div className="text-[12.5px] font-bold truncate">Silenciar {elegido.nombre}</div>
                                <div className="text-[11px] text-muted-foreground truncate">{ROTULO[elegido.alcance]}{elegido.donde && elegido.alcance !== "cliente" ? ` · ${elegido.donde}` : ""}{elegido.alcance === "area" ? " · con todo lo que tiene adentro" : elegido.alcance === "grabador" ? " · con todas sus cámaras" : ""}</div>
                            </div>
                            <button type="button" onClick={() => setElegido(null)} aria-label="Elegir otro" className="w-7 h-7 rounded-md grid place-items-center text-muted-foreground hover:text-foreground hover:bg-muted"><X size={14} /></button>
                        </div>
                        <div className="grid grid-cols-2 gap-2 mt-3">
                            {PLAZOS.map((p) => (
                                <button key={p.r} type="button" disabled={ocupado} onClick={() => silenciar(elegido, p.hasta())}
                                    className="h-9 rounded-lg text-[12px] font-semibold bg-muted/70 hover:bg-amber-500/15 hover:text-amber-600 dark:hover:text-amber-400 disabled:opacity-40">{p.r}</button>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="px-3 py-3">
                        <label className="flex items-center gap-2 h-9 px-2.5 rounded-lg bg-muted/60 focus-within:ring-2 focus-within:ring-[var(--accion)]/40">
                            <Search size={14} className="text-muted-foreground shrink-0" />
                            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Silenciar una cámara, un área, un grabador o un cliente…" aria-label="Qué silenciar"
                                className="flex-1 min-w-0 bg-transparent outline-none text-[12.5px] placeholder:text-muted-foreground" />
                        </label>
                        <div className="mt-1.5 max-h-[240px] overflow-y-auto">
                            {hallados.map((c) => { const Ic = ICONO[c.alcance]; return (
                                <button key={`${c.alcance}:${c.id}`} type="button" onClick={() => setElegido(c)}
                                    className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-left hover:bg-muted/70">
                                    <span className="w-7 h-7 rounded-lg grid place-items-center bg-muted text-muted-foreground shrink-0"><Ic size={14} /></span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-[12.5px] font-semibold truncate">{c.nombre}</span>
                                        <span className="block text-[11px] text-muted-foreground truncate">{ROTULO[c.alcance]}{c.donde && c.alcance !== "cliente" && c.alcance !== "todo" ? ` · ${c.donde}` : ""}</span>
                                    </span>
                                </button>
                            ); })}
                            {q.trim() && hallados.length === 0 && <p className="px-2 py-3 text-[12px] text-muted-foreground">Nada con ese nombre.</p>}
                        </div>
                    </div>
                )}
                <div className="px-4 py-2 border-t border-border text-[11px] text-muted-foreground">
                    Por WhatsApp: <b className="text-foreground">silenciar portón 2 h</b> · <b className="text-foreground">reactivar portón</b> · <b className="text-foreground">silencios</b>
                </div>
            </PopoverContent>
        </Popover>
    );
}
