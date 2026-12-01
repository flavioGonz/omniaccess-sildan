"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Plus, Trash2, Search, Waypoints, Save, RotateCcw } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { getIntrusionCameras, getVisualTrackLinks, setVisualTrackLinks, type TrackLink } from "@/app/actions/detections";
import { cn } from "@/lib/utils";

/**
 * El seguimiento visual (visual track) de la cámara, configurado desde el calibrador (1/12, Mauricio:
 * «en el calibrador también debe existir el ícono para configurar ahí el visual track»).
 *
 * Son los mismos enlaces que se editan en la ficha del Monitor CCTV (Setting VISUAL_TRACK_LINKS): por
 * dónde se sale de esta escena y a qué cámara se pasa. Acá se ponen sobre la foto o el vivo de la
 * cámara: se agrega una vecina, se arrastra su ícono hasta la puerta, el portón o el borde por donde
 * alguien pasa a verla, y se guarda. Los puntos van en 0–1 del cuadro de la cámara, como en la ficha.
 */
type Vecina = { id: string; name: string };

export function useSeguimientoCalib(deviceId: string, activo: boolean) {
    const [vecinas, setVecinas] = useState<Vecina[]>([]);
    const [guardados, setGuardados] = useState<TrackLink[] | null>(null);
    const [links, setLinks] = useState<TrackLink[]>([]);
    const [elegido, setElegido] = useState<number | null>(null);
    const [buscar, setBuscar] = useState("");
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const capaRef = useRef<HTMLDivElement>(null);
    const arrastre = useRef<number | null>(null);

    useEffect(() => {
        if (!activo || guardados) return;
        let vivo = true;
        Promise.all([getVisualTrackLinks(deviceId), getIntrusionCameras()]).then(([l, cams]) => {
            if (!vivo) return;
            setGuardados(l); setLinks(l);
            setVecinas((cams as any[]).filter((c) => c.id !== deviceId).map((c) => ({ id: c.id, name: c.name })));
        }).catch(() => { if (vivo) { setGuardados([]); setError("No se pudieron leer los enlaces de esta cámara."); } });
        return () => { vivo = false; };
    }, [activo, deviceId, guardados]);

    const nombreDe = useMemo(() => new Map(vecinas.map((v) => [v.id, v.name])), [vecinas]);
    const sucio = !!guardados && JSON.stringify(guardados) !== JSON.stringify(links);
    const libres = vecinas.filter((v) => !links.some((l) => l.to === v.id) && (!buscar.trim() || v.name.toLowerCase().includes(buscar.trim().toLowerCase())));

    const mover = useCallback((e: React.PointerEvent) => {
        const i = arrastre.current, caja = capaRef.current?.getBoundingClientRect(); if (i == null || !caja) return;
        const x = Math.min(0.98, Math.max(0.02, (e.clientX - caja.left) / caja.width)), y = Math.min(0.97, Math.max(0.03, (e.clientY - caja.top) / caja.height));
        setLinks((l) => l.map((k, n) => (n === i ? { ...k, x, y } : k)));
    }, []);
    const guardar = async () => {
        setGuardando(true); setError(null);
        try { const r = await setVisualTrackLinks(deviceId, links); if (!r?.ok) throw new Error("no"); setGuardados(links); }
        catch { setError("No se pudo guardar. Probá de nuevo."); }
        finally { setGuardando(false); }
    };

    const capa = (
        <div ref={capaRef} className="absolute inset-0 touch-none" onPointerMove={mover} onPointerUp={() => { arrastre.current = null; }} onPointerLeave={() => { arrastre.current = null; }} onPointerDown={() => setElegido(null)}>
            {links.map((l, i) => (
                <button key={l.to} type="button" aria-label={`Enlace a ${nombreDe.get(l.to) || "una cámara"}: arrastralo a su lugar`}
                    onPointerDown={(e) => { e.stopPropagation(); arrastre.current = i; setElegido(i); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
                    onPointerUp={(e) => { arrastre.current = null; (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); }}
                    onPointerMove={mover}
                    className="absolute flex -translate-x-1/2 -translate-y-1/2 cursor-grab flex-col items-center gap-1 active:cursor-grabbing" style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%` }}>
                    <span className={cn("grid h-11 w-11 place-items-center rounded-full border-2 text-white shadow-[0_6px_18px_rgba(0,0,0,0.55)] transition-transform", elegido === i ? "scale-110 border-white bg-[var(--accion)]" : "border-white/80 bg-black/65 backdrop-blur")}>
                        <Camera size={19} />
                    </span>
                    <span className="max-w-[160px] truncate rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-semibold text-white">{nombreDe.get(l.to) || "Cámara"}</span>
                </button>
            ))}
            {guardados && !links.length && (
                <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/70 px-3.5 py-2 text-[12.5px] font-semibold text-white">Agregá una cámara vecina desde el panel y arrastrala a su lugar</span>
            )}
        </div>
    );

    const panel = (
        <div className="flex h-full flex-col">
            <div className="space-y-4 p-4">
                <div className="flex items-center gap-2.5">
                    <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-foreground/[0.07] text-foreground/80"><Waypoints size={17} /></span>
                    <div><p className="text-[13.5px] font-bold leading-tight">Seguimiento visual</p><p className="text-[11.5px] text-foreground/55">Por dónde se pasa de esta cámara a las vecinas.</p></div>
                </div>
                <p className="text-[12px] leading-snug text-foreground/60">Cada ícono es una salida de la escena. En el Monitor CCTV, tocarlo abre la cámara vecina, y late en rojo si esa cámara está detectando algo. Arrastralo hasta la puerta, el portón o el borde por donde se la empieza a ver.</p>

                {!guardados ? <p className="flex items-center gap-2 text-[12.5px] text-foreground/60"><Loader2 size={14} /> Leyendo los enlaces…</p> : (<>
                    <div>
                        <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-foreground/50">Enlaces de esta cámara · {links.length}</p>
                        {links.length ? (
                            <ul className="flex flex-col gap-1">
                                {links.map((l, i) => (
                                    <li key={l.to} onClick={() => setElegido(i)} className={cn("flex cursor-pointer items-center gap-2.5 rounded-[8px] border px-2.5 py-2", elegido === i ? "border-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_10%,transparent)]" : "border-foreground/10")}>
                                        <Camera size={15} className="shrink-0 text-foreground/60" />
                                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{nombreDe.get(l.to) || "Cámara que ya no existe"}</span>
                                        <span className="shrink-0 text-[10.5px] tabular-nums text-foreground/45">{Math.round(l.x * 100)} · {Math.round(l.y * 100)}</span>
                                        <button type="button" title="Quitar el enlace" onClick={(e) => { e.stopPropagation(); setLinks((x) => x.filter((_, n) => n !== i)); setElegido(null); }} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-foreground/55 hover:bg-foreground/[0.08] hover:text-foreground"><Trash2 size={14} /></button>
                                    </li>
                                ))}
                            </ul>
                        ) : <p className="rounded-[8px] border border-dashed border-foreground/15 px-3 py-2.5 text-[12px] text-foreground/55">Todavía no tiene ninguno.</p>}
                    </div>
                    <div>
                        <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-foreground/50">Agregar una cámara vecina</p>
                        <div className="relative mb-1.5"><Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground/45" /><input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar cámara" aria-label="Buscar cámara" className="h-9 w-full rounded-[8px] border border-foreground/10 bg-foreground/[0.04] pl-8 pr-2 text-[12.5px] outline-none focus:border-[var(--accion)]" /></div>
                        <ul className="flex max-h-[240px] flex-col gap-0.5 overflow-y-auto">
                            {libres.map((v) => (
                                <li key={v.id}>
                                    <button type="button" onClick={() => { setLinks((l) => [...l, { to: v.id, x: 0.5, y: 0.5 }]); setElegido(links.length); }} className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12.5px] hover:bg-foreground/[0.07]">
                                        <Plus size={14} className="shrink-0 text-[var(--accion)]" /><span className="truncate">{v.name}</span>
                                    </button>
                                </li>
                            ))}
                            {!libres.length && <li className="px-2.5 py-2 text-[12px] text-foreground/50">{vecinas.length ? "No hay más cámaras para agregar." : "No hay otras cámaras cargadas."}</li>}
                        </ul>
                    </div>
                </>)}
                {error && <p role="alert" className="chip-mal rounded-md px-2.5 py-1.5 text-[12px]">{error}</p>}
            </div>
            <footer className="mt-auto flex shrink-0 items-center gap-2 border-t border-foreground/[0.08] px-4 py-3">
                <span className={cn("flex-1 whitespace-nowrap text-[11.5px]", sucio ? "text-amber-600 dark:text-amber-300" : "text-foreground/45")}>{guardando ? "Guardando…" : sucio ? "Sin guardar" : "Guardado"}</span>
                <button type="button" onClick={() => { if (guardados) setLinks(guardados); setElegido(null); }} disabled={!sucio || guardando} className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-3 text-[12.5px] font-semibold text-foreground/75 hover:bg-foreground/[0.07] disabled:opacity-35"><RotateCcw size={14} /> Revertir</button>
                <button type="button" onClick={() => void guardar()} disabled={!sucio || guardando} className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[6px] bg-[var(--accion)] px-4 text-[12.5px] font-bold text-white hover:brightness-110 disabled:opacity-35">{guardando ? <Loader2 size={14} /> : <Save size={14} />} Guardar</button>
            </footer>
        </div>
    );
    return { capa, panel, sucio };
}
