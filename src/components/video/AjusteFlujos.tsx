"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal, X, Check, AlertTriangle, RefreshCw, MonitorPlay, Film } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";

type Flujo = { codec: string; ancho: number; alto: number; fps: number; bitrate: number; control: string; activo: boolean };
type Opciones = { resoluciones: { nombre: string; ancho: number; alto: number }[]; codecs: string[]; fpsMax: number; bitrateMin: number; bitrateMax: number; bitrateSugerido: number | null };
type Leido = { puedeGuardar?: boolean } & ({ ok: true; canal: number; grabador: string; principal: Flujo; secundario: Flujo; opciones: { principal: Opciones; secundario: Opciones } | null; error?: string } | { ok: false; motivo: string });

const CUADROS = [1, 2, 3, 5, 8, 10, 12, 15, 20, 25, 30];
const BITRATES = [128, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144, 8192, 10240, 12288, 16384];
const forma = (f: Flujo) => { const r = f.ancho / (f.alto || 1); return Math.abs(r - 16 / 9) < 0.03 ? "16:9" : Math.abs(r - 4 / 3) < 0.03 ? "4:3" : r > 2 ? "panorámica" : `${r.toFixed(2)}:1`; };
const igual = (a: Flujo, b: Flujo) => a.codec === b.codec && a.ancho === b.ancho && a.alto === b.alto && a.fps === b.fps && a.bitrate === b.bitrate && a.control === b.control;

/**
 * «Ajustar video» de una cámara (2/12, SST): resolución, cuadros, códec y bitrate de sus dos flujos,
 * leídos de la cámara y escritos en ella. Es UNA pieza para el calibrador y para el cajón del equipo.
 * Las opciones son las que da el propio equipo; el cambio se confirma antes de escribir y después
 * se muestra lo que quedó, releído.
 */
