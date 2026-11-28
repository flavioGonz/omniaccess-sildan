"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowRight, Check, Ghost, HelpCircle, ScanSearch, X } from "lucide-react";
import { sileo as toast } from "sileo";
import { correccionesSombra, veredictoSombra, type CuentasSombra, type FilaSombra, type Veredicto } from "@/app/actions/prefijos";
import { MOTIVO_DICE, parecidoEnPalabras, LECTURAS_CONOCIDA } from "@/lib/prefijos-observados";
import { posicionesDistintas } from "@/lib/chapas-parecidas";
import { PestaniasLpr } from "@/components/lpr/PestaniasLpr";
import { Filtros } from "@/components/ui/filtros";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Chip } from "@/components/ui/estados";
import { Pista } from "@/components/ui/pista";
import { Miniatura, Momento } from "@/components/ui/celdas";
import { getImagePath } from "@/lib/image-path";
import { conAncho } from "@/lib/ancho-foto";
import { fechaCorta } from "@/lib/fechas";
import { cn } from "@/lib/utils";

/**
 * Procesamiento LPR › Corrección en sombra (28/11, Nico: «intentar match con las lecturas con
 * posibles correcciones según los prefijos existentes»).
 *
 * Acá está lo que el sistema HABRÍA corregido si la corrección por prefijo estuviera prendida: una
 * lectura con un prefijo imposible, raro en este sitio o con formato extranjero, que se parece a UNA
 * matrícula conocida. No cambió ningún evento. La pantalla existe para una sola cosa: que alguien
 * mire la foto y diga si acertó. Cuando haya suficientes revisadas, los números de arriba dicen en
 * qué casos se puede prender y en cuáles no —la regla de la casa: medir antes de tocar un umbral—.
 *
 * La foto abre la ficha del evento, la misma del Monitor LPR.
 */
const FichaDeEvento = dynamic(() => import("@/components/eventos/FichaDeEvento").then((m) => m.FichaDeEvento), { ssr: false });

/** La chapa con las letras que cambian marcadas: es lo único que hay que mirar para comparar las dos. */
function ChapaMarcada({ p, distintas, fuerte }: { p: string; distintas: number[]; fuerte?: boolean }) {
    return (
        <span className={cn("inline-flex h-7 items-center rounded-[6px] border px-2 text-[13px] font-bold tracking-[0.12em] tabular-nums", fuerte ? "border-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_7%,transparent)]" : "border-border bg-muted")}>
            {[...p].map((c, i) => <span key={i} className={distintas.includes(i) ? (fuerte ? "text-[var(--accion)] underline decoration-2 underline-offset-[3px]" : "tono-aviso underline decoration-2 underline-offset-[3px]") : undefined}>{c}</span>)}
        </span>
    );
}

/** Un botón del veredicto. Afuera del componente que lo usa: creado adentro, React lo desmonta y lo vuelve a montar en cada render. */
function BotonVeredicto({ v, rotulo, icono: I, pleno, actual, ocupado, alElegir }: { v: Veredicto; rotulo: string; icono: typeof Check; pleno: string; actual: Veredicto | null; ocupado: boolean; alElegir: (v: Veredicto | null) => void }) {
    const activo = actual === v;
    return (
        <button type="button" disabled={ocupado} aria-pressed={activo} title={activo ? "Tocá de nuevo para dejarla sin revisar" : rotulo}
            onClick={(e) => { e.stopPropagation(); alElegir(activo ? null : v); }}
            className={cn("h-[28px] px-2.5 rounded-md text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors disabled:opacity-50", activo ? pleno : "text-muted-foreground hover:text-foreground")}>
            <I size={13} strokeWidth={2.4} />{rotulo}
        </button>
    );
}

