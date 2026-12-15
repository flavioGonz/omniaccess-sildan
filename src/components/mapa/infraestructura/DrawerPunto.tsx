"use client";
/**
 * «Editar punto» (14/12, rehecho el 15/12): el único lugar donde se edita un poste.
 *
 * Nico (15/12): «este drawer debe ser premium, falta ordenarlo, mejorar los elementos, controles,
 * ubicaciones». Antes era un formulario de arriba abajo (tipo, select, nota, campos de número y
 * rumbo, select de 74 equipos). Ahora, en este orden:
 *
 *  1. El objeto, ARRIBA DE TODO (Nico, 15/12: «el dibujo debe ir arriba del todo, y scroll down
 *     cuando hacés scroll; los datos al pie, no arriba, así se luce la ilustración»): el poste
 *     dibujado con sus cámaras y su caja, y al lado la vista desde arriba donde se APUNTA
 *     arrastrando (no hay campo de grados). Tocar una cámara en cualquiera de los dos la elige en
 *     los dos, en la lista y en el mapa. Todo el cajón scrollea: el dibujo se va hacia arriba.
 *  2. Qué es («Poste #51»), su administración como chip con color y poste/columna, debajo.
 *  3. Fotos (pegar con Ctrl+V las sube a la galería del poste) y Conexión: de dónde le llega la
 *     red, leído de los tramos dibujados.
 *  4. Cámaras: una fila compacta por cámara (número, equipo con buscador, estado en vivo, hacia
 *     dónde mira, y un menú para lo poco frecuente). Agregar abre una fila en el lugar.
 *  5. Cajas (con el permiso de la red), cada una dibujada con su puerta, y la nota, que es lo que menos se toca, al final.
 *
 * Sin velo y sin cerrarse al tocar el mapa: el mapa sigue de uso detrás. Cada cambio se guarda
 * al momento; los que se hacen arrastrando o quitando ofrecen «Deshacer» unos segundos.
 */
import { useMemo, useState } from "react";
import { sileo as toast } from "sileo";
import { Check, ChevronDown, MoreHorizontal, Plus, Trash2, X } from "lucide-react";
import { Cajon, CajonCerrar, CajonContenido } from "@/components/ui/cajon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
    DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { COLOR_SIN_ADMINISTRACION, tintaSobre, type AdministracionDelMapa } from "@/lib/administracion-color";
import { MATERIALES_CAJA, ROTULO_MATERIAL, ROTULO_TIPO_PUNTO, TIPOS_PUNTO } from "@/lib/infraestructura";
import { cardinal } from "@/lib/apuntar";
import type { CamaraInfra } from "@/lib/infraestructura-servidor";
import type { Infra, OpsInfra } from "./useInfraestructura";
import type { SeleccionInfra } from "./CapaPuntos";
import { SeccionCaja } from "./SeccionCaja";
import { FotosDelLugar } from "./FotosDelLugar";
import { ConexionDelLugar } from "./ConexionDelLugar";
import { ComboEquipo, type Equipo } from "./ComboEquipo";
import { IlustracionPoste } from "./ilustraciones/IlustracionPoste";
import { VistaAerea } from "./ilustraciones/VistaAerea";
import { cn } from "@/lib/utils";

const rotulo = "text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground";
const SIN = "__sin__";

/** El estado en vivo de una cámara: sin equipo, sin dato, en línea o caída. Es ESTADO: usa los tonos. */
function estadoDe(c: CamaraInfra): { tono: "bien" | "mal" | "quieto" | "aviso"; texto: string } {
    if (!c.deviceId) return { tono: "aviso", texto: "Falta en el sistema" };
    if (c.enLinea == null) return { tono: "quieto", texto: "Sin dato" };
    return c.enLinea ? { tono: "bien", texto: "En línea" } : { tono: "mal", texto: "Caída" };
}

