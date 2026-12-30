"use client";

/**
 * La salud de un equipo en el tiempo: cómo está ahora, cuánto estuvo, y qué le pasó (15/12).
 *
 * Reemplaza a la ventana «Salud · Historial y alertas». Nico, mirándola: «reemplazá esto por un
 * drawer premium, con timeline estilizado de cada evento, gráficas mejor tratadas». Lo que tenía mal:
 *
 *  · Era una ventana centrada que tapaba la lista: para comparar dos cámaras había que cerrar, buscar
 *    la otra y abrir. Un cajón deja la lista a la vista (components/ui/cajon).
 *  · La latencia era una línea sin ejes ni lectura: no se podía saber cuánto ni cuándo. Las caídas
 *    eran bandas rojas sobre esa misma línea, y una caída de un minuto en una semana no ocupa ni un
 *    píxel: no se veía.
 *  · Las alertas eran una pila de cajas iguales, las últimas veinte de cuando fueran, con la fecha
 *    de apertura y la HORA de cierre sin su día. No se leía cuánto había durado cada una.
 *  · Todo lo que no contestaba era lo mismo. Ahora cada tramo dice si fue conexión, credenciales o
 *    estado (lib/salud-motivo; mismo día: «debemos identificar cuándo es error de conexión, estado,
 *    o error de credenciales»).
 *
 * Las cuentas (tramos, caídas, serie, línea de tiempo) están en lib/salud-historia, con sus pruebas.
 * Acá sólo se dibuja.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Activity, BellOff, CircleCheck, Clock, HardDrive, ImageOff, KeyRound, MemoryStick, RefreshCw, ScanEye, ScanLine, Timer, TriangleAlert, WifiOff } from "lucide-react";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { Button } from "@/components/ui/button";
import { ChipSalud } from "@/components/devices/ChipSalud";
import { cn } from "@/lib/utils";
import { diaSemana, fechaCorta, fechaHora, hace, hora, paraInput } from "@/lib/fechas";
import { diagnosticoDe, ROTULO_CLASE, type SaludDe } from "@/lib/salud-motivo";
import { caidasDe, duroLegible, lineaDeTiempo, resumenDe, serieDe, tramosDe, type AlertaSalud, type Hito, type Muestra, type Punto, type Tramo } from "@/lib/salud-historia";

const PERIODOS = [{ h: 6, rotulo: "6 h" }, { h: 24, rotulo: "24 h" }, { h: 72, rotulo: "3 días" }, { h: 168, rotulo: "7 días" }];
/** Las muestras más seguidas son una por minuto: mientras el cajón está abierto se vuelve a leer a ese ritmo. */
const REFRESCO_MS = 60_000;
/** Cuántos hitos se muestran de entrada. Un enlace que pierde paquetes deja decenas de caídas de un minuto. */
const HITOS_DE_ENTRADA = 30;

type Equipo = { id: string; name: string; deviceType: string; brand?: string | null; ip?: string | null };
/** `cadaMin` y `medicion`: con qué ritmo y cómo se midió a este equipo (lo dice el servidor; ver health-history). */
type Datos = { clave: string; desde: number; hasta: number; muestras: Muestra[]; alertas: AlertaSalud[]; cadaMin: number; medicion: "consulta" | "barrido" } | { clave: string; error: string };
type Lapso = { desde: number; hasta: number };

/* Qué se le mide a cada uno (30/12). A las lectoras y los grabadores, la consulta de salud de cada
   minuto, con su clave. Al resto —las cámaras de intrusión—, la pregunta del barrido cada 5 minutos,
   sin clave: dice si están en la red. Antes a esos no se les guardaba nada y el cajón traía sólo alertas. */
const QUE_MIDE_EL_BARRIDO = "Se le pregunta sin usuario ni clave si su web contesta: dice si el equipo está en la red, no si acepta la clave.";

