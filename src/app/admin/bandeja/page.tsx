"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
    Inbox, Circle, RefreshCw, Volume2, VolumeX, Check, X, FileText, Building2, Phone, MapPin, ScrollText, Pencil,
    Radar, ScanEye, Hand, RadioTower, ImageOff, CheckCheck, Siren, UserRound, CarFront, Video, VideoOff, History, Image as ImageIcon, ArrowRight, Hourglass, ShieldAlert, ShieldCheck,
} from "lucide-react";
import { Girando as Loader2, IsotipoAnimado } from "@/components/brand/CargaOmni";
import { EstadoArmado } from "@/components/intrusion/EstadoArmado";
import { SilenciarAvisos } from "@/components/intrusion/SilenciarAvisos";
import { BotonDisuadir } from "@/components/intrusion/Disuasion";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/avisos";
import { useTiempoReal } from "@/lib/tiempo-real";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Cargando, Vacio, ErrorEstado, Chip } from "@/components/ui/estados";
import { Pestanias, type Pestania } from "@/components/ui/pestanias";
import { Filtros } from "@/components/ui/filtros";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getImagePath } from "@/lib/image-path";
import { conAncho } from "@/lib/ancho-foto";
import { montarVivo } from "@/lib/vivo";
import { useClipEvento } from "@/lib/clip-evento";
import { GrabacionVisor } from "@/components/visor/GrabacionVisor";
import { FichaDeteccion } from "@/components/intrusion/FichaDeteccion";
import { getAnalyticsGeometryBatch, marcarDeteccion, tomarGestion } from "@/app/actions/detections";
import { abrirEventoCentral } from "@/lib/centrales/abrir-evento";
import { EditarCliente, type BorradorCliente } from "@/components/clientes/EditarCliente";
import { CapaAnalitica, hayDibujo, type DibujoAnalitica } from "@/components/intrusion/CapaAnalitica";
import type { Alarma } from "@/lib/alarmas";
import type { ClienteBandeja, ClienteGuardado, Asignables } from "@/lib/bandeja";

/**
 * Bandeja de eventos: la consola del centro de eventos de intrusión (SST, 1/12, Mauricio: «será
 * una bandeja de eventos de varios clientes… debe ser más premium… enfoque similar a otros
 * productos como Milestone o ReGuard de Hikvision»).
 *
 * Esos productos —una central receptora con verificación por video— coinciden en tres cosas, y son
 * las que ordenan esta pantalla:
 *
 *  1. LA COLA manda. Lo que espera está siempre a la vista, lo más nuevo arriba, con cuánto hace
 *     que espera. Las señales de una misma cámara que llegan juntas son UN caso, no veinte filas.
 *  2. EL VIDEO es el centro. Se decide mirando: la foto del evento con los segundos de antes, el
 *     vivo de esa cámara y la grabación, en el mismo lugar y sin abrir otra ventana.
 *  3. EL SITIO al costado. De qué cliente es, dónde queda, a quién llamar y en qué orden, y qué
 *     dijo el cliente que hay que hacer. Y cómo viene esa cámara hoy: una que disparó cuarenta
 *     veces no se mira igual que una que no avisa nunca.
 *
 * La decisión (real / falsa) es para todas las señales del caso, va por /api/alarmas —la misma
 * bitácora que Gestión de alarmas— y deja elegido el caso siguiente: se atiende de corrido, con el
 * teclado. Los clientes se cargan en Intrusión → Clientes (lib/bandeja).
 */
type Evento = Alarma & { cliente: string; dibujo?: DibujoAnalitica | null };
type Via = { via: "directo" | "p2p"; respaldoP2P: boolean };
type Datos = { horas: number; eventos: Evento[]; clientes: ClienteBandeja[]; vias?: Record<string, Via>; ahora: string; /** Quién mira y si puede decidir sobre lo que tiene otro (colas de operadores). */ yo?: string | null; esAdmin?: boolean };
type Caso = { clave: string; cliente: string; deviceId: string | null; estado: "pendiente" | "atendida"; senales: Evento[] };
type Modo = "evento" | "vivo" | "grabacion";

/** Cada cuánto se vuelve a pedir, además de con cada evento que avisa el servidor. */
const REFRESCO_MS = 20_000;
/** Las señales de una misma cámara separadas por menos que esto son un mismo caso. */
const VENTANA_CASO_MS = 10 * 60_000;
/** Un caso con menos que esto de vida se resalta: acaba de llegar. */
const RECIEN_MS = 60_000;
/** Pasado esto sin atender, la espera se marca: nadie lo miró a tiempo. */
const ESPERA_LARGA_MS = 5 * 60_000;
const RANGOS: { h: number; rotulo: string }[] = [{ h: 24, rotulo: "24 h" }, { h: 72, rotulo: "3 días" }, { h: 168, rotulo: "7 días" }];
const TODOS = "__todos";

const ICONO_FUENTE = { intrusion: Radar, vision: ScanEye, central: RadioTower } as const;
const origenDe = (e: Evento): keyof typeof ICONO_FUENTE => (e.tipo === "CENTRAL" ? "central" : e.fuente === "vision" ? "vision" : "intrusion");
const fotoDe = (f: string | null, ancho: number) => (!f ? null : f.startsWith("/api/") ? conAncho(f, ancho) : conAncho(getImagePath(f), ancho));
const hora = (t: string | number, conSegundos = true) => new Date(t).toLocaleTimeString("es-UY", { hour12: false, hour: "2-digit", minute: "2-digit", ...(conSegundos ? { second: "2-digit" } : {}) });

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