/** Acertó / no acertó / no se sabe: un toque, y otro toque sobre el mismo lo deja sin revisar. */
function Veredictos({ f, alElegir, ocupado }: { f: FilaSombra; alElegir: (v: Veredicto | null) => void; ocupado: boolean }) {
    const comun = { actual: f.veredicto, ocupado, alElegir };
    return (
        <div className="inline-flex items-center h-[32px] rounded-lg bg-muted/60 p-0.5" role="group" aria-label="Qué dice la foto">
            <BotonVeredicto v="bien" rotulo="Acertó" icono={Check} pleno="pleno-bien" {...comun} />
            <BotonVeredicto v="mal" rotulo="No" icono={X} pleno="pleno-mal" {...comun} />
            <BotonVeredicto v="duda" rotulo="No se ve" icono={HelpCircle} pleno="bg-background text-foreground shadow-sm" {...comun} />
        </div>
    );
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : "—");

/** Un renglón de la medición: «Prefijo raro — 12 de 14 bien · 60 en total». */
function Renglon({ rotulo, bien, mal, total }: { rotulo: string; bien: number; mal: number; total: number }) {
    return (
        <div className="flex items-baseline justify-between gap-3 text-[12px]">
            <span className="text-muted-foreground">{rotulo}</span>
            <span className="tabular-nums"><b className={cn(bien + mal ? "" : "text-muted-foreground font-normal")}>{bien + mal ? `${bien} de ${bien + mal} bien` : "sin revisar"}</b><span className="text-muted-foreground"> · {total} en total</span></span>
        </div>
    );
}

/** Los números que deciden: de las revisadas, cuántas estaban bien, por motivo y por parecido. */
function Medicion({ c }: { c: CuentasSombra }) {
    const revisadas = c.bien + c.mal;
    return (
        <div className="grid gap-3 lg:grid-cols-[minmax(240px,1fr)_1fr_1fr]">
            <div className="rounded-[10px] border border-border bg-card px-4 py-3">
                <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Acierto</p>
                <p className="mt-1 text-[26px] font-bold leading-none tabular-nums">{pct(c.bien, revisadas)}</p>
                <p className="mt-1.5 text-[12px] text-muted-foreground leading-snug">{revisadas ? <>{c.bien} de {revisadas} revisadas estaban bien{c.duda ? ` · ${c.duda} donde la foto no alcanza` : ""}.</> : "Todavía no se revisó ninguna."} Quedan {c.pendientes} sin revisar de {c.total}{c.desde ? `, desde el ${fechaCorta(c.desde).replace(/\.$/, "")}` : ""}.</p>
            </div>
            <div className="rounded-[10px] border border-border bg-card px-4 py-3 space-y-1.5">
                <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Por qué saltó</p>
                {c.porMotivo.length ? c.porMotivo.map((m) => <Renglon key={m.clave} rotulo={MOTIVO_DICE[m.clave as keyof typeof MOTIVO_DICE]?.rotulo || m.clave} bien={m.bien} mal={m.mal} total={m.total} />) : <p className="text-[12px] text-muted-foreground">Nada todavía.</p>}
            </div>
            <div className="rounded-[10px] border border-border bg-card px-4 py-3 space-y-1.5">
                <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Qué tan parecidas</p>
                {c.porParecido.length ? c.porParecido.map((m) => <Renglon key={m.clave} rotulo={m.clave} bien={m.bien} mal={m.mal} total={m.total} />) : <p className="text-[12px] text-muted-foreground">Nada todavía.</p>}
            </div>
        </div>
    );
}