// ── Cómo se pinta cada tramo. El rayado acompaña al color: «estado» y «credenciales» son los dos
//    ámbar, y sin el rayado no se distinguirían (ni en gris, ni para quien no separa rojo de ámbar).
const rayado = (color: string) => `repeating-linear-gradient(135deg, ${color} 0 3px, color-mix(in oklab, ${color} 35%, transparent) 3px 6px)`;
const PINTURA: Record<string, { fondo: string; rotulo: string }> = {
    bien: { fondo: "var(--bien)", rotulo: "En línea" },
    conexion: { fondo: "var(--mal)", rotulo: "Sin conexión" },
    credenciales: { fondo: "var(--aviso)", rotulo: "Rechaza la clave" },
    estado: { fondo: rayado("var(--aviso)"), rotulo: "Error del equipo" },
    mal: { fondo: rayado("var(--mal)"), rotulo: "Sin respuesta" },
    "sin-dato": { fondo: "color-mix(in oklab, var(--muted-foreground) 16%, transparent)", rotulo: "No se midió" },
};
const pinturaDe = (t: Tramo) => PINTURA[t.estado === "mal" ? t.clase || "mal" : t.estado];

const ICONO_HITO: Record<string, ComponentType<{ size?: number; className?: string }>> = {
    offline: WifiOff, conexion: WifiOff, "sin-respuesta": WifiOff, clave: KeyRound, credenciales: KeyRound, estado: TriangleAlert,
    disk: HardDrive, drift: Clock, vca: ScanLine, silencio: BellOff, lectura: ScanEye, imagen: ImageOff, mem: MemoryStick,
};
const NODO: Record<Hito["tono"], string> = { mal: "chip-mal", aviso: "chip-aviso", bien: "chip-bien", quieto: "chip-neutro" };

/** Un número «redondo» por encima de v, para que el eje termine en algo que se pueda leer (50, 200, 1.000). */
function techo(v: number): number {
    if (v <= 0) return 10;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 5, 10]) if (v <= m * p) return m * p;
    return 10 * p;
}

export function CajonSalud({ equipo, saludAhora, onCerrar }: { equipo: Equipo | null; /** Lo que acaba de contestar la consulta en vivo de la pantalla. */ saludAhora?: SaludDe; onCerrar: () => void }) {
    return (
        <Cajon open={!!equipo} onOpenChange={(v) => !v && onCerrar()}>
            {equipo && <Contenido key={equipo.id} equipo={equipo} saludAhora={saludAhora} />}
        </Cajon>
    );
}

