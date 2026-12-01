"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { montarVivo } from "@/lib/vivo";
import { VideoOff, ImageOff } from "lucide-react";
import { IsotipoAnimado } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";

/**
 * La escena del calibrador: la foto de la cámara (por defecto) o su video en vivo, con una capa
 * encima del tamaño EXACTO del cuadro (26/11).
 *
 * Nico: «debe poder dibujar en vivo sobre el video o cambiar a imagen; imagen por defecto». Las
 * dos fuentes comparten la misma caja: el cuadro se encaja («contain») calculado acá y no con
 * `object-fit`, así la capa de dibujo cae justo sobre la imagen y no sobre las bandas negras —que
 * era por qué los puntos se corrían con el video en «contain»—. Lo dibujado se guarda en
 * fracciones del cuadro y es el mismo dibujo en foto o en vivo.
 *
 * La foto es la de la cámara en ese momento: no consume GPU ni ancho de banda mientras se dibuja.
 * El vivo sirve para ver pasar un auto y confirmar.
 */
export type Fondo = "imagen" | "vivo";

export function Escenario({ deviceId, fondo, nonce, children, alCargarFoto, aSangre }: {
    deviceId: string; fondo: Fondo; nonce: number;
    children?: React.ReactNode;
    /** La URL de la foto que se está mostrando (la lupa del lienzo la usa). */
    alCargarFoto?: (url: string | null) => void;
    /** Ocupa la pantalla entera, sin bordes redondeados (el calibrador a sangre). */
    aSangre?: boolean;
}) {
    const hueco = useRef<HTMLDivElement>(null);
    const video = useRef<HTMLVideoElement>(null);
    const [relacion, setRelacion] = useState(16 / 9);
    const [caja, setCaja] = useState({ w: 0, h: 0 });
    const [estado, setEstado] = useState<"cargando" | "listo" | "error">("cargando");
    const foto = `/api/snapshot/${deviceId}?w=1920&t=${nonce}`;

    useEffect(() => { const t = setTimeout(() => setEstado("cargando"), 0); return () => clearTimeout(t); }, [fondo, nonce, deviceId]);
    useEffect(() => { alCargarFoto?.(fondo === "imagen" && estado === "listo" ? foto : null); }, [fondo, estado, foto, alCargarFoto]);

    // El vivo: el mismo montaje que el resto de OmniAccess (lib/vivo), con sus reintentos.
    useEffect(() => {
        if (fondo !== "vivo") return;
        const v = video.current; if (!v) return;
        const alDatos = () => { if (v.videoWidth && v.videoHeight) setRelacion(v.videoWidth / v.videoHeight); setEstado("listo"); };
        const alError = () => setEstado("error");
        v.addEventListener("loadedmetadata", alDatos); v.addEventListener("error", alError);
        const cortar = montarVivo(v, deviceId);
        return () => { v.removeEventListener("loadedmetadata", alDatos); v.removeEventListener("error", alError); cortar(); };
    }, [fondo, deviceId, nonce]);

    const medir = useCallback(() => {
        const el = hueco.current; if (!el) return;
        const { width, height } = el.getBoundingClientRect();
        if (!width || !height) return;
        setCaja(width / relacion <= height ? { w: width, h: width / relacion } : { w: height * relacion, h: height });
    }, [relacion]);
    useEffect(() => {
        const r = requestAnimationFrame(medir);
        const el = hueco.current; if (!el) return () => cancelAnimationFrame(r);
        const ro = new ResizeObserver(medir); ro.observe(el);
        return () => { cancelAnimationFrame(r); ro.disconnect(); };
    }, [medir]);

    return (
        <div ref={hueco} className="relative h-full w-full grid place-items-center">
            <div className="relative" style={{ width: caja.w || "100%", height: caja.h || "100%" }}>
                {fondo === "imagen" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={foto} src={foto} alt="" draggable={false}
                        onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) setRelacion(i.naturalWidth / i.naturalHeight); setEstado("listo"); }}
                        onError={() => setEstado("error")}
                        className={cn("absolute inset-0 h-full w-full select-none bg-neutral-900 object-fill", !aSangre && "rounded-[10px]")} />
                ) : (
                    <video ref={video} muted playsInline autoPlay className={cn("absolute inset-0 h-full w-full bg-neutral-900 object-fill", !aSangre && "rounded-[10px]")} />
                )}
                {/* Lo dibujado sólo se muestra sobre una imagen. Antes quedaba a la vista mientras cargaba
                    el fondo: el relleno de la zona teñía todo el cuadro y su rótulo, que va al centro,
                    caía justo encima del texto de carga («Conectando el vivo…» con «Zona 1» pisándolo,
                    1/12). `contents` no arma caja: las capas siguen midiendo contra el cuadro. */}
                <div className={cn("contents", estado !== "listo" && "invisible")} aria-hidden={estado !== "listo"}>{children}</div>
                {estado !== "listo" && (
                    <div role="status" aria-live="polite" className={cn("pointer-events-none absolute inset-0 grid place-items-center bg-neutral-950", !aSangre && "rounded-[10px]")}>
                        {estado === "cargando" ? (
                            <div className="oa-carga-asoma flex flex-col items-center gap-3 text-white/85">
                                <IsotipoAnimado size={44} titulo={fondo === "vivo" ? "Conectando el vivo" : "Trayendo la foto"} />
                                <span className="text-[12.5px] font-medium tracking-[-0.01em] text-white/70">{fondo === "vivo" ? "Conectando el vivo…" : "Trayendo la foto de la cámara…"}</span>
                            </div>
                        ) : (
                            <div className="flex max-w-[320px] flex-col items-center gap-2 text-center">
                                {fondo === "vivo" ? <VideoOff size={22} className="text-white/45" /> : <ImageOff size={22} className="text-white/45" />}
                                <span className="text-[13px] font-semibold text-white/85">{fondo === "vivo" ? "No llega video de esta cámara" : "La cámara no devolvió una foto"}</span>
                                <span className="text-[11.5px] text-white/50">{fondo === "vivo" ? "Probá con la foto, o volvé a intentar con el botón de actualizar." : "Volvé a intentar con el botón de actualizar, o pasá al vivo."}</span>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
