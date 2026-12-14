"use client";
/**
 * Importar la planilla de relevamiento (14/12). Dos pasos, y el primero no guarda nada:
 * elegir el archivo → ver qué haría fila por fila → aplicar las filas sin problemas o cancelar.
 * Al aplicar, el servidor vuelve a planificar contra la base de ese momento.
 */
import { useRef, useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { Cajon, CajonContenido } from "@/components/ui/cajon";
import { Button } from "@/components/ui/button";
import type { PlanPlanilla } from "@/lib/infraestructura-planilla";
import { cn } from "@/lib/utils";

type Respuesta = ({ ok: true; aplicado: boolean } & PlanPlanilla) | { ok: false; error: string };

export function ImportarPlanilla({ abierto, alCerrar, alAplicado }: { abierto: boolean; alCerrar: () => void; alAplicado: () => void }) {
    const entrada = useRef<HTMLInputElement>(null);
    const [archivo, setArchivo] = useState<File | null>(null);
    const [res, setRes] = useState<Respuesta | null>(null);
    const [trabajando, setTrabajando] = useState(false);

    const enviar = async (f: File, aplicar: boolean) => {
        setTrabajando(true);
        try {
            const r = await fetch(`/api/infraestructura/importar?aplicar=${aplicar ? 1 : 0}`, { method: "POST", body: f, headers: { "Content-Type": "application/octet-stream" } });
            const j = await r.json().catch(() => null);
            setRes(j && typeof j.ok === "boolean" ? j : { ok: false, error: "El servidor no contestó bien." });
            if (aplicar && j?.ok) alAplicado();
        } catch {
            setRes({ ok: false, error: "Sin conexión con el servidor." });
        } finally { setTrabajando(false); }
    };
    const cerrar = () => { setArchivo(null); setRes(null); alCerrar(); };
    const plan = res && res.ok ? res : null;
    const aplicables = plan ? plan.resumen.aCrear + plan.resumen.aCambiar : 0;

    return (
        <Cajon open={abierto} onOpenChange={(v) => { if (!v) cerrar(); }}>
            {abierto && (
                <CajonContenido ancho="intermedio" titulo="Importar planilla de cámaras"
                    descripcion="Una fila por punto: cada cámara con su N° físico, y la etapa. Primero se ve qué haría; nada se guarda hasta aplicar."
                    pie={(
                        <div className="flex items-center justify-end gap-2 px-6 py-3">
                            <Button variant="ghost" onClick={cerrar}>{plan?.aplicado ? "Cerrar" : "Cancelar"}</Button>
                            {plan && !plan.aplicado && (
                                <Button disabled={!aplicables || trabajando || !archivo} onClick={() => archivo && enviar(archivo, true)}>
                                    Aplicar {aplicables} {aplicables === 1 ? "cambio" : "cambios"}{plan.resumen.conProblemas ? " (sin las filas con problemas)" : ""}
                                </Button>
                            )}
                        </div>
                    )}>
                    <div className="px-6 py-5 space-y-4 text-[13px]">
                        <input ref={entrada} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden"
                            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setArchivo(f); setRes(null); void enviar(f, false); } }} />
                        <button onClick={() => entrada.current?.click()} disabled={trabajando}
                            className="w-full rounded-[10px] border border-dashed border-border px-4 py-5 flex items-center gap-3 hover:bg-accent text-left">
                            {archivo ? <FileSpreadsheet size={20} className="text-[var(--accion)] shrink-0" /> : <Upload size={20} className="text-muted-foreground shrink-0" />}
                            <span className="min-w-0">
                                <span className="block font-semibold truncate">{archivo ? archivo.name : "Elegir el .xlsx"}</span>
                                <span className="block text-[12px] text-muted-foreground">{trabajando ? "Leyendo…" : archivo ? "Tocá para elegir otro" : "La planilla «San Nicolás — Puntos de cámara»"}</span>
                            </span>
                        </button>

                        {res && !res.ok && <p className="tono-mal text-[12.5px]">{res.error}</p>}
                        {plan && (<>
                            <p className={cn("text-[12.5px]", plan.aplicado ? "tono-bien font-semibold" : "text-muted-foreground")}>
                                {plan.aplicado ? "Aplicado. " : ""}{plan.resumen.aCrear} {plan.resumen.aCrear === 1 ? "cámara nueva" : "cámaras nuevas"} · {plan.resumen.aCambiar} {plan.resumen.aCambiar === 1 ? "cambio" : "cambios"} · {plan.resumen.sinCambios} sin cambios · {plan.resumen.conProblemas} con problemas
                            </p>
                            <ul className="space-y-1.5">
                                {plan.filas.filter((f) => f.problemas.length || f.cambios.length).map((f) => (
                                    <li key={f.fila} className={cn("rounded-[10px] border px-3 py-2", f.problemas.length ? "border-[var(--mal)]/40" : "border-border bg-card")}>
                                        <div className="flex items-baseline gap-2">
                                            <span className="font-bold tabular-nums">{f.n != null ? `#${f.n}` : "—"}</span>
                                            <span className="text-[11px] text-muted-foreground tabular-nums">fila {f.fila}</span>
                                        </div>
                                        {f.problemas.map((p, i) => <p key={`p${i}`} className="tono-mal text-[12.5px]">{p}</p>)}
                                        {f.cambios.map((c, i) => <p key={`c${i}`} className="text-[12.5px]">{c}</p>)}
                                    </li>
                                ))}
                            </ul>
                        </>)}
                    </div>
                </CajonContenido>
            )}
        </Cajon>
    );
}
