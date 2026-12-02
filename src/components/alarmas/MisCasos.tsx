"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { Inbox, ChevronDown, Check, X, CornerUpLeft, UserRound, CarFront, ImageOff, Hand } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { useTiempoReal } from "@/lib/tiempo-real";
import { misCasos, pasarGestion, type MiCaso } from "@/app/actions/detections";
import { getImagePath } from "@/lib/image-path";
import { conAncho } from "@/lib/ancho-foto";

/**
 * Mis casos: la bandeja personal del operador, flotando abajo a la derecha en todo el panel (1/12,
 * Mauricio: «una bandeja flotante de cada usuario, tipo inbox, que contiene los casos tomados»).
 *
 * «Tomar» un caso lo deja a tu nombre; acá queda a la vista hasta que lo resolvés o lo soltás, así
 * no se pierde al cambiar de pantalla. Cerrada es una pastilla con la cuenta; abierta, la lista con
 * cuánto hace que lo tenés. Resolver va por /api/alarmas (la misma decisión y bitácora que la
 * bandeja de eventos); soltar lo deja libre para un compañero.
 */
const fotoDe = (f: string | null) => (!f ? null : f.startsWith("/api/") ? conAncho(f, 200) : conAncho(getImagePath(f), 200));
function hace(desde: string | null, ahora: number) {
    if (!desde) return "";
    const s = Math.max(0, Math.floor((ahora - new Date(desde).getTime()) / 1000));
    return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

export function MisCasos() {
    const router = useRouter();
    const [casos, setCasos] = useState<MiCaso[]>([]);
    const [abierto, setAbierto] = useState(false);
    const [ocupado, setOcupado] = useState<string | null>(null);
    const [ahora, setAhora] = useState(() => Date.now());
    const traer = useCallback(() => { misCasos().then((r) => setCasos(r.casos)).catch(() => { }); }, []);
    useEffect(() => { traer(); const iv = setInterval(traer, 30_000); const al = () => traer(); window.addEventListener("oa-mis-casos", al); return () => { clearInterval(iv); window.removeEventListener("oa-mis-casos", al); }; }, [traer]);
    useTiempoReal("alarma_gestion", traer);
    useTiempoReal("alarma_atendida", traer);
    useEffect(() => { if (!abierto) return; const iv = setInterval(() => setAhora(Date.now()), 1000); return () => clearInterval(iv); }, [abierto]);
    /*
     * No tapar lo que se abre (1/12, Mauricio: quedaba encima del cajón de compartir, sobre el botón
     * de enviar). Los cajones del panel no comparten una sola capa, así que no alcanza con bajar la
     * de ésta: se mira si algún diálogo abierto ocupa esta esquina y, si es así, la bandeja se aparta.
     */
    const [tapa, setTapa] = useState(false);
    /*
     * Se arrastra a donde no moleste (2/12, Mauricio). `pos` es la esquina superior izquierda de la
     * pastilla en píxeles; null = abajo a la derecha, como siempre. Se recuerda en este navegador.
     * El panel se abre hacia el lado donde hay lugar.
     */
    const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
    const posRef = useRef<{ x: number; y: number } | null>(null);
    const pastilla = useRef<HTMLButtonElement>(null);
    const arrastre = useRef<{ dx: number; dy: number; x0: number; y0: number; movio: boolean } | null>(null);
    const ajustar = (x: number, y: number) => {
        const w = pastilla.current?.offsetWidth || 150, h = pastilla.current?.offsetHeight || 44;
        return { x: Math.min(Math.max(8, x), window.innerWidth - w - 8), y: Math.min(Math.max(8, y), window.innerHeight - h - 8) };
    };
    useEffect(() => {
        try { const j = JSON.parse(localStorage.getItem("oa-miscasos-pos") || "null"); if (j && Number.isFinite(j.x) && Number.isFinite(j.y)) { const a = ajustar(j.x, j.y); posRef.current = a; setPos(a); } } catch { }
        const alAchicar = () => { if (posRef.current) { const a = ajustar(posRef.current.x, posRef.current.y); posRef.current = a; setPos(a); } };
        window.addEventListener("resize", alAchicar);
        return () => window.removeEventListener("resize", alAchicar);
    }, []);
    const alBajar = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (e.button !== 0) return;
        const r = e.currentTarget.getBoundingClientRect();
        arrastre.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, movio: false };
        e.currentTarget.setPointerCapture(e.pointerId);
    };
    const alMover = (e: React.PointerEvent<HTMLButtonElement>) => {
        const a = arrastre.current; if (!a) return;
        if (!a.movio && Math.hypot(e.clientX - a.x0, e.clientY - a.y0) < 6) return;      // un clic con pulso no es un arrastre
        a.movio = true;
        const n = ajustar(e.clientX - a.dx, e.clientY - a.dy); posRef.current = n; setPos(n);
    };
    const alSoltar = (e: React.PointerEvent<HTMLButtonElement>) => {
        const a = arrastre.current; if (!a) return;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { }
        if (a.movio && posRef.current) { try { localStorage.setItem("oa-miscasos-pos", JSON.stringify(posRef.current)); } catch { } }
        // El clic que sigue a un arrastre no abre ni cierra el panel.
        setTimeout(() => { arrastre.current = null; }, 0);
    };
    const volverAlRincon = () => { posRef.current = null; setPos(null); try { localStorage.removeItem("oa-miscasos-pos"); } catch { } };
    useEffect(() => {
        let cuadro = 0;
        const mirar = () => {
            cuadro = 0;
            // Dónde está la pastilla: en su esquina de siempre, o donde la hayan arrastrado.
            const p = posRef.current;
            const x = p ? p.x + 70 : window.innerWidth - 90, y = p ? p.y + 22 : window.innerHeight - 40;
            let hay = false;
            for (const el of Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))) {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0 && r.left <= x && r.right >= x && r.top <= y && r.bottom >= y) { hay = true; break; }
            }
            setTapa(hay);
        };
        const pedir = () => { if (!cuadro) cuadro = requestAnimationFrame(mirar); };
        const ob = new MutationObserver(pedir);
        ob.observe(document.body, { childList: true, subtree: true });
        window.addEventListener("resize", pedir);
        pedir();
        return () => { ob.disconnect(); window.removeEventListener("resize", pedir); if (cuadro) cancelAnimationFrame(cuadro); };
    }, []);

    const resolver = async (c: MiCaso, resultado: "real" | "falsa") => {
        setOcupado(c.clave);
        await fetch("/api/alarmas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: c.clave, atender: true, resultado }) }).catch(() => null);
        setOcupado(null); traer();
    };
    const soltar = async (c: MiCaso) => { setOcupado(c.clave); await pasarGestion(c.clave, null, c.deviceId).catch(() => null); setOcupado(null); traer(); };

    if (!casos.length || tapa) return null;
    const pw = pastilla.current?.offsetWidth || 150, ph = pastilla.current?.offsetHeight || 44;
    const aLaIzquierda = !!pos && pos.x + pw / 2 < (typeof window === "undefined" ? 0 : window.innerWidth) / 2;
    const arriba = !!pos && pos.y + ph / 2 < (typeof window === "undefined" ? 0 : window.innerHeight) / 2;
    const lugar: React.CSSProperties = !pos ? { right: 16, bottom: 16 } : {
        ...(aLaIzquierda ? { left: pos.x } : { right: window.innerWidth - pos.x - pw }),
        ...(arriba ? { top: pos.y } : { bottom: window.innerHeight - pos.y - ph }),
    };
    return (
        <div style={lugar} className={cn("fixed z-[60] flex gap-2", arriba ? "flex-col-reverse" : "flex-col", aLaIzquierda ? "items-start" : "items-end")}>
            {abierto && (
                <section aria-label="Mis casos" className="w-[360px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[14px] border border-border bg-card shadow-[0_18px_50px_rgba(0,0,0,0.28)]">
                    <header className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
                        <Hand size={15} className="text-[var(--accion)]" />
                        <h2 className="text-[13px] font-bold">Mis casos</h2>
                        <span className="text-[11.5px] tabular-nums text-muted-foreground">{casos.length} {casos.length === 1 ? "tomado" : "tomados"}</span>
                        <button type="button" onClick={() => setAbierto(false)} aria-label="Plegar" className="ml-auto grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><ChevronDown size={15} /></button>
                    </header>
                    <ul className="max-h-[min(60vh,440px)] divide-y divide-border overflow-y-auto">
                        {casos.map((c) => {
                            const foto = fotoDe(c.foto); const yo = ocupado === c.clave;
                            return (
                                <li key={c.clave} className="p-2.5">
                                    <button type="button" onClick={() => router.push("/admin/bandeja")} className="flex w-full items-center gap-2.5 text-left" title="Ir a la bandeja de eventos">
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        {foto ? <img src={foto} alt="" className="h-[46px] w-[82px] shrink-0 rounded-md bg-black object-cover" /> : <span className="grid h-[46px] w-[82px] shrink-0 place-items-center rounded-md bg-muted text-muted-foreground/50"><ImageOff size={14} /></span>}
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight"><span className="truncate">{c.titulo}</span>{c.clase === "human" ? <UserRound size={12} className="shrink-0 text-muted-foreground" /> : c.clase === "vehicle" ? <CarFront size={12} className="shrink-0 text-muted-foreground" /> : null}</span>
                                            <span className="block truncate text-[12px] text-foreground/80">{c.camara || "Sin cámara"}</span>
                                            <span className="block text-[11px] tabular-nums text-muted-foreground">Lo tenés hace {hace(c.desde, ahora)}</span>
                                        </span>
                                    </button>
                                    <div className="mt-2 flex items-center gap-1.5">
                                        <button type="button" disabled={yo} onClick={() => void resolver(c, "falsa")} className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md border border-border text-[11.5px] font-semibold hover:bg-muted disabled:opacity-50"><X size={12} /> Falsa</button>
                                        <button type="button" disabled={yo} onClick={() => void resolver(c, "real")} className="pleno-mal inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md text-[11.5px] font-semibold hover:brightness-110 disabled:opacity-50">{yo ? <Loader2 size={12} /> : <Check size={12} />} Real</button>
                                        <button type="button" disabled={yo} onClick={() => void soltar(c)} title="Dejarlo libre para que lo tome un compañero" className="inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-[11.5px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"><CornerUpLeft size={12} /> Soltar</button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            )}
            <button ref={pastilla} type="button" aria-expanded={abierto}
                onClick={() => { if (arrastre.current?.movio) return; setAbierto((v) => !v); }}
                onPointerDown={alBajar} onPointerMove={alMover} onPointerUp={alSoltar} onPointerCancel={alSoltar}
                onDoubleClick={volverAlRincon}
                title="Arrastrá para moverla · doble clic la devuelve a su rincón"
                className={cn("touch-none select-none cursor-grab active:cursor-grabbing inline-flex h-11 items-center gap-2 rounded-full border border-border bg-card pl-3.5 pr-4 text-[13px] font-semibold shadow-[0_10px_30px_rgba(0,0,0,0.22)] hover:bg-muted", abierto && "bg-muted")}>
                <Inbox size={16} className="text-[var(--accion)]" /> Mis casos
                <span className="pleno-mal grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold tabular-nums">{casos.length}</span>
            </button>
        </div>
    );
}
