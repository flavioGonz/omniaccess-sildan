"use client";

/**
 * CCTV Flow (6/12, idea de Nico): topología de los flujos de video, tipo UniFi.
 * Orígenes (cámaras / canales de NVR) → go2rtc (servidor) → espectadores (pantallas).
 * El grosor de cada línea va con el CAUDAL real, calculado por diferencia de bytes entre
 * refrescos (go2rtc da bytes acumulados, no una tasa). Dato de /api/cctv-flow.
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Radio, Video, HardDrive, RefreshCw, AlertTriangle } from "lucide-react";

type Flujo = {
    stream: string; deviceId: string | null; canal: number | null; clase: "camara" | "nvr" | "otro";
    nombre: string; calidad: "hd" | "sd";
    origen: { conectado: boolean; esquema: string | null; codec: string | null; bytesRecv: number };
    espectadores: { total: number; bytesSend: number; porClase: Record<string, number> };
};
type Resp = { ok: boolean; go2rtc: boolean; ts: number; error?: string; totales?: { activos: number; espectadores: number; bytesRecv: number; bytesSend: number; configurados: number }; flujos?: Flujo[] };

const fmtTasa = (bps: number) => bps <= 0 ? "—" : bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : bps >= 1e3 ? `${Math.round(bps / 1e3)} kbps` : `${Math.round(bps)} bps`;

export default function CctvFlow() {
    const [data, setData] = useState<Resp | null>(null);
    const [cargando, setCargando] = useState(true);
    // Para el caudal: bytes y hora del refresco anterior, por stream.
    const prev = useRef<{ ts: number; recv: Map<string, number>; send: Map<string, number> } | null>(null);
    const [tasa, setTasa] = useState<{ recv: Map<string, number>; send: Map<string, number>; totRecv: number; totSend: number }>({ recv: new Map(), send: new Map(), totRecv: 0, totSend: 0 });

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
                    const sendAbs = new Map(j.flujos.map((f) => [f.stream, f.espectadores.bytesSend] as const));
                    const p = prev.current;
                    const recv = new Map<string, number>(), send = new Map<string, number>();
                    let totRecv = 0, totSend = 0;
                    if (p) {
                        const dt = (j.ts - p.ts) / 1000;
                        if (dt > 0.3) {
                            for (const [k, v] of recvAbs) { const d = v - (p.recv.get(k) ?? v); const bps = d > 0 ? (d * 8) / dt : 0; recv.set(k, bps); totRecv += bps; }
                            for (const [k, v] of sendAbs) { const d = v - (p.send.get(k) ?? v); const bps = d > 0 ? (d * 8) / dt : 0; send.set(k, bps); totSend += bps; }
                        }
                    }
                    prev.current = { ts: j.ts, recv: recvAbs, send: sendAbs };
                    setTasa({ recv, send, totRecv, totSend });
                }
            } catch { /* se reintenta en el próximo tick */ }
            finally { if (vivo) setCargando(false); }
        };
        tirar();
        const id = setInterval(tirar, 4000);
        return () => { vivo = false; clearInterval(id); };
    }, []);

    const flujos = data?.flujos || [];
    const activos = flujos.filter((f) => f.espectadores.total > 0 || tasa.recv.get(f.stream));
    // Para la topología: los de mayor caudal de entrada (cap 10 para que se lea).
    const top = [...flujos].sort((a, b) => (tasa.recv.get(b.stream) || b.origen.bytesRecv) - (tasa.recv.get(a.stream) || a.origen.bytesRecv)).slice(0, 10);
    // Espectadores agrupados por clase (go2rtc no sabe la persona: entran por el proxy del panel).
    const porClase: Record<string, number> = {};
    for (const f of flujos) for (const [k, n] of Object.entries(f.espectadores.porClase)) porClase[k] = (porClase[k] || 0) + n;
    const grupos = Object.entries(porClase).filter(([, n]) => n > 0);

    if (!data && cargando) return <div className="h-full grid place-items-center text-muted-foreground text-sm"><RefreshCw className="animate-spin mr-2" size={16} /> Cargando flujos…</div>;
    if (data && !data.go2rtc) return (
        <div className="h-full grid place-items-center p-6 text-center">
            <div className="max-w-sm"><AlertTriangle className="mx-auto mb-2 text-amber-500" size={22} /><h2 className="font-bold mb-1">No se pudo leer go2rtc</h2><p className="text-sm text-muted-foreground">No respondió el servidor de video (go2rtc). {data.error}</p></div>
        </div>
    );

    // Geometría de la topología (coordenadas fijas, sin medir el DOM → robusto).
    const W = 1000, H = Math.max(360, 120 + Math.max(top.length, grupos.length, 1) * 46);
    const yCol = (i: number, n: number) => 70 + (n <= 1 ? (H - 120) / 2 : (i * (H - 120)) / (n - 1));
    const grosor = (bps: number, max: number) => 1 + (max > 0 ? Math.sqrt(bps / max) * 7 : 0);
    const maxRecv = Math.max(1, ...top.map((f) => tasa.recv.get(f.stream) || 0));
    const hubX = 500, hubY = H / 2;

    return (
        <div className="h-full w-full overflow-auto bg-background">
            <div className="max-w-[1100px] mx-auto p-4 sm:p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                    <div>
                        <h1 className="text-lg font-bold flex items-center gap-2"><Radio size={18} className="text-[var(--accion)]" /> CCTV Flow</h1>
                        <p className="text-xs text-muted-foreground mt-0.5">Flujos de video en vivo: de dónde salen, por dónde pasan y quién los mira.</p>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{cargando ? <RefreshCw className="animate-spin" size={13} /> : <span className="w-2 h-2 rounded-full bg-emerald-500" />} en vivo</div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-5">
                    {[
                        { l: "Flujos activos", v: String(data?.totales?.activos ?? 0) },
                        { l: "Espectadores", v: String(data?.totales?.espectadores ?? 0) },
                        { l: "Caudal ↓ (ingreso)", v: fmtTasa(tasa.totRecv) },
                        { l: "Caudal ↑ (salida)", v: fmtTasa(tasa.totSend) },
                    ].map((c) => (
                        <div key={c.l} className="rounded-xl border border-border bg-card px-3 py-2.5">
                            <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{c.l}</div>
                            <div className="text-lg font-bold tabular-nums mt-0.5">{c.v}</div>
                        </div>
                    ))}
                </div>

                {/* Topología */}
                <div className="rounded-2xl border border-border bg-card p-3 mb-5">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground mb-1 px-1">Topología — orígenes → go2rtc → espectadores</div>
                    {top.length === 0 ? (
                        <div className="py-10 text-center text-sm text-muted-foreground">No hay flujos abiertos ahora mismo.</div>
                    ) : (
                        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: H * 0.62 }}>
                            {/* líneas origen → hub */}
                            {top.map((f, i) => {
                                const y = yCol(i, top.length); const bps = tasa.recv.get(f.stream) || 0;
                                return <line key={`lr_${f.stream}`} x1={236} y1={y} x2={hubX - 54} y2={hubY} stroke="var(--accion)" strokeWidth={grosor(bps, maxRecv)} strokeOpacity={bps > 0 ? 0.55 : 0.18} strokeLinecap="round" className={bps > 0 ? "cctv-dash" : undefined} />;
                            })}
                            {/* líneas hub → grupos de espectadores */}
                            {grupos.map(([k], i) => {
                                const y = yCol(i, grupos.length);
                                return <line key={`ls_${k}`} x1={hubX + 54} y1={hubY} x2={764} y2={y} stroke="#22c55e" strokeWidth={2.5} strokeOpacity={0.5} strokeLinecap="round" className="cctv-dash" />;
                            })}
                            {/* nodos origen */}
                            {top.map((f, i) => {
                                const y = yCol(i, top.length); const bps = tasa.recv.get(f.stream) || 0;
                                return <g key={`nr_${f.stream}`}>
                                    <rect x={16} y={y - 17} width={220} height={34} rx={9} fill="var(--card)" stroke="var(--border)" />
                                    <text x={30} y={y - 3} fontSize={12} fontWeight={700} fill="currentColor">{(f.nombre || f.stream).slice(0, 24)}</text>
                                    <text x={30} y={y + 11} fontSize={10} fill="#8b9cb3">{f.calidad.toUpperCase()} · {f.origen.codec || "—"} · {fmtTasa(bps)}</text>
                                </g>;
                            })}
                            {/* hub go2rtc */}
                            <g>
                                <rect x={hubX - 54} y={hubY - 30} width={108} height={60} rx={14} fill="var(--accion)" fillOpacity={0.12} stroke="var(--accion)" />
                                <text x={hubX} y={hubY - 4} fontSize={13} fontWeight={800} fill="var(--accion)" textAnchor="middle">go2rtc</text>
                                <text x={hubX} y={hubY + 13} fontSize={10} fill="#8b9cb3" textAnchor="middle">servidor</text>
                            </g>
                            {/* nodos espectadores */}
                            {grupos.map(([k, n], i) => {
                                const y = yCol(i, grupos.length);
                                return <g key={`ng_${k}`}>
                                    <rect x={764} y={y - 17} width={220} height={34} rx={9} fill="var(--card)" stroke="var(--border)" />
                                    <text x={778} y={y - 3} fontSize={12} fontWeight={700} fill="currentColor" className="capitalize">{k}</text>
                                    <text x={778} y={y + 11} fontSize={10} fill="#8b9cb3">{n} espectador{n === 1 ? "" : "es"}</text>
                                </g>;
                            })}
                        </svg>
                    )}
                    <p className="text-[10.5px] text-muted-foreground px-1 mt-1">Los espectadores entran por el proxy del panel, así que go2rtc los ve como el servidor: se agrupan por tipo. Saber qué usuario y pantalla pide cada video es la etapa siguiente (que el panel lo anote al entregarlo).</p>
                </div>

                {/* Tabla de flujos */}
                <div className="rounded-2xl border border-border bg-card overflow-hidden">
                    <div className="grid grid-cols-[1.6fr_.5fr_.7fr_.8fr_.6fr_.8fr] gap-2 px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground border-b border-border">
                        <div>Origen</div><div>Calidad</div><div>Códec</div><div>Caudal ↓</div><div>Espect.</div><div>Caudal ↑</div>
                    </div>
                    {activos.length === 0 && <div className="px-3 py-6 text-center text-sm text-muted-foreground">No hay flujos abiertos ahora mismo.</div>}
                    {activos.map((f) => (
                        <div key={f.stream} className="grid grid-cols-[1.6fr_.5fr_.7fr_.8fr_.6fr_.8fr] gap-2 px-3 py-2 text-xs items-center border-b border-border/50 last:border-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                                {f.clase === "nvr" ? <HardDrive size={13} className="text-sky-400 shrink-0" /> : <Video size={13} className="text-[var(--accion)] shrink-0" />}
                                <span className="font-semibold truncate">{f.nombre}{f.canal != null ? ` · ch ${f.canal}` : ""}</span>
                                {!f.origen.conectado && <span className="text-[9px] px-1 rounded bg-amber-500/15 text-amber-500 shrink-0">sin origen</span>}
                            </div>
                            <div><span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded", f.calidad === "hd" ? "bg-[var(--accion)]/15 text-[var(--accion)]" : "bg-muted text-muted-foreground")}>{f.calidad.toUpperCase()}</span></div>
                            <div className="text-muted-foreground">{f.origen.codec || "—"}</div>
                            <div className="tabular-nums">{fmtTasa(tasa.recv.get(f.stream) || 0)}</div>
                            <div className="tabular-nums">{f.espectadores.total}</div>
                            <div className="tabular-nums">{fmtTasa(tasa.send.get(f.stream) || 0)}</div>
                        </div>
                    ))}
                </div>
            </div>
            <style>{`@keyframes cctvDash{to{stroke-dashoffset:-16}} .cctv-dash{stroke-dasharray:3 6;animation:cctvDash .8s linear infinite}`}</style>
        </div>
    );
}
