"use client";

import { usePermisos } from "@/hooks/usePermisos";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowLeft, ExternalLink, Eye, FlaskConical, Globe, KeyRound, LogIn, Network, RotateCw, Save, Undo2, UserRound, X } from "lucide-react";
import { Girando as Loader2, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Switch } from "@/components/ui/switch";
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
 * Y dos más, de la segunda: «debo poder indicar el puerto y debe recordar todos los datos de acceso
 * web» —`FormAcceso`: puerto, usuario y clave propios de la web, guardados en el servidor
 * (lib/web-equipo-acceso.ts); la clave se escribe y no vuelve— y «debe tener un intro loader con el
 * logo de OmniAccess mientras carga la web autenticada» —`Intro`: el isotipo animado tapa todo desde
 * que se pide la web hasta que el equipo contesta que ya está adentro—.
 *
 * EN PRUEBA, y con límites que se dicen en pantalla: un equipo por vez; su video en vivo y los
 * campos que cifra con la clave pueden no andar; en un equipo de sólo lectura se mira, no se cambia.
 */
export type EquipoConWeb = { id: string; name: string };
const EVENTO = "omni:web-equipo";
/** Abrir la web de un equipo desde cualquier parte de la pantalla. La muestra `AnfitrionWebEquipo`. */
export function abrirWebEquipo(d: EquipoConWeb) { window.dispatchEvent(new CustomEvent(EVENTO, { detail: { id: d.id, name: d.name } })); }

type Abierta = { entrada: string; soloLectura: boolean; manual: boolean };
/** Con qué se entra a la web del equipo, como lo cuenta el servidor: sin la clave. */
type Acceso = { direccion: string; puerto: number; usuario: string; hayClave: boolean; propio: { puerto: boolean; usuario: boolean; clave: boolean }; puertoFicha: number; usuarioFicha: string; aFicha: boolean };
type Estado =
    | { fase: "abriendo" }
    | { fase: "lista"; a: Abierta; /** El formulario del equipo se está completando solo: se tapa. */ ingresando: boolean }
    | { fase: "rechazada"; a: Abierta; motivo: string }
    /** El formulario de los datos de acceso web. `motivo`: por qué se llegó acá (falta la clave, el equipo rechazó). */
    | { fase: "acceso"; motivo?: string }
    | { fase: "error"; error: string };

const JSON_H = { "Content-Type": "application/json" };

/**
 * El intro: el isotipo de OmniAccess mientras se trae la web del equipo ya ingresada. Tapa de entrada
 * (sin la demora de `PantallaDeCarga`): lo que hay abajo es el formulario de ingreso del equipo
 * completándose solo, y eso es justo lo que no se quiere ver.
 */
function Intro({ nombre, paso, detalle }: { nombre: string; paso: string; detalle?: string }) {
    return (
        <div role="status" aria-live="polite" className="absolute inset-0 z-10 grid place-items-center bg-background text-foreground">
            <div className="flex flex-col items-center gap-5 px-6 text-center">
                <IsotipoAnimado size={72} titulo={paso} />
                <div className="space-y-2">
                    <p className="pl-[0.32em] text-[12px] font-bold tracking-[0.32em]">OMNIACCESS</p>
                    <p className="text-[14px] font-semibold">{paso} <span className="text-muted-foreground">{nombre}</span>…</p>
                    {detalle && <p className="text-[11.5px] tabular-nums text-muted-foreground">{detalle}</p>}
                </div>
            </div>
        </div>
    );
}

/** Un tramo del formulario: ícono, título y la explicación de para qué es. */
function Tramo({ icono: I, titulo, ayuda, children }: { icono: React.ComponentType<{ size?: number; className?: string }>; titulo: string; ayuda: string; children: React.ReactNode }) {
    return (
        <section className="space-y-2.5">
            <div className="flex items-start gap-2.5">
                <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-[6px] bg-muted text-muted-foreground"><I size={14} /></span>
                <div className="min-w-0">
                    <p className="text-[13px] font-semibold leading-tight">{titulo}</p>
                    <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{ayuda}</p>
                </div>
            </div>
            <div className="pl-[38px]">{children}</div>
        </section>
    );
}

/**
 * Los datos de acceso web del equipo: puerto, usuario y clave. Se guardan en OmniAccess y quedan
 * recordados para este equipo. La clave se escribe acá y viaja una vez al servidor; no vuelve.
 */
