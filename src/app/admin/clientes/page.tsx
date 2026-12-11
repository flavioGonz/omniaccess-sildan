"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Building2, Plus, Pencil, Trash2, RefreshCw, HardDrive, Phone, Inbox, ArrowRight, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Filtros } from "@/components/ui/filtros";
import { Chip } from "@/components/ui/estados";
import { Momento, Nada } from "@/components/ui/celdas";
import { useConfirmar } from "@/components/ui/use-confirmar";
import { EditarCliente, type BorradorCliente } from "@/components/clientes/EditarCliente";
import type { ClienteBandeja, ClienteGuardado, Asignables } from "@/lib/bandeja";
import type { Sitio } from "@/lib/sitios-intrusion";
import { ArmadoDeFila } from "@/components/clientes/ArmadoDeCliente";
import { useTiempoReal } from "@/lib/tiempo-real";

/**
 * Clientes (SST, 1/12, Mauricio: «Intrusión debe tener un elemento del menú Clientes para poder
 * agrupar los clientes de los que recibimos eventos de intrusión»).
 *
 * Un cliente es de quién son los eventos: su ficha (dirección, a quién llamar, directivas) y sus
 * equipos (grabadores y áreas). Acá se cargan; la bandeja los usa para ordenar la cola y para
 * decirle al operador qué hacer. Abajo, los equipos que mandan eventos y todavía no son de nadie,
 * para convertirlos en cliente sin tener que buscarlos.
 */
type Actividad = { pendientes: number; total: number; ultimo: string | null };
type Datos = { clientes: ClienteBandeja[]; guardados: ClienteGuardado[]; asignables: Asignables; actividad: Record<string, Actividad>; sitios?: Sitio[]; puedeArmar?: boolean };

