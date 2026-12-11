"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, BellOff, ShieldCheck, ShieldOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Girando } from "@/components/brand/CargaOmni";
import { useTiempoReal } from "@/lib/tiempo-real";
import type { Sitio } from "@/lib/sitios-intrusion";

const suave = { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const };
const cuando = (ms: number | null | undefined) => {
    if (!ms) return "";
    const d = new Date(ms), h = d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toDateString() === new Date().toDateString() ? `hasta las ${h}` : `hasta el ${d.toLocaleDateString("es-UY", { weekday: "short" })} ${h}`;
};
const json = { "content-type": "application/json" };

/**
 * La columna «Armado» de la tabla de clientes (11/12, Mauricio: «en cada fila un botón ícono para
 * armar o desarmar el cliente, y que no avise»). Dice cómo está y deja cambiarlo sin abrir nada:
 *
 *   escudo  → armar / desarmar a ESTE cliente. Si seguía al horario general pasa a manejarse aparte
 *             (el general y los demás no se tocan). Desarmar pide confirmación: desarmado, sus
 *             eventos se guardan pero no saltan ni avisan.
 *   campana → silenciar sus avisos 1 hora / volver a avisar. Silenciado se sigue viendo en la cola.
 *
 * `puede`: el rol tiene «Armar y desarmar el sitio»; sin él se ve el estado y nada más.
 */
