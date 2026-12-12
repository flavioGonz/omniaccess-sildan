"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, CalendarPlus, Clock, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Girando } from "@/components/brand/CargaOmni";
import { useTiempoReal } from "@/lib/tiempo-real";

const suave = { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const };
const json = { "content-type": "application/json" };
type Franja = [string, string];
export type Fecha = { dia: string; estado: "armado" | "desarmado" };
export type Horario = { activo: boolean; desarmado: Record<string, Franja[]>; fechas: Fecha[] };
const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const diaLargo = (dia: string) => { const d = new Date(`${dia}T12:00:00`); return Number.isNaN(+d) ? dia : d.toLocaleDateString("es-UY", { weekday: "long", day: "numeric", month: "long" }); };
export const mismoHorario = (a: Horario, b: Horario) => JSON.stringify([a.activo, a.desarmado, a.fechas]) === JSON.stringify([b.activo, b.desarmado, b.fechas]);

/**
 * El horario de trabajo de la semana y los DÍAS ESPECIALES (12/12, Mauricio: «horarios y calendario»).
 * Lo usan la ficha del cliente y cada cámara: es la misma regla en los dos niveles.
 *
 * Un día especial manda sobre el horario de la semana, el día entero: el feriado en que no se trabaja
 * queda «armado todo el día» aunque caiga lunes; el día del inventario, «desarmado todo el día».
 * Los días que ya pasaron se muestran apagados y se pueden quitar; no hacen nada.
 */
