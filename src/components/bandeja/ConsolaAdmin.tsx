"use client";

import { MarcoMonitor } from "@/components/monitor/MarcoMonitor";
import { VistaIntrusion } from "@/components/monitor/vistas/VistaIntrusion";

/**
 * La consola de intrusión dentro del panel. Es la misma pieza que /monitor/intrusion (cola, foto con analítica,
 * decisiones, cliente, disuasión, colas de operadores), en el marco `embebido`, igual que el Monitor CCTV.
 */
export function ConsolaAdmin({ puedeDecidir }: { puedeDecidir: boolean }) {
    return (
        <div className="h-screen">
            <MarcoMonitor embebido puedeDecidir={puedeDecidir} tituloFijo="Bandeja de eventos">
                <VistaIntrusion />
            </MarcoMonitor>
        </div>
    );
}
