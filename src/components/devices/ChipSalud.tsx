"use client";

/**
 * Cómo está un equipo, dicho igual en toda la sección Dispositivos (15/12).
 *
 * Nico, con 22 filas en «Off» rojo que en realidad rechazaban la clave: «debemos identificar cuándo
 * es error de conexión, estado, o error de credenciales». Cada lista dibujaba su propio chip: la de
 * áreas decía «Off», la de intrusión «Sin respuesta» o «Clave incorrecta», la de grabadores
 * «Offline». Acá hay uno solo, y lo que dice sale de lib/salud-motivo:
 *
 *  · conexión — rojo, con la señal tachada: no está en la red.
 *  · credenciales — ámbar, con la llave: está, y se arregla en su ficha.
 *  · estado — ámbar, con el triángulo: está, y anda mal ella.
 * El dibujo acompaña al color: no se distingue una clase de otra sólo por el tono.
 */
import type { ComponentType } from "react";
import { KeyRound, PowerOff, TriangleAlert, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { diagnosticoDe, type ClaseFalla, type Diagnostico, type SaludDe } from "@/lib/salud-motivo";

export const ICONO_CLASE: Record<ClaseFalla, ComponentType<{ size?: number; className?: string }>> = { conexion: WifiOff, credenciales: KeyRound, estado: TriangleAlert };
const CHIP: Record<Diagnostico["tono"], string> = { bien: "chip-bien", mal: "chip-mal", aviso: "chip-aviso", quieto: "chip-neutro" };
const PUNTO: Record<Diagnostico["tono"], string> = { bien: "bg-[var(--bien)]", mal: "bg-[var(--mal)]", aviso: "bg-[var(--aviso)]", quieto: "bg-muted-foreground/40" };

export function ChipSalud({ h, diagnostico, largo, tooltipId, className }: {
    h?: SaludDe;
    /** Ya calculado (para quien lo necesita además para otra cosa). Si no viene, sale de `h`. */
    diagnostico?: Diagnostico;
    /** El rótulo entero («Clave incorrecta») en vez de la palabra corta («Clave»). */
    largo?: boolean;
    /** El `id` del tooltip de la tabla donde vive; sin él, la ayuda va en `title`. */
    tooltipId?: string; className?: string;
}) {
    const d = diagnostico || diagnosticoDe(h);
    const Icono = d.estado === "apagado" ? PowerOff : d.clase ? ICONO_CLASE[d.clase] : null;
    const ayuda = tooltipId ? { "data-tooltip-id": tooltipId, "data-tooltip-content": d.detalle } : { title: d.detalle };
    return (
        <span {...ayuda} data-estado={d.estado} data-clase={d.clase || undefined} data-motivo={d.motivo || undefined}
            className={cn("h-6 px-2 rounded-md text-[9.5px] font-bold uppercase inline-flex items-center gap-1 border w-fit whitespace-nowrap", CHIP[d.tono], className)}>
            {Icono ? <Icono size={10} /> : <span className={cn("w-1.5 h-1.5 rounded-full", PUNTO[d.tono], d.estado === "bien" && "motion-safe:animate-pulse")} />}
            {largo ? d.rotulo : d.corto}
        </span>
    );
}

/** Cuántos equipos fallan por cada clase, para los resúmenes («3 sin conexión · 22 clave»). */
export function contarFallas(salud: SaludDe[]): { conexion: number; credenciales: number; estado: number } {
    const n = { conexion: 0, credenciales: 0, estado: 0 };
    for (const h of salud) { const d = diagnosticoDe(h); if (d.estado === "falla") n[d.clase || "conexion"]++; }
    return n;
}