export default function ClientesPagina() {
    const [datos, setDatos] = useState<Datos | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cargando, setCargando] = useState(true);
    const traer = useCallback(() => {
        setCargando(true);
        fetch("/api/clientes", { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`); return j as Datos; })
            .then((j) => { setDatos(j); setError(null); })
            .catch((e) => setError(e?.message || "No se pudieron leer los clientes."))
            .finally(() => setCargando(false));
    }, []);
    useEffect(() => { traer(); }, [traer]);
    // Alguien armó, desarmó o silenció desde otra pantalla: la columna «Armado» no queda vieja.
    useTiempoReal("intrusion_armado", traer);
    useTiempoReal("intrusion_silencios", traer);

    const [busqueda, setBusqueda] = useState("");
    const [editando, setEditando] = useState<BorradorCliente | null>(null);
    const [aviso, setAviso] = useState<{ texto: string; mal?: boolean } | null>(null);
    useEffect(() => { if (!aviso || aviso.mal) return; const x = setTimeout(() => setAviso(null), 5000); return () => clearTimeout(x); }, [aviso]);
    const { confirmar, elemento } = useConfirmar();

    const guardados = datos?.guardados || [];
    const nombres = useMemo(() => Object.fromEntries(guardados.map((c) => [c.id, c.nombre])), [guardados]);
    const equiposDe = useMemo(() => new Map((datos?.clientes || []).map((c) => [c.id, c.equipos])), [datos]);
    const sitioDe = useMemo(() => new Map((datos?.sitios || []).map((x) => [x.id, x])), [datos]);
    const t = busqueda.trim().toLowerCase();
    const filas = useMemo(() => guardados.filter((c) => !t || `${c.nombre} ${c.direccion} ${c.contactos.map((k) => k.nombre).join(" ")}`.toLowerCase().includes(t)), [guardados, t]);
    const sugeridos = (datos?.clientes || []).filter((c) => c.origen !== "cargado");

    const quitar = async (c: ClienteGuardado) => {
        if (!(await confirmar({ titulo: `Quitar el cliente «${c.nombre}»`, descripcion: "Se van su ficha y sus contactos. Sus equipos y sus eventos no se tocan: quedan sin cliente hasta que se asignen a otro.", accion: "Quitar cliente" }))) return;
        const r = await fetch(`/api/clientes?id=${encodeURIComponent(c.id)}`, { method: "DELETE" }).catch(() => null);
        const j = r ? await r.json().catch(() => null) : null;
        if (!r || !r.ok) { setAviso({ texto: j?.error || "No se pudo quitar el cliente.", mal: true }); return; }
        setAviso({ texto: `Cliente «${c.nombre}» quitado` }); traer();
    };

    const columnas = useMemo<ColumnaTabla<ClienteGuardado>[]>(() => [
        { clave: "cliente", titulo: "Cliente", valor: (c) => c.nombre, celda: (c) => (
            <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                <div className="min-w-0"><div className="truncate font-semibold">{c.nombre}</div>{c.direccion && <div className="truncate text-[11.5px] text-muted-foreground">{c.direccion}</div>}</div>
            </div>
        ) },
        { clave: "equipos", titulo: "Equipos", icono: HardDrive, ancho: 190, valor: (c) => equiposDe.get(c.id) || 0, celda: (c) => {
            const n = equiposDe.get(c.id) || 0;
            if (!n) return <span className="tono-aviso text-[12.5px]">Sin equipos asignados</span>;
            const partes = [c.grabadores.length ? `${c.grabadores.length} ${c.grabadores.length === 1 ? "grabador" : "grabadores"}` : null, c.areas.length ? `${c.areas.length} ${c.areas.length === 1 ? "área" : "áreas"}` : null].filter(Boolean).join(" · ");
            return <div><div className="tabular-nums font-semibold">{n}</div><div className="text-[11.5px] text-muted-foreground">{partes}</div></div>;
        } },
        { clave: "armado", titulo: "Armado", icono: ShieldCheck, ancho: 236, valor: (c) => { const x = sitioDe.get(c.id); return x ? `${x.armado.armado ? "1" : "0"}${x.silencio ? "s" : ""}` : ""; },
            celda: (c) => <ArmadoDeFila sitio={sitioDe.get(c.id)} puede={!!datos?.puedeArmar} alCambiar={traer} confirmar={confirmar} /> },
        { clave: "contacto", titulo: "A quién llamar", icono: Phone, valor: (c) => c.contactos[0]?.nombre || "", celda: (c) => {
            const k = c.contactos[0];
            if (!k) return <Nada />;
            return <div className="min-w-0"><div className="truncate">{k.nombre || k.telefono}{c.contactos.length > 1 ? <span className="text-muted-foreground"> y {c.contactos.length - 1} más</span> : null}</div>{k.nombre && k.telefono && <div className="text-[11.5px] tabular-nums text-muted-foreground">{k.telefono}</div>}</div>;
        } },
        { clave: "pendientes", titulo: "Sin atender", ancho: 120, valor: (c) => datos?.actividad[c.id]?.pendientes || 0, celda: (c) => {
            const a = datos?.actividad[c.id];
            return a?.pendientes ? <Chip tono="mal" pleno className="tabular-nums">{a.pendientes}</Chip> : <span className="text-[12.5px] text-muted-foreground tabular-nums">{a?.total ? `${a.total} en 24 h` : "Sin eventos"}</span>;
        } },
        { clave: "ultimo", titulo: "Último evento", ancho: 150, valor: (c) => datos?.actividad[c.id]?.ultimo || "", celda: (c) => (datos?.actividad[c.id]?.ultimo ? <Momento t={datos.actividad[c.id].ultimo} /> : <Nada />) },
        { clave: "acciones", titulo: "", ancho: 92, auxiliar: true, celda: (c) => (
            <div className="flex items-center justify-end gap-1">
                <Button variant="ghost" size="sm" aria-label={`Editar ${c.nombre}`} onClick={(e) => { e.stopPropagation(); setEditando(c); }}><Pencil size={14} /></Button>
                <Button variant="ghost" size="sm" aria-label={`Quitar ${c.nombre}`} onClick={(e) => { e.stopPropagation(); void quitar(c); }}><Trash2 size={14} /></Button>
            </div>
        ) },
    ], [datos, equiposDe, sitioDe, confirmar, traer]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <div className="h-full flex flex-col">
            <div className="shrink-0 px-6 pt-4 pb-3 border-b border-border flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                    <span className="grid place-items-center w-10 h-10 rounded-[10px] bg-muted/60 text-[var(--accion)] shrink-0"><Building2 size={20} /></span>
                    <div className="min-w-0">
                        <h1 className="text-lg font-bold tracking-tight">Clientes</h1>
                        <p className="text-xs text-muted-foreground truncate">De quién son los eventos de intrusión: su ficha, sus contactos y sus equipos</p>
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <Button variant="outline" size="sm" asChild><Link href="/admin/bandeja"><Inbox size={14} /> Bandeja</Link></Button>
                    <button type="button" onClick={traer} title="Volver a pedir" className="w-[34px] h-[34px] rounded-lg grid place-items-center bg-muted/60 text-muted-foreground hover:text-foreground"><RefreshCw size={15} className={cn(cargando && "animate-spin")} /></button>
                    <Button size="sm" disabled={!datos} onClick={() => setEditando({ nombre: "" })}><Plus size={14} /> Nuevo cliente</Button>
                </div>
            </div>

            <div className="flex-1 min-h-0 flex flex-col gap-3 p-4">
                {aviso && (
                    <div role="status" className={cn("shrink-0 flex items-center gap-2 h-9 px-3 rounded-md text-[12.5px]", aviso.mal ? "chip-mal" : "bg-muted/60")}>
                        <span className="flex-1 truncate">{aviso.texto}</span>
                        <button type="button" onClick={() => setAviso(null)} className="text-muted-foreground hover:text-foreground text-[12px] font-semibold">Cerrar</button>
                    </div>
                )}

                {sugeridos.length > 0 && (
                    <section aria-label="Equipos sin cliente" className="shrink-0 rounded-[10px] border border-border">
                        <div className="px-4 pt-3 pb-2">
                            <h2 className="text-[13px] font-bold">Equipos sin cliente</h2>
                            <p className="text-[12px] text-muted-foreground">Mandan eventos y todavía no son de nadie. En la bandeja aparecen con el nombre de su área o de su grabador.</p>
                        </div>
                        <ul className="divide-y divide-border border-t border-border">
                            {sugeridos.map((s) => {
                                const a = datos?.actividad[s.id];
                                return (
                                    <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                                        <HardDrive size={15} className="shrink-0 text-muted-foreground" />
                                        <div className="min-w-0 flex-1">
                                            <div className="truncate text-[13px] font-semibold">{s.nombre}</div>
                                            <div className="text-[11.5px] text-muted-foreground tabular-nums">{s.equipos} {s.equipos === 1 ? "equipo" : "equipos"}{a?.total ? ` · ${a.total} eventos en 24 h` : ""}{s.sugerencia?.area ? " · área de Dispositivos" : s.sugerencia?.grabador ? " · grabador" : ""}</div>
                                        </div>
                                        {a?.pendientes ? <Chip tono="mal" pleno className="tabular-nums">{a.pendientes} sin atender</Chip> : null}
                                        {s.origen === "sugerido"
                                            ? <Button variant="outline" size="sm" onClick={() => setEditando({ nombre: s.nombre, grabadores: s.sugerencia?.grabador ? [s.sugerencia.grabador] : [], areas: s.sugerencia?.area ? [s.sugerencia.area] : [] })}>Crear cliente <ArrowRight size={14} /></Button>
                                            : <span className="text-[11.5px] text-muted-foreground max-w-[240px] text-right">Sin área ni grabador: asignalos en Dispositivos.</span>}
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                )}

                <Tabla<ClienteGuardado> id="clientes-intrusion" alto="100%" className="flex-1 min-h-0" seleccionCeldas={false}
                    cargando={cargando && !datos} error={!datos ? error : null} alReintentar={traer}
                    filas={filas} clave={(c) => c.id} columnas={columnas} alClickFila={(c) => setEditando(c)}
                    vacio={{ titulo: t ? "Ningún cliente con esa búsqueda" : "Todavía no hay clientes cargados", ayuda: t ? undefined : sugeridos.length ? "Arriba están los equipos que ya mandan eventos: con «Crear cliente» quedan asignados." : "Con «Nuevo cliente» se carga el primero." }}
                    pie={<span className="tabular-nums">{guardados.length} {guardados.length === 1 ? "cliente" : "clientes"}</span>}
                    barra={<Filtros busqueda={busqueda} alBuscar={setBusqueda} placeholder="Nombre, dirección o contacto" />} />
            </div>

            {editando && datos && <EditarCliente inicial={editando} asignables={datos.asignables} nombres={nombres} alCerrar={() => setEditando(null)}
                alGuardado={(c) => { setEditando(null); setAviso({ texto: `Cliente «${c.nombre}» guardado` }); traer(); }} />}
            {elemento}
        </div>
    );
}
