"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleHelp, Globe2, Tags } from "lucide-react";
import { prefijosObservados } from "@/app/actions/prefijos";
import type { ObservadosGuardados } from "@/lib/prefijos-servidor";
import { LECTURAS_FIRME, PREFIJO_RARO, type EstadoPrefijo, type PrefijoObservado } from "@/lib/prefijos-observados";
import { DEPARTAMENTO } from "@/lib/categoria-chapa";
import { PestaniasLpr } from "@/components/lpr/PestaniasLpr";
import { Filtros } from "@/components/ui/filtros";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Chip } from "@/components/ui/estados";
import { Pista } from "@/components/ui/pista";
import { Nada } from "@/components/ui/celdas";
import { hace } from "@/lib/fechas";
import { cn } from "@/lib/utils";

/**
 * Procesamiento LPR › Prefijos (28/11, Nico: «tener todos los prefijos bien mapeados»).
 *
 * El mapa de prefijos (lib/categoria-chapa) está escrito a mano, y las fuentes no publican las series
 * particulares del interior ni hasta dónde llegó la de Montevideo. Esta tabla las cuenta sola: cada
 * prefijo de tres letras que llevan las chapas FIRMES —leídas tres veces o más en noventa días— y lo
 * que el mapa dice de él. Lo que importa mirar son los «nuevos»: prefijos con chapas firmes que el
 * mapa no tiene anotados. O la serie avanzó, o hay una localidad sin cargar, o es una mala lectura
 * que se repite; eso lo decide una persona, y después se anota en el mapa.
 */

const ESTADO: Record<EstadoPrefijo, { rotulo: string; tono: "neutro" | "info" | "aviso" | "quieto"; ayuda: string }> = {
    particular: { rotulo: "Particular", tono: "neutro", ayuda: "Una serie particular que el mapa ya tiene anotada." },
    categoria: { rotulo: "Categoría", tono: "info", ayuda: "Una categoría o una serie fija: taxi, oficial, diplomático, Ejército…" },
    nuevo: { rotulo: "Nuevo", tono: "aviso", ayuda: "Hay chapas firmes con este prefijo y el mapa no lo tiene anotado como serie particular. Puede ser que la serie avanzó, una localidad sin cargar, o una mala lectura que se repite." },
    "sin-departamento": { rotulo: "Sin departamento", tono: "quieto", ayuda: "Empieza con una letra que no es de ningún departamento. Leído varias veces igual: es un auto extranjero, o una chapa que la cámara siempre lee mal." },
};