function Contenido({ equipo, saludAhora }: { equipo: Equipo; saludAhora?: SaludDe }) {
    const [horas, setHoras] = useState(24);
    const [datos, setDatos] = useState<Datos | null>(null);
    const [vuelta, setVuelta] = useState(0);
    /** El momento bajo el mouse: lo comparten la franja y las gráficas, así se lee la misma hora en todas. */
    const [cursor, setCursor] = useState<number | null>(null);
    /** El hito sobre el que está el mouse en la línea de tiempo: se marca en la franja y en las gráficas. */
    const [resaltado, setResaltado] = useState<Lapso | null>(null);
    const [todos, setTodos] = useState(false);
    const clave = `${equipo.id}:${horas}`;

    useEffect(() => {
        let vivo = true;
        const leer = async () => {
            try {
                const r = await fetch(`/api/devices/health-history?deviceId=${encodeURIComponent(equipo.id)}&hours=${horas}`, { cache: "no-store" });
                const j = await r.json().catch(() => null);
                if (!vivo) return;
                if (!r.ok || !j?.ok) { setDatos({ clave, error: j?.error || `El servidor contestó ${r.status}.` }); return; }
                const hasta = Date.now();
                setDatos({ clave, desde: hasta - horas * 3_600_000, hasta, muestras: j.samples || [], alertas: j.alerts || [], cadaMin: Number(j.cadaMin) > 0 ? Number(j.cadaMin) : 1, medicion: j.medicion === "barrido" ? "barrido" : "consulta" });
            } catch {
                // Una pantalla vacía porque el servidor no contestó y una vacía porque no hay muestras son cosas distintas.
                if (vivo) setDatos((d) => (d && d.clave === clave && !("error" in d) ? d : { clave, error: "No se pudo leer el historial: el servidor no contestó." }));
            }
        };
        leer();
        const reloj = setInterval(leer, REFRESCO_MS);
        return () => { vivo = false; clearInterval(reloj); };
    }, [equipo.id, horas, clave, vuelta]);

    // Lo que está en pantalla es de OTRO período (o de otro equipo): se está cargando.
    const cargando = !datos || datos.clave !== clave;
    const listo = !cargando && datos && !("error" in datos) ? datos : null;
    const falla = !cargando && datos && "error" in datos ? datos.error : null;

    const cuentas = useMemo(() => {
        if (!listo) return null;
        const tramos = tramosDe(listo.muestras, listo.desde, listo.hasta, listo.cadaMin * 60_000);
        const caidas = caidasDe(tramos, listo.hasta);
        return {
            tramos, caidas, resumen: resumenDe(listo.muestras, tramos, listo.hasta),
            latencia: serieDe(listo.muestras, (m) => m.latencyMs, listo.desde, listo.hasta),
            memoria: listo.muestras.some((m) => m.memPct != null) ? serieDe(listo.muestras, (m) => m.memPct, listo.desde, listo.hasta) : null,
            hitos: lineaDeTiempo(listo.alertas, caidas, listo.hasta),
        };
    }, [listo]);

    /* Cómo está AHORA: manda la consulta en vivo de la pantalla; si no la hay, la última muestra guardada. */
    const ahora = useMemo(() => {
        if (saludAhora && (saludAhora.reachable != null || saludAhora.apagado)) return diagnosticoDe(saludAhora);
        const ult = listo?.muestras[listo.muestras.length - 1];
        return diagnosticoDe(ult ? { reachable: ult.reachable, motivo: ult.motivo, latencyMs: ult.latencyMs } : undefined);
    }, [saludAhora, listo]);
    const desdeCuando = useMemo(() => {
        const t = cuentas?.tramos[cuentas.tramos.length - 1];
        if (!t || !listo || t.estado === "sin-dato" || (t.estado === "bien") !== (ahora.estado === "bien")) return null;
        return Math.abs(t.desde - listo.desde) < 1000 ? `todo el período (${PERIODOS.find((p) => p.h === horas)?.rotulo})` : `desde ${hace(t.desde)}`;
    }, [cuentas, listo, ahora, horas]);

    return (
        <CajonContenido ancho="medio" titulo={equipo.name} descripcion={`Salud${equipo.ip ? ` · ${equipo.ip}` : ""}`}
            encabezado={
                <div className="flex items-center gap-1.5 px-6 py-3 border-b border-border">
                    {/* Píldoras: es una elección entre períodos, no una acción. */}
                    <div role="radiogroup" aria-label="Período" className="flex items-center gap-1">
                        {PERIODOS.map((p) => (
                            <button key={p.h} type="button" role="radio" aria-checked={horas === p.h} onClick={() => { setHoras(p.h); setTodos(false); }}
                                className={cn("h-7 px-3 rounded-full border text-[12px] font-semibold tabular-nums transition-colors",
                                    horas === p.h ? "border-[var(--accion)] text-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_10%,transparent)]" : "border-border text-muted-foreground hover:text-foreground")}>
                                {p.rotulo}
                            </button>
                        ))}
                    </div>
                    <span className="ml-auto text-[11.5px] text-muted-foreground tabular-nums">{listo ? `Leído ${hora(listo.hasta)}` : ""}</span>
                    <Button variant="ghost" size="icon-sm" aria-label="Volver a leer" title="Volver a leer" onClick={() => setVuelta((v) => v + 1)}><RefreshCw size={14} /></Button>
                </div>
            }>
            <div className="flex-1 overflow-y-auto">
                {/* ── AHORA ─────────────────────────────────────────────── */}
                <CajonSeccion titulo="Ahora" icono={Activity} compacta>
                    <div className="flex items-center gap-2.5 flex-wrap">
                        <ChipSalud diagnostico={ahora} largo className="h-7 px-2.5 text-[11px]" />
                        {desdeCuando && <span className="text-[13px] text-muted-foreground">{desdeCuando}</span>}
                    </div>
                    {ahora.estado === "falla" && (
                        <p className="text-[13px] leading-relaxed text-foreground/85 max-w-prose">
                            {ahora.clase && <strong className="font-semibold">{ROTULO_CLASE[ahora.clase]}. </strong>}
                            {ahora.detalle.replace(/^Error (de conexión|de credenciales|del equipo)\.\s*/, "")}
                        </p>
                    )}
                </CajonSeccion>

                {cargando ? <Esqueleto /> : falla ? (
                    <div className="px-6 py-10 text-center">
                        <p className="text-[13px] text-foreground">{falla}</p>
                        <Button className="mt-4" size="sm" onClick={() => { setDatos(null); setVuelta((v) => v + 1); }}><RefreshCw size={14} /> Reintentar</Button>
                    </div>
                ) : listo && cuentas && (
                    <>
                        {/* ── EL PERÍODO, EN NÚMEROS ───────────────────────── */}
                        <CajonSeccion titulo="En el período" compacta>
                            {listo.muestras.length === 0 ? (
                                <p className="text-[13px] text-muted-foreground max-w-prose">
                                    {listo.medicion === "consulta"
                                        ? "No hay ninguna muestra guardada en este período. Si el equipo es nuevo, la primera aparece en un minuto."
                                        : `No hay ninguna muestra guardada en este período. A este equipo se le guarda una cada ${listo.cadaMin} minutos desde el 30/12; si es nuevo, la primera aparece en la próxima vuelta.`}
                                </p>
                            ) : (
                                <>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                        <Cifra rotulo="Disponibilidad" valor={cuentas.resumen.disponibilidad != null ? `${String(cuentas.resumen.disponibilidad).replace(".", ",")} %` : "—"} nota="del tiempo medido"
                                            tono={cuentas.resumen.disponibilidad == null ? undefined : cuentas.resumen.disponibilidad >= 99 ? "bien" : cuentas.resumen.disponibilidad >= 90 ? "aviso" : "mal"} />
                                        <Cifra rotulo="Caídas" valor={String(cuentas.resumen.caidas)} nota={cuentas.resumen.caidaMasLarga ? `la más larga, ${duroLegible(cuentas.resumen.caidaMasLarga)}` : "ninguna"} />
                                        <Cifra rotulo="Latencia típica" valor={cuentas.resumen.latenciaMediana != null ? `${cuentas.resumen.latenciaMediana} ms` : "—"} nota={cuentas.resumen.latenciaP95 != null ? `casi siempre bajo ${cuentas.resumen.latenciaP95} ms` : "sin respuestas"} />
                                        <Cifra rotulo="Última muestra" valor={cuentas.resumen.ultima ? hace(cuentas.resumen.ultima).replace(/^hace /, "") : "—"} nota={`${cuentas.resumen.muestras.toLocaleString("es-UY")} muestras, ${listo.cadaMin === 1 ? "una por minuto" : `una cada ${listo.cadaMin} min`}`} />
                                    </div>

                                    <Franja tramos={cuentas.tramos} lapso={listo} horas={horas} cursor={cursor} alCursor={setCursor} resaltado={resaltado} />
                                    {listo.medicion === "barrido" && <p className="mt-2 text-[11.5px] text-muted-foreground max-w-prose">{QUE_MIDE_EL_BARRIDO}</p>}
                                </>
                            )}
                        </CajonSeccion>

                        {listo.muestras.length > 0 && (
                            <CajonSeccion titulo="Latencia" icono={Timer} compacta pista={listo.medicion === "barrido" ? "Cuánto tarda la web del equipo en contestar la pregunta del barrido, promediado por tramo. Donde no hay línea, no contestó: el fondo dice por qué." : "Cuánto tarda el equipo en contestar la consulta de salud, promediado por tramo. Donde no hay línea, no contestó: el fondo dice por qué."}>
                                <Grafica serie={cuentas.latencia} tramos={cuentas.tramos} lapso={listo} horas={horas} unidad="ms" cursor={cursor} alCursor={setCursor} resaltado={resaltado} />
                            </CajonSeccion>
                        )}
                        {cuentas.memoria && (
                            <CajonSeccion titulo="Memoria" icono={MemoryStick} compacta pista="Memoria en uso del grabador. Un NVR Hikvision usa casi toda como caché: un valor alto y parejo es normal; lo que importa es un salto.">
                                <Grafica serie={cuentas.memoria} tramos={cuentas.tramos} lapso={listo} horas={horas} unidad="%" tope={100} cursor={cursor} alCursor={setCursor} resaltado={resaltado} />
                            </CajonSeccion>
                        )}

                        {/* ── LÍNEA DE TIEMPO ───────────────────────────────── */}
                        <CajonSeccion titulo="Línea de tiempo" compacta
                            ayuda={cuentas.hitos.length ? "Cada alerta que se abrió y cada vez que dejó de contestar, de lo más nuevo a lo más viejo." : undefined}>
                            {cuentas.hitos.length === 0 ? (
                                <p className="flex items-center gap-2 text-[13px] tono-bien"><CircleCheck size={15} /> Sin alertas ni caídas en este período.</p>
                            ) : (
                                <>
                                    <LineaDeTiempo hitos={todos ? cuentas.hitos : cuentas.hitos.slice(0, HITOS_DE_ENTRADA)} alResaltar={setResaltado} lapso={listo} />
                                    {!todos && cuentas.hitos.length > HITOS_DE_ENTRADA && (
                                        <Button variant="ghost" size="sm" onClick={() => setTodos(true)}>Ver los {cuentas.hitos.length - HITOS_DE_ENTRADA} anteriores</Button>
                                    )}
                                </>
                            )}
                        </CajonSeccion>
                    </>
                )}
            </div>
        </CajonContenido>
    );
}