export function EditorDeHorario({ valor, alCambiar, deshabilitado = false }: { valor: Horario; alCambiar: (h: Horario) => void; deshabilitado?: boolean }) {
    const franja = (d: number): Franja | null => (valor.desarmado[String(d)] || [])[0] || null;
    const poner = (d: number, f: Franja | null) => alCambiar({ ...valor, desarmado: { ...valor.desarmado, [String(d)]: f ? [f] : [] } });
    const fechas = valor.fechas || [];
    const ponerFecha = (i: number, f: Fecha | null) => alCambiar({ ...valor, fechas: f ? fechas.map((x, j) => (j === i ? f : x)) : fechas.filter((_, j) => j !== i) });
    const agregar = () => {
        // El primer día libre desde hoy: dos reglas para el mismo día no tienen sentido.
        const d = new Date(`${hoy()}T12:00:00`);
        for (let k = 0; k < 400; k++) { const dia = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; if (!fechas.some((f) => f.dia === dia)) { alCambiar({ ...valor, fechas: [...fechas, { dia, estado: "armado" }] }); return; } d.setDate(d.getDate() + 1); }
    };
    return (
        <div className={cn("space-y-4", deshabilitado && "pointer-events-none opacity-60")}>
            <div>
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <div className="text-[13px] font-semibold">Horario de trabajo</div>
                        <div className="text-[11.5px] text-muted-foreground">En estas horas queda desarmado solo; fuera de ellas, armado.</div>
                    </div>
                    <Switch checked={valor.activo} disabled={deshabilitado} onCheckedChange={(v) => alCambiar({ ...valor, activo: v })} aria-label="Usar un horario de trabajo" />
                </div>
                <AnimatePresence initial={false}>
                    {valor.activo && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={suave} className="overflow-hidden">
                            <div className="mt-2.5 divide-y divide-border rounded-xl border border-border">
                                {DIAS.map((nombre, i) => {
                                    const d = i + 1, f = franja(d);
                                    return (
                                        <div key={d} className="flex h-10 items-center gap-3 px-3 text-[13px]">
                                            <Switch checked={!!f} onCheckedChange={(v) => poner(d, v ? ["08:00", "18:00"] : null)} aria-label={`${nombre}: hay horario de trabajo`} />
                                            <span className={cn("w-[84px] font-medium", !f && "text-muted-foreground")}>{nombre}</span>
                                            {f ? (
                                                <span className="ml-auto inline-flex items-center gap-2 tabular-nums">
                                                    <input type="time" value={f[0]} onChange={(e) => poner(d, [e.target.value, f[1]])} aria-label={`${nombre}, desde`} className="h-8 rounded-lg border border-border bg-background px-2 text-[13px]" />
                                                    <span className="text-muted-foreground">a</span>
                                                    <input type="time" value={f[1]} onChange={(e) => poner(d, [f[0], e.target.value])} aria-label={`${nombre}, hasta`} className="h-8 rounded-lg border border-border bg-background px-2 text-[13px]" />
                                                </span>
                                            ) : <span className="ml-auto text-[12.5px] text-muted-foreground">Armado todo el día</span>}
                                        </div>
                                    );
                                })}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>

            <div>
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <div className="flex items-center gap-1.5 text-[13px] font-semibold"><CalendarDays size={14} className="text-muted-foreground" /> Días especiales</div>
                        <div className="text-[11.5px] text-muted-foreground">Feriados y excepciones: ese día manda esto, no el horario de la semana.</div>
                    </div>
                    <Button type="button" size="sm" variant="outline" disabled={deshabilitado || fechas.length >= 60} onClick={agregar}><CalendarPlus size={14} /> Agregar</Button>
                </div>
                <AnimatePresence initial={false}>
                    {fechas.length > 0 && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={suave} className="overflow-hidden">
                            <div className="mt-2.5 divide-y divide-border rounded-xl border border-border">
                                {fechas.map((f, i) => {
                                    const paso = f.dia < hoy();
                                    return (
                                        <div key={`${i}-${f.dia}`} className={cn("flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-[13px]", paso && "opacity-50")}>
                                            <input type="date" value={f.dia} onChange={(e) => { const dia = e.target.value; if (dia && !fechas.some((x, j) => j !== i && x.dia === dia)) ponerFecha(i, { ...f, dia }); }} aria-label="Día" className="h-8 rounded-lg border border-border bg-background px-2 text-[13px] tabular-nums" />
                                            <span className="hidden min-w-0 flex-1 truncate text-[12px] capitalize text-muted-foreground sm:block">{paso ? "ya pasó" : diaLargo(f.dia)}</span>
                                            <span role="radiogroup" aria-label="Qué pasa ese día" className="ml-auto inline-flex rounded-lg bg-muted/60 p-0.5">
                                                {(["armado", "desarmado"] as const).map((e) => (
                                                    <button key={e} type="button" role="radio" aria-checked={f.estado === e} onClick={() => ponerFecha(i, { ...f, estado: e })}
                                                        className={cn("rounded-md px-2 py-1 text-[12px] font-semibold transition-colors", f.estado === e ? "bg-background text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>
                                                        {e === "armado" ? "Armado" : "Desarmado"}
                                                    </button>
                                                ))}
                                            </span>
                                            <button type="button" onClick={() => ponerFecha(i, null)} aria-label={`Quitar el ${f.dia}`} className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><X size={14} /></button>
                                        </div>
                                    );
                                })}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}

type Estado = { armado: boolean; motivo: string; hasta: number | null; manual: boolean; horario: boolean; nivel?: "camara" | "cliente" };
type Camara = { id: string; nombre: string; modelo: string | null; cfg: (Horario & { manual: { estado: string } | null }) | null; estado: Estado };
const VACIO: Horario = { activo: false, desarmado: {}, fechas: [] };
const horarioDe = (c: Camara): Horario => (c.cfg ? { activo: c.cfg.activo, desarmado: c.cfg.desarmado || {}, fechas: c.cfg.fechas || [] } : VACIO);
const apagada = (c: Camara) => c.cfg?.manual?.estado === "desarmado";
const conHorario = (c: Camara) => !!c.cfg && (c.cfg.activo || (c.cfg.fechas || []).length > 0);

/**
 * Las cámaras de un cliente, una por una (12/12, Mauricio: «dentro del cliente, poder darle horarios y
 * calendario individual a cada cámara, así como desactivar sus alertas individuales, sin desactivar el
 * cliente completo»).
 *
 * Cada renglón dice qué hace esa cámara AHORA y tiene dos cosas: el interruptor «avisa» (apagarla es
 * desarmarla hasta que alguien la prenda: sus eventos se guardan con su foto y no saltan ni avisan) y
 * su horario propio, que se abre ahí mismo. La que no tiene nada propio hace lo que su cliente.
 * Desarmar al cliente entero calla también a las que tienen horario propio (lib-armado → estadoDeEquipo).
 */
export function CamarasDeCliente({ cliente }: { cliente: string }) {
    const ruta = `/api/intrusion/armado/camaras?cliente=${encodeURIComponent(cliente)}`;
    const [camaras, setCamaras] = useState<Camara[] | null>(null);
    const [puede, setPuede] = useState({ armar: false, horario: false });
    const [falla, setFalla] = useState(false);
    const [q, setQ] = useState("");
    const [abierta, setAbierta] = useState<string | null>(null);
    const [borrador, setBorrador] = useState<Horario>(VACIO);
    const [ocupado, setOcupado] = useState<string | null>(null);

    const traer = useCallback(() => {
        fetch(ruta, { cache: "no-store" }).then((r) => r.json()).then((j) => {
            if (!j?.ok) { setFalla(true); return; }
            setFalla(false); setCamaras(j.camaras); if (j.puede) setPuede(j.puede);
        }).catch(() => setFalla(true));
    }, [ruta]);
    useEffect(() => { traer(); }, [traer]);
    useTiempoReal("intrusion_armado", () => traer());

    const mandar = async (camara: Camara, cuerpo: Record<string, unknown>, hecho: string) => {
        setOcupado(camara.id);
        try {
            const j = await fetch(ruta, { method: "POST", headers: json, body: JSON.stringify({ camara: camara.id, ...cuerpo }) }).then((r) => r.json());
            if (j?.ok) { toast.success(hecho); setCamaras((l) => (l || []).map((c) => (c.id === camara.id ? j.camara : c))); return true; }
            toast.error(j?.error || "No se pudo guardar");
        } catch { toast.error("No se pudo guardar: sin respuesta del servidor"); } finally { setOcupado(null); }
        return false;
    };
    const visibles = useMemo(() => { const t = q.trim().toLowerCase(); return (camaras || []).filter((c) => !t || `${c.nombre} ${c.modelo || ""}`.toLowerCase().includes(t)); }, [camaras, q]);

    if (falla && !camaras) return <p className="text-[12.5px] text-muted-foreground">No se pudieron leer las cámaras de este cliente.</p>;
    if (!camaras) return <div className="h-28 rounded-xl bg-muted/40 esqueleto-brillo relative overflow-hidden" aria-label="Leyendo las cámaras" />;
    if (!camaras.length) return <p className="text-[12.5px] text-muted-foreground">Este cliente todavía no tiene cámaras: elegí sus equipos más arriba y guardá.</p>;

    const apagadas = camaras.filter(apagada).length, propias = camaras.filter((c) => !apagada(c) && conHorario(c)).length;
    const abrir = (c: Camara) => { if (abierta === c.id) { setAbierta(null); return; } setBorrador(horarioDe(c)); setAbierta(c.id); };

    return (
        <div className="space-y-2.5">
            <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1 text-[12.5px] text-muted-foreground tabular-nums">
                    {camaras.length} {camaras.length === 1 ? "cámara" : "cámaras"}
                    {apagadas > 0 && <> · <span className="font-semibold text-[var(--aviso-texto)]">{apagadas} sin avisar</span></>}
                    {propias > 0 && <> · <span className="font-semibold text-foreground">{propias} con horario propio</span></>}
                </p>
                {camaras.length > 8 && (
                    <div className="relative w-[190px] shrink-0">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cámara" aria-label="Buscar cámara" className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2 text-[12.5px] outline-none focus:ring-2 focus:ring-[var(--accion)]" />
                    </div>
                )}
            </div>
            <div className="max-h-[420px] divide-y divide-border overflow-y-auto overscroll-contain rounded-xl border border-border">
                {visibles.map((c) => {
                    const off = apagada(c), propio = conHorario(c), en = abierta === c.id;
                    return (
                        <div key={c.id}>
                            <div className={cn("flex min-h-11 items-center gap-3 px-3 py-1.5 transition-colors", en && "bg-muted/40")}>
                                <Switch checked={!off} disabled={!puede.armar || ocupado === c.id} aria-label={`${c.nombre}: avisa`}
                                    onCheckedChange={(v) => void mandar(c, { accion: v ? "prender" : "apagar" }, v ? `${c.nombre} vuelve a avisar` : `${c.nombre} deja de avisar`)} />
                                <div className="min-w-0 flex-1">
                                    <div className={cn("truncate text-[13px] font-semibold leading-tight", off && "text-muted-foreground")}>{c.nombre}</div>
                                    <div className={cn("truncate text-[11.5px] leading-snug", off ? "text-[var(--aviso-texto)]" : "text-muted-foreground")}>
                                        {off ? "No avisa: está apagada hasta que la prendan" : propio ? `Horario propio · ahora ${c.estado.armado ? "armada" : "desarmada"}` : `Hace lo que el cliente · ahora ${c.estado.armado ? "armada" : "desarmada"}`}
                                    </div>
                                </div>
                                {ocupado === c.id && <Girando size={14} />}
                                <button type="button" onClick={() => abrir(c)} aria-expanded={en} title="Horario y días especiales de esta cámara"
                                    className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[12px] font-semibold transition-colors", en || propio ? "text-[var(--accion)]" : "text-muted-foreground", "hover:bg-muted")}>
                                    <Clock size={14} /> {propio ? "Su horario" : "Horario"}
                                </button>
                            </div>
                            <AnimatePresence initial={false}>
                                {en && (
                                    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={suave} className="overflow-hidden bg-muted/25">
                                        <div className="space-y-3 px-3.5 py-3.5">
                                            <EditorDeHorario valor={borrador} alCambiar={setBorrador} deshabilitado={!puede.horario} />
                                            {!puede.horario && <p className="text-[11.5px] text-muted-foreground">Cambiar el horario pide el permiso «Reglas de intrusión».</p>}
                                            <div className="flex items-center justify-end gap-2">
                                                {propio && puede.horario && <Button type="button" size="sm" variant="ghost" className="mr-auto" disabled={ocupado === c.id}
                                                    onClick={async () => { if (await mandar(c, { activo: false, desarmado: {}, fechas: [] }, `${c.nombre} vuelve a hacer lo que el cliente`)) setAbierta(null); }}>Quitar su horario</Button>}
                                                <Button type="button" size="sm" variant="ghost" onClick={() => setAbierta(null)}>Cerrar</Button>
                                                <Button type="button" size="sm" disabled={!puede.horario || ocupado === c.id || mismoHorario(borrador, horarioDe(c))}
                                                    onClick={async () => { if (await mandar(c, { ...borrador }, `Horario de ${c.nombre} guardado`)) setAbierta(null); }}>Guardar horario</Button>
                                            </div>
                                        </div>
                                    </motion.div>
                                )}
                            </AnimatePresence>
                        </div>
                    );
                })}
                {!visibles.length && <p className="px-3 py-4 text-[12.5px] text-muted-foreground">Ninguna cámara con ese nombre.</p>}
            </div>
        </div>
    );
}
