"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Flame, Crosshair, ThermometerSun, Radar, RotateCcw, Save, RefreshCw } from "lucide-react";
import { IsotipoAnimado, Girando } from "@/components/brand/CargaOmni";
import { toast } from "@/lib/avisos";
import { cn } from "@/lib/utils";
import { Seccion, Pildoras, Deslizador, BotonPanel } from "./piezas";
import type { Termica, CambioTermica } from "@/lib/dahua-termica-reglas";

/**
 * La pestaña «Térmica» del calibrador (30/12, Mauricio: «una pestaña nueva llamada Térmica y ahí calibrar»).
 *
 * Muestra lo que la cámara térmica deja ajustar por su grabador, y nada más (el detalle y lo que NO expone, en
 * lib/dahua-termica-reglas): detección de fuego, punto caliente y alarma de calor. Las líneas y zonas de intrusión
 * sobre la imagen térmica se dibujan en la pestaña Intrusión, que ya trabaja sobre este mismo canal: acá hay un
 * acceso, no un segundo editor.
 *
 * Guardar le escribe a la cámara del cliente. Se manda sólo lo que cambió, se vuelve a leer el equipo y, si algo no
 * quedó como se pidió, se dice.
 */
type Estado = Termica & { esTermico: boolean; canal: number };
const SI_NO = [{ v: "si" as const, t: "Prendida" }, { v: "no" as const, t: "Apagada" }];

