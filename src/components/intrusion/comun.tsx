"use client";

import { Radar, ShieldAlert, Activity, LogIn, LogOut, Siren, Flame, ThermometerSun } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/utils";
import { lineasDe, zonasDe, tieneGeom } from "@/lib/geom-intrusion";

/**
 * Lo que comparten el monitor de intrusión del panel y la vista de pantalla: cómo se llama y
 * se dibuja cada tipo de detección, y la línea/zona dibujadas sobre el cuadro. Salió de
 * `admin/monitor-intrusion/page.tsx` el 7/10 para que la pared no tenga su propia copia.
 */
/** `lines` / `fields`: todas las prendidas (hasta 4 de cada una, 23/10); `line` / `field`, la primera. */
export type Geom = { line: { x: number; y: number }[]; field: { x: number; y: number }[]; lines?: { x: number; y: number }[][]; fields?: { x: number; y: number }[][] };

export const META_DETECCION: Record<string, { label: string; cls: string; ring: string; dot: string; Icon: any }> = {
    LINECROSS: { label: "Cruce de línea", cls: "text-red-300 border-red-500/40 bg-red-500/10", ring: "ring-red-500", dot: "bg-red-500", Icon: Radar },
    INTRUSION: { label: "Intrusión", cls: "text-red-300 border-red-500/40 bg-red-500/10", ring: "ring-red-500", dot: "bg-red-500", Icon: ShieldAlert },
    REGION_ENTER: { label: "Entra a zona", cls: "text-amber-300 border-amber-500/40 bg-amber-500/10", ring: "ring-amber-500", dot: "bg-amber-500", Icon: LogIn },
    REGION_EXIT: { label: "Sale de zona", cls: "text-amber-300 border-amber-500/40 bg-amber-500/10", ring: "ring-amber-500", dot: "bg-amber-500", Icon: LogOut },
    MOTION: { label: "Movimiento", cls: "text-sky-300 border-sky-500/40 bg-sky-500/10", ring: "ring-sky-500", dot: "bg-sky-500", Icon: Activity },
    // Cámaras térmicas (30/12): la detección de fuego y la alarma de calor del equipo (dahua-events.js).
    FUEGO: { label: "Fuego", cls: "text-orange-300 border-orange-500/50 bg-orange-500/15", ring: "ring-orange-500", dot: "bg-orange-500", Icon: Flame },
    CALOR: { label: "Alarma de calor", cls: "text-amber-300 border-amber-500/40 bg-amber-500/10", ring: "ring-amber-500", dot: "bg-amber-500", Icon: ThermometerSun },
    // Alarm Hub (21/10): la alarma de una central (robo, pánico, incendio…), por SIA DC-09.
    CENTRAL: { label: "Central de alarma", cls: "text-red-300 border-red-500/40 bg-red-500/10", ring: "ring-red-500", dot: "bg-red-500", Icon: Siren },
    OTHER: { label: "Evento", cls: "text-slate-300 border-slate-500/40 bg-slate-500/10", ring: "ring-slate-500", dot: "bg-slate-500", Icon: Activity },
};
export const metaDe = (tipo: string | null | undefined) => META_DETECCION[tipo || ""] || META_DETECCION.OTHER;

export function GeomOverlay({ geom, alert }: { geom?: Geom | null; alert?: boolean }) {
    /*
     * El mismo dibujo que el monitor de cámaras y la bandeja (1/12, Mauricio: «más premium… lo mismo
     * para la ventana de eventos»): la zona con un velo y un rayado fino y su borde caminando, la
     * línea con su halo, y un filete oscuro debajo de todo para que se lea sobre cualquier escena.
     * Zona = color de alarma, línea = color de aviso. Con una detección en curso sube de
     * intensidad y el velo late (antes parpadeaba el dibujo entero). El dibujo va estirado sobre la
     * imagen, así que no lleva texto ni círculos: se deformarían.
     */
    const id = useId().replace(/[^a-zA-Z0-9]/g, "");
    if (!tieneGeom(geom)) return null;
    const pts = (q: { x: number; y: number }[]) => q.map((p) => `${p.x},${p.y}`).join(" ");
    return (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={cn("absolute inset-0 w-full h-full pointer-events-none", alert && "oa-geom-alerta")} aria-hidden="true">
            <defs>
                <pattern id={`g${id}`} width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2="1.6" stroke="var(--mal)" strokeWidth="0.32" strokeOpacity={alert ? 0.55 : 0.3} />
                </pattern>
            </defs>
            {zonasDe(geom).map((z, i) => (
                <g key={`z${i}`}>
                    <polygon points={pts(z)} fill="var(--mal)" fillOpacity={alert ? 0.2 : 0.07} className="oa-geom-velo" />
                    <polygon points={pts(z)} fill={`url(#g${id})`} />
                    <polygon points={pts(z)} fill="none" stroke="#000" strokeOpacity="0.5" strokeWidth={5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    <polygon points={pts(z)} fill="none" stroke="var(--mal)" strokeWidth={2.5} strokeLinejoin="round" strokeDasharray="10 7" vectorEffect="non-scaling-stroke" className="oa-analitica-trazo" />
                </g>
            ))}
            {lineasDe(geom).map((l, i) => (
                <g key={`l${i}`}>
                    <polyline points={pts(l)} fill="none" stroke="var(--aviso)" strokeOpacity={alert ? 0.45 : 0.22} strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="oa-geom-velo" />
                    <polyline points={pts(l)} fill="none" stroke="#000" strokeOpacity="0.55" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    <polyline points={pts(l)} fill="none" stroke="var(--aviso)" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </g>
            ))}
        </svg>
    );
}
