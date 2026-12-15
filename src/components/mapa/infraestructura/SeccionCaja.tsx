"use client";
/**
 * Una caja estanca y lo que tiene adentro (14/12, rehecho el 15/12 con su dibujo).
 *
 * Nico (15/12): «el drawer de caja metálica o plástica debe también ser similar [al del poste],
 * arriba la ilustración; permite abrir su puerta, y colocar dispositivos dentro». Y «con
 * ilustración las cajas también»: la caja montada en un poste se ve dibujada dentro del cajón del
 * poste, igual que la suelta en el suyo.
 *
 *  · Arriba, la caja dibujada (IlustracionCaja). Tocar la puerta la abre; adentro, cada equipo en
 *    el riel. Tocar uno lo elige acá y en la lista.
 *  · «Agregar adentro»: un toque por tipo pone el equipo en el riel y abre la puerta para verlo.
 *    El modelo y las bocas se completan en su fila, que se guarda al salir del campo.
 *  · Los equipos no son gestionables (switches y media converters sin administración): no se
 *    consultan por red, sólo se anota qué hay, para saber qué llevar cuando hay que cambiar uno.
 *
 * Todo se guarda al momento: no hay «Guardar» que olvidar.
 */
import { useState, type ReactNode } from "react";
import { Box, Cable, Plug, Server, Star, Trash2, X } from "lucide-react";
import { Cajon, CajonCerrar, CajonContenido } from "@/components/ui/cajon";
import { Input } from "@/components/ui/input";
import { MATERIALES_CAJA, ROTULO_EQUIPO, ROTULO_MATERIAL, TIPOS_EQUIPO, type TipoEquipo } from "@/lib/infraestructura";
import type { CajaInfra, EquipoInfra } from "@/lib/infraestructura-servidor";
import type { Infra, OpsInfra } from "./useInfraestructura";
import { IlustracionCaja } from "./ilustraciones/IlustracionCaja";
import { FotosDelLugar } from "./FotosDelLugar";
import { ConexionDelLugar } from "./ConexionDelLugar";
import { cn } from "@/lib/utils";

const rotulo = "text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground";
const ICONO: Record<TipoEquipo, typeof Box> = { switch: Server, media_converter: Cable, fuente: Plug, otro: Box };

function FilaEquipo({ e, cajaId, elegido, ops, alElegir }: { e: EquipoInfra; cajaId: string; elegido: boolean; ops: OpsInfra; alElegir: () => void }) {
    const [modelo, setModelo] = useState(e.modelo || "");
    const [puertos, setPuertos] = useState(e.puertos ? String(e.puertos) : "");
    const [cantidad, setCantidad] = useState(String(e.cantidad));
    const Icono = ICONO[e.tipo as TipoEquipo] || Box;
    // guardarEquipo con id reemplaza la fila entera: se manda todo, cambiado o no.
    const guardar = (cambio: Partial<{ modelo: string | null; puertos: number | null; cantidad: number }>) =>
        void ops.guardarEquipo(cajaId, { id: e.id, tipo: e.tipo, marca: e.marca, modelo: e.modelo, puertos: e.puertos, cantidad: e.cantidad, nota: e.nota, ...cambio });
    return (
        <div role="button" tabIndex={-1} onClick={alElegir}
            className={cn("flex items-center gap-2 rounded-[10px] border px-2 py-1.5 transition-colors",
                elegido ? "border-[var(--accion)] bg-[color-mix(in_srgb,var(--accion)_7%,transparent)]" : "border-transparent hover:bg-accent/50")}>
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Icono size={15} /></span>
            <span className="w-[92px] shrink-0 truncate text-[12.5px] font-semibold">{ROTULO_EQUIPO[e.tipo as TipoEquipo] || e.tipo}</span>
            <Input value={modelo} onChange={(x) => setModelo(x.target.value)} onClick={(x) => x.stopPropagation()} placeholder="Modelo" aria-label="Modelo"
                onBlur={() => { if (modelo.trim() !== (e.modelo || "")) guardar({ modelo: modelo.trim() || null }); }}
                className="h-8 min-w-0 flex-1 text-[12px]" />
            {e.tipo === "switch" && (
                <Input value={puertos} onChange={(x) => setPuertos(x.target.value.replace(/\D/g, ""))} onClick={(x) => x.stopPropagation()} placeholder="Bocas" aria-label="Bocas" inputMode="numeric"
                    onBlur={() => { const n = puertos ? Number(puertos) : null; if (n !== e.puertos) guardar({ puertos: n }); }}
                    className="h-8 w-[60px] text-[12px] tabular-nums" />
            )}
            <span className="text-[11px] text-muted-foreground">×</span>
            <Input value={cantidad} onChange={(x) => setCantidad(x.target.value.replace(/\D/g, ""))} onClick={(x) => x.stopPropagation()} aria-label="Cantidad" inputMode="numeric"
                onBlur={() => { const n = Math.max(1, Number(cantidad) || 1); setCantidad(String(n)); if (n !== e.cantidad) guardar({ cantidad: n }); }}
                className="h-8 w-[42px] px-1 text-center text-[12px] tabular-nums" />
            <button type="button" onClick={(x) => { x.stopPropagation(); void ops.borrarEquipo(e.id); }} aria-label={`Quitar ${ROTULO_EQUIPO[e.tipo as TipoEquipo] || "el equipo"}`}
                className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-[var(--mal)]"><Trash2 size={13} /></button>
        </div>
    );
}

