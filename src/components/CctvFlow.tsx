"use client";

/**
 * CCTV Flow (6/12, idea de Nico): los flujos de video en una TABLA estilizada y clara
 * (6/12, Nico: «mejor una tabla, no me gusta cómo quedó» la topología). Orígenes
 * (cámaras / canales de NVR) → go2rtc → espectadores. Dato de /api/cctv-flow.
 * El caudal es real: diferencia de bytes_recv entre refrescos (go2rtc da acumulado).
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Radio, Video, HardDrive, RefreshCw, AlertTriangle, Users } from "lucide-react";

type Flujo = {
    stream: string; deviceId: string | null; canal: number | null; clase: "camara" | "nvr" | "otro";
    nombre: string; calidad: "hd" | "sd";
    origen: { conectado: boolean; esquema: string | null; codec: string | null; bytesRecv: number };
    espectadores: { total: number; navegadores: number; internos: number; porClase: Record<string, number> };
};
type Resp = { ok: boolean; go2rtc: boolean; ts: number; error?: string; totales?: { activos: number; espectadores: number; internos: number; bytesRecv: number; configurados: number }; flujos?: Flujo[] };

const fmtTasa = (bps: number) => bps <= 0 ? "—" : bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : bps >= 1e3 ? `${Math.round(bps / 1e3)} kbps` : `${Math.round(bps)} bps`;

const COLS = "grid-cols-[2.2fr_.7fr_.7fr_1.3fr_.9fr]";

export default function CctvFlow() {
    const [data, setData] = useState<Resp | null>(null);
    const [cargando, setCargando] = useState(true);
    const prev = useRef<{ ts: number; recv: Map<string, number> } | null>(null);
    const [tasa, setTasa] = useState<{ recv: Map<string, number>; totRecv: number }>({ recv: new Map(), totRecv: 0 });

    useEffect(() => {
        let vivo = true;
        const tirar = async () => {
            try {
                const r = await fetch("/api/cctv-flow", { cache: "no-store" });
                const j: Resp = await r.json();
                if (!vivo) return;
                setData(j);
                if (j.ok && j.flujos) {
                    const recvAbs = new Map(j.flujos.map((f) => [f.stream, f.origen.bytesRecv] as const));
                    const p = prev.current;
                    const recv = new Map<string, number>();
                    let totRecv = 0;
                    if (p) {
                        const dt = (j.ts - p.ts) / 1000;
                        if (dt > 0.3) for (const [k, v] of recvAbs) { const d = v - (p.recv.get(k) ?? v); const bps = d > 0 ? (d * 8) / dt : 0; recv.set(k, bps); totRecv += bps; }
                    }
                    prev.current = { ts: j.ts, recv: recvAbs };
                    setTasa({ recv, totRecv });
                }
            } catch { /* se reintenta */ }
            finally { if (vivo) setCargando(false); }
        };
        tirar();
        const id = setInterval(tirar, 4000);
        return () => { vivo = false; clearInterval(id); };
    }, []);

    const flujos = data?.flujos || [];
    const filas = flujos
        .filter((f) => f.espectadores.total > 0 || (tasa.recv.get(f.stream) || 0) > 0 || f.origen.conectado)
        .sort((a, b) => (tasa.recv.get(b.stream) || b.origen.bytesRecv) - (tasa.recv.get(a.stream) || a.origen.bytesRecv));
    const maxRecv = Math.max(1, ...filas.map((f) => tasa.recv.get(f.stream) || 0));

    if (!data && cargando) return <div className="h-full grid place-items-center text-muted-foreground text-sm"><RefreshCw className="animate-spin mr-2" size={16} /> Cargando flujos…</div>;
    if (data && !data.go2rtc) return (
        <div className="h-full grid place-items-center p-6 text-center">
            <div className="max-w-sm"><AlertTriangle className="mx-auto mb-2 text-amber-500" size={22} /><h2 className="font-bold mb-1">No se pudo leer go2rtc</h2><p className="text-sm text-muted-foreground">No respondió el servidor de video (go2rtc). {data.error}</p></div>
        </div>
    );

    return (
        <div className="h-full w-full flex flex-col bg-background">
            {/* encabezado */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 pt-4 pb-3">
                <div>
                    <h1 className="text-lg font-bold flex items-center gap-2"><Radio size={18} className="text-[var(--accion)]" /> CCTV Flow</h1>
                    <p className="text-xs text-muted-foreground mt-0.5">Flujos de video en vivo: de dónde salen, por dónde pasan y quién los mira.</p>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{cargando ? <RefreshCw className="animate-spin" size={13} /> : <span className="w-2 h-2 rounded-full bg-emerald-500 cctv-dot" />} en vivo</div>
            </div>

            {/* totales */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-4 sm:px-6 mb-3">
                {[
                    { l: "Flujos activos", v: String(data?.totales?.activos ?? 0), sub: "", hot: (data?.totales?.activos ?? 0) > 0 },
                    { l: "Espectadores", v: String(data?.totales?.espectadores ?? 0), sub: (data?.totales?.internos ?? 0) > 0 ? `+${data?.totales?.internos} del servidor` : "", hot: (data?.totales?.espectadores ?? 0) > 0 },
                    { l: "Caudal ↓ (ingreso)", v: fmtTasa(tasa.totRecv), sub: "", hot: tasa.totRecv > 0 },
                    { l: "Configurados", v: String(data?.totales?.configurados ?? 0), sub: "", hot: false },
                ].map((c) => (
                    <div key={c.l} className={cn("rounded-xl border px-3 py-2.5 transition-colors", c.hot ? "border-[var(--accion)]/40 bg-[var(--accion)]/[0.06]" : "border-border bg-card")}>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{c.l}</div>
                        <div className={cn("text-xl font-bold tabular-nums mt-0.5", c.hot && "text-[var(--accion)]")}>{c.v}</div>
                        {c.sub && <div className="text-[10px] text-muted-foreground tabular-nums -mt-0.5">{c.sub}</div>}
                    </div>
                ))}
            </div>

            {/* tabla — ocupa todo el alto restante */}
            <div className="flex-1 min-h-0 mx-4 sm:mx-6 mb-4 rounded-2xl border border-border bg-card flex flex-col overflow-hidden">
                <div className={cn("grid gap-3 px-4 py-2.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground border-b border-border shrink-0", COLS)}>
                    <div>Origen</div><div>Calidad</div><div>Códec</div><div>Caudal ↓</div><div className="text-right">Espectadores</div>
                </div>
                <div className="flex-1 min-h-0 overflow-auto">
                    {filas.length === 0 && (
                        <div className="h-full grid place-items-center text-sm text-muted-foreground py-16">No hay flujos abiertos ahora mismo.</div>
                    )}
                    {filas.map((f) => {
                        const bps = tasa.recv.get(f.stream) || 0;
                        const vivo = bps > 0;
                        const pct = Math.max(vivo ? 6 : 0, Math.round((bps / maxRecv) * 100));
                        return (
                            <div key={f.stream} className={cn("grid gap-3 px-4 py-2.5 items-center border-b border-border/40 last:border-0 transition-colors hover:bg-accent/40", COLS)}>
                                {/* origen */}
                                <div className="flex items-center gap-2 min-w-0">
                                    <span className={cn("w-1.5 h-7 rounded-full shrink-0", vivo ? "bg-emerald-500" : f.origen.conectado ? "bg-[var(--accion)]" : "bg-muted-foreground/30")} />
                                    {f.clase === "nvr" ? <HardDrive size={15} className="text-sky-400 shrink-0" /> : <Video size={15} className="text-[var(--accion)] shrink-0" />}
                                    <div className="min-w-0">
                                        <div className="text-[13px] font-semibold truncate leading-tight">{f.nombre}{f.canal != null ? <span className="text-muted-foreground font-normal"> · ch {f.canal}</span> : ""}</div>
                                        <div className="text-[10.5px] text-muted-foreground truncate">{f.clase === "nvr" ? "NVR" : "Cámara"}{f.origen.esquema ? ` · ${f.origen.esquema}` : ""}{!f.origen.conectado ? " · sin origen" : ""}</div>
                                    </div>
                                </div>
                                {/* calidad */}
                                <div><span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded", f.calidad === "hd" ? "bg-[var(--accion)]/15 text-[var(--accion)]" : "bg-muted text-muted-foreground")}>{f.calidad.toUpperCase()}</span></div>
                                {/* códec */}
                                <div className="text-xs text-muted-foreground">{f.origen.codec || "—"}</div>
                                {/* caudal con barra */}
                                <div className="flex items-center gap-2">
                                    <div className="flex-1 h-1.5 rounded-full bg-muted/60 overflow-hidden min-w-[40px]">
                                        <div className={cn("h-full rounded-full transition-[width] duration-700 ease-out", vivo ? "bg-emerald-500" : "bg-transparent")} style={{ width: `${pct}%` }} />
                                    </div>
                                    <span className="text-xs tabular-nums w-[72px] text-right shrink-0">{fmtTasa(bps)}</span>
                                </div>
                                {/* espectadores reales (navegadores); los del servidor van abajo, muteados */}
                                <div className="text-right">
                                    <div className={cn("inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums", f.espectadores.navegadores > 0 ? "text-[var(--accion)]" : "text-muted-foreground")}><Users size={13} className="opacity-70" />{f.espectadores.navegadores}</div>
                                    {f.espectadores.internos > 0 && <div className="text-[10px] text-muted-foreground tabular-nums">+{f.espectadores.internos} del servidor</div>}
                                </div>
                            </div>
                        );
                    })}
                </div>
                <div className="px-4 py-1.5 text-[10px] text-muted-foreground border-t border-border shrink-0"><b>Espectadores</b> = navegadores (gente mirando). «del servidor» son pedidos de cuadros del propio OmniAccess (snapshots, analíticas), no gente; con el barrio sin conexión esos pedidos quedan colgados y se acumulan en go2rtc. go2rtc entrega el caudal de ingreso (cámara→servidor), no el de salida por espectador.</div>
            </div>
            <style>{`@keyframes cctvDot{0%,100%{opacity:1}50%{opacity:.35}} .cctv-dot{animation:cctvDot 1.4s ease-in-out infinite}`}</style>
        </div>
    );
}