export function useTermicaCalib(deviceId: string, activa: boolean, irAIntrusion: (() => void) | null) {
    const [leido, setLeido] = useState<Estado | null>(null);
    const [borrador, setBorrador] = useState<Estado | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [guardando, setGuardando] = useState(false);
    const [vuelta, setVuelta] = useState(0);

    useEffect(() => {
        if (!activa || leido) return;
        let vivo = true;
        fetch(`/api/devices/termica?deviceId=${encodeURIComponent(deviceId)}`, { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || `El servidor contestó ${r.status}`); return j as Estado; })
            .then((j) => { if (vivo) { setLeido(j); setBorrador(j); setError(null); } })
            .catch((e) => { if (vivo) setError(e?.message || "No se pudo leer la cámara"); });
        return () => { vivo = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `leido` sólo decide la primera lectura; releer es `vuelta`.
    }, [deviceId, activa, vuelta]);

    const cambio = useMemo((): CambioTermica => {
        if (!leido || !borrador) return {};
        const c: CambioTermica = {};
        if (leido.fuego && borrador.fuego) { const f: NonNullable<CambioTermica["fuego"]> = {}; (Object.keys(leido.fuego) as (keyof NonNullable<Termica["fuego"]>)[]).forEach((k) => { if (leido.fuego![k] !== borrador.fuego![k]) (f as Record<string, unknown>)[k] = borrador.fuego![k]; }); if (Object.keys(f).length) c.fuego = f; }
        if (leido.puntoCaliente && borrador.puntoCaliente && leido.puntoCaliente.seguir !== borrador.puntoCaliente.seguir) c.puntoCaliente = { seguir: borrador.puntoCaliente.seguir };
        if (leido.calor && borrador.calor && leido.calor.activo !== borrador.calor.activo) c.calor = { activo: borrador.calor.activo };
        return c;
    }, [leido, borrador]);
    const sucio = Object.keys(cambio).length > 0;

    const releer = useCallback(() => { setError(null); setLeido(null); setBorrador(null); setVuelta((v) => v + 1); }, []);
    const guardar = useCallback(async () => {
        if (!sucio || guardando) return;
        setGuardando(true);
        try {
            const r = await fetch(`/api/devices/termica?deviceId=${encodeURIComponent(deviceId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cambio) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `El servidor contestó ${r.status}`);
            setLeido(j.estado); setBorrador(j.estado);
            if (j.diferencias?.length) toast.error(`La cámara no dejó todo como se pidió. ${j.diferencias.join(" ")}`);
            else toast.success("Guardado en la cámara");
        } catch (e) { toast.error(e instanceof Error ? e.message : "No se pudo guardar"); }
        finally { setGuardando(false); }
    }, [sucio, guardando, deviceId, cambio]);

    const b = borrador;
    const panel = error ? (
        <div className="p-5">
            <p className="text-[13px] font-semibold">No se pudieron leer las funciones térmicas</p>
            <p className="mt-1 text-[12.5px] leading-snug text-foreground/60">{error}</p>
            <BotonPanel onClick={releer} className="mt-3"><RefreshCw size={13} /> Volver a intentar</BotonPanel>
        </div>
    ) : !b ? (
        <div className="esqueleto-brillo relative grid min-h-[320px] place-items-center"><IsotipoAnimado size={34} titulo="Leyendo la cámara" /></div>
    ) : !b.esTermico ? (
        <div className="p-5">
            <p className="text-[13px] font-semibold">Este es el sensor visible de la cámara</p>
            <p className="mt-1 text-[12.5px] leading-snug text-foreground/60">Las funciones térmicas (fuego, punto caliente, calor) son del otro sensor de la misma cámara, que en OmniAccess es otro equipo: el que figura como «Cámara térmica». Abrí el calibrador desde ese.</p>
        </div>
    ) : (
        <div className="animate-in fade-in slide-in-from-bottom-1 duration-300">
            <Seccion titulo="Detección de fuego" icono={Flame} ayuda="La cámara avisa cuando ve una fuente de calor con forma de fuego. El aviso entra a OmniAccess como evento «Fuego», con el sitio armado o desarmado.">
                {!b.fuego ? <p className="text-[12.5px] text-foreground/55">Este canal no la tiene.</p> : (<div className="space-y-4">
                    <Pildoras valor={b.fuego.activo ? "si" : "no"} opciones={SI_NO} cambiar={(v) => setBorrador({ ...b, fuego: { ...b.fuego!, activo: v === "si" } })} color="#f97316" />
                    <div className={cn("space-y-4 transition-opacity duration-200", !b.fuego.activo && "pointer-events-none opacity-40")}>
                        <Deslizador etiqueta="Sensibilidad" valor={b.fuego.sensibilidad} min={b.limites.sensMin} max={b.limites.sensMax} paso={1} formato={(v) => String(v)} cambiar={(v) => setBorrador({ ...b, fuego: { ...b.fuego!, sensibilidad: Math.round(v) } })} color="#f97316" ayuda="Más alta: avisa con fuentes de calor más chicas o más tenues, y también da más falsos." />
                        <Deslizador etiqueta="Tamaño mínimo del objetivo" valor={b.fuego.tamano} min={1} max={20} paso={1} formato={(v) => String(v)} cambiar={(v) => setBorrador({ ...b, fuego: { ...b.fuego!, tamano: Math.round(v) } })} color="#f97316" ayuda="En celdas de la imagen térmica. Más alto: ignora puntos calientes chicos (un caño de escape, una luminaria)." />
                        <div>
                            <p className="mb-1.5 text-[11.5px] font-semibold text-foreground/70">Avisar sólo si dura</p>
                            <Pildoras valor={b.fuego.conDuracion ? "si" : "no"} opciones={[{ v: "si" as const, t: "Con espera" }, { v: "no" as const, t: "Enseguida" }]} cambiar={(v) => setBorrador({ ...b, fuego: { ...b.fuego!, conDuracion: v === "si" } })} color="#f97316" />
                            {b.fuego.conDuracion && <div className="mt-3"><Deslizador etiqueta="Tiempo que tiene que durar" valor={b.fuego.duracionSeg} min={1} max={300} paso={1} formato={(v) => `${v} s`} cambiar={(v) => setBorrador({ ...b, fuego: { ...b.fuego!, duracionSeg: Math.round(v) } })} color="#f97316" /></div>}
                        </div>
                    </div>
                    <p className="text-[11.5px] leading-snug text-foreground/45">La zona de detección es toda la imagen: este grabador no deja leer ni dibujar una zona de fuego.</p>
                </div>)}
            </Seccion>
            <Seccion titulo="Punto caliente" icono={Crosshair} ayuda="La cámara marca en la imagen el punto más caliente y lo sigue.">
                {!b.puntoCaliente ? <p className="text-[12.5px] text-foreground/55">Este canal no lo tiene.</p>
                    : <Pildoras valor={b.puntoCaliente.seguir ? "si" : "no"} opciones={[{ v: "si" as const, t: "Lo sigue" }, { v: "no" as const, t: "No lo marca" }]} cambiar={(v) => setBorrador({ ...b, puntoCaliente: { seguir: v === "si" } })} color="#ef4444" />}
            </Seccion>
            <Seccion titulo="Alarma de calor" icono={ThermometerSun} ayuda="La alarma de calor propia del equipo. Este modelo no mide temperatura en grados: no hay umbral que fijar, sólo se prende o se apaga. Entra como evento «Calor».">
                {!b.calor ? <p className="text-[12.5px] text-foreground/55">Este canal no la tiene.</p>
                    : <Pildoras valor={b.calor.activo ? "si" : "no"} opciones={SI_NO} cambiar={(v) => setBorrador({ ...b, calor: { activo: v === "si" } })} color="#f59e0b" />}
            </Seccion>
            <Seccion titulo="Líneas y zonas de intrusión" icono={Radar} ayuda="El cruce de línea y la intrusión también corren sobre la imagen térmica: ven a una persona de noche, con niebla o entre el pasto.">
                {irAIntrusion ? <BotonPanel onClick={irAIntrusion}><Radar size={13} /> Dibujarlas sobre la imagen térmica</BotonPanel> : <p className="text-[12.5px] text-foreground/55">Esta cámara no está dada de alta como cámara de intrusión.</p>}
            </Seccion>
            <footer className="sticky bottom-0 flex items-center gap-2 border-t border-foreground/[0.08] bg-popover/90 px-4 py-3 backdrop-blur-xl">
                <span className={cn("flex-1 whitespace-nowrap text-[11.5px]", sucio ? "text-amber-600 dark:text-amber-300" : "text-foreground/45")}>{guardando ? "Aplicando en la cámara…" : sucio ? "Sin guardar" : `Canal ${b.canal} · al día`}</span>
                <button type="button" onClick={() => setBorrador(leido)} disabled={!sucio || guardando} className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-3 text-[12.5px] font-semibold text-foreground/75 hover:bg-foreground/[0.07] disabled:opacity-35"><RotateCcw size={14} /> Revertir</button>
                <button type="button" onClick={guardar} disabled={!sucio || guardando} className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[6px] bg-[var(--accion)] px-4 text-[12.5px] font-bold text-white hover:brightness-110 disabled:opacity-35">{guardando ? <Girando size={14} className="animate-spin" /> : <Save size={14} />} Guardar en la cámara</button>
            </footer>
        </div>
    );
    return { panel, sucio };
}
