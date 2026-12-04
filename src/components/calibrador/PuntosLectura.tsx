"use client";
/**
 * Los disparos de las últimas 48 h sobre la escena del calibrador (4/12, Nico: «poder distinguir esos
 * puntos, pasar el mouse encima y ver qué tan bien leyó; de colores, por qué tan buena lectura es,
 * según el tamaño»).
 *
 *  · COLOR: el grado de la lectura (lib/calidad-lectura: la confianza y el tamaño de la chapa; manda
 *    la peor). La floja se dibuja además como un aro, para que no dependa sólo del color.
 *  · TAMAÑO: el ancho de la chapa en el cuadro. Una cámara que lee de lejos se ve llena de puntos chicos.
 *  · MOUSE: la etiqueta dice la matrícula, la confianza, el tamaño y en cuántos cuadros se leyó.
 *
 * POR QUÉ EL MOUSE SE MIRA DESDE LA VENTANA y no con onMouseEnter en cada punto: encima de esta capa
 * está el lienzo de dibujo, que ocupa toda la escena y se queda con los eventos. Los puntos no los
 * recibirían nunca. Se busca el punto más cercano al cursor, y sólo cuando el cursor está sobre la
 * escena (no sobre el panel ni las herramientas) y no se está arrastrando ni dibujando nada.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn } from "lucide-react";
import { calidadDeLectura, resumenDeLecturas, radioDePunto, anchoTxt, TAMANO_TXT, type Calidad } from "@/lib/calidad-lectura";

/** Un disparo: dónde cayó la chapa (centro, fracción del cuadro), con qué chapa y qué tan bien se leyó. */
export type PuntoLectura = { x: number; y: number; quieto: boolean; plate: string | null; conf: number | null; reads: number | null; w: number };

/** Sobre la foto de la cámara: tonos claros que se ven de día y de noche, con borde oscuro. */
export const COLOR_CALIDAD: Record<Calidad, string> = { buena: "#34d399", justa: "#fbbf24", floja: "#f87171" };
const ROTULO: Record<Calidad, string> = { buena: "buena", justa: "justa", floja: "floja" };
const ORDEN: Calidad[] = ["buena", "justa", "floja"];
/** Hasta dónde «agarra» un punto, en píxeles: más que el punto, para que los chicos no se escapen. */
const ALCANCE_MIN = 10, ALCANCE_EXTRA = 4;
/** Alto del encabezado flotante: una etiqueta más arriba que esto quedaría tapada, y se da vuelta. */
const TAPADO_ARRIBA = 124;

/** Por qué una lectura no es buena, en dos palabras: qué señal la baja. La buena no necesita explicación. */
function motivoDe(l: { calidad: Calidad; porConf: Calidad | null; porAncho: Calidad }): string {
    if (l.calidad === "buena") return "";
    const m: string[] = [];
    if (l.porConf && l.porConf !== "buena") m.push(l.porConf === "floja" ? "confianza baja" : "confianza media");
    if (l.porAncho !== "buena") m.push(TAMANO_TXT[l.porAncho]);
    return m.length ? `: ${m.join(" y ")}` : "";
}

/** El punto como se dibuja: lleno, o un aro si la lectura es floja. Sirve igual en la leyenda. */
function Marca({ cx, cy, r, calidad, apagado, encima }: { cx: number; cy: number; r: number; calidad: Calidad; apagado?: boolean; encima?: boolean }) {
    const color = COLOR_CALIDAD[calidad], aro = calidad === "floja";
    return (
        <g opacity={encima ? 1 : apagado ? 0.45 : 0.9}>
            {encima && <circle cx={cx} cy={cy} r={r + 3.5} fill="none" stroke="#fff" strokeWidth={1.5} />}
            <circle cx={cx} cy={cy} r={aro ? r - 0.9 : r} fill={aro ? "rgba(0,0,0,0.55)" : color} stroke={aro ? color : "rgba(0,0,0,0.6)"} strokeWidth={aro ? 1.8 : 0.9} />
        </g>
    );
}

