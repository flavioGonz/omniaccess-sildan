"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CameraOff, Maximize2, Minimize2, RotateCw } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Button } from "@/components/ui/button";
import { IconoTipo, SIN_AREA } from "@/components/devices/ArbolAreas";
import { BotonWebEquipo } from "@/components/devices/WebEquipo";
import { BotonReiniciar } from "@/components/devices/BotonReiniciar";
import { useFotosDeEquipos } from "@/components/devices/fotos-guardadas";
import type { AlertaEquipo } from "@/components/devices/AlertasFila";
import type { EstadoAreas } from "@/app/actions/areas";
import { edadDeFoto, esBaldosaGrande, SIN_FOTO, VIGENCIA_MS } from "@/lib/fotos-equipos-reglas";
import { cn } from "@/lib/utils";
import { motivoConocido, CLASE_DE, ROTULO_CLASE, ROTULO_MOTIVO, DETALLE_MOTIVO, type MotivoSalud } from "@/lib/salud-motivo";

/**
 * Dispositivos en grilla, con la última foto de cada cámara (1/12). Nico: «¿podés darle un tipo de
 * vista más similar a grilla bento, además de la lista? Así puedo ver las imágenes de las cámaras e
 * identificarlas rápido. No video en vivo, sino la última foto. Debe ser súper rápido».
 *
 * De dónde sale la velocidad:
 *  · la foto no se le pide a la cámara: es la guardada en el servidor (lib/fotos-equipos), achicada
 *    al ancho de la baldosa (15–40 KB), y con la fecha en la dirección el navegador la guarda;
 *  · las imágenes cargan a medida que entran en pantalla, en un recuadro que ya tiene su forma (nada
 *    se corre cuando llegan);
 *  · un solo pedido para saber qué fotos cambiaron, no uno por baldosa; y ningún reloj por baldosa.
 *
 * Grandes van las lectoras de los accesos y los equipos con una alerta abierta: lo que más se mira
 * y lo que pide atención. Y las que cada uno agrande: el botón de la esquina cambia el tamaño de esa
 * baldosa y se recuerda en este navegador (es cómo le gusta mirarla a quien mira, no un dato del
 * equipo). Tocar una baldosa abre lo mismo que tocar su fila en la lista.
 */