export default function PrefijosLpr() {
    const [d, setD] = useState<ObservadosGuardados | null>(null);
    const [error, setError] = useState<string | null>(null);
    /** Sube para volver a traer (el botón de reintentar). */
    const [vuelta, setVuelta] = useState(0);
    const [q, setQ] = useState("");
    const [estado, setEstado] = useState("todos");
    const [dep, setDep] = useState("todos");
    useEffect(() => {
        let vivo = true;
        prefijosObservados().then((x) => { if (vivo) { setD(x); setError(null); } }).catch((e) => { if (vivo) setError(e instanceof Error ? e.message : "No se pudieron traer los prefijos."); });
        return () => { vivo = false; };
    }, [vuelta]);
    const traer = () => { setError(null); setVuelta((n) => n + 1); };

    const cuenta = useMemo(() => {
        const c: Record<string, number> = { todos: 0, particular: 0, categoria: 0, nuevo: 0, "sin-departamento": 0 };
        for (const p of d?.prefijos || []) { c.todos++; c[p.estado]++; }
        return c;
    }, [d]);
    /** Los departamentos que aparecen, con cuántos prefijos tienen: el filtro sólo ofrece los que hay. */
    const deps = useMemo(() => {
        const m = new Map<string, number>();
        for (const p of d?.prefijos || []) m.set(p.prefijo[0], (m.get(p.prefijo[0]) || 0) + 1);
        return [...m.entries()].filter(([l]) => DEPARTAMENTO[l]).sort((a, b) => b[1] - a[1]);
    }, [d]);
    const filas = useMemo(() => {
        const t = q.trim().toUpperCase().replace(/[^A-Z]/g, "");
        return (d?.prefijos || []).filter((p) => (estado === "todos" || p.estado === estado) && (dep === "todos" || p.prefijo[0] === dep) && (!t || p.prefijo.startsWith(t)));
    }, [d, q, estado, dep]);

    const columnas = useMemo<ColumnaTabla<PrefijoObservado>[]>(() => [
        {
            clave: "prefijo", titulo: "Prefijo", ancho: 120, ordenable: true, valor: (p) => p.prefijo,
            celda: (p) => <span className="inline-flex h-7 items-center rounded-[6px] border border-border bg-muted px-2.5 text-[13px] font-bold tracking-[0.14em] tabular-nums">{p.prefijo}</span>,
        },
        {
            clave: "dice", titulo: "Qué dice el mapa", ancho: 320, ordenable: true, valor: (p) => p.dice,
            tituloAyuda: "Lo que se le muestra al guardia",
            ayuda: "La frase que OmniAccess dice de una chapa con este prefijo cuando no es de nadie del padrón.",
            celda: (p) => <span className="text-[12.5px]">{p.dice}</span>,
        },
        {
            clave: "estado", titulo: "En el mapa", ancho: 150, ordenable: true, valor: (p) => ESTADO[p.estado].rotulo,
            celda: (p) => { const e = ESTADO[p.estado]; return <Pista titulo={e.rotulo} texto={e.ayuda} ancho={270}><span className="cursor-help"><Chip tono={e.tono} icono={p.estado === "nuevo" ? CircleHelp : p.estado === "sin-departamento" ? Globe2 : undefined}>{e.rotulo}</Chip></span></Pista>; },
        },
        {
            clave: "chapas", titulo: "Chapas firmes", alinear: "der", ancho: 120, ordenable: true, valor: (p) => p.chapas,
            tituloAyuda: `Leídas ${LECTURAS_FIRME} veces o más`,
            ayuda: "Cuántas chapas distintas con este prefijo se leyeron varias veces. Una sola lectura puede ser cualquier cosa; tres iguales, casi nunca.",
            celda: (p) => <span className="text-[13px] font-semibold tabular-nums">{p.chapas}</span>,
        },
        {
            clave: "serie", titulo: "En su serie", alinear: "der", ancho: 110, ordenable: true, valor: (p) => d?.dosLetras[p.prefijo.slice(0, 2)] || 0,
            tituloAyuda: "Chapas firmes con sus dos primeras letras",
            ayuda: `Una serie con menos de ${PREFIJO_RARO} chapas firmes es «rara» en este sitio: sus lecturas sueltas se revisan en Corrección en sombra.`,
            celda: (p) => { const n = d?.dosLetras[p.prefijo.slice(0, 2)] || 0; return <span className={cn("text-[12.5px] tabular-nums", n < PREFIJO_RARO ? "tono-aviso font-semibold" : "text-muted-foreground")}>{p.prefijo.slice(0, 2)} · {n}</span>; },
        },
        {
            clave: "motos", titulo: "Motos", alinear: "der", ancho: 80, ordenable: true, valor: (p) => p.motos,
            celda: (p) => (p.motos ? <span className="text-[12.5px] tabular-nums">{p.motos}</span> : <Nada />),
        },
        { clave: "lecturas", titulo: "Lecturas", alinear: "der", ancho: 100, ordenable: true, valor: (p) => p.lecturas, celda: (p) => <span className="text-[12.5px] tabular-nums text-muted-foreground">{p.lecturas.toLocaleString("es-UY")}</span> },
        { clave: "ultima", titulo: "Última vez", ancho: 130, ordenable: true, valor: (p) => p.ultima || "", celda: (p) => <span className="text-[12px] text-muted-foreground">{hace(p.ultima)}</span> },
    ], [d]);

    return (
        <div className="p-6 lg:p-8 space-y-4 max-w-[1500px] mx-auto">
            <div className="flex items-center gap-3 flex-wrap">
                <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-foreground text-background shrink-0"><Tags size={18} strokeWidth={2.3} /></span>
                <div className="min-w-0 flex-1">
                    <h1 className="text-[17px] font-bold leading-tight">Prefijos de matrícula</h1>
                    <p className="text-[12px] text-muted-foreground leading-snug">Los prefijos que llevan las chapas leídas {LECTURAS_FIRME} veces o más en los últimos {d?.dias ?? 90} días, y lo que el mapa dice de cada uno.
                        {d && <> {d.firmes.toLocaleString("es-UY")} chapas firmes; {d.unaSolaVez.toLocaleString("es-UY")} se leyeron una sola vez y no cuentan. Calculado {hace(d.calculadoAt)}.</>}</p>
                </div>
                <PestaniasLpr actual="prefijos" />
            </div>

            <Tabla<PrefijoObservado> id="prefijos-lpr" nombreArchivo="prefijos-de-matricula" filas={filas} clave={(p) => p.prefijo} columnas={columnas}
                cargando={!d && !error} error={!d ? error : null} alReintentar={traer} filasFantasma={10} alto="calc(100vh - 250px)"
                claseFila={(p) => (p.estado === "nuevo" ? "bg-[color-mix(in_oklab,var(--aviso)_5%,transparent)]" : undefined)}
                barra={
                    <Filtros busqueda={q} alBuscar={setQ} placeholder="Buscar un prefijo" anchoBusqueda={200}
                        grupos={[
                            {
                                clave: "estado", titulo: "Qué dice el mapa de cada prefijo", valor: estado, alElegir: setEstado,
                                opciones: [
                                    { valor: "todos", rotulo: "Todos", cuenta: cuenta.todos },
                                    { valor: "nuevo", rotulo: "Nuevos", cuenta: cuenta.nuevo, tono: "aviso", titulo: ESTADO.nuevo.ayuda },
                                    { valor: "particular", rotulo: "Particulares", cuenta: cuenta.particular },
                                    { valor: "categoria", rotulo: "Categorías", cuenta: cuenta.categoria },
                                    { valor: "sin-departamento", rotulo: "Sin departamento", cuenta: cuenta["sin-departamento"] },
                                ],
                            },
                            {
                                clave: "dep", titulo: "Departamento (la primera letra)", valor: dep, alElegir: setDep, oculto: deps.length < 2,
                                opciones: [{ valor: "todos", rotulo: "Todo el país" }, ...deps.slice(0, 6).map(([l, n]) => ({ valor: l, rotulo: DEPARTAMENTO[l], cuenta: n }))],
                            },
                        ]} />
                }
                vacio={{ icono: Tags, titulo: q.trim() ? `Ningún prefijo empieza con «${q.trim().toUpperCase()}»` : "Todavía no hay prefijos", ayuda: "Se arman solos con las lecturas: hacen falta chapas leídas tres veces o más. La cuenta se rehace cada cinco minutos." }}
                pie={<span className="tabular-nums">{filas.length} {filas.length === 1 ? "prefijo" : "prefijos"}{cuenta.nuevo > 0 && estado === "todos" ? ` · ${cuenta.nuevo} que el mapa no tiene anotados` : ""}</span>} />
        </div>
    );
}