export function ArmadoDeFila({ sitio, puede, alCambiar, confirmar }: {
    sitio: Sitio | undefined; puede: boolean; alCambiar: () => void;
    confirmar: (o: { titulo: string; descripcion: string; accion: string }) => Promise<boolean>;
}) {
    const [ocupado, setOcupado] = useState<null | "armado" | "aviso">(null);
    if (!sitio) return <span className="text-[12.5px] text-muted-foreground">No se sabe</span>;
    const a = sitio.armado, sil = sitio.silencio;

    const pedir = async (que: "armado" | "aviso", url: string, init: RequestInit, hecho: string) => {
        setOcupado(que);
        try {
            const j = await fetch(url, { ...init, headers: json }).then((r) => r.json());
            if (j?.ok) { toast.success(hecho); alCambiar(); } else toast.error(j?.error || "No se pudo cambiar");
        } catch { toast.error("No se pudo cambiar: sin respuesta del servidor"); }
        setOcupado(null);
    };
    const armar = async () => {
        const quiere = a.armado ? "desarmar" : "armar";
        if (quiere === "desarmar" && !(await confirmar({
            titulo: `Desarmar «${sitio.nombre}»`,
            descripcion: `Sus eventos se van a guardar con su foto, pero no van a saltar, no van a avisar y no quedan pendientes.${sitio.propio ? "" : " Deja de seguir el horario general y pasa a manejarse aparte."} Vale hasta que lo armes o hasta el próximo cambio de su horario.`,
            accion: "Desarmar",
        }))) return;
        await pedir("armado", `/api/intrusion/armado?cliente=${encodeURIComponent(sitio.id)}`, { method: "POST", body: JSON.stringify({ accion: quiere, separar: true }) }, `${sitio.nombre}: ${quiere === "armar" ? "armado" : "desarmado"}`);
    };
    const avisos = () => sil
        ? pedir("aviso", `/api/intrusion/silencios?alcance=${sil.alcance}&id=${encodeURIComponent(sil.id)}`, { method: "DELETE" }, sil.alcance === "todo" ? "Todos los avisos vuelven a llegar" : `${sitio.nombre} vuelve a avisar`)
        : pedir("aviso", "/api/intrusion/silencios", { method: "POST", body: JSON.stringify({ alcance: "cliente", id: sitio.id, hasta: Date.now() + 3_600_000 }) }, `${sitio.nombre}: avisos silenciados 1 h`);

    const boton = "grid h-8 w-8 place-items-center rounded-lg transition-[background-color,color,transform] duration-150 active:scale-95 disabled:opacity-40";
    return (
        <div className="flex items-center gap-2 min-w-0" onClick={(e) => e.stopPropagation()}>
            <div className="min-w-0 flex-1">
                <div className={cn("flex items-center gap-1.5 text-[13px] font-semibold", a.armado ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")}>
                    <span className={cn("h-1.5 w-1.5 rounded-full", a.armado ? "bg-emerald-500" : "bg-amber-500")} />{a.armado ? "Armado" : "Desarmado"}
                </div>
                <div className="truncate text-[11.5px] text-muted-foreground">
                    {sil ? `No avisa ${sil.hasta ? cuando(sil.hasta) : "hasta reactivarlo"}${sil.alcance === "todo" ? " (todo)" : ""}` : a.hasta ? cuando(a.hasta) : sitio.propio ? "Horario propio" : "Sigue al general"}
                </div>
            </div>
            {puede && (<>
                <button type="button" disabled={!!ocupado} onClick={armar} title={a.armado ? "Desarmar este cliente: sus eventos no saltan ni avisan" : "Armar este cliente"} aria-label={a.armado ? `Desarmar ${sitio.nombre}` : `Armar ${sitio.nombre}`}
                    className={cn(boton, a.armado ? "text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/12" : "bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25")}>
                    {ocupado === "armado" ? <Girando size={15} /> : a.armado ? <ShieldCheck size={16} /> : <ShieldOff size={16} />}
                </button>
                <button type="button" disabled={!!ocupado} onClick={avisos} title={sil ? "Volver a avisar" : "Silenciar sus avisos 1 hora (se sigue viendo en la cola)"} aria-label={sil ? `Reactivar los avisos de ${sitio.nombre}` : `Silenciar los avisos de ${sitio.nombre}`}
                    className={cn(boton, sil ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                    {ocupado === "aviso" ? <Girando size={15} /> : sil ? <BellOff size={16} /> : <Bell size={16} />}
                </button>
            </>)}
        </div>
    );
}

type Franja = [string, string];
type Cfg = { activo: boolean; desarmado: Record<string, Franja[]>; manual: { estado: string; hasta: number | null; por: string | null } | null };
type Estado = { armado: boolean; motivo: string; hasta: number | null; manual: boolean; horario: boolean };
const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/**
 * El armado de un cliente DENTRO de su ficha (11/12, Mauricio: «más sólido en criterio, sin ventanas
 * emergentes»). Antes era un botón que abría una ventana encima del cajón, con el armado y el horario
 * adentro. Ahora todo está a la vista, en el orden en que se decide:
 *
 *   1. ¿Sigue al horario general o se maneja aparte?
 *   2. Cómo está AHORA, y el botón para cambiarlo a mano.
 *   3. Su horario de trabajo (las horas en que queda desarmado solo), día por día.
 *
 * Lo que el rol no deja hacer se ve y no se puede tocar, con el porqué al lado.
 */
export function ArmadoEnFicha({ cliente }: { cliente: string }) {
    const ruta = `/api/intrusion/armado?cliente=${encodeURIComponent(cliente)}`;
    const [cfg, setCfg] = useState<Cfg | null>(null);
    const [estado, setEstado] = useState<Estado | null>(null);
    const [propio, setPropio] = useState<boolean | null>(null);
    const [borrador, setBorrador] = useState<Cfg | null>(null);
    const [puede, setPuede] = useState({ armar: false, horario: false });
    const [ocupado, setOcupado] = useState<string | null>(null);
    const [falla, setFalla] = useState(false);

    const traer = useCallback((pisar = false) => {
        fetch(ruta, { cache: "no-store" }).then((r) => r.json()).then((j) => {
            if (!j?.ok) { setFalla(true); return; }
            setFalla(false); setCfg(j.cfg); setEstado(j.estado); setPropio(!!j.propio); if (j.puede) setPuede(j.puede);
            setBorrador((b) => (pisar || !b ? j.cfg : b));
        }).catch(() => setFalla(true));
    }, [ruta]);
    useEffect(() => { traer(true); }, [traer]);
    useTiempoReal("intrusion_armado", () => traer());

    const mandar = async (que: string, cuerpo: unknown, hecho: string) => {
        setOcupado(que);
        try {
            const j = await fetch(ruta, { method: "POST", headers: json, body: JSON.stringify(cuerpo) }).then((r) => r.json());
            if (j?.ok) { toast.success(hecho); traer(true); } else toast.error(j?.error || "No se pudo guardar");
        } catch { toast.error("No se pudo guardar: sin respuesta del servidor"); }
        setOcupado(null);
    };

    if (falla && !estado) return <p className="text-[12.5px] text-muted-foreground">No se pudo leer el armado de este cliente.</p>;
    if (!estado || !cfg || !borrador || propio === null) return <div className="h-24 rounded-xl bg-muted/40 esqueleto-brillo relative overflow-hidden" aria-label="Leyendo el armado" />;

    const franja = (d: number): Franja | null => (borrador.desarmado[String(d)] || [])[0] || null;
    const poner = (d: number, f: Franja | null) => setBorrador({ ...borrador, desarmado: { ...borrador.desarmado, [String(d)]: f ? [f] : [] } });
    const cambio = JSON.stringify({ a: borrador.activo, d: borrador.desarmado }) !== JSON.stringify({ a: cfg.activo, d: cfg.desarmado });
    const modos: { v: boolean; r: string; ayuda: string }[] = [
        { v: false, r: "Sigue al general", ayuda: "Se arma y desarma junto con el sitio." },
        { v: true, r: "Se maneja aparte", ayuda: "Tiene su propio horario y su propio armado a mano." },
    ];

    return (
        <div className="space-y-4">
            {/* 1 · De quién es el horario */}
            <div>
                <div role="radiogroup" aria-label="De quién es el horario de este cliente" className={cn("grid grid-cols-2 gap-1 rounded-xl bg-muted/50 p-1", (!puede.horario || !!ocupado) && "pointer-events-none")}>
                    {modos.map((m) => {
                        const on = propio === m.v;
                        return (
                            <button key={m.r} type="button" role="radio" aria-checked={on} disabled={!puede.horario && !on}
                                onClick={() => { if (!on) void mandar("modo", { propio: m.v }, m.v ? "Este cliente ahora se maneja aparte" : "Este cliente vuelve a seguir al general"); }}
                                className={cn("relative rounded-lg px-3 py-2 text-left transition-colors", on ? "text-foreground" : "text-muted-foreground hover:text-foreground", !puede.horario && !on && "opacity-50")}>
                                {on && <motion.span layoutId={`armado-modo-${cliente}`} transition={suave} className="absolute inset-0 rounded-lg bg-background shadow-sm ring-1 ring-border" />}
                                <span className="relative block text-[13px] font-semibold">{m.r}</span>
                                <span className="relative block text-[11.5px] leading-snug text-muted-foreground">{m.ayuda}</span>
                            </button>
                        );
                    })}
                </div>
                {!puede.horario && <p className="mt-1.5 text-[11.5px] text-muted-foreground">Cambiarlo pide el permiso «Reglas de intrusión».</p>}
            </div>

            {/* 2 · Cómo está ahora */}
            <div className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-3">
                <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors duration-300", estado.armado ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/15 text-amber-600 dark:text-amber-400")}>
                    {estado.armado ? <ShieldCheck size={19} /> : <ShieldOff size={19} />}
                </span>
                <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-bold leading-tight">{estado.armado ? "Armado" : "Desarmado"}{estado.hasta ? <span className="font-medium text-muted-foreground"> · {cuando(estado.hasta)}</span> : null}</div>
                    <div className="text-[12px] leading-snug text-muted-foreground">{estado.armado ? "Sus eventos saltan en pantalla y avisan." : "Sus eventos se guardan con su foto, pero no saltan ni avisan."} {estado.motivo}.</div>
                </div>
                {propio && puede.armar && (
                    <Button type="button" size="sm" variant={estado.armado ? "outline" : "default"} disabled={!!ocupado}
                        onClick={() => mandar("armar", { accion: estado.armado ? "desarmar" : "armar" }, estado.armado ? "Cliente desarmado" : "Cliente armado")}>
                        {ocupado === "armar" ? <Girando size={14} /> : estado.armado ? <ShieldOff size={14} /> : <ShieldCheck size={14} />} {estado.armado ? "Desarmar" : "Armar"}
                    </Button>
                )}
            </div>
            {!propio && <p className="-mt-2 text-[11.5px] text-muted-foreground">Es el estado del sitio. Para armarlo o desarmarlo solo a él, elegí «Se maneja aparte».</p>}
            {propio && !puede.armar && <p className="-mt-2 text-[11.5px] text-muted-foreground">Armar y desarmar pide el permiso «Armar y desarmar el sitio».</p>}

            {/* 3 · Su horario de trabajo */}
            <AnimatePresence initial={false}>
                {propio && (
                    <motion.div key="horario" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={suave} className="overflow-hidden">
                        <div className="flex items-center justify-between gap-3">
                            <div>
                                <div className="text-[13px] font-semibold">Horario de trabajo</div>
                                <div className="text-[11.5px] text-muted-foreground">En estas horas queda desarmado solo; fuera de ellas, armado.</div>
                            </div>
                            <Switch checked={borrador.activo} disabled={!puede.horario} onCheckedChange={(v) => setBorrador({ ...borrador, activo: v })} aria-label="Usar un horario de trabajo" />
                        </div>
                        <div className={cn("mt-2.5 divide-y divide-border rounded-xl border border-border transition-opacity", (!borrador.activo || !puede.horario) && "opacity-50 pointer-events-none")}>
                            {DIAS.map((nombre, i) => {
                                const d = i + 1, f = franja(d);
                                return (
                                    <div key={d} className="flex h-11 items-center gap-3 px-3.5 text-[13px]">
                                        <Switch checked={!!f} onCheckedChange={(v) => poner(d, v ? ["08:00", "18:00"] : null)} aria-label={`${nombre}: hay horario de trabajo`} />
                                        <span className={cn("w-[84px] font-medium", !f && "text-muted-foreground")}>{nombre}</span>
                                        {f ? (
                                            <span className="ml-auto inline-flex items-center gap-2 tabular-nums">
                                                <input type="time" value={f[0]} onChange={(e) => poner(d, [e.target.value, f[1]])} aria-label={`${nombre}, desde`} className="h-8 rounded-lg border border-border bg-background px-2 text-[13px]" />
                                                <span className="text-muted-foreground">a</span>
                                                <input type="time" value={f[1]} onChange={(e) => poner(d, [f[0], e.target.value])} aria-label={`${nombre}, hasta`} className="h-8 rounded-lg border border-border bg-background px-2 text-[13px]" />
                                            </span>
                                        ) : <span className="ml-auto text-[12.5px] text-muted-foreground">Armado todo el día</span>}
                                    </div>
                                );
                            })}
                        </div>
                        <AnimatePresence initial={false}>
                            {cambio && puede.horario && (
                                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={suave} className="overflow-hidden">
                                    <div className="mt-3 flex items-center justify-end gap-2">
                                        <span className="mr-auto text-[12px] text-muted-foreground">El horario cambió y todavía no se guardó.</span>
                                        <Button type="button" size="sm" variant="ghost" disabled={!!ocupado} onClick={() => setBorrador(cfg)}>Descartar</Button>
                                        <Button type="button" size="sm" disabled={!!ocupado} onClick={() => mandar("horario", { activo: borrador.activo, desarmado: borrador.desarmado }, "Horario guardado")}>
                                            {ocupado === "horario" ? <Girando size={14} /> : null} Guardar horario
                                        </Button>
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