function Esqueleto() {
    return (
        <div className="px-6 py-5 space-y-4" aria-busy="true" aria-label="Leyendo el historial">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-[68px] rounded-[10px] bg-muted motion-safe:animate-pulse" />)}</div>
            <div className="h-7 rounded-md bg-muted motion-safe:animate-pulse" />
            <div className="h-[150px] rounded-[10px] bg-muted motion-safe:animate-pulse" />
            <div className="h-[120px] rounded-[10px] bg-muted motion-safe:animate-pulse" />
        </div>
    );
}

/** Un número del período. El valor va en tinta común; si lleva estado, lo dice un punto al lado, no el color del número. */
function Cifra({ rotulo, valor, nota, tono }: { rotulo: string; valor: string; nota?: string; tono?: "bien" | "aviso" | "mal" }) {
    return (
        <div className="rounded-[10px] border border-border bg-card px-3 py-2.5 min-w-0">
            <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{rotulo}</p>
            <p className="mt-1 flex items-center gap-1.5 text-[20px] font-bold leading-none tracking-[-0.01em] tabular-nums text-foreground">
                {tono && <span className="h-2 w-2 rounded-full shrink-0" style={{ background: `var(--${tono})` }} />}{valor}
            </p>
            {nota && <p className="mt-1.5 text-[11px] leading-tight text-muted-foreground truncate" title={nota}>{nota}</p>}
        </div>
    );
}

