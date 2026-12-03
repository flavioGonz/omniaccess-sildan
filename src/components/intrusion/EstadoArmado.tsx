"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, ShieldOff, Clock, Save } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useTiempoReal } from "@/lib/tiempo-real";
import { toast } from "@/lib/avisos";

type Franja = [string, string];
type Cfg = { activo: boolean; desarmado: Record<string, Franja[]>; manual: { estado: string; hasta: number | null; por: string | null } | null };
type Estado = { armado: boolean; motivo: string; hasta: number | null; manual: boolean; horario: boolean };

const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const cuando = (ms: number | null) => {
    if (!ms) return "";
    const d = new Date(ms); const hoy = new Date();
    const h = d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toDateString() === hoy.toDateString() ? `hasta las ${h}` : `hasta el ${d.toLocaleDateString("es-UY", { weekday: "short" })} ${h}`;
};

/**
 * Armado del sitio (1/12, SST), en el encabezado de la bandeja. Desarmado, los eventos se guardan
 * pero no saltan ni avisan: es el horario en que hay gente trabajando. Se arma y desarma a mano
 * (vale hasta el próximo cambio del horario) y acá mismo se carga el horario de trabajo.
 */
/** `cliente`: el horario propio de ese cliente (Intrusión → Clientes) en vez del general. */
export function EstadoArmado({ cliente }: { cliente?: string } = {}) {
    const ruta = cliente ? `/api/intrusion/armado?cliente=${encodeURIComponent(cliente)}` : "/api/intrusion/armado";
    const [cfg, setCfg] = useState<Cfg | null>(null);
    const [estado, setEstado] = useState<Estado | null>(null);
    const [borrador, setBorrador] = useState<Cfg | null>(null);
    const [ocupado, setOcupado] = useState(false);
    // Lo que el rol de quien mira deja hacer (lo dice el servidor, que es quien lo va a exigir).
    const [puede, setPuede] = useState<{ armar: boolean; horario: boolean }>({ armar: false, horario: false });

    const traer = useCallback(() => {
        fetch(ruta, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (j?.ok) { setCfg(j.cfg); setEstado(j.estado); setBorrador((b) => b || j.cfg); if (j.puede) setPuede(j.puede); } }).catch(() => { });
    }, []);
    useEffect(() => { traer(); const iv = setInterval(traer, 60_000); return () => clearInterval(iv); }, [traer]);
    useTiempoReal("intrusion_armado", traer);

    const mandar = async (cuerpo: any, hecho: string) => {
        setOcupado(true);
        try {
            const j = await fetch(ruta, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) }).then((r) => r.json());
            if (j?.ok) { setCfg(j.cfg); setEstado(j.estado); setBorrador(j.cfg); toast.success(hecho); }
            else toast.error(j?.error || "No se pudo guardar");
        } catch { toast.error("No se pudo guardar"); }
        finally { setOcupado(false); }
    };

    if (!estado || !cfg || !borrador) return null;
    const franja = (d: number): Franja | null => (borrador.desarmado[String(d)] || [])[0] || null;
    const poner = (d: number, f: Franja | null) => setBorrador({ ...borrador, desarmado: { ...borrador.desarmado, [String(d)]: f ? [f] : [] } });
    const cambio = JSON.stringify({ a: borrador.activo, d: borrador.desarmado }) !== JSON.stringify({ a: cfg.activo, d: cfg.desarmado });

    return (
        <Popover>
            <PopoverTrigger asChild>
                <button type="button" title={estado.armado ? "Armado: los eventos saltan y avisan" : "Desarmado: los eventos se guardan pero no saltan ni avisan"}
                    className={cn("inline-flex items-center gap-1.5 h-[34px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap", estado.armado ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/15 text-amber-600 dark:text-amber-400")}>
                    {estado.armado ? <ShieldCheck size={14} /> : <ShieldOff size={14} />}
                    {estado.armado ? "Armado" : "Desarmado"}
                    {estado.hasta ? <span className="font-medium opacity-80">· {cuando(estado.hasta)}</span> : null}
                </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[340px] p-0 overflow-hidden">
                <div className="px-4 py-3 border-b border-border">
                    <div className="text-[13px] font-bold">{estado.armado ? "El sitio está armado" : "El sitio está desarmado"}</div>
                    <div className="text-[12px] text-muted-foreground leading-snug mt-0.5">
                        {estado.armado ? "Los eventos saltan en pantalla y avisan." : "Los eventos se guardan con su foto, pero no saltan, no avisan y no quedan pendientes."} {estado.motivo}{estado.hasta ? `, ${cuando(estado.hasta)}` : ""}.
                    </div>
                    {puede.armar && <div className="flex gap-2 mt-3">
                        <button type="button" disabled={ocupado || (estado.armado && !estado.manual && estado.horario)} onClick={() => mandar({ accion: "armar" }, "Sitio armado")}
                            className="flex-1 h-8 rounded-lg text-[12px] font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-40 inline-flex items-center justify-center gap-1.5"><ShieldCheck size={13} /> Armar ahora</button>
                        <button type="button" disabled={ocupado || (!estado.armado && !estado.manual)} onClick={() => mandar({ accion: "desarmar" }, "Sitio desarmado")}
                            className="flex-1 h-8 rounded-lg text-[12px] font-semibold bg-amber-500 text-white hover:bg-amber-400 disabled:opacity-40 inline-flex items-center justify-center gap-1.5"><ShieldOff size={13} /> Desarmar ahora</button>
                    </div>}
                    {puede.armar ? <p className="text-[11px] text-muted-foreground mt-2">A mano vale hasta el próximo cambio del horario. Sin horario, hasta que lo cambies.</p>
                        : <p className="text-[11px] text-muted-foreground mt-2">Tu rol no incluye «Armar y desarmar el sitio».</p>}
                </div>
                <div className="px-4 py-3">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <span className="text-[13px] font-bold inline-flex items-center gap-1.5"><Clock size={13} /> Horario de trabajo</span>
                        <input type="checkbox" checked={borrador.activo} disabled={!puede.horario} onChange={(e) => setBorrador({ ...borrador, activo: e.target.checked })} className="h-4 w-4 accent-emerald-600" />
                    </label>
                    <p className="text-[11px] text-muted-foreground mt-1 mb-2">En estas horas el sitio queda desarmado solo. Fuera de ellas, armado.</p>
                    <div className={cn("space-y-1", (!borrador.activo || !puede.horario) && "opacity-50 pointer-events-none")}>
                        {DIAS.map((nombre, i) => {
                            const d = i + 1; const f = franja(d);
                            return (
                                <div key={d} className="flex items-center gap-2 text-[12px]">
                                    <input type="checkbox" checked={!!f} onChange={(e) => poner(d, e.target.checked ? ["08:00", "18:00"] : null)} className="h-3.5 w-3.5 accent-emerald-600" aria-label={`${nombre}: hay horario de trabajo`} />
                                    <span className="w-[74px] font-medium">{nombre}</span>
                                    {f ? (<>
                                        <input type="time" value={f[0]} onChange={(e) => poner(d, [e.target.value, f[1]])} className="h-7 px-1.5 rounded-md bg-muted/60 border border-border text-[12px]" />
                                        <span className="text-muted-foreground">a</span>
                                        <input type="time" value={f[1]} onChange={(e) => poner(d, [f[0], e.target.value])} className="h-7 px-1.5 rounded-md bg-muted/60 border border-border text-[12px]" />
                                    </>) : <span className="text-muted-foreground">armado todo el día</span>}
                                </div>
                            );
                        })}
                    </div>
                    {!puede.horario && <p className="text-[11px] text-muted-foreground mt-2">Cambiar el horario pide el permiso «Reglas de intrusión».</p>}
                    <button type="button" style={!puede.horario ? { display: "none" } : undefined} disabled={!cambio || ocupado} onClick={() => mandar({ activo: borrador.activo, desarmado: borrador.desarmado }, "Horario guardado")}
                        className="mt-3 w-full h-8 rounded-lg text-[12px] font-semibold bg-foreground text-background disabled:opacity-40 inline-flex items-center justify-center gap-1.5"><Save size={13} /> Guardar horario</button>
                </div>
            </PopoverContent>
        </Popover>
    );
}
