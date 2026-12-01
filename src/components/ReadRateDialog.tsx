"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { X, ScanLine, TrendingUp, AlertTriangle, RotateCw, RotateCcw, History, Waypoints, Download, ChevronDown, Sparkles, LogIn, LogOut, Moon, Sun, Lightbulb } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { MIN_POR_HORA, TASA_AVISO, TASA_BIEN, horaTxt, type Hora } from "@/lib/tasa-lectura";
import type { CamaraTasa, GrupoTasa, Tasas } from "@/lib/tasa-lectura-servidor";
import { fechaHora } from "@/lib/fechas";
import { useSessionRole } from "@/hooks/useSessionRole";

/**
 * Cuánto está leyendo el sistema, y dónde no (rehecho el 26/11).
 *
 * Nico: «cambiar lo de seguimiento por las cámaras LPR interiores —las que ve OmniVision y las ANPR
 * también—; este medidor debe ser más pro: exportar la tasa claramente para ver qué cámara está
 * capturando mal, sugerir correcciones, las horas de fallos más habituales».
 *
 * Dos pestañas porque son dos denominadores (no se suman en un promedio que no significaría nada):
 *  · Accesos — capturas del ANPR de las LPR de entrada y salida, y cuántas rescató OmniVision.
 *  · Interiores — lo que lee OmniVision y las LPR de sentido Interior con ANPR. En OmniVision el
 *    intento es la ráfaga que tenía una chapa nueva para leer (1/12): las que no tenían ninguna a la
 *    vista y las que sólo releyeron un estacionado se muestran en `RafagasDe` y no bajan la tasa.
 * Cada cámara se abre y muestra su tasa hora por hora, día contra noche, sus horas peores y qué
 * conviene corregir (lib/tasa-lectura). Todo sale también en Excel.
 *
 * REINICIAR (30/11). Nico: «debo poder resetear los datos visibles, esconderlos en la base, o poder
 * consultarlo; debe permitir resetear, para evaluar sobre los nuevos datos qué tan bien leen las
 * cámaras». Después de corregir un encuadre, la tasa de 7 días sigue arrastrando lo de antes. Se
 * puede reiniciar todas las cámaras o una sola: no se borra nada, se guarda desde cuándo contar.
 * «Ver lo anterior» vuelve a mostrar todo sin perder el reinicio, y «Quitar el reinicio» lo deshace.
 */
type Reinicios = { puede: boolean; ocupado: boolean; reiniciar: (deviceId?: string | null) => void; quitar: (deviceId?: string | null) => void };
const botonSuave = "inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border px-2.5 text-[11.5px] font-semibold text-foreground hover:bg-accent disabled:opacity-50";
const RANGOS = [{ d: 1, l: "Hoy" }, { d: 7, l: "7 días" }, { d: 30, l: "30 días" }];
type Pestana = "accesos" | "interiores";

const tonoTexto = (r: number | null) => (r == null ? "text-muted-foreground" : r >= TASA_BIEN ? "tono-bien" : r >= TASA_AVISO ? "tono-aviso" : "tono-mal");
const tonoBarra = (r: number | null) => (r == null ? "" : r >= TASA_BIEN ? "pleno-bien" : r >= TASA_AVISO ? "pleno-aviso" : "pleno-mal");
const p1 = (r: number | null | undefined) => (r == null ? "—" : `${r}%`);

function Cifra({ rotulo, valor, tono, ayuda }: { rotulo: string; valor: React.ReactNode; tono?: string; ayuda?: string }) {
    return (
        <div className="rounded-[10px] border border-border bg-background/60 p-3" title={ayuda}>
            <p className="text-[9px] uppercase font-bold text-muted-foreground tracking-[0.14em]">{rotulo}</p>
            <p className={cn("text-[22px] font-bold tabular-nums leading-tight", tono || "text-foreground")}>{valor}</p>
        </div>
    );
}