export default function CorreccionEnSombra() {
    const [d, setD] = useState<{ filas: FilaSombra[]; cuentas: CuentasSombra } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cargando, setCargando] = useState(true);
    const [ver, setVer] = useState("pendientes");
    const [motivo, setMotivo] = useState("todos");
    const [q, setQ] = useState("");
    const [evento, setEvento] = useState<string | null>(null);
    const [ocupado, setOcupado] = useState<string | null>(null);
    const traer = useCallback(() => {
        setCargando(true); setError(null);
        correccionesSombra({ veredicto: ver as "pendientes" | Veredicto | "todas", motivo: motivo === "todos" ? undefined : motivo })
            .then(setD).catch((e) => setError(e instanceof Error ? e.message : "No se pudieron traer las correcciones.")).finally(() => setCargando(false));
    }, [ver, motivo]);
    useEffect(traer, [traer]);

    /** El veredicto se ve al instante; si el servidor dice que no, vuelve atrás y lo dice. */
    const elegir = async (f: FilaSombra, v: Veredicto | null) => {
        const antes = d;
        setOcupado(f.id);
        setD((x) => (x ? { ...x, filas: x.filas.map((y) => (y.id === f.id ? { ...y, veredicto: v } : y)) } : x));
        try {
            const r = await veredictoSombra(f.id, v);
            if (!r.ok) { setD(antes); toast.error({ title: "No se anotó", description: r.error }); }
            else correccionesSombra({ veredicto: "todas" }).then((t) => setD((x) => (x ? { ...x, cuentas: t.cuentas } : x))).catch(() => { });
        } catch (e) { setD(antes); toast.error({ title: "No se anotó", description: e instanceof Error ? e.message : "No hubo respuesta del servidor." }); }
        finally { setOcupado(null); }
    };

    const filas = useMemo(() => {
        const t = q.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        return (d?.filas || []).filter((f) => !t || f.leida.includes(t) || f.sugerida.includes(t));
    }, [d, q]);

    const columnas = useMemo<ColumnaTabla<FilaSombra>[]>(() => [
        {
            clave: "foto", titulo: "Foto", ancho: 110, auxiliar: true,
            celda: (f) => <Miniatura src={conAncho(getImagePath(f.foto), 200)} alt={f.leida} ancho={92} alto={54} alAbrir={() => setEvento(f.eventoId)} />,
        },
        {
            clave: "cuando", titulo: "Cuándo", ancho: 170, ordenable: true, valor: (f) => f.cuando,
            celda: (f) => <div className="leading-tight"><Momento t={f.cuando} /><div className="truncate text-[11px] text-muted-foreground max-w-[150px]">{f.camara || "Cámara borrada"}</div></div>,
        },
        {
            clave: "chapas", titulo: "Se leyó → sería", ancho: 290, valor: (f) => `${f.leida} → ${f.sugerida}`,
            tituloAyuda: "La lectura y la matrícula conocida",
            ayuda: "A la izquierda lo que leyó el lector; a la derecha la matrícula conocida a la que se parece. Subrayadas, las letras que cambian: es lo que hay que buscar en la foto.",
            celda: (f) => { const dist = posicionesDistintas(f.leida, f.sugerida); return <span className="inline-flex items-center gap-2"><ChapaMarcada p={f.leida} distintas={dist} /><ArrowRight size={14} className="text-muted-foreground shrink-0" /><ChapaMarcada p={f.sugerida} distintas={dist} fuerte /></span>; },
        },
        {
            clave: "motivo", titulo: "Por qué saltó", ancho: 170, ordenable: true, valor: (f) => MOTIVO_DICE[f.motivo]?.rotulo || f.motivo,
            celda: (f) => { const m = MOTIVO_DICE[f.motivo]; return m ? <Pista titulo={m.rotulo} texto={m.explica} ancho={260}><span className="cursor-help"><Chip tono="aviso">{m.rotulo}</Chip></span></Pista> : <span className="text-[12px]">{f.motivo}</span>; },
        },
        {
            clave: "parecido", titulo: "Parecido", ancho: 190, ordenable: true, valor: (f) => f.costo,
            tituloAyuda: "Qué tan cerca están",
            ayuda: "Una confusión típica es lo que un lector confunde todo el tiempo (8 y B, 0 y O, 1 e I). Una letra cualquiera es más débil: las dos chapas sólo se parecen en que cambia una posición.",
            celda: (f) => <span className={cn("text-[12.5px]", f.costo <= 0.35 ? "font-semibold" : "text-muted-foreground")}>{parecidoEnPalabras(f.costo)}</span>,
        },
        {
            clave: "candidata", titulo: "La conocida es", ancho: 170, ordenable: true, valor: (f) => (f.padron ? "Del padrón" : `Leída ${f.lecturas} veces`),
            tituloAyuda: "De dónde sale la matrícula sugerida",
            ayuda: `Del padrón: es la matrícula de alguien del barrio. Leída N veces: no es de nadie del padrón, pero se la leyó ${LECTURAS_CONOCIDA} veces o más en noventa días.`,
            celda: (f) => (f.padron ? <Chip tono="info">Del padrón</Chip> : <span className="text-[12.5px] tabular-nums text-muted-foreground">Leída {f.lecturas} veces</span>),
        },
        {
            clave: "veredicto", titulo: "Qué dice la foto", ancho: 250, valor: (f) => (f.veredicto === "bien" ? "Acertó" : f.veredicto === "mal" ? "No acertó" : f.veredicto === "duda" ? "No se ve" : "Sin revisar"),
            celda: (f) => <Veredictos f={f} ocupado={ocupado === f.id} alElegir={(v) => elegir(f, v)} />,
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `elegir` cierra sobre `d`, que cambia con cada veredicto
    ], [ocupado, d]);

    const c = d?.cuentas;
    return (
        <div className="p-6 lg:p-8 space-y-4 max-w-[1500px] mx-auto">
            <div className="flex items-center gap-3 flex-wrap">
                <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-foreground text-background shrink-0"><Ghost size={18} strokeWidth={2.3} /></span>
                <div className="min-w-0 flex-1">
                    <h1 className="text-[17px] font-bold leading-tight">Corrección en sombra</h1>
                    <p className="text-[12px] text-muted-foreground leading-snug">Las lecturas que el sistema habría corregido por su prefijo. <b className="text-foreground">No cambió ningún evento</b>: mirá la foto y decí si acertó; con eso se decide si se prende.</p>
                </div>
                <PestaniasLpr actual="sombra" pendientes={c?.pendientes} />
            </div>

            {c && <Medicion c={c} />}

            <Tabla<FilaSombra> id="correccion-sombra" nombreArchivo="correccion-en-sombra" filas={filas} clave={(f) => f.id} columnas={columnas}
                cargando={cargando && !d} error={!d ? error : null} alReintentar={traer} filasFantasma={8} alto="calc(100vh - 400px)" seleccionCeldas={false}
                alClickFila={(f) => setEvento(f.eventoId)}
                barra={
                    <Filtros busqueda={q} alBuscar={setQ} placeholder="Buscar una chapa" anchoBusqueda={200}
                        grupos={[
                            {
                                clave: "ver", titulo: "Revisadas o no", valor: ver, alElegir: setVer,
                                opciones: [
                                    { valor: "pendientes", rotulo: "Sin revisar", cuenta: c?.pendientes },
                                    { valor: "bien", rotulo: "Acertó", cuenta: c?.bien, tono: "bien" },
                                    { valor: "mal", rotulo: "No acertó", cuenta: c?.mal, tono: "mal" },
                                    { valor: "duda", rotulo: "No se ve", cuenta: c?.duda },
                                    { valor: "todas", rotulo: "Todas", cuenta: c?.total },
                                ],
                            },
                            {
                                clave: "motivo", titulo: "Por qué saltó", valor: motivo, alElegir: setMotivo, oculto: (c?.porMotivo.length || 0) < 2,
                                opciones: [{ valor: "todos", rotulo: "Cualquier motivo" }, ...(c?.porMotivo || []).map((m) => ({ valor: m.clave, rotulo: MOTIVO_DICE[m.clave as keyof typeof MOTIVO_DICE]?.rotulo || m.clave, cuenta: m.total, titulo: MOTIVO_DICE[m.clave as keyof typeof MOTIVO_DICE]?.explica }))],
                            },
                        ]} />
                }
                vacio={ver === "pendientes" && c && c.total > 0
                    ? { icono: Check, titulo: "No queda ninguna sin revisar", ayuda: "Las nuevas aparecen solas: el sistema mira las lecturas cada cinco minutos." }
                    : { icono: ScanSearch, titulo: "Todavía no hay correcciones en sombra", ayuda: "Aparecen cuando una lectura tiene un prefijo imposible o raro y se parece a una sola matrícula conocida. El sistema mira las lecturas cada cinco minutos." }}
                pie={<span className="tabular-nums">{filas.length} {filas.length === 1 ? "corrección" : "correcciones"}{d && d.filas.length >= 300 ? " (las 300 más nuevas)" : ""}</span>} />

            {evento && <FichaDeEvento id={evento} alCerrar={() => setEvento(null)} />}
        </div>
    );
}
