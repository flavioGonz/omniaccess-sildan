"use client";

import { useState } from "react";
import { ShieldCheck, ShieldOff, Bell, BellOff, Building2, Globe2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";

type Armado = { armado: boolean; motivo: string; hasta: number | null; manual: boolean; horario: boolean };
type Silencio = { alcance: string; id: string; nombre: string; hasta: number | null; por: string | null };
export type SitioVista = { id: string; nombre: string; color: string | null; armado: Armado; propio: boolean; silencio: Silencio | null; silenciosAdentro: number; pendientes: number };
export type SitiosVista = { general: Armado; silencioTodo: Silencio | null; sitios: SitioVista[]; puede?: boolean; puedeReglas?: boolean; camarasSilenciadas?: { id: string; hasta: number | null }[] };

const cuando = (ms: number | null) => {
    if (!ms) return "";
    const d = new Date(ms), hoy = new Date();
    const h = d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toDateString() === hoy.toDateString() ? `hasta las ${h}` : `hasta el ${d.toLocaleDateString("es-UY", { weekday: "short" })} ${h}`;
};
const manana8 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); };
const PLAZOS: { r: string; hasta: () => number | null }[] = [
    { r: "1 h", hasta: () => Date.now() + 3_600_000 },
    { r: "4 h", hasta: () => Date.now() + 4 * 3_600_000 },
    { r: "Hasta mañana 8:00", hasta: manana8 },
    { r: "Hasta que lo reactive", hasta: () => null },
];

/**
 * La tira de sitios del monitor de intrusión (11/12, Mauricio: «manipular mejor la activación de
 * alarmas de un cliente, poder silenciarlo fácilmente»). Una pastilla por cliente que dice, sin
 * abrir nada, si está armado, si avisa y cuánto tiene sin atender; al tocarla, los dos gestos de
 * todos los días —armar/desarmar y silenciar/reactivar— con botones grandes (es una pared táctil).
 *
 *   Desarmado  → los eventos se guardan pero no saltan ni avisan.
 *   Silenciado → los eventos saltan acá y quedan pendientes; lo que no sale es el aviso.
 *
 * `puede`: quien mira entró con sesión y tiene «Armar y desarmar el sitio». Un enlace de pantalla
 * ve el estado y nada más. `alCambiar`: para que la vista relea enseguida.
 */
/** `compacta`: tamaños de escritorio (la consola), en vez de los de una pantalla que se toca. */
/**
 * `elegido` / `alElegir` (la consola): la pastilla pasa a ser de DOS partes — el nombre elige ese
 * cliente (se ve sólo lo suyo; otra vez lo suelta) y el escudo abre armar y silenciar (11/12,
 * Mauricio: «queda complicado navegar entre clientes»). Sin eso, toda la pastilla abre los controles.
 * `cuentas`: cuántos eventos sin atender tiene cada cliente en lo que se está mirando.
 */
