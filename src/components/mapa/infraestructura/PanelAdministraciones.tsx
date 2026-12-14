"use client";
/**
 * El panel por administración del mapa (14/12). Reemplaza la referencia «Garitas por
 * administración» del 9/12 y la extiende a la infraestructura:
 *
 *  · Tocar una fila la RESALTA (las demás se apagan), como antes.
 *  · El ojo la MUESTRA u OCULTA: puntos, cámaras, cajas y tramos de esa administración juntos. Lo
 *    oculto se recuerda en este navegador (es una preferencia de vista, no un dato compartido).
 *  · La flecha abre su resumen: qué tiene y qué le falta. «Sin equipo en el sistema» resalta esas
 *    cámaras en el mapa, que es donde hay que ir a buscarlas.
 */
import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Download, Eye, EyeOff } from "lucide-react";
import { COLOR_SIN_ADMINISTRACION, type AdministracionDelMapa } from "@/lib/administracion-color";
import { metrosTramo } from "@/lib/infraestructura";
import type { Infra } from "./useInfraestructura";
import { trazoDe } from "./CapaRed";
import { cn } from "@/lib/utils";

export const CLAVE_OCULTAS = "omni.mapa.administracionesOcultas";
export function leerOcultas(): Set<string> {
    try { const j = JSON.parse(localStorage.getItem(CLAVE_OCULTAS) || "[]"); return new Set(Array.isArray(j) ? j.filter((x) => typeof x === "string") : []); } catch { return new Set(); }
}
export function guardarOcultas(s: Set<string>) {
    try { localStorage.setItem(CLAVE_OCULTAS, JSON.stringify([...s])); } catch { /* modo privado o sin lugar: queda sólo por esta visita */ }
}
/** La clave de una administración en el filtro: su id, o «sin». */
export const claveAdm = (id: string | null | undefined, admPorId: Record<string, unknown>) => (id && admPorId[id] ? id : "sin");

type Fila = {
    id: string; nombre: string; sigla: string; color: string; garitas: number;
    puntos: number; camaras: number; enlazadas: number; sinEquipo: string[]; cajas: number; fibra: number; ethernet: number;
};

const metros = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