function FormAcceso({ device, acceso, motivo, alGuardar, alOlvidar, alVolver, alIrAMano }: {
    device: EquipoConWeb; acceso: Acceso; motivo?: string;
    alGuardar: () => void; alOlvidar: (a: Acceso) => void; alVolver: (() => void) | null; alIrAMano: () => void;
}) {
    const [puerto, setPuerto] = useState(String(acceso.puerto));
    const [usuario, setUsuario] = useState(acceso.usuario);
    const [clave, setClave] = useState("");
    const [aFicha, setAFicha] = useState(acceso.aFicha);
    const [ocupado, setOcupado] = useState<"" | "guardar" | "olvidar">("");
    const [falla, setFalla] = useState("");
    const hayPropio = acceso.propio.puerto || acceso.propio.usuario || acceso.propio.clave;
    const p = Number(puerto);
    const puertoMal = puerto.trim() !== "" && (!Number.isInteger(p) || p < 1 || p > 65535);
    const faltaClave = !acceso.hayClave && !clave;

    const mandar = async (cuerpo: Record<string, unknown>, que: "guardar" | "olvidar") => {
        setOcupado(que); setFalla("");
        try {
            const r = await fetch("/api/equipo-web/abrir", { method: "PUT", headers: JSON_H, body: JSON.stringify({ deviceId: device.id, ...cuerpo }) });
            const j = await r.json().catch(() => null);
            if (!r.ok || !j?.ok) throw new Error(j?.error || `el servidor respondió ${r.status}`);
            return j.acceso as Acceso;
        } catch (x) { setFalla((x as Error)?.message || "no se pudo guardar"); return null; }
        finally { setOcupado(""); }
    };
    const guardar = async (ev: React.FormEvent) => {
        ev.preventDefault();
        if (puertoMal || faltaClave || ocupado) return;
        const a = await mandar({ puerto: puerto.trim() === "" ? null : p, usuario: usuario.trim(), ...(clave ? { clave } : {}), aFicha }, "guardar");
        if (a) { setClave(""); alGuardar(); }
    };
    const olvidar = async () => { const a = await mandar({ olvidar: true }, "olvidar"); if (a) alOlvidar(a); };

    return (
        <form onSubmit={guardar} autoComplete="off" className="w-full max-w-[540px] space-y-5 px-6 py-8">
            <div className="space-y-1">
                <p className="text-[16px] font-semibold tracking-[-0.01em]">Acceso a la web de {device.name}</p>
                <p className="text-[12.5px] leading-snug text-muted-foreground">Con estos datos OmniAccess entra a la web del equipo por vos. Quedan guardados en OmniAccess para este equipo: la próxima vez entra solo.</p>
            </div>
            {motivo && (
                <p className="flex items-start gap-2 rounded-[10px] border border-border p-3 text-[12.5px] leading-snug">
                    <AlertTriangle size={15} className="tono-aviso mt-px shrink-0" /><span>{motivo}</span>
                </p>
            )}

            <Tramo icono={Network} titulo="Dirección y puerto"
                ayuda="El puerto donde el equipo publica su web. Si se llega por un puerto publicado en el router (port forwarding) o cambiado a mano, va ese; por VPN o en la misma red suele ser el 80.">
                <div className="flex items-center gap-2">
                    <span className="inline-flex h-9 min-w-0 flex-1 items-center rounded-md border border-border bg-muted px-3 text-[13px] tabular-nums text-muted-foreground" title="La dirección es la de la ficha del equipo"><span className="truncate">{acceso.direccion}</span></span>
                    <span className="text-[13px] text-muted-foreground">:</span>
                    <Input value={puerto} onChange={(ev) => setPuerto(ev.target.value.replace(/[^0-9]/g, "").slice(0, 5))} inputMode="numeric" aria-label="Puerto de la web" aria-invalid={puertoMal} placeholder={String(acceso.puertoFicha)} className="h-9 w-[104px] text-[13px] tabular-nums" />
                </div>
                <p className="mt-1.5 text-[11px] text-muted-foreground">{puertoMal ? <span className="tono-mal">Tiene que ser un número entre 1 y 65535.</span> : <>En la ficha: {acceso.puertoFicha}. Vacío, se usa ése.</>}</p>
            </Tramo>

            <Tramo icono={UserRound} titulo="Usuario" ayuda="El usuario de la web del equipo. Puede ser otro que el que OmniAccess usa para leerle las matrículas.">
                <Input value={usuario} onChange={(ev) => setUsuario(ev.target.value)} maxLength={64} aria-label="Usuario de la web" placeholder={acceso.usuarioFicha} autoComplete="off" spellCheck={false} className="h-9 text-[13px]" />
                <p className="mt-1.5 text-[11px] text-muted-foreground">En la ficha: {acceso.usuarioFicha}. Vacío, se usa ése.</p>
            </Tramo>

            <Tramo icono={KeyRound} titulo="Clave" ayuda="Se guarda en OmniAccess y no vuelve a mostrarse: ni en esta pantalla ni en el navegador. El ingreso lo hace el servidor.">
                <PasswordInput value={clave} onChange={(ev) => setClave(ev.target.value)} maxLength={128} aria-label="Clave de la web" autoComplete="new-password"
                    placeholder={acceso.hayClave ? "Hay una guardada: vacía, no se cambia" : "La clave del equipo"} className="h-9 text-[13px]" />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {acceso.propio.clave ? "Hoy entra con una clave propia de la web, guardada acá." : acceso.hayClave ? "Hoy entra con la clave de la ficha." : <span className="tono-aviso">Este equipo no tiene clave guardada: hace falta para entrar solo.</span>}
                </p>
            </Tramo>

            <label className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-border p-3.5">
                <Switch checked={aFicha} onCheckedChange={setAFicha} className="mt-0.5" aria-label="Guardar también en la ficha" />
                <span className="min-w-0">
                    <span className="block text-[12.5px] font-semibold">Guardarlos también en la ficha, si el equipo los acepta</span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">La ficha es con lo que OmniAccess le lee matrículas y salud al equipo. Se copian recién cuando el equipo acepta el ingreso: una clave mal escrita ahí haría que OmniAccess gaste intentos hasta que el equipo lo bloquee.</span>
                </span>
            </label>

            {falla && <p className="tono-mal text-[12px]">{falla}</p>}
            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={puertoMal || faltaClave || !!ocupado} className="gap-1.5">
                    {ocupado === "guardar" ? <Loader2 size={13} /> : <LogIn size={13} />} Guardar y entrar
                </Button>
                {alVolver && <Button type="button" size="sm" variant="outline" onClick={alVolver} disabled={!!ocupado} className="gap-1.5"><ArrowLeft size={13} /> Volver</Button>}
                <Button type="button" size="sm" variant="ghost" onClick={alIrAMano} disabled={!!ocupado} className="gap-1.5 text-muted-foreground"><KeyRound size={13} /> Ingresar a mano</Button>
                <span className="flex-1" />
                {hayPropio && (
                    <Button type="button" size="sm" variant="ghost" onClick={olvidar} disabled={!!ocupado} className="gap-1.5 text-muted-foreground" title="Olvida el puerto, el usuario y la clave propios de la web: vuelve a entrar con los de la ficha">
                        {ocupado === "olvidar" ? <Loader2 size={13} /> : <Undo2 size={13} />} Volver a los de la ficha
                    </Button>
                )}
            </div>
        </form>
    );
}