export function AjusteFlujos({ deviceId, nombre, variante = "icono", className }: {
    deviceId: string; nombre?: string;
    /** "icono": el botón redondo de la barra del calibrador. "fila": el renglón del cajón del equipo. */
    variante?: "icono" | "fila";
    className?: string;
}) {
    const [abierto, setAbierto] = useState(false);
    const [leido, setLeido] = useState<Leido | null>(null);
    const [p, setP] = useState<Flujo | null>(null);
    const [s, setS] = useState<Flujo | null>(null);
    const [paso, setPaso] = useState<"editar" | "confirmar" | "guardando">("editar");
    const [aviso, setAviso] = useState<{ bien: boolean; texto: string } | null>(null);

    /*
     * Dónde se dibuja: dentro del cajón o diálogo que lo abrió, si hay uno. Un cajón modal atrapa el
     * foco y los clics de todo lo que quede fuera de él; colgado del <body>, los selectores de acá
     * no se podrían tocar.
     */
    const ancla = useRef<HTMLSpanElement>(null);
    const [destino, setDestino] = useState<Element | null>(null);
    const abrir = () => { setDestino(ancla.current?.closest('[role="dialog"]') || document.body); setAbierto(true); };

    const traer = useCallback(() => {
        setLeido(null); setAviso(null); setPaso("editar");
        fetch(`/api/devices/flujos?deviceId=${encodeURIComponent(deviceId)}`, { cache: "no-store" }).then((r) => r.json())
            .then((j: Leido) => { setLeido(j); if (j.ok) { setP(j.principal); setS(j.secundario); } })
            .catch(() => setLeido({ ok: false, motivo: "Sin conexión con el servidor." }));
    }, [deviceId]);
    useEffect(() => { if (abierto) traer(); }, [abierto, traer]);

    // El calibrador y las fichas escuchan el teclado en toda la ventana: mientras esto está abierto, no.
    useEffect(() => {
        if (!abierto) return;
        const tecla = (e: KeyboardEvent) => { e.stopImmediatePropagation(); if (e.key === "Escape") { e.preventDefault(); setAbierto(false); } };
        window.addEventListener("keydown", tecla, true);
        return () => window.removeEventListener("keydown", tecla, true);
    }, [abierto]);

    const ok = leido && leido.ok ? leido : null;
    // Sin el permiso «Editar dispositivos» se ve, pero no se cambia (el servidor lo rechazaría igual).
    const soloVer = !!leido && leido.puedeGuardar === false;
    const cambioP = ok && p ? !igual(p, ok.principal) : false, cambioS = ok && s ? !igual(s, ok.secundario) : false;
    const guardar = async () => {
        if (!ok || !p || !s) return;
        setPaso("guardando"); setAviso(null);
        const solo = (n: Flujo, v: Flujo) => ({ ...(n.codec !== v.codec ? { codec: n.codec } : {}), ...(n.ancho !== v.ancho || n.alto !== v.alto ? { ancho: n.ancho, alto: n.alto } : {}), ...(n.fps !== v.fps ? { fps: n.fps } : {}), ...(n.bitrate !== v.bitrate ? { bitrate: n.bitrate } : {}), ...(n.control !== v.control ? { control: n.control } : {}) });
        try {
            const j: Leido = await fetch("/api/devices/flujos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ deviceId, ...(cambioP ? { principal: solo(p, ok.principal) } : {}), ...(cambioS ? { secundario: solo(s, ok.secundario) } : {}) }) }).then((r) => r.json());
            if (j.ok) { setLeido(j); setP(j.principal); setS(j.secundario); setAviso(j.error ? { bien: false, texto: j.error } : { bien: true, texto: "Guardado en la cámara. Esto es lo que quedó, releído del equipo." }); }
            else setAviso({ bien: false, texto: (j as any).motivo || (j as any).error || "No se pudo guardar." });
        } catch { setAviso({ bien: false, texto: "Sin conexión con el servidor." }); }
        setPaso("editar");
    };

    const boton = variante === "icono"
        ? <button type="button" onClick={abrir} title="Ajustar video: resolución, cuadros y bitrate de los flujos de la cámara"
            className={cn("grid h-9 w-9 place-items-center rounded-full text-foreground/60 hover:bg-foreground/[0.08] hover:text-foreground", className)}><SlidersHorizontal size={15} /></button>
        : <button type="button" onClick={abrir}
            className={cn("flex w-full items-center gap-3 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-left hover:bg-muted/60", className)}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--accion)]/12 text-[var(--accion)]"><SlidersHorizontal size={16} /></span>
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold">Ajustar video</span><span className="block text-[11.5px] text-muted-foreground">Resolución, cuadros por segundo, códec y bitrate del flujo principal y del secundario.</span></span>
        </button>;

    return (
        <>
            <span ref={ancla} className="contents">{boton}</span>
            {abierto && destino && createPortal(
                <div role="dialog" aria-modal="true" aria-label="Ajustar video de la cámara" style={{ pointerEvents: "auto" }} className="fixed inset-0 z-[3600] grid place-items-center bg-black/60 p-4" onPointerDown={(e) => { if (e.target === e.currentTarget && paso !== "guardando") setAbierto(false); }}>
                    <div className="w-[min(720px,100%)] max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-card text-foreground shadow-2xl">
                        <header className="flex items-start gap-3 border-b border-border px-5 py-4">
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--accion)]/12 text-[var(--accion)]"><SlidersHorizontal size={18} /></span>
                            <div className="min-w-0 flex-1">
                                <h2 className="text-[16px] font-bold leading-tight">Ajustar video{nombre ? ` · ${nombre}` : ""}</h2>
                                <p className="text-[12px] text-muted-foreground">{ok ? `Canal ${ok.canal} del grabador. De estos flujos salen el vivo, la grabación, la foto y el clip de cada evento.` : "Los dos flujos de la cámara."}</p>
                            </div>
                            <button type="button" onClick={traer} title="Volver a leer de la cámara" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><RefreshCw size={15} /></button>
                            <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><X size={16} /></button>
                        </header>

                        {!leido && <div className="flex items-center gap-2.5 px-5 py-10 text-[13px] text-muted-foreground"><Loader2 size={16} /> Leyendo la configuración de la cámara…</div>}
                        {leido && !leido.ok && <div className="flex items-start gap-2.5 px-5 py-8 text-[13px]"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-500" /><span>{leido.motivo}</span></div>}

                        {ok && p && s && (
                            <>
                                <div className="grid gap-3 p-5 sm:grid-cols-2">
                                    <Tarjeta titulo="Principal" ayuda="La grabación, la reproducción, la foto del evento y el clip." icono={Film} f={p} op={ok.opciones?.principal || null} original={ok.principal} alCambiar={setP} bloqueado={paso !== "editar" || soloVer} />
                                    <Tarjeta titulo="Secundario" ayuda="La grilla del monitor y el vivo liviano." icono={MonitorPlay} f={s} op={ok.opciones?.secundario || null} original={ok.secundario} alCambiar={setS} bloqueado={paso !== "editar" || soloVer}
                                        nota={forma(s) !== forma(p) ? `Tiene otra forma que el principal (${forma(s)} contra ${forma(p)}): el visor lo estira para que coincida.` : undefined} />
                                </div>
                                {!ok.opciones && <p className="mx-5 mb-3 rounded-lg bg-amber-500/12 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400">El grabador no dijo qué valores acepta este canal, así que sólo se muestra lo que tiene: no se escribe a ciegas.</p>}
                                {aviso && <p className={cn("mx-5 mb-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px]", aviso.bien ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : "bg-red-500/12 text-red-600 dark:text-red-400")}>{aviso.bien ? <Check size={15} className="mt-0.5 shrink-0" /> : <AlertTriangle size={15} className="mt-0.5 shrink-0" />}{aviso.texto}</p>}
                                <footer className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3.5">
                                    {paso === "confirmar" ? (
                                        <>
                                            <p className="min-w-0 flex-1 text-[12.5px] leading-snug"><b>Se escribe en la cámara.</b> El vivo y la grabación de este canal se cortan unos segundos mientras cambia. ¿Seguimos?</p>
                                            <button type="button" onClick={() => setPaso("editar")} className="h-9 rounded-lg px-3.5 text-[12.5px] font-semibold text-muted-foreground hover:bg-muted">Volver</button>
                                            <button type="button" onClick={guardar} className="h-9 rounded-lg bg-[var(--accion)] px-4 text-[12.5px] font-semibold text-white hover:brightness-110">Sí, escribir</button>
                                        </>
                                    ) : (
                                        <>
                                            <p className="min-w-0 flex-1 text-[11.5px] text-muted-foreground">{soloVer ? "Sólo lectura: cambiarlo pide el permiso «Editar dispositivos»." : cambioP || cambioS ? "Hay cambios sin guardar." : "Las opciones son las que acepta esta cámara."}</p>
                                            {(cambioP || cambioS) && paso === "editar" && <button type="button" onClick={() => { setP(ok.principal); setS(ok.secundario); }} className="h-9 rounded-lg px-3.5 text-[12.5px] font-semibold text-muted-foreground hover:bg-muted">Deshacer</button>}
                                            <button type="button" style={soloVer ? { display: "none" } : undefined} disabled={!(cambioP || cambioS) || !ok.opciones || paso === "guardando"} onClick={() => setPaso("confirmar")}
                                                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-4 text-[12.5px] font-semibold text-background disabled:opacity-40">{paso === "guardando" ? <><Loader2 size={14} /> Escribiendo…</> : "Guardar en la cámara"}</button>
                                        </>
                                    )}
                                </footer>
                            </>
                        )}
                    </div>
                </div>, destino)}
        </>
    );
}