export function PanelAdministraciones({
    administraciones, garitas, datos, ocultas, resaltada, alAlternar, alResaltar, alVerSinEquipo, pie,
}: {
    administraciones: AdministracionDelMapa[];
    /** Garitas por administración (clave = id o «sin»). */
    garitas: Record<string, number>;
    datos: Infra | null;
    ocultas: Set<string>;
    resaltada: string | null;
    alAlternar: (clave: string) => void;
    alResaltar: (clave: string | null) => void;
    alVerSinEquipo: (camaraIds: string[]) => void;
    /** Lo que va abajo del panel: la leyenda de la red, importar la planilla. */
    pie?: ReactNode;
}) {
    const [abierta, setAbierta] = useState<string | null>(null);
    const filas = useMemo<Fila[]>(() => {
        const admPorId = Object.fromEntries(administraciones.map((a) => [a.id, a]));
        const base: Fila[] = [...administraciones.map((a) => ({ id: a.id, nombre: a.nombre, sigla: a.sigla, color: a.color })),
            { id: "sin", nombre: "Sin administración", sigla: "", color: COLOR_SIN_ADMINISTRACION }]
            .map((a) => ({ ...a, garitas: garitas[a.id] || 0, puntos: 0, camaras: 0, enlazadas: 0, sinEquipo: [], cajas: 0, fibra: 0, ethernet: 0 }));
        const de = (id: string | null) => base.find((f) => f.id === claveAdm(id, admPorId))!;
        if (datos) {
            for (const p of datos.puntos) de(p.administracionId).puntos++;
            for (const c of datos.camaras) { const f = de(c.administracionId); f.camaras++; if (c.deviceId) f.enlazadas++; else f.sinEquipo.push(c.id); }
            for (const k of datos.red?.cajas || []) de(k.administracionId).cajas++;
            for (const e of datos.red?.enlaces || []) {
                const t = trazoDe(datos, e); if (!t) continue;
                const f = de(e.administracionId); if (e.tipo === "fibra") f.fibra += metrosTramo(t); else f.ethernet += metrosTramo(t);
            }
        }
        return base.filter((f) => f.garitas || f.puntos || f.camaras || f.cajas || f.id !== "sin");
    }, [administraciones, garitas, datos]);

    if (!filas.length) return null;
    const conRed = !!datos?.puede.red;

    return (
        <div className="absolute bottom-4 left-4 z-[500] w-[min(300px,calc(100vw-2rem))] max-h-[60vh] overflow-y-auto rounded-xl border border-border bg-card/95 p-2 text-xs backdrop-blur" role="group" aria-label="Por administración">
            <p className="px-1.5 pb-1 text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Por administración</p>
            {filas.map((f) => {
                const oculta = ocultas.has(f.id);
                const abiertaEsta = abierta === f.id;
                return (
                    <div key={f.id} className={cn("rounded-md", resaltada && resaltada !== f.id && "opacity-50")}>
                        <div className={cn("flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-accent", resaltada === f.id && "bg-accent")}>
                            <button type="button" aria-pressed={resaltada === f.id} onClick={() => alResaltar(resaltada === f.id ? null : f.id)}
                                className={cn("flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left", oculta && "opacity-50")}>
                                <span aria-hidden className="size-3.5 shrink-0 rounded-[4px] ring-1 ring-white/30" style={{ background: f.color }} />
                                <span className="min-w-0 flex-1 truncate font-semibold">{f.nombre}</span>
                                {f.sigla && <span className="shrink-0 text-[10.5px] text-muted-foreground tabular-nums">{f.sigla}</span>}
                                <span className="shrink-0 tabular-nums text-muted-foreground" title="Cámaras instaladas">{f.camaras || f.garitas}</span>
                            </button>
                            <button type="button" onClick={() => alAlternar(f.id)} aria-pressed={!oculta} aria-label={oculta ? `Mostrar ${f.nombre}` : `Ocultar ${f.nombre}`}
                                className="size-6 shrink-0 grid place-items-center rounded-md text-muted-foreground hover:text-foreground">
                                {oculta ? <EyeOff size={13} /> : <Eye size={13} />}
                            </button>
                            {datos && (
                                <button type="button" onClick={() => setAbierta(abiertaEsta ? null : f.id)} aria-expanded={abiertaEsta} aria-label={`Resumen de ${f.nombre}`}
                                    className="size-6 shrink-0 grid place-items-center rounded-md text-muted-foreground hover:text-foreground">
                                    <ChevronDown size={13} className={cn("transition-transform", abiertaEsta && "rotate-180")} />
                                </button>
                            )}
                        </div>
                        {abiertaEsta && (
                            <dl className="mx-1.5 mb-1.5 mt-0.5 grid grid-cols-2 gap-x-3 gap-y-1 rounded-md bg-muted/50 px-2.5 py-2 tabular-nums">
                                <dt className="text-muted-foreground">Garitas</dt><dd className="text-right font-semibold">{f.garitas}</dd>
                                <dt className="text-muted-foreground">Puntos</dt><dd className="text-right font-semibold">{f.puntos}</dd>
                                <dt className="text-muted-foreground">Cámaras</dt><dd className="text-right font-semibold">{f.camaras}</dd>
                                <dt className="text-muted-foreground">En el sistema</dt><dd className="text-right font-semibold">{f.enlazadas}</dd>
                                <dt className="text-muted-foreground">Sin equipo</dt>
                                <dd className="text-right">
                                    {f.sinEquipo.length
                                        ? <button type="button" onClick={() => alVerSinEquipo(f.sinEquipo)} className="font-semibold text-[var(--accion)] hover:underline">{f.sinEquipo.length} · ver</button>
                                        : <span className="font-semibold">0</span>}
                                </dd>
                                {conRed && (<>
                                    <dt className="text-muted-foreground">Cajas</dt><dd className="text-right font-semibold">{f.cajas}</dd>
                                    <dt className="text-muted-foreground">Fibra aprox.</dt><dd className="text-right font-semibold">{metros(f.fibra)}</dd>
                                    <dt className="text-muted-foreground">Ethernet aprox.</dt><dd className="text-right font-semibold">{metros(f.ethernet)}</dd>
                                    <dd className="col-span-2 pt-1">
                                        <a href={`/api/infraestructura/exportar?administracionId=${encodeURIComponent(f.id)}`} download
                                            className="inline-flex items-center gap-1.5 font-semibold text-[var(--accion)] hover:underline"><Download size={12} /> Exportar planilla</a>
                                    </dd>
                                </>)}
                            </dl>
                        )}
                    </div>
                );
            })}
            {pie && <div className="mt-1.5 border-t border-border px-1.5 pt-2">{pie}</div>}
        </div>
    );
}
