"use client";
/**
 * «Conexión»: de dónde le llega la red a este poste o caja, y qué sale de él (15/12).
 *
 * Nico: «debe indicar punto de conexión, es decir quién alimenta este poste». Se lee de los tramos
 * dibujados (lib/infraestructura-conexion): el que lo une con la cabecera va primero, marcado
 * «Alimenta»; abajo, una línea con hasta qué cabecera llega y en cuántos tramos. Sin tramos, se
 * dice que no llega — no se adivina.
 *
 * «Conectar a…» crea un tramo recto hasta una caja o un poste cercano (los más cercanos primero).
 * Si el recorrido real dobla, se le agregan las esquinas desde el mapa («Editar el recorrido»).
 */
import { useMemo, useState } from "react";
import { Cable, EthernetPort, Plug, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { candidatosDeConexion, conexionDe, type DatosConexion } from "@/lib/infraestructura-conexion";
import { ROTULO_ENLACE, TIPOS_ENLACE, type TipoEnlace } from "@/lib/infraestructura";
import type { Infra, OpsInfra } from "./useInfraestructura";
import { cn } from "@/lib/utils";

const rotulo = "text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground";
const metrosLegibles = (m: number | null) => (m == null ? "" : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`);

export function datosDeConexion(datos: Infra): DatosConexion {
    return {
        puntos: datos.puntos, camaras: datos.camaras,
        cajas: datos.red?.cajas || [], enlaces: datos.red?.enlaces || [],
    };
}

export function ConexionDelLugar({ de, datos, ops }: { de: { tipo: "punto" | "caja"; id: string }; datos: Infra; ops: OpsInfra }) {
    const d = useMemo(() => datosDeConexion(datos), [datos]);
    const con = useMemo(() => conexionDe(d, de), [d, de]);
    const [abierto, setAbierto] = useState(false);
    const [tipo, setTipo] = useState<TipoEnlace>("fibra");
    const candidatos = useMemo(() => (abierto ? candidatosDeConexion(d, de) : []), [abierto, d, de]);
    const puedeRed = datos.puede.red;
    const esCaja = de.tipo === "caja";

    return (
        <section className="px-6 pt-5 pb-1">
            <div className="mb-2 flex items-center justify-between">
                <h3 className={rotulo}>Conexión</h3>
                {puedeRed && (
                    <Popover open={abierto} onOpenChange={setAbierto}>
                        <PopoverTrigger asChild><Button size="sm" variant="ghost"><Plus size={14} /> Conectar a…</Button></PopoverTrigger>
                        <PopoverContent align="end" className="w-72 p-1.5">
                            <div role="radiogroup" aria-label="Tipo de tramo" className="mb-1.5 inline-flex h-8 w-full items-center rounded-full bg-muted p-0.5">
                                {TIPOS_ENLACE.map((t) => (
                                    <button key={t} type="button" role="radio" aria-checked={tipo === t} onClick={() => setTipo(t)}
                                        className={cn("h-7 flex-1 rounded-full text-[12px] font-semibold", tipo === t ? "bg-background text-foreground ring-1 ring-border" : "text-muted-foreground")}>
                                        {ROTULO_ENLACE[t]}
                                    </button>
                                ))}
                            </div>
                            <p className="px-2 pb-1 text-[11px] text-muted-foreground">Un tramo recto desde {esCaja ? "esta caja" : "este poste"}. Las esquinas se agregan en el mapa.</p>
                            {candidatos.length === 0 && <p className="px-2 py-2 text-[12px] text-muted-foreground">No hay cajas ni postes para conectar.</p>}
                            {candidatos.map((c) => (
                                <button key={c.tipo + c.id} type="button"
                                    onClick={async () => { setAbierto(false); await ops.crearEnlace({ tipo, desde: { tipo: c.tipo, id: c.id }, hasta: { tipo: de.tipo, id: de.id }, vertices: [] }); }}
                                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent">
                                    <span className="min-w-0 flex-1 truncate">{c.rotulo}</span>
                                    <span className="text-[11px] tabular-nums text-muted-foreground">{metrosLegibles(c.metros)}</span>
                                </button>
                            ))}
                        </PopoverContent>
                    </Popover>
                )}
            </div>

            {con.tramos.length === 0 ? (
                <div className="flex items-center gap-3 rounded-[10px] bg-muted/50 px-3 py-2.5">
                    <Plug size={16} className="shrink-0 text-muted-foreground" />
                    <p className="text-[12.5px] text-muted-foreground">
                        Todavía no se sabe de dónde le llega la red. {puedeRed ? "Conectalo a la caja o al poste que lo alimenta." : ""}
                    </p>
                </div>
            ) : (
                <div className="space-y-1">
                    {con.tramos.map((t) => (
                        <div key={t.enlaceId} className={cn("flex items-center gap-2.5 rounded-[10px] px-2.5 py-2", t.alimenta ? "bg-[color-mix(in_srgb,var(--accion)_7%,transparent)]" : "")}>
                            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                                {t.tipo === "fibra" ? <Cable size={15} /> : <EthernetPort size={15} />}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                    <span className="truncate font-semibold">{t.alimenta ? "Le llega de " : ""}{t.otro.rotulo}</span>
                                    {t.alimenta && <span className="chip-info shrink-0 rounded-full px-2 py-px text-[10.5px] font-semibold">Alimenta</span>}
                                </div>
                                <div className="truncate text-[11.5px] text-muted-foreground">
                                    {ROTULO_ENLACE[t.tipo as TipoEnlace] || t.tipo}{t.metros != null ? ` · ${metrosLegibles(t.metros)} aprox.` : ""}{t.propio ? ` · desde ${t.propio}` : ""}
                                </div>
                            </div>
                            {puedeRed && (
                                <button type="button" onClick={() => void ops.borrarEnlace(t.enlaceId)} aria-label={`Borrar el tramo a ${t.otro.rotulo}`}
                                    className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-[var(--mal)]"><Trash2 size={13} /></button>
                            )}
                        </div>
                    ))}
                    <p className="px-1 pt-1 text-[11.5px] text-muted-foreground">
                        {con.cabecera
                            ? con.cabecera.tramos === 0 ? "Esta caja es la cabecera."
                                : `Llega a la cabecera (${con.cabecera.nombre}) en ${con.cabecera.tramos} ${con.cabecera.tramos === 1 ? "tramo" : "tramos"}${con.cabecera.metros != null ? `, ${metrosLegibles(con.cabecera.metros)} aprox.` : "."}`
                            : "No llega a ninguna cabecera: falta dibujar algún tramo, o marcar la caja cabecera."}
                    </p>
                </div>
            )}
        </section>
    );
}
