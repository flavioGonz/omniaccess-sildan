"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowRight, Check, Ghost, HelpCircle, ScanEye, ScanSearch, X } from "lucide-react";
import { sileo as toast } from "sileo";
import { correccionesSombra, veredictoSombra, type CuentasSombra, type FilaSombra, type Veredicto } from "@/app/actions/prefijos";
import { JUICIO_DICE, MOTIVO_DICE, margenDeAcierto, parecidoEnPalabras, LECTURAS_CONOCIDA } from "@/lib/prefijos-observados";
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
 * matrícula conocida. No cambió ningún evento. La pantalla existe para una sola cosa: saber si
 * acertó. Cuando haya suficientes revisadas, los números de arriba dicen en qué casos se puede
 * prender y en cuáles no —la regla de la casa: medir antes de tocar un umbral—.
 *
 * QUIÉN REVISA (30/11). Pensada para que una persona mirara cada foto, juntó 402 propuestas y cero
 * veredictos: nadie tiene tiempo para eso. Ahora el veredicto lo da primero OmniVision, que relee la
 * misma foto por su cuenta: si leyó la conocida, acertó; si leyó lo mismo que la cámara, no. A la
 * persona le quedan las que OmniVision no pudo decir, y puede corregirle cualquiera con un toque.
 * Los números dicen quién juzgó cada cosa: un acierto medido por un lector automático no vale lo
 * mismo que uno medido mirando la foto, y con pocos casos se muestra el margen, no sólo el por ciento.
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

/**
 * Lo que leyó OmniVision en la misma foto. Es el dato con el que se juzga, y por eso va a la vista:
 * cuando leyó una tercera matrícula, verla al lado de las otras dos le ahorra a la persona la mitad
 * del trabajo. La confianza va siempre: «leyó lo mismo» al 66 % no pesa lo que al 95 %.
 */
function LeyoOmni({ f }: { f: FilaSombra }) {
    const d = JUICIO_DICE[f.omni.juicio];
    const tono = f.omni.juicio === "leyo-la-sugerida" ? "tono-bien" : f.omni.juicio === "leyo-lo-mismo" ? "tono-mal" : "text-muted-foreground";
    return (
        <Pista titulo={d.rotulo} texto={d.explica} ancho={270}>
            <div className="cursor-help leading-tight">
                {f.omni.plate
                    ? <span className="text-[13px] font-bold tracking-[0.12em] tabular-nums">{f.omni.plate}</span>
                    : <span className="text-[12.5px] text-muted-foreground">{f.omni.juicio === "sin-relectura" ? "No la miró" : "No leyó matrícula"}</span>}
                {f.omni.plate && <div className={cn("text-[11px] font-semibold", tono)}>{d.rotulo}</div>}
                {f.omni.plate && f.omni.confianza !== null && <div className="text-[11px] tabular-nums text-muted-foreground">{f.omni.confianza} %{f.omni.segura ? "" : " · con dudas"}</div>}
            </div>
        </Pista>
    );
}

/** Acertó / no acertó / no se sabe: un toque, y otro toque sobre el mismo lo deja sin revisar. */
function Veredictos({ f, alElegir, ocupado }: { f: FilaSombra; alElegir: (v: Veredicto | null) => void; ocupado: boolean }) {
    const comun = { actual: f.veredicto, ocupado, alElegir };
    return (
        <div className="leading-tight">
            <div className="inline-flex items-center h-[32px] rounded-lg bg-muted/60 p-0.5" role="group" aria-label="Acertó la corrección">
                <BotonVeredicto v="bien" rotulo="Acertó" icono={Check} pleno="pleno-bien" {...comun} />
                <BotonVeredicto v="mal" rotulo="No" icono={X} pleno="pleno-mal" {...comun} />
                <BotonVeredicto v="duda" rotulo="No se ve" icono={HelpCircle} pleno="bg-background text-foreground" {...comun} />
            </div>
            {f.juez && (
                <p className="mt-1 text-[11px] text-muted-foreground truncate max-w-[230px]">
                    {f.juez === "omnivision" ? "Lo dijo OmniVision · tocá otro si no es así" : `Lo dijo ${f.revisadaPor || "una persona"}`}
                </p>
            )}
        </div>
    );
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : "—");

