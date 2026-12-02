"use client";

import { usePermisos } from "@/hooks/usePermisos";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CalendarDays, Car, EyeOff, Repeat, RotateCw, Search, Undo2, UserPlus } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Button } from "@/components/ui/button";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { ignorarFrecuente, leerFrecuentes, type Frecuente } from "@/app/actions/monitor-lpr";
import { fraseDeFrecuencia } from "@/lib/monitor-lpr";
import { getImagePath } from "@/lib/image-path";
import { conAncho } from "@/lib/ancho-foto";
import { hace } from "@/lib/monitor/cliente";

/**
 * Las que vienen seguido y no están registradas (30/11, claude/monitor-lpr-mejoras-propuesta).
 *
 * En el monitor cada una pasa como una fila más de «No registrada», y nadie junta que es la misma
 * chapa del lunes, el martes y el jueves. Acá están juntas, con cuántos días vino, para decidir de
 * una vez: registrarla (es de alguien del barrio, o un proveedor), mirarla, o decir que no es de acá.
 *
 * «No es de acá» sólo la saca de esta bandeja. No cambia ninguna decisión de acceso: la chapa sigue
 * siendo no registrada y se sigue viendo en el monitor y en el historial.
 */
type Datos = Extract<Awaited<ReturnType<typeof leerFrecuentes>>, { ok: true }>;
type Estado = { fase: "cargando" } | { fase: "error" } | { fase: "lista"; d: Datos };

function Foto({ f }: { f: Frecuente }) {
    const [sinRecorte, setSinRecorte] = useState(false);
    const recorte = !sinRecorte ? getImagePath(f.recorte) : null, captura = getImagePath(f.captura);
    return (
        <div className="relative w-[116px] aspect-video shrink-0 overflow-hidden rounded-[6px] bg-black/85">
            {recorte
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={recorte} alt="" loading="lazy" decoding="async" onError={() => setSinRecorte(true)} className="absolute inset-0 h-full w-full object-contain" />
                : captura
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={conAncho(captura, 240) || captura} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                    : <span className="absolute inset-0 grid place-items-center text-white/40"><Car size={18} /></span>}
        </div>
    );
}

