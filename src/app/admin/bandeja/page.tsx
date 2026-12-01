"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Inbox, Circle, RefreshCw, Volume2, VolumeX, Check, X, FileText, Building2, Phone, MapPin, ScrollText, Pencil, Plus, Trash2,
    Radar, ScanEye, RadioTower, ImageOff, Layers, CheckCheck, Siren, UserRound, CarFront,
} from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { useTiempoReal } from "@/lib/tiempo-real";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Cargando, Vacio, ErrorEstado, Chip } from "@/components/ui/estados";
import { Pestanias, type Pestania } from "@/components/ui/pestanias";
import { Filtros } from "@/components/ui/filtros";
import { Momento } from "@/components/ui/celdas";
import { Cajon, CajonContenido, CajonSeccion, CajonCampo } from "@/components/ui/cajon";
import { getImagePath } from "@/lib/image-path";
import { conAncho } from "@/lib/ancho-foto";
import { FichaDeteccion } from "@/components/intrusion/FichaDeteccion";
import { getAnalyticsGeometryBatch, marcarDeteccion } from "@/app/actions/detections";
import { abrirEventoCentral } from "@/lib/centrales/abrir-evento";
import type { Alarma } from "@/lib/alarmas";
import type { ClienteBandeja, FichaCliente, ContactoCliente } from "@/lib/bandeja";

/**
 * Bandeja de eventos (SST, 1/12, Mauricio: «esta sección tiene que cambiar sí o sí… será una
 * bandeja de eventos de varios clientes»).
 *
 * El monitor de intrusión anterior es la pantalla de un barrio: un mosaico de SUS cámaras. Un
 * centro que recibe eventos de varios sitios trabaja al revés — no mira cámaras, atiende lo que
 * llega — y lo primero que necesita saber de un evento es DE QUIÉN es. Por eso acá:
 *
 *  · a la izquierda, los clientes, con cuánto tienen sin atender;
 *  · al medio, la cola. No una fila por señal: las señales de la misma cámara que llegan juntas
 *    son UN caso («Intrusión · Fondo Depósito · 4 señales»), que es lo que se atiende;
 *  · a la derecha, el caso: la foto, de quién es y qué hay que hacer (la ficha del cliente: a
 *    quién llamar y sus directivas), y la decisión — real o falsa — para todas sus señales.
 *
 * No inventa cómo se atiende: decide por /api/alarmas, igual que Gestión de alarmas (la misma
 * bitácora y el mismo «real / falsa»), y «Ver ficha» abre la ventana de la detección, con su
 * grabación y su vivo. De quién es cada equipo lo resuelve lib/bandeja.
 */
type Evento = Alarma & { cliente: string };
type Datos = { horas: number; eventos: Evento[]; clientes: ClienteBandeja[]; ahora: string };
type Caso = { clave: string; cliente: string; deviceId: string | null; estado: "pendiente" | "atendida"; senales: Evento[] };

/** Cada cuánto se vuelve a pedir, además de con cada evento que avisa el servidor. */
const REFRESCO_MS = 20_000;
/** Las señales de una misma cámara separadas por menos que esto son un mismo caso. */
const VENTANA_CASO_MS = 10 * 60_000;
/** Un caso con menos que esto de vida se resalta: acaba de llegar. */
const RECIEN_MS = 60_000;
const RANGOS: { h: number; rotulo: string }[] = [{ h: 24, rotulo: "24 h" }, { h: 72, rotulo: "3 días" }, { h: 168, rotulo: "7 días" }];
const TODOS = "__todos";

const ICONO_FUENTE = { intrusion: Radar, vision: ScanEye, central: RadioTower } as const;
const origenDe = (e: Evento): keyof typeof ICONO_FUENTE => (e.tipo === "CENTRAL" ? "central" : e.fuente === "vision" ? "vision" : "intrusion");
const tonoTexto = (t: string) => (t === "mal" ? "tono-mal" : t === "aviso" ? "tono-aviso" : t === "info" ? "tono-info" : "text-muted-foreground");
const fotoDe = (f: string | null, ancho: number) => (!f ? null : f.startsWith("/api/") ? conAncho(f, ancho) : conAncho(getImagePath(f), ancho));

/** Las señales, ya ordenadas de la más nueva a la más vieja, juntadas en casos. */
function armarCasos(eventos: Evento[]): Caso[] {
    const casos: Caso[] = [];
    const abierto = new Map<string, Caso>();
    for (const e of eventos) {
        const k = `${e.cliente}|${e.deviceId || e.camara || "?"}|${e.tipo}|${e.estado}`;
        const c = abierto.get(k);
        const masVieja = c ? new Date(c.senales[c.senales.length - 1].ts).getTime() : 0;
        if (c && masVieja - new Date(e.ts).getTime() <= VENTANA_CASO_MS) { c.senales.push(e); continue; }
        const nuevo: Caso = { clave: e.id, cliente: e.cliente, deviceId: e.deviceId, estado: e.estado, senales: [e] };
        abierto.set(k, nuevo); casos.push(nuevo);
    }
    return casos;
}

