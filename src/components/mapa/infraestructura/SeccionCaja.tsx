"use client";
/**
 * Una caja estanca y lo que tiene adentro (14/12). Vive dentro del drawer del poste donde está
 * montada, y sola para una caja suelta. Todo se guarda al momento: no hay «Guardar» que olvidar.
 *
 * Los equipos no son gestionables (switches y media converters sin administración): no se
 * consultan por red, sólo se anota qué hay, para saber qué llevar cuando hay que cambiar uno.
 */
import { useState } from "react";
import { Plus, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Cajon, CajonContenido } from "@/components/ui/cajon";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MATERIALES_CAJA, ROTULO_EQUIPO, ROTULO_MATERIAL, TIPOS_EQUIPO, type TipoEquipo } from "@/lib/infraestructura";
import type { CajaInfra } from "@/lib/infraestructura-servidor";
import type { OpsInfra } from "./useInfraestructura";
import { cn } from "@/lib/utils";

const chip = "h-7 px-3 rounded-full text-[12px] font-semibold border border-border";
const chipOn = "bg-[var(--accion)] text-white border-transparent";

export function SeccionCaja({ caja, ops, alBorrada }: { caja: CajaInfra; ops: OpsInfra; alBorrada?: () => void }) {
    const [nuevo, setNuevo] = useState<{ tipo: TipoEquipo; modelo: string; puertos: string; cantidad: string }>({ tipo: "switch", modelo: "", puertos: "", cantidad: "1" });
    const [nombre, setNombre] = useState(caja.nombre);

    const agregar = async () => {
        const r = await ops.guardarEquipo(caja.id, {
            tipo: nuevo.tipo, modelo: nuevo.modelo || null,
            puertos: nuevo.puertos ? Number(nuevo.puertos) : null, cantidad: Number(nuevo.cantidad) || 1,
        });
        if (r.ok) setNuevo({ tipo: nuevo.tipo, modelo: "", puertos: "", cantidad: "1" });
    };

    return (
        <div className="rounded-[10px] border border-border bg-card p-3 space-y-3">
            <div className="flex items-center gap-2">
                <Input value={nombre} onChange={(e) => setNombre(e.target.value)} aria-label="Nombre de la caja"
                    onBlur={() => { if (nombre.trim() && nombre.trim() !== caja.nombre) void ops.editarCaja(caja.id, { nombre: nombre.trim() }); else setNombre(caja.nombre); }}
                    className="h-8 w-28 font-bold tabular-nums" />
                <div className="flex gap-1.5" role="radiogroup" aria-label="Material">
                    {MATERIALES_CAJA.map((m) => (
                        <button key={m} role="radio" aria-checked={caja.material === m} onClick={() => caja.material !== m && ops.editarCaja(caja.id, { material: m })}
                            className={cn(chip, caja.material === m && chipOn)}>{ROTULO_MATERIAL[m]}</button>
                    ))}
                </div>
                <button onClick={() => ops.editarCaja(caja.id, { cabecera: !caja.cabecera })} aria-pressed={caja.cabecera}
                    title="Cabecera: la caja a la que llega todo lo de su administración"
                    className={cn("ml-auto size-8 grid place-items-center rounded-md hover:bg-accent", caja.cabecera ? "text-[var(--aviso)]" : "text-muted-foreground")}>
                    <Star size={15} fill={caja.cabecera ? "currentColor" : "none"} />
                </button>
                <button onClick={async () => { const r = await ops.borrarCaja(caja.id); if (r.ok) alBorrada?.(); }} aria-label={`Borrar la caja ${caja.nombre}`}
                    className="size-8 grid place-items-center rounded-md hover:bg-accent text-[var(--mal)]"><Trash2 size={14} /></button>
            </div>
            {caja.cabecera && <p className="text-[11.5px] text-muted-foreground -mt-1">Cabecera: hasta acá se sigue el recorrido de cada cámara.</p>}

            <div className="space-y-1.5">
                {caja.equipos.length === 0 && <p className="text-[12px] text-muted-foreground">Sin equipos cargados.</p>}
                {caja.equipos.map((e) => (
                    <div key={e.id} className="flex items-center gap-2 text-[12.5px]">
                        <span className="font-semibold">{ROTULO_EQUIPO[e.tipo as TipoEquipo] || e.tipo}</span>
                        <span className="text-muted-foreground truncate">{[e.marca, e.modelo].filter(Boolean).join(" ")}{e.puertos ? ` · ${e.puertos} puertos` : ""}</span>
                        {e.cantidad > 1 && <span className="tabular-nums text-muted-foreground">× {e.cantidad}</span>}
                        <button onClick={() => ops.borrarEquipo(e.id)} aria-label="Quitar el equipo" className="ml-auto size-6 grid place-items-center rounded-md hover:bg-accent text-muted-foreground"><Trash2 size={12} /></button>
                    </div>
                ))}
            </div>

            <div className="flex items-center gap-1.5">
                <Select value={nuevo.tipo} onValueChange={(v) => setNuevo((n) => ({ ...n, tipo: v as TipoEquipo }))}>
                    <SelectTrigger className="h-8 w-[140px] text-[12px]"><SelectValue /></SelectTrigger>
                    <SelectContent>{TIPOS_EQUIPO.map((t) => <SelectItem key={t} value={t}>{ROTULO_EQUIPO[t]}</SelectItem>)}</SelectContent>
                </Select>
                <Input value={nuevo.modelo} onChange={(e) => setNuevo((n) => ({ ...n, modelo: e.target.value }))} placeholder="Modelo" className="h-8 flex-1 min-w-0 text-[12px]" />
                <Input value={nuevo.puertos} onChange={(e) => setNuevo((n) => ({ ...n, puertos: e.target.value.replace(/\D/g, "") }))} placeholder="Ptos" inputMode="numeric" className="h-8 w-14 text-[12px] tabular-nums" />
                <Input value={nuevo.cantidad} onChange={(e) => setNuevo((n) => ({ ...n, cantidad: e.target.value.replace(/\D/g, "") }))} aria-label="Cantidad" inputMode="numeric" className="h-8 w-11 text-[12px] tabular-nums" />
                <Button size="icon-sm" onClick={agregar} aria-label="Agregar el equipo"><Plus size={14} /></Button>
            </div>
        </div>
    );
}

/**
 * El cajón de una caja SUELTA (no montada en un poste): la de un poste se edita en el cajón de su
 * poste. Sin velo y sin cerrarse al tocar el mapa, como el de los puntos.
 */
export function DrawerCaja({ caja, ops, alCerrar }: { caja: CajaInfra | null; ops: OpsInfra; alCerrar: () => void }) {
    return (
        <Cajon open={!!caja} modal={false} onOpenChange={(v) => { if (!v) alCerrar(); }}>
            {caja && (
                <CajonContenido ancho="angosto" velo="tenue" titulo={`Caja ${caja.nombre}`}
                    descripcion={`${ROTULO_MATERIAL[caja.material as keyof typeof ROTULO_MATERIAL] || "Caja"} · suelta · ${caja.equipos.length} ${caja.equipos.length === 1 ? "equipo" : "equipos"}`}
                    onInteractOutside={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
                    <div className="px-6 py-5 text-[13px]">
                        <SeccionCaja key={`${caja.id}_${caja.nombre}`} caja={caja} ops={ops} alBorrada={alCerrar} />
                    </div>
                </CajonContenido>
            )}
        </Cajon>
    );
}
