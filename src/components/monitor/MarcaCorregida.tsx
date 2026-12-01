"use client";

import { PencilLine } from "lucide-react";
import { Pista } from "@/components/ui/pista";
import { cn } from "@/lib/utils";

/**
 * «Corregida», pegada a la matrícula de un evento cuya lectura se corrigió (30/11, Nico: «se
 * corrigen, sí, pero indicando que fue corregida, sin perder lo que leyó»).
 *
 * Antes una matrícula corregida se veía igual que una leída: nada decía que la cámara había leído
 * otra cosa, y la lectura original no quedaba en ningún lado. La marca dice que hubo corrección; al
 * pasar el mouse, qué había leído la cámara y quién la corrigió.
 */
export type Corregida = { leida: string; a: string; por: "mano" | "omnivision" };

export function corregidaDe(porque: unknown): Corregida | null {
    const c = porque && typeof porque === "object" ? (porque as { corregida?: Partial<Corregida> }).corregida : null;
    return c && typeof c.leida === "string" && c.leida && typeof c.a === "string" ? { leida: c.leida, a: c.a, por: c.por === "omnivision" ? "omnivision" : "mano" } : null;
}

export function MarcaCorregida({ porque, className }: { porque: unknown; className?: string }) {
    const c = corregidaDe(porque);
    if (!c) return null;
    return (
        <Pista titulo="Matrícula corregida" ancho={260}
            texto={<span className="block">La cámara leyó <b className="font-mono tracking-wider">{c.leida}</b>. {c.por === "omnivision"
                ? "Se corrigió sola: OmniVision leyó esta matrícula en la misma foto y es de alguien del padrón."
                : "Se corrigió a mano."} La lectura original queda guardada en el evento.</span>}>
            <span className={cn("inline-flex cursor-help items-center gap-1 rounded px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider chip-info", className)}>
                <PencilLine size={9} /> Corregida
            </span>
        </Pista>
    );
}
