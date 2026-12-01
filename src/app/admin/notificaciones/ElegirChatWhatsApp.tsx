"use client";

import { useEffect, useMemo, useState } from "react";
import { MessageCircle, RefreshCw, Search, User, Users, Check } from "lucide-react";
import { cn } from "@/lib/utils";

type Chat = { id: string; grupo: boolean; nombre: string; ultimo: string; cuando: number };

const hace = (seg: number) => {
    if (!seg) return "";
    const d = Math.max(0, Date.now() / 1000 - seg);
    if (d < 3600) return `hace ${Math.max(1, Math.round(d / 60))} min`;
    if (d < 86400) return `hace ${Math.round(d / 3600)} h`;
    return `hace ${Math.round(d / 86400)} d`;
};

/**
 * Elegir el destinatario de WhatsApp desde las conversaciones del teléfono vinculado (1/12, SST).
 * El identificador de un grupo no se puede adivinar ni copiar de WhatsApp: se toma de acá.
 */
export function ElegirChatWhatsApp({ valor, alElegir }: { valor: string; alElegir: (id: string) => void }) {
    const [abierto, setAbierto] = useState(false);
    const [chats, setChats] = useState<Chat[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cargando, setCargando] = useState(false);
    const [filtro, setFiltro] = useState<"grupos" | "personas">("grupos");
    const [busca, setBusca] = useState("");

    const cargar = async () => {
        setCargando(true); setError(null);
        try {
            const r = await fetch("/api/wa/chats", { cache: "no-store" }); const j = await r.json();
            if (j?.ok) setChats(j.chats); else { setChats(null); setError(j?.error || "No se pudieron leer las conversaciones"); }
        } catch { setError("No se pudieron leer las conversaciones"); }
        finally { setCargando(false); }
    };
    useEffect(() => { if (abierto && !chats && !cargando) cargar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [abierto]);

    const visibles = useMemo(() => {
        const q = busca.trim().toLowerCase();
        return (chats || []).filter((c) => (filtro === "grupos" ? c.grupo : !c.grupo) && (!q || c.nombre.toLowerCase().includes(q) || c.id.includes(q)));
    }, [chats, filtro, busca]);
    const elegido = (chats || []).find((c) => c.id === valor || c.id.split("@")[0] === valor.replace(/\D/g, ""));
    const cuenta = (g: boolean) => (chats || []).filter((c) => c.grupo === g).length;

    return (
        <div className="mt-2">
            <div className="flex items-center gap-2 flex-wrap">
                <button type="button" onClick={() => setAbierto((v) => !v)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-muted/40 hover:bg-muted text-xs font-semibold text-foreground transition-colors">
                    <MessageCircle size={13} className="text-emerald-500" /> {abierto ? "Cerrar la lista" : "Elegir de mis conversaciones"}
                </button>
                {elegido && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                        {elegido.grupo ? <Users size={12} /> : <User size={12} />} Va a <b className="text-foreground font-semibold">{elegido.nombre}</b>
                    </span>
                )}
            </div>

            {abierto && (
                <div className="mt-2 rounded-xl border border-border bg-card overflow-hidden">
                    <div className="flex items-center gap-2 p-2 border-b border-border flex-wrap">
                        <div className="inline-flex rounded-lg bg-muted/60 p-0.5">
                            {(["grupos", "personas"] as const).map((f) => (
                                <button key={f} type="button" onClick={() => setFiltro(f)}
                                    className={cn("h-7 px-3 rounded-md text-xs font-semibold transition-colors", filtro === f ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                                    {f === "grupos" ? "Grupos" : "Personas"}{chats ? ` · ${cuenta(f === "grupos")}` : ""}
                                </button>
                            ))}
                        </div>
                        <div className="relative flex-1 min-w-[140px]">
                            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nombre"
                                className="w-full h-7 pl-8 pr-2 rounded-md bg-muted/50 border border-border text-xs text-foreground outline-none focus:border-emerald-500/60" />
                        </div>
                        <button type="button" onClick={cargar} disabled={cargando} title="Volver a leer"
                            className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-50">
                            <RefreshCw size={13} className={cn(cargando && "animate-spin")} />
                        </button>
                    </div>

                    <div className="max-h-72 overflow-y-auto">
                        {cargando && !chats && <p className="p-4 text-xs text-muted-foreground">Leyendo las conversaciones del teléfono…</p>}
                        {error && <p className="p-4 text-xs text-red-500">{error}. Revisá que el teléfono esté vinculado en Ajustes → WhatsApp.</p>}
                        {chats && !error && visibles.length === 0 && (
                            <p className="p-4 text-xs text-muted-foreground">
                                {busca ? "Ninguna conversación con ese nombre." : filtro === "grupos" ? "Ese teléfono no está en ningún grupo. Agregalo al grupo y volvé a leer." : "No hay conversaciones con personas."}
                            </p>
                        )}
                        {visibles.map((c) => {
                            const activo = c.id === valor;
                            return (
                                <button key={c.id} type="button" onClick={() => { alElegir(c.id); setAbierto(false); }}
                                    className={cn("w-full flex items-center gap-3 px-3 py-2 text-left border-b border-border/60 last:border-b-0 transition-colors", activo ? "bg-emerald-500/10" : "hover:bg-muted/50")}>
                                    <span className={cn("h-8 w-8 shrink-0 rounded-full inline-flex items-center justify-center", c.grupo ? "bg-emerald-500/15 text-emerald-500" : "bg-sky-500/15 text-sky-500")}>
                                        {c.grupo ? <Users size={14} /> : <User size={14} />}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="flex items-baseline justify-between gap-2">
                                            <span className="truncate text-sm font-semibold text-foreground">{c.nombre}</span>
                                            <span className="shrink-0 text-[10px] text-muted-foreground">{hace(c.cuando)}</span>
                                        </span>
                                        <span className="block truncate text-[11px] text-muted-foreground">{c.ultimo || (c.grupo ? "Grupo" : c.id.split("@")[0])}</span>
                                    </span>
                                    {activo && <Check size={15} className="shrink-0 text-emerald-500" />}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}