export function TiraSitios({ datos, puede, alCambiar, compacta = false, elegido, alElegir }: { datos: SitiosVista | null | undefined; puede: boolean; alCambiar: () => void; compacta?: boolean;
    elegido?: string | null; alElegir?: (id: string | null) => void }) {
    const [ocupado, setOcupado] = useState(false);
    const [abierto, setAbierto] = useState<string | null>(null);
    if (!datos || (datos.sitios.length === 0)) return null;

    const pedir = async (url: string, init: RequestInit, hecho: string) => {
        setOcupado(true);
        try {
            const j = await fetch(url, { ...init, headers: { "content-type": "application/json" } }).then((r) => r.json());
            if (j?.ok) { toast.success(hecho); setAbierto(null); alCambiar(); }
            else toast.error(j?.error || "No se pudo cambiar");
        } catch { toast.error("No se pudo cambiar"); }
        finally { setOcupado(false); }
    };
    const silenciar = (alcance: "todo" | "cliente", id: string, nombre: string, hasta: number | null) =>
        pedir("/api/intrusion/silencios", { method: "POST", body: JSON.stringify({ alcance, id, hasta }) }, `${nombre}: avisos silenciados ${hasta ? cuando(hasta) : "hasta que los reactiven"}`);
    const reactivar = (s: Silencio, nombre: string) =>
        pedir(`/api/intrusion/silencios?alcance=${s.alcance}&id=${encodeURIComponent(s.id)}`, { method: "DELETE" }, s.alcance === "todo" ? "Todos los avisos vuelven a llegar" : `${nombre} vuelve a avisar`);
    const armar = (cliente: string | null, quiere: "armar" | "desarmar", nombre: string) =>
        pedir(cliente ? `/api/intrusion/armado?cliente=${encodeURIComponent(cliente)}` : "/api/intrusion/armado", { method: "POST", body: JSON.stringify({ accion: quiere }) }, `${nombre}: ${quiere === "armar" ? "armado" : "desarmado"}`);

    // En la consola: nombre = elegir el cliente; escudo = sus controles.
    const partida = (clave: string, nombre: string, color: string | null, a: Armado, sil: Silencio | null, adentro: number, pendientes: number, Icono: any) => {
        const id = clave === "general" ? null : clave, activo = (elegido ?? null) === id;
        return (
            <span className={cn("shrink-0 inline-flex items-stretch h-8 rounded-full border text-[12px] font-semibold whitespace-nowrap overflow-hidden transition-colors",
                activo ? "border-[var(--accion-en-oscuro)] bg-[color-mix(in_oklab,var(--accion-en-oscuro)_20%,transparent)]" : "border-foreground/12 bg-foreground/[0.04]", !a.armado && !activo && "opacity-75")}>
                <button type="button" onClick={() => alElegir!(activo && id ? null : id)} aria-pressed={activo} title={id ? (activo ? `Viendo sólo ${nombre}. Clic para ver todos.` : `Ver sólo ${nombre}`) : "Ver todos los clientes"}
                    className="inline-flex items-center gap-1.5 pl-1.5 pr-2 hover:bg-foreground/[0.08]">
                    <span className="w-5 h-5 rounded-full grid place-items-center shrink-0" style={{ background: color ? `${color}33` : "rgba(255,255,255,.1)", color: color || "currentColor" }}><Icono size={11} /></span>
                    <span className="max-w-[150px] truncate text-foreground">{nombre}</span>
                    {pendientes > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--mal)] text-white text-[10.5px] font-bold tabular-nums grid place-items-center">{pendientes}</span>}
                </button>
                <PopoverTrigger asChild>
                    <button type="button" aria-label={`${nombre}: ${a.armado ? "armado" : "desarmado"}${sil ? ", avisos silenciados" : ""}. Armar y silenciar.`} title={`${a.armado ? "Armado" : "Desarmado"}${sil ? " · avisos silenciados" : ""} — clic para armar, desarmar o silenciar`}
                        className={cn("inline-flex items-center gap-1 px-2 border-l border-foreground/12 hover:bg-foreground/[0.1]", abierto === clave && "bg-foreground/10")}>
                        {a.armado ? <ShieldCheck size={14} className="text-[var(--bien-texto)]" /> : <ShieldOff size={14} className="text-[var(--aviso-texto)]" />}
                        {(sil || adentro > 0) && <BellOff size={13} className={sil ? "text-[var(--aviso-texto)]" : "text-muted-foreground"} />}
                    </button>
                </PopoverTrigger>
            </span>
        );
    };
    const pastillaEntera = (clave: string, nombre: string, color: string | null, a: Armado, sil: Silencio | null, adentro: number, pendientes: number, Icono: any) => (
        <PopoverTrigger asChild>
            <button type="button" aria-label={`${nombre}: ${a.armado ? "armado" : "desarmado"}${sil ? ", avisos silenciados" : ""}`}
                className={cn("shrink-0 inline-flex items-center gap-2 rounded-full border font-semibold whitespace-nowrap transition-colors active:scale-[0.98]", compacta ? "h-8 pl-1.5 pr-2.5 text-[12px]" : "h-11 pl-2.5 pr-3 text-[13.5px]",
                    abierto === clave ? "border-[var(--accion-en-oscuro)] bg-foreground/10" : "border-foreground/12 bg-foreground/[0.04] hover:bg-foreground/[0.08]",
                    !a.armado && "opacity-75")}>
                <span className="w-6 h-6 rounded-full grid place-items-center shrink-0" style={{ background: color ? `${color}33` : "rgba(255,255,255,.1)", color: color || "currentColor" }}><Icono size={13} /></span>
                <span className="max-w-[160px] truncate text-foreground">{nombre}</span>
                {a.armado ? <ShieldCheck size={15} className="text-[var(--bien-texto)] shrink-0" /> : <ShieldOff size={15} className="text-[var(--aviso-texto)] shrink-0" />}
                {(sil || adentro > 0) && <span className={cn("inline-flex items-center gap-0.5 shrink-0", sil ? "text-[var(--aviso-texto)]" : "text-muted-foreground")}><BellOff size={14} />{!sil && adentro > 0 ? <span className="text-[11px] tabular-nums">{adentro}</span> : null}</span>}
                {pendientes > 0 && <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[var(--mal)] text-white text-[12px] font-bold tabular-nums grid place-items-center shrink-0">{pendientes}</span>}
            </button>
        </PopoverTrigger>
    );
    const pastilla = alElegir ? partida : pastillaEntera;
    const cuerpo = (nombre: string, a: Armado, sil: Silencio | null, adentro: number, opciones: { cliente: string | null; propio: boolean; alcance: "todo" | "cliente"; id: string; notaArmado?: string }) => (
        <PopoverContent align="start" sideOffset={8} className="w-[360px] p-0 overflow-hidden">
            <div className="px-4 pt-3.5 pb-3 border-b border-border">
                <div className="text-[15px] font-bold truncate">{nombre}</div>
                <div className="mt-1.5 flex flex-col gap-1 text-[12.5px]">
                    <span className={cn("inline-flex items-center gap-1.5 font-semibold", a.armado ? "text-emerald-500" : "text-amber-500")}>
                        {a.armado ? <ShieldCheck size={14} /> : <ShieldOff size={14} />}{a.armado ? "Armado" : "Desarmado"}
                        <span className="font-normal text-muted-foreground">· {a.motivo}{a.hasta ? ` ${cuando(a.hasta)}` : ""}</span>
                    </span>
                    <span className={cn("inline-flex items-center gap-1.5 font-semibold", sil ? "text-amber-500" : "text-foreground")}>
                        {sil ? <BellOff size={14} /> : <Bell size={14} />}{sil ? "Avisos silenciados" : "Avisa"}
                        <span className="font-normal text-muted-foreground">{sil ? `· ${sil.hasta ? cuando(sil.hasta) : "hasta que los reactiven"}${sil.por ? ` · ${sil.por}` : ""}${sil.alcance === "todo" && opciones.alcance !== "todo" ? " · está silenciado TODO" : ""}` : adentro > 0 ? `· salvo ${adentro} ${adentro === 1 ? "cosa silenciada adentro" : "cosas silenciadas adentro"}` : "· WhatsApp y demás"}</span>
                    </span>
                </div>
            </div>
            {!puede ? (
                <p className="px-4 py-3 text-[12px] text-muted-foreground">Para cambiarlo hay que entrar al panel con el permiso «Armar y desarmar el sitio».</p>
            ) : (
                <div className="px-4 py-3 space-y-3">
                    <div>
                        <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground mb-1.5">Avisos</div>
                        {sil ? (
                            <button type="button" disabled={ocupado} onClick={() => reactivar(sil, nombre)}
                                className="w-full h-11 rounded-xl text-[13.5px] font-bold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-40 inline-flex items-center justify-center gap-2"><Bell size={15} /> {sil.alcance === "todo" && opciones.alcance !== "todo" ? "Reactivar todo" : "Volver a avisar"}</button>
                        ) : (
                            <div className="grid grid-cols-2 gap-2">
                                {PLAZOS.map((p) => (
                                    <button key={p.r} type="button" disabled={ocupado} onClick={() => silenciar(opciones.alcance, opciones.id, nombre, p.hasta())}
                                        className="h-11 rounded-xl text-[13px] font-semibold bg-muted/70 hover:bg-amber-500/15 hover:text-amber-500 disabled:opacity-40 inline-flex items-center justify-center gap-1.5"><BellOff size={13} /> {p.r}</button>
                                ))}
                            </div>
                        )}
                        <p className="text-[11px] text-muted-foreground mt-1.5">Silenciado, los eventos siguen saltando acá; lo que no sale es el aviso.</p>
                    </div>
                    <div>
                        <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground mb-1.5">Armado</div>
                        {opciones.cliente && !opciones.propio ? (
                            <p className="text-[12px] text-muted-foreground leading-snug">Sigue el horario general: se arma y desarma junto con los demás, desde «General». Para manejarlo aparte, dale un horario propio en Intrusión › Clientes.</p>
                        ) : (
                            <button type="button" disabled={ocupado} onClick={() => armar(opciones.cliente, a.armado ? "desarmar" : "armar", nombre)}
                                className={cn("w-full h-11 rounded-xl text-[13.5px] font-bold text-white disabled:opacity-40 inline-flex items-center justify-center gap-2", a.armado ? "bg-amber-500 hover:bg-amber-400" : "bg-emerald-600 hover:bg-emerald-500")}>
                                {a.armado ? <><ShieldOff size={15} /> Desarmar</> : <><ShieldCheck size={15} /> Armar</>}
                            </button>
                        )}
                        <p className="text-[11px] text-muted-foreground mt-1.5">{opciones.notaArmado ? `${opciones.notaArmado} ` : ""}Desarmado, los eventos se guardan pero no saltan ni avisan. A mano vale hasta el próximo cambio del horario.</p>
                    </div>
                </div>
            )}
        </PopoverContent>
    );

    // «Todos»: silenciar acá calla todo; armar/desarmar acá mueve el horario general, que NO alcanza a los que tienen el suyo.
    const propios = datos.sitios.filter((s) => s.propio).map((s) => s.nombre);
    const notaGeneral = propios.length ? `Esto no cambia a ${propios.join(", ")}: ${propios.length === 1 ? "tiene" : "tienen"} horario propio y se ${propios.length === 1 ? "maneja" : "manejan"} desde su pastilla.` : undefined;
    return (
        <div className="shrink-0 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] pb-0.5" role="group" aria-label="Sitios"
            // Con mouse: la rueda mueve la tira de costado (son más clientes de los que entran).
            onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
            <Popover open={abierto === "general"} onOpenChange={(a) => setAbierto(a ? "general" : null)}>
                {pastilla("general", "Todos", null, datos.general, datos.silencioTodo, 0, 0, Globe2)}
                {cuerpo("Todos los sitios", datos.general, datos.silencioTodo, 0, { cliente: null, propio: true, alcance: "todo", id: "todo", notaArmado: notaGeneral })}
            </Popover>
            <span className="w-px h-6 bg-foreground/12 shrink-0" />
            {datos.sitios.map((s) => (
                <Popover key={s.id} open={abierto === s.id} onOpenChange={(a) => setAbierto(a ? s.id : null)}>
                    {pastilla(s.id, s.nombre, s.color, s.armado, s.silencio, s.silenciosAdentro, s.pendientes, Building2)}
                    {cuerpo(s.nombre, s.armado, s.silencio, s.silenciosAdentro, { cliente: s.id, propio: s.propio, alcance: "cliente", id: s.id })}
                </Popover>
            ))}
        </div>
    );
}