/** Un reloj compartido: todas las esperas de la pantalla avanzan con el mismo segundo. */
function useAhora(cadaMs = 1000) {
    const [ahora, setAhora] = useState(() => Date.now());
    useEffect(() => { const iv = setInterval(() => setAhora(Date.now()), cadaMs); return () => clearInterval(iv); }, [cadaMs]);
    return ahora;
}
function duracion(ms: number) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 3600) return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    const h = Math.floor(s / 3600);
    return h < 24 ? `${h} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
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
    // Alguien tomó, soltó o le asignaron un cliente: se ve ya quién lo tiene.
    useTiempoReal("caso_tomado", latir); useTiempoReal("caso_soltado", latir); useTiempoReal("caso_reofrecido", latir); useTiempoReal("operador_estado", latir);
    useTiempoReal("aviso_guardia", latir);
    useTiempoReal("alarma_atendida", latir);

    const [cliente, setCliente] = useState<string>(TODOS);
    const [estado, setEstado] = useState<"pendiente" | "atendida">("pendiente");
    const [busqueda, setBusqueda] = useState("");
    const [sel, setSel] = useState<string | null>(null);
    const ahora = useAhora();

    const clientes = datos?.clientes || [];
    const clientePorId = useMemo(() => new Map(clientes.map((c) => [c.id, c])), [clientes]);
    const eventos = datos?.eventos || [];
    const t = busqueda.trim().toLowerCase();
    const delCliente = useMemo(() => eventos.filter((e) => cliente === TODOS || e.cliente === cliente), [eventos, cliente]);
    const casosTodos = useMemo(() => armarCasos(delCliente), [delCliente]);
    const casos = useMemo(() => casosTodos
        .filter((c) => c.estado === estado)
        .filter((c) => !t || c.senales.some((e) => `${e.titulo} ${e.camara || ""} ${e.detalle || ""} ${clientePorId.get(e.cliente)?.nombre || ""}`.toLowerCase().includes(t))),
        [casosTodos, estado, t, clientePorId]);
    const caso = useMemo(() => casos.find((c) => c.clave === sel) || null, [casos, sel]);
    // Qué casos ya estaban en pantalla: los que aparecen después entran animados. La primera carga no anima nada.
    const vistos = useRef<Set<string> | null>(null);
    const nuevos = useMemo(() => {
        if (!datos) return new Set<string>();
        if (!vistos.current) { vistos.current = new Set(casosTodos.map((c) => c.clave)); return new Set<string>(); }
        const n = new Set<string>(); for (const c of casosTodos) if (!vistos.current.has(c.clave)) n.add(c.clave);
        return n;
    }, [casosTodos, datos]);
    useEffect(() => { if (!vistos.current || !nuevos.size) return; const t = setTimeout(() => { for (const k of nuevos) vistos.current!.add(k); }, 1200); return () => clearTimeout(t); }, [nuevos]);
    // Sin nada elegido (o con lo elegido ya atendido y fuera de la lista), el primero de la cola.
    useEffect(() => { if (!caso && casos.length) setSel(casos[0].clave); }, [caso, casos]);

    // ── Los números de arriba: cómo viene el turno ──
    const resumen = useMemo(() => {
        const pendientes = casosTodos.filter((c) => c.estado === "pendiente");
        const inicioDia = new Date(); inicioDia.setHours(0, 0, 0, 0);
        const hoy = delCliente.filter((e) => e.estado === "atendida" && e.atendidaAt && new Date(e.atendidaAt) >= inicioDia);
        const masViejo = pendientes.length ? pendientes[pendientes.length - 1].senales[pendientes[pendientes.length - 1].senales.length - 1].ts : null;
        return { pendientes: pendientes.length, masViejo, atendidosHoy: hoy.length, realesHoy: hoy.filter((e) => e.resultado === "real").length };
    }, [casosTodos, delCliente]);
    const pendientesDe = useMemo(() => { const m = new Map<string, number>(); for (const e of eventos) if (e.estado === "pendiente") m.set(e.cliente, (m.get(e.cliente) || 0) + 1); return m; }, [eventos]);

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
    const [nota, setNota] = useState("");
    useEffect(() => { setNota(""); }, [sel]);
    const [aviso, setAviso] = useState<{ texto: string; mal?: boolean } | null>(null);
    useEffect(() => { if (!aviso || aviso.mal) return; const x = setTimeout(() => setAviso(null), 5000); return () => clearTimeout(x); }, [aviso]);
    const decidir = useCallback(async (c: Caso, resultado: "real" | "falsa") => {
        const pendientes = c.senales.filter((e) => e.estado === "pendiente" && e.tipo !== "CENTRAL");
        if (!pendientes.length || ocupado) return;
        setOcupado(true);
        let fallaron = 0, motivo = "";
        const texto = nota.trim();
        for (const [n, e] of pendientes.entries()) {
            // La nota va en la señal más nueva del caso: es la que queda arriba en la bitácora.
            const cuerpo = { id: e.id, atender: true, resultado, ...(n === 0 && texto ? { nota: texto } : {}) };
            const r = await fetch("/api/alarmas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) }).catch(() => null);
            if (!r || !r.ok) { fallaron++; if (r?.status === 409) { const j = await r.json().catch(() => null); if (j?.error) motivo = j.error; } }
        }
        setOcupado(false);
        const de = `${c.senales[0].titulo}${c.senales[0].camara ? ` · ${c.senales[0].camara}` : ""}`;
        setAviso(fallaron ? { texto: motivo ? `«${de}»: ${motivo}` : `No se pudieron guardar ${fallaron} de ${pendientes.length} señales de «${de}».`, mal: true } : { texto: `${de}: ${resultado === "real" ? "real" : "falsa alarma"}${pendientes.length > 1 ? ` (${pendientes.length} señales)` : ""}` });
        // Lo que sigue en la cola pasa a estar elegido: se atiende de corrido, sin volver a apuntar.
        const i = casos.findIndex((x) => x.clave === c.clave);
        setSel(casos[i + 1]?.clave || casos[i - 1]?.clave || null);
        traer();
    }, [ocupado, nota, casos, traer]);

    // ── La ficha completa de la detección (verificación, parecidos, clip) ──
    const [ficha, setFicha] = useState<Evento | null>(null);
    const [geom, setGeom] = useState<any>(undefined);
    useEffect(() => { setGeom(undefined); const id = ficha?.deviceId; if (id) getAnalyticsGeometryBatch([id]).then((g) => setGeom((g as any)?.[id])).catch(() => { }); }, [ficha]);
    const abrirFicha = (e: Evento) => {
        if (e.tipo === "CENTRAL") { abrirEventoCentral(e.id.slice(2)); return; }
        if (e.fuente === "vision") { window.location.href = `/admin/alarmas?ver=intrusion&id=${encodeURIComponent(e.id)}`; return; }
        setFicha(e);
    };

    // ── El cliente, editable desde acá con la misma pieza que la pantalla Clientes ──
    const [editar, setEditar] = useState<{ borrador: BorradorCliente; asignables: Asignables; nombres: Record<string, string> } | null>(null);
    const abrirCliente = useCallback(async (c: ClienteBandeja) => {
        try {
            const r = await fetch("/api/clientes", { cache: "no-store" });
            const j = await r.json();
            if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
            const guardados: ClienteGuardado[] = j.guardados || [];
            const borrador: BorradorCliente | undefined = c.origen === "cargado" ? guardados.find((g) => g.id === c.id)
                : { nombre: c.nombre, grabadores: c.sugerencia?.grabador ? [c.sugerencia.grabador] : [], areas: c.sugerencia?.area ? [c.sugerencia.area] : [] };
            if (!borrador) throw new Error("Ese cliente ya no existe.");
            setEditar({ borrador, asignables: j.asignables, nombres: Object.fromEntries(guardados.map((g) => [g.id, g.nombre])) });
        } catch (e: any) { setAviso({ texto: e?.message || "No se pudo abrir el cliente.", mal: true }); }
    }, []);

    // ── Teclado: la cola se recorre y se decide sin soltar las manos ──
    const [modo, setModo] = useState<Modo>("evento");
    useEffect(() => { setModo("evento"); }, [sel]);
    useEffect(() => {
        const alTecla = (ev: KeyboardEvent) => {
            if (ficha || editar) return;
            const el = ev.target as HTMLElement | null;
            if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable || el.closest("[role='listbox']"))) return;
            if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
            const i = casos.findIndex((c) => c.clave === sel);
            const k = ev.key.toLowerCase();
            if (ev.key === "ArrowDown") { ev.preventDefault(); const n = casos[Math.min(casos.length - 1, i + 1)]; if (n) setSel(n.clave); }
            else if (ev.key === "ArrowUp") { ev.preventDefault(); const n = casos[Math.max(0, i - 1)]; if (n) setSel(n.clave); }
            else if (ev.key === "Enter" && caso) { ev.preventDefault(); abrirFicha(caso.senales[0]); }
            else if (k === "r" && caso?.estado === "pendiente") { ev.preventDefault(); void decidir(caso, "real"); }
            else if (k === "f" && caso?.estado === "pendiente") { ev.preventDefault(); void decidir(caso, "falsa"); }
            else if (k === "1") setModo("evento");
            else if (k === "2" && caso?.deviceId) setModo("vivo");
            else if (k === "3" && caso?.deviceId) setModo("grabacion");
        };
        window.addEventListener("keydown", alTecla);
        return () => window.removeEventListener("keydown", alTecla);
    }, [casos, sel, caso, ficha, editar, decidir]); // eslint-disable-line react-hooks/exhaustive-deps

    const cuenta = (e: "pendiente" | "atendida") => casosTodos.filter((c) => c.estado === e).length;
    const pestanias: Pestania<"pendiente" | "atendida">[] = [
        { valor: "pendiente", rotulo: "Sin atender", icono: Siren, cuenta: cuenta("pendiente"), tono: "mal", ayuda: "Los casos que esperan una decisión" },
        { valor: "atendida", rotulo: "Atendidos", icono: CheckCheck, cuenta: cuenta("atendida"), ayuda: "Lo que ya se decidió en este rango" },
    ];
    const esperaLarga = !!resumen.masViejo && ahora - new Date(resumen.masViejo).getTime() > ESPERA_LARGA_MS;

    return (
        <div className="h-full flex flex-col">
            {/* ── Cabecera: qué pantalla es, cómo viene el turno y los mandos ── */}
            <header className="shrink-0 px-5 py-3 border-b border-border flex items-center gap-4">
                {/* El título no se achica ni se parte: con la ventana angosta se va él, no se monta sobre las cifras (1/12). */}
                <div className="flex items-center gap-3 shrink-0">
                    <span className="grid place-items-center w-10 h-10 rounded-[10px] bg-muted/60 text-[var(--accion)] shrink-0"><Inbox size={20} /></span>
                    <div className="hidden 2xl:block">
                        <h1 className="text-lg font-bold tracking-tight leading-tight whitespace-nowrap">Bandeja de eventos</h1>
                        <p className="text-xs text-muted-foreground truncate">Centro de eventos de intrusión</p>
                    </div>
                </div>

                <dl className="hidden lg:flex items-stretch gap-2 ml-2 min-w-0 overflow-hidden">
                    <Cifra rotulo="Sin atender" icono={Siren} tono={resumen.pendientes ? "mal" : "quieto"}>{resumen.pendientes}</Cifra>
                    <Cifra rotulo="El más viejo espera" icono={Hourglass} tono={esperaLarga ? "aviso" : "quieto"}>{resumen.masViejo ? duracion(ahora - new Date(resumen.masViejo).getTime()) : "—"}</Cifra>
                    <Cifra rotulo="Atendidos hoy" icono={ShieldCheck} tono="quieto">{resumen.atendidosHoy}</Cifra>
                    <Cifra rotulo="Reales hoy" icono={ShieldAlert} tono={resumen.realesHoy ? "mal" : "quieto"}>{resumen.realesHoy}</Cifra>
                </dl>

                <div className="ml-auto flex items-center gap-2 shrink-0">
                    <Select value={cliente} onValueChange={(v) => { setCliente(v); setSel(null); }}>
                        <SelectTrigger className="h-[34px] w-[200px] text-[12.5px]" aria-label="Cliente"><SelectValue placeholder="Todos los clientes" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value={TODOS}>Todos los clientes</SelectItem>
                            {clientes.map((c) => <SelectItem key={c.id} value={c.id}>{c.nombre}{pendientesDe.get(c.id) ? ` · ${pendientesDe.get(c.id)}` : ""}</SelectItem>)}
                        </SelectContent>
                    </Select>
                    <div className="hidden sm:inline-flex h-[34px] items-center rounded-lg bg-muted/60 p-0.5" role="group" aria-label="Rango">
                        {RANGOS.map((r) => (
                            <button key={r.h} type="button" onClick={() => setHoras(r.h)} aria-pressed={horas === r.h}
                                className={cn("h-[30px] px-2.5 rounded-md text-[12px] font-semibold transition-colors", horas === r.h ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground")}>{r.rotulo}</button>
                        ))}
                    </div>
                    <EstadoArmado />
                    <SilenciarAvisos />
                    <button type="button" onClick={alternarSonido} aria-pressed={sonido} title={sonido ? "Suena cuando entra un caso nuevo. Tocar para silenciar." : "Sin sonido. Tocar para que suene cuando entra un caso nuevo."}
                        className={cn("w-[34px] h-[34px] rounded-lg grid place-items-center bg-muted/60 hover:text-foreground", sonido ? "text-[var(--accion)]" : "text-muted-foreground")}>{sonido ? <Volume2 size={15} /> : <VolumeX size={15} />}</button>
                    <span className={cn("inline-flex items-center gap-1.5 h-[34px] px-3 rounded-lg bg-muted/60 text-[12px] font-semibold", conectado ? "tono-bien" : "text-muted-foreground")} title={conectado ? "Los eventos llegan en tiempo real" : "Sin tiempo real: se actualiza cada 20 s"}>
                        <Circle size={7} className={cn("fill-current", conectado && "animate-pulse")} /> {conectado ? "En vivo" : "Cada 20 s"}
                    </span>
                    <button type="button" onClick={traer} title="Volver a pedir" className="w-[34px] h-[34px] rounded-lg grid place-items-center bg-muted/60 text-muted-foreground hover:text-foreground"><RefreshCw size={15} className={cn(cargando && "animate-spin")} /></button>
                </div>
            </header>

            {!datos && cargando ? <Cargando texto="Trayendo los eventos…" className="flex-1" />
                : !datos && error ? <ErrorEstado mensaje={error} alReintentar={traer} className="flex-1" />
                    : (
                        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] 2xl:grid-cols-[380px_minmax(0,1fr)_340px] lg:divide-x divide-border">
                            {/* ── La cola ── */}
                            <section aria-label="Cola de casos" className="min-h-0 flex flex-col">
                                <div className="shrink-0 px-3 pt-3 pb-2 flex flex-col gap-2">
                                    <Pestanias valor={estado} opciones={pestanias} alElegir={(v) => { setEstado(v); setSel(null); }} />
                                    <Filtros busqueda={busqueda} alBuscar={setBusqueda} placeholder="Cámara, cliente o tipo" />
                                    {error && <span className="chip-mal inline-flex items-center min-h-7 px-2.5 py-1 rounded-md text-[11.5px]">No se pudo actualizar: {error}</span>}
                                </div>
                                <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
                                    {!casos.length ? (
                                        <Vacio icono={estado === "pendiente" ? CheckCheck : Inbox}
                                            titulo={t ? "Nada coincide con la búsqueda" : estado === "pendiente" ? "No hay eventos sin atender" : "Nada atendido en este rango"}
                                            ayuda={t ? "Probá con el nombre de la cámara o del cliente." : estado === "pendiente" ? `La bandeja está al día${cliente !== TODOS ? " para este cliente" : ""}. Lo que llegue aparece acá solo.` : "Los casos que se decidan van a quedar acá."} />
                                    ) : (
                                        <ul className="flex flex-col gap-1">
                                            {casos.map((c) => <TarjetaCaso key={c.clave} c={c} yo={datos?.yo} nuevo={nuevos.has(c.clave)} activo={c.clave === sel} cliente={clientePorId.get(c.cliente) || null} ahora={ahora} alElegir={() => setSel(c.clave)} alAbrir={() => abrirFicha(c.senales[0])} />)}
                                        </ul>
                                    )}
                                </div>
                                <div className="shrink-0 px-3 py-2 border-t border-border text-[11px] text-muted-foreground tabular-nums">
                                    {casos.length} {casos.length === 1 ? "caso" : "casos"} · {delCliente.length} señales en {RANGOS.find((r) => r.h === horas)?.rotulo}
                                </div>
                            </section>

                            {/* ── El escenario: se decide mirando ── */}
                            <main className="min-h-0 hidden lg:flex flex-col">
                                {caso ? (
                                    <Escenario key={caso.clave} c={caso} yo={datos?.yo || null} esAdmin={!!datos?.esAdmin} eventos={eventos} via={(caso.deviceId && datos?.vias?.[caso.deviceId]) || null} modo={modo} setModo={setModo} cliente={clientePorId.get(caso.cliente) || null} ocupado={ocupado} ahora={ahora}
                                        nota={nota} setNota={setNota} aviso={aviso} alCerrarAviso={() => setAviso(null)} alDecidir={(r) => void decidir(caso, r)} alAbrir={abrirFicha} />
                                ) : (
                                    <div className="flex-1 grid place-items-center">
                                        {aviso ? <div role="status" className={cn("flex items-center gap-2 h-9 px-3 rounded-md text-[12.5px]", aviso.mal ? "chip-mal" : "bg-muted/60")}>{aviso.texto}</div>
                                            : <Vacio icono={ShieldCheck} titulo={estado === "pendiente" ? "Todo atendido" : "Elegí un caso de la cola"} ayuda={estado === "pendiente" ? "Cuando entre un evento se abre acá, con su foto y su video." : "Acá se ve el evento, el vivo y la grabación de su cámara."} />}
                                    </div>
                                )}
                            </main>

                            {/* ── El sitio ── */}
                            <aside aria-label="El sitio" className="min-h-0 overflow-y-auto hidden 2xl:block">
                                {caso ? <Sitio c={caso} cliente={clientePorId.get(caso.cliente) || null} eventos={eventos} alEditar={(c) => void abrirCliente(c)} />
                                    : <Vacio icono={Building2} titulo="El cliente y sus contactos" ayuda="Al elegir un caso se ve de quién es, a quién llamar y qué hacer." className="h-full" />}
                            </aside>
                        </div>
                    )}

            {ficha && (
                <FichaDeteccion det={{
                    id: ficha.id.slice(2), deviceId: ficha.deviceId, deviceName: ficha.camara, type: ficha.tipo, eventType: null, timestamp: ficha.ts,
                    snapshotPath: ficha.foto && !ficha.foto.startsWith("/api/snapshot/") ? ficha.foto : null,
                    acknowledged: ficha.estado === "atendida", ackKind: ficha.resultado === "falsa" ? "false" : ficha.resultado === "real" ? "real" : null,
                    label: ficha.detalle === "Persona" ? "human" : ficha.detalle === "Vehículo" ? "vehicle" : null,
                    dibujo: ficha.dibujo || null,
                }} geom={geom} onClose={() => { setFicha(null); traer(); }} onMarcar={async (id, k) => marcarDeteccion(id, k)} />
            )}
            {editar && <EditarCliente inicial={editar.borrador} asignables={editar.asignables} nombres={editar.nombres} alCerrar={() => setEditar(null)}
                alGuardado={(c) => { setEditar(null); setAviso({ texto: `Cliente «${c.nombre}» guardado` }); traer(); }} />}
        </div>
    );
}

/** Un número del turno, con su nombre. El tono dice estado: rojo si hay algo esperando, ámbar si espera de más. */
function Cifra({ rotulo, icono: I, tono, children }: { rotulo: string; icono: React.ComponentType<{ size?: number; className?: string }>; tono: "mal" | "aviso" | "quieto"; children: React.ReactNode }) {
    return (
        <div className="flex shrink-0 items-center gap-2.5 h-[46px] pl-3 pr-4 rounded-[10px] bg-muted/40">
            <I size={15} className={cn("shrink-0", tono === "mal" ? "tono-mal" : tono === "aviso" ? "tono-aviso" : "text-muted-foreground")} />
            <div className="leading-tight">
                <dd className={cn("text-[17px] font-bold tabular-nums tracking-tight", tono === "mal" ? "tono-mal" : tono === "aviso" ? "tono-aviso" : "text-foreground")}>{children}</dd>
                <dt className="text-[10.5px] font-medium text-muted-foreground whitespace-nowrap">{rotulo}</dt>
            </div>
        </div>
    );
}

function Captura({ src, className }: { src: string | null; className?: string }) {
    const [ok, setOk] = useState(true);
    useEffect(() => { setOk(true); }, [src]);
    if (!src || !ok) return <span className={cn("grid place-items-center bg-muted/50 text-muted-foreground/50", className)}><ImageOff size={15} /></span>;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" loading="lazy" onError={() => setOk(false)} className={cn("object-cover bg-black", className)} />;
}

function TarjetaCaso({ c, activo, nuevo, cliente, ahora, yo, alElegir, alAbrir }: { c: Caso; nuevo?: boolean; yo?: string | null; activo: boolean; cliente: ClienteBandeja | null; ahora: number; alElegir: () => void; alAbrir: () => void }) {
    const e = c.senales[0];
    const I = ICONO_FUENTE[origenDe(e)];
    const pendiente = c.estado === "pendiente";
    const dueno = (c.senales.find((s) => s.estado === "pendiente") as { dueno?: string | null } | undefined)?.dueno || null;
    const espera = ahora - new Date(e.ts).getTime();
    const recien = pendiente && espera < RECIEN_MS;
    const ref = useRef<HTMLLIElement>(null);
    useEffect(() => { if (activo) ref.current?.scrollIntoView({ block: "nearest" }); }, [activo]);
    const conFoto = c.senales.find((s) => s.foto)?.foto || null;
    return (
        <li ref={ref} className={cn(nuevo && "oa-caso-nuevo")}>
            <button type="button" onClick={alElegir} onDoubleClick={alAbrir} aria-current={activo ? "true" : undefined}
                className={cn("group relative w-full flex items-stretch gap-3 p-2 pl-3 rounded-[10px] text-left transition-colors overflow-hidden",
                    activo ? "bg-muted" : "hover:bg-muted/50", recien && !activo && "bg-[var(--mal-suave)]")}>
                {/* De quién es, de un vistazo: el color del cliente en el borde. */}
                <span aria-hidden className={cn("absolute left-0 inset-y-2 w-[3px] rounded-full", !cliente?.color && "bg-muted-foreground/30")} style={cliente?.color ? { backgroundColor: cliente.color } : undefined} />
                <span className="relative shrink-0">
                    <Captura src={fotoDe(conFoto, 320)} className="h-[62px] w-[110px] rounded-md" />
                    {c.senales.length > 1 && <span className="absolute right-1 bottom-1 h-[18px] min-w-[18px] px-1 rounded bg-black/70 text-white text-[10.5px] font-bold tabular-nums grid place-items-center">{c.senales.length}</span>}
                </span>
                <span className="min-w-0 flex-1 flex flex-col justify-between py-0.5">
                    <span className="flex items-center gap-1.5 min-w-0">
                        <I size={13} className={cn("shrink-0", pendiente ? (e.tono === "mal" ? "tono-mal" : e.tono === "aviso" ? "tono-aviso" : "tono-info") : "text-muted-foreground")} />
                        <span className="truncate text-[13px] font-semibold leading-tight">{e.titulo}</span>
                        {e.detalle === "Persona" ? <UserRound size={12} className="shrink-0 text-muted-foreground" aria-label="Persona" /> : e.detalle === "Vehículo" ? <CarFront size={12} className="shrink-0 text-muted-foreground" aria-label="Vehículo" /> : null}
                    </span>
                    <span className="truncate text-[12px] text-foreground/80">{e.camara || "Sin cámara"}</span>
                    <span className="flex items-center gap-2 min-w-0 text-[11px] text-muted-foreground">
                        <span className="truncate">{cliente?.nombre || "Sin cliente"}</span>
                        {pendiente && dueno && <span className={cn("shrink-0 max-w-[90px] truncate rounded px-1.5 text-[10px] font-bold", dueno === yo ? "bg-[color-mix(in_oklab,var(--accion)_16%,transparent)] text-[var(--accion)]" : "bg-muted text-muted-foreground")} title={dueno === yo ? "Lo tenés vos" : `Lo atiende ${dueno}`}>{dueno === yo ? "Mío" : dueno}</span>}
                        <span className="ml-auto shrink-0 tabular-nums">
                            {pendiente ? <span className={cn(espera > ESPERA_LARGA_MS && "tono-aviso font-semibold")}>hace {duracion(espera)}</span>
                                : <span className={cn(e.resultado === "real" && "tono-mal font-semibold")}>{e.resultado === "real" ? "Real" : e.resultado === "falsa" ? "Falsa" : "Atendida"} · {hora(e.ts, false)}</span>}
                        </span>
                    </span>
                </span>
            </button>
        </li>
    );
}

/** El centro de la pantalla: el evento, el vivo y la grabación en el mismo lugar, y la decisión abajo. */
function Escenario({ c, yo, esAdmin, eventos, via, modo, setModo, cliente, ocupado, ahora, nota, setNota, aviso, alCerrarAviso, alDecidir, alAbrir }: {
    yo: string | null; esAdmin: boolean; c: Caso; /** Todos los eventos de la ventana: de ahí salen los anteriores de esta cámara. */ eventos: Evento[]; via: Via | null; modo: Modo; setModo: (m: Modo) => void; cliente: ClienteBandeja | null; ocupado: boolean; ahora: number;
    nota: string; setNota: (s: string) => void; aviso: { texto: string; mal?: boolean } | null; alCerrarAviso: () => void;
    alDecidir: (r: "real" | "falsa") => void; alAbrir: (e: Evento) => void;
}) {
    const [i, setI] = useState(() => Math.max(0, c.senales.findIndex((s) => s.foto)));
    const e = c.senales[i] || c.senales[0];
    // De quién es el caso (colas de operadores, 14/12): lo que tiene otro no se decide desde acá.
    const duenoCaso = (c.senales.find((s) => s.estado === "pendiente") as { dueno?: string | null } | undefined)?.dueno || null;
    const ajeno = !!duenoCaso && duenoCaso !== yo;
    /* Los anteriores de esta misma cámara (con foto), del más nuevo al más viejo: «¿es lo mismo de siempre?» se contesta mirando. */
    const anteriores = useMemo(() => {
        const mios = new Set(c.senales.map((x) => x.id));
        return !e.deviceId ? [] : eventos.filter((x) => x.deviceId === e.deviceId && !mios.has(x.id) && x.foto && new Date(x.ts).getTime() < new Date(e.ts).getTime())
            .sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime()).slice(0, 8);
    }, [eventos, c.senales, e.deviceId, e.ts]);
    /** Un anterior abierto en grande sobre el escenario, para comparar. */
    const [comparar, setComparar] = useState<Evento | null>(null);
    useEffect(() => { setComparar(null); }, [e.id]);
    /* El entorno del evento: las vecinas de visual track de su cámara, con la foto de ese instante. */
    const [vecinas, setVecinas] = useState<VecinaEntorno[]>([]);
    /** La vecina que se está mirando en vivo en el escenario, si se eligió alguna. */
    const [mirando, setMirando] = useState<{ id: string; nombre: string } | null>(null);
    useEffect(() => {
        setVecinas([]); setMirando(null);
        if (!e.deviceId || e.tipo === "CENTRAL") return;
        let vivo = true;
        fetch(`/api/intrusion/entorno?det=${encodeURIComponent(e.id)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
            .then((j) => { if (vivo && j && Array.isArray(j.vecinas)) setVecinas(j.vecinas); }).catch(() => { });
        return () => { vivo = false; };
    }, [e.id, e.deviceId, e.tipo]);
    const I = ICONO_FUENTE[origenDe(e)];
    const esCentral = e.tipo === "CENTRAL";
    const pendiente = c.estado === "pendiente";
    const pendientes = c.senales.filter((s) => s.estado === "pendiente").length;
    const conCamara = !!e.deviceId && !esCentral;
    /** Hay algo que poner debajo de la imagen: vecinas, la cámara ahora o eventos anteriores. */
    const conContexto = conCamara || vecinas.length > 0 || anteriores.length > 0;
    const modos: { v: Modo; rotulo: string; icono: typeof Video; tecla: string; si: boolean }[] = [
        { v: "evento", rotulo: "Evento", icono: ImageIcon, tecla: "1", si: true },
        { v: "vivo", rotulo: "En vivo", icono: Video, tecla: "2", si: conCamara },
        { v: "grabacion", rotulo: "Grabación", icono: History, tecla: "3", si: conCamara },
    ];
    return (
        <div className="flex-1 min-h-0 flex flex-col">
            {/*
              * El escenario (3/12, Mauricio: «tiene marcos arriba y abajo, pretendo que no estén; datos
              * overlay; las mini capturas abajo»). La imagen manda: una sola caja 16:9 —la proporción de las
              * cámaras— tan grande como entre, sin bandas. Encima de ella van los datos del evento, las
              * solapas y las señales del caso; debajo, si la cámara tiene vecinas de visual track, su
              * entorno en ese mismo instante.
              */}
            <div className="flex-1 min-h-0 px-5 pt-3 flex flex-col items-center gap-2.5" style={{ containerType: "size" }}>
                <div className="sombra-captura relative shrink-0 rounded-[14px] overflow-hidden bg-black"
                    style={{ width: `min(100cqw, calc((100cqh - ${conContexto ? 150 : 12}px) * 16 / 9))`, aspectRatio: "16 / 9" }}>
                    {mirando ? <VistaVivo key={mirando.id} deviceId={mirando.id} via={via} />
                        : comparar ? (
                            <button type="button" onClick={() => setComparar(null)} className="absolute inset-0 block w-full" aria-label="Volver al evento">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={fotoDe(comparar.foto, 1280) || ""} alt="" className="absolute inset-0 h-full w-full object-contain" />
                                <span className="absolute left-3 top-[62px] inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-black/60 text-white/90 text-[11.5px] font-semibold"><History size={12} /> Anterior de esta cámara · {hora(comparar.ts)} · {comparar.resultado === "real" ? "fue real" : comparar.resultado === "falsa" ? "fue falsa alarma" : comparar.estado === "pendiente" ? "sin atender" : "atendido"} · tocá para volver</span>
                            </button>
                        ) : <>
                            {modo === "evento" && <VistaEvento e={e} alAbrir={() => alAbrir(e)} conTira={c.senales.length > 1} />}
                            {modo === "vivo" && e.deviceId && <VistaVivo deviceId={e.deviceId} via={via} />}
                            {modo === "grabacion" && e.deviceId && <div className="absolute inset-x-0 bottom-0 top-[58px]"><GrabacionVisor deviceId={e.deviceId} camara={e.camara} instanteMs={new Date(e.ts).getTime()} poster={fotoDe(e.foto, 960)} entrada="simple" /></div>}
                        </>}

                    {/* Los datos del evento, sobre la imagen. */}
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2.5 px-3.5 pt-3 pb-8 bg-gradient-to-b from-black/75 via-black/35 to-transparent text-white">
                        <span className={cn("grid place-items-center h-9 w-9 rounded-[10px] shrink-0", pendiente ? "pleno-mal" : "bg-white/15")}><I size={17} /></span>
                        <div className="min-w-0 flex-1 visor-sombra-texto">
                            <h2 className="truncate text-[15.5px] font-bold tracking-tight leading-tight">{mirando ? mirando.nombre : e.titulo}{!mirando && e.detalle ? <span className="font-medium text-white/75"> · {e.detalle}</span> : null}{mirando ? <span className="font-medium text-white/75"> · entorno de {e.camara || "la cámara"}</span> : null}</h2>
                            <p className="truncate text-[12px] text-white/80">{e.camara || "Sin cámara"}{cliente ? ` · ${cliente.nombre}` : ""} · <span className="tabular-nums">{hora(e.ts)}</span>{pendiente ? <span className="tabular-nums font-semibold"> · espera hace {duracion(ahora - new Date(c.senales[0].ts).getTime())}</span> : null}</p>
                        </div>
                        <div className="pointer-events-auto inline-flex h-[34px] items-center rounded-lg bg-black/55 backdrop-blur-sm p-0.5 shrink-0" role="tablist" aria-label="Qué se mira">
                            {modos.filter((m) => m.si).map((m) => (
                                <button key={m.v} type="button" role="tab" aria-selected={!mirando && modo === m.v} onClick={() => { setMirando(null); setModo(m.v); }} title={`${m.rotulo} (${m.tecla})`}
                                    className={cn("h-[30px] px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors", !mirando && modo === m.v ? "bg-white text-black" : "text-white/80 hover:text-white")}>
                                    <m.icono size={13} /> {m.rotulo}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Las señales del caso, abajo, sobre la imagen. */}
                    {c.senales.length > 1 && !mirando && modo !== "grabacion" && (
                        <div className="absolute left-3 bottom-3 max-w-[calc(100%-24px)] flex items-center gap-1.5 rounded-[10px] bg-black/55 backdrop-blur-sm p-1.5" aria-label="Las señales del caso">
                            <span className="shrink-0 px-1 text-[10.5px] font-bold text-white/85 tabular-nums">{c.senales.length} señales</span>
                            <div className="flex gap-1.5 overflow-x-auto">
                                {c.senales.map((x, n) => (
                                    <button key={x.id} type="button" onClick={() => { setI(n); setModo("evento"); }} aria-current={n === i ? "true" : undefined}
                                        className={cn("relative shrink-0 rounded-md overflow-hidden transition-opacity", n === i ? "ring-2 ring-white" : "opacity-65 hover:opacity-100")}>
                                        <Captura src={fotoDe(x.foto, 200)} className="h-[40px] w-[71px]" />
                                        <span className="absolute inset-x-0 bottom-0 bg-black/65 text-white text-[9.5px] font-semibold tabular-nums text-center leading-[13px]">{hora(x.ts)}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                {/*
                  * El contexto, debajo de la imagen y ocupando lo que queda (3/12, Mauricio: «dejaste un
                  * espacio feo debajo del video»): el entorno de visual track en ese instante, cómo está
                  * la cámara AHORA, y sus eventos anteriores para comparar de un vistazo.
                  */}
                {conContexto && (
                    <div className="w-full min-h-0 flex-1 flex gap-2.5 overflow-x-auto pb-0.5">
                        {vecinas.map((v) => <Vecina key={v.id} v={v} activa={mirando?.id === v.id} alElegir={() => { setComparar(null); setMirando((m) => (m?.id === v.id ? null : { id: v.id, nombre: v.nombre })); }} />)}
                        {e.deviceId && !esCentral && modo !== "vivo" && !mirando && (
                            <button type="button" onClick={() => { setComparar(null); setModo("vivo"); }} title="Cómo está la cámara ahora · tocá para verla en grande (2)"
                                className="group relative h-full min-h-[96px] aspect-video shrink-0 rounded-[10px] overflow-hidden bg-black hover:ring-2 hover:ring-border">
                                <MiniVivo deviceId={e.deviceId} />
                                <span className="absolute left-2 top-2 inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-black/60 text-white text-[10.5px] font-bold"><Circle size={6} className="fill-current tono-mal animate-pulse" /> AHORA</span>
                            </button>
                        )}
                        {anteriores.map((a) => (
                            <button key={a.id} type="button" onClick={() => { setMirando(null); setModo("evento"); setComparar((x) => (x?.id === a.id ? null : a)); }} aria-pressed={comparar?.id === a.id} title="Un evento anterior de esta cámara: tocá para verlo en grande y comparar"
                                className={cn("relative h-full min-h-[96px] aspect-video shrink-0 rounded-[10px] overflow-hidden bg-muted dark:bg-black", comparar?.id === a.id ? "ring-2 ring-[var(--accion)]" : "hover:ring-2 hover:ring-border")}>
                                <Captura src={fotoDe(a.foto, 480)} className="absolute inset-0 h-full w-full" />
                                <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 px-2 pt-5 pb-1.5 bg-gradient-to-t from-black/80 to-transparent text-white text-[11px] font-semibold">
                                    <span className="tabular-nums">{hora(a.ts, false)}</span>
                                    <span className={cn("ml-auto shrink-0 text-[10px] font-bold", a.resultado === "real" && "tono-mal")}>{a.resultado === "real" ? "REAL" : a.resultado === "falsa" ? "Falsa" : a.estado === "pendiente" ? "Sin atender" : "Atendido"}</span>
                                </span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* La decisión, siempre en el mismo lugar. */}
            <div className="shrink-0 px-5 py-3 flex items-end gap-3">
                {aviso ? (
                    <div role="status" className={cn("flex-1 min-w-0 flex items-center gap-2 h-10 px-3 rounded-md text-[12.5px]", aviso.mal ? "chip-mal" : "bg-muted/60")}>
                        <span className="flex-1 truncate">{aviso.texto}</span>
                        <button type="button" onClick={alCerrarAviso} aria-label="Cerrar" className="text-muted-foreground hover:text-foreground"><X size={14} /></button>
                    </div>
                ) : pendiente && !esCentral ? (
                    <Textarea value={nota} onChange={(ev) => setNota(ev.target.value)} maxLength={1000} rows={1} placeholder="Nota para la bitácora (opcional)" aria-label="Nota para la bitácora" className="flex-1 min-h-10 h-10 resize-none py-2.5 text-[12.5px]" />
                ) : (
                    <p className="flex-1 min-w-0 truncate text-[12.5px] text-muted-foreground">{esCentral ? "Un evento de central se trata en su ficha, con cierre y texto." : `${e.resultado === "real" ? "Marcado real" : e.resultado === "falsa" ? "Marcado falsa alarma" : "Atendido"}${e.atendidaPor ? ` por ${e.atendidaPor}` : ""}${e.nota ? ` · «${e.nota}»` : ""}`}</p>
                )}
                {pendiente && !esCentral && ajeno && <span className="shrink-0 rounded-lg bg-muted px-2.5 py-2 text-[12px] font-semibold" title="Este cliente está tomado: sus eventos le llegan a ese operador">Lo atiende {duenoCaso}</span>}
                {pendiente && !esCentral && duenoCaso !== yo && (!ajeno || esAdmin) && <Button variant="outline" className="h-10" title={ajeno ? "Como administrador podés tomárselo; queda registrado" : "Queda a tu nombre: toma al cliente entero, aparece en «Mis casos» y tus compañeros ven que lo tenés vos (T)"}
                    onClick={() => { void tomarGestion(c.senales[0].id, c.senales[0].deviceId).then((r) => { if (r && !r.ok && r.motivo) toast.error(r.motivo); window.dispatchEvent(new Event("oa-mis-casos")); }); }}><Hand size={15} /> {ajeno ? "Tomárselo" : "Tomar"}</Button>}
                {!esCentral && <BotonDisuadir camaraId={e.deviceId} clave={c.senales[0].id} />}
                <Button variant="outline" className="h-10" onClick={() => alAbrir(e)} title="La ficha completa de la detección (Enter)"><FileText size={15} /> Ficha</Button>
                {esCentral ? (pendiente && <Button className="h-10 pleno-mal hover:brightness-110" onClick={() => alAbrir(e)}><Check size={15} /> Tratar evento</Button>)
                    : pendiente ? (<>
                        <Button variant="outline" className="h-10 min-w-[150px]" disabled={ocupado || (ajeno && !esAdmin)} onClick={() => alDecidir("falsa")}>{ocupado ? <Loader2 size={15} /> : <X size={15} />} Falsa alarma <Tecla>F</Tecla></Button>
                        <Button className="h-10 min-w-[150px] pleno-mal hover:brightness-110" disabled={ocupado || (ajeno && !esAdmin)} onClick={() => alDecidir("real")}><Check size={15} /> Es real{pendientes > 1 ? ` (${pendientes})` : ""} <Tecla claro>R</Tecla></Button>
                    </>) : null}
            </div>
        </div>
    );
}

/** La cámara ahora, en chico y sin controles: el subflujo, que abre en menos de un segundo. */
function MiniVivo({ deviceId }: { deviceId: string }) {
    const video = useRef<HTMLVideoElement>(null);
    const [listo, setListo] = useState(false);
    useEffect(() => {
        const v = video.current; if (!v) return;
        setListo(false);
        const anda = () => setListo(true);
        v.addEventListener("playing", anda);
        // Espera un instante: quien pasa de un caso a otro con las flechas no abre un vivo por cada uno.
        let cortar: (() => void) | null = null;
        const t = setTimeout(() => { cortar = montarVivo(v, deviceId, 4, "sd"); }, 700);
        return () => { clearTimeout(t); v.removeEventListener("playing", anda); if (cortar) cortar(); };
    }, [deviceId]);
    return (<>
        <video ref={video} muted playsInline autoPlay className={cn("absolute inset-0 h-full w-full object-fill transition-opacity", listo ? "opacity-100" : "opacity-0")} />
        {!listo && <span className="absolute inset-0 grid place-items-center text-white/50"><Loader2 size={16} className="animate-spin" /></span>}
    </>);
}

type VecinaEntorno = { id: string; nombre: string; foto: string; respaldo: string };

/** Una cámara vecina del evento: su foto de ese instante; al tocarla, su vivo en el escenario. */
function Vecina({ v, activa, alElegir }: { v: VecinaEntorno; activa: boolean; alElegir: () => void }) {
    // Primero la foto guardada al llegar el evento; si no está, la de la grabación (tarda unos segundos).
    const [paso, setPaso] = useState<0 | 1 | 2>(0);
    const [lista, setLista] = useState(false);
    useEffect(() => { setPaso(0); setLista(false); }, [v.foto]);
    return (
        <button type="button" onClick={alElegir} aria-pressed={activa} title={activa ? "Volver al evento" : `Ver en vivo ${v.nombre}`}
            className={cn("group relative h-full min-h-[96px] aspect-video shrink-0 rounded-[10px] overflow-hidden bg-muted dark:bg-black transition-shadow", activa ? "ring-2 ring-[var(--accion)]" : "hover:ring-2 hover:ring-border")}>
            {paso < 2 ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={paso} src={paso === 0 ? (conAncho(v.foto, 480) || v.foto) : v.respaldo} alt="" loading="eager" decoding="async" onLoad={() => setLista(true)} onError={() => { setLista(false); setPaso((p) => (p === 0 ? 1 : 2)); }}
                    className={cn("absolute inset-0 h-full w-full object-fill transition-opacity", lista ? "opacity-100" : "opacity-0")} />
            ) : <span className="absolute inset-0 grid place-items-center text-muted-foreground"><ImageOff size={18} /></span>}
            {!lista && paso < 2 && <span className="absolute inset-0 grid place-items-center text-muted-foreground"><Loader2 size={16} className="animate-spin" /></span>}
            <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 px-2 pt-5 pb-1.5 bg-gradient-to-t from-black/80 to-transparent text-white text-[11px] font-semibold">
                <span className="truncate">{v.nombre}</span>
                <span className="ml-auto shrink-0 inline-flex items-center gap-1 text-[10px] font-bold opacity-0 group-hover:opacity-100 transition-opacity"><Video size={11} /> {activa ? "Volver" : "Vivo"}</span>
            </span>
        </button>
    );
}

function Tecla({ children, claro }: { children: React.ReactNode; claro?: boolean }) {
    return <kbd className={cn("ml-1 h-[18px] min-w-[18px] px-1 rounded text-[10px] font-bold grid place-items-center", claro ? "bg-white/20 text-white" : "bg-muted text-muted-foreground")}>{children}</kbd>;
}

/** La foto del evento y, encima cuando llega, los segundos de antes en loop (lib/clip-evento). */
function VistaEvento({ e, alAbrir, conTira }: { e: Evento; alAbrir: () => void; /** Hay tira de señales abajo: la barra del video va más arriba. */ conTira?: boolean }) {
    const foto = fotoDe(e.foto, 1280);
    const [ok, setOk] = useState(true);
    useEffect(() => { setOk(true); }, [foto]);
    const conClip = !!e.deviceId && e.tipo !== "CENTRAL";
    const c = useClipEvento({ id: e.id, deviceId: e.deviceId, instante: e.ts, activo: conClip });
    const enVideo = c.clipOn && c.clip.estado === "listo" && c.clipVisible;
    // La analítica se dibuja sobre una caja que mide lo mismo que la imagen: por eso hace falta su proporción.
    const [proporcion, setProporcion] = useState(16 / 9);
    const [capa, setCapa] = useState(true);
    const conDibujo = hayDibujo(e.dibujo);
    /*
     * El video del evento, en bucle y un poco acelerado, diciendo en qué instante está (1/12,
     * Mauricio: «que las fotos pasen rápido y se vea qué parte toca de la intrusión; quiero saber en
     * qué momento fue capturado»). El clip arranca `antes` segundos antes del evento: con eso se sabe
     * la hora de cada cuadro, se marca el instante del evento en la barra, y el recuadro del objeto
     * se dibuja sólo al pasar por ese instante, que es cuando el equipo lo midió.
     */
    const peli = useRef<HTMLVideoElement>(null);
    const [pos, setPos] = useState({ t: 0, dur: 0 });
    const antes = c.ventana.antes;
    useEffect(() => {
        if (!enVideo) return;
        let cuadro = 0;
        const paso = () => { const v = peli.current; if (v) setPos((p) => (Math.abs(p.t - v.currentTime) > 0.04 || p.dur !== (v.duration || 0) ? { t: v.currentTime, dur: Number.isFinite(v.duration) ? v.duration : 0 } : p)); cuadro = requestAnimationFrame(paso); };
        cuadro = requestAnimationFrame(paso);
        return () => cancelAnimationFrame(cuadro);
    }, [enVideo]);
    const enElEvento = enVideo && Math.abs(pos.t - antes) < 0.45;
    const horaCuadro = enVideo ? new Date(new Date(e.ts).getTime() + (pos.t - antes) * 1000) : null;
    const cajaVideo = e.dibujo?.cajaEvento || e.dibujo?.caja || null;
    return (
        <button type="button" onClick={alAbrir} className="group absolute inset-0 block w-full" aria-label="Abrir la ficha de la detección">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {foto && ok ? <img key={foto} src={foto} alt="" className="absolute inset-0 h-full w-full object-contain" onError={() => setOk(false)} onLoad={(ev) => { const i = ev.currentTarget; if (i.naturalWidth) setProporcion(i.naturalWidth / i.naturalHeight); }} />
                : !enVideo && <span className="absolute inset-0 grid place-items-center text-muted-foreground"><span className="flex flex-col items-center gap-2 text-[12.5px]"><ImageOff size={24} />Este evento llegó sin foto{conClip ? ". Probá con «En vivo» o «Grabación»." : "."}</span></span>}
            {c.clipOn && c.clip.estado === "listo" && c.clip.url && (
                /*
                 * El video va en la MISMA caja que la foto y la llena (2/12, Mauricio: «como doble, uno
                 * encima del otro»). El clip de algunos canales sale del flujo secundario, que es
                 * anamórfico (704×576 para una imagen 16:9): «contenido» quedaba más angosto y más alto
                 * que la foto, y se veían las dos a la vez. Sin foto, ese 704×576 se muestra en 16:9.
                 */
                <span className="pointer-events-none absolute inset-0 grid place-items-center" style={{ containerType: "size" }}>
                    <span className="relative block bg-black" style={{ width: `min(100cqw, calc(100cqh * ${proporcion}))`, height: `min(100cqh, calc(100cqw / ${proporcion}))`, opacity: c.clipVisible ? 1 : 0, transition: "opacity .5s" }}>
                        <video key={c.clip.url} ref={peli} src={c.clip.url} autoPlay muted loop playsInline onPlaying={() => c.setClipVisible(true)} onError={() => c.setClipVisible(false)}
                            onLoadedData={(ev) => { try { ev.currentTarget.playbackRate = 1.5; } catch { } }}
                            onLoadedMetadata={(ev) => { const v = ev.currentTarget; if (!(foto && ok) && v.videoWidth && v.videoHeight) { const r = v.videoWidth / v.videoHeight; setProporcion(r > 1.15 && r < 1.3 ? 16 / 9 : r); } }}
                            className="absolute inset-0 h-full w-full object-fill" />
                    </span>
                </span>
            )}
            {conDibujo && capa && (foto && ok || enVideo) && (
                /* Una caja del tamaño exacto de la imagen (que va «contenida»): el ancho o el alto que entre, según la proporción. */
                <span className="pointer-events-none absolute inset-0 grid place-items-center" style={{ containerType: "size" }}>
                    <span className="relative block" style={{ width: `min(100cqw, calc(100cqh * ${proporcion}))`, height: `min(100cqh, calc(100cqw / ${proporcion}))` }}>
                        <CapaAnalitica dibujo={enVideo ? { ...e.dibujo!, caja: enElEvento ? cajaVideo : null } : e.dibujo!} conCaja={!enVideo || enElEvento} />
                    </span>
                </span>
            )}
            {conDibujo && (
                <span role="switch" aria-checked={capa} tabIndex={0} onClick={(ev) => { ev.stopPropagation(); setCapa((v) => !v); }} onKeyDown={(ev) => { if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); setCapa((v) => !v); } }}
                    className={cn("absolute right-3 top-[62px] inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-semibold cursor-pointer", capa ? "bg-white text-black" : "bg-black/60 text-white/85")} title="Mostrar u ocultar lo que detectó la analítica">
                    <ScanEye size={13} /> Analítica
                </span>
            )}
            {conClip && (
                <span className="absolute left-3 top-[62px] inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-black/60 text-white/90 text-[11.5px] font-semibold">
                    {enVideo ? <><Circle size={7} className="fill-current tono-mal" /> Video del evento</> : c.clipOn && c.clip.estado === "cargando" ? <><Loader2 size={12} /> Trayendo el video…</> : <><ImageIcon size={12} /> Foto del evento{c.clipOn && c.clip.estado === "sin" ? ` · sin video: ${c.clip.motivo || "no se pudo traer"}` : ""}</>}
                </span>
            )}
            {enVideo && horaCuadro && pos.dur > 0 && (
                <span className={cn("pointer-events-none absolute inset-x-3 flex items-center gap-2.5 h-8 pl-2.5 pr-3 rounded-md bg-black/65 text-white", conTira ? "bottom-[72px]" : "bottom-3")}>
                    <span className={cn("shrink-0 text-[12.5px] font-bold tabular-nums", enElEvento && "tono-mal")}>{horaCuadro.toLocaleTimeString("es-UY", { hour12: false })}<span className="opacity-70">.{Math.floor(horaCuadro.getMilliseconds() / 100)}</span></span>
                    <span className="relative flex-1 h-1 rounded-full bg-white/25">
                        <span className="absolute inset-y-0 left-0 rounded-full bg-white/85" style={{ width: `${Math.min(100, (pos.t / pos.dur) * 100)}%` }} />
                        {/* El instante del evento: la marca roja. */}
                        <span className="absolute -top-1.5 h-4 w-[3px] -translate-x-1/2 rounded-full pleno-mal" style={{ left: `${Math.min(100, (antes / pos.dur) * 100)}%` }} />
                    </span>
                    <span className={cn("shrink-0 text-[11px] font-semibold", enElEvento ? "tono-mal" : "text-white/70")}>{enElEvento ? "Instante del evento" : pos.t < antes ? `${(antes - pos.t).toFixed(1)} s antes` : `${(pos.t - antes).toFixed(1)} s después`}</span>
                </span>
            )}
            <span className={cn("pointer-events-none absolute right-3 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-black/60 text-white text-[11.5px] font-semibold opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity", enVideo ? (conTira ? "bottom-[112px]" : "bottom-14") : "bottom-3")}><FileText size={13} /> Ver ficha completa</span>
        </button>
    );
}

/** El vivo de la cámara del evento, con el mismo montaje que el resto de la aplicación (lib/vivo). */
function VistaVivo({ deviceId, via }: { deviceId: string; via: Via | null }) {
    // Por dónde viene este video: se dice siempre, para saber qué mirar si no llega.
    const soloP2P = via?.via === "p2p";
    const video = useRef<HTMLVideoElement>(null);
    const [estado, setEstado] = useState<"cargando" | "listo" | "error">("cargando");
    /*
     * Abre por el subflujo, que arranca en un segundo; la alta calidad se elige con el botón. Medido
     * el 1/12 en este grabador: hay cámaras cuyo flujo principal entrega un cuadro cada varios
     * segundos (por cualquier camino, y así quedan grabadas), y abrir por ahí era lo que se veía
     * «robótico». El subflujo de esas mismas cámaras anda a 10 por segundo.
     */
    const [hd, setHd] = useState(false);
    const [apretado, setApretado] = useState(false);
    useEffect(() => { setHd(false); }, [deviceId]);
    useEffect(() => {
        const v = video.current; if (!v) return;
        setEstado("cargando");
        // Un subflujo 704×576 es la escena panorámica apretada: se estira a 16:9, como lo muestra el grabador.
        const medir = () => { const r = v.videoHeight ? v.videoWidth / v.videoHeight : 0; setApretado(r > 1.1 && r < 1.34); };
        const listo = () => { medir(); setEstado("listo"); }, mal = () => setEstado("error");
        v.addEventListener("playing", listo); v.addEventListener("error", mal); v.addEventListener("resize", medir);
        const cortar = montarVivo(v, deviceId, 4, hd ? "hd" : "sd");
        const espera = setTimeout(() => setEstado((s) => (s === "cargando" ? "error" : s)), 25_000);
        return () => { clearTimeout(espera); v.removeEventListener("playing", listo); v.removeEventListener("error", mal); v.removeEventListener("resize", medir); cortar(); };
    }, [deviceId, hd]);
    return (
        <>
            <div className="absolute inset-0 grid place-items-center" style={{ containerType: "size" }}>
                <video ref={video} muted playsInline autoPlay className={cn(apretado ? "object-fill" : "h-full w-full object-contain", estado !== "listo" && "invisible")}
                    style={apretado ? { width: "min(100cqw, calc(100cqh * 16 / 9))", height: "min(100cqh, calc(100cqw * 9 / 16))" } : undefined} />
            </div>
            {estado === "listo" && <span className="absolute left-3 top-[62px] inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-black/60 text-white/90 text-[11.5px] font-semibold"><Circle size={7} className="fill-current tono-mal animate-pulse" /> En vivo</span>}
            <span className="absolute right-3 top-[62px] inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-black/60 text-white/90 text-[11.5px] font-semibold" title={soloP2P ? "El video viaja por el canal que el grabador abrió hacia el centro (P2P), sin llegar al sitio." : "OmniAccess va a buscar el video al sitio (RTSP por el grabador)."}>
                <RadioTower size={12} /> {soloP2P ? "Vía P2P" : "Vía directa"}{via?.respaldoP2P ? " · P2P de respaldo para eventos" : ""}
            </span>
            <button type="button" onClick={() => setHd((x) => !x)} aria-pressed={hd} title={hd ? "Volver al subflujo (más fluido)" : "Pasar a la alta calidad"}
                className={cn("absolute right-3 top-[98px] h-7 px-2.5 rounded-md text-[11.5px] font-bold tracking-wide transition-colors", hd ? "bg-white text-black" : "bg-black/60 text-white/90 hover:bg-black/75")}>{hd ? "HD" : "SD"}</button>
            {estado === "cargando" && (
                <div role="status" className="oa-carga-asoma absolute inset-0 grid place-items-center bg-background"><div className="flex flex-col items-center gap-3 text-foreground"><IsotipoAnimado size={56} className="text-[var(--accion)]" titulo="Conectando el vivo" /><span className="text-[11px] font-bold tracking-[0.32em] pl-[0.32em]">OMNIACCESS</span><span className="text-[12.5px] font-medium text-muted-foreground">Conectando el vivo…</span></div></div>
            )}
            {estado === "error" && (
                <div className="absolute inset-0 grid place-items-center bg-background"><div className="flex max-w-[320px] flex-col items-center gap-2 text-center"><VideoOff size={22} className="text-muted-foreground" /><span className="text-[13px] font-semibold text-foreground">{soloP2P ? "No llega el vivo por P2P" : "No llega video de esta cámara"}</span><span className="text-[11.5px] text-muted-foreground">{soloP2P ? "El video de este grabador viaja por P2P. " : ""}Puede estar sin señal en el sitio. Mirá la foto del evento o probá con la grabación.</span></div></div>
            )}
        </>
    );
}

function Rotulo({ icono: I, children, accion }: { icono: React.ComponentType<{ size?: number; className?: string }>; children: React.ReactNode; accion?: React.ReactNode }) {
    return <div className="flex items-center gap-2 mb-2"><I size={13} className="text-muted-foreground shrink-0" /><span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{children}</span>{accion && <span className="ml-auto">{accion}</span>}</div>;
}

/** Al costado: de quién es, a quién llamar, qué hacer, y cómo viene esa cámara hoy. */
function Sitio({ c, cliente, eventos, alEditar }: { c: Caso; cliente: ClienteBandeja | null; eventos: Evento[]; alEditar: (c: ClienteBandeja) => void }) {
    const f = cliente?.ficha;
    const cargado = cliente?.origen === "cargado";
    const tel = (t: string) => `tel:${t.replace(/[^\d+]/g, "")}`;
    // La actividad de ESTA cámara en las últimas 24 h, por hora: una cámara que avisa todo el día no se mira igual.
    const actividad = useMemo(() => {
        const desde = Date.now() - 24 * 3600_000;
        const suyos = eventos.filter((e) => e.deviceId && e.deviceId === c.deviceId && new Date(e.ts).getTime() >= desde);
        const porHora = Array.from({ length: 24 }, () => 0);
        for (const e of suyos) { const h = Math.min(23, Math.floor((new Date(e.ts).getTime() - desde) / 3600_000)); porHora[h]++; }
        return { total: suyos.length, reales: suyos.filter((e) => e.resultado === "real").length, falsas: suyos.filter((e) => e.resultado === "falsa").length, porHora, max: Math.max(1, ...porHora) };
    }, [eventos, c.deviceId]);
    return (
        <div className="flex flex-col gap-5 p-4">
            <section>
                <Rotulo icono={Building2} accion={cliente && cliente.origen !== "ninguno" ? <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => alEditar(cliente)}><Pencil size={13} /> {cargado ? "Editar" : "Crear cliente"}</Button> : undefined}>Cliente</Rotulo>
                <div className="flex items-center gap-2.5">
                    <span className={cn("h-3 w-3 rounded-full shrink-0", !cliente?.color && "bg-muted-foreground/40")} style={cliente?.color ? { backgroundColor: cliente.color } : undefined} />
                    <span className="truncate text-[15px] font-bold tracking-tight">{cliente?.nombre || "Sin cliente"}</span>
                </div>
                {!cliente || cliente.origen === "ninguno" ? (
                    <p className="mt-2 text-[12px] text-muted-foreground">Esta cámara no está en ningún área ni llega por un grabador: asignala en Dispositivos para que sea de un cliente.</p>
                ) : !cargado ? (
                    <p className="mt-2 text-[12px] text-muted-foreground">Estos equipos todavía no son de un cliente cargado. Con «Crear cliente» se anotan la dirección, a quién llamar y qué hacer.</p>
                ) : (
                    <div className="mt-2.5 flex flex-col gap-1.5 text-[12.5px]">
                        {f!.direccion && <span className="flex items-start gap-2"><MapPin size={13} className="mt-0.5 shrink-0 text-muted-foreground" /><span>{f!.direccion}</span></span>}
                        {f!.geo && <a href={`https://www.google.com/maps/dir/?api=1&destination=${f!.geo.lat},${f!.geo.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 font-semibold text-[var(--accion)]"><ArrowRight size={13} className="shrink-0" /> Cómo llegar</a>}
                        {f!.telefono && <span className="flex items-center gap-2"><Phone size={13} className="shrink-0 text-muted-foreground" /><a href={tel(f!.telefono)} className="font-semibold tabular-nums text-[var(--accion)]">{f!.telefono}</a></span>}
                        {!f!.direccion && !f!.telefono && !f!.geo && <span className="text-[12px] text-muted-foreground">Sin dirección ni teléfono cargados.</span>}
                    </div>
                )}
            </section>

            {cargado && (
                <section>
                    <Rotulo icono={Phone}>A quién llamar</Rotulo>
                    {f!.contactos.length ? (
                        <ol className="flex flex-col gap-1">
                            {f!.contactos.map((k, n) => (
                                <li key={n} className="flex items-center gap-2.5 rounded-[10px] bg-muted/40 px-2.5 py-2">
                                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-background text-[11px] font-bold tabular-nums text-muted-foreground">{n + 1}</span>
                                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{k.nombre || "Sin nombre"}</span>{k.rol && <span className="block truncate text-[11px] text-muted-foreground">{k.rol}</span>}</span>
                                    {k.telefono && <a href={tel(k.telefono)} className="shrink-0 text-[12.5px] font-semibold tabular-nums text-[var(--accion)]">{k.telefono}</a>}
                                </li>
                            ))}
                        </ol>
                    ) : <p className="text-[12px] text-muted-foreground">Sin contactos cargados.</p>}
                </section>
            )}

            {cargado && f!.directivas && (
                <section>
                    <Rotulo icono={ScrollText}>Qué hacer</Rotulo>
                    <p className="whitespace-pre-wrap rounded-[10px] bg-muted/40 px-3 py-2.5 text-[12.5px] leading-relaxed">{f!.directivas}</p>
                </section>
            )}

            {c.deviceId && (
                <section>
                    <Rotulo icono={Radar}>Esta cámara, últimas 24 h</Rotulo>
                    <div className="flex items-end gap-[3px] h-10" aria-hidden>
                        {actividad.porHora.map((n, h) => <span key={h} className={cn("flex-1 rounded-sm", n ? "bg-[var(--accion)]" : "bg-muted")} style={{ height: n ? `${Math.max(14, Math.round((n / actividad.max) * 100))}%` : 3, opacity: n ? 0.45 + 0.55 * (n / actividad.max) : 1 }} />)}
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] tabular-nums text-muted-foreground"><span>hace 24 h</span><span>ahora</span></div>
                    <p className="mt-2 text-[12.5px] tabular-nums"><span className="font-semibold">{actividad.total}</span> <span className="text-muted-foreground">{actividad.total === 1 ? "evento" : "eventos"}</span>{actividad.reales ? <> · <span className="tono-mal font-semibold">{actividad.reales} reales</span></> : null}{actividad.falsas ? <span className="text-muted-foreground"> · {actividad.falsas} falsas</span> : null}</p>
                </section>
            )}

            <Link href="/admin/clientes" className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--accion)]">Todos los clientes <ArrowRight size={13} /></Link>
        </div>
    );
}