// ── Lo que comparten la franja y las gráficas: el mismo eje de tiempo, el mismo cursor ────────────

const CANALETA = "grid grid-cols-[38px_minmax(0,1fr)] gap-x-2";
const parte = (t: number, l: Lapso) => Math.min(1, Math.max(0, (t - l.desde) / (l.hasta - l.desde)));

function useCursor(lapso: Lapso, alCursor: (t: number | null) => void) {
    const ref = useRef<HTMLDivElement>(null);
    /** El mouse está en ESTA gráfica: la raya del momento se dibuja en todas, el cartel sólo acá. */
    const [dentro, setDentro] = useState(false);
    const mover = useCallback((e: React.PointerEvent) => {
        const r = ref.current?.getBoundingClientRect();
        if (!r || !r.width) return;
        alCursor(lapso.desde + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (lapso.hasta - lapso.desde));
    }, [lapso.desde, lapso.hasta, alCursor]);
    return { dentro, mouse: { ref, onPointerMove: mover, onPointerDown: mover, onPointerEnter: () => setDentro(true), onPointerLeave: () => { setDentro(false); alCursor(null); } } };
}

/** La raya vertical del momento bajo el mouse, y el recuadro del hito que se está mirando en la línea de tiempo. */
function Marcas({ lapso, cursor, resaltado }: { lapso: Lapso; cursor: number | null; resaltado: Lapso | null }) {
    return (
        <>
            {resaltado && resaltado.hasta > lapso.desde && (
                <span className="pointer-events-none absolute inset-y-[-3px] rounded-[3px] border border-foreground/70 bg-foreground/[0.06]"
                    style={{ left: `${parte(resaltado.desde, lapso) * 100}%`, width: `max(4px, ${(parte(resaltado.hasta, lapso) - parte(resaltado.desde, lapso)) * 100}%)` }} />
            )}
            {cursor != null && <span className="pointer-events-none absolute inset-y-0 w-px bg-foreground/55" style={{ left: `${parte(cursor, lapso) * 100}%` }} />}
        </>
    );
}

