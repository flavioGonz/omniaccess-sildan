"use client";

import { useState } from "react";
import { Building2, Phone, ScrollText, Plus, Trash2, HardDrive, Check } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Cajon, CajonContenido, CajonSeccion, CajonCampo } from "@/components/ui/cajon";
import { COLORES_CLIENTE, type ClienteGuardado, type ContactoCliente, type Asignables } from "@/lib/bandeja";

/**
 * El cajón de un cliente del centro de eventos (lib/bandeja): quién es, qué equipos son suyos, a
 * quién llamar y qué hacer. Lo abren la pantalla Clientes y la bandeja, con la misma pieza: lo que
 * se carga en una se ve en la otra.
 */
export type BorradorCliente = Partial<ClienteGuardado> & { nombre: string };

export function EditarCliente({ inicial, asignables, nombres, alCerrar, alGuardado }: {
    /** Un cliente que existe (con id) o uno nuevo, ya con lo que se sepa de él. */
    inicial: BorradorCliente;
    asignables: Asignables;
    /** id → nombre de los clientes cargados, para decir de quién es hoy un grabador o un área. */
    nombres: Record<string, string>;
    alCerrar: () => void;
    alGuardado: (c: ClienteGuardado) => void;
}) {
    const [f, setF] = useState(() => ({
        nombre: inicial.nombre || "", color: inicial.color || COLORES_CLIENTE[0], direccion: inicial.direccion || "", telefono: inicial.telefono || "", directivas: inicial.directivas || "",
        contactos: (inicial.contactos || []).map((k) => ({ ...k })), grabadores: [...(inicial.grabadores || [])], areas: [...(inicial.areas || [])],
    }));
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const poner = (cambio: Partial<typeof f>) => setF((x) => ({ ...x, ...cambio }));
    const ponerContacto = (n: number, cambio: Partial<ContactoCliente>) => setF((x) => ({ ...x, contactos: x.contactos.map((k, j) => (j === n ? { ...k, ...cambio } : k)) }));
    const alternar = (lista: "grabadores" | "areas", id: string) => setF((x) => ({ ...x, [lista]: x[lista].includes(id) ? x[lista].filter((v) => v !== id) : [...x[lista], id] }));
    const guardar = async () => {
        if (!f.nombre.trim()) { setError("El cliente necesita un nombre."); return; }
        setGuardando(true); setError(null);
        try {
            const r = await fetch("/api/clientes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, id: inicial.id }) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            alGuardado(j.cliente);
        } catch (e: any) { setError(e?.message || "No se pudo guardar el cliente."); }
        finally { setGuardando(false); }
    };
    const deOtro = (cliente: string | null) => (cliente && cliente !== inicial.id ? nombres[cliente] || "otro cliente" : null);
    const sinEquipos = !asignables.grabadores.length && !asignables.areas.length;

    return (
        <Cajon open onOpenChange={(o) => { if (!o && !guardando) alCerrar(); }}>
            <CajonContenido ancho="medio" titulo={inicial.id ? "Editar cliente" : "Nuevo cliente"} descripcion="Lo que ve el operador al atender un evento de este cliente, y qué equipos son suyos."
                pie={<div className="flex w-full items-center gap-2">
                    {error && <span role="alert" className="chip-mal inline-flex items-center h-8 px-2.5 rounded-md text-[12px] min-w-0 truncate">{error}</span>}
                    <Button variant="outline" className="ml-auto" disabled={guardando} onClick={alCerrar}>Cancelar</Button>
                    <Button disabled={guardando} onClick={() => void guardar()}>{guardando && <Loader2 size={14} />} {inicial.id ? "Guardar" : "Crear cliente"}</Button>
                </div>}>
                <CajonSeccion titulo="El cliente" icono={Building2}>
                    <CajonCampo etiqueta="Nombre" ayuda="Como lo va a ver el operador en la bandeja."><Input value={f.nombre} maxLength={80} autoFocus={!inicial.id} onChange={(e) => poner({ nombre: e.target.value })} /></CajonCampo>
                    <CajonCampo etiqueta="Color" ayuda="Para reconocerlo de un vistazo en la cola.">
                        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color del cliente">
                            {COLORES_CLIENTE.map((c) => (
                                <button key={c} type="button" role="radio" aria-checked={f.color === c} aria-label={`Color ${c}`} onClick={() => poner({ color: c })}
                                    className={cn("h-7 w-7 rounded-full grid place-items-center text-white outline-offset-2", f.color === c && "outline outline-2 outline-foreground/60")} style={{ backgroundColor: c }}>
                                    {f.color === c && <Check size={14} />}
                                </button>
                            ))}
                        </div>
                    </CajonCampo>
                    <CajonCampo etiqueta="Dirección"><Input value={f.direccion} maxLength={160} onChange={(e) => poner({ direccion: e.target.value })} /></CajonCampo>
                    <CajonCampo etiqueta="Teléfono del sitio"><Input value={f.telefono} maxLength={40} inputMode="tel" onChange={(e) => poner({ telefono: e.target.value })} /></CajonCampo>
                </CajonSeccion>

                <CajonSeccion titulo="Sus equipos" icono={HardDrive} ayuda="Los eventos de estos grabadores y de estas áreas son de este cliente. Un grabador o un área es de un solo cliente.">
                    {sinEquipos ? <p className="text-[12.5px] text-muted-foreground">Todavía no hay grabadores ni áreas cargados en Dispositivos.</p> : (
                        <div className="flex flex-col gap-3">
                            {asignables.grabadores.length > 0 && (
                                <div>
                                    <div className="mb-1 text-[11px] font-semibold text-muted-foreground">Grabadores</div>
                                    <div className="flex flex-col">
                                        {asignables.grabadores.map((g) => (
                                            <Tilde key={g.id} marcado={f.grabadores.includes(g.id)} alCambiar={() => alternar("grabadores", g.id)} rotulo={g.nombre} sub={`${g.canales} ${g.canales === 1 ? "cámara" : "cámaras"}`} aviso={deOtro(g.cliente)} />
                                        ))}
                                    </div>
                                </div>
                            )}
                            {asignables.areas.length > 0 && (
                                <div>
                                    <div className="mb-1 text-[11px] font-semibold text-muted-foreground">Áreas de Dispositivos</div>
                                    <div className="flex flex-col">
                                        {asignables.areas.map((a) => (
                                            <Tilde key={a.id} marcado={f.areas.includes(a.id)} alCambiar={() => alternar("areas", a.id)} rotulo={a.nombre} sub={`${a.equipos} ${a.equipos === 1 ? "equipo" : "equipos"}`} aviso={deOtro(a.cliente)} sangria={a.nivel} />
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </CajonSeccion>

                <CajonSeccion titulo="A quién llamar" icono={Phone} ayuda="En el orden en que hay que llamarlos.">
                    <div className="flex flex-col gap-2">
                        {f.contactos.map((k, n) => (
                            <div key={n} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                                <Input value={k.nombre} placeholder="Nombre" maxLength={80} aria-label={`Nombre del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { nombre: e.target.value })} />
                                <Input value={k.telefono} placeholder="Teléfono" maxLength={40} inputMode="tel" aria-label={`Teléfono del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { telefono: e.target.value })} />
                                <Button variant="ghost" size="sm" aria-label={`Quitar el contacto ${n + 1}`} onClick={() => setF((x) => ({ ...x, contactos: x.contactos.filter((_, j) => j !== n) }))}><Trash2 size={14} /></Button>
                                <Input value={k.rol} placeholder="Quién es (dueño, encargado, sereno…)" maxLength={60} className="col-span-2" aria-label={`Rol del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { rol: e.target.value })} />
                            </div>
                        ))}
                        {f.contactos.length < 12 && <Button variant="outline" size="sm" className="self-start" onClick={() => setF((x) => ({ ...x, contactos: [...x.contactos, { nombre: "", telefono: "", rol: "" }] }))}><Plus size={14} /> Agregar contacto</Button>}
                    </div>
                </CajonSeccion>

                <CajonSeccion titulo="Qué hacer ante un evento" icono={ScrollText} ayuda="Las directivas de este cliente: horarios en que hay gente, a quién no molestar, cuándo mandar móvil.">
                    <Textarea value={f.directivas} maxLength={2000} rows={6} onChange={(e) => poner({ directivas: e.target.value })} />
                </CajonSeccion>
            </CajonContenido>
        </Cajon>
    );
}

function Tilde({ marcado, alCambiar, rotulo, sub, aviso, sangria = 0 }: { marcado: boolean; alCambiar: () => void; rotulo: string; sub?: string; aviso?: string | null; sangria?: number }) {
    return (
        <label className="flex items-center gap-2.5 py-1.5 rounded-md cursor-pointer hover:bg-muted/50 pr-2" style={{ paddingLeft: 8 + sangria * 18 }}>
            <input type="checkbox" checked={marcado} onChange={alCambiar} className="h-4 w-4 accent-[var(--accion)]" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{rotulo}</span>
            {aviso && !marcado && <span className="shrink-0 text-[11px] tono-aviso">hoy es de {aviso}</span>}
            {sub && <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">{sub}</span>}
        </label>
    );
}
