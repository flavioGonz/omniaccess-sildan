"use client";

/**
 * La galería de un punto del mapa: las fotos y los videos de una garita o de una cámara (9/12).
 *
 * Pedido de Nico: «las garitas que posicionamos en el mapa deben tener un menú galería, donde pueda
 * subir fotos y videos de cada punto […] para tener material gráfico de instalación, condiciones,
 * alturas». Se abre desde el clic derecho del punto.
 *
 * Es un cajón y no una pantalla: el que sube está parado en el mapa, mirando el punto, y al cerrar
 * tiene que seguir ahí. Lo que hay que saber para leer el código:
 *
 *  · SE SUBE DESDE EL CELULAR, EN UNA OBRA. Por eso va en partes (lib/galeria), de a un archivo, y
 *    una parte que falla se reintenta sola tres veces antes de molestar. El resto de la cola no
 *    se pierde por un archivo que falló.
 *  · LA GRILLA PIDE MINIATURAS, no las fotos. El original sólo viaja si alguien lo descarga.
 *  · QUIEN NO PUEDE SUBIR, VE. No se le dibuja un botón que el servidor le va a rechazar.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Film, Images, Play, RotateCw, Trash2, Upload, X } from "lucide-react";
import { sileo as toast } from "sileo";
import { Cajon, CajonContenido } from "@/components/ui/cajon";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Cargando, ErrorEstado, Vacio } from "@/components/ui/estados";
import { useConfirmar } from "@/components/ui/use-confirmar";
import { usePermisos } from "@/hooks/usePermisos";
import { fechaHora } from "@/lib/fechas";
import { cn } from "@/lib/utils";
import {
    FOTO_MAX_BYTES, NOTA_MAX, PARTE_BYTES, partesDe, pesoLegible, PUEDE_GALERIA, urlDeItem, VIDEO_MAX_BYTES,
    type ClasePunto, type ItemGaleria,
} from "@/lib/galeria";

export type PuntoGaleria = { clase: ClasePunto; id: string; nombre: string };

type EnCola = {
    clave: string; archivo: File;
    estado: "espera" | "subiendo" | "listo" | "error";
    /** Bytes ya confirmados por el servidor. */
    hecho: number; error?: string;
};