/**
 * En qué terminaron las ráfagas de una cámara de OmniVision (1/12).
 *
 * La tasa se calcula sólo sobre las que tenían una chapa nueva para leer. Las otras dos clases van
 * a la vista y no escondidas: una cámara con muchas ráfagas «sin chapa a la vista» está disparando
 * por algo que no es un vehículo, o tiene la chapa tan chica que el lector no la encuentra, y eso
 * hay que verlo aunque no baje el número.
 */
function RafagasDe({ c }: { c: CamaraTasa }) {
    const todas = c.rafagas ?? 0, viejas = c.sinDesglose ?? 0, nuevas = todas - viejas;
    if (!todas) return null;
    const partes = [
        { n: c.vacias ?? 0, rotulo: "Sin chapa a la vista", clase: "bg-muted-foreground/30", ayuda: "El lector no encontró ninguna chapa en ningún cuadro: lo que disparó no era un vehículo, o la chapa quedó demasiado chica. No cuenta en la tasa." },
        { n: c.releidas ?? 0, rotulo: "Releyó un estacionado", clase: "bg-muted-foreground/55", ayuda: "Sólo volvió a leer un vehículo que ya estaba ahí. No cuenta en la tasa." },
        { n: c.utiles ?? 0, rotulo: "Lectura nueva", clase: "pleno-bien", ayuda: "Leyó al menos un vehículo que no venía viendo." },
        { n: c.fallidas ?? 0, rotulo: "Había chapa y no leyó", clase: "pleno-mal", ayuda: "Había algo parecido a una chapa y no llegó a una lectura confiable. Es lo que se le escapa al lector." },
    ];
    return (
        <div className="space-y-1.5">
            {nuevas > 0 && (
                <>
                    <p className="text-[11.5px] font-semibold text-muted-foreground">En qué terminaron las {nuevas.toLocaleString("es-UY")} ráfagas <span className="font-normal opacity-80">· la tasa cuenta sólo las dos últimas</span></p>
                    <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-full">
                        {partes.filter((p) => p.n > 0).map((p) => <div key={p.rotulo} className={cn("h-full", p.clase)} style={{ flexGrow: p.n, flexBasis: 0 }} title={`${p.rotulo}: ${p.n}. ${p.ayuda}`} />)}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1">
                        {partes.map((p) => (
                            <p key={p.rotulo} className="flex items-center gap-1.5 text-[11px] text-muted-foreground" title={p.ayuda}>
                                <span className={cn("h-2 w-2 shrink-0 rounded-[2px]", p.clase)} />
                                <b className="text-foreground tabular-nums">{p.n.toLocaleString("es-UY")}</b> <span className="truncate">{p.rotulo.toLowerCase()}</span>
                            </p>
                        ))}
                    </div>
                </>
            )}
            {viejas > 0 && (
                <p className="text-[11px] text-muted-foreground">
                    {nuevas > 0 ? "Además hay" : "Hay"} <b className="text-foreground tabular-nums">{viejas.toLocaleString("es-UY")}</b> ráfagas de cuando todavía no se guardaba en qué terminaba cada una: esas se cuentan como antes (todas como intento). Reiniciar la cámara deja sólo la cuenta nueva.
                </p>
            )}
        </div>
    );
}

/** Las 24 horas en una tira: cada celda, el color de su tasa (gris si hubo pocos intentos). */
function TiraHoras({ horas, alto = 22 }: { horas: Hora[]; alto?: number }) {
    return (
        <div>
            <div className="grid gap-[2px]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
                {horas.map((h) => (
                    <div key={h.hour} title={`${horaTxt(h.hour)} · ${h.ratePct != null ? `${h.ratePct}%` : "sin datos"} · ${h.read}/${h.total}`}
                        className={cn("rounded-[3px]", h.total >= 5 ? tonoBarra(h.ratePct) : h.total ? "bg-muted-foreground/25" : "bg-muted")} style={{ height: alto, opacity: h.total >= 5 ? 1 : 0.6 }} />
                ))}
            </div>
            <div className="mt-0.5 flex justify-between text-[8.5px] text-muted-foreground tabular-nums"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
        </div>
    );
}

