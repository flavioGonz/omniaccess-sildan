"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Crop, Film, Pause, Play, RotateCcw, SkipBack, SkipForward, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Girando, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { ZONA_SITIO, fechaDelSitio } from "@/lib/timelapse";

/**
 * El EDITOR de un video de timelapse (13/12/2026, Mauricio: «necesita mucho trabajo para que sea premium…
 * debo poder editar también, debe ser de alta calidad»). Acá se decide el video ANTES de armarlo: qué días,
 * qué franja del día, cuánto dura, qué fotos no van, el encuadre y el formato, y qué lleva (barra con fecha
 * y hora, logo, apertura y cierre). La vista previa pasa las fotos reales al ritmo elegido en el navegador;
 * el video de verdad —con fundido entre fotos y a la resolución de la cámara— lo arma el servidor.
 */
export type OpcionesEditor = {
    titulo: string; duracionSeg: number; horaDesde: string | null; horaHasta: string | null;
    barra: boolean; apertura: boolean; marca: boolean; formato: "original" | "16:9" | "9:16" | "1:1"; calidad: "original" | "1080";
    recorte: { x: number; y: number; w: number; h: number } | null;
};
type Foto = { id: string; instante: string; excluida: boolean; ancho: number | null; alto: number | null };
type Rect = { x: number; y: number; w: number; h: number };