/**
 * `hero`: el dibujo a todo el ancho, arriba de todo (cajón de la caja suelta). `tarjeta`: dentro del
 * cajón del poste, una tarjeta por caja con su dibujo más chico.
 */
export function SeccionCaja({ caja, ops, alBorrada, modo = "tarjeta", cabecera }: {
    caja: CajaInfra; ops: OpsInfra; alBorrada?: () => void; modo?: "tarjeta" | "hero";
    /** En modo hero: lo que va entre el dibujo y los equipos (título, fotos, conexión). */
    cabecera?: ReactNode;
}) {
    const [nombre, setNombre] = useState(caja.nombre);
    const [abierta, setAbierta] = useState(false);
    const [elegido, setElegido] = useState<string | null>(null);
    const hero = modo === "hero";

    const agregar = async (tipo: TipoEquipo) => {
        setAbierta(true);
        const r = await ops.guardarEquipo(caja.id, { tipo, modelo: null, puertos: tipo === "switch" ? 8 : null, cantidad: 1 });
        if (r.ok) setElegido(r.data.id);
    };

    const dibujo = (
        <div className={cn("mx-auto", hero ? "h-[260px] w-full max-w-[420px]" : "h-[190px] w-full max-w-[320px]")}>
            <IlustracionCaja material={caja.material} nombre={caja.nombre} abierta={abierta} elegido={elegido}
                alAlternar={() => setAbierta((v) => !v)} alElegir={setElegido} alAgregar={() => void agregar("switch")}
                equipos={caja.equipos.map((e) => ({ id: e.id, tipo: e.tipo, puertos: e.puertos, cantidad: e.cantidad, etiqueta: `${ROTULO_EQUIPO[e.tipo as TipoEquipo] || e.tipo}${e.modelo ? ` ${e.modelo}` : ""}` }))} />
        </div>
    );

    const controles = (
        <div className="flex flex-wrap items-center gap-2">
            <Input value={nombre} onChange={(e) => setNombre(e.target.value)} aria-label="Nombre de la caja"
                onBlur={() => { if (nombre.trim() && nombre.trim() !== caja.nombre) void ops.editarCaja(caja.id, { nombre: nombre.trim() }); else setNombre(caja.nombre); }}
                className="h-8 w-28 font-bold tabular-nums" />
            <div role="radiogroup" aria-label="Material" className="inline-flex h-8 items-center rounded-full bg-muted p-0.5">
                {MATERIALES_CAJA.map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={caja.material === m} onClick={() => caja.material !== m && ops.editarCaja(caja.id, { material: m })}
                        className={cn("h-7 rounded-full px-3 text-[12px] font-semibold transition-colors", caja.material === m ? "bg-background text-foreground ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
                        {ROTULO_MATERIAL[m]}
                    </button>
                ))}
            </div>
            <button type="button" onClick={() => setAbierta((v) => !v)} className="h-8 rounded-full border border-border px-3 text-[12px] font-semibold hover:bg-accent">
                {abierta ? "Cerrar la puerta" : "Abrir la puerta"}
            </button>
            <button type="button" onClick={() => ops.editarCaja(caja.id, { cabecera: !caja.cabecera })} aria-pressed={caja.cabecera}
                title="Cabecera: la caja a la que llega todo lo de su administración"
                className={cn("ml-auto size-8 grid place-items-center rounded-md hover:bg-accent", caja.cabecera ? "text-[var(--aviso)]" : "text-muted-foreground")}>
                <Star size={15} fill={caja.cabecera ? "currentColor" : "none"} />
            </button>
            <button type="button" onClick={async () => { const r = await ops.borrarCaja(caja.id); if (r.ok) alBorrada?.(); }} aria-label={`Borrar la caja ${caja.nombre}`}
                className="size-8 grid place-items-center rounded-md hover:bg-accent text-[var(--mal)]"><Trash2 size={14} /></button>
        </div>
    );

    const equipos = (
        <div className="space-y-2">
            {caja.cabecera && <p className="text-[11.5px] text-muted-foreground">Cabecera: hasta acá se sigue el recorrido de cada cámara.</p>}
            <div className="flex items-center justify-between">
                <h3 className={rotulo}>Adentro <span className="tabular-nums">· {caja.equipos.reduce((s, e) => s + e.cantidad, 0)}</span></h3>
            </div>
            <div className="space-y-1">
                {caja.equipos.map((e) => (
                    <FilaEquipo key={`${e.id}_${e.modelo}_${e.puertos}_${e.cantidad}`} e={e} cajaId={caja.id} elegido={elegido === e.id} ops={ops}
                        alElegir={() => { setElegido(e.id); setAbierta(true); }} />
                ))}
                {caja.equipos.length === 0 && <p className="px-1 text-[12px] text-muted-foreground">Sin equipos cargados.</p>}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="mr-1 text-[11.5px] text-muted-foreground">Agregar adentro:</span>
                {TIPOS_EQUIPO.map((t) => {
                    const Icono = ICONO[t];
                    return (
                        <button key={t} type="button" onClick={() => void agregar(t)}
                            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12px] font-semibold hover:bg-accent">
                            <Icono size={13} className="text-muted-foreground" /> {ROTULO_EQUIPO[t]}
                        </button>
                    );
                })}
            </div>
        </div>
    );

    if (hero) {
        return (
            <>
                <section className="border-b border-border bg-muted/30 px-6 pt-12 pb-5">{dibujo}</section>
                {cabecera}
                <section className="px-6 pt-5 pb-3">{controles}</section>
                <section className="px-6 pt-2 pb-6">{equipos}</section>
            </>
        );
    }
    return (
        <div className="overflow-hidden rounded-[10px] border border-border bg-card">
            <div className="bg-muted/30 px-3 pt-3 pb-2">{dibujo}</div>
            <div className="space-y-3 p-3">{controles}{equipos}</div>
        </div>
    );
}

