"use client";

import { useEffect, useState, type RefObject } from "react";
import { cn } from "@/lib/utils";

/**
 * La barra del video del evento: la hora de cada cuadro, por dónde va, y la marca del instante en
 * que el equipo avisó (1/12, Mauricio: «quiero saber en qué momento fue capturado»; después: «también
 * debés animar la ficha»). El clip arranca `antes` segundos antes del evento: con eso se sabe la hora
 * de lo que se está viendo. Es la misma que la de la bandeja, para la ficha.
 *
 * `alInstante` avisa cuando el video pasa por el instante del evento: ahí se dibuja el recuadro del
 * objeto, que es cuando el equipo lo midió.
 */
export function InstanteDelVideo({ video, antes, eventoMs, velocidad = 1.5, alInstante, className }: {
    video: RefObject<HTMLVideoElement | null>; antes: number; eventoMs: number; velocidad?: number;
    alInstante?: (enElEvento: boolean) => void; className?: string;
}) {
    const [pos, setPos] = useState({ t: 0, dur: 0 });
    useEffect(() => {
        let cuadro = 0;
        const paso = () => {
            const v = video.current;
            if (v) {
                if (v.playbackRate !== velocidad) { try { v.playbackRate = velocidad; } catch { /* queda a velocidad normal */ } }
                setPos((p) => (Math.abs(p.t - v.currentTime) > 0.04 || p.dur !== (v.duration || 0) ? { t: v.currentTime, dur: Number.isFinite(v.duration) ? v.duration : 0 } : p));
            }
            cuadro = requestAnimationFrame(paso);
        };
        cuadro = requestAnimationFrame(paso);
        return () => cancelAnimationFrame(cuadro);
    }, [video, velocidad]);
    const enElEvento = pos.dur > 0 && Math.abs(pos.t - antes) < 0.45;
    useEffect(() => { alInstante?.(enElEvento); }, [enElEvento]); // eslint-disable-line react-hooks/exhaustive-deps
    if (!(pos.dur > 0) || !Number.isFinite(eventoMs)) return null;
    const hora = new Date(eventoMs + (pos.t - antes) * 1000);
    return (
        <span className={cn("pointer-events-none flex items-center gap-2.5 h-8 pl-2.5 pr-3 rounded-md bg-black/65 text-white", className)}>
            <span className={cn("shrink-0 text-[12.5px] font-bold tabular-nums", enElEvento && "tono-mal")}>{hora.toLocaleTimeString("es-UY", { hour12: false })}<span className="opacity-70">.{Math.floor(hora.getMilliseconds() / 100)}</span></span>
            <span className="relative flex-1 h-1 rounded-full bg-white/25">
                <span className="absolute inset-y-0 left-0 rounded-full bg-white/85" style={{ width: `${Math.min(100, (pos.t / pos.dur) * 100)}%` }} />
                <span className="absolute -top-1.5 h-4 w-[3px] -translate-x-1/2 rounded-full pleno-mal" style={{ left: `${Math.min(100, (antes / pos.dur) * 100)}%` }} />
            </span>
            <span className={cn("shrink-0 text-[11px] font-semibold", enElEvento ? "tono-mal" : "text-white/70")}>{enElEvento ? "Instante del evento" : pos.t < antes ? `${(antes - pos.t).toFixed(1)} s antes` : `${(pos.t - antes).toFixed(1)} s después`}</span>
        </span>
    );
}