const CLAVE_TAMANOS = "devices.grilla.tamanos";
type Tamanos = Record<string, "g" | "n">;
type Equipo = { numero?: number | null; id: string; name: string; ip?: string | null; deviceType: string; brand?: string | null; trackAcceso?: boolean | null; location?: string | null };
const Baldosa = memo(function Baldosa({ d, foto, sinFoto, sacando, ahora, grande, enLinea, motivo, alertas, area, alAbrir, alTamano }: {
    d: Equipo; foto: number | null | undefined; sinFoto: boolean; sacando: boolean; ahora: number; grande: boolean;
    alTamano: (id: string, grande: boolean) => void;
    /** null = no se sabe todavía. */
    enLinea: boolean | null; /** Si no responde, por qué (lib/salud-motivo): sólo la falla de conexión va en rojo. */ motivo: MotivoSalud | null; alertas: number; area: string | null; alAbrir: (d: Equipo) => void;
}) {
    const tieneCamara = !SIN_FOTO.has(d.deviceType);
    const edad = foto ? edadDeFoto(foto, ahora || foto) : null;
    return (
        <div role="button" tabIndex={0} onClick={() => alAbrir(d)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alAbrir(d); } }}
            aria-label={`${d.name}${edad ? `, foto de ${edad.texto}` : ""}`}
            className={cn("group relative overflow-hidden rounded-[10px] bg-muted cursor-pointer outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-[var(--accion)] focus-visible:ring-offset-2",
                "aspect-video", grande && "sm:col-span-2 sm:row-span-2")}>
            {foto
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={`/api/devices/fotos/${d.id}?w=${grande ? 640 : 320}&v=${foto}`} alt="" loading="lazy" decoding="async" draggable={false}
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                : (
                    <span className="absolute inset-0 grid place-items-center text-muted-foreground">
                        <span className="flex flex-col items-center gap-1.5 text-[11.5px]">
                            {!tieneCamara ? <IconoTipo tipo={d.deviceType} size={22} /> : sinFoto ? <CameraOff size={20} /> : <Loader2 size={18} />}
                            {!tieneCamara ? "Sin cámara" : sinFoto ? "No dio foto" : sacando || foto === undefined ? "Sacando la foto…" : "Sin foto todavía"}
                        </span>
                    </span>
                )}
            {/* Arriba: cómo está el equipo y si tiene algo abierto. */}
            <span className="absolute left-2 top-2 flex items-center gap-1.5">
                <span title={enLinea == null ? "Todavía no se sabe si responde" : enLinea ? "Responde" : motivo ? `${ROTULO_MOTIVO[motivo]}. ${ROTULO_CLASE[CLASE_DE[motivo]]}. ${DETALLE_MOTIVO[motivo]}` : "No responde"}
                    className={cn("h-2 w-2 rounded-full ring-2 ring-black/30", enLinea == null ? "bg-white/60" : enLinea ? "bg-[var(--bien)]" : motivo && CLASE_DE[motivo] !== "conexion" ? "bg-[var(--aviso)]" : "bg-[var(--mal)]")} />
                {alertas > 0 && <span className="pleno-mal inline-flex h-[18px] items-center gap-1 rounded-full px-1.5 text-[10.5px] font-bold tabular-nums"><AlertTriangle size={10} /> {alertas}</span>}
            </span>
            <span className="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <BotonWebEquipo device={d} className="h-7 w-7 bg-black/55 text-white hover:bg-black/75 hover:text-white" />
                <BotonReiniciar device={d} className="h-7 w-7 bg-black/55 text-white hover:bg-black/75 hover:text-white" />
                <button type="button" onClick={() => alTamano(d.id, !grande)} title={grande ? "Achicar esta baldosa" : "Agrandar esta baldosa"} aria-label={grande ? `Achicar ${d.name}` : `Agrandar ${d.name}`}
                    className="hidden sm:grid h-7 w-7 place-items-center rounded-md bg-black/55 text-white hover:bg-black/75">{grande ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
            </span>
            {/* Abajo: quién es. Sobre la foto, en blanco con un degradé: se lee con cualquier imagen. */}
            <span className="absolute inset-x-0 bottom-0 flex items-end gap-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2.5 pb-2 pt-7">
                <span className="min-w-0 flex-1">
                    <span className={cn("block truncate font-semibold leading-tight text-white", grande ? "text-[14px]" : "text-[12.5px]")}>{d.name}</span>
                    <span className="mt-0.5 block truncate text-[11px] leading-tight text-white/70 tabular-nums">{[d.numero != null ? `N.º ${d.numero}` : null, d.ip, area].filter(Boolean).join(" · ")}</span>
                </span>
                {edad && <span className={cn("shrink-0 text-[10.5px] leading-tight tabular-nums", edad.vieja ? "font-semibold text-[color-mix(in_oklab,var(--aviso)_75%,#fff)]" : "text-white/60")} title={edad.vieja ? "La foto es vieja: la cámara no dio una nueva" : "De cuándo es la foto"}>{edad.texto}</span>}
            </span>
        </div>
    );
});