/** Un tono corto para un caso nuevo. Sin archivo de sonido: lo arma el navegador. */
function sonar() {
    try {
        const Ctx = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext | undefined;
        if (!Ctx) return;
        const ctx = new Ctx(), o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine"; o.frequency.setValueAtTime(880, ctx.currentTime); o.frequency.setValueAtTime(660, ctx.currentTime + 0.16);
        g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.42);
        o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.45);
        o.onended = () => { void ctx.close().catch(() => { }); };
    } catch { /* sin sonido la bandeja sigue */ }
}

export default function BandejaDeEventos() {
    const [horas, setHoras] = useState(24);
    const [datos, setDatos] = useState<Datos | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cargando, setCargando] = useState(true);
    const traer = useCallback(() => {
        fetch(`/api/bandeja?h=${horas}`, { cache: "no-store" })
            .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`); return j as Datos; })
            .then((j) => { setDatos(j); setError(null); })
            .catch((e) => setError(e?.message || "No se pudieron leer los eventos."))
            .finally(() => setCargando(false));
    }, [horas]);
    useEffect(() => { setCargando(true); traer(); const iv = setInterval(traer, REFRESCO_MS); return () => clearInterval(iv); }, [traer]);
    // Lo que cambia la cola llega avisado: se vuelve a pedir con un respiro, para no pedir diez veces en una ráfaga.
    const [pulso, setPulso] = useState(0);
    const latir = useCallback(() => setPulso((n) => n + 1), []);
    useEffect(() => { if (!pulso) return; const t = setTimeout(traer, 1500); return () => clearTimeout(t); }, [pulso, traer]);
    const { conectado } = useTiempoReal("general_detection", latir);
    useTiempoReal("detection_snapshot", latir);
    useTiempoReal("aviso_guardia", latir);
    useTiempoReal("alarma_atendida", latir);

    const [cliente, setCliente] = useState<string>(TODOS);
    const [estado, setEstado] = useState<"pendiente" | "atendida">("pendiente");
    const [busqueda, setBusqueda] = useState("");
    const [sel, setSel] = useState<string | null>(null);

    const clientes = datos?.clientes || [];
    const nombreCliente = useMemo(() => new Map(clientes.map((c) => [c.id, c])), [clientes]);
    const eventos = datos?.eventos || [];
    const pendientesDe = useMemo(() => { const m = new Map<string, number>(); for (const e of eventos) if (e.estado === "pendiente") m.set(e.cliente, (m.get(e.cliente) || 0) + 1); return m; }, [eventos]);
    const totalPendientes = useMemo(() => eventos.filter((e) => e.estado === "pendiente").length, [eventos]);

    const t = busqueda.trim().toLowerCase();
    const delCliente = useMemo(() => eventos.filter((e) => cliente === TODOS || e.cliente === cliente), [eventos, cliente]);
    const casosTodos = useMemo(() => armarCasos(delCliente), [delCliente]);
    const casos = useMemo(() => casosTodos
        .filter((c) => c.estado === estado)
        .filter((c) => !t || c.senales.some((e) => `${e.titulo} ${e.camara || ""} ${e.detalle || ""} ${nombreCliente.get(e.cliente)?.nombre || ""}`.toLowerCase().includes(t))),
        [casosTodos, estado, t, nombreCliente]);
    const cuenta = (e: "pendiente" | "atendida") => casosTodos.filter((c) => c.estado === e).length;
    const caso = useMemo(() => casos.find((c) => c.clave === sel) || null, [casos, sel]);
    // Sin nada elegido (o con lo elegido ya atendido y fuera de la lista), el primero de la cola.
    useEffect(() => { if (!caso && casos.length) setSel(casos[0].clave); }, [caso, casos]);

    // ── El sonido de un caso nuevo ──
    const [sonido, setSonido] = useState(false);
    useEffect(() => { try { setSonido(localStorage.getItem("bandeja-sonido") === "1"); } catch { /* sin memoria, apagado */ } }, []);
    const alternarSonido = () => setSonido((s) => { const n = !s; try { localStorage.setItem("bandeja-sonido", n ? "1" : "0"); } catch { } if (n) sonar(); return n; });
    const masNuevo = useRef<string | null>(null);
    useEffect(() => {
        const p = eventos.find((e) => e.estado === "pendiente");
        if (!p) return;
        if (masNuevo.current && p.ts > masNuevo.current && sonido) sonar();
        if (!masNuevo.current || p.ts > masNuevo.current) masNuevo.current = p.ts;
    }, [eventos, sonido]);

    // ── Decidir ──
    const [ocupado, setOcupado] = useState(false);
    const [aviso, setAviso] = useState<{ texto: string; mal?: boolean } | null>(null);
    useEffect(() => { if (!aviso || aviso.mal) return; const x = setTimeout(() => setAviso(null), 5000); return () => clearTimeout(x); }, [aviso]);
    const decidir = useCallback(async (c: Caso, resultado: "real" | "falsa") => {
        const pendientes = c.senales.filter((e) => e.estado === "pendiente" && e.tipo !== "CENTRAL");
        if (!pendientes.length || ocupado) return;
        setOcupado(true);
        let fallaron = 0;
        for (const e of pendientes) {
            const r = await fetch("/api/alarmas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: e.id, atender: true, resultado }) }).catch(() => null);
            if (!r || !r.ok) fallaron++;
        }
        setOcupado(false);
        const de = `${c.senales[0].titulo}${c.senales[0].camara ? ` · ${c.senales[0].camara}` : ""}`;
        setAviso(fallaron ? { texto: `No se pudieron guardar ${fallaron} de ${pendientes.length} señales de «${de}».`, mal: true } : { texto: `${de}: ${resultado === "real" ? "real" : "falsa alarma"}${pendientes.length > 1 ? ` (${pendientes.length} señales)` : ""}` });
        // Lo que sigue en la cola pasa a estar elegido: se atiende de corrido, sin volver a apuntar.
        const i = casos.findIndex((x) => x.clave === c.clave);
        setSel(casos[i + 1]?.clave || casos[i - 1]?.clave || null);
        traer();
    }, [ocupado, casos, traer]);

    // ── La ficha de la detección (la ventana con la grabación y el vivo) ──
    const [ficha, setFicha] = useState<Evento | null>(null);
    const [geom, setGeom] = useState<any>(undefined);
    useEffect(() => { setGeom(undefined); const id = ficha?.deviceId; if (id) getAnalyticsGeometryBatch([id]).then((g) => setGeom((g as any)?.[id])).catch(() => { }); }, [ficha]);
    const abrirFicha = (e: Evento) => {
        if (e.tipo === "CENTRAL") { abrirEventoCentral(e.id.slice(2)); return; }
        if (e.fuente === "vision") { window.location.href = `/admin/alarmas?ver=intrusion&id=${encodeURIComponent(e.id)}`; return; }
        setFicha(e);
    };
    const [editando, setEditando] = useState<ClienteBandeja | null>(null);

    // ── Teclado: la cola se recorre y se decide sin soltar las manos ──
    useEffect(() => {
        const alTecla = (ev: KeyboardEvent) => {
            if (ficha || editando) return;
            const el = ev.target as HTMLElement | null;
            if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
            if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
            const i = casos.findIndex((c) => c.clave === sel);
            if (ev.key === "ArrowDown") { ev.preventDefault(); const n = casos[Math.min(casos.length - 1, i + 1)]; if (n) setSel(n.clave); }
            else if (ev.key === "ArrowUp") { ev.preventDefault(); const n = casos[Math.max(0, i - 1)]; if (n) setSel(n.clave); }
            else if (ev.key === "Enter" && caso) { ev.preventDefault(); abrirFicha(caso.senales[0]); }
            else if ((ev.key === "r" || ev.key === "R") && caso?.estado === "pendiente") { ev.preventDefault(); void decidir(caso, "real"); }
            else if ((ev.key === "f" || ev.key === "F") && caso?.estado === "pendiente") { ev.preventDefault(); void decidir(caso, "falsa"); }
        };
        window.addEventListener("keydown", alTecla);
        return () => window.removeEventListener("keydown", alTecla);
    }, [casos, sel, caso, ficha, editando, decidir]); // eslint-disable-line react-hooks/exhaustive-deps

    const pestanias: Pestania<"pendiente" | "atendida">[] = [
        { valor: "pendiente", rotulo: "Sin atender", icono: Siren, cuenta: cuenta("pendiente"), tono: "mal", ayuda: "Los casos que esperan una decisión" },
        { valor: "atendida", rotulo: "Atendidos", icono: CheckCheck, cuenta: cuenta("atendida"), ayuda: "Lo que ya se decidió en este rango" },
    ];

    return (
        <div className="h-full flex flex-col">
            {/* Cabecera */}
            <div className="shrink-0 px-6 pt-4 pb-3 border-b border-border flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                    <span className="grid place-items-center w-10 h-10 rounded-[10px] bg-muted/60 text-[var(--accion)] shrink-0"><Inbox size={20} /></span>
                    <div className="min-w-0">
                        <h1 className="text-lg font-bold tracking-tight">Bandeja de eventos</h1>
                        <p className="text-xs text-muted-foreground truncate">Los eventos de intrusión de todos los clientes, por sitio y por cámara</p>
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <div className="inline-flex h-[34px] items-center rounded-lg bg-muted/60 p-0.5" role="group" aria-label="Rango">
                        {RANGOS.map((r) => (
                            <button key={r.h} type="button" onClick={() => setHoras(r.h)} aria-pressed={horas === r.h}
                                className={cn("h-[30px] px-2.5 rounded-md text-[12px] font-semibold transition-colors", horas === r.h ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground")}>{r.rotulo}</button>
                        ))}
                    </div>
                    <button type="button" onClick={alternarSonido} aria-pressed={sonido} title={sonido ? "Suena cuando entra un caso nuevo. Tocar para silenciar." : "Sin sonido. Tocar para que suene cuando entra un caso nuevo."}
                        className={cn("w-[34px] h-[34px] rounded-lg grid place-items-center bg-muted/60 hover:text-foreground", sonido ? "text-[var(--accion)]" : "text-muted-foreground")}>{sonido ? <Volume2 size={15} /> : <VolumeX size={15} />}</button>
                    <span className={cn("inline-flex items-center gap-1.5 h-[34px] px-3 rounded-lg bg-muted/60 text-[12px] font-semibold", conectado ? "tono-bien" : "text-muted-foreground")} title={conectado ? "Los eventos llegan en tiempo real" : "Sin tiempo real: se actualiza cada 20 s"}>
                        <Circle size={7} className={cn("fill-current", conectado && "animate-pulse")} /> {conectado ? "En vivo" : "Cada 20 s"}
                    </span>
                    <button type="button" onClick={traer} title="Volver a pedir" className="w-[34px] h-[34px] rounded-lg grid place-items-center bg-muted/60 text-muted-foreground hover:text-foreground"><RefreshCw size={15} className={cn(cargando && "animate-spin")} /></button>
                </div>
            </div>

            {!datos && cargando ? <Cargando texto="Trayendo los eventos…" className="flex-1" />
                : !datos && error ? <ErrorEstado mensaje={error} alReintentar={traer} className="flex-1" />
                    : (
                        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[232px_minmax(0,1fr)] xl:grid-cols-[232px_minmax(0,1fr)_420px] lg:divide-x divide-border">
                            {/* ── Clientes ── */}
                            <nav aria-label="Clientes" className="min-h-0 overflow-y-auto p-3 hidden lg:block">
                                <div className="px-2 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Clientes</div>
                                <FilaCliente activo={cliente === TODOS} alElegir={() => setCliente(TODOS)} nombre="Todos" icono={<Layers size={14} />} pendientes={totalPendientes} />
                                {clientes.map((c) => (
                                    <FilaCliente key={c.id} activo={cliente === c.id} alElegir={() => setCliente(c.id)} nombre={c.nombre} sub={`${c.equipos} ${c.equipos === 1 ? "equipo" : "equipos"}`}
                                        icono={<span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/50" style={c.color ? { backgroundColor: c.color } : undefined} />} pendientes={pendientesDe.get(c.id) || 0} />
                                ))}
                                {!clientes.length && <p className="px-2 pt-2 text-[11.5px] text-muted-foreground">Todavía no hay equipos cargados.</p>}
                            </nav>

                            {/* ── La cola ── */}
                            <section className="min-h-0 flex flex-col">
                                <div className="shrink-0 px-4 pt-3 pb-2 flex flex-col gap-2">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <Pestanias valor={estado} opciones={pestanias} alElegir={(v) => { setEstado(v); setSel(null); }} />
                                        {error && <span className="chip-mal inline-flex items-center h-7 px-2.5 rounded-md text-[11.5px]">No se pudo actualizar: {error}</span>}
                                    </div>
                                    <Filtros busqueda={busqueda} alBuscar={setBusqueda} placeholder="Cámara, cliente o tipo de evento" />
                                    {aviso && (
                                        <div role="status" className={cn("flex items-center gap-2 h-9 px-3 rounded-md text-[12.5px]", aviso.mal ? "chip-mal" : "bg-muted/60")}>
                                            <span className="flex-1 truncate">{aviso.texto}</span>
                                            <button type="button" onClick={() => setAviso(null)} aria-label="Cerrar" className="text-muted-foreground hover:text-foreground"><X size={14} /></button>
                                        </div>
                                    )}
                                </div>
                                <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
                                    {!casos.length ? (
                                        <Vacio icono={estado === "pendiente" ? CheckCheck : Inbox}
                                            titulo={t ? "Nada coincide con la búsqueda" : estado === "pendiente" ? "No hay eventos sin atender" : "Nada atendido en este rango"}
                                            ayuda={t ? "Probá con el nombre de la cámara o del cliente." : estado === "pendiente" ? `La bandeja está al día${cliente !== TODOS ? " para este cliente" : ""}. Lo que llegue aparece acá solo.` : "Los casos que se decidan van a quedar acá."} />
                                    ) : (
                                        <ul className="flex flex-col gap-0.5">
                                            {casos.map((c) => <FilaCaso key={c.clave} c={c} activo={c.clave === sel} cliente={cliente === TODOS ? nombreCliente.get(c.cliente) || null : null} alElegir={() => setSel(c.clave)} alAbrir={() => abrirFicha(c.senales[0])} />)}
                                        </ul>
                                    )}
                                </div>
                                <div className="shrink-0 px-4 py-2 border-t border-border text-[11px] text-muted-foreground flex items-center gap-3">
                                    <span className="tabular-nums">{casos.length} {casos.length === 1 ? "caso" : "casos"} · {delCliente.length} señales en {RANGOS.find((r) => r.h === horas)?.rotulo}</span>
                                    <span className="ml-auto hidden md:inline">↑ ↓ recorrer · Enter ficha · R real · F falsa</span>
                                </div>
                            </section>

                            {/* ── El caso ── */}
                            <aside className="min-h-0 overflow-y-auto hidden xl:block">
                                {caso ? <DetalleCaso key={caso.clave} c={caso} cliente={nombreCliente.get(caso.cliente) || null} ocupado={ocupado}
                                    alDecidir={(r) => void decidir(caso, r)} alAbrir={abrirFicha} alEditar={setEditando} />
                                    : <Vacio icono={Inbox} titulo="Elegí un caso de la cola" ayuda="Acá se ve la foto, de qué cliente es, a quién llamar y la decisión." className="h-full" />}
                            </aside>
                        </div>
                    )}

            {ficha && (
                <FichaDeteccion det={{
                    id: ficha.id.slice(2), deviceId: ficha.deviceId, deviceName: ficha.camara, type: ficha.tipo, eventType: null, timestamp: ficha.ts,
                    snapshotPath: ficha.foto && !ficha.foto.startsWith("/api/snapshot/") ? ficha.foto : null,
                    acknowledged: ficha.estado === "atendida", ackKind: ficha.resultado === "falsa" ? "false" : ficha.resultado === "real" ? "real" : null,
                    label: ficha.detalle === "Persona" ? "human" : ficha.detalle === "Vehículo" ? "vehicle" : null,
                }} geom={geom} onClose={() => { setFicha(null); traer(); }} onMarcar={async (id, k) => marcarDeteccion(id, k)} />
            )}
            {editando && <EditarFicha cliente={editando} alCerrar={() => setEditando(null)} alGuardado={() => { setEditando(null); traer(); }} />}
        </div>
    );
}

function FilaCliente({ activo, alElegir, nombre, sub, icono, pendientes }: { activo: boolean; alElegir: () => void; nombre: string; sub?: string; icono: React.ReactNode; pendientes: number }) {
    return (
        <button type="button" onClick={alElegir} aria-current={activo ? "true" : undefined}
            className={cn("w-full flex items-center gap-2.5 px-2 py-2 rounded-[10px] text-left transition-colors", activo ? "bg-muted text-foreground" : "text-foreground/80 hover:bg-muted/50")}>
            <span className="grid h-5 w-5 place-items-center shrink-0 text-muted-foreground">{icono}</span>
            <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{nombre}</span>
                {sub && <span className="block truncate text-[11px] text-muted-foreground">{sub}</span>}
            </span>
            {pendientes > 0 && <Chip tono="mal" pleno className="tabular-nums">{pendientes}</Chip>}
        </button>
    );
}

function Captura({ src, ancho, alto, className }: { src: string | null; ancho: number; alto: number; className?: string }) {
    if (!src) return <span style={{ width: ancho, height: alto }} className={cn("shrink-0 rounded-md border border-dashed border-border grid place-items-center text-muted-foreground/40", className)}><ImageOff size={15} /></span>;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" loading="lazy" style={{ width: ancho, height: alto }} className={cn("shrink-0 rounded-md object-cover border border-border bg-black", className)} />;
}

function FilaCaso({ c, activo, cliente, alElegir, alAbrir }: { c: Caso; activo: boolean; cliente: ClienteBandeja | null; alElegir: () => void; alAbrir: () => void }) {
    const e = c.senales[0];
    const I = ICONO_FUENTE[origenDe(e)];
    const recien = c.estado === "pendiente" && Date.now() - new Date(e.ts).getTime() < RECIEN_MS;
    const ref = useRef<HTMLLIElement>(null);
    useEffect(() => { if (activo) ref.current?.scrollIntoView({ block: "nearest" }); }, [activo]);
    const conFoto = c.senales.find((s) => s.foto)?.foto || null;
    return (
        <li ref={ref}>
            <button type="button" onClick={alElegir} onDoubleClick={alAbrir} aria-current={activo ? "true" : undefined}
                className={cn("w-full flex items-center gap-3 px-2 py-2 rounded-[10px] text-left transition-colors", activo ? "bg-muted" : "hover:bg-muted/50", recien && !activo && "bg-[var(--mal-suave)]")}>
                <Captura src={fotoDe(conFoto, 320)} ancho={104} alto={58} />
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 min-w-0">
                        <I size={14} className={cn("shrink-0", c.estado === "pendiente" ? tonoTexto(e.tono) : "text-muted-foreground")} />
                        <span className="truncate text-[13.5px] font-semibold">{e.titulo}</span>
                        {e.detalle && <span className="shrink-0 inline-flex items-center gap-1 text-[12px] text-muted-foreground">{e.detalle === "Persona" ? <UserRound size={12} /> : e.detalle === "Vehículo" ? <CarFront size={12} /> : null}{e.detalle}</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">{e.camara || "Sin cámara"}{cliente ? ` · ${cliente.nombre}` : ""}</span>
                </span>
                <span className="shrink-0 flex flex-col items-end gap-1">
                    <span className="text-[12px] tabular-nums text-muted-foreground"><Momento t={e.ts} /></span>
                    {c.senales.length > 1 ? <Chip tono={c.estado === "pendiente" ? "aviso" : "neutro"} className="tabular-nums">{c.senales.length} señales</Chip>
                        : c.estado === "atendida" ? <Chip tono={e.resultado === "real" ? "mal" : "neutro"}>{e.resultado === "real" ? "Real" : e.resultado === "falsa" ? "Falsa" : "Atendida"}</Chip> : null}
                </span>
            </button>
        </li>
    );
}

function Dato({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
    return <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-border last:border-0"><span className="text-[12px] text-muted-foreground shrink-0">{rotulo}</span><span className="text-[13px] font-semibold text-right min-w-0 truncate">{children}</span></div>;
}

function DetalleCaso({ c, cliente, ocupado, alDecidir, alAbrir, alEditar }: {
    c: Caso; cliente: ClienteBandeja | null; ocupado: boolean;
    alDecidir: (r: "real" | "falsa") => void; alAbrir: (e: Evento) => void; alEditar: (c: ClienteBandeja) => void;
}) {
    const [i, setI] = useState(() => Math.max(0, c.senales.findIndex((s) => s.foto)));
    const e = c.senales[i] || c.senales[0];
    const I = ICONO_FUENTE[origenDe(e)];
    const foto = fotoDe(e.foto, 960);
    const esCentral = e.tipo === "CENTRAL";
    const pendientes = c.senales.filter((s) => s.estado === "pendiente").length;
    const primera = c.senales[c.senales.length - 1], ultima = c.senales[0];
    const t = new Date(e.ts);
    const f = cliente?.ficha;
    const conFicha = !!f && !!(f.direccion || f.telefono || f.directivas || f.contactos.length);
    return (
        <div className="min-h-full flex flex-col gap-4 p-5">
            <button type="button" onClick={() => alAbrir(e)} className="group relative block w-full text-left" aria-label="Abrir la ficha de la detección, con la grabación y el vivo">
                {foto
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={foto} alt="" className="sombra-captura w-full aspect-video rounded-[10px] object-cover bg-black" />
                    : <span className="w-full aspect-video rounded-[10px] border border-dashed border-border grid place-items-center text-muted-foreground"><span className="flex flex-col items-center gap-1.5 text-[12px]"><ImageOff size={20} className="opacity-50" />Este evento llegó sin foto</span></span>}
                <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-black/65 text-white text-[11.5px] font-semibold opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"><FileText size={13} /> Ver ficha</span>
            </button>

            {c.senales.length > 1 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Las señales del caso">
                    {c.senales.map((s, n) => (
                        <button key={s.id} type="button" onClick={() => setI(n)} aria-current={n === i ? "true" : undefined} title={new Date(s.ts).toLocaleTimeString("es-UY", { hour12: false })}
                            className={cn("shrink-0 rounded-md outline-offset-2", n === i ? "outline outline-2 outline-[var(--accion)]" : "opacity-70 hover:opacity-100")}>
                            <Captura src={fotoDe(s.foto, 200)} ancho={72} alto={40} />
                        </button>
                    ))}
                </div>
            )}

            <div>
                <div className="flex items-center gap-2 min-w-0">
                    <I size={16} className={cn("shrink-0", c.estado === "pendiente" ? tonoTexto(e.tono) : "text-muted-foreground")} />
                    <h2 className="truncate text-[15px] font-bold tracking-tight">{e.titulo}{e.detalle ? ` · ${e.detalle}` : ""}</h2>
                </div>
                <div className="mt-2">
                    <Dato rotulo="Cliente">{cliente?.nombre || "Sin cliente"}</Dato>
                    <Dato rotulo="Cámara">{e.camara || "—"}</Dato>
                    <Dato rotulo="Cuándo"><span className="tabular-nums">{t.toLocaleDateString("es-UY", { weekday: "short", day: "2-digit", month: "2-digit" })} · {t.toLocaleTimeString("es-UY", { hour12: false })}</span></Dato>
                    {c.senales.length > 1 && <Dato rotulo="Señales"><span className="tabular-nums">{c.senales.length} entre {new Date(primera.ts).toLocaleTimeString("es-UY", { hour12: false, hour: "2-digit", minute: "2-digit" })} y {new Date(ultima.ts).toLocaleTimeString("es-UY", { hour12: false, hour: "2-digit", minute: "2-digit" })}</span></Dato>}
                    <Dato rotulo="Estado">{c.estado === "pendiente" ? <span className="tono-mal">Sin atender</span> : <span>{e.resultado === "falsa" ? "Falsa alarma" : e.resultado === "real" ? "Real" : "Atendida"}{e.atendidaPor ? ` · ${e.atendidaPor}` : ""}</span>}</Dato>
                </div>
            </div>

            {/* De quién es y qué hay que hacer: lo que el operador necesita antes de decidir. */}
            <div className="rounded-[10px] border border-border p-3.5">
                <div className="flex items-center gap-2">
                    <Building2 size={14} className="text-muted-foreground shrink-0" />
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Ficha del cliente</span>
                    {cliente && cliente.origen !== "ninguno" && <Button size="sm" variant="ghost" className="ml-auto h-7 px-2" onClick={() => alEditar(cliente)}><Pencil size={13} /> Editar</Button>}
                </div>
                {!cliente || cliente.origen === "ninguno" ? (
                    <p className="mt-2 text-[12px] text-muted-foreground">Esta cámara no es de ningún cliente todavía. Ponela en un área de Dispositivos, o importala desde su grabador.</p>
                ) : !conFicha ? (
                    <p className="mt-2 text-[12px] text-muted-foreground">Sin datos cargados. Con «Editar» se anotan la dirección, a quién llamar y qué hacer ante un evento.</p>
                ) : (
                    <div className="mt-2 flex flex-col gap-2 text-[12.5px]">
                        {f!.direccion && <span className="flex items-start gap-2"><MapPin size={13} className="mt-0.5 shrink-0 text-muted-foreground" /><span>{f!.direccion}</span></span>}
                        {f!.telefono && <span className="flex items-center gap-2"><Phone size={13} className="shrink-0 text-muted-foreground" /><a href={`tel:${f!.telefono.replace(/[^\d+]/g, "")}`} className="font-semibold text-[var(--accion)]">{f!.telefono}</a></span>}
                        {f!.contactos.length > 0 && (
                            <ol className="flex flex-col gap-1 border-t border-border pt-2">
                                {f!.contactos.map((k, n) => (
                                    <li key={n} className="flex items-baseline gap-2">
                                        <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{n + 1}.</span>
                                        <span className="min-w-0 flex-1 truncate"><span className="font-semibold">{k.nombre || "Sin nombre"}</span>{k.rol ? <span className="text-muted-foreground"> · {k.rol}</span> : null}</span>
                                        {k.telefono && <a href={`tel:${k.telefono.replace(/[^\d+]/g, "")}`} className="shrink-0 tabular-nums font-semibold text-[var(--accion)]">{k.telefono}</a>}
                                    </li>
                                ))}
                            </ol>
                        )}
                        {f!.directivas && <span className="flex items-start gap-2 border-t border-border pt-2"><ScrollText size={13} className="mt-0.5 shrink-0 text-muted-foreground" /><span className="whitespace-pre-wrap">{f!.directivas}</span></span>}
                    </div>
                )}
            </div>

            <div className="sticky bottom-0 z-10 -mx-5 -mb-5 mt-auto px-5 py-3 bg-background/95 backdrop-blur border-t border-border flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => alAbrir(e)}><FileText size={14} /> Ver ficha</Button>
                {esCentral ? (
                    c.estado === "pendiente" && <Button size="sm" className="ml-auto pleno-mal hover:brightness-110" onClick={() => alAbrir(e)}><Check size={14} /> Tratar evento</Button>
                ) : c.estado === "pendiente" ? (
                    <span className="ml-auto flex items-center gap-2">
                        <Button size="sm" variant="outline" disabled={ocupado} onClick={() => alDecidir("falsa")}>{ocupado ? <Loader2 size={14} /> : <X size={14} />} Falsa alarma</Button>
                        <Button size="sm" disabled={ocupado} onClick={() => alDecidir("real")} className="pleno-mal hover:brightness-110"><Check size={14} /> Es real{pendientes > 1 ? ` (${pendientes})` : ""}</Button>
                    </span>
                ) : null}
            </div>
        </div>
    );
}

/** La ficha de un cliente: cómo se llama, dónde queda, a quién llamar y qué hacer. */
function EditarFicha({ cliente, alCerrar, alGuardado }: { cliente: ClienteBandeja; alCerrar: () => void; alGuardado: () => void }) {
    const [f, setF] = useState<FichaCliente>(() => ({ ...cliente.ficha, nombre: cliente.ficha.nombre || cliente.nombre, contactos: cliente.ficha.contactos.map((k) => ({ ...k })) }));
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const poner = (cambio: Partial<FichaCliente>) => setF((x) => ({ ...x, ...cambio }));
    const ponerContacto = (n: number, cambio: Partial<ContactoCliente>) => setF((x) => ({ ...x, contactos: x.contactos.map((k, j) => (j === n ? { ...k, ...cambio } : k)) }));
    const guardar = async () => {
        setGuardando(true); setError(null);
        try {
            const r = await fetch("/api/bandeja", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cliente: cliente.id, ficha: f }) });
            const j = await r.json().catch(() => null);
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            alGuardado();
        } catch (e: any) { setError(e?.message || "No se pudo guardar la ficha."); }
        finally { setGuardando(false); }
    };
    return (
        <Cajon open onOpenChange={(o) => { if (!o && !guardando) alCerrar(); }}>
            <CajonContenido ancho="medio" titulo="Ficha del cliente" descripcion="Lo que ve el operador al atender un evento de este cliente."
                pie={<div className="flex w-full items-center gap-2">
                    {error && <span className="chip-mal inline-flex items-center h-8 px-2.5 rounded-md text-[12px] min-w-0 truncate">{error}</span>}
                    <Button variant="outline" className="ml-auto" disabled={guardando} onClick={alCerrar}>Cancelar</Button>
                    <Button disabled={guardando} onClick={() => void guardar()}>{guardando && <Loader2 size={14} />} Guardar</Button>
                </div>}>
                <CajonSeccion titulo="El cliente" icono={Building2}>
                    <CajonCampo etiqueta="Nombre" ayuda="Como lo va a ver el operador en la bandeja."><Input value={f.nombre} maxLength={80} onChange={(e) => poner({ nombre: e.target.value })} /></CajonCampo>
                    <CajonCampo etiqueta="Dirección"><Input value={f.direccion} maxLength={160} onChange={(e) => poner({ direccion: e.target.value })} /></CajonCampo>
                    <CajonCampo etiqueta="Teléfono del sitio"><Input value={f.telefono} maxLength={40} inputMode="tel" onChange={(e) => poner({ telefono: e.target.value })} /></CajonCampo>
                </CajonSeccion>
                <CajonSeccion titulo="A quién llamar" icono={Phone} ayuda="En el orden en que hay que llamarlos.">
                    <div className="flex flex-col gap-2">
                        {f.contactos.map((k, n) => (
                            <div key={n} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                                <Input value={k.nombre} placeholder="Nombre" maxLength={80} aria-label={`Nombre del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { nombre: e.target.value })} />
                                <Input value={k.telefono} placeholder="Teléfono" maxLength={40} inputMode="tel" aria-label={`Teléfono del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { telefono: e.target.value })} />
                                <Button variant="ghost" size="sm" aria-label={`Quitar el contacto ${n + 1}`} onClick={() => setF((x) => ({ ...x, contactos: x.contactos.filter((_, j) => j !== n) }))}><Trash2 size={14} /></Button>
                                <Input value={k.rol} placeholder="Quién es (dueño, encargado, sereno…)" maxLength={60} className="col-span-2" aria-label={`Rol del contacto ${n + 1}`} onChange={(e) => ponerContacto(n, { rol: e.target.value })} />
                            </div>
                        ))}
                        {f.contactos.length < 12 && <Button variant="outline" size="sm" className="self-start" onClick={() => setF((x) => ({ ...x, contactos: [...x.contactos, { nombre: "", telefono: "", rol: "" }] }))}><Plus size={14} /> Agregar contacto</Button>}
                    </div>
                </CajonSeccion>
                <CajonSeccion titulo="Qué hacer ante un evento" icono={ScrollText} ayuda="Las directivas de este cliente: horarios en que hay gente, a quién no molestar, cuándo mandar móvil.">
                    <Textarea value={f.directivas} maxLength={2000} rows={6} onChange={(e) => poner({ directivas: e.target.value })} />
                </CajonSeccion>
            </CajonContenido>
        </Cajon>
    );
}
