"use client";
/**
 * Reiniciar un equipo desde su fila (15/12, Nico: «quiero que en dispositivos tengamos un botón por
 * dispositivo que permita reiniciarlo»). Va al lado del de abrir su web, en cada lista y en la grilla.
 *
 *  · Siempre pregunta antes, y dice qué se corta: no es lo mismo una cámara (su video dos minutos)
 *    que un grabador (TODAS sus cámaras dejan de grabar mientras vuelve).
 *  · Pide «Editar dispositivos», igual que abrir su web; a quien no lo tiene no se le ofrece.
 *  · Sólo Hikvision y Dahua con dirección: son los que OmniAccess sabe reiniciar.
 *  · Reiniciar necesita LLEGAR al equipo: uno que figura sin respuesta casi nunca se arregla desde
 *    acá, y el mensaje lo dice en vez de dejar un «no se pudo» mudo.
 */
import { RotateCw } from "lucide-react";
import { sileo as toast } from "sileo";
import { useState } from "react";
import { reiniciarEquipo } from "@/app/actions/devices";
import { useConfirmar } from "@/components/ui/use-confirmar";
import { usePermisos } from "@/hooks/usePermisos";
import { cn } from "@/lib/utils";

const MARCAS = new Set(["HIKVISION", "DAHUA"]);

export function BotonReiniciar({ device, className, tt }: {
    device: { id: string; name: string; brand?: string | null; ip?: string | null; deviceType?: string | null };
    className?: string; /** El globo de ayuda de la tabla donde va. */ tt?: string;
}) {
    const permisos = usePermisos();
    const { confirmar, elemento } = useConfirmar();
    const [reiniciando, setReiniciando] = useState(false);
    if (!MARCAS.has(String(device.brand)) || !device.ip || !permisos.tiene("dispositivos.editar")) return null;
    const esNvr = device.deviceType === "NVR";
    const ayuda = "Reiniciar el equipo";

    const reiniciar = async () => {
        const ok = await confirmar({
            titulo: `¿Reiniciar ${device.name}?`,
            descripcion: esNvr
                ? "Es un grabador: mientras vuelve (unos dos o tres minutos) ninguna de sus cámaras graba ni se ve en vivo."
                : "Mientras vuelve (uno o dos minutos) no hay video, grabación ni eventos de este equipo.",
            accion: "Reiniciar", variante: "accion", icono: RotateCw,
        });
        if (!ok) return;
        setReiniciando(true);
        const r = await reiniciarEquipo(device.id).catch(() => ({ ok: false, error: "No se pudo hablar con el servidor." }));
        setReiniciando(false);
        if (r.ok) toast.success({ title: `${device.name} se está reiniciando`, description: "Va a figurar sin respuesta uno o dos minutos y vuelve solo." });
        else toast.error({ title: "No se reinició", description: r.error || "Probá de nuevo." });
    };

    return (<>
        <button type="button" disabled={reiniciando} onClick={(ev) => { ev.stopPropagation(); void reiniciar(); }} aria-label={`Reiniciar ${device.name}`}
            {...(tt ? { "data-tooltip-id": tt, "data-tooltip-content": ayuda } : { title: ayuda })}
            className={cn("grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-[var(--accion)] disabled:opacity-50", className)}>
            <RotateCw size={14} className={reiniciando ? "animate-spin" : undefined} />
        </button>
        {elemento}
    </>);
}
