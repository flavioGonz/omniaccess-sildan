"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { Inbox, ChevronDown, Check, X, CornerUpLeft, UserRound, CarFront, ImageOff, Hand, ShieldCheck, ShieldOff, BellOff } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { useTiempoReal } from "@/lib/tiempo-real";
import { misCasos, pasarGestion, type MiCaso, type ClienteDeCasos } from "@/app/actions/detections";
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
    const [clientes, setClientes] = useState<Record<string, ClienteDeCasos>>({});
    /** Qué pilas están desplegadas (por cliente). Plegada, una pila muestra su caso más nuevo y cuántos hay debajo. */
    const [desplegadas, setDesplegadas] = useState<Set<string>>(() => new Set());
    /** La pila que pidió «todas falsas» y espera el segundo clic. */
    const [porConfirmar, setPorConfirmar] = useState<string | null>(null);
    const traer = useCallback(() => { misCasos().then((r) => { setCasos(r.casos); setClientes(r.clientes || {}); }).catch(() => { }); }, []);
    useTiempoReal("intrusion_armado", traer);
    useTiempoReal("intrusion_silencios", traer);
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

    /** Todas las de una pila, como falsa alarma: una por una, con la misma decisión y bitácora que desde la bandeja. */
    const todasFalsas = async (lista: MiCaso[]) => {
        setPorConfirmar(null); setOcupado("pila");
        for (const c of lista) await fetch("/api/alarmas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: c.clave, atender: true, resultado: "falsa" }) }).catch(() => null);
        setOcupado(null); traer();
    };
    // Por cliente, en el orden en que llegan (lo más nuevo que tomaste, arriba); lo que no es de ningún cliente, junto al final.
    const grupos: { clave: string; id: string | null; casos: MiCaso[] }[] = [];
    for (const c of casos) {
        const clave = c.cliente || "sin";
        let g = grupos.find((x) => x.clave === clave);
        if (!g) { g = { clave, id: c.cliente, casos: [] }; grupos.push(g); }
        g.casos.push(c);
    }
    grupos.sort((x, y) => Number(x.clave === "sin") - Number(y.clave === "sin"));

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
                    {/* Una pila por cliente (11/12, Mauricio: «agrupar tipo stack de cada cliente para no saturar el scroll, y
                        saber si está armado»). Plegada muestra el caso más nuevo y cuántos hay debajo; el encabezado dice
                        cómo está ese cliente ahora. */}
                    <ul className="max-h-[min(60vh,440px)] overflow-y-auto">
                        {grupos.map((g) => {
                            const cl = g.id ? clientes[g.id] : null, abierta = g.casos.length === 1 || desplegadas.has(g.clave), visibles = abierta ? g.casos : g.casos.slice(0, 1), debajo = g.casos.length - 1;
                            return (
                                <li key={g.clave} className="border-b border-border last:border-b-0">
                                    <div className="flex items-center gap-2 px-3 pt-2.5">
                                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: cl?.color || "var(--muted-foreground)" }} />
                                        <span className="min-w-0 truncate text-[12.5px] font-bold">{cl?.nombre || "Sin cliente"}</span>
                                        <span className="text-[11.5px] tabular-nums text-muted-foreground">{g.casos.length}</span>
                                        {cl && (
                                            <span className={cn("ml-auto inline-flex shrink-0 items-center gap-1 text-[11.5px] font-semibold", cl.armado ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")}
                                                title={cl.armado ? "Armado: sus eventos saltan y avisan" : "Desarmado: sus eventos nuevos no saltan ni avisan"}>
                                                {cl.armado ? <ShieldCheck size={13} /> : <ShieldOff size={13} />}{cl.armado ? "Armado" : "Desarmado"}
                                                {cl.silenciado && <span className="ml-1 inline-flex items-center gap-1 text-amber-600 dark:text-amber-400" title="Sus avisos están silenciados"><BellOff size={12} /> no avisa</span>}
                                            </span>
                                        )}
                                    </div>
                                    <div className={cn("relative", !abierta && "pb-2")}>
                                        {/* Las tarjetas que hay debajo, asomando: se ve que es una pila sin abrirla. */}
                                        {!abierta && <><span aria-hidden className="absolute inset-x-5 bottom-0.5 h-2 rounded-b-lg border border-t-0 border-border bg-muted/30" /><span aria-hidden className="absolute inset-x-3.5 bottom-[5px] h-2 rounded-b-lg border border-t-0 border-border bg-muted/50" /></>}
                                        <AnimatePresence initial={false}>
                                            {visibles.map((c) => {
                                                const foto = fotoDe(c.foto); const yo = ocupado === c.clave;
                                                return (
                                                    <motion.div key={c.clave} layout="position" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }} className="relative overflow-hidden bg-card">
                                                        <div className="p-2.5">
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
                                                        </div>
                                                    </motion.div>
                                                );
                                            })}
                                        </AnimatePresence>
                                    </div>
                                    {g.casos.length > 1 && (
                                        <div className="flex items-center gap-1.5 px-2.5 pb-2">
                                            <button type="button" onClick={() => { setPorConfirmar(null); setDesplegadas((s) => { const n = new Set(s); if (n.has(g.clave)) n.delete(g.clave); else n.add(g.clave); return n; }); }} aria-expanded={abierta}
                                                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
                                                <ChevronDown size={13} className={cn("transition-transform duration-200", abierta && "rotate-180")} /> {abierta ? "Plegar" : `Ver ${debajo === 1 ? "el otro" : `los otros ${debajo}`}`}
                                            </button>
                                            <button type="button" disabled={!!ocupado} onClick={() => (porConfirmar === g.clave ? void todasFalsas(g.casos) : setPorConfirmar(g.clave))} onBlur={() => setPorConfirmar((x) => (x === g.clave ? null : x))}
                                                className={cn("ml-auto inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-semibold transition-colors disabled:opacity-50", porConfirmar === g.clave ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                                                <X size={12} /> {porConfirmar === g.clave ? `¿Las ${g.casos.length} son falsas? Confirmar` : `Todas falsas (${g.casos.length})`}
                                            </button>
                                        </div>
                                    )}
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