function Numero({ c, color, alCambiar }: { c: CamaraInfra; color: string; alCambiar: (n: number) => Promise<boolean> }) {
    const [editando, setEditando] = useState(false);
    const [v, setV] = useState(String(c.numero));
    if (editando) {
        return (
            <Input autoFocus value={v} inputMode="numeric" aria-label="Número físico" onClick={(e) => e.stopPropagation()}
                onChange={(e) => setV(e.target.value.replace(/\D/g, ""))}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setV(String(c.numero)); setEditando(false); } }}
                onBlur={async () => { const n = Number(v); if (n && n !== c.numero && !(await alCambiar(n))) setV(String(c.numero)); setEditando(false); }}
                className="h-8 w-[58px] px-2 text-center font-bold tabular-nums" />
        );
    }
    return (
        <button type="button" title="Cambiar el número físico" onClick={(e) => { e.stopPropagation(); setEditando(true); }}
            className="h-8 min-w-[42px] px-2 rounded-md text-[13px] font-extrabold tabular-nums" style={{ background: color, color: tintaSobre(color) }}>
            {c.numero}
        </button>
    );
}

function FilaCamara({ c, equipos, ocupados, admins, colorPunto, elegida, ops, alElegir, alQuitar }: {
    c: CamaraInfra; equipos: Equipo[]; ocupados: Map<string, number>; admins: AdministracionDelMapa[];
    colorPunto: string; elegida: boolean; ops: OpsInfra; alElegir: () => void; alQuitar: () => void;
}) {
    const adm = admins.find((a) => a.id === c.administracionId);
    const color = adm?.color || colorPunto;
    const est = estadoDe(c);
    return (
        <div role="button" tabIndex={-1} onClick={alElegir}
            className={cn("flex items-center gap-2 rounded-[10px] border px-2 py-1.5 transition-colors",
                elegida ? "border-[var(--accion)] bg-[color-mix(in_srgb,var(--accion)_7%,transparent)]" : "border-transparent hover:bg-accent/50")}>
            <Numero c={c} color={color} alCambiar={async (n) => (await ops.editarCamara(c.id, { numero: n })).ok} />
            <div className="min-w-0 flex-1" onClick={(e) => e.stopPropagation()}>
                <ComboEquipo valor={c.deviceId} equipos={equipos} ocupados={ocupados} numeroPropio={c.numero} className="w-full"
                    alElegir={(d) => void ops.enlazarEquipo(c.id, d)} />
            </div>
            <span className={cn("hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap", `tono-${est.tono}`)} title={est.texto}>
                <span aria-hidden className="size-1.5 rounded-full" style={{ background: `var(--${est.tono})` }} />{est.texto}
            </span>
            <span className="w-[62px] text-right text-[11.5px] tabular-nums text-muted-foreground" title="Hacia dónde mira">
                {c.rumbo == null ? "Sin orientar" : `${c.rumbo}° ${cardinal(c.rumbo)}`}
            </span>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button type="button" onClick={(e) => e.stopPropagation()} aria-label={`Más opciones de la cámara ${c.numero}`}
                        className="size-8 shrink-0 grid place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><MoreHorizontal size={15} /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                            <span aria-hidden className="size-3 rounded-[4px]" style={{ background: color }} /> Administración
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                            <DropdownMenuRadioGroup value={c.administracionId || SIN} onValueChange={(v) => void ops.editarCamara(c.id, { administracionId: v === SIN ? null : v })}>
                                {admins.map((a) => (
                                    <DropdownMenuRadioItem key={a.id} value={a.id}><span aria-hidden className="size-3 rounded-[4px]" style={{ background: a.color }} />{a.nombre}</DropdownMenuRadioItem>
                                ))}
                                <DropdownMenuRadioItem value={SIN}><span aria-hidden className="size-3 rounded-[4px]" style={{ background: COLOR_SIN_ADMINISTRACION }} />Sin administración</DropdownMenuRadioItem>
                            </DropdownMenuRadioGroup>
                        </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    {c.rumbo != null && <DropdownMenuItem onSelect={() => void ops.ajustarCamara(c.id, { rumbo: null })}>Quitar la orientación</DropdownMenuItem>}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={alQuitar}><Trash2 size={14} /> Quitar del punto</DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    );
}