export function GrillaEquipos({ devices, areas, health = {}, alertasDe = {}, agrupar = true, alAbrir }: {
    devices: Equipo[]; areas: EstadoAreas; health?: Record<string, { reachable?: boolean; motivo?: string | null } | undefined>; alertasDe?: Record<string, AlertaEquipo[]>;
    /** Separar por área, con su nombre arriba (cuando se ven varias). */
    agrupar?: boolean;
    alAbrir: (d: Equipo) => void;
}) {
    const ids = useMemo(() => devices.filter((d) => !SIN_FOTO.has(d.deviceType)).map((d) => d.id).sort(), [devices]);
    const { fotos, sinFoto, sacando, falla, ahora, actualizar } = useFotosDeEquipos(ids);
    // El tamaño que eligió quien mira, por equipo; lo que no eligió sigue la regla (lectoras y alertas, grandes).
    const [tamanos, setTamanos] = useState<Tamanos>({});
    useEffect(() => { const t = setTimeout(() => { try { const v = JSON.parse(localStorage.getItem(CLAVE_TAMANOS) || "{}"); if (v && typeof v === "object") setTamanos(v); } catch { /* sin lo recordado: la regla */ } }, 0); return () => clearTimeout(t); }, []);
    const alTamano = useCallback((id: string, grande: boolean) => {
        setTamanos((antes) => { const n: Tamanos = { ...antes, [id]: grande ? "g" : "n" }; try { localStorage.setItem(CLAVE_TAMANOS, JSON.stringify(n)); } catch { /* no se recuerda, nada más */ } return n; });
    }, []);
    const esGrande = useCallback((d: Equipo) => (tamanos[d.id] ? tamanos[d.id] === "g" : esBaldosaGrande(d, alertasDe[d.id]?.length)), [tamanos, alertasDe]);
    const nombreArea = useMemo(() => new Map(areas.areas.map((a) => [a.id, a.nombre])), [areas.areas]);
    const areaDe = useCallback((id: string) => { const a = areas.equipos[id]; return a && nombreArea.has(a) ? a : SIN_AREA; }, [areas.equipos, nombreArea]);
    // Por área, en el orden de las áreas; adentro, las grandes primero y después por nombre.
    const grupos = useMemo(() => {
        const orden = (a: Equipo, b: Equipo) => Number(esGrande(b)) - Number(esGrande(a)) || a.name.localeCompare(b.name, "es", { numeric: true });
        if (!agrupar || !areas.areas.length) return [{ id: "", nombre: "", equipos: [...devices].sort(orden) }];
        const m = new Map<string, Equipo[]>();
        for (const d of devices) { const k = areaDe(d.id); m.set(k, [...(m.get(k) || []), d]); }
        const ids = [...areas.areas].sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre)).map((a) => a.id).filter((id) => m.has(id));
        if (m.has(SIN_AREA)) ids.push(SIN_AREA);
        return ids.map((id) => ({ id, nombre: id === SIN_AREA ? "Sin área" : nombreArea.get(id) || "Área", equipos: m.get(id)!.sort(orden) }));
    }, [devices, agrupar, areas.areas, areaDe, nombreArea, esGrande]);

    if (!devices.length) return <p className="rounded-[10px] border border-dashed border-border px-4 py-10 text-center text-[12.5px] text-muted-foreground">No hay equipos con estos filtros.</p>;
    const conFoto = ids.filter((id) => fotos[id]).length;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
                <span className="tabular-nums">{devices.length} equipo{devices.length === 1 ? "" : "s"}{ids.length ? ` · ${conFoto} de ${ids.length} con foto` : ""}</span>
                {sacando > 0 && <span className="inline-flex items-center gap-1.5 tabular-nums"><Loader2 size={12} /> sacando {sacando}…</span>}
                {falla && <span className="tono-aviso inline-flex items-center gap-1"><AlertTriangle size={12} /> El servidor no contestó: se ven las últimas que había.</span>}
                <span className="flex-1" />
                <span>Es la última foto guardada, no el vivo. Se renueva sola cada {Math.round(VIGENCIA_MS / 60_000)} min mientras mirás la grilla.</span>
                <Button type="button" variant="ghost" size="sm" onClick={actualizar} disabled={!ids.length} className="h-7 gap-1.5 px-2 text-[11.5px]" title="Pedirle una foto nueva a cada cámara de esta vista (de a pocas; como mucho una vez por minuto)"><RotateCw size={12} /> Actualizar</Button>
            </div>
            {grupos.map((g) => (
                <section key={g.id || "todos"} className="space-y-2">
                    {g.nombre && <h3 className="flex items-baseline gap-2 text-[12px] font-semibold text-foreground">{g.nombre}<span className="font-normal text-muted-foreground tabular-nums">{g.equipos.length}</span></h3>}
                    {/* Bento: columnas que se acomodan al ancho, y las grandes ocupan 2×2. `dense` rellena los huecos que dejan. */}
                    <div className="grid gap-2.5 [grid-auto-flow:dense] grid-cols-[repeat(auto-fill,minmax(210px,1fr))]">
                        {g.equipos.map((d) => {
                            const n = alertasDe[d.id]?.length || 0, h = health[d.id];
                            return <Baldosa key={d.id} d={d} foto={SIN_FOTO.has(d.deviceType) ? null : fotos[d.id]} sinFoto={sinFoto.has(d.id)} sacando={sacando > 0} ahora={ahora}
                                grande={esGrande(d)} alTamano={alTamano} enLinea={h ? !!h.reachable : null} motivo={h && !h.reachable ? motivoConocido(h.motivo) : null} alertas={n} area={agrupar ? null : (areaDe(d.id) === SIN_AREA ? null : nombreArea.get(areaDe(d.id)) || null)} alAbrir={alAbrir} />;
                        })}
                    </div>
                </section>
            ))}
        </div>
    );
}
