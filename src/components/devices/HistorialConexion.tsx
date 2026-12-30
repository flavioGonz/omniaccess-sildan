"use client";

import { useEffect, useState } from "react";
import { Activity, ArrowRight, Globe, Unplug } from "lucide-react";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { Cargando, Chip, ErrorEstado, Vacio } from "@/components/ui/estados";
import { Momento } from "@/components/ui/celdas";
import { duracion } from "@/lib/tablero-reglas";

/**
 * El historial de conexión de un equipo que llama al centro (29/12): cuánto estuvo afuera, cuándo y por qué.
 * Sale de lo que anotan los dos registros (lib-cortes.js). Lo que es anterior a «medido desde» no se sabe, y se dice.
 */
type Corte = { id: string; inicio: string; fin: string | null; segundos: number | null; causa: string; rotulo: string; general: boolean; ipAntes: string | null; ipDespues: string | null };
type Datos = { equipo: { id: string; nombre: string }; desde: string; medidoDesde: string | null; resumen: { disponibilidad: number; cortes: number; peorSeg: number; abajoSeg: number; afueraDesde: string | null } | null; cortes: Corte[] };

/** «99,97 %»: con dos decimales, porque entre 99,9 y 99,99 hay diez veces más tiempo afuera. */
export const porciento = (d: number) => `${(d * 100).toLocaleString("es-UY", { minimumFractionDigits: d >= 0.9995 && d < 1 ? 2 : d === 1 ? 0 : 1, maximumFractionDigits: 2 })} %`;
const tonoDe = (d: number): "bien" | "aviso" | "mal" => (d >= 0.999 ? "bien" : d >= 0.99 ? "aviso" : "mal");

export function HistorialConexion({ deviceId, alCerrar }: { deviceId: string; alCerrar: () => void }) {
    const [datos, setDatos] = useState<Datos | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [vuelta, setVuelta] = useState(0);
    useEffect(() => {
        let vivo = true;
        fetch(`/api/dahua/registro/cortes?deviceId=${encodeURIComponent(deviceId)}&dias=30`, { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || `El servidor contestó ${r.status}`); return j; })
            .then((j) => { if (vivo) { setDatos(j); setError(null); } })
            .catch((e) => { if (vivo) setError(e?.message || "No se pudo traer el historial"); });
        return () => { vivo = false; };
    }, [deviceId, vuelta]);
    const r = datos?.resumen;
    return (
        <Cajon open onOpenChange={(o) => { if (!o) alCerrar(); }}>
            <CajonContenido ancho="medio" titulo={datos ? `Conexión de ${datos.equipo.nombre}` : "Historial de conexión"} descripcion="Cada vez que el equipo dejó de contestarle al centro, cuánto duró y por qué.">
                {error ? <ErrorEstado mensaje={error} alReintentar={() => { setError(null); setDatos(null); setVuelta((v) => v + 1); }} />
                    : !datos ? <div className="esqueleto-brillo relative min-h-[320px]"><Cargando texto="Trayendo el historial…" /></div>
                    : (
                        <div className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                            <CajonSeccion titulo="Últimos 30 días" icono={Activity} ayuda={datos.medidoDesde ? <>Medido desde <Momento t={datos.desde} />. De antes no hay registro.</> : "Todavía no hay desde cuándo medir."}>
                                {r ? (
                                    <div className="grid grid-cols-3 gap-3">
                                        <div className="rounded-[12px] border border-border px-3.5 py-3"><div className="text-[11px] text-muted-foreground">Disponibilidad</div><div className="mt-1 text-[22px] font-semibold tabular-nums leading-none">{porciento(r.disponibilidad)}</div><div className="mt-2"><Chip tono={r.afueraDesde ? "mal" : tonoDe(r.disponibilidad)}>{r.afueraDesde ? "Afuera ahora" : "Conectado"}</Chip></div></div>
                                        <div className="rounded-[12px] border border-border px-3.5 py-3"><div className="text-[11px] text-muted-foreground">Cortes</div><div className="mt-1 text-[22px] font-semibold tabular-nums leading-none">{r.cortes}</div><div className="mt-2 text-[11.5px] text-muted-foreground">{duracion(r.abajoSeg)} afuera en total</div></div>
                                        <div className="rounded-[12px] border border-border px-3.5 py-3"><div className="text-[11px] text-muted-foreground">El más largo</div><div className="mt-1 text-[22px] font-semibold tabular-nums leading-none">{r.cortes ? duracion(r.peorSeg) : "—"}</div>{r.afueraDesde && <div className="mt-2 text-[11.5px] text-muted-foreground">afuera desde <Momento t={r.afueraDesde} /></div>}</div>
                                    </div>
                                ) : <Vacio icono={Activity} titulo="Sin datos todavía" ayuda="El historial empieza a anotarse cuando arrancan los servicios de registro con esta versión." />}
                            </CajonSeccion>
                            <CajonSeccion titulo="Cortes" icono={Unplug}>
                                {!datos.cortes.length ? <Vacio icono={Unplug} titulo="Ningún corte anotado" ayuda={datos.medidoDesde ? "Desde que se mide, este equipo no dejó de contestar." : undefined} />
                                    : (
                                        <ul className="divide-y divide-border rounded-[12px] border border-border">
                                            {datos.cortes.map((c) => (
                                                <li key={c.id} className="flex items-start gap-3 px-3.5 py-2.5">
                                                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${!c.fin ? "bg-[var(--mal)]" : (c.segundos || 0) > 300 ? "bg-[var(--aviso)]" : "bg-muted-foreground/40"}`} />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                                                            <span className="font-semibold tabular-nums">{c.fin ? duracion(c.segundos) : "Sigue afuera"}</span>
                                                            <span className="text-muted-foreground">{c.general ? "Corte general: cayeron varios sitios a la vez" : c.rotulo}</span>
                                                            {c.general && <Chip tono="info" icono={Globe}>Centro</Chip>}
                                                        </div>
                                                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-muted-foreground tabular-nums">
                                                            <Momento t={c.inicio} />
                                                            {c.ipAntes && c.ipDespues && c.ipAntes !== c.ipDespues && <span className="inline-flex items-center gap-1">· {c.ipAntes} <ArrowRight size={11} /> {c.ipDespues}</span>}
                                                        </div>
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                <p className="mt-2.5 text-[11.5px] leading-snug text-muted-foreground">El inicio es el último contacto del equipo antes de caer: puede adelantarse hasta 20 segundos al corte real.</p>
                            </CajonSeccion>
                        </div>
                    )}
            </CajonContenido>
        </Cajon>
    );
}
