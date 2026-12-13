"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, Camera, Check, ChevronLeft, ChevronRight, ChevronsLeftRight, Clock, Download, Film, Pause, Pencil, Play, Plus, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { Cargando } from "@/components/ui/estados";
import { Girando, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { CAMARAS_MAX, INTERVALOS, fotosPorDia, rotuloIntervalo } from "@/lib/timelapse";
import { EditorDeVideo, type Hito, type OpcionesEditor, type Proyecto } from "@/components/timelapse/EditorDeVideo";
import { CompararFotos } from "@/components/timelapse/CompararFotos";
import { ReproductorTimelapse } from "@/components/timelapse/ReproductorTimelapse";

/**
 * Timelapse (12/12/2026, openspec timelapse, etapa 1): los timelapses de la instalación, las fotos que va
 * sacando cada uno y sus huecos. Desde el 13/12 también el VIDEO de un día de una cámara: se pide acá, lo arma
 * el servidor de a uno y con prioridad baja, y la lista muestra el avance de verdad (el que anota el proceso).
 */
type Timelapse = { id: string; nombre: string; camaras: string[]; cadaSeg: number; desde: string | null; hasta: string | null; dias: number[]; activo: boolean; creadoPor: string | null; inicio?: string | null; hitos?: Hito[] | null;
    fotos: number; huecos: number; bytes: number; ultima: { id: string; instante: string; deviceId: string } | null; proxima: number | null };
type CamaraElegible = { id: string; nombre: string; cliente: string | null };
type Proceso = { vivo: boolean; frenado: string | null; ultimoError: string | null; usadoBytes: number; topeGb: number };
type Datos = { lista: Timelapse[]; camaras: CamaraElegible[]; proceso: Proceso; puede: { editar: boolean } };
type Detalle = { dia: string; primerDia: string | null; camaras: { id: string; nombre: string | null; fotos: number; huecos: number; bytes: number; ultimoHueco: { motivo: string | null; instante: string } | null }[];
    fotos: { id: string; deviceId: string; instante: string; estado: string; motivo: string | null }[] };

type Video = { id: string; deviceId: string; desde: string; hasta: string; opciones: Partial<OpcionesEditor> | null; ancho: number | null; alto: number | null; estado: "COLA" | "ARMANDO" | "LISTO" | "ERROR"; avance: number; bytes: number | null; fotos: number | null; segundos: number | null; motivo: string | null; pedidoPor: string | null; createdAt: string };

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
                                            <DetalleTimelapse t={t} nombreCam={nombreCam} puedeEditar={puede.editar} />
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>
                        );
                    })}
                </div>
            )}
            <p className="px-1 text-[12px] leading-snug text-muted-foreground">En el editor se eligen las cámaras (una, varias en mosaico o una después de la otra), los días, la duración, el encuadre, el audio y los logos. El servidor arma los videos de a uno y despacio, para no frenar la recepción de eventos. Los huecos todavía no se recuperan desde la grabación.</p>

            {editando && <EditarTimelapse inicial={editando === "nuevo" ? null : editando} camaras={datos.camaras} alCerrar={(cambio) => { setEditando(null); if (cambio) traer(); }} />}
        </div>
    );
}

