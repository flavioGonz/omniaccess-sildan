"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ExternalLink, Eye, FlaskConical, Globe, RotateCw, X } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Button } from "@/components/ui/button";
import { Pista } from "@/components/ui/pista";
import { cn } from "@/lib/utils";

/**
 * La web de un equipo, dentro de OmniAccess (30/11). Nico: «¿podés entrar a la web de las cámaras
 * embebiendo un Chrome y llevando la autenticación automática? Así no tengo que salir de OmniAccess…
 * quiero poder configurar sus webs en mi OmniAccess».
 *
 * Es la web del propio equipo, en un marco a pantalla completa. No se le habla a la cámara desde el
 * navegador: todo pasa por OmniAccess (lib/web-equipo.ts), que la alcanza por donde ya la alcanza
 * —red local, VPN o puerto publicado— y hace el ingreso con la clave guardada en la ficha. La clave
 * no llega al navegador.
 *
 * EN PRUEBA, y con límites que se dicen en pantalla:
 *  · un equipo por vez (la web de la cámara guarda su sesión en este mismo navegador);
 *  · su video en vivo y los campos que cifra con la clave pueden no andar;
 *  · en un equipo de sólo lectura se puede mirar, no cambiar.
 */
type Estado = { fase: "abriendo" } | { fase: "lista"; entrada: string; soloLectura: boolean; pausa: { minutos: number; motivo: string } | null } | { fase: "error"; error: string };

/** Lo que la web del equipo deja guardado en el navegador se saca al cerrar: la próxima puede ser otra cámara. */
function limpiarRastros(propias: Set<string>) {
    try { for (const k of Object.keys(sessionStorage)) if (!propias.has(k)) sessionStorage.removeItem(k); } catch { /* sin almacenamiento no hay nada que limpiar */ }
}