function FilaCamara({ c, abierta, alAbrir, r }: { c: CamaraTasa; abierta: boolean; alAbrir: () => void; r: Reinicios }) {
    const Ico = c.metodo === "omnivision" ? Sparkles : c.direction === "EXIT" ? LogOut : c.direction === "INTERIOR" ? Waypoints : LogIn;
    const grave = c.sugerencias.find((s) => s.gravedad !== "info");
    return (
        <div className={cn("rounded-[10px] border transition-colors", abierta ? "border-[var(--accion)]/40 bg-background/60" : "border-border")}>
            <button type="button" onClick={alAbrir} className="w-full flex items-center gap-3 px-3 py-2.5 text-left">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-muted"><Ico size={15} className={c.metodo === "omnivision" ? "text-[var(--accion)]" : "text-muted-foreground"} /></span>
                <span className="min-w-0 w-44 shrink-0">
                    <span className="block truncate text-[13px] font-semibold">{c.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{c.metodo === "omnivision" ? "OmniVision" : "ANPR de la cámara"} · {c.total ? `${c.read}/${c.total}` : "sin capturas todavía"}</span>
                </span>
                <span className="flex-1 min-w-0 hidden sm:block"><TiraHoras horas={c.horas} alto={14} /></span>
                {/* Con muy pocos intentos el número no se juzga (igual que las horas en gris): desde el 1/12 una
                    cámara que dispara sin chapa a la vista puede quedar con 8 de 8, y un 100 % verde ahí engaña. */}
                <span className={cn("w-14 text-right text-[15px] font-bold tabular-nums", c.total < MIN_POR_HORA * 2 ? "text-muted-foreground" : tonoTexto(c.ratePct))} title={c.total < MIN_POR_HORA * 2 && c.total ? "Pocos intentos todavía: no se juzga." : undefined}>{p1(c.ratePct)}</span>
                {grave ? <span className={cn("hidden md:inline-flex w-36 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold truncate", grave.gravedad === "mal" ? "chip-mal" : "chip-aviso")}><AlertTriangle size={11} className="shrink-0" /><span className="truncate">{grave.titulo}</span></span> : <span className="hidden md:block w-36" />}
                <ChevronDown size={15} className={cn("shrink-0 text-muted-foreground transition-transform", abierta && "rotate-180")} />
            </button>
            {abierta && (
                <div className="border-t border-border px-3 py-3 space-y-3">
                    {c.reinicio && (
                        <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                            <History size={12} className="shrink-0" />
                            <span>{c.reinicioPropio ? "Esta cámara se mide" : "Se mide"} desde el <b className="text-foreground tabular-nums">{fechaHora(c.reinicio)}</b>{c.total ? "." : ": todavía no pasó ningún vehículo."} Lo anterior está guardado.</span>
                        </p>
                    )}
                    <TiraHoras horas={c.horas} alto={26} />
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <Cifra rotulo="De día" valor={<span className="inline-flex items-center gap-1"><Sun size={14} className="text-amber-500" />{p1(c.dia)}</span>} tono={tonoTexto(c.dia)} />
                        <Cifra rotulo="De noche" valor={<span className="inline-flex items-center gap-1"><Moon size={14} className="text-indigo-400" />{p1(c.noche)}</span>} tono={tonoTexto(c.noche)} />
                        {c.metodo === "anpr"
                            ? <Cifra rotulo="Rescató OmniVision" valor={c.recuperadas ?? 0} ayuda="De las que la cámara no leyó, cuántas leyó OmniVision después." />
                            : <Cifra rotulo="Por escena" valor={p1(c.minutosEscenaPct)} tono={(c.minutosEscenaPct ?? 0) >= 30 ? "tono-mal" : undefined} ayuda="Parte del tiempo que disparó por cambio de imagen (respaldo) en vez de por aviso de la cámara." />}
                        {c.metodo === "anpr"
                            ? <Cifra rotulo="Sin leer" valor={c.unread} tono={c.unread ? "tono-mal" : undefined} />
                            : <Cifra rotulo="Chapas distintas" valor={c.lecturasUnicas ?? 0} ayuda="Matrículas distintas que leyó en el período." />}
                    </div>
                    {c.metodo === "omnivision" && <RafagasDe c={c} />}
                    {c.metodo === "omnivision" && (
                        <p className="text-[11px] text-muted-foreground">Ráfagas que no se abrieron por falta de cuota: <b className="text-foreground">{c.frenados ?? 0}</b> · recortes descartados: <b className="text-foreground" title="Recortes que el lector propuso y no llegaron a una lectura confiable. Son varios por ráfaga: no son ráfagas.">{c.descartes ?? 0}</b> · reconexiones: <b className="text-foreground">{c.reconexiones ?? 0}</b></p>
                    )}
                    {c.peores.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                            <span className="font-semibold text-muted-foreground">Horas con más fallas:</span>
                            {c.peores.map((h) => <span key={h.hour} className={cn("rounded-full px-2 py-0.5 font-bold tabular-nums", h.ratePct != null && h.ratePct < TASA_AVISO ? "chip-mal" : "chip-aviso")}>{horaTxt(h.hour)} · {p1(h.ratePct)}</span>)}
                        </div>
                    )}
                    {r.puede && c.deviceId && (
                        <div className="flex flex-wrap items-center gap-2">
                            <button type="button" disabled={r.ocupado} onClick={() => r.reiniciar(c.deviceId)} className={botonSuave}
                                title="Empezar a medir esta cámara desde ahora, por ejemplo después de corregirle el encuadre. No borra nada.">
                                <RotateCcw size={12} /> Reiniciar esta cámara
                            </button>
                            {c.reinicioPropio && <button type="button" disabled={r.ocupado} onClick={() => r.quitar(c.deviceId)} className={botonSuave} title="Volver a contar lo anterior de esta cámara."><History size={12} /> Quitar su reinicio</button>}
                        </div>
                    )}
                    {c.sugerencias.length > 0 && (
                        <ul className="space-y-1.5">
                            {c.sugerencias.map((s, i) => (
                                <li key={i} className={cn("flex items-start gap-2 rounded-[8px] px-2.5 py-2 text-[12px]", s.gravedad === "mal" ? "bg-[color-mix(in_oklab,var(--mal)_8%,transparent)]" : s.gravedad === "aviso" ? "bg-[color-mix(in_oklab,var(--aviso)_9%,transparent)]" : "bg-muted/60")}>
                                    <Lightbulb size={14} className={cn("mt-0.5 shrink-0", s.gravedad === "mal" ? "tono-mal" : s.gravedad === "aviso" ? "tono-aviso" : "text-muted-foreground")} />
                                    <span><b>{s.titulo}.</b> <span className="text-muted-foreground">{s.detalle}</span></span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}

function Grupo({ g, pestana, r, desde }: { g: GrupoTasa; pestana: Pestana; r: Reinicios; /** Si un reinicio de todas recorta lo que se ve: desde cuándo. */ desde: string | null }) {
    const [abierta, setAbierta] = useState<string | null>(null);
    const peoresGlobal = useMemo(() => g.perHour.filter((h) => h.total >= 5 && h.ratePct != null).sort((a, b) => a.ratePct! - b.ratePct!).slice(0, 3), [g]);
    const conProblemas = g.camaras.filter((c) => c.sugerencias.some((s) => s.gravedad === "mal")).length;
    if (!g.hayDatos && desde) return (
        <div className="py-12 text-center space-y-2">
            <History size={20} className="mx-auto text-muted-foreground" />
            <p className="text-[13px] font-semibold">Todavía no hay capturas desde el reinicio</p>
            <p className="text-[11.5px] text-muted-foreground max-w-md mx-auto">Se mide desde el {fechaHora(desde)}. Las cámaras aparecen apenas pase el primer vehículo. Lo anterior está guardado: «Ver lo anterior» lo muestra.</p>
        </div>
    );
    if (!g.hayDatos) return (
        <div className="py-12 text-center space-y-2">
            {pestana === "interiores" ? <Waypoints size={20} className="mx-auto text-muted-foreground" /> : <ScanLine size={20} className="mx-auto text-muted-foreground" />}
            <p className="text-[13px] font-semibold">{pestana === "interiores" ? "Todavía no hay lecturas de interiores" : "Sin capturas en el rango"}</p>
            <p className="text-[11.5px] text-muted-foreground max-w-md mx-auto">{pestana === "interiores" ? "Aparecen las cámaras que lee OmniVision y las LPR con sentido Interior, apenas den sus primeras muestras." : "Probá con un rango más largo."}</p>
        </div>
    );
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <Cifra rotulo="Tasa global" valor={p1(g.overall.ratePct)} tono={tonoTexto(g.overall.ratePct)} />
                <Cifra rotulo={pestana === "interiores" ? "Intentos" : "Capturas"} valor={g.overall.total.toLocaleString("es-UY")} />
                <Cifra rotulo="Leídas" valor={g.overall.read.toLocaleString("es-UY")} tono="tono-bien" />
                <Cifra rotulo="Cámaras a corregir" valor={conProblemas} tono={conProblemas ? "tono-mal" : "tono-bien"} />
            </div>
            <div>
                <p className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground"><TrendingUp size={12} /> Por hora del día, todas juntas
                    {peoresGlobal.length > 0 && <span className="ml-auto font-normal">peores: {peoresGlobal.map((h) => `${horaTxt(h.hour)} (${p1(h.ratePct)})`).join(" · ")}</span>}
                </p>
                <TiraHoras horas={g.perHour} alto={34} />
            </div>
            <div>
                <p className="mb-2 text-[11.5px] font-semibold text-muted-foreground">Por cámara <span className="font-normal opacity-80">· peor primero · tocá una para ver qué corregir</span></p>
                <div className="space-y-1.5">
                    {g.camaras.map((c) => { const k = `${c.metodo}:${c.deviceId}`; return <FilaCamara key={k} c={c} abierta={abierta === k} alAbrir={() => setAbierta(abierta === k ? null : k)} r={r} />; })}
                </div>
            </div>
        </div>
    );
}

export function ReadRateDialog({ onClose }: { onClose: () => void }) {
    const [days, setDays] = useState(7);
    const [pestana, setPestana] = useState<Pestana>("accesos");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [data, setData] = useState<Tasas | null>(null);
    /** Ver también lo anterior al reinicio (no lo quita). */
    const [todo, setTodo] = useState(false);
    const [confirmando, setConfirmando] = useState(false);
    const [ocupado, setOcupado] = useState(false);
    const [falla, setFalla] = useState<string | null>(null);
    const { tiene } = useSessionRole();
    const puede = tiene("dispositivos.editar");

    const cargar = useCallback(() => {
        let vivo = true;
        setLoading(true); setError(null);
        fetch(`/api/lpr/read-rate?days=${days}${todo ? "&todo=1" : ""}`, { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok || !j?.ok) throw new Error(j?.error || `el servidor respondió ${r.status}`); return j as Tasas; })
            .then((j) => { if (vivo) setData(j); })
            // El error se muestra: «no pude preguntar» y «no pasó nada» no pueden verse igual.
            .catch((e) => { if (vivo) { setData(null); setError(e?.message || "no se pudo consultar"); } })
            .finally(() => { if (vivo) setLoading(false); });
        return () => { vivo = false; };
    }, [days, todo]);

    /** Reiniciar o quitar el reinicio, de todas o de una cámara. Después se vuelve a medir, ya con lo nuevo. */
    const mandar = useCallback(async (accion: "reiniciar" | "quitar", deviceId?: string | null) => {
        setOcupado(true); setFalla(null);
        try {
            const res = await fetch("/api/lpr/read-rate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion, deviceId: deviceId || undefined }) });
            const j = await res.json().catch(() => null);
            if (!res.ok || !j?.ok) throw new Error(j?.error || `el servidor respondió ${res.status}`);
            setConfirmando(false);
            if (todo) setTodo(false); else cargar();
        } catch (e) { setFalla((e as Error)?.message || "no se pudo guardar"); }
        finally { setOcupado(false); }
    }, [todo, cargar]);
    const reinicios: Reinicios = useMemo(() => ({ puede, ocupado, reiniciar: (id) => { void mandar("reiniciar", id); }, quitar: (id) => { void mandar("quitar", id); } }), [puede, ocupado, mandar]);
    const marca = data?.reinicio.todas || null;
    const propias = data ? Object.keys(data.reinicio.camaras).length : 0;

    useEffect(() => { let soltar: (() => void) | undefined; const t = setTimeout(() => { soltar = cargar(); }, 0); return () => { clearTimeout(t); soltar?.(); }; }, [cargar]);

    const g = data ? (pestana === "accesos" ? data.accesos : data.interiores) : null;
    return (
        <div className="fixed inset-0 z-[3300] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-150" onClick={onClose}>
            <div className="relative w-full max-w-4xl rounded-[14px] bg-card border border-border sombra-flotante overflow-hidden" onClick={(e) => e.stopPropagation()}>
                <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-border">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="p-2 rounded-[8px] chip-info"><ScanLine size={16} /></div>
                        <div className="min-w-0">
                            <h3 className="text-[14px] font-bold">Tasa de lectura</h3>
                            <p className="text-[11px] text-muted-foreground truncate">{pestana === "accesos" ? "Capturas del ANPR de entradas y salidas, leídas vs. no reconocidas" : "Lo que lee OmniVision y las LPR interiores con ANPR"}</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-0.5 rounded-[8px] border border-border bg-background/60 p-0.5">
                        {RANGOS.map((r) => <button key={r.d} onClick={() => setDays(r.d)} className={cn("h-7 px-2.5 rounded-[6px] text-[11px] font-bold", days === r.d ? "bg-foreground/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>{r.l}</button>)}
                    </div>
                    {puede && (
                        <button type="button" onClick={() => { setFalla(null); setConfirmando((v) => !v); }} className={cn(botonSuave, "h-8 px-3 text-[12px]", confirmando && "bg-accent")}
                            title="Empezar a medir de nuevo desde ahora. No borra nada: lo anterior queda guardado.">
                            <RotateCcw size={14} /> Reiniciar
                        </button>
                    )}
                    <a href={`/api/lpr/read-rate/export?days=${days}${todo ? "&todo=1" : ""}`} className="h-8 px-3 rounded-[6px] bg-[var(--accion)] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:opacity-90" title="Resumen por cámara, tasa hora por hora y la lista de correcciones">
                        <Download size={14} /> Excel
                    </a>
                    <button onClick={onClose} className="h-8 w-8 rounded-[6px] hover:bg-accent text-muted-foreground grid place-items-center" aria-label="Cerrar"><X size={16} /></button>
                </div>

                {confirmando && (
                    <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/50 px-5 py-3">
                        <RotateCcw size={16} className="shrink-0 text-[var(--accion)]" />
                        <div className="min-w-0 flex-1 basis-64">
                            <p className="text-[12.5px] font-semibold">Empezar a medir de nuevo, desde ahora</p>
                            <p className="text-[11.5px] leading-snug text-muted-foreground">Todas las cámaras arrancan en cero, para ver cómo leen de acá en adelante. No se borra nada: lo anterior queda guardado, se puede volver a ver y el reinicio se puede quitar. Para una sola cámara, abrila y usá «Reiniciar esta cámara».</p>
                        </div>
                        <button type="button" onClick={() => setConfirmando(false)} className={cn(botonSuave, "h-8 px-3 text-[12px]")}>Cancelar</button>
                        <button type="button" disabled={ocupado} onClick={() => mandar("reiniciar")} className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--accion)] px-3 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-60">
                            {ocupado ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} Reiniciar todas
                        </button>
                    </div>
                )}
                {falla && <p className="flex items-center gap-1.5 border-b border-border px-5 py-2 text-[11.5px] tono-mal"><AlertTriangle size={12} /> No se pudo guardar: {falla}</p>}
                {data && (marca || propias > 0) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-5 py-2.5">
                        <History size={14} className="shrink-0 text-muted-foreground" />
                        <p className="min-w-0 flex-1 basis-64 text-[11.5px] leading-snug text-muted-foreground">
                            {todo
                                ? <>Viendo <b className="text-foreground">todo el período</b>, también lo anterior al reinicio{marca ? <> del <b className="text-foreground tabular-nums">{fechaHora(marca)}</b></> : ""}.</>
                                : marca && data.recortado
                                    ? <>Midiendo desde el <b className="text-foreground tabular-nums">{fechaHora(marca)}</b>. Lo anterior está guardado.</>
                                    : marca
                                        ? <>Reiniciada el <b className="text-foreground tabular-nums">{fechaHora(marca)}</b>: el período elegido ya empieza después.</>
                                        : null}
                            {propias > 0 && <> {propias === 1 ? "Una cámara tiene" : `${propias} cámaras tienen`} reinicio propio.</>}
                        </p>
                        <button type="button" onClick={() => setTodo((v) => !v)} className={botonSuave}>{todo ? "Volver a lo nuevo" : "Ver lo anterior"}</button>
                        {puede && <button type="button" disabled={ocupado} onClick={() => mandar("quitar")} className={botonSuave} title="Volver a contar todo, como antes de reiniciar. Quita también los reinicios propios de las cámaras.">Quitar el reinicio</button>}
                    </div>
                )}

                <div className="flex items-center gap-1 px-5 pt-3">
                    {([["accesos", "Accesos (ANPR)", ScanLine, data?.accesos.camaras.length], ["interiores", "LPR interiores", Waypoints, data?.interiores.camaras.length]] as const).map(([k, rot, I, n]) => (
                        <button key={k} onClick={() => setPestana(k)} className={cn("h-8 px-3 rounded-[6px] text-[12px] font-semibold inline-flex items-center gap-1.5", pestana === k ? "bg-foreground/10 text-foreground" : "text-muted-foreground hover:bg-accent")}>
                            <I size={13} /> {rot}{n != null && <span className="tabular-nums text-[10.5px] opacity-70">{n}</span>}
                        </button>
                    ))}
                </div>

                {loading ? (
                    <div className="flex items-center justify-center py-16 text-muted-foreground gap-2"><Loader2 size={16} className="animate-spin" /> Calculando…</div>
                ) : error ? (
                    <div className="flex flex-col items-center justify-center py-14 gap-3 px-6 text-center">
                        <AlertTriangle size={20} className="tono-mal" />
                        <p className="text-[12.5px] font-semibold">No se pudo calcular la tasa</p>
                        <p className="text-[11.5px] text-muted-foreground max-w-sm">{error}</p>
                        <button onClick={cargar} className="h-8 px-3 rounded-[6px] bg-[var(--accion)] text-white text-[12px] font-semibold inline-flex items-center gap-1.5"><RotateCw size={13} /> Reintentar</button>
                    </div>
                ) : g ? (
                    <div className="p-5 max-h-[74vh] overflow-y-auto">
                        <Grupo key={pestana + days + (todo ? "t" : "")} g={g} pestana={pestana} r={reinicios} desde={!todo && data?.recortado ? marca : null} />
                        <p className="mt-5 text-[10.5px] text-muted-foreground">
                            Verde ≥{TASA_BIEN}% · ámbar {TASA_AVISO}–{TASA_BIEN}% · rojo &lt;{TASA_AVISO}%. Las horas con menos de 5 intentos van en gris: no se juzgan.{" "}
                            {pestana === "interiores" ? "En OmniVision el intento es la ráfaga que tenía una chapa nueva para leer: las que no tenían ninguna a la vista y las que sólo releyeron un auto estacionado no cuentan, y se ven al abrir cada cámara." : "Una captura sin vehículo (disparo de noche, sombra) no cuenta."}
                        </p>
                    </div>
                ) : null}
            </div>
        </div>
    );
}

export default ReadRateDialog;
