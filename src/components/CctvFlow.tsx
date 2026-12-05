"use client";

/**
 * CCTV Flow (6/12, idea de Nico): topología de los flujos de video, tipo UniFi.
 * Orígenes (cámaras / canales de NVR) → go2rtc (servidor) → espectadores.
 *
 * Diseño (6/12, Nico: «premium, que ocupe todo el espacio, dinámico, ligeramente animado»):
 * ocupa toda la pantalla, se mide con ResizeObserver para repartir los nodos a lo alto, las líneas
 * llevan partículas que viajan según el caudal (flujo en vivo), el hub late y el fondo tiene grilla
 * y glow. El caudal es real (diferencia de bytes_recv entre refrescos; go2rtc da acumulado).
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Radio, Video, HardDrive, RefreshCw, AlertTriangle, Table2, X } from "lucide-react";

type Flujo = {
    stream: string; deviceId: string | null; canal: number | null; clase: "camara" | "nvr" | "otro";
    nombre: string; calidad: "hd" | "sd";
    origen: { conectado: boolean; esquema: string | null; codec: string | null; bytesRecv: number };
    espectadores: { total: number; porClase: Record<string, number> };
};
type Resp = { ok: boolean; go2rtc: boolean; ts: number; error?: string; totales?: { activos: number; espectadores: number; bytesRecv: number; configurados: number }; flujos?: Flujo[] };

const fmtTasa = (bps: number) => bps <= 0 ? "—" : bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : bps >= 1e3 ? `${Math.round(bps / 1e3)} kbps` : `${Math.round(bps)} bps`;
const esc = (s: string) => s.replace(/[<>&]/g, "");

export default function CctvFlow() {
    const [data, setData] = useState<Resp | null>(null);
    const [cargando, setCargando] = useState(true);
    const [verTabla, setVerTabla] = useState(false);
    const prev = useRef<{ ts: number; recv: Map<string, number> } | null>(null);
    const [tasa, setTasa] = useState<{ recv: Map<string, number>; totRecv: number }>({ recv: new Map(), totRecv: 0 });

    // Medida del lienzo para repartir los nodos a lo alto y ocupar todo el espacio.
    const wrapRef = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState({ w: 1000, h: 560 });
    useEffect(() => {
        const el = wrapRef.current; if (!el) return;
        const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
        ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
        return () => ro.disconnect();
    }, []);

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
    const activos = flujos.filter((f) => f.espectadores.total > 0 || tasa.recv.get(f.stream));
    const porClase: Record<string, number> = {};
    for (const f of flujos) for (const [k, n] of Object.entries(f.espectadores.porClase)) porClase[k] = (porClase[k] || 0) + n;
    const grupos = Object.entries(porClase).filter(([, n]) => n > 0);

    if (!data && cargando) return <div className="h-full grid place-items-center text-muted-foreground text-sm"><RefreshCw className="animate-spin mr-2" size={16} /> Cargando flujos…</div>;
    if (data && !data.go2rtc) return (
        <div className="h-full grid place-items-center p-6 text-center">
            <div className="max-w-sm"><AlertTriangle className="mx-auto mb-2 text-amber-500" size={22} /><h2 className="font-bold mb-1">No se pudo leer go2rtc</h2><p className="text-sm text-muted-foreground">No respondió el servidor de video (go2rtc). {data.error}</p></div>
        </div>
    );

    // ── Geometría: los nodos se reparten a lo alto del lienzo medido ──
    const { w, h } = size;
    const NW = Math.min(240, Math.max(170, w * 0.2)), NH = 46;
    const padY = 34, cy = h / 2, hubHalf = 60;
    const x0 = 20, xR = w - 20 - NW;
    const cupo = Math.max(1, Math.floor((h - padY * 2) / (NH + 14)));
    const orden = [...flujos].sort((a, b) => (tasa.recv.get(b.stream) || b.origen.bytesRecv) - (tasa.recv.get(a.stream) || a.origen.bytesRecv));
    const visibles = orden.slice(0, cupo);
    const resto = orden.length - visibles.length;
    const yFor = (i: number, n: number) => n <= 1 ? cy : padY + NH / 2 + (i * (h - padY * 2 - NH)) / (n - 1);
    const maxRecv = Math.max(1, ...orden.map((f) => tasa.recv.get(f.stream) || 0));
    const grosor = (bps: number) => 1.5 + Math.sqrt(Math.max(0, bps) / maxRecv) * 6;
    const nFuentes = visibles.length + (resto > 0 ? 1 : 0);

    return (
        <div className="h-full w-full flex flex-col bg-background">
            {/* encabezado */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 pt-4 pb-3">
                <div>
                    <h1 className="text-lg font-bold flex items-center gap-2"><Radio size={18} className="text-[var(--accion)]" /> CCTV Flow</h1>
                    <p className="text-xs text-muted-foreground mt-0.5">Flujos de video en vivo: de dónde salen, por dónde pasan y quién los mira.</p>
                </div>
                <div className="flex items-center gap-2">
                    <button onClick={() => setVerTabla((v) => !v)} className={cn("h-8 px-3 rounded-full border text-xs font-semibold flex items-center gap-1.5 transition-colors", verTabla ? "border-[var(--accion)] text-[var(--accion)] bg-[var(--accion)]/10" : "border-border text-muted-foreground hover:text-foreground")}>{verTabla ? <X size={13} /> : <Table2 size={13} />} Tabla</button>
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{cargando ? <RefreshCw className="animate-spin" size={13} /> : <span className="w-2 h-2 rounded-full bg-emerald-500 cctv-pulsedot" />} en vivo</div>
                </div>
            </div>

            {/* totales */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-4 sm:px-6 mb-3">
                {[
                    { l: "Flujos activos", v: String(data?.totales?.activos ?? 0), hot: (data?.totales?.activos ?? 0) > 0 },
                    { l: "Espectadores", v: String(data?.totales?.espectadores ?? 0), hot: false },
                    { l: "Caudal ↓ (ingreso)", v: fmtTasa(tasa.totRecv), hot: tasa.totRecv > 0 },
                    { l: "Configurados", v: String(data?.totales?.configurados ?? 0), hot: false },
                ].map((c) => (
                    <div key={c.l} className={cn("rounded-xl border px-3 py-2.5 transition-colors", c.hot ? "border-[var(--accion)]/40 bg-[var(--accion)]/[0.06]" : "border-border bg-card")}>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{c.l}</div>
                        <div className={cn("text-xl font-bold tabular-nums mt-0.5", c.hot && "text-[var(--accion)]")}>{c.v}</div>
                    </div>
                ))}
            </div>

            {/* topología — ocupa todo el alto restante */}
            <div ref={wrapRef} className="relative flex-1 min-h-0 mx-4 sm:mx-6 mb-3 rounded-2xl border border-border overflow-hidden" style={{ background: "radial-gradient(120% 90% at 50% 40%, rgba(10,99,184,.10), transparent 60%), var(--card)" }}>
                <div className="absolute top-2.5 left-3 z-10 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Topología — orígenes → go2rtc → espectadores</div>
                {nFuentes === 0 ? (
                    <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">No hay flujos abiertos ahora mismo.</div>
                ) : (
                    <svg className="absolute inset-0 w-full h-full" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet">
                        <defs>
                            <pattern id="cf-grid" width="38" height="38" patternUnits="userSpaceOnUse"><path d="M38 0H0V38" fill="none" stroke="rgba(255,255,255,.04)" strokeWidth="1" /></pattern>
                            <radialGradient id="cf-glow"><stop offset="0%" stopColor="var(--accion)" stopOpacity="0.5" /><stop offset="100%" stopColor="var(--accion)" stopOpacity="0" /></radialGradient>
                        </defs>
                        <rect x={0} y={0} width={w} height={h} fill="url(#cf-grid)" />
                        <circle cx={w / 2} cy={cy} r={120} fill="url(#cf-glow)" />

                        {/* enlaces origen → hub (con partículas según el caudal) */}
                        {visibles.map((f, i) => {
                            const y = yFor(i, nFuentes); const bps = tasa.recv.get(f.stream) || 0; const on = bps > 0;
                            const x1 = x0 + NW, x2 = w / 2 - hubHalf, mx = (x1 + x2) / 2;
                            const d = `M${x1},${y} C${mx},${y} ${mx},${cy} ${x2},${cy}`;
                            const np = on ? Math.min(3, 1 + Math.round((bps / maxRecv) * 2)) : 0;
                            return <g key={`lr_${f.stream}`}>
                                <path id={`pr_${i}`} d={d} fill="none" stroke="var(--accion)" strokeWidth={grosor(bps)} strokeOpacity={on ? 0.5 : 0.14} strokeLinecap="round" />
                                {Array.from({ length: np }).map((_, k) => (
                                    <circle key={k} r={2.6} fill="var(--accion)">
                                        <animateMotion dur={`${1.8 + k * 0.3}s`} begin={`${k * 0.6}s`} repeatCount="indefinite"><mpath href={`#pr_${i}`} /></animateMotion>
                                    </circle>
                                ))}
                            </g>;
                        })}
                        {/* enlaces hub → grupos de espectadores */}
                        {grupos.map(([k], i) => {
                            const y = yFor(i, Math.max(1, grupos.length)); const x1 = w / 2 + hubHalf, x2 = xR, mx = (x1 + x2) / 2;
                            const d = `M${x1},${cy} C${mx},${cy} ${mx},${y} ${x2},${y}`;
                            return <g key={`ls_${k}`}>
                                <path id={`pd_${i}`} d={d} fill="none" stroke="#22c55e" strokeWidth={2.5} strokeOpacity={0.45} strokeLinecap="round" />
                                <circle r={2.6} fill="#22c55e"><animateMotion dur="2.1s" repeatCount="indefinite"><mpath href={`#pd_${i}`} /></animateMotion></circle>
                            </g>;
                        })}

                        {/* nodos origen */}
                        {visibles.map((f, i) => {
                            const y = yFor(i, nFuentes); const bps = tasa.recv.get(f.stream) || 0;
                            const col = f.clase === "nvr" ? "#38bdf8" : "var(--accion)";
                            return <g key={`nr_${f.stream}`}>
                                <rect x={x0} y={y - NH / 2} width={NW} height={NH} rx={11} fill="rgba(20,26,36,.72)" stroke="var(--border)" />
                                <circle cx={x0 + 16} cy={y} r={5} fill={col} opacity={f.origen.conectado ? 1 : 0.4} />
                                <text x={x0 + 30} y={y - 4} fontSize={12.5} fontWeight={700} fill="#e7edf5">{esc((f.nombre || f.stream)).slice(0, 22)}</text>
                                <text x={x0 + 30} y={y + 11} fontSize={10} fill="#8b9cb3">{f.calidad.toUpperCase()} · {f.origen.codec || "—"} · {fmtTasa(bps)}</text>
                            </g>;
                        })}
                        {resto > 0 && (() => { const y = yFor(visibles.length, nFuentes); return (
                            <g><rect x={x0} y={y - NH / 2} width={NW} height={NH} rx={11} fill="rgba(20,26,36,.5)" stroke="var(--border)" strokeDasharray="4 4" />
                                <text x={x0 + NW / 2} y={y + 4} fontSize={11.5} fontWeight={700} fill="#8b9cb3" textAnchor="middle">+{resto} flujos más</text></g>
                        ); })()}

                        {/* hub go2rtc */}
                        <g>
                            <circle cx={w / 2} cy={cy} r={hubHalf - 6} fill="none" stroke="var(--accion)" strokeOpacity={0.5}>
                                <animate attributeName="r" values={`${hubHalf - 10};${hubHalf + 6};${hubHalf - 10}`} dur="3s" repeatCount="indefinite" />
                                <animate attributeName="stroke-opacity" values="0.5;0;0.5" dur="3s" repeatCount="indefinite" />
                            </circle>
                            <rect x={w / 2 - hubHalf} y={cy - 34} width={hubHalf * 2} height={68} rx={16} fill="var(--accion)" fillOpacity={0.16} stroke="var(--accion)" />
                            <text x={w / 2} y={cy - 4} fontSize={14} fontWeight={800} fill="var(--accion)" textAnchor="middle">go2rtc</text>
                            <text x={w / 2} y={cy + 14} fontSize={10} fill="#8b9cb3" textAnchor="middle">servidor de video</text>
                        </g>

                        {/* nodos espectadores */}
                        {grupos.map(([k, n], i) => {
                            const y = yFor(i, Math.max(1, grupos.length));
                            return <g key={`ng_${k}`}>
                                <rect x={xR} y={y - NH / 2} width={NW} height={NH} rx={11} fill="rgba(20,26,36,.72)" stroke="var(--border)" />
                                <circle cx={xR + 16} cy={y} r={5} fill="#22c55e" />
                                <text x={xR + 30} y={y - 4} fontSize={12.5} fontWeight={700} fill="#e7edf5" className="capitalize">{k}</text>
                                <text x={xR + 30} y={y + 11} fontSize={10} fill="#8b9cb3">{n} espectador{n === 1 ? "" : "es"}</text>
                            </g>;
                        })}
                    </svg>
                )}
                <div className="absolute bottom-0 inset-x-0 px-3 py-1.5 text-[10px] text-muted-foreground bg-gradient-to-t from-[var(--card)] to-transparent">Los espectadores entran por el proxy del panel, así que go2rtc los ve como el servidor: se agrupan por tipo. Saber qué usuario y pantalla pide cada video es la etapa siguiente.</div>
            </div>

            {/* tabla (plegable) */}
            {verTabla && (
                <div className="mx-4 sm:mx-6 mb-4 rounded-2xl border border-border bg-card overflow-hidden shrink-0" style={{ maxHeight: "34vh" }}>
                    <div className="grid grid-cols-[1.8fr_.5fr_.7fr_.9fr_.6fr] gap-2 px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground border-b border-border sticky top-0 bg-card">
                        <div>Origen</div><div>Calidad</div><div>Códec</div><div>Caudal ↓</div><div>Espect.</div>
                    </div>
                    <div className="overflow-auto" style={{ maxHeight: "calc(34vh - 34px)" }}>
                        {activos.length === 0 && <div className="px-3 py-6 text-center text-sm text-muted-foreground">No hay flujos abiertos ahora mismo.</div>}
                        {activos.map((f) => (
                            <div key={f.stream} className="grid grid-cols-[1.8fr_.5fr_.7fr_.9fr_.6fr] gap-2 px-3 py-2 text-xs items-center border-b border-border/50 last:border-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                    {f.clase === "nvr" ? <HardDrive size={13} className="text-sky-400 shrink-0" /> : <Video size={13} className="text-[var(--accion)] shrink-0" />}
                                    <span className="font-semibold truncate">{f.nombre}{f.canal != null ? ` · ch ${f.canal}` : ""}</span>
                                    {!f.origen.conectado && <span className="text-[9px] px-1 rounded bg-amber-500/15 text-amber-500 shrink-0">sin origen</span>}
                                </div>
                                <div><span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded", f.calidad === "hd" ? "bg-[var(--accion)]/15 text-[var(--accion)]" : "bg-muted text-muted-foreground")}>{f.calidad.toUpperCase()}</span></div>
                                <div className="text-muted-foreground">{f.origen.codec || "—"}</div>
                                <div className="tabular-nums">{fmtTasa(tasa.recv.get(f.stream) || 0)}</div>
                                <div className="tabular-nums">{f.espectadores.total}</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
            <style>{`@keyframes cctvPulseDot{0%,100%{opacity:1}50%{opacity:.35}} .cctv-pulsedot{animation:cctvPulseDot 1.4s ease-in-out infinite}`}</style>
        </div>
    );
}
