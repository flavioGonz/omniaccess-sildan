"use client";

import { cn } from "@/lib/utils";

/**
 * Lo que la analítica del equipo vio en un evento, dibujado sobre su captura o su video (1/12,
 * Mauricio: «dibujar las analíticas, premium, sobre las capturas y/o clips»): la zona o la línea
 * de la regla que se disparó y el recuadro de lo que la disparó.
 *
 * Las coordenadas van de 0 a 1 sobre la imagen (el equipo las da de 0 a 8191; se pasan al
 * guardar el evento). La capa se pone encima de una caja que mide exactamente lo que la imagen:
 * por eso se dibuja con `preserveAspectRatio="none"` y los trazos no se deforman
 * (`vector-effect`). Sobre el video va sin el recuadro: el objeto se mueve, la regla no.
 */
export type DibujoAnalitica = {
    /** El polígono de la zona (intrusión). */
    zona?: [number, number][] | null;
    /** La línea de cruce, con sus vértices. */
    linea?: [number, number][] | null;
    /** El recuadro de lo que disparó: x1, y1, x2, y2. */
    caja?: [number, number, number, number] | null;
    /** El mismo recuadro, valga o no para la foto: es dónde estaba el objeto EN EL INSTANTE del evento (para el video). */
    cajaEvento?: [number, number, number, number] | null;
    /** Persona o vehículo, como lo clasificó el equipo. */
    clase?: "human" | "vehicle" | null;
    regla?: string | null;
};

export const hayDibujo = (d?: DibujoAnalitica | null) => !!d && !!((d.zona && d.zona.length >= 3) || (d.linea && d.linea.length >= 2) || d.caja);

export function CapaAnalitica({ dibujo, conCaja = true, className }: { dibujo: DibujoAnalitica; conCaja?: boolean; className?: string }) {
    const puntos = (p: [number, number][]) => p.map(([x, y]) => `${x},${y}`).join(" ");
    const c = conCaja ? dibujo.caja : null;
    const rotulo = dibujo.clase === "human" ? "Persona" : dibujo.clase === "vehicle" ? "Vehículo" : "Objeto";
    // Las esquinas del recuadro, como marcas de encuadre: se lee «esto» sin tapar lo que hay adentro.
    const esquinas = c ? (() => { const [x1, y1, x2, y2] = c; const lx = Math.min(0.03, (x2 - x1) * 0.3), ly = Math.min(0.045, (y2 - y1) * 0.3); return `M${x1},${y1 + ly}V${y1}H${x1 + lx} M${x2 - lx},${y1}H${x2}V${y1 + ly} M${x2},${y2 - ly}V${y2}H${x2 - lx} M${x1 + lx},${y2}H${x1}V${y2 - ly}`; })() : null;
    return (
        <div className={cn("pointer-events-none absolute inset-0", className)} aria-hidden>
            <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                {dibujo.zona && dibujo.zona.length >= 3 && (<>
                    <polygon points={puntos(dibujo.zona)} fill="var(--mal)" fillOpacity="0.13" stroke="#000" strokeOpacity="0.45" strokeWidth="4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
                    <polygon points={puntos(dibujo.zona)} fill="none" stroke="var(--mal)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeDasharray="10 7" className="oa-analitica-trazo" />
                </>)}
                {dibujo.linea && dibujo.linea.length >= 2 && (<>
                    <polyline points={puntos(dibujo.linea)} fill="none" stroke="#000" strokeOpacity="0.5" strokeWidth="6" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
                    <polyline points={puntos(dibujo.linea)} fill="none" stroke="var(--aviso)" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
                </>)}
                {c && (<>
                    <rect x={c[0]} y={c[1]} width={c[2] - c[0]} height={c[3] - c[1]} fill="#fff" fillOpacity="0.06" stroke="#fff" strokeOpacity="0.35" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                    <path d={esquinas!} fill="none" stroke="#000" strokeOpacity="0.55" strokeWidth="6" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
                    <path d={esquinas!} fill="none" stroke="#fff" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
                </>)}
            </svg>
            {/* Los rótulos van en HTML: en un SVG estirado el texto se deforma. */}
            {dibujo.linea && dibujo.linea.length >= 2 && dibujo.linea.map(([x, y], n) => (
                <span key={n} className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-black/60 bg-[var(--aviso)]" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} />
            ))}
            {c && (
                <span className="absolute -translate-y-full whitespace-nowrap rounded-[6px] bg-white px-1.5 py-0.5 text-[11px] font-bold leading-none text-black shadow-[0_2px_6px_rgba(0,0,0,0.5)]" style={{ left: `${c[0] * 100}%`, top: `calc(${c[1] * 100}% - 5px)` }}>{rotulo}</span>
            )}
            {dibujo.regla && (dibujo.zona || dibujo.linea) && (() => {
                const p = (dibujo.zona && dibujo.zona.length >= 3 ? dibujo.zona : dibujo.linea!) as [number, number][];
                const x = p.reduce((s, q) => s + q[0], 0) / p.length, y = Math.max(...p.map((q) => q[1]));
                return <span className={cn("absolute -translate-x-1/2 whitespace-nowrap rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-bold leading-none text-white shadow-[0_2px_6px_rgba(0,0,0,0.5)]", dibujo.zona ? "bg-[var(--mal)]" : "bg-black/70")} style={{ left: `${Math.min(0.9, Math.max(0.1, x)) * 100}%`, top: `calc(${Math.min(0.94, y) * 100}% + 6px)` }}>{dibujo.regla}</span>;
            })()}
        </div>
    );
}
