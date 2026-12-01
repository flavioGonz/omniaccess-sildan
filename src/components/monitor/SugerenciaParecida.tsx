"use client";

import { useState } from "react";
import { Check, Sparkles, X } from "lucide-react";
import { sileo as toast } from "sileo";
import { cn } from "@/lib/utils";
import { setEventPlate } from "@/app/actions/history";
import type { DelPadron } from "@/app/actions/matriculas-parecidas";
import type { Parecida } from "@/lib/chapas-parecidas";

/**
 * «¿Es SDH6448?» debajo de una lectura que no es de nadie (26/11, Nico: «a veces un carácter no se
 * detecta bien: tenemos que poder buscar las más parecidas y sugerir el auto correcto»).
 *
 * La sugerencia sale del padrón (lib/chapas-parecidas pesa las confusiones del OCR: 8/B, 0/O…) y
 * sólo aparece cuando hay UNA candidata clara. Se marca qué carácter cambia, para que el guardia lo
 * compare con la foto. No corrige sola: corregir pide un segundo toque, y entonces el acceso se
 * reevalúa como con «Cargar matrícula». Lo que había leído la cámara queda guardado en el evento.
 *
 * `verificada` (30/11): OmniVision releyó la foto y leyó LO MISMO que la cámara. Entonces la cámara
 * leyó bien y «Usar esta» escribiría en el evento una matrícula que no es la del vehículo. No se
 * ofrece corregir la lectura: se dice lo que se sabe. Medido en el lab, que una matrícula bien
 * leída se parezca a una del padrón es casualidad casi siempre (con un padrón de mentira salen tantas
 * como con el de verdad); cuando no lo es, lo que está mal es la matrícula cargada en el padrón, y
 * eso se corrige en la ficha de la persona, no en la lectura.
 */

const ROL: Record<string, string> = { RESIDENT: "Residente", STAFF: "Personal", PROVIDER: "Proveedor", VISITOR: "Visita", TEMPORARY_VISITOR: "Visita", WHITELISTED: "Residente" };

/** La chapa con los caracteres que cambian marcados. */
export function ChapaMarcada({ plate, distintas, className }: { plate: string; distintas: number[]; className?: string }) {
    return (
        <span className={cn("font-mono font-bold tracking-wider", className)}>
            {[...plate].map((c, i) => <span key={i} className={distintas.includes(i) ? "rounded-[3px] bg-[color-mix(in_oklab,var(--aviso)_30%,transparent)] px-px" : undefined}>{c}</span>)}
        </span>
    );
}

export function SugerenciaParecida({ eventId, sug, alCorregir, verificada }: { eventId: string; sug: Parecida<DelPadron>; alCorregir: (r: { plate: string; decision: string }) => void; verificada?: boolean }) {
    const [confirmar, setConfirmar] = useState(false);
    const [guardando, setGuardando] = useState(false);
    const quien = [sug.nombre, ROL[sug.rol] || null, sug.unidad].filter(Boolean).join(" · ");
    const parar = (e: React.SyntheticEvent) => e.stopPropagation();
    if (verificada) return (
        <span onClick={parar} onPointerDown={parar} className="mt-1 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-[6px] border border-border bg-muted/40 px-2 py-1 text-[11px] leading-none text-muted-foreground"
            title="OmniVision releyó la foto y leyó lo mismo que la cámara: la lectura está bien. Si este vehículo es de esa persona, lo que está mal es la matrícula cargada en el padrón: se corrige en su ficha.">
            <span>Bien leída. Se parece a</span>
            <ChapaMarcada plate={sug.plate} distintas={sug.distintas} className="text-[11px] text-foreground" />
            <span className="truncate" title={quien}>, de {quien}.</span>
            <span className="basis-full pt-0.5">Si es su vehículo, lo que hay que corregir es su matrícula en el padrón.</span>
        </span>
    );
    return (
        <span onClick={parar} onPointerDown={parar} className="mt-1 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-[6px] border border-[color-mix(in_oklab,var(--accion)_35%,transparent)] bg-[color-mix(in_oklab,var(--accion)_6%,transparent)] px-1.5 py-0.5 text-[10.5px]">
            <Sparkles size={11} className="shrink-0 text-[var(--accion)]" />
            <span className="text-muted-foreground">¿Es</span>
            <ChapaMarcada plate={sug.plate} distintas={sug.distintas} className="text-[11px] text-foreground" />
            <span className="text-muted-foreground">?</span>
            <span className="truncate text-blue-400" title={quien}>{quien}</span>
            {confirmar ? (
                <span className="inline-flex items-center gap-1">
                    <button type="button" disabled={guardando} onClick={async () => {
                        setGuardando(true);
                        try {
                            const r = await setEventPlate(eventId, sug.plate);
                            if (!r.ok) { toast.error({ title: "No se pudo corregir", description: r.error }); return; }
                            toast.success({ title: `Corregida a ${sug.plate}`, description: r.decision === "GRANT" ? "Es del padrón: el acceso quedó permitido." : "Se reevaluó el acceso." });
                            alCorregir({ plate: sug.plate, decision: r.decision });
                        } finally { setGuardando(false); setConfirmar(false); }
                    }} className="inline-flex h-5 items-center gap-0.5 rounded-[4px] bg-[var(--accion)] px-1.5 font-bold text-white disabled:opacity-60"><Check size={10} /> Corregir</button>
                    <button type="button" onClick={() => setConfirmar(false)} className="grid h-5 w-5 place-items-center rounded-[4px] text-muted-foreground hover:bg-accent" aria-label="No"><X size={10} /></button>
                </span>
            ) : (
                <button type="button" onClick={() => setConfirmar(true)} className="font-bold text-[var(--accion)] hover:underline" title="Corregir la lectura a esta matrícula del padrón">Usar esta</button>
            )}
        </span>
    );
}
