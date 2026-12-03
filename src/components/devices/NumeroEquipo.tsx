import { cn } from "@/lib/utils";

/**
 * El número de inventario de un equipo, como se muestra en las listas (3/12, lib/numero-equipo).
 * Chico y sin color: es un dato para ubicar el equipo, no un estado. Sin número todavía, no dibuja nada.
 */
export function NumeroEquipo({ n, className }: { n: number | null | undefined; className?: string }) {
    if (n == null) return null;
    return (
        <span className={cn("shrink-0 tabular-nums text-[10.5px] font-semibold text-muted-foreground", className)}
            title="Número de inventario: el mismo que sale en el exportado y el que se puede escribir en el equipo.">
            N.º {n}
        </span>
    );
}
