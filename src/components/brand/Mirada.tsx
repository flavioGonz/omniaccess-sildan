"use client";

/**
 * La mirada de OmniAccess: la trama de puntos que aparece cuando el sistema RECONOCE algo (30/12).
 *
 * Nico, con una captura de un reconocimiento de rostro —el sujeto cubierto por una trama de puntos
 * blancos y el resto fuera de foco, «Mirando · Quieto un segundo»—: «quiero esa animación como única,
 * para todo lo que es reconocimiento en OmniAccess: LPR, Face, Filas, Intrusión. Debe ser icónica
 * nuestra, que nos caracterice, estar presente en cada reconocimiento encima de la foto o el video».
 *
 * Por qué una sola. El relevamiento dio una docena de animaciones de «estoy mirando», cada una de
 * la pantalla donde nació: una raya verde que baja en el monitor de rostros, un radar en la ficha
 * de intrusión, un brillo en la chapa, un ruedo que gira. Ninguna decía «esto es OmniAccess», y
 * varias ya no las usa nadie. La marca, en cambio, ES un punto (el del centro del logo, que nombra
 * el modo): la trama es ese punto repetido sobre lo que se está mirando.
 *
 * Qué hace, siempre igual:
 *   1. MIRA — lo de afuera se apaga y se va de foco; sobre el sujeto aparece la trama, que respira.
 *   2. RESUELVE — la trama se cierra sobre un marco, que toma el tono del resultado, y se va.
 * Dura menos de un segundo y medio y DESAPARECE: la captura es el producto, y una animación que se
 * queda encima de la evidencia la tapa.
 *
 * Los tonos son los de estado de siempre (bien, aviso, mal); mientras mira, y cuando no hay nada
 * que juzgar, es blanca. Nunca el azul de acción: esto no se aprieta.
 *
 * Costos, medidos en la cabeza antes que en la GPU: es todo CSS (un fondo repetido, dos máscaras),
 * sin canvas ni leer píxeles, así que sirve igual sobre una foto o un video. El desenfoque del
 * fondo sí cuesta sobre un video que no para (el navegador lo recalcula en cada cuadro): por eso
 * `sobre="video"` lo cambia por un velo. Con «reducir movimiento» no se anima: se ve el marco.
 */
