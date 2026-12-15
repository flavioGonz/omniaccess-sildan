"use client";
/**
 * Las fotos de un poste o de una caja, dentro de su cajón, y pegar con Ctrl+V (15/12).
 *
 * Nico: «permite pegar imágenes con el portapapeles, y que las suba y las guarde, sobre el poste o
 * punto. Así sabemos cómo es». La galería ya existía (menú del punto → Galería), pero para mirar
 * cómo es un poste había que salir del cajón, y para subir una captura había que guardarla primero
 * en el disco. Ahora:
 *
 *  · Con el cajón abierto, Ctrl+V con una imagen en el portapapeles la sube a la galería de ESE
 *    poste o caja. Si el foco está en un campo de texto y lo pegado es texto, no se toca: se pega
 *    el texto como siempre.
 *  · Una tira con las últimas fotos; tocar una (o «Ver todas») abre la galería completa, que es
 *    donde se borran, se anotan y se suben videos.
 *  · Sube por el mismo camino que la galería (lib/galeria-subir): las mismas partes, los mismos
 *    topes, y el servidor mira los bytes, no el nombre.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { sileo as toast } from "sileo";
import { ClipboardPaste, ImagePlus, Images } from "lucide-react";
import { usePermisos } from "@/hooks/usePermisos";
import { FOTO_MAX_BYTES, pesoLegible, PUEDE_GALERIA, PUEDE_GALERIA_CAJA, urlDeItem, type ClasePunto, type ItemGaleria } from "@/lib/galeria";
import { nombreDePegada, subirArchivoGaleria } from "@/lib/galeria-subir";
import { cn } from "@/lib/utils";

const rotulo = "text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground";
const EN_TIRA = 5;

export function FotosDelLugar({ clase, id, cuantas, alAbrirGaleria, alCambiar }: {
    clase: Extract<ClasePunto, "punto" | "caja">;
    id: string;
    /** Cuántas cuenta el mapa: si cambia (se borró o subió algo en la galería), se vuelve a leer. */
    cuantas?: number;
    alAbrirGaleria: () => void;
    alCambiar?: (cuantas: number) => void;
}) {
    const permisos = usePermisos();
    const puedeSubir = permisos.tiene(...PUEDE_GALERIA.cambiar) && (clase !== "caja" || permisos.tiene(...PUEDE_GALERIA_CAJA));
    const [items, setItems] = useState<ItemGaleria[] | null>(null);
    const [error, setError] = useState(false);
    const [subiendo, setSubiendo] = useState(0);
    const entrada = useRef<HTMLInputElement>(null);
    const vivo = useRef({ clase, id });
    vivo.current = { clase, id };
    const avisar = useRef(alCambiar);
    avisar.current = alCambiar;

    const leer = useCallback(async () => {
        const de = { clase, id };
        try {
            const r = await fetch(`/api/galeria?clase=${clase}&punto=${encodeURIComponent(id)}`, { cache: "no-store" });
            const j = await r.json().catch(() => null);
            if (vivo.current.id !== de.id) return;
            if (!r.ok || !j?.ok) { setError(true); return; }
            setError(false); setItems(j.items);
        } catch { if (vivo.current.id === de.id) setError(true); }
    }, [clase, id]);

    useEffect(() => { void leer(); }, [leer, cuantas]);

    const subir = useCallback(async (archivos: File[], pegadas: boolean) => {
        const fotos = archivos.filter((a) => a.type.startsWith("image/"));
        if (!fotos.length) return;
        const de = { ...vivo.current };
        setSubiendo((n) => n + fotos.length);
        let hechas = 0;
        for (const a of fotos) {
            try {
                if (a.size > FOTO_MAX_BYTES) throw new Error(`Pesa ${pesoLegible(a.size)}; una foto puede pesar hasta ${pesoLegible(FOTO_MAX_BYTES)}.`);
                const item = await subirArchivoGaleria({ clase: de.clase, punto: de.id, archivo: a, nombre: pegadas ? nombreDePegada(a.type) : a.name });
                hechas++;
                if (vivo.current.id === de.id) setItems((xs) => [item, ...(xs || [])]);
            } catch (e) {
                toast.error({ title: "No se pudo subir la foto", description: String((e as Error)?.message || "Probá de nuevo.") });
            } finally { setSubiendo((n) => n - 1); }
        }
        if (hechas) toast.success({ title: hechas === 1 ? "Foto guardada" : `${hechas} fotos guardadas`, description: clase === "caja" ? "En la galería de la caja." : "En la galería del poste." });
    }, [clase]);

    // El total, para el número del menú del mapa. Después de dibujar, no adentro de un setItems.
    useEffect(() => { if (items) avisar.current?.(items.length); }, [items]);

    // Ctrl+V en cualquier parte mientras el cajón está abierto.
    useEffect(() => {
        if (!puedeSubir) return;
        const alPegar = (e: ClipboardEvent) => {
            const archivos = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
            if (!archivos.length) return; // texto: que se pegue donde está el foco
            e.preventDefault();
            void subir(archivos, true);
        };
        document.addEventListener("paste", alPegar);
        return () => document.removeEventListener("paste", alPegar);
    }, [puedeSubir, subir]);

    const tira = (items || []).filter((x) => x.tipo === "foto").slice(0, EN_TIRA);
    const resto = (items?.length || 0) - tira.length;

    return (
        <section className="px-6 pt-5 pb-1">
            <div className="mb-2 flex items-center justify-between">
                <h3 className={rotulo}>Fotos {items && <span className="tabular-nums">· {items.length}</span>}</h3>
                {(items?.length || 0) > 0 && (
                    <button type="button" onClick={alAbrirGaleria} className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--accion)] hover:underline">
                        <Images size={13} /> Ver todas
                    </button>
                )}
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
                {tira.map((it) => (
                    <button key={it.id} type="button" onClick={alAbrirGaleria} title={it.nota || it.nombre}
                        className="relative h-[72px] w-[96px] shrink-0 overflow-hidden rounded-[10px] bg-muted ring-1 ring-border hover:ring-[var(--accion)]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={urlDeItem(it.id, "mini")} alt={it.nota || it.nombre} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                    </button>
                ))}
                {resto > 0 && (
                    <button type="button" onClick={alAbrirGaleria} className="h-[72px] w-[64px] shrink-0 rounded-[10px] bg-muted text-[12px] font-semibold tabular-nums text-muted-foreground hover:bg-accent">+{resto}</button>
                )}
                {Array.from({ length: subiendo }, (_, i) => (
                    <div key={`s${i}`} className="h-[72px] w-[96px] shrink-0 animate-pulse rounded-[10px] bg-muted" aria-label="Subiendo una foto" />
                ))}
                {puedeSubir && (
                    <button type="button" onClick={() => entrada.current?.click()}
                        className={cn("h-[72px] shrink-0 rounded-[10px] border border-dashed border-border px-3 text-left text-muted-foreground hover:bg-accent/50",
                            tira.length ? "w-[120px]" : "w-full")}>
                        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground"><ImagePlus size={14} /> Agregar foto</span>
                        <span className="mt-0.5 flex items-center gap-1 text-[11px]"><ClipboardPaste size={12} /> o pegala con Ctrl+V</span>
                    </button>
                )}
                {!puedeSubir && items?.length === 0 && <p className="text-[12px] text-muted-foreground">Sin fotos.</p>}
                {error && !items && (
                    <button type="button" onClick={() => void leer()} className="text-[12px] text-[var(--mal)] hover:underline">No se pudieron traer las fotos. Reintentar</button>
                )}
            </div>
            <input ref={entrada} type="file" accept="image/*" multiple hidden
                onChange={(e) => { const fs = [...(e.target.files || [])]; e.target.value = ""; void subir(fs, false); }} />
        </section>
    );
}