function Tarjeta({ titulo, ayuda, icono: I, f, op, original, alCambiar, bloqueado, nota }: {
    titulo: string; ayuda: string; icono: typeof Film; f: Flujo; op: Opciones | null; original: Flujo; alCambiar: (f: Flujo) => void; bloqueado: boolean; nota?: string;
}) {
    const sel = "h-9 w-full rounded-lg border border-border bg-background px-2.5 text-[13px] font-medium outline-none focus:border-[var(--accion)] disabled:opacity-60";
    // Lo que tiene hoy se ofrece siempre, aunque el equipo no lo liste: si no, el selector mostraría otra cosa.
    const resoluciones = op ? (op.resoluciones.some((r) => r.ancho === f.ancho && r.alto === f.alto) || !(original.ancho === f.ancho && original.alto === f.alto) ? op.resoluciones : [{ nombre: `${f.ancho}x${f.alto}`, ancho: f.ancho, alto: f.alto }, ...op.resoluciones]) : [{ nombre: `${f.ancho}x${f.alto}`, ancho: f.ancho, alto: f.alto }];
    const cuadros = [...new Set([...CUADROS.filter((c) => c <= (op?.fpsMax || 30)), original.fps])].sort((a, b) => a - b);
    const bitrates = [...new Set([...BITRATES.filter((b) => !op || (b >= op.bitrateMin && b <= op.bitrateMax)), original.bitrate])].sort((a, b) => a - b);
    const codecs = [...new Set([...(op?.codecs || []), original.codec])];
    const sin = !op || bloqueado;
    const Campo = ({ r, children, cambio }: { r: string; children: React.ReactNode; cambio: boolean }) => (
        <label className="block"><span className="mb-1 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.09em] text-muted-foreground">{r}{cambio && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" title="Cambiado" />}</span>{children}</label>
    );
    return (
        <section className="rounded-xl border border-border bg-muted/25 p-3.5">
            <div className="mb-3 flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-background text-foreground/70"><I size={15} /></span>
                <div className="min-w-0"><h3 className="text-[13.5px] font-bold leading-tight">{titulo}{!f.activo && <span className="ml-1.5 text-[11px] font-semibold text-amber-600">apagado</span>}</h3><p className="text-[11px] leading-snug text-muted-foreground">{ayuda}</p></div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
                <div className="col-span-2"><Campo r="Resolución" cambio={f.ancho !== original.ancho || f.alto !== original.alto}>
                    <select className={sel} disabled={sin} value={`${f.ancho}x${f.alto}`} onChange={(e) => { const [a, b] = e.target.value.split("x").map(Number); alCambiar({ ...f, ancho: a, alto: b }); }}>
                        {resoluciones.map((r) => <option key={`${r.ancho}x${r.alto}`} value={`${r.ancho}x${r.alto}`}>{r.ancho} × {r.alto}{/^\d+x\d+$/i.test(r.nombre) ? "" : ` · ${r.nombre.replace("_", ",")}`}</option>)}
                    </select></Campo></div>
                <Campo r="Cuadros por segundo" cambio={f.fps !== original.fps}>
                    <select className={sel} disabled={sin} value={f.fps} onChange={(e) => alCambiar({ ...f, fps: Number(e.target.value) })}>{cuadros.map((c) => <option key={c} value={c}>{c}</option>)}</select></Campo>
                <Campo r="Códec" cambio={f.codec !== original.codec}>
                    <select className={sel} disabled={sin} value={f.codec} onChange={(e) => alCambiar({ ...f, codec: e.target.value })}>{codecs.map((c) => <option key={c} value={c}>{c}</option>)}</select></Campo>
                <Campo r="Bitrate" cambio={f.bitrate !== original.bitrate}>
                    <select className={sel} disabled={sin} value={f.bitrate} onChange={(e) => alCambiar({ ...f, bitrate: Number(e.target.value) })}>{bitrates.map((b) => <option key={b} value={b}>{b} kbps{op?.bitrateSugerido === b ? " · sugerido" : ""}</option>)}</select></Campo>
                <Campo r="Control" cambio={f.control !== original.control}>
                    <select className={sel} disabled={sin} value={f.control} onChange={(e) => alCambiar({ ...f, control: e.target.value })}><option value="CBR">Constante (CBR)</option><option value="VBR">Variable (VBR)</option></select></Campo>
            </div>
            <p className="mt-2.5 text-[11px] tabular-nums text-muted-foreground">Forma {forma(f)} · ≈ {(f.bitrate * 3600 * 24 / 8 / 1024 / 1024).toFixed(1)} GB por día de grabación continua</p>
            {nota && <p className="mt-1.5 text-[11px] leading-snug text-amber-700 dark:text-amber-400">{nota}</p>}
        </section>
    );
}
