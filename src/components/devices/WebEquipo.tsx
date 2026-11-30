"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ExternalLink, Eye, FlaskConical, Globe, KeyRound, RotateCw, X } from "lucide-react";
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
 * Tres cosas que salieron de la primera prueba de Nico, el mismo día:
 *  · «debe tener un ícono en la fila del dispositivo, para abrir desde ahí sin abrir el drawer»:
 *    `BotonWebEquipo`, y `abrirWebEquipo()` para abrirla desde cualquier lado;
 *  · «se cierra fácil, tipo drawer»: vivía ADENTRO de la ficha, y un clic en la web contaba como
 *    «afuera de la ficha»: la ficha se cerraba y se la llevaba puesta. Ahora cuelga de la página
 *    (`AnfitrionWebEquipo`) y se cierra sólo con su botón; Esc no la cierra;
 *  · «queda raro cuando me pide el login, se supone que lo llevamos automáticamente, no carga»: el
 *    formulario del equipo se veía mientras se completaba solo, y si el equipo rechazaba la
 *    credencial de la ficha quedaba ahí, sin explicación. Ahora un velo dice «Ingresando…» hasta que
 *    el equipo contesta, y si rechaza se dice eso, con qué hacer: corregir la ficha o ingresar a mano.
 *
 * EN PRUEBA, y con límites que se dicen en pantalla: un equipo por vez; su video en vivo y los
 * campos que cifra con la clave pueden no andar; en un equipo de sólo lectura se mira, no se cambia.
 */
export type EquipoConWeb = { id: string; name: string };
const EVENTO = "omni:web-equipo";
/** Abrir la web de un equipo desde cualquier parte de la pantalla. La muestra `AnfitrionWebEquipo`. */
export function abrirWebEquipo(d: EquipoConWeb) { window.dispatchEvent(new CustomEvent(EVENTO, { detail: { id: d.id, name: d.name } })); }

type Abierta = { entrada: string; soloLectura: boolean; manual: boolean };
type Estado =
    | { fase: "abriendo" }
    | { fase: "lista"; a: Abierta; /** El formulario del equipo se está completando solo: se tapa. */ ingresando: boolean }
    | { fase: "rechazada"; a: Abierta; motivo: string }
    | { fase: "error"; error: string };

/** Lo que la web del equipo deja guardado en el navegador se saca al cerrar: la próxima puede ser otra cámara. */
function limpiarRastros(propias: Set<string>) {
    try { for (const k of Object.keys(sessionStorage)) if (!propias.has(k)) sessionStorage.removeItem(k); } catch { /* sin almacenamiento no hay nada que limpiar */ }
}
/** Cuánto se espera al equipo con el velo puesto antes de mostrar lo que haya. */
const VELO_MS = 25_000;

