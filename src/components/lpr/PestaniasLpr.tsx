"use client";

import { useRouter } from "next/navigation";
import { FileSearch, Ghost, Tags } from "lucide-react";
import { Pestanias } from "@/components/ui/pestanias";

/**
 * Las tres vistas de Procesamiento LPR (28/11): qué leyó cada cámara, qué prefijos se leen de verdad,
 * y qué habría corregido el sistema. Son tres rutas y no tres paneles de una página porque la primera
 * tiene su socket en vivo y su tabla de miles de filas: no tiene por qué cargarse para mirar prefijos.
 */
export type VistaLpr = "lecturas" | "prefijos" | "sombra";
const RUTA: Record<VistaLpr, string> = { lecturas: "/admin/procesamiento-lpr", prefijos: "/admin/procesamiento-lpr/prefijos", sombra: "/admin/procesamiento-lpr/sombra" };

export function PestaniasLpr({ actual, pendientes }: { actual: VistaLpr; pendientes?: number }) {
    const router = useRouter();
    return (
        <Pestanias<VistaLpr> valor={actual} alElegir={(v) => { if (v !== actual) router.push(RUTA[v]); }}
            opciones={[
                { valor: "lecturas", rotulo: "Lecturas de cámara", icono: FileSearch, ayuda: "El registro de cada cámara LPR comparado con lo que recibió OmniAccess." },
                { valor: "prefijos", rotulo: "Prefijos", icono: Tags, ayuda: "Qué prefijos de matrícula se leen de verdad en este sitio, y qué dice el mapa de cada uno." },
                { valor: "sombra", rotulo: "Corrección en sombra", icono: Ghost, cuenta: pendientes, ayuda: "Las lecturas que el sistema habría corregido por su prefijo. No cambia nada: se revisan con la foto." },
            ]} />
    );
}