export const OPCIONES_DE_FABRICA: OpcionesEditor = { titulo: "", duracionSeg: 20, horaDesde: null, horaHasta: null, barra: true, apertura: true, marca: true, formato: "original", calidad: "original", recorte: null };
const FORMATOS: { id: OpcionesEditor["formato"]; rotulo: string; razon: number | null; ayuda: string }[] = [
    { id: "original", rotulo: "Original", razon: null, ayuda: "Como la cámara" },
    { id: "16:9", rotulo: "16:9", razon: 16 / 9, ayuda: "Pantalla y YouTube" },
    { id: "9:16", rotulo: "9:16", razon: 9 / 16, ayuda: "Vertical, para redes" },
    { id: "1:1", rotulo: "1:1", razon: 1, ayuda: "Cuadrado" },
];
const APERTURA_Y_CIERRE_SEG = 4.4;
const json = { "content-type": "application/json" };
const HORA = new Intl.DateTimeFormat("en-GB", { timeZone: ZONA_SITIO, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
const horaDe = (v: string) => HORA.format(new Date(v));
const diaYHora = (v: string) => new Date(v).toLocaleString("es-UY", { timeZone: ZONA_SITIO, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
const sumarDias = (dia: string, n: number) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const acotar = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** El rectángulo más grande con esa razón (ancho/alto en píxeles) centrado dentro de otro, todo normalizado a la foto. */
function encajar(dentro: Rect, razon: number | null, razonFoto: number): Rect {
    if (!razon) return dentro;
    const r = razon / razonFoto;   // la razón en unidades normalizadas
    let w = dentro.w, h = dentro.w / r;
    if (h > dentro.h) { h = dentro.h; w = dentro.h * r; }
    return { x: dentro.x + (dentro.w - w) / 2, y: dentro.y + (dentro.h - h) / 2, w, h };
}

function Grupo({ titulo, ayuda, children }: { titulo: string; ayuda?: string; children: React.ReactNode }) {
    return (
        <section className="space-y-2 border-b border-border px-5 py-4 last:border-b-0">
            <div>
                <h3 className="text-[10.5px] font-bold uppercase tracking-[0.13em] text-muted-foreground">{titulo}</h3>
                {ayuda && <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{ayuda}</p>}
            </div>
            {children}
        </section>
    );
}
function Renglon({ rotulo, ayuda, children }: { rotulo: string; ayuda?: string; children: React.ReactNode }) {
    return (
        <label className="flex cursor-pointer items-center gap-3 py-1">
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold leading-tight">{rotulo}</span>{ayuda && <span className="block text-[11.5px] leading-snug text-muted-foreground">{ayuda}</span>}</span>
            {children}
        </label>
    );
}
const campo = "h-9 rounded-[8px] border border-border bg-background px-2.5 text-[13px] tabular-nums outline-none transition-colors focus-visible:border-[var(--accion)] disabled:opacity-50";

export function EditorDeVideo({ timelapse, camaras, camaraInicial, diaInicial, opcionesIniciales, puedeEditar, alCerrar }: {
    timelapse: { id: string; nombre: string }; camaras: { id: string; nombre: string }[]; camaraInicial: string; diaInicial: string;
    opcionesIniciales?: Partial<OpcionesEditor> & { desde?: string; hasta?: string }; puedeEditar: boolean; alCerrar: (pedido: boolean) => void;
}) {
    const [camara, setCamara] = useState(camaraInicial);
    const [desde, setDesde] = useState(opcionesIniciales?.desde || diaInicial);
    const [hasta, setHasta] = useState(opcionesIniciales?.hasta || diaInicial);
    const [op, setOp] = useState<OpcionesEditor>({ ...OPCIONES_DE_FABRICA, ...opcionesIniciales });
    const cambiar = (c: Partial<OpcionesEditor>) => setOp((p) => ({ ...p, ...c }));
    const [fotos, setFotos] = useState<Foto[] | null>(null);
    const [meta, setMeta] = useState<{ primera: string | null; ultima: string | null; recortado: boolean; total: number }>({ primera: null, ultima: null, recortado: false, total: 0 });
    const [falla, setFalla] = useState<string | null>(null);
    const [i, setI] = useState(0);
    const [andando, setAndando] = useState(false);
    const [encuadrando, setEncuadrando] = useState(false);
    const [pidiendo, setPidiendo] = useState(false);
    const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);

    // Las fotos del rango. Cambiar de cámara o de días vuelve a pedir; lo demás se resuelve acá.
    useEffect(() => {
        let vivo = true; setFotos(null); setFalla(null); setI(0); setAndando(false);
        fetch(`/api/timelapse/fotos?timelapse=${encodeURIComponent(timelapse.id)}&camara=${encodeURIComponent(camara)}&desde=${desde}&hasta=${hasta}`, { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!vivo) return; if (r.ok && j?.ok) { setFotos(j.fotos); setMeta({ primera: j.primera, ultima: j.ultima, recortado: !!j.recortado, total: j.total }); } else setFalla(j?.error || `El servidor respondió ${r.status}`); })
            .catch(() => { if (vivo) setFalla("sin respuesta del servidor"); });
        return () => { vivo = false; };
    }, [timelapse.id, camara, desde, hasta]);

    const enFranja = useCallback((f: Foto) => { if (!op.horaDesde || !op.horaHasta) return true; const t = horaDe(f.instante); return t >= op.horaDesde && t <= op.horaHasta; }, [op.horaDesde, op.horaHasta]);
    const activas = useMemo(() => (fotos || []).filter((f) => !f.excluida && enFranja(f)), [fotos, enFranja]);
    const actual = activas[Math.min(i, Math.max(0, activas.length - 1))] || null;
    const ritmo = acotar(Math.round((activas.length / Math.max(1, op.duracionSeg)) * 100) / 100, 1, 30);
    const cuerpoSeg = activas.length > 1 ? (activas.length - 1) / ritmo + 1 : 0;
    const totalSeg = cuerpoSeg + (op.apertura ? APERTURA_Y_CIERRE_SEG : 0);

    // La vista previa: pasa las fotos al ritmo elegido (hasta 12 por segundo: más no agrega y el navegador no llega a bajarlas).
    useEffect(() => {
        if (!andando || activas.length < 2) return;
        const iv = setInterval(() => setI((p) => (p + 1 >= activas.length ? 0 : p + 1)), 1000 / Math.min(ritmo, 12));
        return () => clearInterval(iv);
    }, [andando, activas.length, ritmo]);
    // Las próximas ya bajando, para que al pasar no se vea el hueco.
    useEffect(() => { for (let k = 1; k <= 4; k++) { const f = activas[i + k]; if (f) { const im = new window.Image(); im.src = `/api/timelapse/foto?id=${f.id}&w=1280`; } } }, [i, activas]);
    useEffect(() => { const t = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar(false); if (e.key === " " && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); setAndando((v) => !v); } }; window.addEventListener("keydown", t); return () => window.removeEventListener("keydown", t); }, [alCerrar]);

    // El tamaño de la foto: el que guardó el servidor; para las viejas, el de la imagen cargada.
    const dims = actual?.ancho && actual?.alto ? { w: actual.ancho, h: actual.alto } : natural;
    // Un subflujo CIF/D1 guarda la imagen panorámica apretada (lib-timelapse-video › tamanoReal): se muestra 16:9, como va a salir.
    const apretada = !!dims && ["352x288", "704x576", "720x576", "352x240", "704x480", "720x480"].includes(`${dims.w}x${dims.h}`);
    const razonFoto = dims ? (apretada ? 16 / 9 : dims.w / dims.h) : 16 / 9;
    const formato = FORMATOS.find((f) => f.id === op.formato) || FORMATOS[0];
    const visible = encajar(op.recorte || { x: 0, y: 0, w: 1, h: 1 }, formato.razon, razonFoto);
    const hayCorte = !!op.recorte || !!formato.razon;
    const salida = dims ? (() => {
        let w = dims.w * visible.w, h = (apretada ? (dims.w * 9) / 16 : dims.h) * visible.h;
        const f = Math.min(1, (op.calidad === "1080" ? (w >= h ? 1920 : 1080) : 3840) / w, (op.calidad === "1080" ? (w >= h ? 1080 : 1920) : 2160) / h);
        w = Math.round((w * f) / 2) * 2; h = Math.round((h * f) / 2) * 2;
        return { w, h };
    })() : null;

    // El marco de la vista previa: lo más grande que entra en el lugar con la proporción de la foto más la barra.
    const lugar = useRef<HTMLDivElement>(null);
    const [sitio, setSitio] = useState<{ w: number; h: number } | null>(null);
    useEffect(() => {
        const el = lugar.current; if (!el) return;
        const medir = () => setSitio({ w: el.clientWidth - 40, h: el.clientHeight - 40 });
        medir(); const ro = new ResizeObserver(medir); ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const razonMarco = razonFoto / (1 + (op.barra || op.marca ? 1 / 13 : 0));
    const marco = sitio && sitio.w > 0 && sitio.h > 0 ? (sitio.w / sitio.h > razonMarco ? { width: Math.floor(sitio.h * razonMarco), height: sitio.h } : { width: sitio.w, height: Math.floor(sitio.w / razonMarco) }) : null;

    // Dibujar el encuadre arrastrando sobre la foto.
    const caja = useRef<HTMLDivElement>(null);
    const arrastre = useRef<{ x: number; y: number } | null>(null);
    const puntoDe = (e: React.PointerEvent) => { const r = caja.current!.getBoundingClientRect(); return { x: acotar((e.clientX - r.left) / r.width, 0, 1), y: acotar((e.clientY - r.top) / r.height, 0, 1) }; };
    const alBajar = (e: React.PointerEvent) => { if (!encuadrando) return; e.preventDefault(); (e.target as HTMLElement).setPointerCapture(e.pointerId); arrastre.current = puntoDe(e); };
    const alMover = (e: React.PointerEvent) => {
        const a = arrastre.current; if (!a) return;
        const p = puntoDe(e);
        const r = { x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) };
        if (r.w > 0.02 && r.h > 0.02) cambiar({ recorte: r });
    };
    const alSoltar = () => {
        if (!arrastre.current) return; arrastre.current = null;
        setOp((p) => (p.recorte && (p.recorte.w < 0.1 || p.recorte.h < 0.1) ? { ...p, recorte: null } : p));
        setEncuadrando(false);
    };

    const excluir = async (f: Foto, excluida: boolean) => {
        setFotos((l) => (l || []).map((x) => (x.id === f.id ? { ...x, excluida } : x)));
        try {
            const j = await fetch("/api/timelapse/foto", { method: "POST", headers: json, body: JSON.stringify({ id: f.id, excluida }) }).then((r) => r.json());
            if (!j?.ok) throw new Error(j?.error || "No se pudo guardar");
        } catch (e) {
            setFotos((l) => (l || []).map((x) => (x.id === f.id ? { ...x, excluida: !excluida } : x)));
            toast.error(`${(e as Error).message || "No se pudo guardar"}: la foto queda como estaba`);
        }
    };
    const pedir = async () => {
        setPidiendo(true);
        try {
            const j = await fetch("/api/timelapse/video", { method: "POST", headers: json, body: JSON.stringify({ timelapse: timelapse.id, camara, desde, hasta, opciones: op }) }).then((r) => r.json());
            if (j?.ok) { toast.success(j.antes > 0 ? `Pedido: hay ${j.antes} antes en la cola` : `Pedido: se arma con ${j.fotos} fotos`); alCerrar(true); return; }
            toast.error(j?.error || "No se pudo pedir el video");
        } catch { toast.error("No se pudo pedir el video: sin respuesta del servidor"); }
        setPidiendo(false);
    };

    const primerDia = meta.primera ? fechaDelSitio(Date.parse(meta.primera)) : undefined, ultimoDia = meta.ultima ? fechaDelSitio(Date.parse(meta.ultima)) : undefined;
    const fuera = (fotos || []).filter((f) => f.excluida).length, deNoche = (fotos || []).filter((f) => !f.excluida && !enFranja(f)).length;
    const nombreCamara = camaras.find((c) => c.id === camara)?.nombre || "Cámara";

    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="fixed inset-0 z-[2900] flex flex-col bg-background" role="dialog" aria-label="Editor de video del timelapse">
            <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
                <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-muted"><Film size={16} /></span>
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-bold leading-tight">Editor de video</h2>
                    <p className="truncate text-[12px] text-muted-foreground">{timelapse.nombre} · {nombreCamara}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => alCerrar(false)}><X /> Cerrar</Button>
            </header>

            <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_380px]">
                {/* ── La vista previa y la tira ── */}
                <div className="flex min-h-0 flex-col bg-muted/30">
                    <div ref={lugar} className="relative grid min-h-0 flex-1 place-items-center overflow-hidden p-5">
                        {falla ? <p className="text-[13px] text-muted-foreground">No se pudieron traer las fotos: {falla}.</p>
                            : fotos === null ? <div className="relative grid h-full w-full place-items-center overflow-hidden rounded-[14px] bg-muted/50 esqueleto-brillo"><IsotipoAnimado size={40} titulo="Trayendo las fotos" /></div>
                            : !actual ? <p className="max-w-[420px] text-center text-[13px] text-muted-foreground">{fotos.length ? "Con esa franja horaria y las fotos sacadas no queda ninguna para el video." : "En esos días esta cámara no tiene fotos."}</p> : (
                                <div className="flex max-h-full max-w-full flex-col overflow-hidden rounded-[12px] bg-[#0b0b0f] shadow-[0_18px_60px_-20px_rgba(0,0,0,.45)] ring-1 ring-black/10" style={marco || { width: "100%", height: "100%" }}>
                                    <div ref={caja} onPointerDown={alBajar} onPointerMove={alMover} onPointerUp={alSoltar} onPointerCancel={alSoltar}
                                        className={cn("relative min-h-0 flex-1 touch-none select-none overflow-hidden", encuadrando && "cursor-crosshair")}>
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={`/api/timelapse/foto?id=${actual.id}&w=1280`} alt="" draggable={false} onLoad={(e) => { const im = e.currentTarget; if (!natural) setNatural({ w: im.naturalWidth, h: im.naturalHeight }); }} className="absolute inset-0 h-full w-full object-fill" />
                                        {/* Lo que queda adentro del video: lo de afuera se oscurece. */}
                                        {hayCorte && <motion.div initial={false} animate={{ left: `${visible.x * 100}%`, top: `${visible.y * 100}%`, width: `${visible.w * 100}%`, height: `${visible.h * 100}%` }} transition={{ duration: arrastre.current ? 0 : 0.25, ease: [0.22, 1, 0.36, 1] }}
                                            className="pointer-events-none absolute rounded-[3px] shadow-[0_0_0_9999px_rgba(0,0,0,.6)] ring-1 ring-white/80" />}
                                        {encuadrando && <span className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-[8px] bg-black/70 px-2.5 py-1 text-[12px] font-semibold text-white">Arrastrá sobre la imagen la zona que querés ver</span>}
                                    </div>
                                    {(op.barra || op.marca) && (
                                        <div className="flex shrink-0 items-center gap-3 px-[2.2%] text-white" style={{ height: `${100 / 14}%`, fontSize: "clamp(9px, 1.25vw, 15px)" }}>
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            {op.marca && <img src="/logo-omniaccess-white.png" alt="" className="h-[86%] w-auto" />}
                                            <span className="min-w-0 flex-1 truncate font-bold">{nombreCamara}<span className="mx-[0.7em] opacity-60">·</span>{op.titulo || timelapse.nombre}</span>
                                            {op.barra && <span className="shrink-0 tabular-nums opacity-90">{diaYHora(actual.instante)}</span>}
                                        </div>
                                    )}
                                </div>
                            )}
                    </div>

                    {/* Los controles de la vista previa */}
                    <div className="flex shrink-0 items-center gap-3 border-t border-border bg-background px-5 py-2.5">
                        <Button size="sm" variant="ghost" aria-label="Al principio" disabled={activas.length < 2} onClick={() => setI(0)}><SkipBack /></Button>
                        <Button size="sm" disabled={activas.length < 2} onClick={() => setAndando((v) => !v)} aria-label={andando ? "Pausar" : "Reproducir"}>{andando ? <Pause /> : <Play />}</Button>
                        <Button size="sm" variant="ghost" aria-label="Al final" disabled={activas.length < 2} onClick={() => setI(Math.max(0, activas.length - 1))}><SkipForward /></Button>
                        <input type="range" min={0} max={Math.max(0, activas.length - 1)} value={Math.min(i, Math.max(0, activas.length - 1))} onChange={(e) => { setAndando(false); setI(Number(e.target.value)); }} disabled={activas.length < 2}
                            aria-label="Posición en el video" className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--accion)]" />
                        <span className="w-[150px] shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{actual ? `${Math.min(i, activas.length - 1) + 1} de ${activas.length} · ${horaDe(actual.instante)}` : "—"}</span>
                    </div>

                    {/* La tira: todas las fotos del rango. Las que no van quedan apagadas, y se pueden devolver. */}
                    <div className="shrink-0 border-t border-border bg-background">
                        <div className="flex items-center gap-2 px-5 pt-2 text-[11.5px] text-muted-foreground">
                            <span className="font-semibold text-foreground">{activas.length.toLocaleString("es-UY")} fotos en el video</span>
                            {fuera > 0 && <span>· {fuera} sacadas a mano</span>}{deNoche > 0 && <span>· {deNoche} fuera de la franja</span>}
                            {meta.recortado && <span className="text-[var(--aviso-texto)]">· el rango tiene {meta.total.toLocaleString("es-UY")}: se muestran las primeras {fotos?.length.toLocaleString("es-UY")}</span>}
                            {puedeEditar && <span className="ml-auto">Pasá el mouse por una foto para sacarla del video</span>}
                        </div>
                        <div className="flex gap-1.5 overflow-x-auto px-5 pb-3 pt-2 [scrollbar-width:thin]">
                            {(fotos || []).map((f) => {
                                const va = !f.excluida && enFranja(f), es = actual?.id === f.id;
                                return (
                                    <div key={f.id} className="group relative h-[54px] w-24 shrink-0">
                                        <button type="button" disabled={!va} onClick={() => { setAndando(false); setI(Math.max(0, activas.findIndex((x) => x.id === f.id))); }}
                                            className={cn("absolute inset-0 overflow-hidden rounded-[6px] bg-muted outline-none transition-[opacity,box-shadow] duration-200", es ? "ring-2 ring-[var(--accion)]" : "ring-1 ring-border", !va && "opacity-30")}>
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img src={`/api/timelapse/foto?id=${f.id}&w=160`} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
                                            <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[10px] font-semibold tabular-nums text-white">{horaDe(f.instante)}</span>
                                        </button>
                                        {puedeEditar && enFranja(f) && (
                                            <button type="button" onClick={() => excluir(f, !f.excluida)} title={f.excluida ? "Devolverla al video" : "Sacarla del video (la foto no se borra)"} aria-label={f.excluida ? "Devolver la foto al video" : "Sacar la foto del video"}
                                                className={cn("absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/75 text-white transition-opacity duration-150 hover:bg-black", f.excluida ? "opacity-100" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100")}>
                                                {f.excluida ? <Undo2 size={11} /> : <X size={11} />}
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* ── Lo que se decide ── */}
                <aside className="flex min-h-0 flex-col border-l border-border bg-background">
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        {camaras.length > 1 && (
                            <Grupo titulo="Cámara">
                                <select value={camara} onChange={(e) => { setCamara(e.target.value); setNatural(null); cambiar({ recorte: null }); }} className={cn(campo, "w-full")}>
                                    {camaras.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                                </select>
                            </Grupo>
                        )}
                        <Grupo titulo="Qué días">
                            <div className="grid grid-cols-2 gap-2">
                                <label className="space-y-1"><span className="block text-[11.5px] text-muted-foreground">Desde</span><input type="date" value={desde} min={primerDia} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} className={cn(campo, "w-full")} /></label>
                                <label className="space-y-1"><span className="block text-[11.5px] text-muted-foreground">Hasta</span><input type="date" value={hasta} min={desde} max={ultimoDia} onChange={(e) => e.target.value && setHasta(e.target.value)} className={cn(campo, "w-full")} /></label>
                            </div>
                            {ultimoDia && primerDia && (
                                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-semibold text-[var(--accion)]">
                                    <button type="button" className="hover:underline" onClick={() => { setDesde(ultimoDia); setHasta(ultimoDia); }}>El último día</button>
                                    <button type="button" className="hover:underline" onClick={() => { const d = sumarDias(ultimoDia, -6); setDesde(d < primerDia ? primerDia : d); setHasta(ultimoDia); }}>Los últimos 7</button>
                                    <button type="button" className="hover:underline" onClick={() => { setDesde(primerDia); setHasta(ultimoDia); }}>Todo, desde el {new Date(`${primerDia}T12:00:00`).toLocaleDateString("es-UY", { day: "numeric", month: "short" })}</button>
                                </div>
                            )}
                            <Renglon rotulo="Sólo una franja del día" ayuda="Para saltear la noche: entran las fotos entre esas dos horas.">
                                <Switch checked={!!op.horaDesde} onCheckedChange={(v) => cambiar(v ? { horaDesde: "07:00", horaHasta: "19:00" } : { horaDesde: null, horaHasta: null })} />
                            </Renglon>
                            {op.horaDesde && op.horaHasta && (
                                <div className="grid grid-cols-2 gap-2">
                                    <input type="time" value={op.horaDesde} onChange={(e) => e.target.value && e.target.value < op.horaHasta! && cambiar({ horaDesde: e.target.value })} aria-label="Desde qué hora" className={cn(campo, "w-full")} />
                                    <input type="time" value={op.horaHasta} onChange={(e) => e.target.value && e.target.value > op.horaDesde! && cambiar({ horaHasta: e.target.value })} aria-label="Hasta qué hora" className={cn(campo, "w-full")} />
                                </div>
                            )}
                        </Grupo>
                        <Grupo titulo="Cuánto dura">
                            <div className="flex items-center gap-3">
                                <input type="range" min={3} max={180} value={Math.min(180, op.duracionSeg)} onChange={(e) => cambiar({ duracionSeg: Number(e.target.value) })} aria-label="Duración del video en segundos" className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--accion)]" />
                                <span className="w-14 shrink-0 text-right text-[14px] font-bold tabular-nums">{op.duracionSeg} s</span>
                            </div>
                            <p className="text-[11.5px] leading-snug text-muted-foreground tabular-nums">
                                {activas.length < 2 ? "Hacen falta al menos dos fotos." : <>{activas.length.toLocaleString("es-UY")} fotos a {ritmo.toLocaleString("es-UY")} por segundo, con fundido entre una y otra. El video queda de <b className="text-foreground">{Math.round(totalSeg)} s</b>{op.apertura ? " con la apertura y el cierre" : ""}.{activas.length / op.duracionSeg > 30 ? " Son muchas fotos para esa duración: va a 30 por segundo y dura más." : ""}</>}
                            </p>
                        </Grupo>
                        <Grupo titulo="Título">
                            <Input value={op.titulo} maxLength={70} placeholder={timelapse.nombre} onChange={(e) => cambiar({ titulo: e.target.value })} />
                            <p className="text-[11.5px] text-muted-foreground">Sale en la apertura y en la barra. Vacío, lleva el nombre del timelapse.</p>
                        </Grupo>
                        <Grupo titulo="Qué lleva">
                            <Renglon rotulo="Barra con fecha y hora" ayuda="Debajo de la imagen: no pisa lo que escribe la cámara."><Switch checked={op.barra} onCheckedChange={(v) => cambiar({ barra: v })} /></Renglon>
                            <Renglon rotulo="Logo" ayuda="En la barra, a la izquierda."><Switch checked={op.marca} onCheckedChange={(v) => cambiar({ marca: v })} /></Renglon>
                            <Renglon rotulo="Apertura y cierre animados" ayuda="El logo, el título y las fechas al empezar; el logo al terminar."><Switch checked={op.apertura} onCheckedChange={(v) => cambiar({ apertura: v })} /></Renglon>
                        </Grupo>
                        <Grupo titulo="Formato y encuadre">
                            <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Formato">
                                {FORMATOS.map((f) => {
                                    const on = op.formato === f.id, r = f.razon ?? razonFoto;
                                    return (
                                        <button key={f.id} type="button" role="radio" aria-checked={on} title={f.ayuda} onClick={() => cambiar({ formato: f.id })}
                                            className={cn("flex h-[62px] flex-col items-center justify-center gap-1.5 rounded-[9px] border text-[11.5px] font-semibold transition-colors", on ? "border-[var(--accion)] bg-[var(--accion)]/[0.06] text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                                            <span className={cn("rounded-[2px] border-[1.5px]", on ? "border-[var(--accion)]" : "border-current")} style={r >= 1 ? { width: 26, height: 26 / r } : { height: 24, width: 24 * r }} />
                                            {f.rotulo}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                                <Button size="sm" variant={encuadrando ? "default" : "outline"} disabled={!actual} onClick={() => { setAndando(false); setEncuadrando((v) => !v); }}><Crop /> {op.recorte ? "Volver a encuadrar" : "Encuadrar una zona"}</Button>
                                {op.recorte && <Button size="sm" variant="ghost" onClick={() => cambiar({ recorte: null })}><RotateCcw /> Imagen completa</Button>}
                            </div>
                        </Grupo>
                        <Grupo titulo="Calidad">
                            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Calidad">
                                {([["original", "La de la cámara", "Hasta 4K. Tarda más en armarse."], ["1080", "Full HD", "Más liviano y más rápido."]] as const).map(([id, rotulo, ayuda]) => (
                                    <button key={id} type="button" role="radio" aria-checked={op.calidad === id} onClick={() => cambiar({ calidad: id })}
                                        className={cn("rounded-[9px] border px-3 py-2 text-left transition-colors", op.calidad === id ? "border-[var(--accion)] bg-[var(--accion)]/[0.06]" : "border-border hover:bg-muted/50")}>
                                        <span className="block text-[13px] font-semibold">{rotulo}</span><span className="block text-[11.5px] leading-snug text-muted-foreground">{ayuda}</span>
                                    </button>
                                ))}
                            </div>
                            {salida && <p className="text-[11.5px] text-muted-foreground tabular-nums">El video sale de <b className="text-foreground">{salida.w} × {salida.h}</b>{dims && dims.w < 1000 ? ". Estas fotos son del flujo secundario de la cámara: el principal no llegó a tiempo cuando se sacaron." : "."}</p>}
                        </Grupo>
                    </div>
                    <div className="shrink-0 space-y-2 border-t border-border px-5 py-3.5">
                        {puedeEditar ? (
                            <Button className="w-full" disabled={pidiendo || activas.length < 2} onClick={pedir}>{pidiendo ? <Girando size={15} /> : <Film />} Armar el video</Button>
                        ) : <p className="text-[12px] text-muted-foreground">Para armar videos hace falta el permiso «Editar timelapses».</p>}
                        <p className="text-[11.5px] leading-snug text-muted-foreground">Lo arma el servidor, de a uno y sin apuro para no frenar la recepción de eventos. El avance se ve en la lista de videos.</p>
                    </div>
                </aside>
            </div>
        </motion.div>
    );
}