export function WebEquipo({ device, onClose }: { device: EquipoConWeb; onClose: () => void }) {
    const [e, setE] = useState<Estado>({ fase: "abriendo" });
    const [vuelta, setVuelta] = useState(0);
    const propias = useRef<Set<string> | null>(null);

    const abrir = useCallback(async (opc: { reintentar?: boolean; manual?: boolean } = {}) => {
        setE({ fase: "abriendo" });
        try {
            const r = await fetch("/api/equipo-web/abrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId: device.id, ...opc }) });
            const j = await r.json().catch(() => null);
            if (!r.ok || !j?.ok) throw new Error(j?.error || `el servidor respondió ${r.status}`);
            const a: Abierta = { entrada: j.entrada, soloLectura: !!j.soloLectura, manual: !!j.manual };
            // Lo que OmniAccess ya sabía (el equipo le viene rechazando la clave): se dice antes de cargar nada.
            if (j.rechaza) { setE({ fase: "rechazada", a, motivo: String(j.rechaza) }); return; }
            setE({ fase: "lista", a, ingresando: !a.manual });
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

    // Lo que cuenta el guion de ingreso desde adentro del marco (lib/web-equipo-reglas: guionDeIngreso).
    useEffect(() => {
        const oir = (ev: MessageEvent) => {
            if (ev.origin !== window.location.origin) return;
            const d = ev.data as { omniWebEquipo?: string; status?: number } | null;
            if (!d || typeof d.omniWebEquipo !== "string") return;
            if (d.omniWebEquipo === "adentro") setE((x) => (x.fase === "lista" ? { ...x, ingresando: false } : x));
            if (d.omniWebEquipo === "rechazado") {
                // El porqué lo sabe el servidor (lo que contestó el equipo): se le pregunta sin volver a intentar.
                setE((x) => (x.fase === "lista" ? { fase: "rechazada", a: x.a, motivo: "El equipo no aceptó el ingreso." } : x));
                fetch("/api/equipo-web/abrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId: device.id, estado: true }) })
                    .then((r) => r.json()).then((j) => { if (j?.rechaza) setE((x) => (x.fase === "rechazada" ? { ...x, motivo: String(j.rechaza) } : x)); }).catch(() => { });
            }
        };
        window.addEventListener("message", oir);
        return () => window.removeEventListener("message", oir);
    }, [device.id]);
    // El velo no se queda para siempre: si el equipo no dice nada, se muestra lo que haya.
    const velando = e.fase === "lista" && e.ingresando;
    useEffect(() => {
        if (!velando) return;
        const t = setTimeout(() => setE((x) => (x.fase === "lista" ? { ...x, ingresando: false } : x)), VELO_MS);
        return () => clearTimeout(t);
    }, [velando, vuelta]);

    // Cerrar retira el pase: después, los caminos de la web del equipo vuelven a no existir en OmniAccess.
    const cerrar = useCallback(() => { void fetch("/api/equipo-web/abrir", { method: "DELETE" }).catch(() => { }); onClose(); }, [onClose]);
    // Esc NO la cierra (se cerraba sola con cualquier cosa); y no se deja pasar a lo de atrás, que cerraría otra cosa.
    useEffect(() => {
        const k = (ev: KeyboardEvent) => { if (ev.key === "Escape") ev.stopImmediatePropagation(); };
        window.addEventListener("keydown", k, true);
        return () => window.removeEventListener("keydown", k, true);
    }, []);

    if (typeof document === "undefined") return null;
    const a = e.fase === "lista" || e.fase === "rechazada" ? e.a : null;
    return createPortal(
        // `pointer-events-auto`: una ficha abierta atrás (Radix) apaga los clics del resto de la página.
        <div role="dialog" aria-label={`Web de ${device.name}`} className="pointer-events-auto fixed inset-0 z-[3600] flex flex-col bg-background text-foreground animate-in fade-in duration-150"
            onPointerDown={(ev) => ev.stopPropagation()} onMouseDown={(ev) => ev.stopPropagation()} onClick={(ev) => ev.stopPropagation()}>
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
                {a?.soloLectura && (
                    <Pista titulo="Sólo lectura" ancho={300} texto="Este equipo está en una red marcada de sólo lectura para este servidor: su web se puede recorrer, pero lo que intentes guardar no sale de OmniAccess.">
                        <span className="chip-aviso inline-flex cursor-help items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold"><Eye size={11} /> Sólo lectura</span>
                    </Pista>
                )}
                {a?.manual && e.fase === "lista" && (
                    <Pista titulo="Ingreso a mano" ancho={300} texto="OmniAccess no completa el ingreso: el usuario y la clave los escribís vos en la página del equipo. Pasan por OmniAccess como los manda el equipo (un resumen, no la clave).">
                        <span className="chip-quieto inline-flex cursor-help items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold"><KeyRound size={11} /> Ingreso a mano</span>
                    </Pista>
                )}
                <span className="flex-1" />
                {e.fase === "lista" && <>
                    <Button variant="ghost" size="sm" onClick={() => abrir({ manual: e.a.manual })} className="h-8 gap-1.5 text-[12px]"><RotateCw size={13} /> Recargar</Button>
                    <a href={e.a.entrada} target="_blank" rel="noreferrer" title="La misma web, en una pestaña aparte de este navegador (sigue pasando por OmniAccess, mientras esta pantalla esté abierta)"
                        className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"><ExternalLink size={13} /> Otra pestaña</a>
                </>}
                <Button variant="outline" size="sm" onClick={cerrar} className="h-8 gap-1.5 text-[12px]"><X size={14} /> Cerrar</Button>
            </header>
            <div className={cn("relative min-h-0 flex-1", e.fase !== "lista" && "grid place-items-center")}>
                {e.fase === "abriendo" && <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground"><Loader2 size={15} className="animate-spin" /> Abriendo la web del equipo…</p>}
                {e.fase === "error" && (
                    <div className="max-w-md space-y-3 px-6 text-center">
                        <AlertTriangle size={22} className="tono-mal mx-auto" />
                        <p className="text-[13px] font-semibold">No se pudo abrir la web del equipo</p>
                        <p className="text-[12px] text-muted-foreground">{e.error}</p>
                        <div className="flex justify-center gap-2">
                            <Button size="sm" onClick={() => abrir()} className="gap-1.5"><RotateCw size={13} /> Reintentar</Button>
                            <Button size="sm" variant="outline" onClick={() => abrir({ manual: true })} className="gap-1.5"><KeyRound size={13} /> Ingresar a mano</Button>
                        </div>
                    </div>
                )}
                {e.fase === "rechazada" && (
                    <div className="max-w-lg space-y-4 px-6">
                        <div className="flex items-start gap-3">
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklab,var(--aviso)_14%,transparent)]"><AlertTriangle size={17} className="tono-aviso" /></span>
                            <div className="min-w-0">
                                <p className="text-[14px] font-semibold">OmniAccess no pudo ingresar a {device.name}</p>
                                <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{e.motivo}</p>
                            </div>
                        </div>
                        <ul className="space-y-2 rounded-[10px] border border-border p-3.5 text-[12.5px] leading-snug">
                            <li><b>Si la clave del equipo cambió:</b> corregí el usuario y la clave en su ficha (Dispositivos › el equipo › Credenciales) y tocá «Reintentar».</li>
                            <li><b>Si querés entrar igual ahora:</b> «Ingresar a mano» abre la página de ingreso del equipo y la clave la escribís vos.</li>
                        </ul>
                        <p className="text-[11.5px] leading-snug text-muted-foreground">OmniAccess no vuelve a intentarlo solo: estos equipos bloquean al usuario después de varios intentos fallidos, y con ese mismo usuario OmniAccess les lee las matrículas.</p>
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" onClick={() => abrir({ manual: true })} className="gap-1.5"><KeyRound size={13} /> Ingresar a mano</Button>
                            <Button size="sm" variant="outline" onClick={() => abrir({ reintentar: true })} className="gap-1.5"><RotateCw size={13} /> Ya corregí la ficha: reintentar</Button>
                        </div>
                    </div>
                )}
                {/* El marco es de este mismo sitio: la web del equipo llega por los caminos que el intermediario reenvía. */}
                {e.fase === "lista" && <iframe key={vuelta} src={e.a.entrada} title={`Web de ${device.name}`} className="absolute inset-0 h-full w-full border-0 bg-white" />}
                {velando && (
                    <div className="absolute inset-0 grid place-items-center bg-background">
                        <div className="space-y-1.5 text-center">
                            <p className="flex items-center justify-center gap-2 text-[13px] font-semibold"><Loader2 size={15} className="animate-spin" /> Ingresando a {device.name}…</p>
                            <p className="text-[11.5px] text-muted-foreground">OmniAccess completa el ingreso con la credencial de la ficha.</p>
                        </div>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
}

/**
 * Quien muestra la web del equipo cuando alguien la pide con `abrirWebEquipo()`. Va UNA vez, colgado
 * de la página (no de una ficha ni de una fila): por eso no se cierra cuando se cierra lo que la abrió.
 */
export function AnfitrionWebEquipo() {
    const [d, setD] = useState<EquipoConWeb | null>(null);
    useEffect(() => {
        const oir = (ev: Event) => { const x = (ev as CustomEvent<EquipoConWeb>).detail; if (x?.id) setD({ id: x.id, name: x.name || "Equipo" }); };
        window.addEventListener(EVENTO, oir);
        return () => window.removeEventListener(EVENTO, oir);
    }, []);
    return d ? <WebEquipo key={d.id} device={d} onClose={() => setD(null)} /> : null;
}

/** El ícono de la fila: abre la web del equipo sin pasar por su ficha. Sólo en equipos Hikvision con dirección. */
export function BotonWebEquipo({ device, className, tt }: { device: { id: string; name: string; brand?: string | null; ip?: string | null }; className?: string; /** El globo de ayuda de la tabla donde va (cada una tiene el suyo). */ tt?: string }) {
    if (device.brand !== "HIKVISION" || !device.ip) return null;
    const ayuda = "Abrir la web del equipo acá, ya ingresada";
    return (
        <button type="button" onClick={(ev) => { ev.stopPropagation(); abrirWebEquipo(device); }} aria-label={`Abrir la web de ${device.name}`}
            {...(tt ? { "data-tooltip-id": tt, "data-tooltip-content": ayuda } : { title: ayuda })}
            className={cn("grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-[var(--accion)]", className)}>
            <Globe size={15} />
        </button>
    );
}
