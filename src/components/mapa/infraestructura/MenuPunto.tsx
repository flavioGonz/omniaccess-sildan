"use client";
/**
 * El menú contextual de un punto de instalación (14/12).
 *
 * Antes listaba las cuatro administraciones más «Sin administración» como opciones sueltas: la
 * mitad del menú era para una decisión que se toma una vez. Ahora la administración ocupa UNA
 * fila —su color, su nombre y un lápiz— y el lápiz despliega el selector ahí mismo. Lo que se
 * hace seguido (centrar, galería, editar, ver vivo) queda arriba y a mano.
 */
import { useState } from "react";
import { Check, Images, MapPin, Move, Pencil, Radio, SlidersHorizontal, Trash2 } from "lucide-react";
import { COLOR_SIN_ADMINISTRACION, type AdministracionDelMapa } from "@/lib/administracion-color";
import { ROTULO_TIPO_PUNTO, esTipoPunto } from "@/lib/infraestructura";
import type { PuntoInfra } from "@/lib/infraestructura-servidor";

const fila = "w-full text-left px-3 py-1.5 hover:bg-accent flex items-center gap-2";

export function MenuPunto({
    punto, administraciones, camaras, fotos, hayVivo, puedeEditar,
    alCentrar, alGaleria, alEditar, alVivo, alCambiarAdmin, alMover, alBorrar,
}: {
    punto: PuntoInfra;
    administraciones: AdministracionDelMapa[];
    camaras: number;
    fotos: number;
    hayVivo: boolean;
    puedeEditar: boolean;
    alCentrar: () => void;
    alGaleria: () => void;
    alEditar: () => void;
    alVivo: () => void;
    alCambiarAdmin: (id: string | null) => void;
    alMover: () => void;
    alBorrar: () => void;
}) {
    const [eligiendo, setEligiendo] = useState(false);
    const actual = administraciones.find((a) => a.id === punto.administracionId) || null;
    const tipo = esTipoPunto(punto.tipo) ? ROTULO_TIPO_PUNTO[punto.tipo] : "Punto";

    const opcion = (id: string | null, rotulo: string, color: string, sigla?: string) => {
        const marcada = (actual?.id ?? null) === id;
        return (
            <button key={id || "sin"} role="menuitemradio" aria-checked={marcada} onClick={() => { alCambiarAdmin(id); setEligiendo(false); }} className={fila}>
                <span aria-hidden className="size-3 shrink-0 rounded-[4px] ring-1 ring-white/30" style={{ background: color }} />
                <span className="min-w-0 truncate">{rotulo}</span>
                {sigla && <span className="text-[10.5px] text-muted-foreground tabular-nums">{sigla}</span>}
                {marcada && <Check size={13} className="ml-auto shrink-0 text-[var(--accion)]" />}
            </button>
        );
    };

    return (
        <>
            <div className="px-3 pt-1 pb-0.5 text-[11px] font-bold text-foreground truncate">
                {tipo} #{punto.n}{camaras ? <span className="font-semibold text-muted-foreground"> · {camaras} {camaras === 1 ? "cámara" : "cámaras"}</span> : null}
            </div>
            <button onClick={alCentrar} className={fila}><MapPin size={13} /> Centrar acá</button>
            <button onClick={alGaleria} className={fila}><Images size={13} /> Galería{fotos ? <span className="ml-auto text-[10.5px] text-muted-foreground tabular-nums">{fotos}</span> : null}</button>
            {puedeEditar && <button onClick={alEditar} className={fila}><SlidersHorizontal size={13} /> Editar punto</button>}
            {hayVivo && <button onClick={alVivo} className={fila}><Radio size={13} className="text-red-400" /> Ver vivo</button>}

            <div className="h-px bg-border my-1" />
            {/* La administración: una fila. El lápiz despliega el selector acá mismo. */}
            <div className="px-3 py-1.5 flex items-center gap-2">
                <span aria-hidden className="size-3 shrink-0 rounded-[4px] ring-1 ring-white/30" style={{ background: actual?.color || COLOR_SIN_ADMINISTRACION }} />
                <span className="min-w-0 flex-1 truncate">{actual ? actual.nombre : "Sin administración"}</span>
                {actual && <span className="text-[10.5px] text-muted-foreground tabular-nums">{actual.sigla}</span>}
                {puedeEditar && (
                    <button onClick={() => setEligiendo((v) => !v)} aria-expanded={eligiendo} aria-label="Cambiar la administración"
                        className="size-6 shrink-0 grid place-items-center rounded-md hover:bg-accent text-muted-foreground hover:text-foreground">
                        <Pencil size={12} />
                    </button>
                )}
            </div>
            {eligiendo && (
                <div role="menu" className="mx-2 mb-1 rounded-md bg-muted/60 py-0.5">
                    {administraciones.map((a) => opcion(a.id, a.nombre, a.color, a.sigla))}
                    {opcion(null, "Sin administración", COLOR_SIN_ADMINISTRACION)}
                </div>
            )}

            {puedeEditar && (<>
                <div className="h-px bg-border my-1" />
                <button onClick={alMover} className={fila}><Move size={13} /> Mover (arrastrar)</button>
                <button onClick={alBorrar} className={`${fila} text-red-400`}><Trash2 size={13} /> Borrar</button>
            </>)}
        </>
    );
}
