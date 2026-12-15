"use client";
/**
 * El punto visto desde arriba (15/12): un disco con el norte arriba y un cono por cámara.
 * Apuntar es arrastrar, no escribir grados (Nico, 14/12: «no un campo rumbo»):
 *
 *  · La PUNTA del cono (la bolita con el número) se arrastra a donde mira la cámara: gira, y la
 *    distancia al centro es el alcance. El borde del disco vale METROS_DISCO.
 *  · Los BORDES del cono (dos bolitas chicas) abren o cierran el ángulo de visión.
 *  · Mientras se arrastra, sólo se ve; al soltar se guarda (alCambiar). Una cámara sin rumbo se
 *    dibuja punteada, repartida alrededor, para poder agarrarla.
 *  · Teclado sobre la punta elegida: flechas giran (Mayús de a 10), + y − abren, Re/Av Pág alargan.
 *
 * Arrastre con pointer events y setPointerCapture: mouse, dedo y lápiz iguales, sin librerías.
 */
import { useRef, useState } from "react";
import { ALCANCE_POR_DEFECTO, FOV_POR_DEFECTO } from "@/lib/infraestructura";
import { ajusteDeTecla, alcanceDesdeRadio, anguloDesde, caminoCono, cardinal, fovDesdeBorde, puntoEn } from "@/lib/apuntar";
import { COLOR_SIN_ADMINISTRACION, tintaSobre } from "@/lib/administracion-color";

export type ConoDibujo = { id: string; numero: number; color: string; rumbo: number | null; fov: number | null; alcance: number | null; elegida: boolean };
type Valores = { rumbo: number; fov: number; alcance: number };

const T = 260, C = T / 2, R = 112;
export const METROS_DISCO = 100;
const radioDe = (m: number) => Math.min(R, (m / METROS_DISCO) * R);