/**
 * El cajón de una caja SUELTA (no montada en un poste): la de un poste se edita en el cajón de su
 * poste. Sin velo y sin cerrarse al tocar el mapa, como el de los puntos. Mismo orden que el del
 * poste: el dibujo arriba de todo, que se va con el scroll; los datos abajo.
 */
export function DrawerCaja({ caja, datos, ops, fotos, alAbrirGaleria, alCambiarFotos, alCerrar }: {
    caja: CajaInfra | null; datos: Infra; ops: OpsInfra;
    fotos?: number; alAbrirGaleria: (c: CajaInfra) => void; alCambiarFotos?: (c: CajaInfra, n: number) => void;
    alCerrar: () => void;
}) {
    return (
        <Cajon open={!!caja} modal={false} onOpenChange={(v) => { if (!v) alCerrar(); }}>
            {caja && (
                <CajonContenido ancho="intermedio" velo="tenue" sinCabecera titulo={`Caja ${caja.nombre}`}
                    descripcion={`${ROTULO_MATERIAL[caja.material as keyof typeof ROTULO_MATERIAL] || "Caja"} · suelta · ${caja.equipos.length} ${caja.equipos.length === 1 ? "equipo" : "equipos"}`}
                    onInteractOutside={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
                    <div className="relative h-full overflow-y-auto text-[13px]">
                        {/* La X queda a mano aunque el dibujo se vaya con el scroll. */}
                        <div className="sticky top-0 z-10 flex h-0 justify-end overflow-visible pr-4 pt-4">
                            <CajonCerrar asChild>
                                <button type="button" aria-label="Cerrar" className="size-8 grid place-items-center rounded-md bg-background/85 text-muted-foreground ring-1 ring-border hover:bg-accent hover:text-foreground"><X size={17} /></button>
                            </CajonCerrar>
                        </div>
                        <SeccionCaja key={`${caja.id}_${caja.nombre}`} caja={caja} ops={ops} alBorrada={alCerrar} modo="hero"
                            cabecera={(<>
                                <header className="px-6 pt-5">
                                    <h2 className="text-[19px] font-bold tracking-[-0.01em] leading-tight">Caja <span className="tabular-nums">{caja.nombre}</span></h2>
                                    <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                                        {ROTULO_MATERIAL[caja.material as keyof typeof ROTULO_MATERIAL] || "Caja"} · suelta · {caja.equipos.length} {caja.equipos.length === 1 ? "equipo" : "equipos"}{caja.cabecera ? " · cabecera" : ""}
                                    </p>
                                </header>
                                <FotosDelLugar clase="caja" id={caja.id} cuantas={fotos} alAbrirGaleria={() => alAbrirGaleria(caja)} alCambiar={(n) => alCambiarFotos?.(caja, n)} />
                                <ConexionDelLugar de={{ tipo: "caja", id: caja.id }} datos={datos} ops={ops} />
                            </>)} />
                    </div>
                </CajonContenido>
            )}
        </Cajon>
    );
}
