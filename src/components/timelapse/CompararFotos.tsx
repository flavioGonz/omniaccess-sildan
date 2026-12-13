"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ChevronsLeftRight, Download, Send, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Button } from "@/components/ui/button";
import { Girando, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { ZONA_SITIO, fechaDelSitio } from "@/lib/timelapse";

/**
 * EL ANTES Y DESPUÉS de una cámara de un timelapse (13/12/2026, de la búsqueda de ideas en otros productos: Mauricio
 * eligió ésta). Dos fotos de la misma cámara, una encima de la otra, con una línea que se arrastra para descubrir
 * una u otra. Cada foto se elige con su deslizador sobre todas las fotos de la cámara. Se puede descargar como una
 * imagen (las dos lado a lado, con sus fechas) y mandarla por Telegram o WhatsApp.
 */
type Foto = { id: string; instante: string };
const cuando = (v: string) => new Date(v).toLocaleString("es-UY", { timeZone: ZONA_SITIO, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const fotoDe = (id: string) => `/api/timelapse/foto?id=${id}&w=1600`;

export function CompararFotos({ timelapse, camaras, camaraInicial, puedeEnviar, alCerrar }: { timelapse: { id: string; nombre: string }; camaras: { id: string; nombre: string }[]; camaraInicial: string; puedeEnviar: boolean; alCerrar: () => void }) {
    const [camara, setCamara] = useState(camaraInicial);
    const [fotos, setFotos] = useState<Foto[] | null>(null);
    const [recortado, setRecortado] = useState(false);
    const [falla, setFalla] = useState<string | null>(null);
    const [a, setA] = useState(0), [b, setB] = useState(0);
    const [corte, setCorte] = useState(0.5);
    const [enviar, setEnviar] = useState(false), [destino, setDestino] = useState(""), [enviando, setEnviando] = useState<string | null>(null);

    useEffect(() => {
        let vivo = true;
        fetch(`/api/timelapse/fotos?timelapse=${encodeURIComponent(timelapse.id)}&camara=${encodeURIComponent(camara)}&desde=2000-01-01&hasta=${fechaDelSitio(Date.now())}`, { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!vivo) return; if (r.ok && j?.ok) { const l: Foto[] = j.fotos; setFotos(l); setRecortado(!!j.recortado); setA(0); setB(Math.max(0, l.length - 1)); } else setFalla(j?.error || `El servidor respondió ${r.status}`); })
            .catch(() => { if (vivo) setFalla("sin respuesta del servidor"); });
        return () => { vivo = false; };
    }, [timelapse.id, camara]);
    useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [alCerrar]);

    const fa = fotos?.[a], fb = fotos?.[b];
    const caja = useRef<HTMLDivElement>(null), arrastrando = useRef(false);
    const mover = (e: React.PointerEvent) => { const r = caja.current!.getBoundingClientRect(); setCorte(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))); };
    const dias = useMemo(() => (fa && fb ? Math.round(Math.abs(Date.parse(fb.instante) - Date.parse(fa.instante)) / 86_400_000) : 0), [fa, fb]);

    const mandar = async (canal: "telegram" | "whatsapp") => {
        if (!fa || !fb) return;
        setEnviando(canal);
        try {
            const r = await fetch("/api/timelapse/comparar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ a: fa.id, b: fb.id, canal, destino: canal === "whatsapp" ? destino.trim() : "" }) });
            const j = await r.json().catch(() => null);
            if (r.ok && j?.ok) { toast.success(`Enviado por ${canal === "telegram" ? "Telegram" : "WhatsApp"}`); setEnviar(false); } else toast.error(j?.error || "No se pudo enviar");
        } catch { toast.error("No se pudo enviar: sin respuesta del servidor"); }
        setEnviando(null);
    };
    const campo = "h-9 rounded-[8px] border border-border bg-background px-2.5 text-[13px] outline-none focus-visible:border-[var(--accion)]";

    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="fixed inset-0 z-[2900] flex flex-col bg-background" role="dialog" aria-label="Antes y después">
            <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
                <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-muted"><ChevronsLeftRight size={16} /></span>
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-bold leading-tight">Antes y después</h2>
                    <p className="truncate text-[12px] text-muted-foreground">{timelapse.nombre}{fa && fb ? ` · ${dias} ${dias === 1 ? "día" : "días"} entre una foto y la otra` : ""}</p>
                </div>
                {camaras.length > 1 && <select value={camara} onChange={(e) => { setFotos(null); setFalla(null); setCamara(e.target.value); }} aria-label="Cámara" className={cn(campo, "max-w-[240px]")}>{camaras.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>}
                {fa && fb && <Button variant="outline" size="sm" asChild><a href={`/api/timelapse/comparar?a=${fa.id}&b=${fb.id}&descargar=1`}><Download /> Descargar imagen</a></Button>}
                {fa && fb && puedeEnviar && (
                    <div className="relative">
                        <Button variant="outline" size="sm" onClick={() => setEnviar((v) => !v)} aria-expanded={enviar}><Send /> Enviar</Button>
                        {enviar && (
                            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }} className="absolute right-0 top-11 z-10 w-[310px] space-y-3 rounded-[14px] border border-border bg-card p-4 shadow-xl">
                                <div>
                                    <p className="text-[13px] font-bold">Telegram</p>
                                    <p className="text-[11.5px] text-muted-foreground">Va al grupo configurado en la instalación.</p>
                                    <Button size="sm" variant="outline" className="mt-2 w-full" disabled={!!enviando} onClick={() => mandar("telegram")}>{enviando === "telegram" ? <Girando size={14} /> : <Send />} Enviar al grupo</Button>
                                </div>
                                <div className="border-t border-border pt-3">
                                    <p className="text-[13px] font-bold">WhatsApp</p>
                                    <p className="text-[11.5px] text-muted-foreground">A un número o a un grupo.</p>
                                    <div className="mt-2 flex gap-2">
                                        <input value={destino} onChange={(e) => setDestino(e.target.value)} placeholder="099 123 456" aria-label="Número o grupo de WhatsApp" className={cn(campo, "min-w-0 flex-1")} />
                                        <Button size="sm" variant="outline" className="h-9" disabled={!!enviando || destino.trim().length < 6} onClick={() => mandar("whatsapp")}>{enviando === "whatsapp" ? <Girando size={14} /> : <Send />}</Button>
                                    </div>
                                </div>
                            </motion.div>
                        )}
                    </div>
                )}
                <Button variant="ghost" size="sm" onClick={alCerrar}><X /> Cerrar</Button>
            </header>

            <div className="relative grid min-h-0 flex-1 place-items-center bg-muted/30 p-5">
                {falla ? <p className="text-[13px] text-muted-foreground">No se pudieron traer las fotos: {falla}.</p>
                    : fotos === null ? <div className="relative grid h-full w-full place-items-center overflow-hidden rounded-[14px] bg-muted/50 esqueleto-brillo"><IsotipoAnimado size={40} titulo="Trayendo las fotos" /></div>
                    : !fa || !fb || fotos.length < 2 ? <p className="text-[13px] text-muted-foreground">Esta cámara todavía no tiene dos fotos para comparar.</p> : (
                        <div ref={caja} className="relative aspect-video max-h-full w-full max-w-[min(100%,calc((100vh-260px)*16/9))] cursor-ew-resize touch-none select-none overflow-hidden rounded-[12px] bg-[#0b0b0f] shadow-[0_18px_60px_-20px_rgba(0,0,0,.45)]"
                            onPointerDown={(e) => { arrastrando.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); mover(e); }} onPointerMove={(e) => { if (arrastrando.current) mover(e); }} onPointerUp={() => { arrastrando.current = false; }} onPointerCancel={() => { arrastrando.current = false; }}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={fotoDe(fb.id)} alt="Después" draggable={false} className="absolute inset-0 h-full w-full object-fill" />
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={fotoDe(fa.id)} alt="Antes" draggable={false} className="absolute inset-0 h-full w-full object-fill" style={{ clipPath: `inset(0 ${(1 - corte) * 100}% 0 0)` }} />
                            <span className="pointer-events-none absolute inset-x-0 top-0 h-[22%] bg-gradient-to-b from-black/55 to-transparent" />
                            <div className="pointer-events-none absolute left-[3%] top-[4%] text-white [text-shadow:0_1px_8px_rgba(0,0,0,.7)]"><p className="text-[13px] font-bold tracking-[0.2em]">ANTES</p><p className="text-[12px] opacity-85">{cuando(fa.instante)}</p></div>
                            <div className="pointer-events-none absolute right-[3%] top-[4%] text-right text-white [text-shadow:0_1px_8px_rgba(0,0,0,.7)]"><p className="text-[13px] font-bold tracking-[0.2em]">DESPUÉS</p><p className="text-[12px] opacity-85">{cuando(fb.instante)}</p></div>
                            <span className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_12px_rgba(0,0,0,.6)]" style={{ left: `${corte * 100}%` }} />
                            <span className="pointer-events-none absolute top-1/2 grid h-10 w-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-neutral-900 shadow-lg" style={{ left: `${corte * 100}%` }}><ChevronsLeftRight size={18} /></span>
                        </div>
                    )}
            </div>

            {fotos && fotos.length >= 2 && fa && fb && (
                <div className="grid shrink-0 gap-x-8 gap-y-2 border-t border-border px-5 py-3.5 md:grid-cols-2">
                    {([["Antes", a, setA, fa], ["Después", b, setB, fb]] as const).map(([rotulo, v, poner, f]) => (
                        <label key={rotulo} className="block">
                            <span className="flex items-baseline justify-between text-[12.5px]"><span className="font-bold">{rotulo}</span><span className="tabular-nums text-muted-foreground">{cuando(f.instante)}</span></span>
                            <input type="range" min={0} max={fotos.length - 1} value={v} onChange={(e) => poner(Number(e.target.value))} aria-label={`Foto de ${rotulo.toLowerCase()}`} className="mt-1.5 h-1.5 w-full cursor-pointer accent-[var(--accion)]" />
                        </label>
                    ))}
                    {recortado && <p className="text-[11.5px] text-[var(--aviso-texto)] md:col-span-2">Esta cámara tiene más fotos de las que se cargan acá: se ven las primeras {fotos.length.toLocaleString("es-UY")}.</p>}
                </div>
            )}
        </motion.div>
    );
}
