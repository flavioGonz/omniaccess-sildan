"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Las fotos guardadas de los equipos, del lado de la pantalla (lib/fotos-equipos-reglas dice el
 * porqué). Las usan la grilla de Dispositivos y las miniaturas de las listas.
 *
 * Las listas (cámaras de intrusión, vista de un área) le pedían la miniatura a CADA cámara cada vez
 * que se abrían: /api/snapshot va a la cámara, y veintinueve filas eran veintinueve pedidos a
 * veintinueve cámaras para mostrar un recuadro de 80 px. Ahora muestran la foto guardada: un solo
 * pedido dice de cuándo es la de cada una, y la imagen sale del disco del servidor y queda en el
 * navegador. El servidor las renueva por detrás, de a tres.
 */
type Fotos = Record<string, number | null>;

/** Cada cuánto se pregunta por fotos nuevas: seguido mientras se están sacando, espaciado después. */
const CADA_MS = 60_000, CADA_SACANDO_MS = 3000;

/** De cuándo es la foto de cada equipo. Un pedido para toda la grilla; con la pestaña oculta no pregunta. */
export function useFotosDeEquipos(ids: string[]) {
    const [fotos, setFotos] = useState<Fotos>({});
    const [sinFoto, setSinFoto] = useState<Set<string>>(new Set());
    const [sacando, setSacando] = useState(0);
    const [falla, setFalla] = useState(false);
    const [ahora, setAhora] = useState(0);
    const clave = ids.join(",");
    const pedirRef = useRef<(forzar?: boolean) => void>(() => { });
    useEffect(() => {
        let vivo = true, t: ReturnType<typeof setTimeout> | null = null;
        const lista = clave ? clave.split(",") : [];
        const pedir = async (forzar = false) => {
            if (t) { clearTimeout(t); t = null; }
            let proximo = CADA_MS;
            if (lista.length && (!document.hidden || forzar)) {
                try {
                    const r = await fetch("/api/devices/fotos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: lista, forzar }) });
                    const j = await r.json();
                    if (!vivo) return;
                    if (j?.ok) {
                        // Sólo cambia el estado si cambió alguna fecha: la grilla no se redibuja por un pedido que no trajo nada nuevo.
                        setFotos((antes) => (lista.every((id) => antes[id] === (j.fotos[id] ?? null)) && Object.keys(antes).length === Object.keys(j.fotos).length ? antes : j.fotos));
                        setSinFoto(new Set<string>(j.sinFoto || []));
                        setSacando(Number(j.pendientes) || 0);
                        setFalla(false);
                        setAhora(Date.now());
                        if (j.pendientes) proximo = CADA_SACANDO_MS;
                    } else setFalla(true);
                } catch { if (vivo) setFalla(true); }
            }
            if (vivo) t = setTimeout(() => { void pedir(); }, proximo);
        };
        pedirRef.current = (forzar) => { void pedir(!!forzar); };
        const t0 = setTimeout(() => { void pedir(); }, 0);
        const alVolver = () => { if (!document.hidden) void pedir(); };
        document.addEventListener("visibilitychange", alVolver);
        return () => { vivo = false; clearTimeout(t0); if (t) clearTimeout(t); document.removeEventListener("visibilitychange", alVolver); };
    }, [clave]);
    const actualizar = useCallback(() => pedirRef.current(true), []);
    return { fotos, sinFoto, sacando, falla, ahora, actualizar };
}


/**
 * La miniatura de una fila: la foto guardada, o su recuadro vacío mientras el servidor la saca por
 * primera vez (llega sola a los pocos segundos). `t`: de cuándo es, como lo da useFotosDeEquipos.
 */
export function MiniaturaGuardada({ id, t, className }: { id: string; t: number | null | undefined; className?: string }) {
    return t
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={`/api/devices/fotos/${id}?w=320&v=${t}`} alt="" loading="lazy" decoding="async" className={className} />
        : <span aria-hidden className={cn("inline-block align-middle", className)} />;
}