/** Un renglón de la medición: «Prefijo raro — 12 de 14 bien · 60 en total». */
function Renglon({ rotulo, bien, mal, total, vacio = "sin revisar" }: { rotulo: string; bien: number; mal: number; total?: number; vacio?: string }) {
    return (
        <div className="flex items-baseline justify-between gap-3 text-[12px]">
            <span className="text-muted-foreground">{rotulo}</span>
            <span className="tabular-nums"><b className={cn(bien + mal ? "" : "text-muted-foreground font-normal")}>{bien + mal ? `${bien} de ${bien + mal} bien` : vacio}</b>{total !== undefined && <span className="text-muted-foreground"> · {total} en total</span>}</span>
        </div>
    );
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Los números que deciden: de las revisadas, cuántas estaban bien, por motivo y por parecido. */
function Medicion({ c }: { c: CuentasSombra }) {
    const revisadas = c.bien + c.mal, margen = margenDeAcierto(c.bien, revisadas);
    const j = c.porJuez, s = c.sinJuicio;
    // Por qué quedan pendientes: sólo las partes que existen, para no leer «en 0 no leyó ninguna».
    const quedan = [s.otra ? `en ${s.otra} OmniVision leyó otra matrícula` : "", s.sinChapa ? `en ${s.sinChapa} no leyó ninguna` : "", s.sinRelectura ? `${plural(s.sinRelectura, "no la miró", "no las miró")}` : ""].filter(Boolean);
    return (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(260px,1.2fr)_1fr_1fr_1fr]">
            <div className="rounded-[10px] border border-border bg-card px-4 py-3">
                <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Acierto</p>
                <p className="mt-1 flex items-baseline gap-2">
                    <span className="text-[26px] font-bold leading-none tabular-nums">{pct(c.bien, revisadas)}</span>
                    {margen && (
                        <Pista titulo="El margen" ancho={280}
                            texto={`Con ${plural(revisadas, "revisada", "revisadas")}, el acierto de verdad puede estar en cualquier punto entre ${margen.desde} % y ${margen.hasta} %. Cuantas más se revisan, más se cierra. Para prender una corrección automática conviene que el piso —no el número grande— sea alto.`}>
                            <span className="cursor-help text-[12px] tabular-nums text-muted-foreground underline decoration-dotted underline-offset-2">entre {margen.desde} % y {margen.hasta} %</span>
                        </Pista>
                    )}
                </p>
                <p className="mt-1.5 text-[12px] text-muted-foreground leading-snug">{revisadas ? <>{c.bien} de {revisadas} revisadas estaban bien{c.duda ? ` · ${c.duda} donde la foto no alcanza` : ""}.</> : "Todavía no se revisó ninguna."} Quedan {c.pendientes} sin revisar de {c.total}{c.desde ? `, desde el ${fechaCorta(c.desde).replace(/\.$/, "")}` : ""}{c.pendientes && quedan.length ? `: ${quedan.join(", ")}` : ""}.</p>
            </div>
            <div className="rounded-[10px] border border-border bg-card px-4 py-3 space-y-1.5">
                <p className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground"><ScanEye size={11} strokeWidth={2.4} />Quién lo dijo</p>
                <Renglon rotulo="OmniVision, segura" bien={j.omniSegura.bien} mal={j.omniSegura.mal} vacio="ninguna" />
                <Renglon rotulo="OmniVision, con dudas" bien={j.omniDudas.bien} mal={j.omniDudas.mal} vacio="ninguna" />
                {j.omniSinDato.bien + j.omniSinDato.mal > 0 && <Renglon rotulo="OmniVision, sin el dato" bien={j.omniSinDato.bien} mal={j.omniSinDato.mal} />}
                <Renglon rotulo="Una persona" bien={j.persona.bien} mal={j.persona.mal} vacio="ninguna" />
                <p className="pt-0.5 text-[11.5px] text-muted-foreground leading-snug">
                    {c.acuerdo.comparadas
                        ? <>Donde opinaron los dos, la persona coincidió con OmniVision en <b className="text-foreground tabular-nums">{c.acuerdo.coinciden} de {c.acuerdo.comparadas}</b>.</>
                        : "Nadie controló todavía un veredicto de OmniVision: revisar unas pocas dice cuánto se le puede creer."}
                </p>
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
            clave: "omni", titulo: "OmniVision leyó", ancho: 190, ordenable: true, valor: (f) => `${JUICIO_DICE[f.omni.juicio].rotulo} ${f.omni.plate || ""}`.trim(),
            tituloAyuda: "El segundo lector",
            ayuda: "OmniVision relee la misma foto por su cuenta, sin saber qué leyó la cámara ni qué sugiere el prefijo. Si leyó la conocida, la corrección acertó; si leyó lo mismo que la cámara, no. Si leyó una tercera o no leyó nada, no alcanza: mirá la foto.",
            celda: (f) => <LeyoOmni f={f} />,
        },
        {
            clave: "veredicto", titulo: "Acertó", ancho: 250, tituloAyuda: "Si la corrección habría acertado", ayuda: "Lo marca OmniVision cuando puede, y debajo dice quién lo dijo. Un toque en otro botón lo corrige; lo que marca una persona no se vuelve a tocar solo.", valor: (f) => (f.veredicto === "bien" ? "Acertó" : f.veredicto === "mal" ? "No acertó" : f.veredicto === "duda" ? "No se ve" : "Sin revisar"),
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
                    <p className="text-[12px] text-muted-foreground leading-snug">Las lecturas que el sistema habría corregido por su prefijo. <b className="text-foreground">No cambió ningún evento</b>. OmniVision relee la foto y dice sola si acertó; a vos te quedan las que no pudo decir, y con eso se decide si se prende.</p>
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
                    ? { icono: Check, titulo: "No queda ninguna sin revisar", ayuda: "Las nuevas aparecen solas: el sistema mira las lecturas cada cinco minutos, y OmniVision les da el veredicto a las que puede." }
                    : { icono: ScanSearch, titulo: "Todavía no hay correcciones en sombra", ayuda: "Aparecen cuando una lectura tiene un prefijo imposible o raro y se parece a una sola matrícula conocida. El sistema mira las lecturas cada cinco minutos." }}
                pie={<span className="tabular-nums">{filas.length} {filas.length === 1 ? "corrección" : "correcciones"}{d && d.filas.length >= 300 ? " (las 300 más nuevas)" : ""}</span>} />

            {evento && <FichaDeEvento id={evento} alCerrar={() => setEvento(null)} />}
        </div>
    );
}
