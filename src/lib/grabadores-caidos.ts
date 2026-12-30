"use client";

import { useSyncExternalStore } from "react";
import { camaraDeFlujo, type Caido } from "@/lib/grabadores-caidos-reglas";

/**
 * Para cada cuadro de video: ¿su grabador está afuera? Una sola consulta para toda la pantalla, cada 20 s y sólo
 * mientras haya algún video montado y la pestaña a la vista. Si la consulta falla se queda con lo último que supo.
 */
let caidos: Record<string, Caido> = {};
const oyentes = new Set<() => void>();
let reloj: ReturnType<typeof setInterval> | null = null;

async function traer() {
    if (typeof document !== "undefined" && document.hidden) return;
    try {
        const r = await fetch("/api/monitor/camaras/caidos", { cache: "no-store" }); if (!r.ok) return;
        const j = await r.json(); const nuevo: Record<string, Caido> = j?.caidos || {};
        if (JSON.stringify(nuevo) !== JSON.stringify(caidos)) { caidos = nuevo; oyentes.forEach((f) => f()); }
    } catch { /* sin red: se reintenta en la próxima vuelta */ }
}

function suscribir(f: () => void) {
    oyentes.add(f);
    if (!reloj) { traer(); reloj = setInterval(traer, 20_000); }
    return () => { oyentes.delete(f); if (!oyentes.size && reloj) { clearInterval(reloj); reloj = null; } };
}

/** `{ grabador, desde }` si la cámara de ese video cuelga de un equipo que no está llamando al centro; si no, null. */
export function useGrabadorCaido(src: string): Caido | null {
    const id = camaraDeFlujo(src);
    return useSyncExternalStore(suscribir, () => (id ? caidos[id] || null : null), () => null);
}