/** El cartel que acompaña al cursor. Pasada la mitad se abre hacia la izquierda, para no salirse del cajón. */
function Cartel({ lapso, cursor, arriba, children }: { lapso: Lapso; cursor: number; /** Por encima de la gráfica y no adentro: la franja es baja y el cartel la taparía. */ arriba?: boolean; children: ReactNode }) {
    const p = parte(cursor, lapso);
    return (
        <div className={cn("pointer-events-none absolute z-10 rounded-md", arriba ? "bottom-[calc(100%+6px)]" : "top-1", " border border-border bg-popover px-2 py-1.5 text-[11.5px] leading-snug text-popover-foreground whitespace-nowrap")}
            style={{ boxShadow: "var(--sombra-flotante, 0 8px 24px -8px rgb(0 0 0 / .35))", ...(p > 0.5 ? { right: `calc(${(1 - p) * 100}% + 8px)` } : { left: `calc(${p * 100}% + 8px)` }) }}>
            {children}
        </div>
    );
}

function EjeDelTiempo({ lapso, horas }: { lapso: Lapso; horas: number }) {
    const marcas = [0, 0.25, 0.5, 0.75, 1];
    return (
        <div className={CANALETA}>
            <span />
            <div className="relative h-4 mt-1 text-[10px] text-muted-foreground tabular-nums">
                {marcas.map((m) => {
                    const t = lapso.desde + m * (lapso.hasta - lapso.desde);
                    return <span key={m} className="absolute top-0 whitespace-nowrap" style={m === 0 ? { left: 0 } : m === 1 ? { right: 0 } : { left: `${m * 100}%`, transform: "translateX(-50%)" }}>
                        {m === 1 ? "ahora" : horas <= 24 ? hora(t) : fechaCorta(t)}
                    </span>;
                })}
            </div>
        </div>
    );
}

/**
 * La franja de disponibilidad: todo el período en una tira, tramo por tramo.
 * Cada tramo que no es «en línea» tiene un ancho mínimo: una caída de un minuto en una semana es
 * una diezmilésima de la tira, y lo que no se ve no existe.
 */
function Franja({ tramos, lapso, horas, cursor, alCursor, resaltado }: { tramos: Tramo[]; lapso: Lapso; horas: number; cursor: number | null; alCursor: (t: number | null) => void; resaltado: Lapso | null }) {
    const { mouse, dentro } = useCursor(lapso, alCursor);
    const bajo = dentro && cursor != null ? tramos.find((t) => cursor >= t.desde && cursor <= t.hasta) : null;
    const presentes = [...new Set(tramos.map((t) => (t.estado === "mal" ? t.clase || "mal" : t.estado)))];
    return (
        <div>
            <div className={CANALETA}>
                <span />
                <div {...mouse} className="relative h-7 touch-none cursor-crosshair" role="img"
                    aria-label={`Disponibilidad en el período: ${presentes.map((k) => PINTURA[k].rotulo.toLowerCase()).join(", ")}.`}>
                    <div className="absolute inset-0 overflow-hidden rounded-md bg-muted">
                        {/* Primero lo que está bien y lo que no se midió; encima, lo que falló, con su ancho mínimo. */}
                        {[...tramos].sort((a, b) => Number(a.estado === "mal") - Number(b.estado === "mal")).map((t) => (
                            <span key={`${t.desde}-${t.estado}`} className="absolute inset-y-0"
                                style={{ left: `${parte(t.desde, lapso) * 100}%`, width: `${(parte(t.hasta, lapso) - parte(t.desde, lapso)) * 100}%`, minWidth: t.estado === "mal" ? 3 : undefined, background: pinturaDe(t).fondo }} />
                        ))}
                    </div>
                    <Marcas lapso={lapso} cursor={cursor} resaltado={resaltado} />
                    {bajo && cursor != null && (
                        <Cartel lapso={lapso} cursor={cursor} arriba>
                            <p className="font-semibold">{pinturaDe(bajo).rotulo}</p>
                            <p className="text-muted-foreground tabular-nums">{fechaHora(bajo.desde)} → {Math.abs(bajo.hasta - lapso.hasta) < 1000 ? "ahora" : hora(bajo.hasta)} · {duroLegible(Math.max(1, Math.round((bajo.hasta - bajo.desde) / 60_000)))}</p>
                        </Cartel>
                    )}
                </div>
            </div>
            <EjeDelTiempo lapso={lapso} horas={horas} />
            <div className={cn(CANALETA, "mt-2")}>
                <span />
                <ul className="flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground">
                    {presentes.map((k) => <li key={k} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: PINTURA[k].fondo }} />{PINTURA[k].rotulo}</li>)}
                </ul>
            </div>
        </div>
    );
}