export function PuntosLectura({ puntos, sinMouse }: { puntos: PuntoLectura[]; /** Se está dibujando: los puntos no contestan al mouse. */ sinMouse: boolean }) {
    const caja = useRef<HTMLDivElement>(null);
    const [tam, setTam] = useState({ w: 0, h: 0 });
    const [sobre, setSobre] = useState<number | null>(null);

    // Las flojas se dibujan últimas: quedan encima, que es donde hay que mirar para calibrar.
    const marcas = useMemo(() => puntos
        .map((p) => ({ ...p, ...calidadDeLectura(p), r: radioDePunto(p.w) }))
        .sort((a, b) => ORDEN.indexOf(a.calidad) - ORDEN.indexOf(b.calidad)), [puntos]);
    const resumen = useMemo(() => resumenDeLecturas(puntos), [puntos]);

    useEffect(() => {
        const el = caja.current; if (!el) return;
        const medir = () => setTam({ w: el.clientWidth, h: el.clientHeight });
        const ro = new ResizeObserver(medir); ro.observe(el);
        return () => ro.disconnect();
    }, []);

    useEffect(() => {
        if (sinMouse) return;
        const mover = (e: PointerEvent) => {
            const el = caja.current, escena = el?.parentElement;
            // Con un botón apretado se está arrastrando una forma; fuera de la escena, el cursor está en un panel.
            if (!el || !escena || e.buttons !== 0 || !(e.target instanceof Node) || !escena.contains(e.target)) { setSobre(null); return; }
            const q = el.getBoundingClientRect(), x = e.clientX - q.left, y = e.clientY - q.top;
            let mejor: number | null = null, dMejor = Infinity;
            for (let i = 0; i < marcas.length; i++) {
                const d = Math.hypot(marcas[i].x * q.width - x, marcas[i].y * q.height - y);
                if (d <= Math.max(marcas[i].r + ALCANCE_EXTRA, ALCANCE_MIN) && d < dMejor) { mejor = i; dMejor = d; }
            }
            setSobre(mejor);
        };
        window.addEventListener("pointermove", mover);
        return () => window.removeEventListener("pointermove", mover);
    }, [marcas, sinMouse]);

    const h = !sinMouse && sobre != null ? marcas[sobre] : null;
    const abajo = !!h && h.y * tam.h < TAPADO_ARRIBA;

    return (
        <div ref={caja} className="pointer-events-none absolute inset-0" data-puntos-lectura={marcas.length}>
            {tam.w > 0 && (
                <svg width={tam.w} height={tam.h} className="absolute inset-0">
                    {marcas.map((p, i) => i === sobre && h ? null : <Marca key={i} cx={p.x * tam.w} cy={p.y * tam.h} r={p.r} calidad={p.calidad} apagado={p.quieto} />)}
                    {h && <Marca cx={h.x * tam.w} cy={h.y * tam.h} r={h.r} calidad={h.calidad} encima />}
                </svg>
            )}

            {/* Qué dicen el color y el tamaño, y cómo se reparten las lecturas. */}
            <div className="absolute bottom-3 left-3 max-w-[340px] rounded-[10px] bg-black/75 px-3 py-2 text-[10.5px] leading-snug text-white/85" data-leyenda-puntos>
                <div className="flex items-center gap-3 tabular-nums">
                    {ORDEN.map((c) => (
                        <span key={c} className="flex items-center gap-1.5">
                            <svg width={12} height={12}><Marca cx={6} cy={6} r={4.5} calidad={c} /></svg>
                            {ROTULO[c]} <b className="font-semibold text-white">{resumen[c]}</b>
                        </span>
                    ))}
                </div>
                <p className="mt-1 text-white/55">
                    Color: confianza y tamaño de la chapa. Punto más grande, chapa más grande.
                    {resumen.anchoMediano != null && <> Ancho típico: <b className="font-semibold text-white/85">{anchoTxt(resumen.anchoMediano)}</b> del cuadro.</>}
                </p>
                {resumen.chicas && (
                    <p className="mt-1 flex items-start gap-1.5 font-semibold text-white">
                        <ZoomIn size={12} className="mt-px shrink-0" style={{ color: COLOR_CALIDAD.justa }} /> Las chapas entran chicas: probá acercar el zoom o apuntar más cerca.
                    </p>
                )}
            </div>

            {h && (
                <div className="absolute z-10" data-etiqueta-punto
                    style={{ left: Math.min(tam.w - 130, Math.max(130, h.x * tam.w)), top: h.y * tam.h + (abajo ? h.r + 10 : -(h.r + 10)), transform: `translate(-50%, ${abajo ? "0" : "-100%"})` }}>
                    <div className="whitespace-nowrap rounded-[10px] bg-black/90 px-3 py-2 text-center ring-1 ring-white/15">
                        <div className="flex items-center justify-center gap-2">
                            <span className="rounded-[3px] bg-white px-1.5 text-[11.5px] font-bold tracking-[0.1em] text-black">{h.plate || "sin leer"}</span>
                            <span className="text-[11.5px] font-bold tabular-nums text-white">{h.conf != null ? `${h.conf} %` : <span className="font-semibold text-white/55">confianza no informada</span>}</span>
                        </div>
                        <div className="mt-1 flex items-center justify-center gap-1.5 text-[10.5px] font-semibold text-white/90">
                            <svg width={12} height={12}><Marca cx={6} cy={6} r={4.5} calidad={h.calidad} /></svg>
                            Lectura {ROTULO[h.calidad]}{motivoDe(h)}
                        </div>
                        <div className="mt-0.5 text-[10.5px] tabular-nums text-white/60">
                            Chapa de {anchoTxt(h.w)} del cuadro{h.reads != null && <> · {h.reads} {h.reads === 1 ? "cuadro" : "cuadros"}</>}{h.quieto && " · quieto"}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