import { useEffect, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** Dónde está lo que se reconoce, en fracciones 0..1 del cuadro (como los recuadros de lib/deteccion). */
export type CajaMirada = { x: number; y: number; w: number; h: number };
export type EstadoMirada = "mirando" | "bien" | "aviso" | "mal" | "neutro";

/** Cuánto dura cada tiempo de la firma cuando corre sola (ms). */
export const MIRADA_MIRA_MS = 760;
export const MIRADA_RESUELVE_MS = 620;

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

/** Las variables de la región: el centro y los radios del óvalo que cubre la caja (o el centro del cuadro). */
function region(caja: CajaMirada | null | undefined, holgura: number): CSSProperties {
    const c = caja && caja.w > 0 && caja.h > 0 ? caja : { x: 0.25, y: 0.14, w: 0.5, h: 0.72 };
    const cx = clamp(c.x + c.w / 2, 0, 1), cy = clamp(c.y + c.h / 2, 0, 1);
    // El óvalo que circunscribe la caja (× √2 / 2) con algo de aire; nunca tan chico que no se vea la trama.
    const rx = clamp((c.w / 2) * 1.42 * holgura, 0.09, 0.75), ry = clamp((c.h / 2) * 1.42 * holgura, 0.11, 0.75);
    return {
        "--m-x": `${cx * 100}%`, "--m-y": `${cy * 100}%`, "--m-rx": `${rx * 100}%`, "--m-ry": `${ry * 100}%`,
        "--m-cl": `${clamp(c.x, 0, 1) * 100}%`, "--m-ct": `${clamp(c.y, 0, 1) * 100}%`, "--m-cw": `${clamp(c.w, 0.02, 1) * 100}%`, "--m-ch": `${clamp(c.h, 0.02, 1) * 100}%`,
    } as CSSProperties;
}

export function Mirada({ estado = "mirando", caja, sobre = "foto", holgura = 1, rotulo, detalle, pantalla, conMarco = true, tono, className }: {
    estado?: EstadoMirada;
    /** El color con que resuelve, cuando quien llama ya lo tiene decidido (el tono del evento en el visor). Mientras mira sigue blanca. */
    tono?: string;
    /** Sin caja, mira el centro del cuadro (un rostro frente a la terminal, una cámara entera). */
    caja?: CajaMirada | null;
    /** `video`: sin desenfoque del fondo (ver el comentario de arriba). */
    sobre?: "foto" | "video";
    /** Cuánto más grande que la caja es la zona con trama: 1 la cubre justa; una chapa pide más (el vehículo). */
    holgura?: number;
    /** «Mirando», «Reconocido». Con `pantalla` va grande, al pie, como en una terminal; si no, no se muestra texto. */
    rotulo?: string; detalle?: string;
    /** Pantalla de una terminal o un tótem: rótulo grande y luces de fondo. Sobre evidencia, nunca. */
    pantalla?: boolean;
    /** El marco que queda al resolver. Se apaga cuando quien llama ya dibuja el suyo (el recuadro de la chapa). */
    conMarco?: boolean;
    className?: string;
}) {
    return (
        <div className={cn("mirada", className)} data-estado={estado} data-sobre={sobre} data-pantalla={pantalla ? "" : undefined} style={{ ...region(caja, holgura), ...(tono && estado !== "mirando" ? ({ "--m-tono": tono } as CSSProperties) : null) }}
            role={rotulo ? "status" : undefined} aria-hidden={rotulo ? undefined : true}>
            {pantalla && <span className="mirada-luces" aria-hidden />}
            <span className="mirada-fuera" aria-hidden />
            <span className="mirada-trama" aria-hidden />
            <span className="mirada-trama mirada-trama-fina" aria-hidden />
            {conMarco && <span className="mirada-marco" aria-hidden><i /><i /><i /><i /></span>}
            {rotulo && (
                <p className={cn("mirada-rotulo", !pantalla && "sr-only")}>
                    <b>{rotulo}</b>{detalle && <span>{detalle}</span>}
                </p>
            )}
        </div>
    );
}

/**
 * La firma completa, una vez: mira, resuelve con `resultado` y se va. Vuelve a correr cuando cambia
 * `clave` (otro evento, otra lectura). Es lo que va encima de una captura que se acaba de abrir o
 * de una lectura que acaba de llegar.
 */
export function MiradaUnaVez({ clave, resultado = "neutro", activa = true, ...resto }: Omit<Parameters<typeof Mirada>[0], "estado"> & {
    clave: string | number; resultado?: Exclude<EstadoMirada, "mirando">; /** false: no corre (la foto todavía no cargó, la capa está apagada). */ activa?: boolean;
}) {
    if (!activa) return null;
    return <Firma key={clave} resultado={resultado} {...resto} />;
}

function Firma({ resultado, ...resto }: Omit<Parameters<typeof Mirada>[0], "estado"> & { resultado: Exclude<EstadoMirada, "mirando"> }) {
    const [fase, setFase] = useState<"mira" | "resuelve" | "fin">("mira");
    useEffect(() => {
        const a = setTimeout(() => setFase("resuelve"), MIRADA_MIRA_MS);
        const b = setTimeout(() => setFase("fin"), MIRADA_MIRA_MS + MIRADA_RESUELVE_MS);
        return () => { clearTimeout(a); clearTimeout(b); };
    }, []);
    if (fase === "fin") return null;
    return <Mirada estado={fase === "mira" ? "mirando" : resultado} {...resto} />;
}
