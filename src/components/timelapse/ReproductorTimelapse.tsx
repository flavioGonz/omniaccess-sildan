"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Download, Maximize, Minimize, Pause, Pencil, Play, Send, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Girando, IsotipoAnimado } from "@/components/brand/CargaOmni";

/**
 * El reproductor de un video de timelapse (13/12/2026, Mauricio: «mirá esa ventana del video… debe ser premium»,
 * y después «mejorá el reproductor… enviar por Telegram o WhatsApp directamente»). Dice qué se está mirando
 * (título, cámaras, días, tamaño, duración y peso) y tiene sus propios controles: reproducir, la barra de avance,
 * volumen, velocidad y pantalla completa. Se puede descargar, mandar por Telegram o WhatsApp y volver al editor
 * con lo mismo que se eligió. El video empieza por su apertura y termina en su cierre: son parte del archivo.
 * Teclas: espacio, ← → (5 s), M silencio, F pantalla completa, Esc cierra.
 */
export type VideoListo = { id: string; titulo: string; camara: string; cuando: string; ancho: number | null; alto: number | null; segundos: number | null; bytes: number | null; fotos: number | null };
const VELOCIDADES = [0.5, 1, 2];
const peso = (b: number | null) => (!b ? "" : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const reloj = (s: number) => { const t = Math.max(0, Math.floor(s || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };

export function ReproductorTimelapse({ video, alCerrar, alEditar, puedeEnviar }: { video: VideoListo; alCerrar: () => void; alEditar?: () => void; puedeEnviar?: boolean }) {
    const ref = useRef<HTMLVideoElement>(null), marco = useRef<HTMLDivElement>(null);
    const [listo, setListo] = useState(false);
    const [falla, setFalla] = useState(false);
    const [andando, setAndando] = useState(false);
    const [t, setT] = useState(0);
    const [largo, setLargo] = useState(video.segundos || 0);
    const [vel, setVel] = useState(1);
    const [vol, setVol] = useState(1);
    const [mudo, setMudo] = useState(false);
    const [completa, setCompleta] = useState(false);
    const [enviar, setEnviar] = useState(false);
    const [destino, setDestino] = useState("");
    const [enviando, setEnviando] = useState<string | null>(null);

    const alternar = useCallback(() => { const v = ref.current; if (!v) return; if (v.paused) void v.play().catch(() => { }); else v.pause(); }, []);
    const saltar = useCallback((d: number) => { const v = ref.current; if (v) v.currentTime = Math.min(v.duration || 0, Math.max(0, v.currentTime + d)); }, []);
    const pantalla = useCallback(() => { if (document.fullscreenElement) void document.exitFullscreen(); else void marco.current?.requestFullscreen?.().catch(() => { }); }, []);
    useEffect(() => { const f = () => setCompleta(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
    useEffect(() => {
        const k = (e: KeyboardEvent) => {
            if (e.target instanceof HTMLInputElement) return;
            if (e.key === "Escape" && !document.fullscreenElement) alCerrar();
            else if (e.key === " ") { e.preventDefault(); alternar(); }
            else if (e.key === "ArrowLeft") saltar(-5); else if (e.key === "ArrowRight") saltar(5);
            else if (e.key.toLowerCase() === "m") setMudo((v) => !v); else if (e.key.toLowerCase() === "f") pantalla();
        };
        window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
    }, [alCerrar, alternar, saltar, pantalla]);
    useEffect(() => { const v = ref.current; if (v) { v.playbackRate = vel; v.volume = vol; v.muted = mudo; } }, [vel, vol, mudo, listo]);

    const mandar = async (canal: "telegram" | "whatsapp") => {
        setEnviando(canal);
        try {
            const r = await fetch("/api/timelapse/video/enviar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: video.id, canal, destino: canal === "whatsapp" ? destino.trim() : "" }) });
            const j = await r.json().catch(() => null);
            if (r.ok && j?.ok) { toast.success(`Enviado por ${canal === "telegram" ? "Telegram" : "WhatsApp"}${j.liviano ? ` (una copia más liviana, ${peso(j.bytes)})` : ""}`); setEnviar(false); }
            else toast.error(j?.error || "No se pudo enviar");
        } catch { toast.error("No se pudo enviar: sin respuesta del servidor"); }
        setEnviando(null);
    };

    const datos = [video.camara, video.cuando, video.ancho && video.alto ? `${video.ancho} × ${video.alto}` : "", video.fotos ? `${video.fotos.toLocaleString("es-UY")} fotos` : "", peso(video.bytes)].filter(Boolean);
    const boton = "inline-flex h-9 items-center gap-1.5 rounded-[9px] px-3 text-[12.5px] font-semibold text-white/85 transition-colors hover:bg-white/10 hover:text-white";
    const icono = "grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white";
    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} className="fixed inset-0 z-[3000] flex flex-col bg-[#07070a]/95 backdrop-blur-xl" role="dialog" aria-label={`Video: ${video.titulo}`}>
            <motion.header initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.3, delay: 0.05, ease: [0.22, 1, 0.36, 1] }} className="relative z-10 flex shrink-0 items-center gap-2 px-6 py-4">
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[17px] font-bold leading-tight text-white">{video.titulo}</h2>
                    <p className="truncate text-[12.5px] text-white/55 tabular-nums">{datos.join("  ·  ")}</p>
                </div>
                {alEditar && <button type="button" onClick={alEditar} className={boton}><Pencil size={14} /> Editar y rearmar</button>}
                {puedeEnviar && (
                    <div className="relative">
                        <button type="button" onClick={() => setEnviar((v) => !v)} aria-expanded={enviar} className={cn(boton, enviar && "bg-white/10 text-white")}><Send size={14} /> Enviar</button>
                        <AnimatePresence>
                            {enviar && (
                                <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                                    className="absolute right-0 top-11 w-[320px] space-y-3 rounded-[14px] border border-white/10 bg-[#14141a] p-4 text-white shadow-2xl">
                                    <div>
                                        <p className="text-[13px] font-bold">Telegram</p>
                                        <p className="text-[11.5px] leading-snug text-white/55">Va al grupo configurado en la instalación.</p>
                                        <button type="button" disabled={!!enviando} onClick={() => mandar("telegram")} className="mt-2 inline-flex h-9 w-full items-center justify-center gap-2 rounded-[9px] bg-white/10 text-[12.5px] font-semibold transition-colors hover:bg-white/20 disabled:opacity-50">{enviando === "telegram" ? <Girando size={14} /> : <Send size={13} />} Enviar al grupo</button>
                                    </div>
                                    <div className="border-t border-white/10 pt-3">
                                        <p className="text-[13px] font-bold">WhatsApp</p>
                                        <p className="text-[11.5px] leading-snug text-white/55">A un número (con o sin 598) o a un grupo. Sale desde el WhatsApp de la instalación.</p>
                                        <div className="mt-2 flex gap-2">
                                            <input value={destino} onChange={(e) => setDestino(e.target.value)} placeholder="099 123 456" aria-label="Número o grupo de WhatsApp" className="h-9 min-w-0 flex-1 rounded-[9px] border border-white/15 bg-transparent px-2.5 text-[13px] outline-none placeholder:text-white/30 focus-visible:border-white/50" />
                                            <button type="button" disabled={!!enviando || destino.trim().length < 6} onClick={() => mandar("whatsapp")} className="inline-flex h-9 items-center gap-2 rounded-[9px] bg-white/10 px-3 text-[12.5px] font-semibold transition-colors hover:bg-white/20 disabled:opacity-40">{enviando === "whatsapp" ? <Girando size={14} /> : <Send size={13} />} Enviar</button>
                                        </div>
                                    </div>
                                    <p className="text-[11px] leading-snug text-white/40">Si el video pesa más de lo que acepta el canal, se manda una copia más liviana.</p>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                )}
                <a href={`/api/timelapse/video/archivo?id=${video.id}&descargar=1`} className={boton}><Download size={14} /> Descargar</a>
                <button type="button" onClick={alCerrar} aria-label="Cerrar" className="ml-1 grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"><X size={16} /></button>
            </motion.header>

            <div ref={marco} className={cn("relative flex min-h-0 flex-1 flex-col", completa ? "bg-black" : "px-6 pb-6")}>
                <div className="relative grid min-h-0 flex-1 place-items-center" onClick={(e) => { if (e.target === e.currentTarget && !completa) alCerrar(); }}>
                    {!listo && !falla && <span className="pointer-events-none absolute inset-0 grid place-items-center"><IsotipoAnimado size={44} titulo="Trayendo el video" className="text-white/70" /></span>}
                    {falla ? <p className="text-[13px] text-white/60">No se pudo traer el video del almacén.</p> : (
                        <motion.video ref={ref} initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: listo ? 1 : 0, scale: listo ? 1 : 0.985 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                            onClick={alternar} onDoubleClick={pantalla} onCanPlay={() => setListo(true)} onError={() => setFalla(true)} onPlay={() => setAndando(true)} onPause={() => setAndando(false)}
                            onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLargo(e.currentTarget.duration); }}
                            src={`/api/timelapse/video/archivo?id=${video.id}`} autoPlay playsInline
                            className={cn("max-h-full max-w-full cursor-pointer bg-black", !completa && "rounded-[12px] shadow-[0_30px_90px_-20px_rgba(0,0,0,.9)] ring-1 ring-white/10")} />
                    )}
                    <AnimatePresence>
                        {listo && !andando && (
                            <motion.button type="button" key="play" onClick={alternar} aria-label="Reproducir" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.1 }} transition={{ duration: 0.18 }}
                                className="absolute grid h-[72px] w-[72px] place-items-center rounded-full bg-white/15 text-white backdrop-blur-md transition-colors hover:bg-white/25"><Play size={30} className="translate-x-[2px]" /></motion.button>
                        )}
                    </AnimatePresence>
                </div>
                {/* Los controles propios */}
                <div className={cn("flex shrink-0 items-center gap-2 text-white", completa ? "bg-gradient-to-t from-black/80 to-transparent px-5 pb-4 pt-8 absolute inset-x-0 bottom-0" : "pt-3")}>
                    <button type="button" onClick={alternar} aria-label={andando ? "Pausar" : "Reproducir"} className={icono}>{andando ? <Pause size={17} /> : <Play size={17} />}</button>
                    <span className="w-[86px] shrink-0 text-center text-[12px] tabular-nums text-white/70">{reloj(t)} / {reloj(largo)}</span>
                    <input type="range" min={0} max={Math.max(0.1, largo)} step={0.05} value={Math.min(t, largo || t)} onChange={(e) => { const v = ref.current; if (v) { v.currentTime = Number(e.target.value); setT(Number(e.target.value)); } }} aria-label="Avance del video" className="h-1.5 min-w-0 flex-1 cursor-pointer accent-white" />
                    <button type="button" onClick={() => setMudo((v) => !v)} aria-label={mudo ? "Activar el sonido" : "Silenciar"} className={icono}>{mudo || vol === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
                    <input type="range" min={0} max={1} step={0.05} value={mudo ? 0 : vol} onChange={(e) => { setVol(Number(e.target.value)); setMudo(false); }} aria-label="Volumen" className="hidden h-1.5 w-20 cursor-pointer accent-white sm:block" />
                    <div className="ml-1 flex h-9 items-center rounded-[9px] bg-white/[0.07] p-0.5" role="radiogroup" aria-label="Velocidad">
                        {VELOCIDADES.map((v) => (
                            <button key={v} type="button" role="radio" aria-checked={vel === v} onClick={() => setVel(v)} className={cn("h-8 rounded-[7px] px-2.5 text-[12px] font-semibold tabular-nums transition-colors", vel === v ? "bg-white/15 text-white" : "text-white/55 hover:text-white")}>{v}×</button>
                        ))}
                    </div>
                    <button type="button" onClick={pantalla} aria-label={completa ? "Salir de pantalla completa" : "Pantalla completa"} className={icono}>{completa ? <Minimize size={16} /> : <Maximize size={16} />}</button>
                </div>
            </div>
        </motion.div>
    );
}
