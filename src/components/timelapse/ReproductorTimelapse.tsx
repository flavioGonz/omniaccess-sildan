"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Download, Pencil, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { IsotipoAnimado } from "@/components/brand/CargaOmni";

/**
 * El reproductor de un video de timelapse (13/12/2026, Mauricio, con una captura del anterior: «mirá esa
 * ventana del video… debe ser premium»). El anterior era el video suelto sobre un fondo negro. Éste dice qué
 * se está mirando (título, cámara, días, tamaño, duración y peso), deja elegir la velocidad, descargar y
 * volver al editor con lo mismo que se eligió para rearmarlo distinto. Esc lo cierra.
 */
export type VideoListo = { id: string; titulo: string; camara: string; cuando: string; ancho: number | null; alto: number | null; segundos: number | null; bytes: number | null; fotos: number | null };
const VELOCIDADES = [0.5, 1, 2];
const peso = (b: number | null) => (!b ? "" : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export function ReproductorTimelapse({ video, alCerrar, alEditar }: { video: VideoListo; alCerrar: () => void; alEditar?: () => void }) {
    const ref = useRef<HTMLVideoElement>(null);
    const [listo, setListo] = useState(false);
    const [falla, setFalla] = useState(false);
    const [vel, setVel] = useState(1);
    useEffect(() => { const t = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar(); }; window.addEventListener("keydown", t); return () => window.removeEventListener("keydown", t); }, [alCerrar]);
    useEffect(() => { if (ref.current) ref.current.playbackRate = vel; }, [vel, listo]);
    const datos = [video.camara, video.cuando, video.ancho && video.alto ? `${video.ancho} × ${video.alto}` : "", video.segundos != null ? `${Math.round(video.segundos)} s` : "", video.fotos ? `${video.fotos.toLocaleString("es-UY")} fotos` : "", peso(video.bytes)].filter(Boolean);
    const boton = "inline-flex h-9 items-center gap-1.5 rounded-[9px] px-3 text-[12.5px] font-semibold text-white/85 transition-colors hover:bg-white/10 hover:text-white";
    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} className="fixed inset-0 z-[3000] flex flex-col bg-[#07070a]/95 backdrop-blur-xl" role="dialog" aria-label={`Video: ${video.titulo}`}>
            <motion.header initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.3, delay: 0.05, ease: [0.22, 1, 0.36, 1] }} className="flex shrink-0 items-center gap-4 px-6 py-4">
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[17px] font-bold leading-tight text-white">{video.titulo}</h2>
                    <p className="truncate text-[12.5px] text-white/55 tabular-nums">{datos.join("  ·  ")}</p>
                </div>
                <div className="flex h-9 items-center rounded-[9px] bg-white/[0.07] p-0.5" role="radiogroup" aria-label="Velocidad">
                    {VELOCIDADES.map((v) => (
                        <button key={v} type="button" role="radio" aria-checked={vel === v} onClick={() => setVel(v)} className={cn("h-8 rounded-[7px] px-2.5 text-[12px] font-semibold tabular-nums transition-colors", vel === v ? "bg-white/15 text-white" : "text-white/55 hover:text-white")}>{v}×</button>
                    ))}
                </div>
                {alEditar && <button type="button" onClick={alEditar} className={boton}><Pencil size={14} /> Editar y rearmar</button>}
                <a href={`/api/timelapse/video/archivo?id=${video.id}&descargar=1`} className={boton}><Download size={14} /> Descargar</a>
                <button type="button" onClick={alCerrar} aria-label="Cerrar" className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"><X size={16} /></button>
            </motion.header>
            <div className="relative grid min-h-0 flex-1 place-items-center px-6 pb-8" onClick={alCerrar}>
                {!listo && !falla && <span className="absolute inset-0 grid place-items-center"><IsotipoAnimado size={44} titulo="Trayendo el video" className="text-white/70" /></span>}
                {falla ? <p className="text-[13px] text-white/60">No se pudo traer el video del almacén.</p> : (
                    <motion.video ref={ref} initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: listo ? 1 : 0, scale: listo ? 1 : 0.985 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                        onClick={(e) => e.stopPropagation()} onCanPlay={() => setListo(true)} onError={() => setFalla(true)} src={`/api/timelapse/video/archivo?id=${video.id}`} controls autoPlay loop playsInline
                        className="max-h-full max-w-full rounded-[12px] bg-black shadow-[0_30px_90px_-20px_rgba(0,0,0,.9)] ring-1 ring-white/10" />
                )}
            </div>
        </motion.div>
    );
}
