/**
 * Lo que el latido de datos dice, sin base de datos: lo comparten el servidor (lib/silencio) y la
 * pantalla (Procesos y tareas). Vive aparte para que la pantalla no arrastre Prisma al navegador.
 */
import type { Juicio } from "@/lib/latido";

export type Canal = "acceso" | "seguimiento" | "deteccion";
export const CANAL_DICE: Record<Canal, { nombre: string; evento: string }> = {
    acceso: { nombre: "Lecturas de acceso", evento: "lecturas" },
    seguimiento: { nombre: "Seguimiento por video", evento: "lecturas del seguimiento" },
    deteccion: { nombre: "Analíticas", evento: "eventos de analítica" },
};

export type Latido = {
    deviceId: string; nombre: string; tipo: string; canal: Canal;
    ultimo: string; minutos: number;
    estado: Juicio["estado"] | "apagado" | "caido";
    esperados: number | null; porHoraAhora: number | null;
    /** Callado por el tope fijo (su evento más nuevo de cualquier canal es más viejo que el techo). */
    porTecho: boolean;
};