/**
 * Una medida en el tiempo. Una sola serie: no lleva leyenda (el título de la sección la nombra).
 * El eje arranca en cero y termina en un número redondo; la línea se corta donde no hubo dato, y
 * ahí el fondo toma el tono de por qué no lo hubo.
 */
function Grafica({ serie, tramos, lapso, horas, unidad, tope, cursor, alCursor, resaltado }: {
    serie: Punto[]; tramos: Tramo[]; lapso: Lapso; horas: number; unidad: string; /** El máximo del eje, si es fijo (100 para un porcentaje). */ tope?: number;
    cursor: number | null; alCursor: (t: number | null) => void; resaltado: Lapso | null;
}) {
    const { mouse, dentro } = useCursor(lapso, alCursor);
    const ALTO = 132, ANCHO = 1000;
    const valores = serie.map((p) => p.v).filter((v): v is number => v != null);
    const max = tope ?? techo(Math.max(1, ...valores));
    const x = (t: number) => parte(t, lapso) * ANCHO;
    const y = (v: number) => ALTO - (Math.min(v, max) / max) * ALTO;

    const { linea, area } = useMemo(() => {
        let linea = "", area = "";
        const medio = (ANCHO / serie.length) / 2;
        for (let i = 0; i < serie.length; i++) {
            if (serie[i].v == null) continue;
            let j = i; while (j + 1 < serie.length && serie[j + 1].v != null) j++;
            // Un dato suelto (sin vecinos) se dibuja del ancho de su casillero: un punto de un píxel no se ve.
            const pts = i === j ? [[x(serie[i].t) - medio, y(serie[i].v!)], [x(serie[i].t) + medio, y(serie[i].v!)]] : serie.slice(i, j + 1).map((p) => [x(p.t), y(p.v!)]);
            const d = pts.map(([px, py], k) => `${k ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
            linea += d + " ";
            area += `${d} L${pts[pts.length - 1][0].toFixed(1)},${ALTO} L${pts[0][0].toFixed(1)},${ALTO} Z `;
            i = j;
        }
        return { linea, area };
    }, [serie, lapso.desde, lapso.hasta, max]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!valores.length) return <p className="text-[13px] text-muted-foreground">Sin datos en este período: el equipo no contestó ninguna consulta.</p>;

    const i = cursor != null ? Math.min(serie.length - 1, Math.max(0, Math.floor(parte(cursor, lapso) * serie.length))) : -1;
    const punto = i >= 0 ? serie[i] : null;
    const tramo = cursor != null ? tramos.find((t) => cursor >= t.desde && cursor <= t.hasta) : null;
    const guias = [1, 0.5, 0];
    return (
        <div>
            <div className={CANALETA}>
                <div className="relative text-[10px] text-muted-foreground tabular-nums" style={{ height: ALTO }}>
                    {guias.map((g) => <span key={g} className="absolute right-0 leading-none" style={{ top: `${(1 - g) * 100}%`, transform: g === 1 ? "translateY(-1px)" : g === 0 ? "translateY(-100%)" : "translateY(-50%)" }}>{Math.round(max * g)}{g === 1 ? ` ${unidad}` : ""}</span>)}
                </div>
                <div {...mouse} className="relative touch-none cursor-crosshair" style={{ height: ALTO }} role="img"
                    aria-label={`${unidad === "ms" ? "Latencia" : "Memoria"} en el período: entre ${Math.min(...valores)} y ${Math.max(...valores)} ${unidad}.`}>
                    {/* Por qué no hubo dato, al fondo y muy suave: el mismo tono que en la franja. */}
                    {tramos.filter((t) => t.estado === "mal").map((t) => (
                        <span key={t.desde} className="absolute inset-y-0 opacity-[0.16]" style={{ left: `${parte(t.desde, lapso) * 100}%`, width: `${(parte(t.hasta, lapso) - parte(t.desde, lapso)) * 100}%`, minWidth: 2, background: `var(--${t.clase && t.clase !== "conexion" ? "aviso" : "mal"})` }} />
                    ))}
                    {guias.map((g) => <span key={g} className="absolute inset-x-0 h-px bg-border" style={{ top: g === 0 ? "calc(100% - 1px)" : `${(1 - g) * 100}%`, opacity: g === 0 ? 1 : 0.6 }} />)}
                    <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
                        <path d={area} fill="var(--info)" opacity={0.1} />
                        <path d={linea} fill="none" stroke="var(--info)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                    </svg>
                    <Marcas lapso={lapso} cursor={cursor} resaltado={resaltado} />
                    {punto?.v != null && <span className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background" style={{ left: `${parte(punto.t, lapso) * 100}%`, top: `${(y(punto.v) / ALTO) * 100}%`, background: "var(--info)" }} />}
                    {dentro && punto && cursor != null && (
                        <Cartel lapso={lapso} cursor={cursor}>
                            <p className="font-semibold tabular-nums">{punto.v != null ? `${punto.v} ${unidad}` : tramo ? pinturaDe(tramo).rotulo : "Sin dato"}</p>
                            <p className="text-muted-foreground tabular-nums">{fechaHora(punto.t)}</p>
                        </Cartel>
                    )}
                </div>
            </div>
            <EjeDelTiempo lapso={lapso} horas={horas} />
        </div>
    );
}

// ── La línea de tiempo ───────────────────────────────────────────────────────────────────────────

function LineaDeTiempo({ hitos, alResaltar, lapso }: { hitos: Hito[]; alResaltar: (l: Lapso | null) => void; lapso: Lapso }) {
    // «Hoy» es el día en que se leyó el historial (el final del período), no el reloj en cada dibujo.
    const hoy = paraInput(lapso.hasta), ayer = paraInput(lapso.hasta - 86_400_000);
    const dias: { dia: string; rotulo: string; hitos: Hito[] }[] = [];
    for (const h of hitos) {
        const dia = paraInput(h.desde);
        const ult = dias[dias.length - 1];
        if (ult && ult.dia === dia) ult.hitos.push(h);
        else dias.push({ dia, rotulo: dia === hoy ? "Hoy" : dia === ayer ? "Ayer" : diaSemana(h.desde), hitos: [h] });
    }
    return (
        <div className="space-y-5">
            {dias.map((d) => (
                <div key={d.dia}>
                    <p className="mb-2.5 text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{d.rotulo}</p>
                    <ol>
                        {d.hitos.map((h, i) => {
                            const Icono = ICONO_HITO[h.tipo] || TriangleAlert;
                            const otroDia = h.hasta != null && paraInput(h.hasta) !== d.dia;
                            return (
                                <li key={h.id} className="group relative pl-9 pb-4 last:pb-0"
                                    onPointerEnter={() => alResaltar({ desde: h.desde, hasta: h.hasta ?? lapso.hasta })} onPointerLeave={() => alResaltar(null)}>
                                    {/* El riel: une este hito con el siguiente del mismo día. */}
                                    {i < d.hitos.length - 1 && <span className="absolute left-[11px] top-[26px] bottom-0 w-px bg-border" aria-hidden />}
                                    <span className={cn("absolute left-0 top-0 grid h-[23px] w-[23px] place-items-center rounded-full border", NODO[h.tono])} aria-hidden><Icono size={11} /></span>
                                    <div className="flex items-baseline gap-x-2 gap-y-0.5 flex-wrap">
                                        <p className={cn("text-[13px] font-semibold", h.activa ? "text-foreground" : "text-foreground/80")}>{h.titulo}</p>
                                        {h.activa && <span className={cn("inline-flex h-[18px] items-center rounded-full px-1.5 text-[10px] font-bold", h.tono === "mal" ? "pleno-mal" : "pleno-aviso")}>Sigue {h.origen === "alerta" ? "abierta" : "así"}</span>}
                                        <span className="ml-auto text-[11.5px] font-semibold tabular-nums text-muted-foreground">{h.minutos != null ? (h.activa ? `hace ${duroLegible(h.minutos)}` : duroLegible(h.minutos)) : ""}</span>
                                    </div>
                                    <p className="text-[11.5px] tabular-nums text-muted-foreground">
                                        {hora(h.desde)} → {h.hasta == null ? "ahora" : otroDia ? fechaHora(h.hasta) : hora(h.hasta)}
                                        {h.origen === "muestras" && <span className="text-muted-foreground/70"> · visto en las muestras, sin alerta</span>}
                                    </p>
                                    {h.detalle && <p className="mt-1 text-[12px] leading-snug text-muted-foreground max-w-prose">{h.detalle}</p>}
                                </li>
                            );
                        })}
                    </ol>
                </div>
            ))}
        </div>
    );
}
