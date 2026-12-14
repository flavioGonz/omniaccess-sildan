"use client";
/**
 * «Editar punto» (14/12): el único lugar donde se edita un poste. Sus datos, sus cámaras (número
 * físico, equipo, rumbo, administración) y las cajas montadas en él.
 *
 *  · Se abre SIN velo y sin cerrarse al tocar afuera: el mapa sigue visible y vivo detrás, y se
 *    puede seguir arrastrando las cámaras para apuntarlas mientras el cajón está abierto.
 *  · Cada cambio se guarda al momento (el servidor decide y la pantalla relee). No hay «Guardar».
 *  · Los equipos que se enlazaron a este punto en el mapa viejo, sin número, se muestran aparte
 *    con «Agregar como cámara»: una cámara necesita su número físico y no se inventa.
 */
import { useMemo, useState } from "react";
import { Plus, Trash2, Video } from "lucide-react";
import { Cajon, CajonContenido } from "@/components/ui/cajon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { COLOR_SIN_ADMINISTRACION, type AdministracionDelMapa } from "@/lib/administracion-color";
import { MATERIALES_CAJA, ROTULO_MATERIAL, ROTULO_TIPO_PUNTO, TIPOS_PUNTO, normalizarRumbo } from "@/lib/infraestructura";
import type { CamaraInfra } from "@/lib/infraestructura-servidor";
import type { Infra, OpsInfra } from "./useInfraestructura";
import type { SeleccionInfra } from "./CapaPuntos";
import { SeccionCaja } from "./SeccionCaja";
import { cn } from "@/lib/utils";

type Equipo = { id: string; name: string };
const SIN = "__sin__";
const chip = "h-7 px-3 rounded-full text-[12px] font-semibold border border-border";
const chipOn = "bg-[var(--accion)] text-white border-transparent";
const rotulo = "text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground";