export function FrecuentesSinRegistrar({ abierto, alCerrar, deviceIds, alRegistrar, alInvestigar, alCambiar }: {
    abierto: boolean; alCerrar: () => void;
    /** El área elegida en el monitor (null: todas las cámaras). */
    deviceIds: string[] | null;
    alRegistrar: (plate: string) => void;
    alInvestigar: (plate: string) => void;
    /** Cambió cuántas hay (se ignoró o se volvió a mostrar una): el monitor actualiza su número. */
    alCambiar: (total: number) => void;
}) {
    const [e, setE] = useState<Estado>({ fase: "cargando" });
    const [ocupada, setOcupada] = useState<string | null>(null);
    /* Roles (2/12). Ver la bandeja lo puede quien ve LPR. Registrar una matrícula lo acepta el servidor
       a quien opera el LPR o edita vehículos o personas; marcar «no es de acá» cambia lo que ven todos,
       y es de quien opera. A quien no puede, el botón no se le ofrece. */
    const permisos = usePermisos();
    const puedeOperar = permisos.tiene("lpr.operar");
    const puedeRegistrar = permisos.tiene("lpr.operar", "vehiculos.editar", "usuarios.editar");
    const [falla, setFalla] = useState("");
    const clave = deviceIds ? deviceIds.join(",") : "";

    const cargar = useCallback(async () => {
        const r = await leerFrecuentes({ deviceIds: clave ? clave.split(",") : null }).catch(() => null);
        if (r?.ok) { setE({ fase: "lista", d: r }); alCambiar(r.total); } else setE({ fase: "error" });
    }, [clave, alCambiar]);
    useEffect(() => {
        if (!abierto) return;
        const t = setTimeout(() => { setE({ fase: "cargando" }); setFalla(""); void cargar(); }, 0);
        return () => clearTimeout(t);
    }, [abierto, cargar]);

    const marcar = async (plate: string, ignorar: boolean) => {
        setOcupada(plate); setFalla("");
        const r = await ignorarFrecuente(plate, ignorar).catch(() => null);
        if (!r?.ok) setFalla((r && "error" in r && r.error) || "No se pudo guardar."); else await cargar();
        setOcupada(null);
    };

    const d = e.fase === "lista" ? e.d : null;
    return (
        <Cajon open={abierto} onOpenChange={(v) => { if (!v) alCerrar(); }}>
            <CajonContenido ancho="intermedio" titulo="Vienen seguido y no están registradas"
                descripcion="Matrículas que no son de nadie del padrón y que se leyeron en varios días distintos de la última semana.">
                <CajonSeccion titulo="Qué hacer con cada una" icono={Repeat}
                    ayuda={<>Si es de alguien del barrio o de un proveedor, <b>registrala</b>: deja de pasar como desconocida. Si es alguien que pasa por la calle, <b>«No es de acá»</b> la saca de esta lista; no cambia ninguna decisión de acceso y se sigue viendo en el monitor y en el historial.</>}>
                    {permisos.listo && !puedeOperar && !puedeRegistrar && <p className="rounded-[10px] bg-muted/60 px-3 py-2.5 text-[12px] leading-snug text-muted-foreground"><b className="text-foreground">Sólo para mirar.</b> Tu rol puede ver esta bandeja e investigar cada matrícula; registrarlas o sacarlas de la lista lo hace quien opera el LPR.</p>}
                    {e.fase === "cargando" && <p className="flex items-center gap-2 py-6 text-[12.5px] text-muted-foreground"><Loader2 size={15} /> Buscando en la última semana…</p>}
                    {e.fase === "error" && (
                        <div className="flex items-center gap-3 rounded-[10px] border border-border p-3.5 text-[12.5px]">
                            <AlertTriangle size={16} className="tono-aviso shrink-0" />
                            <span className="flex-1">No se pudieron leer. El servidor no contestó.</span>
                            <Button size="sm" variant="outline" onClick={() => { setE({ fase: "cargando" }); void cargar(); }} className="gap-1.5"><RotateCw size={13} /> Reintentar</Button>
                        </div>
                    )}
                    {d && d.frecuentes.length === 0 && (
                        <p className="rounded-[10px] border border-dashed border-border px-4 py-6 text-center text-[12.5px] text-muted-foreground">
                            Ninguna matrícula sin registrar vino {d.minimo} días distintos o más en los últimos {d.ventana} días.
                        </p>
                    )}
                    {falla && <p className="tono-mal mb-2 text-[12px]">{falla}</p>}
                    {d && d.frecuentes.length > 0 && (
                        <>
                            <p className="mb-2 text-[11.5px] text-muted-foreground tabular-nums">
                                {d.total} en total{d.total > d.frecuentes.length ? `; van las ${d.frecuentes.length} que más días vinieron` : ""}. Primero las que más días vinieron.
                            </p>
                            <ul className="divide-y divide-border rounded-[10px] border border-border">
                                {d.frecuentes.map((f) => (
                                    <li key={f.plate} className="flex gap-3 px-3 py-3">
                                        <Foto f={f} />
                                        {/* El cajón es angosto: los datos arriba y las acciones abajo, no todo en un renglón. */}
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-baseline gap-x-2.5">
                                                <p className="text-[15px] font-bold tabular-nums tracking-[0.04em]">{f.plate}</p>
                                                <p className="inline-flex items-center gap-1 whitespace-nowrap text-[12px] font-semibold"><CalendarDays size={12} className="text-muted-foreground" /> {fraseDeFrecuencia(f.dias, d.ventana)}</p>
                                            </div>
                                            <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground tabular-nums">
                                                {f.lecturas} lectura{f.lecturas === 1 ? "" : "s"} · última {hace(f.ultima)}{f.camara ? ` · ${f.camara}` : ""}{[f.color, f.tipo].filter(Boolean).length ? ` · ${[f.color, f.tipo].filter(Boolean).join(" · ")}` : ""}
                                            </p>
                                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                                {puedeRegistrar && <Button size="sm" onClick={() => alRegistrar(f.plate)} className="h-8 gap-1.5 text-[12px]"><UserPlus size={13} /> Registrar</Button>}
                                                {puedeOperar && <Button size="sm" variant="outline" onClick={() => marcar(f.plate, true)} disabled={ocupada === f.plate} title="No es del barrio: sacarla de esta lista" className="h-8 gap-1.5 text-[12px]">
                                                    {ocupada === f.plate ? <Loader2 size={13} /> : <EyeOff size={13} />} No es de acá
                                                </Button>}
                                                <Button size="sm" variant="ghost" onClick={() => alInvestigar(f.plate)} title="Ver todo lo que se sabe de esta matrícula" className="h-8 gap-1.5 text-[12px] text-muted-foreground"><Search size={13} /> Investigar</Button>
                                            </div>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </CajonSeccion>
                {d && d.ignoradas.length > 0 && (
                    <CajonSeccion titulo="Marcadas «no es de acá»" icono={EyeOff} plegable resumen={`${d.ignoradas.length} que siguen viniendo`}
                        ayuda="Las que sacaste de la lista y siguieron viniendo esta semana. Si alguna resultó ser de alguien, volvé a mostrarla.">
                        <ul className="divide-y divide-border rounded-[10px] border border-border">
                            {d.ignoradas.map((f) => (
                                <li key={f.plate} className="flex items-center gap-3 px-3 py-2">
                                    <span className="text-[13px] font-bold tabular-nums tracking-[0.04em]">{f.plate}</span>
                                    <span className="flex-1 text-[11.5px] text-muted-foreground">{fraseDeFrecuencia(f.dias, d.ventana)}</span>
                                    {puedeOperar && <Button size="sm" variant="ghost" onClick={() => marcar(f.plate, false)} disabled={ocupada === f.plate} className="h-8 gap-1.5 text-[12px] text-muted-foreground">
                                        {ocupada === f.plate ? <Loader2 size={13} /> : <Undo2 size={13} />} Volver a mostrar
                                    </Button>}
                                </li>
                            ))}
                        </ul>
                    </CajonSeccion>
                )}
            </CajonContenido>
        </Cajon>
    );
}