export function VistaAerea({ conos, alElegir, alCambiar }: {
    conos: ConoDibujo[];
    alElegir: (id: string) => void;
    /** Al soltar o con una tecla. `origen` deja que quien guarda ofrezca «Deshacer» sólo tras un arrastre. */
    alCambiar: (id: string, v: Partial<Valores>, antes: Valores, origen: "arrastre" | "teclado") => void;
}) {
    const svg = useRef<SVGSVGElement>(null);
    const [arrastre, setArrastre] = useState<{ id: string; que: "punta" | "borde"; v: Valores; antes: Valores } | null>(null);

    const valores = (c: ConoDibujo, i: number): Valores => ({
        rumbo: c.rumbo ?? ((360 / Math.max(1, conos.length)) * i + 30) % 360,
        fov: c.fov ?? FOV_POR_DEFECTO,
        alcance: c.alcance ?? ALCANCE_POR_DEFECTO,
    });
    /** El puntero en coordenadas del dibujo, aunque el SVG esté escalado. */
    const enDibujo = (e: React.PointerEvent): [number, number] => {
        const b = svg.current!.getBoundingClientRect();
        return [((e.clientX - b.left) / b.width) * T, ((e.clientY - b.top) / b.height) * T];
    };
    const empezar = (e: React.PointerEvent, c: ConoDibujo, i: number, que: "punta" | "borde") => {
        e.preventDefault(); e.stopPropagation();
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        alElegir(c.id);
        const v = valores(c, i);
        setArrastre({ id: c.id, que, v, antes: v });
    };
    const mover = (e: React.PointerEvent) => {
        if (!arrastre) return;
        const [x, y] = enDibujo(e);
        const ang = anguloDesde(C, C, x, y);
        if (arrastre.que === "punta") setArrastre({ ...arrastre, v: { ...arrastre.v, rumbo: ang, alcance: alcanceDesdeRadio(Math.hypot(x - C, y - C), R, METROS_DISCO) } });
        else setArrastre({ ...arrastre, v: { ...arrastre.v, fov: fovDesdeBorde(arrastre.v.rumbo, ang) } });
    };
    const soltar = () => {
        if (!arrastre) return;
        const { id, v, antes, que } = arrastre;
        setArrastre(null);
        if (que === "punta" && (v.rumbo !== antes.rumbo || v.alcance !== antes.alcance)) alCambiar(id, { rumbo: v.rumbo, alcance: v.alcance }, antes, "arrastre");
        if (que === "borde" && v.fov !== antes.fov) alCambiar(id, { fov: v.fov }, antes, "arrastre");
    };

    // La elegida se dibuja última, para que quede arriba.
    const orden = conos.map((c, i) => ({ c, i })).sort((a, b) => Number(a.c.elegida) - Number(b.c.elegida));
    const elegida = conos.find((c) => c.elegida);
    const vElegida = elegida ? (arrastre?.id === elegida.id ? arrastre.v : valores(elegida, conos.indexOf(elegida))) : null;

    return (
        <div className="flex flex-col items-center gap-2 select-none">
            <svg ref={svg} viewBox={`0 0 ${T} ${T}`} width="100%" className="max-w-[260px] touch-none text-foreground"
                onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar} role="group" aria-label="Orientación de las cámaras, vista desde arriba">
                {/* Disco: anillos cada 25 m, cruz y norte */}
                <circle cx={C} cy={C} r={R} fill="var(--muted)" opacity={0.55} />
                {[0.25, 0.5, 0.75, 1].map((f) => <circle key={f} cx={C} cy={C} r={R * f} fill="none" stroke="currentColor" strokeOpacity={f === 1 ? 0.22 : 0.09} strokeDasharray={f === 1 ? undefined : "2 4"} />)}
                <line x1={C} y1={C - R} x2={C} y2={C + R} stroke="currentColor" strokeOpacity={0.08} />
                <line x1={C - R} y1={C} x2={C + R} y2={C} stroke="currentColor" strokeOpacity={0.08} />
                {(["N", "E", "S", "O"] as const).map((k, i) => {
                    const [x, y] = puntoEn(C, C, i * 90, R + 10);
                    return <text key={k} x={x} y={y + 3.5} textAnchor="middle" fontSize={10} fontWeight={k === "N" ? 800 : 600} fill="currentColor" opacity={k === "N" ? 0.9 : 0.45}>{k}</text>;
                })}
                <text x={C + 4} y={C - R * 0.5 + 10} fontSize={8} fill="currentColor" opacity={0.35}>{METROS_DISCO / 2} m</text>

                {orden.map(({ c, i }) => {
                    const v = arrastre?.id === c.id ? arrastre.v : valores(c, i);
                    const r = radioDe(v.alcance);
                    const col = c.color || COLOR_SIN_ADMINISTRACION;
                    const sinRumbo = c.rumbo == null && arrastre?.id !== c.id;
                    const [px, py] = puntoEn(C, C, v.rumbo, r);
                    const bordes = v.fov < 359 ? [v.rumbo - v.fov / 2, v.rumbo + v.fov / 2].map((a) => puntoEn(C, C, a, r * 0.72)) : [];
                    const tinta = tintaSobre(col);
                    return (
                        <g key={c.id} opacity={elegida && !c.elegida ? 0.45 : 1}>
                            <path d={caminoCono(C, C, v.rumbo, v.fov, r)} fill={col} fillOpacity={c.elegida ? 0.28 : 0.16} stroke={col} strokeOpacity={0.9}
                                strokeWidth={c.elegida ? 1.6 : 1} strokeDasharray={sinRumbo ? "4 3" : undefined} onPointerDown={(e) => empezar(e, c, i, "punta")} style={{ cursor: "grab" }} />
                            {c.elegida && bordes.map(([bx, by], k) => (
                                <circle key={k} cx={bx} cy={by} r={6} fill="var(--background)" stroke={col} strokeWidth={2} style={{ cursor: "ew-resize" }}
                                    onPointerDown={(e) => empezar(e, c, i, "borde")} aria-hidden />
                            ))}
                            <g style={{ cursor: arrastre?.id === c.id ? "grabbing" : "grab" }} onPointerDown={(e) => empezar(e, c, i, "punta")}
                                tabIndex={0} role="slider" aria-label={`Cámara ${c.numero}: rumbo`} aria-valuemin={0} aria-valuemax={359} aria-valuenow={v.rumbo}
                                aria-valuetext={`${v.rumbo} grados, ${cardinal(v.rumbo)}; apertura ${v.fov}; alcance ${v.alcance} metros`}
                                onFocus={() => alElegir(c.id)}
                                onKeyDown={(e) => {
                                    const n = ajusteDeTecla(e.key, e.shiftKey, v);
                                    if (!n) return;
                                    e.preventDefault();
                                    alCambiar(c.id, { rumbo: n.rumbo, fov: n.fov, alcance: n.alcance }, v, "teclado");
                                }}>
                                <circle cx={px} cy={py} r={11} fill={col} stroke={c.elegida ? "var(--accion)" : "#fff"} strokeWidth={c.elegida ? 2.5 : 1.5} />
                                <text x={px} y={py + 3.4} textAnchor="middle" fontSize={9.5} fontWeight={800} fill={tinta} style={{ fontVariantNumeric: "tabular-nums", pointerEvents: "none" }}>{c.numero}</text>
                            </g>
                        </g>
                    );
                })}
                {/* El poste en el centro */}
                <circle cx={C} cy={C} r={5} fill="var(--background)" stroke="currentColor" strokeWidth={2} />
            </svg>
            <p className="text-[12px] tabular-nums text-muted-foreground min-h-[18px] text-center" aria-live="polite">
                {elegida && vElegida
                    ? <><span className="font-semibold text-foreground">Cámara {elegida.numero}</span> · {vElegida.rumbo}° {cardinal(vElegida.rumbo)} · apertura {vElegida.fov}° · alcance {vElegida.alcance} m</>
                    : conos.length ? "Tocá una cámara y arrastrá su número hacia donde mira." : null}
            </p>
        </div>
    );
}