export function DrawerPunto({
    puntoId, datos, ops, administraciones, equipos, legado, seleccion, alElegir, alCerrar, fotos, alAbrirGaleria, alCambiarFotos,
}: {
    puntoId: string | null;
    datos: Infra;
    ops: OpsInfra;
    administraciones: AdministracionDelMapa[];
    equipos: Equipo[];
    /** Equipos enlazados a este punto en el mapa viejo (BARRIO_MAP.puntos[].deviceIds), sin número. */
    legado: string[];
    seleccion: SeleccionInfra;
    alElegir: (s: SeleccionInfra) => void;
    alCerrar: () => void;
    /** Cuántas fotos cuenta el mapa para este punto (para releer la tira cuando cambia). */
    fotos?: number;
    alAbrirGaleria: (puntoId: string, nombre: string) => void;
    alCambiarFotos?: (puntoId: string, n: number) => void;
}) {
    const p = datos.puntos.find((x) => x.id === puntoId) || null;
    const camaras = useMemo(() => datos.camaras.filter((c) => c.puntoId === puntoId), [datos.camaras, puntoId]);
    const cajas = useMemo(() => (datos.red?.cajas || []).filter((c) => c.puntoId === puntoId), [datos.red, puntoId]);
    const ocupados = useMemo(() => new Map(datos.camaras.filter((c) => c.deviceId).map((c) => [c.deviceId as string, c.numero])), [datos.camaras]);
    const [agregando, setAgregando] = useState(false);
    const [nueva, setNueva] = useState<{ numero: string; deviceId: string | null }>({ numero: "", deviceId: null });
    const [nota, setNota] = useState<string | null>(null);
    const [admAbierto, setAdmAbierto] = useState(false);
    const adm = administraciones.find((a) => a.id === p?.administracionId);
    const colorPunto = adm?.color || COLOR_SIN_ADMINISTRACION;
    const pendientes = legado.filter((d) => !ocupados.has(d));
    const nombreDe = (id: string) => equipos.find((e) => e.id === id)?.name || "Equipo";
    const colorDe = (c: CamaraInfra) => administraciones.find((a) => a.id === c.administracionId)?.color || colorPunto;
    const elegidaId = seleccion?.tipo === "camara" ? seleccion.id : null;

    const agregar = async (deviceId?: string) => {
        if (!p) return;
        const numero = Number(nueva.numero);
        if (!numero) { document.getElementById("nueva-camara-numero")?.focus(); return; }
        const r = await ops.crearCamara({ puntoId: p.id, numero, deviceId: deviceId ?? nueva.deviceId });
        if (r.ok) { setNueva({ numero: "", deviceId: null }); setAgregando(false); alElegir({ tipo: "camara", id: r.data.id }); }
    };
    const quitar = async (c: CamaraInfra) => {
        const r = await ops.borrarCamara(c.id);
        if (!r.ok || !p) return;
        toast.action({
            title: `Cámara ${c.numero} quitada`, duration: 6000,
            button: {
                title: "Deshacer", onClick: async () => {
                    const de = await ops.crearCamara({ puntoId: p.id, numero: c.numero, deviceId: c.deviceId, rumbo: c.rumbo, administracionId: c.administracionId });
                    if (de.ok && (c.fov != null || c.alcance != null)) await ops.editarCamara(de.data.id, { fov: c.fov, alcance: c.alcance });
                },
            },
        });
    };

    return (
        <Cajon open={!!p} modal={false} onOpenChange={(v) => { if (!v) alCerrar(); }}>
            {p && (
                <CajonContenido ancho="intermedio" velo="tenue" sinCabecera
                    titulo={`${ROTULO_TIPO_PUNTO[p.tipo as keyof typeof ROTULO_TIPO_PUNTO] || "Punto"} #${p.n}`}
                    descripcion={`${adm ? adm.nombre : "Sin administración"} · ${camaras.length} ${camaras.length === 1 ? "cámara" : "cámaras"}`}
                    // El mapa sigue de uso mientras esto está abierto: tocarlo no lo cierra.
                    onInteractOutside={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
                    <div className="flex h-full flex-col text-[13px]">
                        <div className="relative min-h-0 flex-1 overflow-y-auto">
                            {/* La X queda a mano aunque el dibujo se vaya con el scroll. */}
                            <div className="sticky top-0 z-10 flex h-0 justify-end overflow-visible pr-4 pt-4">
                                <CajonCerrar asChild>
                                    <button type="button" aria-label="Cerrar" className="size-8 grid place-items-center rounded-md bg-background/85 text-muted-foreground ring-1 ring-border hover:bg-accent hover:text-foreground"><X size={17} /></button>
                                </CajonCerrar>
                            </div>
                            {/* 1 · El objeto, arriba de todo: el poste y hacia dónde mira cada cámara */}
                            <section className="grid grid-cols-1 sm:grid-cols-[180px_1fr] items-center gap-4 border-b border-border bg-muted/30 px-6 pt-12 pb-5">
                                <div className="mx-auto h-[250px] w-[180px]">
                                    <IlustracionPoste tipo={p.tipo} cajas={datos.puede.red ? cajas.map((k) => ({ id: k.id, material: k.material, nombre: k.nombre })) : []}
                                        alElegir={(id) => alElegir({ tipo: "camara", id })}
                                        camaras={camaras.map((c) => {
                                            const est = estadoDe(c);
                                            return {
                                                id: c.id, numero: c.numero, color: colorDe(c), elegida: c.id === elegidaId,
                                                estado: est.tono === "aviso" ? "quieto" : est.tono, etiqueta: `Cámara ${c.numero}: ${c.deviceName || "sin equipo en el sistema"}, ${est.texto.toLowerCase()}`,
                                            };
                                        })} />
                                </div>
                                <VistaAerea
                                    conos={camaras.map((c) => ({ id: c.id, numero: c.numero, color: colorDe(c), rumbo: c.rumbo, fov: c.fov, alcance: c.alcance, elegida: c.id === elegidaId }))}
                                    alElegir={(id) => alElegir({ tipo: "camara", id })}
                                    alCambiar={(id, v, antes, origen) => {
                                        const c = camaras.find((x) => x.id === id);
                                        void ops.ajustarCamara(id, v);
                                        if (origen === "arrastre" && c) {
                                            toast.action({
                                                title: v.fov != null && v.rumbo == null ? `Cámara ${c.numero}: apertura ${v.fov}°` : `Cámara ${c.numero} mira al ${cardinal(v.rumbo ?? antes.rumbo)} (${v.rumbo ?? antes.rumbo}°)`,
                                                duration: 6000,
                                                button: { title: "Deshacer", onClick: () => void ops.ajustarCamara(id, { rumbo: c.rumbo, fov: c.fov, alcance: c.alcance }) },
                                            });
                                        }
                                    }} />
                            </section>

                            {/* 2 · Qué es: debajo del dibujo */}
                            <header className="px-6 pt-5 pb-1">
                                <div className="flex items-start gap-3">
                                    <div className="min-w-0 flex-1">
                                        <h2 className="text-[19px] font-bold tracking-[-0.01em] leading-tight">
                                            {ROTULO_TIPO_PUNTO[p.tipo as keyof typeof ROTULO_TIPO_PUNTO] || "Punto"} <span className="tabular-nums">#{p.n}</span>
                                        </h2>
                                        <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                                            {camaras.length} {camaras.length === 1 ? "cámara" : "cámaras"}{datos.puede.red ? ` · ${cajas.length} ${cajas.length === 1 ? "caja" : "cajas"}` : ""}{p.nota ? ` · ${p.nota}` : ""}
                                        </p>
                                    </div>
                                </div>
                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                    <Popover open={admAbierto} onOpenChange={setAdmAbierto}>
                                        <PopoverTrigger asChild>
                                            <button type="button" className="h-8 inline-flex items-center gap-2 rounded-full border border-border pl-2.5 pr-2 text-[12.5px] font-semibold hover:bg-accent">
                                                <span aria-hidden className="size-3 rounded-full ring-1 ring-white/30" style={{ background: colorPunto }} />
                                                {adm ? adm.nombre : "Sin administración"}
                                                <ChevronDown size={13} className="text-muted-foreground" />
                                            </button>
                                        </PopoverTrigger>
                                        <PopoverContent align="start" className="w-60 p-1">
                                            {[...administraciones, null].map((a) => {
                                                const marcada = (a?.id ?? null) === (p.administracionId ?? null);
                                                return (
                                                    <button key={a?.id || "sin"} type="button" role="menuitemradio" aria-checked={marcada}
                                                        onClick={() => { setAdmAbierto(false); if (!marcada) void ops.editarPunto(p.id, { administracionId: a?.id ?? null }); }}
                                                        className="w-full flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-accent">
                                                        <span aria-hidden className="size-3 rounded-[4px]" style={{ background: a?.color || COLOR_SIN_ADMINISTRACION }} />
                                                        <span className="flex-1 truncate">{a ? a.nombre : "Sin administración"}</span>
                                                        {a?.sigla && <span className="text-[11px] text-muted-foreground tabular-nums">{a.sigla}</span>}
                                                        {marcada && <Check size={13} className="text-[var(--accion)]" />}
                                                    </button>
                                                );
                                            })}
                                        </PopoverContent>
                                    </Popover>
                                    <div role="radiogroup" aria-label="Tipo" className="inline-flex h-8 items-center rounded-full bg-muted p-0.5">
                                        {TIPOS_PUNTO.map((t) => (
                                            <button key={t} type="button" role="radio" aria-checked={p.tipo === t} onClick={() => p.tipo !== t && ops.editarPunto(p.id, { tipo: t })}
                                                className={cn("h-7 rounded-full px-3.5 text-[12px] font-semibold transition-colors", p.tipo === t ? "bg-background text-foreground ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
                                                {ROTULO_TIPO_PUNTO[t]}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </header>

                            {/* 3 · Fotos y conexión */}
                            <FotosDelLugar clase="punto" id={p.id} cuantas={fotos} alAbrirGaleria={() => alAbrirGaleria(p.id, `${ROTULO_TIPO_PUNTO[p.tipo as keyof typeof ROTULO_TIPO_PUNTO] || "Punto"} #${p.n}`)}
                                alCambiar={(n) => alCambiarFotos?.(p.id, n)} />
                            {datos.red && <ConexionDelLugar de={{ tipo: "punto", id: p.id }} datos={datos} ops={ops} />}

                            {/* 4 · Cámaras */}
                            <section className="px-6 pt-5 pb-2">
                                <div className="mb-2 flex items-center justify-between">
                                    <h3 className={rotulo}>Cámaras <span className="tabular-nums">· {camaras.length}</span></h3>
                                    {!agregando && <Button size="sm" variant="ghost" onClick={() => setAgregando(true)}><Plus size={14} /> Agregar</Button>}
                                </div>
                                <div className="space-y-1">
                                    {camaras.map((c) => (
                                        <FilaCamara key={c.id} c={c} equipos={equipos} ocupados={ocupados} admins={administraciones} colorPunto={colorPunto}
                                            elegida={c.id === elegidaId} ops={ops} alElegir={() => alElegir({ tipo: "camara", id: c.id })} alQuitar={() => void quitar(c)} />
                                    ))}
                                    {camaras.length === 0 && !agregando && (
                                        <button type="button" onClick={() => setAgregando(true)}
                                            className="w-full rounded-[10px] border border-dashed border-border px-4 py-5 text-center text-muted-foreground hover:bg-accent/50">
                                            <span className="block font-semibold text-foreground">Este poste todavía no tiene cámaras</span>
                                            <span className="block text-[12px]">Agregá la primera con su número físico.</span>
                                        </button>
                                    )}
                                    {agregando && (
                                        <div className="flex items-center gap-2 rounded-[10px] border border-[var(--accion)] px-2 py-1.5">
                                            <Input id="nueva-camara-numero" autoFocus value={nueva.numero} inputMode="numeric" placeholder="N°" aria-label="Número físico de la cámara nueva"
                                                onChange={(e) => setNueva((n) => ({ ...n, numero: e.target.value.replace(/\D/g, "") }))}
                                                onKeyDown={(e) => { if (e.key === "Enter") void agregar(); if (e.key === "Escape") setAgregando(false); }}
                                                className="h-8 w-[58px] px-2 text-center font-bold tabular-nums" />
                                            <ComboEquipo valor={nueva.deviceId} equipos={equipos} ocupados={ocupados} className="min-w-0 flex-1" alElegir={(d) => setNueva((n) => ({ ...n, deviceId: d }))} />
                                            <Button size="sm" onClick={() => void agregar()} disabled={!nueva.numero}>Agregar</Button>
                                            <button type="button" onClick={() => setAgregando(false)} aria-label="Cancelar" className="size-8 grid place-items-center rounded-md text-muted-foreground hover:bg-accent"><X size={15} /></button>
                                        </div>
                                    )}
                                </div>
                                {pendientes.length > 0 && (
                                    <div className="mt-3 rounded-[10px] bg-muted/50 px-3 py-2.5">
                                        <p className="text-[12px] text-muted-foreground">Enlazados antes a este poste, todavía sin número físico:</p>
                                        {pendientes.map((d) => (
                                            <div key={d} className="mt-1.5 flex items-center gap-2 text-[12.5px]">
                                                <span className="min-w-0 flex-1 truncate font-semibold">{nombreDe(d)}</span>
                                                <Button size="sm" variant="ghost" onClick={() => { setAgregando(true); setNueva({ numero: "", deviceId: d }); }}>Darle número</Button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </section>

                            {/* 5 · Cajas, dibujadas */}
                            {datos.puede.red && (
                                <section className="px-6 pt-4 pb-2">
                                    <div className="mb-2 flex items-center justify-between">
                                        <h3 className={rotulo}>Cajas <span className="tabular-nums">· {cajas.length}</span></h3>
                                        <div className="flex items-center gap-1">
                                            {MATERIALES_CAJA.map((m) => (
                                                <Button key={m} size="sm" variant="ghost" onClick={() => ops.crearCaja({ puntoId: p.id, material: m })}><Plus size={14} /> {ROTULO_MATERIAL[m]}</Button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        {cajas.map((c) => <SeccionCaja key={`${c.id}_${c.nombre}`} caja={c} ops={ops} />)}
                                        {cajas.length === 0 && <p className="text-[12px] text-muted-foreground">Sin cajas en este poste.</p>}
                                    </div>
                                </section>
                            )}

                            {/* 6 · Nota */}
                            <section className="px-6 pt-4 pb-6">
                                <h3 className={cn(rotulo, "mb-2")}>Nota</h3>
                                <Textarea value={nota ?? p.nota ?? ""} onChange={(e) => setNota(e.target.value)} placeholder="Calle, altura, qué hay en el poste…" rows={2}
                                    onBlur={() => { if (nota !== null && nota !== (p.nota ?? "")) void ops.editarPunto(p.id, { nota }); setNota(null); }} />
                            </section>
                        </div>
                    </div>
                </CajonContenido>
            )}
        </Cajon>
    );
}