const INTENTOS_POR_PARTE = 3;
const idDeSubida = () => {
    const b = new Uint8Array(24); crypto.getRandomValues(b);
    return [...b].map((x) => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join("");
};
const duracionCorta = (s: number | null) => (s == null ? "" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Lo que se sabe antes de mandar un byte. El servidor vuelve a decidir mirando el archivo. */
function reparoPrevio(a: File): string | null {
    const esVideo = a.type.startsWith("video/"), esFoto = a.type.startsWith("image/");
    if (!a.size) return "El archivo está vacío.";
    if (a.type && !esVideo && !esFoto) return "No es una foto ni un video.";
    if (esFoto && a.size > FOTO_MAX_BYTES) return `Pesa ${pesoLegible(a.size)}; una foto puede pesar hasta ${pesoLegible(FOTO_MAX_BYTES)}.`;
    if (a.size > VIDEO_MAX_BYTES) return `Pesa ${pesoLegible(a.size)}; un video puede pesar hasta ${pesoLegible(VIDEO_MAX_BYTES)}.`;
    return null;
}

export function GaleriaPunto({ punto, alCerrar, alCambiar }: {
    punto: PuntoGaleria | null;
    alCerrar: () => void;
    /** Cuántos ítems quedaron en el punto, para el número del menú del mapa. */
    alCambiar?: (punto: PuntoGaleria, cuantos: number) => void;
}) {
    const permisos = usePermisos();
    const puedeCambiar = permisos.tiene(...PUEDE_GALERIA.cambiar);
    const { confirmar, elemento: confirmacion } = useConfirmar();

    const [items, setItems] = useState<ItemGaleria[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cola, setCola] = useState<EnCola[]>([]);
    const [viendo, setViendo] = useState<string | null>(null);
    const [encima, setEncima] = useState(false);
    const entrada = useRef<HTMLInputElement>(null);
    const corte = useRef<AbortController | null>(null);
    const puntoRef = useRef(punto);
    puntoRef.current = punto;
    const avisar = useRef(alCambiar);
    avisar.current = alCambiar;

    const traer = useCallback(async (p: PuntoGaleria) => {
        setError(null);
        try {
            const r = await fetch(`/api/galeria?clase=${p.clase}&punto=${encodeURIComponent(p.id)}`, { cache: "no-store" });
            const j = await r.json().catch(() => null);
            if (puntoRef.current?.id !== p.id) return;
            if (!r.ok || !j?.ok) { setError(j?.error || `El servidor contestó ${r.status}.`); return; }
            setItems(j.items);
        } catch { if (puntoRef.current?.id === p.id) setError("No se pudo hablar con el servidor."); }
    }, []);

    // Otro punto, otra galería: no se muestra ni un instante la del anterior.
    useEffect(() => {
        setItems(null); setError(null); setCola([]); setViendo(null);
        corte.current?.abort();
        if (punto) traer(punto);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [punto?.clase, punto?.id]);

    // El mapa lleva la cuenta de cada punto para su menú. Se le avisa DESPUÉS de dibujar y no desde
    // adentro de un setItems: cambiarle el estado al mapa mientras React arma esta pantalla es un error.
    useEffect(() => {
        if (puntoRef.current && items) avisar.current?.(puntoRef.current, items.length);
    }, [items]);

    // ── Subir ────────────────────────────────────────────────────────────

    const agregar = useCallback((archivos: File[]) => {
        if (!archivos.length) return;
        setCola((c) => [...c, ...archivos.map((archivo): EnCola => {
            const reparo = reparoPrevio(archivo);
            return { clave: idDeSubida(), archivo, estado: reparo ? "error" : "espera", hecho: 0, error: reparo || undefined };
        })]);
    }, []);

    const cambiar = (clave: string, cambio: Partial<EnCola>) => setCola((c) => c.map((x) => (x.clave === clave ? { ...x, ...cambio } : x)));

    /** Sube UN archivo, parte por parte. Devuelve el ítem creado o tira con el mensaje para mostrar. */
    const subirUno = useCallback(async (p: PuntoGaleria, e: EnCola, senal: AbortSignal): Promise<ItemGaleria> => {
        const total = partesDe(e.archivo.size);
        const base = `/api/galeria/subir?subida=${e.clave}&clase=${p.clase}&punto=${encodeURIComponent(p.id)}&bytes=${e.archivo.size}&nombre=${encodeURIComponent(e.archivo.name)}`;
        for (let i = 0; i < total; i++) {
            const trozo = e.archivo.slice(i * PARTE_BYTES, (i + 1) * PARTE_BYTES);
            for (let intento = 1; ; intento++) {
                let r: Response | null = null;
                try { r = await fetch(`${base}&parte=${i}`, { method: "POST", body: trozo, headers: { "Content-Type": "application/octet-stream" }, signal: senal }); }
                catch (err) { if (senal.aborted) throw err; }
                const j = r ? await r.json().catch(() => null) : null;
                if (r?.ok && j?.ok) {
                    cambiar(e.clave, { hecho: j.recibido });
                    if (j.item) return j.item as ItemGaleria;
                    break;
                }
                // Lo que el servidor rechazó con motivo no mejora insistiendo; la red y un 5xx, sí.
                const insistir = !r || r.status >= 500;
                if (!insistir || intento >= INTENTOS_POR_PARTE) throw new Error(j?.error || (r ? `El servidor contestó ${r.status}.` : "Se cortó la conexión."));
                await espera(intento * 1500);
            }
        }
        throw new Error("El servidor no confirmó el archivo.");
    }, []);

    // La cola: de a uno. Dos videos a la vez por una red de obra tardan más que uno detrás del otro.
    useEffect(() => {
        if (!punto || cola.some((x) => x.estado === "subiendo")) return;
        const sig = cola.find((x) => x.estado === "espera");
        if (!sig) return;
        const p = punto, control = new AbortController();
        corte.current = control;
        cambiar(sig.clave, { estado: "subiendo" });
        subirUno(p, sig, control.signal).then((item) => {
            if (puntoRef.current?.id !== p.id) return;
            cambiar(sig.clave, { estado: "listo", hecho: sig.archivo.size });
            setItems((xs) => [item, ...(xs || [])]);
        }).catch((err) => {
            if (control.signal.aborted || puntoRef.current?.id !== p.id) return;
            cambiar(sig.clave, { estado: "error", error: String(err?.message || "No se pudo subir.") });
        });
    }, [cola, punto, subirUno]);

    // Lo que ya subió se va solo de la lista: lo que queda a la vista es lo que falta o lo que falló.
    useEffect(() => {
        if (!cola.some((x) => x.estado === "listo")) return;
        const t = setTimeout(() => setCola((c) => c.filter((x) => x.estado !== "listo")), 2500);
        return () => clearTimeout(t);
    }, [cola]);

    const subiendo = cola.some((x) => x.estado === "subiendo" || x.estado === "espera");
    const quitarDeCola = (e: EnCola) => { if (e.estado === "subiendo") corte.current?.abort(); setCola((c) => c.filter((x) => x.clave !== e.clave)); };
    const reintentar = (e: EnCola) => cambiar(e.clave, { clave: idDeSubida(), estado: "espera", hecho: 0, error: undefined });

    const cerrar = async () => {
        if (subiendo && !(await confirmar({ titulo: "Todavía se está subiendo", descripcion: "Si cerrás ahora, lo que falta subir se pierde. Lo que ya subió queda guardado.", accion: "Cerrar igual", variante: "accion" }))) return;
        corte.current?.abort();
        alCerrar();
    };

    // ── Un ítem ──────────────────────────────────────────────────────────

    const borrar = async (it: ItemGaleria) => {
        if (!punto) return;
        if (!(await confirmar({ titulo: it.tipo === "foto" ? "¿Borrar esta foto?" : "¿Borrar este video?", descripcion: `${it.nombre} se borra del servidor. No se puede deshacer.`, accion: "Borrar" }))) return;
        const r = await fetch(urlDeItem(it.id).replace(/\/archivo$/, ""), { method: "DELETE" }).catch(() => null);
        const j = r ? await r.json().catch(() => null) : null;
        if (!r?.ok || !j?.ok) { toast.error({ title: "No se pudo borrar", description: j?.error || "Probá de nuevo." }); return; }
        setItems((xs) => (xs || []).filter((x) => x.id !== it.id));
        setViendo((v) => (v === it.id ? null : v));
    };

    const anotar = async (it: ItemGaleria, nota: string): Promise<boolean> => {
        const r = await fetch(urlDeItem(it.id).replace(/\/archivo$/, ""), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nota }) }).catch(() => null);
        const j = r ? await r.json().catch(() => null) : null;
        if (!r?.ok || !j?.ok) { toast.error({ title: "No se guardó la nota", description: j?.error || "Probá de nuevo." }); return false; }
        setItems((xs) => (xs || []).map((x) => (x.id === it.id ? j.item : x)));
        return true;
    };

    const resumen = useMemo(() => {
        if (!items?.length) return "";
        const fotos = items.filter((x) => x.tipo === "foto").length, videos = items.length - fotos;
        const partes = [fotos && `${fotos} ${fotos === 1 ? "foto" : "fotos"}`, videos && `${videos} ${videos === 1 ? "video" : "videos"}`].filter(Boolean);
        return `${partes.join(" · ")} · ${pesoLegible(items.reduce((a, x) => a + x.bytes, 0))}`;
    }, [items]);

    const botonSubir = puedeCambiar ? (
        <Button size="sm" onClick={() => entrada.current?.click()}><Upload size={14} /> Subir fotos o videos</Button>
    ) : null;

    const indice = viendo && items ? items.findIndex((x) => x.id === viendo) : -1;

    return (
        <Cajon open={!!punto} onOpenChange={(v) => { if (!v) cerrar(); }}>
            {punto && (
                <CajonContenido ancho="medio" titulo={`Galería · ${punto.nombre}`}
                    descripcion={punto.clase === "garita" ? "Fotos y videos de este puesto: cómo quedó instalado, alturas, condiciones." : punto.clase === "punto" ? "Fotos de este punto: la instalación, lo que ve cada cámara, alturas, condiciones." : "Fotos y videos de esta cámara: cómo quedó instalada, altura, soporte, qué ve."}
                    encabezado={(items?.length || puedeCambiar) ? (
                        <div className="flex items-center justify-between gap-3 px-6 py-2.5">
                            <span className="text-[12px] text-muted-foreground tabular-nums truncate">{resumen || "Sin material todavía"}</span>
                            {botonSubir}
                        </div>
                    ) : undefined}>
                    <input ref={entrada} type="file" multiple accept="image/*,video/*" className="hidden"
                        onChange={(e) => { agregar([...(e.target.files || [])]); e.target.value = ""; }} />

                    <div className={cn("min-h-full px-6 py-4 space-y-4", encima && "bg-[color-mix(in_srgb,var(--accion)_8%,transparent)]")}
                        onDragOver={(e) => { if (!puedeCambiar) return; e.preventDefault(); setEncima(true); }}
                        onDragLeave={() => setEncima(false)}
                        onDrop={(e) => { if (!puedeCambiar) return; e.preventDefault(); setEncima(false); agregar([...e.dataTransfer.files]); }}>

                        {cola.length > 0 && (
                            <ul className="space-y-1.5" aria-label="Subidas">
                                {cola.map((e) => (
                                    <li key={e.clave} className="rounded-[10px] border border-border bg-card px-3 py-2">
                                        <div className="flex items-center gap-2">
                                            {e.archivo.type.startsWith("video/") ? <Film size={14} className="shrink-0 text-muted-foreground" /> : <Images size={14} className="shrink-0 text-muted-foreground" />}
                                            <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{e.archivo.name}</span>
                                            <span className={cn("shrink-0 text-[11.5px] tabular-nums", e.estado === "error" ? "tono-mal" : e.estado === "listo" ? "tono-bien" : "text-muted-foreground")}>
                                                {e.estado === "espera" ? "En espera" : e.estado === "listo" ? "Subido" : e.estado === "error" ? "No subió" : `${Math.floor((e.hecho / e.archivo.size) * 100)} % de ${pesoLegible(e.archivo.size)}`}
                                            </span>
                                            {e.estado === "error" && !reparoPrevio(e.archivo) && (
                                                <button type="button" onClick={() => reintentar(e)} className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Reintentar ${e.archivo.name}`}><RotateCw size={14} /></button>
                                            )}
                                            {e.estado !== "listo" && (
                                                <button type="button" onClick={() => quitarDeCola(e)} className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={e.estado === "subiendo" ? `Cancelar ${e.archivo.name}` : `Quitar ${e.archivo.name}`}><X size={14} /></button>
                                            )}
                                        </div>
                                        {e.estado === "subiendo" && <Progress value={(e.hecho / e.archivo.size) * 100} className="mt-2 h-1 bg-muted" indicatorClassName="bg-[var(--accion)] duration-200" />}
                                        {e.error && <p className="mt-1 text-[11.5px] tono-mal">{e.error}</p>}
                                    </li>
                                ))}
                            </ul>
                        )}

                        {error ? <ErrorEstado mensaje={error} alReintentar={() => traer(punto)} titulo="No se pudo abrir la galería" />
                            : items === null ? <Cargando texto="Abriendo la galería…" />
                                : items.length === 0 ? (cola.length === 0 && (
                                    <Vacio icono={Images} titulo="Todavía no hay fotos ni videos"
                                        ayuda={puedeCambiar ? "Subí cómo quedó instalado: una foto general, la altura, el soporte, el cableado. Desde el celular podés sacarla en el momento; en la computadora también podés soltar los archivos acá." : "Cuando alguien suba material de este punto, va a aparecer acá."}
                                        accion={botonSubir} />
                                )) : (
                                    <ul className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                        {items.map((it) => (
                                            <li key={it.id}>
                                                <button type="button" onClick={() => setViendo(it.id)}
                                                    className="group relative block w-full aspect-[4/3] overflow-hidden rounded-[10px] border border-border bg-muted text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accion)]"
                                                    aria-label={`${it.tipo === "foto" ? "Foto" : "Video"} ${it.nombre}${it.nota ? `: ${it.nota}` : ""}`}>
                                                    <Miniatura it={it} />
                                                    {it.tipo === "video" && (
                                                        <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-black/65 px-1.5 py-0.5 text-[10.5px] font-semibold text-white tabular-nums">
                                                            <Play size={10} fill="currentColor" /> {duracionCorta(it.duracion) || "Video"}
                                                        </span>
                                                    )}
                                                    {it.nota && <span className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-2 py-1 text-[11px] text-white">{it.nota}</span>}
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                    </div>

                    {indice >= 0 && items && (
                        <Visor key={items[indice].id} it={items[indice]} puedeCambiar={puedeCambiar}
                            posicion={`${indice + 1} de ${items.length}`}
                            alAnterior={indice > 0 ? () => setViendo(items[indice - 1].id) : undefined}
                            alSiguiente={indice < items.length - 1 ? () => setViendo(items[indice + 1].id) : undefined}
                            alCerrar={() => setViendo(null)} alBorrar={() => borrar(items[indice])} alAnotar={(n) => anotar(items[indice], n)} />
                    )}
                    {confirmacion}
                </CajonContenido>
            )}
        </Cajon>
    );
}

/** La miniatura de la grilla. Un video sin cuadro (no había ffmpeg, o no lo entendió) muestra que es un video. */
function Miniatura({ it }: { it: ItemGaleria }) {
    const [falla, setFalla] = useState(false);
    if (falla) return <span className="absolute inset-0 grid place-items-center text-muted-foreground">{it.tipo === "video" ? <Film size={26} /> : <Images size={26} />}</span>;
    // eslint-disable-next-line @next/next/no-img-element -- sale de una ruta con sesión, no de /public: next/image no aplica
    return <img src={urlDeItem(it.id, "mini")} alt="" loading="lazy" decoding="async" onError={() => setFalla(true)} className="absolute inset-0 h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />;
}

/** La foto o el video en grande, con su nota y lo que se puede hacer con él. */
function Visor({ it, posicion, puedeCambiar, alAnterior, alSiguiente, alCerrar, alBorrar, alAnotar }: {
    it: ItemGaleria; posicion: string; puedeCambiar: boolean;
    alAnterior?: () => void; alSiguiente?: () => void; alCerrar: () => void; alBorrar: () => void;
    alAnotar: (nota: string) => Promise<boolean>;
}) {
    const [nota, setNota] = useState(it.nota || "");
    const [guardando, setGuardando] = useState(false);
    const cambio = nota.trim() !== (it.nota || "");

    // Flechas para pasar; no mientras se escribe la nota (ahí las flechas mueven el cursor).
    useEffect(() => {
        const tecla = (e: KeyboardEvent) => {
            if ((e.target as HTMLElement | null)?.closest?.("textarea, input, video")) return;
            if (e.key === "ArrowLeft" && alAnterior) { e.preventDefault(); alAnterior(); }
            if (e.key === "ArrowRight" && alSiguiente) { e.preventDefault(); alSiguiente(); }
        };
        window.addEventListener("keydown", tecla);
        return () => window.removeEventListener("keydown", tecla);
    }, [alAnterior, alSiguiente]);

    const datos = [fechaHora(it.cuando), it.subidoPor && `subió ${it.subidoPor}`, it.ancho && it.alto && `${it.ancho} × ${it.alto}`, it.tipo === "video" && duracionCorta(it.duracion), pesoLegible(it.bytes)].filter(Boolean).join(" · ");
    const paso = "absolute top-1/2 -translate-y-1/2 grid size-9 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

    return (
        <Dialog open onOpenChange={(v) => { if (!v) alCerrar(); }}>
            <DialogContent className="flex max-h-[94vh] w-[min(1100px,96vw)] max-w-none sm:max-w-none flex-col gap-0 overflow-hidden rounded-[14px] p-0">
                <div className="flex items-start gap-3 border-b border-border px-4 py-3 pr-12">
                    <div className="min-w-0 flex-1">
                        <DialogTitle className="truncate text-[14px] font-semibold">{it.nombre}</DialogTitle>
                        <DialogDescription className="text-[11.5px] text-muted-foreground tabular-nums">{posicion} · {datos}</DialogDescription>
                    </div>
                </div>

                <div className="relative min-h-0 flex-1 bg-black">
                    {it.tipo === "foto"
                        // eslint-disable-next-line @next/next/no-img-element -- sale de una ruta con sesión
                        ? <img src={urlDeItem(it.id, "vista")} alt={it.nota || it.nombre} className="mx-auto block max-h-[66vh] w-auto max-w-full object-contain" />
                        : <video src={urlDeItem(it.id)} poster={urlDeItem(it.id, "mini")} controls playsInline preload="metadata" className="mx-auto block max-h-[66vh] w-auto max-w-full" />}
                    {alAnterior && <button type="button" onClick={alAnterior} className={cn(paso, "left-2")} aria-label="Anterior"><ChevronLeft size={20} /></button>}
                    {alSiguiente && <button type="button" onClick={alSiguiente} className={cn(paso, "right-2")} aria-label="Siguiente"><ChevronRight size={20} /></button>}
                </div>

                <div className="flex flex-col gap-2.5 border-t border-border px-4 py-3 sm:flex-row sm:items-end">
                    <div className="min-w-0 flex-1">
                        {puedeCambiar ? (<>
                            <label htmlFor="galeria-nota" className="mb-1 block text-[11.5px] font-semibold text-muted-foreground">Nota</label>
                            <textarea id="galeria-nota" value={nota} onChange={(e) => setNota(e.target.value.slice(0, NOTA_MAX))} rows={2}
                                placeholder="Qué muestra: «altura del soporte, 3,20 m», «caja de paso antes de cerrarla»…"
                                className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-[var(--accion)]" />
                        </>) : it.nota ? <p className="text-[13px]">{it.nota}</p> : <p className="text-[12px] text-muted-foreground">Sin nota.</p>}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {puedeCambiar && cambio && (
                            <Button size="sm" disabled={guardando} onClick={async () => { setGuardando(true); await alAnotar(nota); setGuardando(false); }}>{guardando ? "Guardando…" : "Guardar nota"}</Button>
                        )}
                        <Button asChild size="sm" variant="outline"><a href={urlDeItem(it.id, "bajar")} download={it.nombre}><Download size={14} /> Descargar</a></Button>
                        {puedeCambiar && <Button size="sm" variant="outline" onClick={alBorrar} className="tono-mal"><Trash2 size={14} /> Borrar</Button>}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