/** Un timelapse por dentro: cómo viene cada cámara y las fotos de un día, cámara por cámara. */
function DetalleTimelapse({ t, nombreCam, puedeEditar }: { t: Timelapse; nombreCam: Record<string, string>; puedeEditar: boolean }) {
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
            <VideosDeTimelapse t={t} camara={camara} dia={d.dia} fotosDelDia={buenas.length} puedeEditar={puedeEditar}
                nombreDe={(id) => d.camaras.find((c) => c.id === id)?.nombre || nombreCam[id] || "Cámara que ya no existe"} />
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
/**
 * Los videos de un timelapse: pedir el del día y la cámara que se están mirando, y la lista con el avance.
 * Mientras hay alguno esperando o armándose se pregunta cada 4 s; si no, cada 30.
 */
function VideosDeTimelapse({ t, camara, dia, fotosDelDia, puedeEditar, nombreDe }: { t: Timelapse; camara: string; dia: string; fotosDelDia: number; puedeEditar: boolean; nombreDe: (id: string) => string }) {
    const [videos, setVideos] = useState<Video[] | null>(null);
    const [falla, setFalla] = useState(false);
    const [viendo, setViendo] = useState<Video | null>(null);
    const [comparando, setComparando] = useState(false);
    // El inicio y los hitos del proyecto: los trae la lista y los cambia el editor (se guardan en el timelapse).
    const [proyecto, setProyecto] = useState<Proyecto>({ inicio: t.inicio || null, hitos: Array.isArray(t.hitos) ? t.hitos : [] });
    /** El editor abierto: nuevo (con el día y la cámara que se miran) o con lo que eligieron para un video ya armado. */
    const [editor, setEditor] = useState<{ camara: string; dia: string; opciones?: Partial<OpcionesEditor> & { desde?: string; hasta?: string } } | null>(null);
    const [borrar, setBorrar] = useState<string | null>(null);
    const traer = useCallback(() => fetch(`/api/timelapse/video?timelapse=${encodeURIComponent(t.id)}`, { cache: "no-store" }).then((r) => r.json())
        .then((j) => { if (j?.ok) { setVideos(j.videos); setFalla(false); } else setFalla(true); }).catch(() => setFalla(true)), [t.id]);
    const enCurso = !!videos?.some((v) => v.estado === "COLA" || v.estado === "ARMANDO");
    useEffect(() => { traer(); const iv = setInterval(traer, enCurso ? 4_000 : 30_000); return () => clearInterval(iv); }, [traer, enCurso]);

    const quitar = async (v: Video) => {
        try {
            const j = await fetch(`/api/timelapse/video?id=${encodeURIComponent(v.id)}`, { method: "DELETE" }).then((r) => r.json());
            if (j?.ok) { toast.success("Video borrado. Las fotos siguen guardadas."); traer(); } else toast.error(j?.error || "No se pudo borrar");
        } catch { toast.error("No se pudo borrar: sin respuesta del servidor"); }
        setBorrar(null);
    };
    const corto = (ms: number) => new Date(ms).toLocaleDateString("es-UY", { weekday: "short", day: "numeric", month: "short" });
    // `hasta` es el comienzo del día siguiente al último: un video de un solo día muestra un día, no dos.
    const diaDe = (v: Video) => { const a = Date.parse(v.desde), b = Date.parse(v.hasta) - 1; return b - a < 86_400_000 ? corto(a) : `${corto(a)} al ${corto(b)}`; };
    const diaIso = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);   // el día del sitio (UTC−3)
    /** «Portón» o, en un video de varias, «3 cámaras en mosaico». */
    const camarasDe = (v: Video) => { const n = v.opciones?.camaras?.length || 0; return n > 1 ? `${n} cámaras ${v.opciones?.disposicion === "mosaico" ? "en mosaico" : v.opciones?.disposicion === "alternado" ? "alternadas" : "de a una"}` : nombreDe(v.deviceId); };
    const reeditar = (v: Video) => setEditor({ camara: v.deviceId, dia: diaIso(Date.parse(v.desde)), opciones: { ...(v.opciones || {}), desde: diaIso(Date.parse(v.desde)), hasta: diaIso(Date.parse(v.hasta) - 1) } });
    const dura = (s: number | null) => (s == null ? "" : s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`);

    return (
        <div className="rounded-[12px] border border-border bg-card">
            <div className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
                <Film size={15} className="shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold leading-tight">Videos</p>
                    <p className="truncate text-[11.5px] text-muted-foreground">En el editor elegís cámaras, días, duración, audio y logos; el servidor lo arma a la resolución de la cámara.</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setComparando(true)} title="Dos fotos de la misma cámara, con una línea para descubrir una u otra"><ChevronsLeftRight /> Antes y después</Button>
                {puedeEditar && (
                    <Button size="sm" onClick={() => setEditor({ camara, dia })} title={fotosDelDia < 2 ? "Ese día esta cámara tiene pocas fotos: en el editor podés elegir otros días" : undefined}>
                        <Film /> Crear un video
                    </Button>
                )}
            </div>
            {videos === null ? (falla ? <p className="border-t border-border px-3.5 py-3 text-[12.5px] text-muted-foreground">No se pudieron leer los videos.</p>
                : <div className="relative m-3 grid h-16 place-items-center overflow-hidden rounded-[10px] bg-muted/40 esqueleto-brillo"><IsotipoAnimado size={22} titulo="Trayendo los videos" /></div>)
                : !videos.length ? <p className="border-t border-border px-3.5 py-3 text-[12.5px] text-muted-foreground">Todavía no se armó ningún video de este timelapse.</p> : (
                    <ul className="divide-y divide-border border-t border-border">
                        <AnimatePresence initial={false}>
                            {videos.map((v) => (
                                <motion.li key={v.id} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={suave} className="flex items-center gap-3 px-3.5 py-2.5">
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] font-semibold">{v.opciones?.titulo ? <>{v.opciones.titulo} · </> : null}<span className="capitalize">{diaDe(v)}</span> · {camarasDe(v)}</p>
                                        {v.estado === "LISTO" && <p className="truncate text-[11.5px] text-muted-foreground tabular-nums">{v.ancho && v.alto ? `${v.ancho} × ${v.alto} · ` : ""}{v.fotos?.toLocaleString("es-UY")} fotos · {dura(v.segundos)} · {peso(v.bytes || 0)}{v.pedidoPor ? ` · lo pidió ${v.pedidoPor}` : ""}{v.motivo ? ` · ${v.motivo}` : ""}</p>}
                                        {v.estado === "COLA" && <p className="text-[11.5px] text-muted-foreground">Esperando su turno: el servidor los arma de a uno.</p>}
                                        {v.estado === "ERROR" && <p className="truncate text-[11.5px] text-[var(--mal-texto,var(--aviso-texto))]" title={v.motivo || ""}>No se pudo armar: {v.motivo || "sin motivo anotado"}</p>}
                                        {v.estado === "ARMANDO" && (
                                            <div className="mt-1.5 flex items-center gap-2.5">
                                                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={v.avance} aria-valuemin={0} aria-valuemax={100}>
                                                    <motion.div className="h-full rounded-full bg-[var(--accion)]" initial={false} animate={{ width: `${Math.max(3, v.avance)}%` }} transition={{ duration: 0.6, ease: "easeOut" }} />
                                                </div>
                                                <span className="w-24 shrink-0 text-right text-[11.5px] text-muted-foreground tabular-nums">{v.avance < 40 ? "Juntando fotos" : "Armando"} {v.avance}%</span>
                                            </div>
                                        )}
                                    </div>
                                    {borrar === v.id ? (
                                        <span className="flex shrink-0 items-center gap-1.5">
                                            <span className="text-[12px] text-muted-foreground">¿Borrar este video?</span>
                                            <Button size="sm" variant="outline" className="tono-mal" onClick={() => quitar(v)}>Sí, borrar</Button>
                                            <Button size="sm" variant="ghost" onClick={() => setBorrar(null)}>No</Button>
                                        </span>
                                    ) : (
                                        <span className="flex shrink-0 items-center gap-0.5">
                                            {v.estado === "LISTO" && <Button size="sm" variant="ghost" title="Ver" onClick={() => setViendo(v)}><Play /></Button>}
                                            {v.estado === "LISTO" && <Button size="sm" variant="ghost" title="Descargar" asChild><a href={`/api/timelapse/video/archivo?id=${v.id}&descargar=1`}><Download /></a></Button>}
                                            {puedeEditar && (v.estado === "LISTO" || v.estado === "ERROR") && <Button size="sm" variant="ghost" title="Abrir el editor con lo mismo, para rearmarlo distinto" onClick={() => reeditar(v)}><Pencil /></Button>}
                                            {puedeEditar && v.estado !== "ARMANDO" && <Button size="sm" variant="ghost" title="Borrar el video (las fotos quedan)" onClick={() => setBorrar(v.id)}><Trash2 /></Button>}
                                        </span>
                                    )}
                                </motion.li>
                            ))}
                        </AnimatePresence>
                    </ul>
                )}
            <AnimatePresence>
                {viendo && <ReproductorTimelapse key={viendo.id} puedeEnviar={puedeEditar} alCerrar={() => setViendo(null)} alEditar={puedeEditar ? () => { const v = viendo; setViendo(null); reeditar(v); } : undefined}
                    video={{ id: viendo.id, titulo: viendo.opciones?.titulo || t.nombre, camara: camarasDe(viendo), cuando: diaDe(viendo), ancho: viendo.ancho, alto: viendo.alto, segundos: viendo.segundos, bytes: viendo.bytes, fotos: viendo.fotos }} />}
                {comparando && <CompararFotos key="comparar" timelapse={{ id: t.id, nombre: t.nombre }} camaras={t.camaras.map((id) => ({ id, nombre: nombreDe(id) }))} camaraInicial={camara} puedeEnviar={puedeEditar} alCerrar={() => setComparando(false)} />}
                {editor && <EditorDeVideo key="editor" timelapse={{ id: t.id, nombre: t.nombre }} camaras={t.camaras.map((id) => ({ id, nombre: nombreDe(id) }))} camaraInicial={editor.camara} diaInicial={editor.dia}
                    opcionesIniciales={editor.opciones} proyectoInicial={proyecto} alCambiarProyecto={setProyecto} puedeEditar={puedeEditar} alCerrar={(pedido) => { setEditor(null); if (pedido) traer(); }} />}
            </AnimatePresence>
        </div>
    );
}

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