export function WebEquipo({ device, onClose }: { device: { id: string; name: string }; onClose: () => void }) {
    const [e, setE] = useState<Estado>({ fase: "abriendo" });
    const [vuelta, setVuelta] = useState(0);
    const propias = useRef<Set<string> | null>(null);
    const marco = useRef<HTMLIFrameElement>(null);

    const abrir = useCallback(async (reintentar = false) => {
        setE({ fase: "abriendo" });
        try {
            const r = await fetch("/api/equipo-web/abrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId: device.id, reintentar }) });
            const j = await r.json().catch(() => null);
            if (!r.ok || !j?.ok) throw new Error(j?.error || `el servidor respondió ${r.status}`);
            setE({ fase: "lista", entrada: j.entrada, soloLectura: !!j.soloLectura, pausa: j.pausa || null });
            setVuelta((v) => v + 1);
        } catch (x) { setE({ fase: "error", error: (x as Error)?.message || "no se pudo abrir" }); }
    }, [device.id]);

    useEffect(() => {
        // Lo que ya había en el navegador es de OmniAccess: se anota para no borrarlo al cerrar.
        try { propias.current = new Set(Object.keys(sessionStorage)); } catch { propias.current = new Set(); }
        limpiarRastros(propias.current);
        const t = setTimeout(() => { void abrir(); }, 0);
        const mias = propias.current;
        return () => { clearTimeout(t); limpiarRastros(mias); };
    }, [abrir]);
    // Cerrar retira el pase: después, los caminos de la web del equipo vuelven a no existir en OmniAccess.
    // Va en el cierre y no al desmontar: en desarrollo React monta dos veces, y el retiro del primer
    // montaje llegaba después del pase del segundo.
    const cerrar = useCallback(() => { void fetch("/api/equipo-web/abrir", { method: "DELETE" }).catch(() => { }); onClose(); }, [onClose]);
    useEffect(() => {
        const k = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopImmediatePropagation(); cerrar(); } };
        window.addEventListener("keydown", k, true);
        return () => window.removeEventListener("keydown", k, true);
    }, [cerrar]);

    if (typeof document === "undefined") return null;
    return createPortal(
        <div className="fixed inset-0 z-[3600] flex flex-col bg-background text-foreground animate-in fade-in duration-150">
            <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
                <span className="grid h-7 w-7 place-items-center rounded-[6px] bg-muted text-muted-foreground"><Globe size={15} /></span>
                <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold leading-tight">{device.name}</p>
                    <p className="text-[11px] leading-tight text-muted-foreground">La web del equipo, a través de OmniAccess</p>
                </div>
                <Pista titulo="En prueba" ancho={320}
                    texto="Es la web del propio equipo, traída por OmniAccess, que ingresa con la clave guardada en la ficha (la clave no llega a este navegador). Un equipo por vez. El video en vivo de la web del equipo y los campos que cifra con la clave —claves de otros usuarios, de correo o de FTP— pueden no andar.">
                    <span className="chip-info inline-flex cursor-help items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold"><FlaskConical size={11} /> En prueba</span>
                </Pista>
                {e.fase === "lista" && e.soloLectura && (
                    <Pista titulo="Sólo lectura" ancho={300} texto="Este equipo está en una red marcada de sólo lectura para este servidor: su web se puede recorrer, pero lo que intentes guardar no sale de OmniAccess.">
                        <span className="chip-aviso inline-flex cursor-help items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold"><Eye size={11} /> Sólo lectura</span>
                    </Pista>
                )}
                <span className="flex-1" />
                {e.fase === "lista" && <>
                    <Button variant="ghost" size="sm" onClick={() => setVuelta((v) => v + 1)} className="h-8 gap-1.5 text-[12px]"><RotateCw size={13} /> Recargar</Button>
                    <a href={e.entrada} target="_blank" rel="noreferrer" title="La misma web, en una pestaña aparte de este navegador (sigue pasando por OmniAccess)"
                        className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"><ExternalLink size={13} /> Otra pestaña</a>
                </>}
                <button type="button" onClick={cerrar} aria-label="Cerrar" className="grid h-8 w-8 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"><X size={16} /></button>
            </header>
            {e.fase === "lista" && e.pausa && (
                <div className="flex flex-wrap items-center gap-3 border-b border-border bg-[color-mix(in_oklab,var(--aviso)_8%,transparent)] px-4 py-2.5 text-[12px]">
                    <AlertTriangle size={14} className="tono-aviso shrink-0" />
                    <p className="min-w-0 flex-1 basis-72">El equipo rechazó el ingreso hace poco ({e.pausa.motivo}). OmniAccess no vuelve a intentarlo solo por {e.pausa.minutos} min, para que el equipo no lo bloquee. Revisá el usuario y la clave en su ficha y después reintentá.</p>
                    <Button size="sm" variant="outline" onClick={() => abrir(true)} className="h-7 text-[11.5px]">Ya la corregí: reintentar</Button>
                </div>
            )}
            <div className={cn("relative min-h-0 flex-1", e.fase !== "lista" && "grid place-items-center")}>
                {e.fase === "abriendo" && <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground"><Loader2 size={15} className="animate-spin" /> Abriendo la web del equipo…</p>}
                {e.fase === "error" && (
                    <div className="max-w-md space-y-3 px-6 text-center">
                        <AlertTriangle size={22} className="tono-mal mx-auto" />
                        <p className="text-[13px] font-semibold">No se pudo abrir la web del equipo</p>
                        <p className="text-[12px] text-muted-foreground">{e.error}</p>
                        <Button size="sm" onClick={() => abrir()} className="gap-1.5"><RotateCw size={13} /> Reintentar</Button>
                    </div>
                )}
                {/* El marco es de este mismo sitio: la web del equipo llega por los caminos que el intermediario reenvía. */}
                {e.fase === "lista" && <iframe ref={marco} key={vuelta} src={e.entrada} title={`Web de ${device.name}`} className="absolute inset-0 h-full w-full border-0 bg-white" />}
            </div>
        </div>,
        document.body,
    );
}