/** Un dial chico: tocar el borde fija el rumbo. El ajuste fino es el número de al lado. */
function Dial({ rumbo, color, alCambiar }: { rumbo: number | null; color: string; alCambiar: (deg: number) => void }) {
    const r = 15;
    const h = rumbo ?? 0, rad = ((h - 90) * Math.PI) / 180;
    return (
        <svg width={34} height={34} viewBox="-17 -17 34 34" role="slider" aria-label="Rumbo" aria-valuemin={0} aria-valuemax={359} aria-valuenow={rumbo ?? undefined}
            className="shrink-0 cursor-pointer"
            onClick={(e) => {
                const b = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
                const x = e.clientX - (b.left + b.width / 2), y = e.clientY - (b.top + b.height / 2);
                alCambiar(Math.round(((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360));
            }}>
            <circle r={r} fill="none" stroke="currentColor" strokeOpacity={0.25} strokeWidth={1.5} />
            <text y={-r + 6} textAnchor="middle" fontSize={6} fontWeight={700} fill="currentColor" fillOpacity={0.5}>N</text>
            {rumbo != null && <line x1={0} y1={0} x2={Math.cos(rad) * (r - 2)} y2={Math.sin(rad) * (r - 2)} stroke={color} strokeWidth={2.5} strokeLinecap="round" />}
            <circle r={2.5} fill={color} />
        </svg>
    );
}

function FilaCamara({ c, equipos, enlazados, admins, colorPunto, elegida, ops, alElegir }: {
    c: CamaraInfra; equipos: Equipo[]; enlazados: Map<string, number>; admins: AdministracionDelMapa[];
    colorPunto: string; elegida: boolean; ops: OpsInfra; alElegir: () => void;
}) {
    const [numero, setNumero] = useState(String(c.numero));
    const [rumbo, setRumbo] = useState(c.rumbo == null ? "" : String(c.rumbo));
    const color = admins.find((a) => a.id === c.administracionId)?.color || colorPunto;
    const guardarRumbo = (v: string) => {
        const n = v.trim() === "" ? null : normalizarRumbo(v);
        if (n === c.rumbo) return;
        if (v.trim() !== "" && n == null) { setRumbo(c.rumbo == null ? "" : String(c.rumbo)); return; }
        setRumbo(n == null ? "" : String(n));
        void (n == null ? ops.editarCamara(c.id, { rumbo: null }) : ops.orientar(c.id, n));
    };
    return (
        <div onClick={alElegir} className={cn("rounded-[10px] border p-2.5 space-y-2 cursor-default", elegida ? "border-[var(--accion)] bg-[var(--accion)]/5" : "border-border bg-card")}>
            <div className="flex items-center gap-2">
                <span aria-hidden className="size-3 shrink-0 rounded-[4px]" style={{ background: color }} />
                <label className={rotulo} htmlFor={`num_${c.id}`}>N°</label>
                <Input id={`num_${c.id}`} value={numero} inputMode="numeric" onChange={(e) => setNumero(e.target.value.replace(/\D/g, ""))}
                    onBlur={async () => { const n = Number(numero); if (!n || n === c.numero) { setNumero(String(c.numero)); return; } const r = await ops.editarCamara(c.id, { numero: n }); if (!r.ok) setNumero(String(c.numero)); }}
                    className="h-8 w-16 font-bold tabular-nums" />
                <Dial rumbo={c.rumbo} color={color} alCambiar={(d) => { setRumbo(String(d)); void ops.orientar(c.id, d); }} />
                <Input value={rumbo} inputMode="numeric" aria-label="Rumbo en grados" placeholder="°" onChange={(e) => setRumbo(e.target.value.replace(/[^\d-]/g, ""))}
                    onBlur={() => guardarRumbo(rumbo)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                    className="h-8 w-14 tabular-nums" />
                <button onClick={(e) => { e.stopPropagation(); void ops.borrarCamara(c.id); }} aria-label={`Quitar la cámara ${c.numero}`}
                    className="ml-auto size-8 grid place-items-center rounded-md hover:bg-accent text-[var(--mal)]"><Trash2 size={14} /></button>
            </div>
            <div className="flex items-center gap-2">
                <Select value={c.deviceId || SIN} onValueChange={(v) => ops.enlazarEquipo(c.id, v === SIN ? null : v)}>
                    <SelectTrigger className="h-8 flex-1 min-w-0 text-[12px]"><SelectValue /></SelectTrigger>
                    <SelectContent className="max-h-[280px]">
                        <SelectItem value={SIN}>Sin equipo en el sistema</SelectItem>
                        {equipos.map((d) => {
                            const otra = enlazados.get(d.id);
                            const ocupado = otra != null && otra !== c.numero;
                            return <SelectItem key={d.id} value={d.id} disabled={ocupado}>{d.name}{ocupado ? ` · ya es la cámara ${otra}` : ""}</SelectItem>;
                        })}
                    </SelectContent>
                </Select>
                <Select value={c.administracionId || SIN} onValueChange={(v) => ops.editarCamara(c.id, { administracionId: v === SIN ? null : v })}>
                    <SelectTrigger className="h-8 w-[92px] text-[12px]" aria-label="Administración de la cámara"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        {admins.map((a) => <SelectItem key={a.id} value={a.id}>{a.sigla}</SelectItem>)}
                        <SelectItem value={SIN}>Sin adm.</SelectItem>
                    </SelectContent>
                </Select>
            </div>
            {!c.deviceId && <p className="text-[11.5px] text-[var(--aviso)]">Existe en el campo y falta en el sistema.</p>}
        </div>
    );
}

export function DrawerPunto({
    puntoId, datos, ops, administraciones, equipos, legado, seleccion, alElegir, alCerrar,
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
}) {
    const p = datos.puntos.find((x) => x.id === puntoId) || null;
    const camaras = useMemo(() => datos.camaras.filter((c) => c.puntoId === puntoId), [datos.camaras, puntoId]);
    const cajas = useMemo(() => (datos.red?.cajas || []).filter((c) => c.puntoId === puntoId), [datos.red, puntoId]);
    const enlazados = useMemo(() => new Map(datos.camaras.filter((c) => c.deviceId).map((c) => [c.deviceId as string, c.numero])), [datos.camaras]);
    const [nueva, setNueva] = useState<{ numero: string; deviceId: string; rumbo: string }>({ numero: "", deviceId: SIN, rumbo: "" });
    const [nota, setNota] = useState<string | null>(null);
    const adm = administraciones.find((a) => a.id === p?.administracionId);
    const colorPunto = adm?.color || COLOR_SIN_ADMINISTRACION;
    const pendientes = legado.filter((d) => !enlazados.has(d));
    const nombreDe = (id: string) => equipos.find((e) => e.id === id)?.name || "Equipo";

    const agregar = async (o?: { deviceId: string }) => {
        if (!p) return;
        const numero = Number(nueva.numero);
        if (!numero) { document.getElementById("nueva-camara-numero")?.focus(); return; }
        const deviceId = o?.deviceId ?? (nueva.deviceId === SIN ? null : nueva.deviceId);
        const r = await ops.crearCamara({ puntoId: p.id, numero, deviceId, rumbo: nueva.rumbo === "" ? null : normalizarRumbo(nueva.rumbo) });
        if (r.ok) { setNueva({ numero: "", deviceId: SIN, rumbo: "" }); alElegir({ tipo: "camara", id: r.data.id }); }
    };

    return (
        <Cajon open={!!p} modal={false} onOpenChange={(v) => { if (!v) alCerrar(); }}>
            {p && (
                <CajonContenido ancho="angosto" velo="tenue"
                    titulo={`${ROTULO_TIPO_PUNTO[p.tipo as keyof typeof ROTULO_TIPO_PUNTO] || "Punto"} #${p.n}`}
                    descripcion={`${adm ? adm.nombre : "Sin administración"} · ${camaras.length} ${camaras.length === 1 ? "cámara" : "cámaras"}${datos.puede.red ? ` · ${cajas.length} ${cajas.length === 1 ? "caja" : "cajas"}` : ""}`}
                    // El mapa sigue siendo de uso mientras esto está abierto: tocarlo no lo cierra.
                    onInteractOutside={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
                    <div className="px-6 py-5 space-y-6 text-[13px]">
                        <section className="space-y-3">
                            <h3 className={rotulo}>El punto</h3>
                            <div className="flex gap-1.5" role="radiogroup" aria-label="Tipo">
                                {TIPOS_PUNTO.map((t) => (
                                    <button key={t} role="radio" aria-checked={p.tipo === t} onClick={() => p.tipo !== t && ops.editarPunto(p.id, { tipo: t })} className={cn(chip, p.tipo === t && chipOn)}>{ROTULO_TIPO_PUNTO[t]}</button>
                                ))}
                            </div>
                            <Select value={p.administracionId || SIN} onValueChange={(v) => ops.editarPunto(p.id, { administracionId: v === SIN ? null : v })}>
                                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {administraciones.map((a) => (
                                        <SelectItem key={a.id} value={a.id}><span className="inline-flex items-center gap-2"><span className="size-3 rounded-[4px]" style={{ background: a.color }} />{a.nombre}</span></SelectItem>
                                    ))}
                                    <SelectItem value={SIN}><span className="inline-flex items-center gap-2"><span className="size-3 rounded-[4px]" style={{ background: COLOR_SIN_ADMINISTRACION }} />Sin administración</span></SelectItem>
                                </SelectContent>
                            </Select>
                            <Textarea value={nota ?? p.nota ?? ""} onChange={(e) => setNota(e.target.value)} placeholder="Nota: calle, altura, qué hay en el poste…" rows={2}
                                onBlur={() => { if (nota !== null && nota !== (p.nota ?? "")) void ops.editarPunto(p.id, { nota }); setNota(null); }} />
                        </section>

                        <section className="space-y-2">
                            <h3 className={rotulo}>Cámaras</h3>
                            {camaras.length === 0 && <p className="text-[12px] text-muted-foreground">Este punto todavía no tiene cámaras.</p>}
                            {camaras.map((c) => (
                                <FilaCamara key={`${c.id}_${c.numero}_${c.rumbo}`} c={c} equipos={equipos} enlazados={enlazados} admins={administraciones} colorPunto={colorPunto}
                                    elegida={seleccion?.tipo === "camara" && seleccion.id === c.id} ops={ops} alElegir={() => alElegir({ tipo: "camara", id: c.id })} />
                            ))}
                            <div className="rounded-[10px] border border-dashed border-border p-2.5 space-y-2">
                                <div className="flex items-center gap-2">
                                    <label className={rotulo} htmlFor="nueva-camara-numero">N°</label>
                                    <Input id="nueva-camara-numero" value={nueva.numero} inputMode="numeric" placeholder="Físico"
                                        onChange={(e) => setNueva((n) => ({ ...n, numero: e.target.value.replace(/\D/g, "") }))}
                                        onKeyDown={(e) => { if (e.key === "Enter") void agregar(); }} className="h-8 w-20 tabular-nums" />
                                    <Input value={nueva.rumbo} inputMode="numeric" placeholder="Rumbo °" aria-label="Rumbo en grados"
                                        onChange={(e) => setNueva((n) => ({ ...n, rumbo: e.target.value.replace(/[^\d-]/g, "") }))} className="h-8 w-20 tabular-nums" />
                                    <Button size="sm" className="ml-auto" onClick={() => agregar()}><Plus size={14} /> Agregar cámara</Button>
                                </div>
                                <Select value={nueva.deviceId} onValueChange={(v) => setNueva((n) => ({ ...n, deviceId: v }))}>
                                    <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                                    <SelectContent className="max-h-[280px]">
                                        <SelectItem value={SIN}>Sin equipo en el sistema todavía</SelectItem>
                                        {equipos.map((d) => {
                                            const otra = enlazados.get(d.id);
                                            return <SelectItem key={d.id} value={d.id} disabled={otra != null}>{d.name}{otra != null ? ` · ya es la cámara ${otra}` : ""}</SelectItem>;
                                        })}
                                    </SelectContent>
                                </Select>
                                <p className="text-[11.5px] text-muted-foreground">Para apuntarla, arrastrá su número en el mapa alrededor del poste.</p>
                            </div>
                            {pendientes.length > 0 && (
                                <div className="space-y-1.5">
                                    <p className="text-[12px] text-muted-foreground">Enlazados antes a este punto, todavía sin número físico:</p>
                                    {pendientes.map((d) => (
                                        <div key={d} className="flex items-center gap-2 text-[12.5px]">
                                            <Video size={13} className="text-muted-foreground shrink-0" />
                                            <span className="truncate">{nombreDe(d)}</span>
                                            <Button size="sm" variant="ghost" className="ml-auto" disabled={!nueva.numero}
                                                title={nueva.numero ? `Agregar como cámara ${nueva.numero}` : "Escribí el número físico arriba"}
                                                onClick={() => agregar({ deviceId: d })}>Agregar como cámara{nueva.numero ? ` ${nueva.numero}` : ""}</Button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>

                        {datos.puede.red && (
                            <section className="space-y-2">
                                <h3 className={rotulo}>Cajas en este punto</h3>
                                {cajas.length === 0 && <p className="text-[12px] text-muted-foreground">Sin cajas.</p>}
                                {cajas.map((c) => <SeccionCaja key={`${c.id}_${c.nombre}`} caja={c} ops={ops} />)}
                                <div className="flex gap-1.5">
                                    {MATERIALES_CAJA.map((m) => (
                                        <Button key={m} size="sm" variant="outline" onClick={() => ops.crearCaja({ puntoId: p.id, material: m })}>
                                            <Plus size={14} /> Caja {ROTULO_MATERIAL[m].toLowerCase()}
                                        </Button>
                                    ))}
                                </div>
                            </section>
                        )}
                    </div>
                </CajonContenido>
            )}
        </Cajon>
    );
}
