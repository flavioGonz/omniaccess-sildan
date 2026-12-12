"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, Camera, Check, ChevronLeft, ChevronRight, Clock, Film, Pause, Pencil, Play, Plus, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { Cargando } from "@/components/ui/estados";
import { Girando, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { CAMARAS_MAX, INTERVALOS, fotosPorDia, rotuloIntervalo } from "@/lib/timelapse";

/**
 * Timelapse (12/12/2026, openspec timelapse, etapa 1): los timelapses de la instalación, las fotos que va
 * sacando cada uno y sus huecos. El video todavía no se arma acá: es lo que sigue de la etapa 1, y la
 * pantalla lo dice en vez de mostrar un botón que no hace nada.
 */
type Timelapse = { id: string; nombre: string; camaras: string[]; cadaSeg: number; desde: string | null; hasta: string | null; dias: number[]; activo: boolean; creadoPor: string | null;
    fotos: number; huecos: number; bytes: number; ultima: { id: string; instante: string; deviceId: string } | null; proxima: number | null };
type CamaraElegible = { id: string; nombre: string; cliente: string | null };
type Proceso = { vivo: boolean; frenado: string | null; ultimoError: string | null; usadoBytes: number; topeGb: number };
type Datos = { lista: Timelapse[]; camaras: CamaraElegible[]; proceso: Proceso; puede: { editar: boolean } };
type Detalle = { dia: string; primerDia: string | null; camaras: { id: string; nombre: string | null; fotos: number; huecos: number; bytes: number; ultimoHueco: { motivo: string | null; instante: string } | null }[];
    fotos: { id: string; deviceId: string; instante: string; estado: string; motivo: string | null }[] };

const suave = { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const };
const json = { "content-type": "application/json" };
const DIAS = ["L", "M", "X", "J", "V", "S", "D"];
const peso = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(0)} MB` : b > 0 ? `${Math.max(1, Math.round(b / 1e3))} KB` : "—");
const horaDe = (v: string | number) => new Date(v).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false });
const cuandoEs = (ms: number) => { const d = new Date(ms), hoy = new Date().toDateString() === d.toDateString(); return `${hoy ? "hoy" : d.toLocaleDateString("es-UY", { weekday: "short", day: "numeric", month: "short" })} ${horaDe(ms)}`; };
const horario = (t: Pick<Timelapse, "desde" | "hasta" | "dias">) => `${t.desde && t.hasta ? `${t.desde} a ${t.hasta}` : "todo el día"}${t.dias.length === 7 ? "" : ` · ${t.dias.map((d) => DIAS[d - 1]).join(" ")}`}`;
const moverDia = (dia: string, n: number) => { const d = new Date(`${dia}T12:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export default function PaginaTimelapse() {
    const [datos, setDatos] = useState<Datos | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [editando, setEditando] = useState<Timelapse | "nuevo" | null>(null);
    const [abierto, setAbierto] = useState<string | null>(null);
    const [ocupado, setOcupado] = useState<string | null>(null);
    const [borrar, setBorrar] = useState<string | null>(null);

    const traer = useCallback(() => {
        fetch("/api/timelapse", { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok || !j?.ok) throw new Error(j?.error || `El servidor respondió ${r.status}`); setDatos(j); setError(null); })
            .catch((e) => setError(e?.message || "sin respuesta"));
    }, []);
    useEffect(() => { traer(); const iv = setInterval(traer, 30_000); return () => clearInterval(iv); }, [traer]);

    const alternar = async (t: Timelapse) => {
        setOcupado(t.id);
        try {
            const j = await fetch("/api/timelapse", { method: "POST", headers: json, body: JSON.stringify({ id: t.id, activo: !t.activo }) }).then((r) => r.json());
            if (j?.ok) { toast.success(t.activo ? `«${t.nombre}» en pausa: no saca fotos` : `«${t.nombre}» vuelve a sacar fotos`); traer(); } else toast.error(j?.error || "No se pudo cambiar");
        } catch { toast.error("No se pudo cambiar: sin respuesta del servidor"); }
        setOcupado(null);
    };
    const quitar = async (t: Timelapse) => {
        setOcupado(t.id);
        try {
            const j = await fetch(`/api/timelapse?id=${encodeURIComponent(t.id)}`, { method: "DELETE" }).then((r) => r.json());
            if (j?.ok) { toast.success(`«${t.nombre}» borrado, con sus ${j.archivos} fotos`); if (abierto === t.id) setAbierto(null); traer(); } else toast.error(j?.error || "No se pudo borrar");
        } catch { toast.error("No se pudo borrar: sin respuesta del servidor"); }
        setOcupado(null); setBorrar(null);
    };

    if (error && !datos) return <div className="p-6 lg:p-8 max-w-[1300px] mx-auto"><p className="text-[13px] text-muted-foreground">No se pudieron leer los timelapses: {error}.</p></div>;
    if (!datos) return <div className="p-6 lg:p-8 max-w-[1300px] mx-auto"><Cargando pantalla texto="Trayendo los timelapses…" /></div>;
    const { lista, proceso, puede } = datos;
    const nombreCam = Object.fromEntries(datos.camaras.map((c) => [c.id, c.nombre]));

    return (
        <div className="p-6 lg:p-8 max-w-[1300px] mx-auto space-y-4">
            <div className="flex items-center gap-3 flex-wrap">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-muted"><Film size={18} /></span>
                <div className="min-w-0 flex-1">
                    <h1 className="text-[17px] font-bold leading-tight">Timelapse</h1>
                    <p className="text-[12.5px] text-muted-foreground leading-snug">Una foto de cada cámara cada tanto, para ver una obra, un día o una temporada en un video. Sirve cualquier cámara: por dirección, por P2P o por ISUP.</p>
                </div>
                <span className="text-[12px] text-muted-foreground tabular-nums">{peso(proceso.usadoBytes)} de {proceso.topeGb} GB</span>
                {puede.editar && <Button size="sm" onClick={() => setEditando("nuevo")}><Plus /> Nuevo timelapse</Button>}
            </div>

            {/* Lo que el proceso dice de sí mismo: parado o frenado se avisa arriba, no se descubre porque no hay fotos. */}
            {(!proceso.vivo || proceso.frenado) && (
                <div className="flex items-start gap-2.5 rounded-[12px] border border-border bg-card px-4 py-3 text-[12.5px]">
                    <TriangleAlert size={16} className="mt-0.5 shrink-0 text-[var(--aviso-texto)]" />
                    <span>{!proceso.vivo ? "El proceso que saca las fotos no está contestando: no se está sacando ninguna. Hay que revisarlo en el servidor (timelapse-worker)." : proceso.frenado}</span>
                </div>
            )}

            {!lista.length ? (
                <div className="grid place-items-center rounded-[14px] border border-dashed border-border px-6 py-16 text-center">
                    <Film size={26} className="text-muted-foreground" />
                    <p className="mt-3 text-[14px] font-semibold">Todavía no hay ningún timelapse</p>
                    <p className="mt-1 max-w-[440px] text-[12.5px] text-muted-foreground">Creá uno eligiendo sus cámaras y cada cuánto sacar la foto. Empieza a sacar fotos en el instante siguiente.</p>
                    {puede.editar && <Button size="sm" className="mt-4" onClick={() => setEditando("nuevo")}><Plus /> Nuevo timelapse</Button>}
                </div>
            ) : (
                <div className="divide-y divide-border overflow-hidden rounded-[14px] border border-border bg-card">
                    {lista.map((t) => {
                        const en = abierto === t.id;
                        return (
                            <div key={t.id}>
                                <div className={cn("flex items-center gap-4 px-4 py-3 transition-colors", en && "bg-muted/40")}>
                                    <button type="button" onClick={() => setAbierto(en ? null : t.id)} aria-expanded={en} className="flex min-w-0 flex-1 items-center gap-4 text-left">
                                        <span className="relative h-14 w-24 shrink-0 overflow-hidden rounded-[8px] bg-muted">
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            {t.ultima ? <img src={`/api/timelapse/foto?id=${t.ultima.id}`} alt="" className="absolute inset-0 h-full w-full object-cover" /> : <span className="absolute inset-0 grid place-items-center text-muted-foreground"><Camera size={18} /></span>}
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center gap-2">
                                                <span className="truncate text-[14px] font-bold">{t.nombre}</span>
                                                <span className={cn("shrink-0 text-[11.5px] font-semibold", t.activo ? "text-[var(--bien-texto)]" : "text-muted-foreground")}>{t.activo ? "Sacando fotos" : "En pausa"}</span>
                                            </span>
                                            <span className="block truncate text-[12px] text-muted-foreground">{t.camaras.length} {t.camaras.length === 1 ? "cámara" : "cámaras"} · {rotuloIntervalo(t.cadaSeg)} · {horario(t)}</span>
                                            <span className="block truncate text-[12px] text-muted-foreground tabular-nums">
                                                {t.fotos.toLocaleString("es-UY")} fotos · {peso(t.bytes)}
                                                {t.huecos > 0 && <> · <span className="font-semibold text-[var(--aviso-texto)]">{t.huecos.toLocaleString("es-UY")} huecos</span></>}
                                                {t.ultima && <> · última {cuandoEs(Date.parse(t.ultima.instante))}</>}
                                                {t.activo && t.proxima && <> · próxima {cuandoEs(t.proxima)}</>}
                                            </span>
                                        </span>
                                    </button>
                                    {ocupado === t.id && <Girando size={15} />}
                                    {puede.editar && (borrar === t.id ? (
                                        <span className="flex shrink-0 items-center gap-1.5">
                                            <span className="text-[12px] text-muted-foreground">¿Borrarlo con sus {t.fotos.toLocaleString("es-UY")} fotos?</span>
                                            <Button size="sm" variant="outline" className="tono-mal" disabled={ocupado === t.id} onClick={() => quitar(t)}>Sí, borrar</Button>
                                            <Button size="sm" variant="ghost" onClick={() => setBorrar(null)}>No</Button>
                                        </span>
                                    ) : (
                                        <span className="flex shrink-0 items-center gap-0.5">
                                            <Button size="sm" variant="ghost" title={t.activo ? "Pausar: deja de sacar fotos" : "Reanudar"} disabled={ocupado === t.id} onClick={() => alternar(t)}>{t.activo ? <Pause /> : <Play />}</Button>
                                            <Button size="sm" variant="ghost" title="Editar" onClick={() => setEditando(t)}><Pencil /></Button>
                                            <Button size="sm" variant="ghost" title="Borrar el timelapse y sus fotos" onClick={() => setBorrar(t.id)}><Trash2 /></Button>
                                        </span>
                                    ))}
                                </div>
                                <AnimatePresence initial={false}>
                                    {en && (
                                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={suave} className="overflow-hidden bg-muted/20">
                                            <DetalleTimelapse t={t} nombreCam={nombreCam} />
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>
                        );
                    })}
                </div>
            )}
            <p className="px-1 text-[12px] leading-snug text-muted-foreground">Por ahora se sacan y se guardan las fotos. Armar el video de cada cámara (con apertura, reloj y marca de agua) es lo que sigue; las fotos que se saquen desde hoy ya van a servir para eso.</p>

            {editando && <EditarTimelapse inicial={editando === "nuevo" ? null : editando} camaras={datos.camaras} alCerrar={(cambio) => { setEditando(null); if (cambio) traer(); }} />}
        </div>
    );
}

/** Un timelapse por dentro: cómo viene cada cámara y las fotos de un día, cámara por cámara. */
function DetalleTimelapse({ t, nombreCam }: { t: Timelapse; nombreCam: Record<string, string> }) {
    const [dia, setDia] = useState<string | null>(null);
    const [d, setD] = useState<Detalle | null>(null);
    const [falla, setFalla] = useState(false);
    const [camara, setCamara] = useState<string>(t.camaras[0]);
    const [grande, setGrande] = useState<string | null>(null);
    useEffect(() => {
        let vivo = true;
        const pedir = () => fetch(`/api/timelapse/${t.id}${dia ? `?dia=${dia}` : ""}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (!vivo) return; if (j?.ok) { setD(j); setFalla(false); } else setFalla(true); }).catch(() => { if (vivo) setFalla(true); });
        pedir(); const iv = setInterval(pedir, 30_000);
        return () => { vivo = false; clearInterval(iv); };
    }, [t.id, dia]);
    const delDia = useMemo(() => (d?.fotos || []).filter((f) => f.deviceId === camara), [d, camara]);
    if (falla && !d) return <p className="px-4 py-4 text-[12.5px] text-muted-foreground">No se pudo leer el detalle de este timelapse.</p>;
    if (!d) return <div className="relative m-4 grid h-36 place-items-center overflow-hidden rounded-xl bg-muted/40 esqueleto-brillo"><IsotipoAnimado size={30} titulo="Trayendo las fotos" /></div>;
    const hoy = moverDia(new Date().toISOString().slice(0, 10), 0);
    const buenas = delDia.filter((f) => f.estado === "OK"), huecos = delDia.length - buenas.length;
    return (
        <div className="space-y-3 px-4 py-4">
            <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
                {d.camaras.map((c) => (
                    <button key={c.id} type="button" onClick={() => setCamara(c.id)} aria-pressed={camara === c.id}
                        className={cn("rounded-[10px] border px-3 py-2 text-left transition-colors", camara === c.id ? "border-[var(--accion)] bg-background" : "border-border hover:bg-background/60")}>
                        <span className="block truncate text-[13px] font-semibold">{c.nombre || nombreCam[c.id] || "Cámara que ya no existe"}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground tabular-nums">{c.fotos.toLocaleString("es-UY")} fotos · {peso(c.bytes)}{c.huecos > 0 && <> · <span className="text-[var(--aviso-texto)]">{c.huecos} huecos</span></>}</span>
                        {c.ultimoHueco && <span className="block truncate text-[11.5px] text-muted-foreground" title={c.ultimoHueco.motivo || ""}>Último hueco {horaDe(c.ultimoHueco.instante)}: {c.ultimoHueco.motivo || "sin motivo anotado"}</span>}
                    </button>
                ))}
            </div>
            <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" aria-label="Día anterior" disabled={!d.primerDia || d.dia <= d.primerDia} onClick={() => setDia(moverDia(d.dia, -1))}><ChevronLeft /></Button>
                <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold capitalize"><CalendarDays size={14} className="text-muted-foreground" />{new Date(`${d.dia}T12:00:00`).toLocaleDateString("es-UY", { weekday: "long", day: "numeric", month: "long" })}</span>
                <Button size="sm" variant="ghost" aria-label="Día siguiente" disabled={d.dia >= hoy} onClick={() => setDia(moverDia(d.dia, 1))}><ChevronRight /></Button>
                <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">{buenas.length} fotos{huecos > 0 ? ` · ${huecos} huecos` : ""} de esta cámara</span>
            </div>
            {!delDia.length ? <p className="rounded-[10px] border border-dashed border-border px-3 py-6 text-center text-[12.5px] text-muted-foreground">Ese día esta cámara no tiene fotos ni huecos anotados.</p> : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1.5">
                    {delDia.map((f) => f.estado === "OK" ? (
                        <button key={f.id} type="button" onClick={() => setGrande(f.id)} className="group relative aspect-video overflow-hidden rounded-[8px] bg-muted outline-none focus-visible:ring-2 focus-visible:ring-[var(--accion)]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/timelapse/foto?id=${f.id}`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                            <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1 text-[10.5px] font-semibold text-white tabular-nums">{horaDe(f.instante)}</span>
                        </button>
                    ) : (
                        <span key={f.id} title={f.motivo || "Sin motivo anotado"} className="relative grid aspect-video place-items-center rounded-[8px] border border-dashed border-border text-center">
                            <span className="px-1 text-[10.5px] leading-tight text-muted-foreground"><b className="block tabular-nums text-[var(--aviso-texto)]">{horaDe(f.instante)}</b>sin foto</span>
                        </span>
                    ))}
                </div>
            )}
            <AnimatePresence>
                {grande && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={suave} onClick={() => setGrande(null)} className="fixed inset-0 z-[3000] grid place-items-center bg-black/85 p-6" role="dialog" aria-label="Foto del timelapse">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <motion.img initial={{ scale: 0.97 }} animate={{ scale: 1 }} exit={{ scale: 0.97 }} transition={suave} src={`/api/timelapse/foto?id=${grande}`} alt="" className="max-h-full max-w-full rounded-[10px] object-contain" />
                        <button type="button" aria-label="Cerrar" className="absolute right-5 top-5 grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"><X size={18} /></button>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

/** Crear o cambiar un timelapse: nombre, cámaras (con buscador), cada cuánto, y en qué horas y días. */
function EditarTimelapse({ inicial, camaras, alCerrar }: { inicial: Timelapse | null; camaras: CamaraElegible[]; alCerrar: (cambio: boolean) => void }) {
    const [f, setF] = useState(() => ({ nombre: inicial?.nombre || "", camaras: inicial?.camaras || [], cadaSeg: inicial?.cadaSeg || 300, conHorario: !!(inicial?.desde && inicial?.hasta), desde: inicial?.desde || "07:00", hasta: inicial?.hasta || "19:00", dias: inicial?.dias || [1, 2, 3, 4, 5, 6, 7] }));
    const [q, setQ] = useState("");
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const t = q.trim().toLowerCase();
    const visibles = camaras.filter((c) => !t || `${c.nombre} ${c.cliente || ""}`.toLowerCase().includes(t));
    const elegidas = new Set(f.camaras);
    const alternar = (id: string) => setF((x) => ({ ...x, camaras: x.camaras.includes(id) ? x.camaras.filter((c) => c !== id) : x.camaras.length >= CAMARAS_MAX ? x.camaras : [...x.camaras, id] }));
    const porDia = fotosPorDia({ cadaSeg: f.cadaSeg, desde: f.conHorario ? f.desde : null, hasta: f.conHorario ? f.hasta : null }) * f.camaras.length;
    const guardar = async () => {
        setGuardando(true); setError(null);
        try {
            const r = await fetch("/api/timelapse", { method: "POST", headers: json, body: JSON.stringify({ id: inicial?.id, nombre: f.nombre, camaras: f.camaras, cadaSeg: f.cadaSeg, desde: f.conHorario ? f.desde : null, hasta: f.conHorario ? f.hasta : null, dias: f.dias, activo: inicial ? inicial.activo : true }) });
            const j = await r.json();
            if (j?.ok) { toast.success(inicial ? "Timelapse guardado" : "Timelapse creado: empieza en el próximo instante"); alCerrar(true); } else setError(j?.error || "No se pudo guardar");
        } catch { setError("No se pudo guardar: sin respuesta del servidor"); } finally { setGuardando(false); }
    };
    return (
        <Cajon open onOpenChange={(o) => { if (!o && !guardando) alCerrar(false); }}>
            <CajonContenido ancho="medio" titulo={inicial ? "Editar timelapse" : "Nuevo timelapse"} descripcion="Qué cámaras, cada cuánto y en qué horas se saca la foto."
                pie={<div className="flex w-full items-center gap-2">
                    {error && <span className="mr-auto text-[12.5px] tono-mal">{error}</span>}
                    <Button variant="ghost" className="ml-auto" disabled={guardando} onClick={() => alCerrar(false)}>Cancelar</Button>
                    <Button disabled={guardando || !f.nombre.trim() || !f.camaras.length} onClick={guardar}>{guardando ? <Girando size={14} /> : <Check />} Guardar</Button>
                </div>}>
                <CajonSeccion titulo="Nombre" icono={Film}>
                    <Input value={f.nombre} maxLength={60} placeholder="Ej.: Obra del galpón nuevo" onChange={(e) => setF({ ...f, nombre: e.target.value })} />
                </CajonSeccion>
                <CajonSeccion titulo="Cámaras" icono={Camera} ayuda={`Hasta ${CAMARAS_MAX} por timelapse. La foto sale del video en vivo que cada cámara ya tiene, así que sirve cualquier marca y cualquier forma de conexión.`}>
                    <div className="space-y-2">
                        <div className="relative">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por cámara o por cliente" aria-label="Buscar cámaras" className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-[13px] outline-none focus:ring-2 focus:ring-[var(--accion)]" />
                        </div>
                        <div className="max-h-[300px] divide-y divide-border overflow-y-auto overscroll-contain rounded-xl border border-border">
                            {[...visibles.filter((c) => elegidas.has(c.id)), ...visibles.filter((c) => !elegidas.has(c.id))].map((c) => {
                                const on = elegidas.has(c.id);
                                return (
                                    <button key={c.id} type="button" role="checkbox" aria-checked={on} onClick={() => alternar(c.id)} className={cn("flex h-10 w-full items-center gap-2.5 px-3 text-left transition-colors hover:bg-muted/60", on && "bg-[color-mix(in_oklab,var(--accion)_7%,transparent)]")}>
                                        <span className={cn("grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors", on ? "border-[var(--accion)] bg-[var(--accion)] text-white" : "border-border bg-background")}>{on && <Check size={12} strokeWidth={3} />}</span>
                                        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{c.nombre}</span>
                                        <span className="shrink-0 truncate text-[11.5px] text-muted-foreground">{c.cliente || "sin cliente"}</span>
                                    </button>
                                );
                            })}
                            {!visibles.length && <p className="px-3 py-4 text-[12.5px] text-muted-foreground">Ninguna cámara con ese nombre.</p>}
                        </div>
                        <p className="text-[11.5px] text-muted-foreground tabular-nums">{f.camaras.length} de {CAMARAS_MAX} elegidas.</p>
                    </div>
                </CajonSeccion>
                <CajonSeccion titulo="Cada cuánto" icono={Clock} ayuda="Todas las cámaras sacan la foto en el mismo instante (a las :00, :05, :10… con «cada 5 min»): es lo que después permite armar el mosaico.">
                    <div role="radiogroup" aria-label="Intervalo" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-muted/60 p-0.5">
                        {INTERVALOS.map((s) => (
                            <button key={s} type="button" role="radio" aria-checked={f.cadaSeg === s} onClick={() => setF({ ...f, cadaSeg: s })}
                                className={cn("rounded-md px-2.5 py-1.5 text-[12.5px] font-semibold transition-colors", f.cadaSeg === s ? "bg-background text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>{rotuloIntervalo(s).replace("cada ", "")}</button>
                        ))}
                    </div>
                </CajonSeccion>
                <CajonSeccion titulo="Cuándo" icono={CalendarDays}>
                    <div className="space-y-3">
                        <div className="flex items-center gap-3">
                            <Switch checked={f.conHorario} onCheckedChange={(v) => setF({ ...f, conHorario: v })} aria-label="Sólo en un horario" />
                            <span className="text-[13px] font-medium">Sólo en un horario</span>
                            {f.conHorario ? (
                                <span className="ml-auto inline-flex items-center gap-2 tabular-nums">
                                    <input type="time" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} aria-label="Desde" className="h-8 rounded-lg border border-border bg-background px-2 text-[13px]" />
                                    <span className="text-muted-foreground">a</span>
                                    <input type="time" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} aria-label="Hasta" className="h-8 rounded-lg border border-border bg-background px-2 text-[13px]" />
                                </span>
                            ) : <span className="ml-auto text-[12.5px] text-muted-foreground">Todo el día</span>}
                        </div>
                        <div className="flex items-center gap-1.5">
                            {DIAS.map((n, i) => { const d = i + 1, on = f.dias.includes(d); return (
                                <button key={d} type="button" aria-pressed={on} onClick={() => setF({ ...f, dias: on ? f.dias.filter((x) => x !== d) : [...f.dias, d].sort() })}
                                    className={cn("h-8 w-8 rounded-full text-[12px] font-bold transition-colors", on ? "bg-[var(--accion)] text-white" : "bg-muted text-muted-foreground hover:text-foreground")}>{n}</button>); })}
                        </div>
                        {f.camaras.length > 0 && <p className="text-[12px] text-muted-foreground tabular-nums">Así son unas {porDia.toLocaleString("es-UY")} fotos por día entre todas las cámaras. Cuánto ocupan depende de cada cámara; se ve en la lista apenas saque las primeras.</p>}
                    </div>
                </CajonSeccion>
            </CajonContenido>
        </Cajon>
    );
}
