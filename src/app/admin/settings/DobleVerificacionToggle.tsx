"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { sileo as toast } from "sileo";
import { ShieldCheck, ArrowRight, Cpu, Timer, BellOff } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";

type Estado = {
    motor: { instalado: boolean; proveedor: string | null; placa: boolean | null };
    trabajador: { visto: string | null; vivo: boolean; errores: number; ultimoError: string | null };
    activa: boolean; andando: boolean; puedeCambiar: boolean;
    ultimas24h: { eventos: number; miradas: number; msMirar: number | null; msHastaVeredicto: number | null; avisosRetenidos: number };
    reglas: { total: number; confirmadas: number; retener: boolean };
};

const seg = (ms: number | null) => (ms == null ? "—" : ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1).replace(".", ",")} s`);

/**
 * La doble verificación de intrusión con dos interruptores (SST, 11/12): mirar cada evento con
 * OmniVision, y —aparte, porque cambia qué avisos salen— retener el aviso cuando en la foto no
 * hay ni persona ni vehículo. El estado que muestra es el medido (api/vision/doble-verificacion),
 * no el deseado: prendida sin motor se dice «prendida, pero no anda» y por qué.
 */
export default function DobleVerificacionToggle() {
    const [e, setE] = useState<Estado | null>(null);
    const [falla, setFalla] = useState<string | null>(null);
    const [guardando, setGuardando] = useState<"activa" | "retener" | null>(null);

    const cargar = async () => {
        try { setE((await axios.get("/api/vision/doble-verificacion")).data); setFalla(null); }
        catch (x: any) { setFalla(x?.response?.data?.error || "No se pudo consultar"); }
    };
    useEffect(() => { cargar(); const t = setInterval(cargar, 30_000); return () => clearInterval(t); }, []);

    const cambiar = async (que: "activa" | "retener", valor: boolean) => {
        setGuardando(que);
        try {
            setE((await axios.put("/api/vision/doble-verificacion", { [que]: valor })).data);
            toast.success({
                title: que === "activa" ? (valor ? "Doble verificación prendida" : "Doble verificación apagada") : (valor ? "Los avisos esperan la confirmación" : "Los avisos salen al instante"),
                description: que === "activa"
                    ? (valor ? "OmniVision mira la foto de cada evento de intrusión. Los avisos no cambian." : "Los eventos se reciben igual; nadie mira las fotos.")
                    : (valor ? "Si en la foto no hay persona ni vehículo, el aviso se retiene y queda anotado." : "Cada evento avisa como siempre."),
            });
        } catch (x: any) { toast.error({ title: x?.response?.data?.error || "No se pudo cambiar" }); }
        finally { setGuardando(null); }
    };

    const on = !!e?.activa;
    const porque = !e ? null
        : !e.motor.instalado ? "OmniVision no está instalado o no contesta en este servidor."
        : !e.trabajador.vivo ? "El proceso que le lleva las fotos a OmniVision (vision-worker) no está corriendo."
        : null;
    const interruptor = (prendido: boolean, que: "activa" | "retener", apagado = false) => (
        <button onClick={() => cambiar(que, !prendido)} disabled={!e || !e.puedeCambiar || guardando !== null || apagado} role="switch" aria-checked={prendido}
            title={e && !e.puedeCambiar ? "Hace falta el permiso Configurar OmniVision" : undefined}
            className={cn("relative w-12 h-7 rounded-full transition-colors shrink-0 disabled:opacity-50", prendido ? "bg-emerald-500" : "bg-muted")}>
            <span className={cn("absolute top-0.5 w-6 h-6 rounded-full bg-white shadow-md transition-all", prendido ? "left-[22px]" : "left-0.5", guardando === que && "animate-pulse")} />
        </button>
    );

    return (
        <div className={cn("rounded-2xl border p-5 space-y-4 transition-colors", on ? "border-teal-500/30 bg-teal-500/[0.05]" : "border-border bg-card")}>
            <div className="flex items-start gap-3">
                <div className={cn("p-2 rounded-xl border", on ? "bg-teal-500/10 border-teal-500/25" : "bg-muted border-border")}>
                    <ShieldCheck className={on ? "text-teal-500" : "text-muted-foreground"} size={18} />
                </div>
                <div className="flex-1">
                    <h3 className="font-semibold text-foreground">Doble verificación de intrusión</h3>
                    <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                        La cámara o el grabador avisan «alguien cruzó» y OmniVision mira la foto del evento: marca si hay una
                        persona o un vehículo, y si toca la línea o la zona. El evento se recibe y se muestra igual de rápido;
                        el veredicto llega un instante después y <b className="text-foreground">nunca descarta una alarma por su cuenta</b>.
                    </p>
                </div>
                {interruptor(on, "activa")}
            </div>

            {falla && <p className="text-xs text-red-500">{falla}</p>}
            {!e && !falla && <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> consultando…</p>}

            {e && on && porque && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 text-xs text-foreground">
                    <b>Prendida, pero no anda.</b> {porque}
                </div>
            )}

            {e && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {[
                        { ic: Cpu, t: "Con qué corre", d: !e.motor.instalado ? "Sin motor" : e.motor.placa === true ? "Placa de video (GPU)" : e.motor.placa === false ? "Procesador (sin placa): una foto por evento, sin análisis de video continuo" : "Motor instalado, todavía sin usar" },
                        { ic: Timer, t: "Cuánto tarda", d: e.ultimas24h.miradas ? `${seg(e.ultimas24h.msMirar)} en mirar un evento · ${seg(e.ultimas24h.msHastaVeredicto)} del evento al veredicto` : "Todavía no miró ningún evento" },
                        { ic: ShieldCheck, t: "Últimas 24 h", d: `${e.ultimas24h.miradas} de ${e.ultimas24h.eventos} eventos con el sitio armado, mirados${e.ultimas24h.avisosRetenidos ? ` · ${e.ultimas24h.avisosRetenidos} avisos retenidos` : ""}` },
                    ].map(({ ic: Ic, t, d }) => (
                        <div key={t} className="rounded-xl border border-border bg-background/40 p-3">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-foreground"><Ic size={13} className="text-muted-foreground" /> {t}</div>
                            <p className="text-[11.5px] text-muted-foreground mt-1 leading-relaxed">{d}</p>
                        </div>
                    ))}
                </div>
            )}

            {e && on && (
                <div className="flex items-start gap-3 rounded-xl border border-border bg-background/50 p-3">
                    <BellOff size={15} className="text-muted-foreground mt-0.5 shrink-0" />
                    <div className="flex-1">
                        <div className="text-sm font-semibold text-foreground">Retener el aviso si no se ve a nadie</div>
                        <p className="text-[11.5px] text-muted-foreground mt-0.5 leading-relaxed">
                            Los avisos de intrusión (WhatsApp y demás) esperan el veredicto, hasta 15 segundos. Si en la foto no hay
                            persona ni vehículo, el aviso no sale y queda anotado como retenido; el evento sigue en el monitor.
                            Si OmniVision no contesta a tiempo, el aviso sale igual.
                            {e.reglas.total === 0 ? " No hay reglas de aviso de intrusión prendidas." : ` Hoy: ${e.reglas.confirmadas} de ${e.reglas.total} reglas esperan la confirmación.`}
                        </p>
                    </div>
                    {interruptor(e.reglas.retener, "retener", e.reglas.total === 0 || !e.andando)}
                </div>
            )}

            {e && on && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>Por cámara se elige en su ficha (Dispositivos › la cámara › modo de intrusión). Sin elegir, se verifica.</span>
                    <a href="/admin/vision/verificacion" className="shrink-0 font-semibold text-foreground hover:underline flex items-center gap-1">
                        Ver qué vio en cada evento <ArrowRight size={12} />
                    </a>
                </div>
            )}
        </div>
    );
}