/** Lo que la web del equipo deja guardado en el navegador se saca al cerrar: la próxima puede ser otra cámara. */
function limpiarRastros(propias: Set<string>) {
    try { for (const k of Object.keys(sessionStorage)) if (!propias.has(k)) sessionStorage.removeItem(k); } catch { /* sin almacenamiento no hay nada que limpiar */ }
}
/** Cuánto se espera al equipo con el velo puesto antes de mostrar lo que haya. */
const VELO_MS = 25_000;

export function WebEquipo({ device, onClose }: { device: EquipoConWeb; onClose: () => void }) {
    const [e, setE] = useState<Estado>({ fase: "abriendo" });
    const [vuelta, setVuelta] = useState(0);
    const [acceso, setAcceso] = useState<Acceso | null>(null);
    /** Cada vez que el servidor cuenta datos nuevos, el formulario arranca de ellos. */
    const [versionAcceso, setVersionAcceso] = useState(0);
    const anotarAcceso = useCallback((a: unknown) => { if (a && typeof a === "object") { setAcceso(a as Acceso); setVersionAcceso((v) => v + 1); } }, []);
    const propias = useRef<Set<string> | null>(null);

    const abrir = useCallback(async (opc: { reintentar?: boolean; manual?: boolean } = {}) => {
        setE({ fase: "abriendo" });
        try {
            const r = await fetch("/api/equipo-web/abrir", { method: "POST", headers: JSON_H, body: JSON.stringify({ deviceId: device.id, ...opc }) });
            const j = await r.json().catch(() => null);
            anotarAcceso(j?.acceso);
            // Sin clave guardada no hay ingreso solo: se pide acá mismo, y queda recordada.
            // Sin respuesta en ese puerto: lo mismo, con el porqué arriba del formulario para corregirlo.
            if ((j?.faltaClave || j?.sinRespuesta) && j.acceso) { setE({ fase: "acceso", motivo: String(j.error) }); return; }
            if (!r.ok || !j?.ok) throw new Error(j?.error || `el servidor respondió ${r.status}`);
            const a: Abierta = { entrada: j.entrada, soloLectura: !!j.soloLectura, manual: !!j.manual };
            // Lo que OmniAccess ya sabía (el equipo le viene rechazando la clave): se dice antes de cargar nada.
            if (j.rechaza) { setE({ fase: "rechazada", a, motivo: String(j.rechaza) }); return; }
            setE({ fase: "lista", a, ingresando: !a.manual });
            setVuelta((v) => v + 1);
        } catch (x) { setE({ fase: "error", error: (x as Error)?.message || "no se pudo abrir" }); }
    }, [device.id, anotarAcceso]);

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
            if (d.omniWebEquipo === "adentro") {
                setE((x) => (x.fase === "lista" ? { ...x, ingresando: false } : x));
                // Si los datos pasaron a la ficha al aceptar el equipo, el encabezado lo tiene que decir bien.
                fetch("/api/equipo-web/abrir", { method: "POST", headers: JSON_H, body: JSON.stringify({ deviceId: device.id, estado: true }) })
                    .then((r) => r.json()).then((j) => anotarAcceso(j?.acceso)).catch(() => { });
            }
            if (d.omniWebEquipo === "rechazado") {
                // El porqué lo sabe el servidor (lo que contestó el equipo): se le pregunta sin volver a intentar.
                setE((x) => (x.fase === "lista" ? { fase: "rechazada", a: x.a, motivo: "El equipo no aceptó el ingreso." } : x));
                fetch("/api/equipo-web/abrir", { method: "POST", headers: JSON_H, body: JSON.stringify({ deviceId: device.id, estado: true }) })
                    .then((r) => r.json()).then((j) => { if (j?.rechaza) setE((x) => (x.fase === "rechazada" ? { ...x, motivo: String(j.rechaza) } : x)); }).catch(() => { });
            }
        };
        window.addEventListener("message", oir);
        return () => window.removeEventListener("message", oir);
    }, [device.id, anotarAcceso]);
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
    const conQue = acceso ? `${acceso.direccion}:${acceso.puerto} · ${acceso.usuario}` : null;
    const propios = !!acceso && (acceso.propio.puerto || acceso.propio.usuario || acceso.propio.clave);
    return createPortal(
        // `pointer-events-auto`: una ficha abierta atrás (Radix) apaga los clics del resto de la página.
        <div role="dialog" aria-label={`Web de ${device.name}`} className="pointer-events-auto fixed inset-0 z-[3600] flex flex-col bg-background text-foreground animate-in fade-in duration-150"
            onPointerDown={(ev) => ev.stopPropagation()} onMouseDown={(ev) => ev.stopPropagation()} onClick={(ev) => ev.stopPropagation()}>
            <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
                <span className="grid h-7 w-7 place-items-center rounded-[6px] bg-muted text-muted-foreground"><Globe size={15} /></span>
                <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold leading-tight">{device.name}</p>
                    <p className="truncate text-[11px] leading-tight tabular-nums text-muted-foreground">{conQue ? <>{conQue}{propios && " · datos propios de la web"}</> : "La web del equipo, a través de OmniAccess"}</p>
                </div>
                <Pista titulo="En prueba" ancho={320}
                    texto="Es la web del propio equipo, traída por OmniAccess, que ingresa con los datos de acceso guardados (la clave no llega a este navegador). Un equipo por vez. El video en vivo de la web del equipo y los campos que cifra con la clave —claves de otros usuarios, de correo o de FTP— pueden no andar.">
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
                {/* Con el intro puesto el encabezado queda quieto: sólo «Cerrar». */}
                {acceso && e.fase !== "acceso" && e.fase !== "abriendo" && !velando && (
                    <Button variant="ghost" size="sm" onClick={() => setE({ fase: "acceso" })} className="h-8 gap-1.5 text-[12px]" title="El puerto, el usuario y la clave con los que OmniAccess entra a la web de este equipo"><KeyRound size={13} /> Acceso</Button>
                )}
                {e.fase === "lista" && !velando && <>
                    <Button variant="ghost" size="sm" onClick={() => abrir({ manual: e.a.manual })} className="h-8 gap-1.5 text-[12px]"><RotateCw size={13} /> Recargar</Button>
                    <a href={e.a.entrada} target="_blank" rel="noreferrer" title="La misma web, en una pestaña aparte de este navegador (sigue pasando por OmniAccess, mientras esta pantalla esté abierta)"
                        className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"><ExternalLink size={13} /> Otra pestaña</a>
                </>}
                <Button variant="outline" size="sm" onClick={cerrar} className="h-8 gap-1.5 text-[12px]"><X size={14} /> Cerrar</Button>
            </header>
            <div className={cn("relative min-h-0 flex-1", e.fase !== "lista" && "grid place-items-center overflow-y-auto")}>
                {e.fase === "acceso" && acceso && (
                    <FormAcceso key={versionAcceso} device={device} acceso={acceso} motivo={e.motivo}
                        alGuardar={() => { void abrir({ reintentar: true }); }}
                        alOlvidar={anotarAcceso}
                        alVolver={acceso.hayClave ? () => { void abrir(); } : null}
                        alIrAMano={() => { void abrir({ manual: true }); }} />
                )}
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
                            <li><b>Si el puerto, el usuario o la clave no son ésos:</b> «Cambiar los datos de acceso» los corrige acá mismo, y quedan recordados para este equipo.</li>
                            <li><b>Si querés entrar igual ahora:</b> «Ingresar a mano» abre la página de ingreso del equipo y la clave la escribís vos.</li>
                        </ul>
                        <p className="text-[11.5px] leading-snug text-muted-foreground">OmniAccess no vuelve a intentarlo solo: estos equipos bloquean al usuario después de varios intentos fallidos, y con ese mismo usuario OmniAccess les lee las matrículas.</p>
                        <div className="flex flex-wrap gap-2">
                            {acceso && <Button size="sm" onClick={() => setE({ fase: "acceso", motivo: e.motivo })} className="gap-1.5"><Save size={13} /> Cambiar los datos de acceso</Button>}
                            <Button size="sm" variant="outline" onClick={() => abrir({ manual: true })} className="gap-1.5"><KeyRound size={13} /> Ingresar a mano</Button>
                            <Button size="sm" variant="ghost" onClick={() => abrir({ reintentar: true })} className="gap-1.5 text-muted-foreground"><RotateCw size={13} /> Reintentar con los mismos</Button>
                        </div>
                    </div>
                )}
                {/* El marco es de este mismo sitio: la web del equipo llega por los caminos que el intermediario reenvía. */}
                {e.fase === "lista" && <iframe key={vuelta} src={e.a.entrada} title={`Web de ${device.name}`} className="absolute inset-0 h-full w-full border-0 bg-white" />}
                {/* Un solo intro para los dos tramos (pedir la web, ingresar): así el isotipo no arranca de nuevo en el medio. */}
                {(e.fase === "abriendo" || velando) && <Intro nombre={device.name} paso={velando ? "Ingresando a" : "Abriendo la web de"} detalle={conQue || undefined} />}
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
    // Abrir la web de un equipo ya ingresada pide «Editar dispositivos» (la ruta lo corta, 403). A quien
    // no lo tiene no se le ofrece: el ícono abría una pantalla que sólo decía que no (2/12).
    const permisos = usePermisos();
    if (device.brand !== "HIKVISION" || !device.ip || !permisos.tiene("dispositivos.editar")) return null;
    const ayuda = "Abrir la web del equipo acá, ya ingresada";
    return (
        <button type="button" onClick={(ev) => { ev.stopPropagation(); abrirWebEquipo(device); }} aria-label={`Abrir la web de ${device.name}`}
            {...(tt ? { "data-tooltip-id": tt, "data-tooltip-content": ayuda } : { title: ayuda })}
            className={cn("grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-[var(--accion)]", className)}>
            <Globe size={15} />
        </button>
    );
}
