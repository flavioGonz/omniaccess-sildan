"use client";

import { IconosAvisosMonitor } from "@/components/avisos/PilaAvisos";
import { useFuncion } from "@/lib/funciones-cliente";
import { useSilencioAvisos } from "@/lib/avisos-pantalla";
import { useEffect, useState, useMemo, useRef, memo, useCallback, createContext, useContext } from "react";
import { io, Socket } from "socket.io-client";
import { useRouter } from "next/navigation";
import { getAccessEvents, getLastEventPerDevice, relecturasDeEventos } from "@/app/actions/history";
import { leerFrecuentes, leerMonitorLpr } from "@/app/actions/monitor-lpr";
import { FrecuentesSinRegistrar } from "@/components/monitor/FrecuentesSinRegistrar";
import { atencionDe, esSinLeer, ESPERA_RELECTURA_MS, fotosDeFila, fraseDeFrecuencia, POR_SENTIDO, resultadoDe, sumarDelVivo, TOPE_POR_SENTIDO, unirLecturas, type Sentido } from "@/lib/monitor-lpr";
import { conAncho } from "@/lib/ancho-foto";
import { buscarParecidas, sugerenciasParecidas, type DelPadron, type Vista } from "@/app/actions/matriculas-parecidas";
import type { Parecida } from "@/lib/chapas-parecidas";
import { ChapaMarcada, SugerenciaParecida } from "@/components/monitor/SugerenciaParecida";
import { chapaDe, compararLectura, MarcaOmniVision, MarcaVerificacion, textoChapa } from "@/components/vision/ChapaReleida";
import { corregidaDe, MarcaCorregida } from "@/components/monitor/MarcaCorregida";
import type { RelecturaEvento } from "@/lib/relectura";
import { getDevices, getAvailableStreams, getEquiposApagados } from "@/app/actions/devices";
import { MinInteriorButton } from "@/components/MinInteriorButton";
import { PlateManualButton } from "@/components/PlateManualButton";
import { SugerenciaRelectura } from "@/components/monitor/SugerenciaRelectura";
import { CorregirOmniDialog } from "@/components/monitor/CorregirOmniDialog";
import { FichaMatriculaDrawer } from "@/components/monitor/FichaMatriculaDrawer";
import { ColumnaInteriores } from "@/components/monitor/ColumnaInteriores";
import { IntrusionPanel } from "@/components/IntrusionPanel";
import { logosPorMatricula } from "@/app/actions/empresas";
import { LogoSobreFoto } from "@/components/empresas/LogoSobreFoto";
import { CajonPlaza } from "@/components/parking/CajonPlaza";
import { Cajon, CajonContenido } from "@/components/ui/cajon";
import { FichaDeteccion } from "@/components/intrusion/FichaDeteccion";
import { usarAlarmasIntrusion } from "@/components/intrusion/usarAlarmas";
import type { Geom } from "@/components/intrusion/comun";
import { getAnalyticsGeometryBatch, type DetItem } from "@/app/actions/detections";
import {
    Car,
    ChevronDown,
    Repeat,
    CheckCircle2,
    Ban,
    Siren,
    XCircle,
    Clock,
    TrendingUp,
    TrendingDown,
    Zap,
    Shield,
    ShieldAlert,
    Volume2,
    VolumeX,
    AlertTriangle,
    Filter,
    RefreshCw,
    Camera,
    LogIn,
    LogOut,
    Truck,
    Bus,
    Bike,
    Activity,
    Search,
    SquareParking,
    X,
    MapPin,
    Home,
    UserPlus,
    PlayCircle,
    Radar,
    Waypoints,
} from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { VisorEventoAcceso } from "@/components/eventos/VisorEventoAcceso";
import { VerGrabacion, canalDe } from "@/components/video/VerGrabacion";
import Image from "next/image";
import { AccessEvent, Device, Unit } from "@prisma/client";
import { marcaDeEvento, AVISO_MARCA_CAMARA, useMarcasCamara, datoDeCamara } from "@/lib/marca-vehiculo";
import { MarcaFormatoChapa } from "@/components/ui/MarcaFormatoChapa";
import { getVehicleBrandName } from "@/lib/hikvision-codes";
import { rotuloLectura } from "@/lib/lectura-metodo";
import { getImagePath } from "@/lib/image-path";
import { getSocketUrl } from "@/lib/socket-config";
import { getUnits } from "@/app/actions/units";
import { getAccessGroups } from "@/app/actions/groups";
import { getParkingSlots, getPlatesWithParking } from "@/app/actions/parking";
import { getWatchMap } from "@/app/actions/watchlist";
import { getComportamientoPadron } from "@/app/actions/padron";
import {
    claseDeLectura, ESTILO_MONITOR, ESTILO_APAGADO, normalizarComportamiento, COMPORTAMIENTO_DEFECTO,
    type ClaseMonitor, type ClaveComportamiento, type Comportamiento,
} from "@/lib/padron";
import { watchCatMeta } from "@/lib/watch-categories";
import { esRequerida } from "@/lib/min-interior";
import { CartelRequerida } from "@/components/CartelRequerida";
import { WatchlistDialog } from "@/components/WatchlistDialog";
import { getParkingElements, getPresenceSummary } from "@/app/actions/plazas";
import { RegistrarMatricula } from "@/components/registro/RegistrarMatricula";
import { Filtros } from "@/components/ui/filtros";
import { ElegirArea } from "@/components/devices/ElegirArea";
import { useFiltroArea } from "@/lib/use-filtro-area";
import { parseVehicleMeta } from "@/lib/vehicle-details";

/** Matrícula → logo de su empresa (ver logosPorMatricula). */
type LogosMatricula = Awaited<ReturnType<typeof logosPorMatricula>>;

interface FullAccessEvent extends AccessEvent {
    user: {
        id: string;
        name: string;
        role?: string | null;
        email: string | null;
        phone: string | null;
        dni: string | null;
        apartment: string | null;
        cara: string | null;
        unit: Unit | null;
        parkingSlotId: string | null;
    } | null;
    device: Device | null;
}

/**
 * Tipo de usuario reconocido en cada detección (color + etiqueta).
 *
 * La clase sale de lib/padron (claseDeLectura): lista negra > VIP > la pestaña del rol. Los
 * colores también viven allá (ESTILO_MONITOR), para que la muestra de cada pestaña en
 * /admin/users sea exactamente esto. Con «Color propio» apagado en esa pestaña, la etiqueta se
 * sigue viendo (el guardia necesita saber quién es), en gris y sin franja.
 */
type TipoMeta = { key: string; label: string; badge: string; ring: string; dot: string };
/** La clave vieja de cada clase: la usan las tarjetas («residente» suma el lote, «negra» el borde rojo). */
const CLAVE_VIEJA: Record<ClaseMonitor, string> = { residentes: "residente", personal: "personal", proveedores: "proveedor", visitas: "visitante", vip: "blanca", alerta: "negra", busqueda: "busqueda" };
/** Los interruptores de las pestañas (Usuarios → «Cómo se comporta»). Se leen al cargar el monitor. */
const ComportamientoCtx = createContext<Comportamiento>(normalizarComportamiento(COMPORTAMIENTO_DEFECTO));
/**
 * Las relecturas de OmniVision que llegaron DESPUÉS que el evento. Una NO_LEIDA entra por el
 * socket sin relectura (vision-worker la relee 1-5 s después); el monitor la va a buscar y la
 * deja acá, y cada tarjeta la toma con `relecturaDe`.
 */
const RelecturasCtx = createContext<Record<string, RelecturaEvento>>({});
/**
 * Las chapas del padrón parecidas a las lecturas que no son de nadie (26/11): «¿Es SDH6448?». Se
 * piden de una para toda la lista (no una acción por tarjeta) y la tarjeta toma la suya.
 */
const ParecidasCtx = createContext<{ mapa: Record<string, Parecida<DelPadron>>; alCorregir: (eventId: string, plate: string, decision: string, sug: Parecida<DelPadron>) => void }>({ mapa: {}, alCorregir: () => { } });
function useRelectura(ev: any): RelecturaEvento | null {
    const m = useContext(RelecturasCtx);
    return ev?.relectura || (ev?.id ? m[ev.id] : null) || null;
}
/** Cuánto se sigue esperando la relectura de una NO_LEIDA nueva, y cada cuánto se pregunta. */
const RELECTURA_ESPERA_MAX_MS = 120_000;
const RELECTURA_SONDEO_MS = 3_000;
/** Con el vivo andando, el servidor avisa cuando la relectura está lista: el sondeo queda de respaldo, espaciado. */
const RELECTURA_SONDEO_CON_VIVO_MS = 15_000;
function tipoDeteccion(event: any, watch?: any, comp?: Comportamiento): TipoMeta | null {
    const clase = claseDeLectura(event?.user, watch?.category);
    /* Proveedor de un lote que entra por su matrícula (26/11, lib-proveedores): no es una persona del
       padrón, pero tampoco un desconocido. Lo dice el detalle del evento, así se ve igual en vivo y
       en lo que ya pasó. Fuera de su horario va en ámbar: la guardia lo consulta. */
    if (!event?.user && watch?.category !== "BLACKLISTED") {
        const det = String(event?.details || "");
        const lote = /del lote (\S+)/.exec(det)?.[1]?.replace(/[():]/g, "");
        if (det.startsWith("Proveedor habilitado")) { const e = ESTILO_MONITOR.proveedores; return { key: "proveedor", label: `Proveedor${lote ? ` · Lote ${lote}` : ""}`, badge: e.badge, ring: e.ring, dot: e.dot }; }
        if (det.startsWith("Proveedor del lote")) return { key: "proveedor", label: `Proveedor fuera de horario${lote ? ` · Lote ${lote}` : ""}`, badge: "chip-aviso border border-[color-mix(in_oklab,var(--aviso)_40%,transparent)]", ring: "", dot: "bg-amber-500" };
    }
    if (!clase) return event?.user
        ? { key: "otro", label: "Registrado", badge: "bg-zinc-500/15 text-zinc-300 border border-zinc-500/40", ring: "ring-1 ring-zinc-500/40", dot: "bg-zinc-400" }
        : { key: "desconocido", label: "Desconocido", badge: "bg-zinc-600/20 text-zinc-400 border border-zinc-600/40", ring: "", dot: "bg-zinc-500" };
    const e = ESTILO_MONITOR[clase];
    // La lista negra no se apaga: es justamente lo que tiene que resaltar.
    const conColor = clase === "alerta" ? true : (comp?.[clase as ClaveComportamiento]?.color ?? true);
    return conColor
        ? { key: CLAVE_VIEJA[clase], label: e.etiqueta, badge: e.badge, ring: e.ring, dot: e.dot }
        : { key: CLAVE_VIEJA[clase], label: e.etiqueta, ...ESTILO_APAGADO };
}

function playShutter() { /* sonido de captura desactivado para evitar warnings de autoplay del navegador */ }

function TimeAgo({ timestamp }: { timestamp: string | Date }) {
    const [now, setNow] = useState<number | null>(null);
    useEffect(() => { setNow(Date.now()); const iv = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(iv); }, []);
    if (now === null) return <span suppressHydrationWarning>&middot;&middot;&middot;</span>;
    const s = Math.max(0, Math.floor((now - new Date(timestamp).getTime()) / 1000));
    let txt: string;
    if (s < 60) txt = `Hace ${s}s`;
    else if (s < 3600) txt = `Hace ${Math.floor(s / 60)}m`;
    else if (s < 86400) txt = `Hace ${Math.floor(s / 3600)}h`;
    else txt = new Date(timestamp).toLocaleDateString("es-UY", { day: "2-digit", month: "short" });
    return <span suppressHydrationWarning>{txt}</span>;
}

function SmartThumb({ src, w, className }: { src?: string; w?: number; className?: string }) {
    const [tries, setTries] = useState(0);
    const [auto, setAuto] = useState(0);
    const imgRef = useRef<HTMLImageElement>(null);
    useEffect(() => { setTries(0); }, [src]);
    // Refresco automático cada 5s: re-pide la foto (cache-bust) para que las capturas
    // LPR se actualicen aunque el snapshot haya llegado tarde a MinIO.
    useEffect(() => {
        const id = setInterval(() => setAuto((a) => a + 1), 5000);
        return () => clearInterval(id);
    }, []);
    // Watchdog: si al rato la imagen no está completa (request que nunca arrancó o quedó
    // colgado — eso NO dispara onError), forzamos un request fresco con cache-bust.
    useEffect(() => {
        if (!src) return;
        if (tries >= 6) return;
        const t = setTimeout(() => {
            const im = imgRef.current;
            if (!im || (im.complete && im.naturalWidth > 0)) return;
            setTries((n) => n + 1);
        }, tries === 0 ? 1200 : 1500 + tries * 500);
        return () => clearTimeout(t);
    }, [src, tries]);
    if (!src) {
        return (
            <div className={cn("relative overflow-hidden bg-muted flex items-center justify-center", className)}>
                <Car size={18} className="text-muted-foreground/40" />
            </div>
        );
    }
    const base = w ? `${src}${src.includes("?") ? "&" : "?"}w=${w}` : src;
    let finalSrc = tries > 0 ? `${base}${base.includes("?") ? "&" : "?"}r=${tries}` : base;
    if (auto > 0) finalSrc = `${finalSrc}${finalSrc.includes("?") ? "&" : "?"}a5=${auto}`;
    return (
        <div className={cn("relative overflow-hidden bg-muted/60", className)}>
            <img ref={imgRef} src={finalSrc} alt="" loading="eager" decoding="async"
                className="absolute inset-0 w-full h-full object-cover" />
        </div>
    );
}

function ThumbImg({ src, className }: { src?: string; className?: string }) {
    if (!src) return null;
    return <img src={src} alt="" className={className} loading="eager" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />;
}

/** Cada cuánto se vuelve a pedir la última lectura de las interiores de acceso (ver esCamaraDeAcceso). */
const REFRESCO_LECTURAS_INTERIOR_MS = 15_000;

function CamTile({ dev, accent = "emerald", ev, onRegister, className }: { dev: any; accent?: string; ev?: any; onRegister?: (p?: string) => void; className?: string }) {
    const camRouter = useRouter();
    const [lit, setLit] = useState(false);
    const last = useRef<string | undefined>(undefined);
    const snap = useMemo(() => `/api/snapshot/${dev.id}?w=480&t=${Date.now()}`, [dev.id]);
    const [rk, setRk] = useState(0);
    useEffect(() => {
        if (ev?.id && ev.id !== last.current) {
            const first = last.current === undefined;
            last.current = ev.id;
            if (!first) {
                setLit(true);
                const t1 = setTimeout(() => setLit(false), 1000);
                const t2 = setTimeout(() => setRk(x => x + 1), 1000); // refrescar la foto 1s despues de la captura
                return () => { clearTimeout(t1); clearTimeout(t2); };
            }
        }
    }, [ev?.id]);
    const ring = accent === "orange" ? "border-orange-400 shadow-[0_0_18px_rgba(251,146,60,0.7)]" : accent === "violet" ? "border-violet-400 shadow-[0_0_18px_rgba(167,139,250,0.7)]" : "border-emerald-400 shadow-[0_0_18px_rgba(52,211,153,0.7)]";
    const img = ev ? (getImagePath(ev.snapshotPath || ev.imagePath) || "") : "";
    const plate = ev?.plateDetected as string | undefined;
    const ok = ev?.decision === "GRANT";
    const anomalous = !plate || ["NO_LEIDA", "unknown", "S/P"].includes(plate || "");
    const relCam = useRelectura(ev);
    const chCam = chapaDe(plate, relCam);
    /* Una interior no decide (27/11): su chapa iba en rojo como si la hubieran rechazado. Va neutra,
       sin el rótulo «Interior» (toda la columna lo es) ni «RTSP Detect · 90 %», que tapaban el nombre. */
    const interior = dev.direction === "INTERIOR";
    const inner = (
        <div className={cn("relative rounded-lg overflow-hidden border vid-surface transition-all duration-300", className || "aspect-video", lit ? ring : "border-border")}>
            <SmartThumb src={(() => { const b = img || snap; return rk > 0 ? `${b}${b.includes("?") ? "&" : "?"}rk=${rk}` : b; })()} w={384} className="absolute inset-0 w-full h-full" />
            <div className={cn("absolute top-1.5 left-1.5 z-20 flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-sm border border-white/10 pointer-events-none", interior && "right-1.5 w-fit max-w-[calc(100%-12px)]")}>
                <span className="relative flex h-1.5 w-1.5"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-red-500"></span></span>
                <span className={cn("text-[9px] font-bold text-white/90 truncate", interior ? "max-w-[calc(100%-4px)]" : "max-w-[130px]")} title={dev.name}>{dev.name}</span>
                {!interior && ev && rotuloLectura(ev.details) && <span className="text-[9px] tabular-nums text-white/70">· {rotuloLectura(ev.details)}</span>}
            </div>
            {plate && (
                <div className="absolute inset-x-1.5 bottom-1.5 z-20 pointer-events-none flex justify-center">
                    <div className={cn("inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-mono text-sm font-bold tracking-widest text-white backdrop-blur-sm border shadow-lg",
                        interior && "px-2 text-[12.5px]",
                        chCam.omni ? "bg-black/65 border-dashed border-[var(--accion-en-oscuro)]" : anomalous ? "bg-yellow-500/40 border-yellow-300/50 text-yellow-100" : interior ? "bg-black/70 border-white/25" : ok ? "bg-emerald-600/80 border-emerald-300/40" : resultadoDe(ev).tono === "mal" ? "bg-red-600/80 border-red-300/40" : "bg-black/70 border-white/25")}>
                        {/* Una NO_LEIDA: la chapa que leyó OmniVision, con su destello. */}
                        {chCam.omni ? <>{textoChapa(chCam)}<MarcaOmniVision r={relCam} oscuro tamano="xs" soloIcono /></> : anomalous ? "S/L" : <>{plate}<MarcaVerificacion plate={plate} r={relCam} oscuro tamano="xs" soloIcono /></>}
                    </div>
                </div>
            )}
        </div>
    );
    // Una lectura de OmniVision (sinEvento: LPR interior) abre la MISMA ficha que un evento LPR
    // (26/11, Nico: «la ventana modal debe ser igual a la otra de eventos LPR; sólo cambia el tipo
    // de procesamiento»). La ficha la pide por la chapa en vez de por el id del evento.
    return ev ? (
        <div className="relative group/cam">
            <VisorEventoAcceso event={relCam && !ev.relectura ? { ...ev, relectura: relCam } : ev} timeStatus={null} onRegister={(p) => onRegister?.(p)}>
                <button type="button" className="block w-full text-left cursor-pointer">{inner}</button>
            </VisorEventoAcceso>
            {anomalous && ev.id && !ev.sinEvento && (
                <div className="absolute top-1.5 right-1.5 z-30">
                    <PlateManualButton eventId={ev.id} currentPlate={plate} onSaved={() => camRouter.refresh()} className="!bg-black/60 hover:!bg-black/80 !text-amber-300 rounded-md !p-1.5 shadow-lg" />
                </div>
            )}
        </div>
    ) : inner;
}

function PlateCommandBar() {
    const router = useRouter();
    const [q, setQ] = useState("");
    const [results, setResults] = useState<any[]>([]);
    const [parecidas, setParecidas] = useState<{ padron: Parecida<DelPadron>[]; vistas: Parecida<Vista>[] }>({ padron: [], vistas: [] });
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!q.trim()) { setResults([]); setParecidas({ padron: [], vistas: [] }); return; }
        setLoading(true);
        const t = setTimeout(async () => {
            try { const r: any = await getAccessEvents({ search: q.trim(), take: 6, type: "PLATE" }); setResults(r?.events || []); } catch { setResults([]); }
            // Las parecidas (26/11): un carácter mal leído no tiene que esconder al auto.
            try { setParecidas(await buscarParecidas(q.trim())); } catch { setParecidas({ padron: [], vistas: [] }); }
            setLoading(false);
        }, 300);
        return () => clearTimeout(t);
    }, [q]);
    useEffect(() => {
        const onDoc = (e: any) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
        document.addEventListener("mousedown", onDoc); return () => document.removeEventListener("mousedown", onDoc);
    }, []);
    const go = (path: string) => { setOpen(false); router.push(path); };
    return (
        <div ref={boxRef} className="relative flex-1 min-w-[180px] max-w-md hidden md:block">
            <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input value={q}
                    onChange={(e) => { setQ(e.target.value.toUpperCase()); setOpen(true); }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={(e) => { if (e.key === "Enter" && q.trim()) go(`/admin/history?search=${encodeURIComponent(q.trim())}`); }}
                    placeholder="Buscar matrícula e investigar..."
                    className="w-full h-9 pl-9 pr-3 rounded-lg bg-card border border-border text-sm font-mono tracking-wider text-foreground placeholder:font-sans placeholder:tracking-normal placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-blue-500/40" />
            </div>
            {open && (q.trim() || results.length > 0) && (
                <div className="absolute z-50 mt-1 w-full rounded-lg border border-border bg-popover shadow-xl overflow-hidden max-h-80 overflow-y-auto">
                    {loading && <div className="px-3 py-2 text-xs text-muted-foreground">Buscando…</div>}
                    {!loading && results.length === 0 && !parecidas.padron.length && !parecidas.vistas.length && q.trim() && <div className="px-3 py-2 text-xs text-muted-foreground">Sin resultados</div>}
                    {results.map((r) => (
                        <button key={r.id} type="button" onClick={() => go(`/admin/history?search=${encodeURIComponent(r.plateDetected || q.trim())}`)} className="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-accent transition-colors">
                            <span className="font-mono font-bold text-sm">{r.plateDetected || "S/L"}</span>
                            <span className="text-[11px] text-muted-foreground truncate">{r.device?.name || ""}</span>
                            <span className={cn("ml-auto text-[10px] font-bold", r.decision === "GRANT" ? "text-emerald-400" : "text-red-400")}>{r.decision === "GRANT" ? "OK" : "DENY"}</span>
                        </button>
                    ))}
                    {parecidas.padron.length > 0 && (
                        <div className="border-t border-border">
                            <p className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Parecidas en el padrón</p>
                            {parecidas.padron.map((p) => (
                                <button key={p.plate} type="button" onClick={() => go(`/admin/history?search=${encodeURIComponent(p.plate)}`)} className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-accent transition-colors" title={`Diferencia ${p.costo}: lo amarillo es lo que cambia`}>
                                    <ChapaMarcada plate={p.plate} distintas={p.distintas} className="text-sm" />
                                    <span className="text-[11px] text-blue-400 truncate">{[p.nombre, p.unidad].filter(Boolean).join(" · ")}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    {parecidas.vistas.length > 0 && (
                        <div className="border-t border-border">
                            <p className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Parecidas que se leyeron (30 días)</p>
                            {parecidas.vistas.map((p) => (
                                <button key={p.plate} type="button" onClick={() => go(`/admin/history?search=${encodeURIComponent(p.plate)}`)} className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-accent transition-colors">
                                    <ChapaMarcada plate={p.plate} distintas={p.distintas} className="text-sm" />
                                    <span className="text-[11px] text-muted-foreground">{p.veces} {p.veces === 1 ? "lectura" : "lecturas"}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    <button type="button" onClick={() => go(`/admin/history?search=${encodeURIComponent(q.trim())}`)} className="w-full text-left px-3 py-2 text-[11px] font-bold text-blue-400 hover:bg-accent border-t border-border">Ver todo en Historial →</button>
                </div>
            )}
        </div>
    );
}

/**
 * La última lectura en grande. Era el centro de tres columnas y mostraba la última de
 * CUALQUIER sentido; ahora cada columna (Entradas, Salidas) tiene la suya arriba, así que
 * recibe el sentido (para el cartel cuando todavía no hay ninguna) y el alto de afuera.
 */
function CenterShot({ ev, onRegister, dir, className, watchMap, logos }: { ev: any; onRegister?: (plate?: string) => void; dir?: "ENTRY" | "EXIT"; className?: string; watchMap?: Record<string, any>; logos?: LogosMatricula }) {
    const router = useRouter();
    const [flash, setFlash] = useState(false);
    /** La chapa de OmniVision a confirmar cuando el guardia toca la leyenda «OmniVision leyó X». */
    const [corregirOmni, setCorregirOmni] = useState<string | null>(null);
    /** La matrícula a investigar: abre el cajón-ficha (antes «Investigar» iba al módulo de Historial). */
    const [investigar, setInvestigar] = useState<string | null>(null);
    const last = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (ev?.id && ev.id !== last.current) {
            const first = last.current === undefined; last.current = ev.id;
            if (!first) { setFlash(true); playShutter(); const t = setTimeout(() => setFlash(false), 900); return () => clearTimeout(t); }
        }
    }, [ev?.id]);
    // Antes del «todavía no hay lecturas»: estos dos se llamaban después de ese return, y al llegar la
    // primera lectura React avisaba que el orden de los hooks había cambiado.
    const relHero = useRelectura(ev);
    const comp = useContext(ComportamientoCtx);
    if (!ev) {
        return (
            <div className={cn("relative w-full rounded-xl overflow-hidden bg-muted border border-border flex flex-col items-center justify-center gap-2 text-muted-foreground", className || "aspect-video")}>
                <Camera size={30} className="opacity-40" />
                <span className="text-[12px]">{dir === "EXIT" ? "Todavía no hay lecturas de salida" : dir === "ENTRY" ? "Todavía no hay lecturas de entrada" : "Sin capturas"}</span>
            </div>
        );
    }
    const img = getImagePath(ev.snapshotPath || ev.imagePath) || "";
    const plate = ev.plateDetected as string | undefined;
    const ok = ev.decision === "GRANT";
    const anomalous = !plate || ["NO_LEIDA", "unknown", "S/P"].includes(plate || "");
    /* El resultado, como lo dice la fila (lib/monitor-lpr): una chapa que no es de nadie es «No
       registrada» y va en neutro; el rojo queda para la denegada a alguien del padrón y la lista negra. */
    const resHero = resultadoDe(ev);
    const catHero = String((ev as any).watch?.category || (watchMap && ev.plateDetected ? watchMap[String(ev.plateDetected).toUpperCase()]?.category : "") || "").toUpperCase();
    const alertaHero = catHero === "BLACKLISTED" || catHero === "SEARCH";
    const chHero = chapaDe(plate, relHero);
    // Padrón primero; la de la cámara sólo con LPR_MARCAS prendida (lib/marca-vehiculo).
    const marca = marcaDeEvento(ev, (String(ev.details || "").match(/Marca:\s*([^,]+)/)?.[1] || "").trim())?.marca || "";
    // El recuadro «Patente» es para una chapa: la misma regla que la fila (lib/monitor-lpr, fotosDeFila).
    const crop = getImagePath(fotosDeFila(ev, relHero).chapas[0]) || "";
    const sentido = ev.direction;
    const watch = (ev as any).watch || (watchMap && ev.plateDetected ? watchMap[String(ev.plateDetected).toUpperCase()] : null);
    const tipo = tipoDeteccion(ev, watch, comp);
    const empresa = plate && logos ? logos[String(plate).toUpperCase()] : null;
    const ring = sentido === "EXIT" ? "border-orange-400 shadow-[0_0_24px_rgba(251,146,60,0.7)]" : "border-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.7)]";
    return (
        <div>
            {/* `@container`: lo de adentro se acomoda al ancho de ESTA tarjeta (la columna), no al de la pantalla. */}
            {/* La captura grande abre la ficha del evento como las chicas (26/11, Nico: «todos los bloques, chicos y grandes, al clic abren el evento»). */}
            <VisorEventoAcceso event={relHero && !ev.relectura ? { ...ev, relectura: relHero } : ev} timeStatus={null} onRegister={(p) => onRegister?.(p)} empresa={empresa}>
            <div className={cn("@container relative w-full rounded-xl overflow-hidden vid-surface border transition-all duration-300 cursor-pointer", className || "aspect-video", flash ? ring : "border-border")}>
                <SmartThumb src={img} w={960} className="absolute inset-0 w-full h-full" />
                {flash && <div className="iris-shot" />}
                <div className="absolute top-3 left-3 z-10 flex flex-col items-start gap-1.5">
                    {/* En la columna de su sentido el cartel ENTRADA/SALIDA sobra: lo dice la columna. Se deja la
                        cámara. El contador de captura se movió abajo a la derecha, más destacado. */}
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-md ring-1 ring-white/10 text-[11px] font-semibold text-white/90 shadow-sm"><Camera size={12} className="text-white/70 shrink-0" />{ev.device?.name || "Cámara"}</span>
                    {tipo && tipo.key !== "desconocido" && <span className={cn("inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-1 rounded-lg shadow-sm backdrop-blur-md", tipo.badge)}>{tipo.label}{tipo.key === "residente" && ev.user?.unit?.name ? ` · ${ev.user.unit.name}` : ""}</span>}
                    {/* El motivo de la lista viaja con la captura: en búsqueda es lo que el guardia tiene que saber. */}
                    {/* Requerida por el Ministerio: el cartel con la fecha de la confirmación, no el motivo en letra chica. */}
                    {esRequerida(watch?.label, watch?.motivo)
                        ? <CartelRequerida motivo={watch?.motivo} />
                        : watch?.motivo && <span className={cn("max-w-[60%] text-[11px] font-semibold px-2 py-1 rounded-lg shadow-sm backdrop-blur-md leading-snug", tipo?.badge || "bg-black/60 text-white")}>{watch.motivo}</span>}
                    {/* Y, en la Lista Amarilla, cuánto se la vio antes (viene con la lectura en vivo). */}
                    {watch?.contexto?.frase && <span className="max-w-[72%] text-[11px] font-semibold px-2 py-1 rounded-lg shadow-sm backdrop-blur-md leading-snug bg-black/60 text-white">{watch.contexto.frase}</span>}
                </div>
                <div className="absolute top-3 right-3 z-10"><span className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black uppercase tracking-wider text-white shadow-lg ring-1 backdrop-blur-md", resHero.tono === "bien" ? "bg-emerald-600/90 ring-emerald-300/30" : resHero.tono === "mal" || alertaHero ? "bg-red-600/90 ring-red-300/30" : resHero.tono === "aviso" ? "bg-amber-600/90 ring-amber-300/30" : "bg-black/65 ring-white/20")}>{resHero.tono === "bien" ? <CheckCircle2 size={13} /> : resHero.tono === "mal" || alertaHero ? <Ban size={13} /> : null}{alertaHero && !ok ? "Denegada" : resHero.texto}</span></div>
                {/* Columna derecha bajo el badge: el recorte de la patente. CÓMO se leyó (ANPR de la cámara
                    o RTSP Detect del contenedor) va abajo, pegado a la matrícula leída: es el dato de
                    calidad de esa lectura (13/11: debajo del recorte llegaba hasta la franja de abajo). */}
                {crop && (
                    // En una tarjeta angosta (menos de 440 px) no entra sin pisar la matrícula leída: no se muestra.
                    <div className="absolute top-12 right-3 z-20 hidden @[440px]:flex flex-col items-end gap-1.5 w-[26%] max-w-40">
                        {crop && (
                            /* Proporcional al recuadro: con 160 px fijos, en una pantalla de 1366 el recorte
                               de la patente tapaba la matrícula leída, que es lo que se vino a ver. */
                            <div className="w-full rounded-lg overflow-hidden border-2 border-white/70 shadow-lg bg-black/50">
                                <div className="px-1.5 py-0.5 bg-black/70 text-[8px] font-bold text-white/90 uppercase tracking-wide">Patente</div>
                                {/* Con tope de alto: un recorte casi cuadrado bajaba hasta la franja de abajo y pisaba la matrícula. */}
                                <ThumbImg src={crop} className="w-full h-auto max-h-16 @[520px]:max-h-24 object-contain bg-black" />
                            </div>
                        )}
                    </div>
                )}
                {/*
                  * La franja de abajo: quién es, la matrícula, las acciones y hace cuánto. Todo en UNA
                  * grilla, sin nada flotando por su cuenta (13/11, Nico, con un residente en pantalla:
                  * «mirá cómo se ven las capturas… está todo desfasado»). Antes eran cinco capas sueltas
                  * —la tarjeta del nombre en el centro, la matrícula abajo, el recorte a la derecha, el
                  * reloj en una esquina, el logo en otra— y en una columna angosta se pisaban: el nombre
                  * tapaba la matrícula y el medio de la foto, que es justo donde está el auto.
                  *
                  * Ahora el medio de la foto queda libre. Con alguien conocido, su nombre y su lote van
                  * abajo a la izquierda y la matrícula a la derecha; sin nadie conocido, la matrícula sola
                  * al centro. Debajo, una fila con las acciones y el tiempo.
                  */}
                <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3.5 pb-3 pt-16">
                    {anomalous ? (
                        <div className="flex flex-col items-center gap-2">
                            {/* La cámara no leyó: la chapa la leyó OmniVision (doble verificación) y va donde
                                va la chapa, con el borde punteado y su marca. Si tampoco pudo, se dice. */}
                            {chHero.omni ? (
                                <div className="flex flex-col items-center gap-1">
                                    <div className="inline-block px-4 py-1.5 bg-black/55 rounded-lg border border-dashed border-[var(--accion-en-oscuro)] backdrop-blur-sm"><span className="font-mono text-[clamp(18px,1.9vw,30px)] font-bold tracking-[0.2em] text-white drop-shadow">{textoChapa(chHero)}</span></div>
                                    <MarcaOmniVision r={relHero} oscuro tamano="md" />
                                </div>
                            ) : (
                                <div className="flex flex-col items-center gap-1">
                                    <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-yellow-500/20 rounded-lg border border-yellow-500/50"><AlertTriangle size={18} className="text-yellow-300" /><span className="text-lg font-bold text-yellow-300">SIN LECTURA</span></div>
                                    {relHero && <MarcaOmniVision r={relHero} oscuro tamano="sm" />}
                                </div>
                            )}
                            {/* De quién es la chapa sugerida y si está en una lista: es lo que cambia lo que hace el guardia. */}
                            <SugerenciaRelectura r={relHero} sobreFoto soloContexto />
                            {(marca || ev.user?.name || rotuloLectura(ev.details)) && (
                                <div className="text-[11px] text-white/80 flex items-center gap-2">
                                    {rotuloLectura(ev.details) && <span className="tabular-nums text-white/70">{rotuloLectura(ev.details)}</span>}
                                    {marca && <span className="font-semibold">{marca}</span>}
                                    {ev.user?.name && <span className="text-white/90">{ev.user.name}{ev.user?.unit?.name ? ` · ${ev.user.unit.name}` : ""}</span>}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className={cn("flex items-end gap-3", !ev.user?.name && "justify-center")}>
                            {/* Quién es: lo que importa cuando el auto es de alguien conocido. Hasta dos renglones; el resto se corta. */}
                            {ev.user?.name && (
                                <div className="min-w-0 flex-1 text-left">
                                    {empresa && <LogoSobreFoto empresa={empresa} className="h-[clamp(18px,2vw,30px)] max-w-[40%] mb-1.5" />}
                                    <div className="font-bold text-white leading-[1.1] drop-shadow text-[clamp(16px,1.7vw,26px)] line-clamp-2 [overflow-wrap:anywhere]">{ev.user.name}</div>
                                    <div className="mt-1 flex items-center gap-x-2.5 gap-y-0.5 flex-wrap text-[clamp(11px,1vw,14px)] leading-tight">
                                        {ev.user?.unit?.name && <span className={cn("inline-flex items-center gap-1 font-black uppercase tracking-wide whitespace-nowrap", tipo?.key === "blanca" ? "text-amber-300" : "text-[var(--accion-en-oscuro)]")}><Home size={13} className="shrink-0" />Lote {ev.user.unit.name}</span>}
                                        {marca && <span className="font-semibold text-white/75 truncate">{marca}</span>}
                                    </div>
                                </div>
                            )}
                            {/* La matrícula leída y si OmniVision la confirmó. */}
                            <div className={cn("shrink-0 flex flex-col gap-1", ev.user?.name ? "items-end" : "items-center")}>
                                {!ev.user?.name && empresa && <LogoSobreFoto empresa={empresa} className="h-[clamp(18px,2vw,30px)] max-w-[9vw]" />}
                                <div className="inline-block px-3.5 py-1.5 bg-black/50 rounded-lg border border-blue-400/40 backdrop-blur-sm"><span className="font-mono text-[clamp(17px,1.8vw,28px)] font-bold tracking-[0.18em] text-white drop-shadow whitespace-nowrap">{plate}</span></div>
                                <span className="flex items-center gap-2 flex-wrap justify-end">
                                    <MarcaVerificacion plate={plate} r={relHero} oscuro tamano="md" onCorregir={ev.id && !ev.sinEvento ? (omni) => setCorregirOmni(omni) : undefined} />
                                    {rotuloLectura(ev.details) && <span className="text-[10.5px] font-semibold tabular-nums text-white/70 whitespace-nowrap">{rotuloLectura(ev.details)}</span>}
                                </span>
                                {!ev.user?.name && marca && <span className="text-[11px] font-semibold text-white/80">{marca}</span>}
                            </div>
                        </div>
                    )}
                    {/* Las acciones a la izquierda y, a la derecha, cuán fresca es la captura. */}
                    <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                        {anomalous && ev.id && !ev.sinEvento && <PlateManualButton eventId={ev.id} currentPlate={plate} sugerida={relHero?.plate ? { plate: relHero.plate, confianza: relHero.confianza } : null} onSaved={() => router.refresh()} label className="!bg-white/15 hover:!bg-white/25 !text-amber-200 uppercase tracking-wide backdrop-blur" />}
                        {plate && !anomalous && (
                            <>
                                <button onClick={(e) => { e.stopPropagation(); setInvestigar(plate); }} className="px-3 py-1 rounded-md bg-white/15 hover:bg-white/25 text-white text-[10px] font-bold uppercase tracking-wide backdrop-blur transition-colors">Investigar</button>
                                <MinInteriorButton plate={plate} label className="!bg-white/15 hover:!bg-white/25 !text-white uppercase tracking-wide backdrop-blur" />
                                {!ok && <button onClick={(e) => { e.stopPropagation(); onRegister?.(plate); }} className="px-3 py-1 rounded-md bg-emerald-500/80 hover:bg-emerald-500 text-white text-[10px] font-bold uppercase tracking-wide transition-colors">Registrar</button>}
                            </>
                        )}
                        <span className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/60 ring-1 ring-white/15 text-white backdrop-blur-md shrink-0">
                            <Clock size={13} className="text-white/70 shrink-0" />
                            <span className="text-[13px] font-bold tabular-nums tracking-tight"><TimeAgo timestamp={ev.timestamp} /></span>
                        </span>
                    </div>
                </div>
            </div>
            </VisorEventoAcceso>
            {corregirOmni && ev.id && (
                <CorregirOmniDialog
                    abierto={!!corregirOmni}
                    onCerrar={() => setCorregirOmni(null)}
                    eventId={ev.id}
                    plateCamara={plate}
                    plateOmni={corregirOmni}
                    confianza={relHero?.confianza ?? null}
                    onSaved={() => { setCorregirOmni(null); router.refresh(); }}
                />
            )}
            <FichaMatriculaDrawer plate={investigar} abierto={!!investigar} onCerrar={() => setInvestigar(null)} />
        </div>
    );
}

function parseMeta(details: string | null) {
    const meta: any = {};
    if (details) {
        // parseo genérico (pares k: v) …
        details.split(',').forEach(p => {
            const idx = p.indexOf(':');
            if (idx > 0) { const k = p.slice(0, idx).trim(); const v = p.slice(idx + 1).trim(); if (k && v) meta[k] = v; }
        });
        // … y extracción robusta por regex (funciona aunque venga "ALERTA: … Marca: X")
        const grab = (key: string) => { const m = details.match(new RegExp(key + "\\s*:\\s*([^,]+)", "i")); return m ? m[1].trim() : ""; };
        const marca = grab("Marca"); if (marca) meta.Marca = marca;
        const modelo = grab("Modelo"); if (modelo && !/^unknown$/i.test(modelo)) meta.Modelo = modelo; else delete meta.Modelo;
        const tipo = grab("Tipo"); if (tipo && !/^(unknown|vehicle)$/i.test(tipo)) meta.Tipo = tipo;
        const color = grab("Color"); if (color && !/^unknown$/i.test(color)) meta.Color = color;
    }
    if (meta.Marca) {
        let cleanBrand = meta.Marca.replace(/\s*UNKNOWN\s*/gi, '').trim();
        const brandCodeMatch = cleanBrand.match(/BRAND\s*(\d+)/i);
        if (brandCodeMatch) cleanBrand = getVehicleBrandName(brandCodeMatch[1]);
        if (/^unknown$/i.test(cleanBrand)) cleanBrand = "";
        meta.Marca = cleanBrand;
    }
    return meta;
}

/* El canal y el NVR de cada cámara, con la misma caché que usa el visor de grabación: al
   tocar el botón el visor ya los tiene y pide la grabación en el acto, sin otra vuelta. */
function fetchNvrChannel(deviceId: string): Promise<number | null> {
    return canalDe(deviceId).then((c) => c.ch);
}

/** Los botones de una fila: un solo color. El azul de acción aparece al pasar o al enfocar. */
const ACCION_DE_FILA = "p-2 rounded-[6px] text-muted-foreground hover:text-[var(--accion)] hover:bg-[color-mix(in_oklab,var(--accion)_10%,transparent)] focus-visible:text-[var(--accion)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accion)]/40 transition-colors";

/** ¿Sigue siendo reciente? Cambia sola cuando deja de serlo, sin un reloj que redibuje toda la lista. */
function useReciente(timestamp: string | Date, ventanaMs: number): boolean {
    const [reciente, setReciente] = useState(false);
    useEffect(() => {
        const falta = ventanaMs - (Date.now() - new Date(timestamp).getTime());
        const t0 = setTimeout(() => setReciente(falta > 0), 0);
        const t1 = falta > 0 ? setTimeout(() => setReciente(false), falta) : null;
        return () => { clearTimeout(t0); if (t1) clearTimeout(t1); };
    }, [timestamp, ventanaMs]);
    return reciente;
}

/**
 * Qué pide una lectura de la lista, con lo que la pantalla sabe además del evento: la lista negra
 * por matrícula, la relectura que llegó después y si hay una chapa del padrón parecida. La usan la
 * fila y la cuenta «para mirar» de la columna: tienen que decir lo mismo.
 */
function atencionDeFila(event: any, c: { watchMap?: Record<string, any>; relecturas: Record<string, RelecturaEvento>; parecidas: Record<string, Parecida<DelPadron>>; ahora: number }) {
    const chapa = event?.plateDetected ? String(event.plateDetected).toUpperCase() : "";
    const watch = event?.watch || (c.watchMap && chapa ? c.watchMap[chapa] : null);
    const parecida = !esSinLeer(event?.plateDetected) && event?.decision !== "GRANT" && !event?.user?.id && !watch && chapa ? !!c.parecidas[chapa.replace(/[^A-Z0-9]/g, "")] : false;
    return atencionDe({ ...event, watch }, { parecida, relectura: event?.relectura || (event?.id ? c.relecturas[event.id] : null) || null, ahora: c.ahora });
}

/**
 * La foto de la fila: el recorte de la chapa (lo que el guardia compara con lo leído). Si no carga
 * se prueba el siguiente; si no hay ninguno, el vehículo; y si tampoco, la captura achicada.
 * La chapa y el vehículo van enteros (contain); la captura llena el cuadro. 16:9, como todo acá.
 */
function FotoDeFila({ chapas, vehiculo, captura, recuperada }: { chapas: string[]; vehiculo?: string | null; captura?: string; recuperada?: boolean }) {
    /* Las que no cargaron. Se guardan por dirección y no por posición: la relectura llega después
       de la fila y cambia la lista, y con un índice se salteaba un recorte que nunca se probó. */
    const [rotas, setRotas] = useState<string[]>([]);
    const falla = (u: string) => setRotas((r) => (r.includes(u) ? r : [...r, u]));
    const chapa = chapas.map((c) => getImagePath(c)).find((u): u is string => !!u && !rotas.includes(u));
    const veh = conAncho(getImagePath(vehiculo), 240);
    const entera = chapa || (veh && !rotas.includes(veh) ? veh : null);
    return (
        <div className="relative w-[116px] aspect-video shrink-0 overflow-hidden rounded-[6px] bg-black/85">
            {entera
                // eslint-disable-next-line @next/next/no-img-element
                ? <img key={entera} src={entera} alt="" loading="lazy" decoding="async" onError={() => falla(entera)} className="absolute inset-0 h-full w-full object-contain" />
                : captura
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={conAncho(captura, 240) || captura} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                    // 15/12: una lectura recuperada de la memoria de la cámara no tiene foto (la cámara
                    // no la guarda). Se dice, para que no parezca un recorte que no cargó.
                    : recuperada
                        ? <span className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center text-white/60"><Car size={15} /><span className="text-[9px] font-semibold leading-tight">Recuperada<br />sin foto</span></span>
                        : <span className="absolute inset-0 grid place-items-center text-white/40"><Car size={18} /></span>}
        </div>
    );
}

/** Lectura que la cámara hizo y no llegó en vivo, pasada al historial desde su memoria (15/12). */
const esRecuperada = (e: { details?: string | null; porque?: unknown }) =>
    (e.porque as { origen?: string } | null | undefined)?.origen === "memoria-camara" || !!e.details?.startsWith("Recuperada de la memoria de la cámara");

function VehicleCardSkeleton() {
    return (
        <div className="px-4 py-2.5 border-b border-border animate-pulse">
            <div className="flex items-center gap-3">
                <div className="w-[116px] aspect-video rounded-[6px] bg-muted/50 shrink-0" />
                <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center gap-2"><div className="h-4 w-24 rounded bg-muted/50" /><div className="h-3 w-16 rounded bg-muted/40" /></div>
                    <div className="h-3 w-40 rounded bg-muted/40" />
                    <div className="h-2.5 w-28 rounded bg-muted/30" />
                </div>
            </div>
        </div>
    );
}

const VehicleCard = memo(function VehicleCard({ event, onRegister, platesWithParking, watchMap, onPlaza, logos }: { event: any; onRegister: (p?: string) => void; platesWithParking?: Set<string>; watchMap?: Record<string, any>; onPlaza?: (plate: string) => void; logos?: LogosMatricula }) {
    const router = useRouter();
    const meta = parseMeta(event.details);
    // Padrón primero; la de la cámara, atenuada (lib/marca-vehiculo).
    useMarcasCamara();
    const marcaEv = marcaDeEvento(event, meta.Marca);
    const fullImageUrl = getImagePath(event.snapshotPath || event.imagePath) || "";
    const isAnomalous = event.plateDetected === "NO_LEIDA" || event.plateDetected === "unknown" || event.plateDetected === "S/P" || !event.plateDetected;
    const relCard = useRelectura(event);
    const chCard = chapaDe(event.plateDetected, relCard);
    const hasPlaza = !!(event.plateDetected && platesWithParking && platesWithParking.has(String(event.plateDetected).toUpperCase()));
    const _wp = event.plateDetected ? String(event.plateDetected).toUpperCase() : "";
    const watch = (event as any).watch || (watchMap && _wp ? watchMap[_wp] : null);
    const empresa = _wp && logos ? logos[_wp] : null;
    const watchMeta = watch ? watchCatMeta(watch.category) : null;
    const watchStyle = watchMeta ? { ring: watchMeta.ring, badge: watchMeta.badge, label: watchMeta.label.toUpperCase() } : null;
    const comp = useContext(ComportamientoCtx);
    const tipo = tipoDeteccion(event, watch, comp);
    const parecidasCtx = useContext(ParecidasCtx);
    const sugParecida = !isAnomalous && event.decision !== "GRANT" && !event.user?.id && !watch && _wp ? parecidasCtx.mapa[_wp.replace(/[^A-Z0-9]/g, "")] : undefined;
    // Qué pide esta lectura, y cómo se dice su resultado (lib/monitor-lpr).
    /** Sin lectura y recién llegada: OmniVision la está mirando (tarda 2 s de mediana). */
    const leyendo = useReciente(event.timestamp, ESPERA_RELECTURA_MS) && isAnomalous && !relCard;
    // Reciente: todavía no cuenta como «sin lectura»; se le pasa una hora que la deja dentro de la espera.
    const at = atencionDe({ ...event, watch }, { parecida: !!sugParecida, relectura: relCard, ahora: leyendo ? new Date(event.timestamp).getTime() : Number.MAX_SAFE_INTEGER });
    const res = resultadoDe(event);
    // La foto de la fila: la chapa recortada (de la cámara si leyó ella, de OmniVision si no) — lib/monitor-lpr.
    const fotos = fotosDeFila(event, relCard);
    /** El tipo con su nombre («Sedán», «Camión»), no como lo escribe la cámara («sedan», «SUV/MPV»). */
    const tipoVeh = parseVehicleMeta(event.details).typeLabel || meta.Tipo;
    const [nvrCh, setNvrCh] = useState<number | null>(null);
    const [showVid, setShowVid] = useState(false);
    const [corregirOmni, setCorregirOmni] = useState<string | null>(null);
    const [investigar, setInvestigar] = useState<string | null>(null);
    useEffect(() => { let alive = true; const dev = (event as any).device; if (dev?.id) fetchNvrChannel(dev.id).then((ch) => { if (alive) setNvrCh(ch); }); return () => { alive = false; }; }, [(event as any).device?.id]);
    return (
      <>
        <VisorEventoAcceso event={relCard && !event.relectura ? { ...event, relectura: relCard } : event} timeStatus={null} onRegister={(p) => onRegister(p)} empresa={empresa}>
            {/* La fila (30/11, claude/monitor-lpr-mejoras-propuesta): a la izquierda la FOTO de la chapa
                (antes iba el logo de la marca y la captura sólo se veía en la grande), el resultado en
                castellano, y con fondo sólo las que piden que alguien las mire. El resto va tranquilo. */}
            <div data-atencion={at.nivel || undefined} className={cn(
                "relative px-4 py-2.5 cursor-pointer transition-colors group border-b border-border last:border-0 hover:bg-accent",
                at.nivel === "alerta" ? "bg-[var(--mal-suave)]" : at.nivel === "mirar" ? "bg-[var(--aviso-suave)]" : "",
            )}>
                {(at.nivel || (tipo?.dot && tipo.key !== "desconocido")) && <span className={cn("absolute left-0 top-0 bottom-0 w-1", at.nivel === "alerta" ? "pleno-mal" : at.nivel === "mirar" ? "bg-[var(--aviso)]" : tipo?.dot)} />}
                <div className="flex items-center gap-3">
                    <FotoDeFila chapas={fotos.chapas} vehiculo={fotos.vehiculo} captura={fullImageUrl} recuperada={esRecuperada(event as { details?: string | null; porque?: unknown })} />
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            {chCard.omni ? (
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="text-[15px] font-bold tabular-nums tracking-[0.04em] text-foreground">{textoChapa(chCard)}</span>
                                    <MarcaOmniVision r={relCard} tamano="xs" />
                                </span>
                            ) : isAnomalous ? (
                                <span className="inline-flex items-center gap-1.5 text-[13px] font-bold tono-aviso">
                                    {leyendo ? <Loader2 size={13} /> : <AlertTriangle size={13} />}
                                    {leyendo ? "Leyendo…" : "Sin lectura"}
                                    {relCard && <MarcaOmniVision r={relCard} tamano="xs" soloIcono />}
                                </span>
                            ) : (
                                <span className="inline-flex items-center gap-1.5"><span className="text-[15px] font-bold tabular-nums tracking-[0.04em] text-foreground">{event.plateDetected}</span><MarcaFormatoChapa plate={event.plateDetected} /><MarcaVerificacion plate={event.plateDetected} r={relCard} tamano="xs" onCorregir={event.id ? (omni) => setCorregirOmni(omni) : undefined} /><MarcaCorregida porque={event.porque} /></span>
                            )}
                            {watchStyle && (esRequerida(watch?.label, watch?.motivo)
                                ? <CartelRequerida tam="sello" motivo={watch?.motivo} />
                                : <span className={cn("inline-flex items-center gap-1 text-[11px] font-bold px-1.5 py-0.5 rounded-[6px]", watchStyle.badge)} title={watch?.label || ""}><ShieldAlert size={11} /> {watchMeta?.label}</span>)}
                            {/* Quién es, si se sabe. «Desconocido» ya lo dice el resultado («No registrada»). */}
                            {!watchStyle && tipo && tipo.key !== "desconocido" && <span className={cn("inline-flex items-center text-[11px] font-semibold px-1.5 py-0.5 rounded-[6px]", tipo.badge, "text-foreground")}>{tipo.label}{tipo.key === "residente" && event.user?.unit?.name ? ` · ${event.user.unit.name}` : ""}</span>}
                            {/* El resultado, en castellano. Sólo grita lo que hay que mirar. */}
                            {!isAnomalous && !(watchStyle && event.decision !== "GRANT") && <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold", res.tono === "bien" ? "tono-bien" : res.tono === "mal" ? "chip-mal px-1.5 py-0.5 rounded-[6px]" : res.tono === "aviso" ? "tono-aviso" : "text-muted-foreground")}>
                                {res.tono === "bien" && <CheckCircle2 size={12} />}{res.texto}
                            </span>}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            {empresa && <img src={empresa.logo} alt={empresa.nombre} title={empresa.nombre} className="h-4 w-auto max-w-16 object-contain" />}
                        </div>
                        {watch?.motivo && <p className={cn("text-[11.5px] font-semibold mt-1 truncate", watchMeta?.text)} title={watch.motivo}>{watch.motivo}</p>}
                        {watch?.contexto?.frase && <p className="text-[11.5px] mt-0.5 truncate text-muted-foreground" title={watch.contexto.frase}>{watch.contexto.frase}</p>}
                        {isAnomalous && relCard?.plate && <div className="mt-1"><SugerenciaRelectura r={relCard} soloContexto /></div>}
                        {sugParecida && event.id && <SugerenciaParecida eventId={event.id} sug={sugParecida} verificada={compararLectura(event.plateDetected, relCard)?.estado === "coincide"} alCorregir={(r) => parecidasCtx.alCorregir(event.id, r.plate, r.decision, sugParecida)} />}
                        {(event.user?.name || marcaEv || meta.Tipo) && (
                            <p className="mt-0.5 truncate text-[12px]">
                                {event.user?.name && <span className="font-semibold text-foreground">{event.user.name}</span>}
                                {event.user?.name && (marcaEv || meta.Tipo) && <span className="text-muted-foreground"> · </span>}
                                {(marcaEv || meta.Tipo) && <span className={cn("text-muted-foreground", marcaEv?.deCamara && "italic")} title={!marcaEv ? undefined : marcaEv.deCamara ? `${marcaEv.marca} · ${AVISO_MARCA_CAMARA}` : `${marcaEv.marca} · del padrón`}>{[marcaEv?.marca, marcaEv ? (datoDeCamara(meta.Modelo) || tipoVeh) : tipoVeh].filter(Boolean).join(" · ")}</span>}
                            </p>
                        )}
                        <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground min-w-0">
                            <span className="shrink-0 tabular-nums"><TimeAgo timestamp={event.timestamp} /></span>
                            {event.device?.name && <span className="truncate">&middot; {event.device.name}</span>}
                            {/* Cómo se leyó y con qué confianza: ANPR de la cámara o RTSP Detect del contenedor. Discreto: es un dato de calidad, no la captura. */}
                            {rotuloLectura(event.details) && <span className="shrink-0 tabular-nums">&middot; {rotuloLectura(event.details)}</span>}
                            {at.motivo && !watchStyle && <span className={cn("shrink-0 font-semibold", at.nivel === "alerta" ? "tono-mal" : "tono-aviso")}>&middot; {at.motivo}</span>}
                            {/* No es de nadie y vuelve: se dice, sin hacer ruido. La decisión se toma en «Frecuentes». */}
                            {event.frecuencia?.dias && !watchStyle && <span className="shrink-0 inline-flex items-center gap-1 font-semibold text-foreground" title="Matrícula sin registrar que se leyó en varios días distintos. Está en «Frecuentes», arriba, para registrarla o sacarla de la lista."><Repeat size={11} className="text-muted-foreground" /> Vino {fraseDeFrecuencia(event.frecuencia.dias)}</span>}
                        </div>
                    </div>
                    {/* Las acciones, todas del mismo gris: el azul aparece al pasar. Antes eran cinco colores. */}
                    <div className="flex items-center gap-0.5 shrink-0 self-center">
                        {event.plateDetected && !isAnomalous && (<>
                            <button onClick={(e) => { e.stopPropagation(); setInvestigar(event.plateDetected!); }} title="Investigar esta matrícula" aria-label="Investigar esta matrícula" className={ACCION_DE_FILA}><Search size={17} /></button>
                            <MinInteriorButton plate={event.plateDetected} className={cn("!p-2 !text-muted-foreground hover:!text-[var(--accion)]", ACCION_DE_FILA)} />
                            {event.decision !== "GRANT" && <button onClick={(e) => { e.stopPropagation(); onRegister(event.plateDetected!); }} title="Registrar esta matrícula" aria-label="Registrar esta matrícula" className={ACCION_DE_FILA}><UserPlus size={17} /></button>}
                        </>)}
                        {nvrCh != null && <button onClick={(e) => { e.stopPropagation(); setShowVid(true); }} title="Ver la grabación de este momento" aria-label="Ver la grabación" className={ACCION_DE_FILA}><PlayCircle size={17} /></button>}
                        {onPlaza && !isAnomalous && <button onClick={(e) => { e.stopPropagation(); if (event.plateDetected) onPlaza?.(String(event.plateDetected).toUpperCase()); }} title={hasPlaza ? "Ver su plaza y el camino" : "Sin plaza: tocá para asignarle una"} aria-label="Plaza de parking" className={cn(ACCION_DE_FILA, hasPlaza && "tono-bien")}><SquareParking size={17} /></button>}
                    </div>
                </div>
            </div>
        </VisorEventoAcceso>
        {/* El visor único (vivo · grabación · evidencias), abierto en Grabación en el instante de la lectura. */}
        {showVid && nvrCh != null && (event as any).device?.id && <VerGrabacion deviceId={(event as any).device.id} nombre={(event as any).device?.name} canal={nvrCh} instanteMs={new Date(event.timestamp).getTime()} onClose={() => setShowVid(false)} />}
        {corregirOmni && event.id && (
            <CorregirOmniDialog
                abierto={!!corregirOmni}
                onCerrar={() => setCorregirOmni(null)}
                eventId={event.id}
                plateCamara={event.plateDetected}
                plateOmni={corregirOmni}
                confianza={relCard?.confianza ?? null}
                onSaved={() => { setCorregirOmni(null); router.refresh(); }}
            />
        )}
        <FichaMatriculaDrawer plate={investigar} abierto={!!investigar} onCerrar={() => setInvestigar(null)} />
      </>
    );
});



/**
 * ¿Lo que se ve está al día? La pantalla lo sabía y no lo decía: con el vivo cortado seguía igual,
 * con las lecturas de hace un rato. Tres estados: en vivo; sin el vivo pero refrescando cada 5 s; y
 * sin respuesta del servidor, que es cuando lo que se ve puede ser viejo.
 */
const SIN_DATOS_MS = 20_000;
function EstadoDelVivo({ conectado, ultimaBuena }: { conectado: boolean; ultimaBuena: number }) {
    const [ahora, setAhora] = useState(0);
    useEffect(() => { const t0 = setTimeout(() => setAhora(Date.now()), 0); const iv = setInterval(() => setAhora(Date.now()), 2000); return () => { clearTimeout(t0); clearInterval(iv); }; }, []);
    const atraso = ultimaBuena && ahora ? ahora - ultimaBuena : 0;
    const e = !ultimaBuena ? { punto: "bg-muted-foreground/50", clase: "text-muted-foreground", texto: "Conectando…", ayuda: "Pidiendo las lecturas al servidor." }
        : atraso > SIN_DATOS_MS ? { punto: "pleno-mal", clase: "tono-mal", texto: `Sin datos desde hace ${atraso < 90_000 ? `${Math.round(atraso / 1000)} s` : `${Math.round(atraso / 60_000)} min`}`, ayuda: "El servidor no contesta: lo que se ve puede ser viejo. Se sigue intentando solo." }
            : !conectado ? { punto: "bg-[var(--aviso)]", clase: "tono-aviso", texto: "Sin conexión en vivo", ayuda: "Las lecturas no están llegando al instante: la pantalla las vuelve a pedir cada 5 segundos, así que pueden aparecer con unos segundos de demora." }
                : { punto: "bg-[var(--bien)]", clase: "text-muted-foreground", texto: "En vivo", ayuda: "Las lecturas llegan al instante." };
    return (
        <p role="status" title={e.ayuda} className={cn("flex items-center gap-1.5 text-[11.5px] font-semibold whitespace-nowrap", e.clase)}>
            <span className={cn("h-1.5 w-1.5 rounded-full", e.punto)} />{e.texto}
        </p>
    );
}

/**
 * Una columna del monitor: todo lo de un sentido.
 *
 * Antes eran tres columnas y dos mentían: «Entradas» y «Salidas» listaban TODAS las
 * lecturas (las dos recibían `filteredEvents`), así que una salida aparecía en Entradas y
 * el operador tenía que mirar el nombre de la cámara para saber qué estaba viendo. La del
 * centro repetía la misma lista por tercera vez debajo de la última captura.
 *
 * Ahora cada columna es un sentido completo, de arriba abajo: la última lectura en
 * grande, sus cámaras con la lectura de cada una, y las lecturas de ese sentido nada más.
 */
/** Lo que dice la lista del sentido en cuatro números. Va al costado cuando hay una sola cámara. */
function ResumenSentido({ eventos }: { eventos: any[] }) {
    const sinLeer = (e: any) => !e.plateDetected || ["NO_LEIDA", "unknown", "S/P"].includes(e.plateDetected);
    const filas: [string, number, string][] = [
        ["Permitidas", eventos.filter((e) => e.decision === "GRANT").length, "tono-bien"],
        ["No registradas", eventos.filter((e) => e.decision !== "GRANT" && !sinLeer(e) && !e.user?.id).length, ""],
        ["Sin lectura", eventos.filter(sinLeer).length, "tono-aviso"],
        ["Residentes", eventos.filter((e) => e.user?.id).length, ""],
    ];
    return (
        <div className="aspect-video rounded-lg border border-border bg-card px-3 py-2.5 flex flex-col">
            <p className="text-[11px] font-semibold text-muted-foreground">En la lista</p>
            <div className="flex-1 grid grid-cols-2 gap-x-3 content-center">
                {filas.map(([r, n, tono]) => (
                    <div key={r} className="py-1">
                        <p className={cn("text-[18px] font-bold tabular-nums leading-none", n > 0 && tono)}>{n}</p>
                        <p className="text-[11px] text-muted-foreground mt-1">{r}</p>
                    </div>
                ))}
            </div>
        </div>
    );
}

function ColumnaSentido({ dir, camaras, eventos, ultimaPorCamara, cargando, onRegister, platesPark, watchMap, onPlaza, logos, hayMas, trayendo, alTraerAnteriores }: {
    dir: "ENTRY" | "EXIT";
    camaras: any[];
    eventos: any[];
    ultimaPorCamara: (id: string) => any;
    cargando: boolean;
    onRegister: (p?: string) => void;
    platesPark: Set<string>;
    watchMap: Record<string, any>;
    logos: LogosMatricula;
    /** Sin «Plazas de parking» (función de LPR) no hay botón de plaza. */
    onPlaza?: (plate: string) => void;
    /** Hay lecturas más viejas de este sentido para traer (dentro de las 24 h y con los filtros puestos). */
    hayMas: boolean;
    trayendo: boolean;
    alTraerAnteriores: () => void;
}) {
    const entrada = dir === "ENTRY";
    /* Las que piden que alguien las mire (lib/monitor-lpr): se cuentan arriba y se pueden dejar solas.
       La hora se toma cada 5 s: decide cuándo una «sin lectura» dejó de ser reciente. */
    const relecturas = useContext(RelecturasCtx), parecidas = useContext(ParecidasCtx).mapa;
    const [ahora, setAhora] = useState(0);
    useEffect(() => { const t0 = setTimeout(() => setAhora(Date.now()), 0); const iv = setInterval(() => setAhora(Date.now()), 5000); return () => { clearTimeout(t0); clearInterval(iv); }; }, []);
    const paraMirar = useMemo(() => (ahora ? eventos.filter((e) => atencionDeFila(e, { watchMap, relecturas, parecidas, ahora }).nivel) : []), [eventos, watchMap, relecturas, parecidas, ahora]);
    const [soloMirar, setSoloMirar] = useState(false);
    const filtrando = soloMirar && paraMirar.length > 0;
    // La primera ya está en grande arriba: la lista arranca en la segunda. Con «para mirar», van todas las que lo piden.
    const lista = filtrando ? paraMirar : eventos.slice(1);
    const Icono = entrada ? LogIn : LogOut;
    const interiores = camaras.filter((c) => c.direction === "INTERIOR").length, propias = camaras.length - interiores;
    const sinLeer = eventos.filter((e) => !e.plateDetected || ["NO_LEIDA", "unknown", "S/P"].includes(e.plateDetected)).length;
    const ultimaDeCamaras = camaras.filter((d) => d.direction !== "INTERIOR").map((d: any) => ultimaPorCamara(d.id)).filter((e: any) => e?.timestamp)
        .sort((a: any, b: any) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
    return (
        <section className="flex flex-col min-h-0 overflow-hidden">
            {/* Encabezado del sentido */}
            <div className="shrink-0 flex items-center gap-2.5 px-4 h-11 border-b border-border">
                <span className={cn("w-7 h-7 rounded-md grid place-items-center border border-border bg-muted", entrada ? "text-emerald-500" : "text-orange-500")}><Icono size={15} /></span>
                <h2 className="text-[14px] font-bold">{entrada ? "Entradas" : "Salidas"}</h2>
                <span className="text-[11.5px] text-muted-foreground tabular-nums">{propias} cámara{propias === 1 ? "" : "s"}{interiores ? ` · ${interiores} interior` : ""}</span>
                <span className="ml-auto flex items-center gap-2 text-[11.5px] text-muted-foreground tabular-nums">
                    <span><b className="text-foreground">{eventos.length}</b> en la lista</span>
                    {sinLeer > 0 && <span>· {sinLeer} sin lectura</span>}
                    {paraMirar.length > 0 && (
                        <button type="button" onClick={() => setSoloMirar((v) => !v)} aria-pressed={filtrando}
                            title={filtrando ? "Volver a ver todas las lecturas" : "Dejar sólo las que piden que alguien las mire: lista negra, del padrón denegadas, sin lectura, parecidas a una del padrón"}
                            className={cn("inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-semibold transition-colors", filtrando ? "chip-aviso" : "tono-aviso hover:bg-[var(--aviso-suave)]")}>
                            <AlertTriangle size={12} /> {paraMirar.length} para mirar{filtrando && <X size={12} />}
                        </button>
                    )}
                </span>
            </div>

            {/* La última lectura y las cámaras, lado a lado y las dos en 16:9.
                La versión anterior apilaba las cámaras debajo en una tira de 84 px de alto a todo
                el ancho: un cuadro 16:9 recortado a una franja, donde no se veía nada. Las
                cámaras son 16:9; si el recuadro no lo es, se mira un pedazo. */}
            <div className="shrink-0 p-4 border-b border-border">
                <div className="grid gap-3 items-start" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 31%)" }}>
                    {/* La última de la columna; si la lista todavía no la trae, la más nueva de sus cámaras. */}
                    <CenterShot ev={eventos[0] || ultimaDeCamaras} onRegister={onRegister} dir={dir} className="aspect-video" watchMap={watchMap} logos={logos} />
                    <div className={cn("grid gap-2", camaras.length > 2 ? "grid-cols-2" : "grid-cols-1")}>
                        {camaras.map((d: any) => <CamTile key={d.id} dev={d} accent={d.direction === "INTERIOR" ? "violet" : entrada ? "emerald" : "orange"} ev={ultimaPorCamara(d.id)} onRegister={onRegister} className="aspect-video" />)}
                        {/* Con una sola cámara sobra la mitad del costado: ahí va el resumen del sentido. */}
                        {camaras.length < 2 && <ResumenSentido eventos={eventos} />}
                        {camaras.length === 0 && <div className="aspect-video rounded-lg border border-dashed border-border grid place-items-center text-[11.5px] text-muted-foreground">Sin cámaras de {entrada ? "entrada" : "salida"}</div>}
                    </div>
                </div>
            </div>

            {/* Las lecturas del sentido */}
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                <div className="sticky top-0 z-10 px-4 py-2 bg-background/95 backdrop-blur border-b border-border text-[11px] font-semibold text-muted-foreground">
                    {filtrando ? "Para mirar" : "Lecturas recientes"}
                </div>
                {cargando && eventos.length === 0 ? (
                    <>{Array.from({ length: 6 }).map((_, i) => <VehicleCardSkeleton key={i} />)}</>
                ) : lista.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-32 text-muted-foreground">
                        <Car size={22} className="mb-2 opacity-30" />
                        <span className="text-[12px]">{eventos.length ? "Sólo la de arriba, por ahora" : "Sin lecturas con estos filtros en las últimas 24 horas"}</span>
                    </div>
                ) : (
                    lista.map((e) => <VehicleCard key={e.id} event={e} onRegister={onRegister} platesWithParking={platesPark} watchMap={watchMap} onPlaza={onPlaza} logos={logos} />)
                )}
                {/* El fondo de la lista: traer las anteriores o decir que no hay más. Antes se cortaba en 50 sin avisar. */}
                {!filtrando && eventos.length > 1 && (
                    <div className="px-4 py-3 text-center text-[11.5px] text-muted-foreground">
                        {hayMas
                            ? <Button type="button" variant="ghost" size="sm" onClick={alTraerAnteriores} disabled={trayendo} className="h-8 gap-1.5 text-[12px]">{trayendo ? <Loader2 size={13} /> : <ChevronDown size={13} />} Ver anteriores</Button>
                            : eventos.length >= POR_SENTIDO ? <span>Hasta acá el monitor (últimas 24 horas). Lo anterior está en el Historial.</span> : null}
                    </div>
                )}
            </div>
        </section>
    );
}

export default function MonitorLPR() {
    const [events, setEvents] = useState<FullAccessEvent[]>([]);
    const [socket, setSocket] = useState<Socket | null>(null);
    const [activeFilter, setActiveFilter] = useState<"ALL" | "GRANT" | "DENY">("ALL");
    const [filterColor, setFilterColor] = useState<string>("ALL");
    const [filterVehType, setFilterVehType] = useState<string>("ALL");
    const [stats, setStats] = useState({ total: 0, grants: 0, denies: 0 });
    /* El pedido liviano (30/11, app/actions/monitor-lpr.ts): por sentido, con los filtros aplicados en el
       servidor. Lo que el refresco necesita leer «al momento» va en refs, como el área. */
    const filtrosRef = useRef({ decision: "ALL" as "ALL" | "GRANT" | "DENY", color: "ALL", tipo: "ALL" });
    /** Hasta cuántas lecturas se guardan por sentido: crece cuando se traen las anteriores. */
    const topesRef = useRef<Record<Sentido, number>>({ ENTRY: POR_SENTIDO, EXIT: POR_SENTIDO });
    const huellaRef = useRef<string | null>(null);
    /** Lo que entró por el vivo mientras un pedido viajaba: el servidor contestó sin verlo y no se saca. */
    const recienRef = useRef<Set<string>>(new Set());
    const pidiendoRef = useRef(false), otraVezRef = useRef(false), reiniciarRef = useRef(true);
    const eventsRef = useRef<FullAccessEvent[]>([]);
    const [hayMas, setHayMas] = useState<Record<Sentido, boolean>>({ ENTRY: false, EXIT: false });
    /** El servidor ya dijo que no hay nada más viejo en ese sentido (dentro de las 24 h y con estos filtros). */
    const [agotado, setAgotado] = useState<Record<Sentido, boolean>>({ ENTRY: false, EXIT: false });
    const [trayendo, setTrayendo] = useState<Sentido | null>(null);
    /** Los colores y tipos que hay para elegir: de las 24 h, no de lo que quedó en pantalla. */
    const [opciones, setOpciones] = useState<{ colors: string[]; types: string[] }>({ colors: [], types: [] });
    /** Cuándo contestó bien el servidor por última vez: con eso se dice si lo que se ve está al día. */
    const [ultimaBuena, setUltimaBuena] = useState(0);
    /** Las que vienen seguido y no están registradas: el número del botón, y la bandeja. */
    const [verFrecuentes, setVerFrecuentes] = useState(false);
    const [frecuentes, setFrecuentes] = useState<number | null>(null);
    const contarFrecuentes = useCallback(() => { leerFrecuentes({ deviceIds: idsAreaRef.current }).then((r) => { if (r?.ok) setFrecuentes(r.total); }).catch(() => { }); }, []);
    // Cambia poco (se cuenta por días): al entrar y cada diez minutos alcanza.
    useEffect(() => { const t0 = setTimeout(contarFrecuentes, 1500); const iv = setInterval(() => { if (!document.hidden) contarFrecuentes(); }, 600_000); return () => { clearTimeout(t0); clearInterval(iv); }; }, [contarFrecuentes]);
    const [lastCapByDev, setLastCapByDev] = useState<Record<string, any>>({});
    const [isConnected, setIsConnected] = useState(false);
    const [devices, setDevices] = useState<Device[]>([]);
    // Áreas de Dispositivos (21/10, Nico): las columnas muestran sólo las cámaras del área elegida y
    // sus lecturas. Los números de «Hoy» siguen siendo del día entero (salen del servidor).
    const fa = useFiltroArea("monitor-lpr");
    /** Los equipos del área elegida (null = todas), en un ref: el refresco cada 5 s lo lee al momento. */
    const idsAreaRef = useRef<string[] | null>(null);
    const [streams, setStreams] = useState<string[]>([]);
    const router = useRouter();
    const [units, setUnits] = useState<any[]>([]);
    const [groups, setGroups] = useState<any[]>([]);
    const [parkingSlots, setParkingSlots] = useState<any[]>([]);
    const [registerOpen, setRegisterOpen] = useState(false);
    const [registerInit, setRegisterInit] = useState<{ plate?: string } | undefined>(undefined);
    // Lista negra, merodeo e intrusión ya no saltan acá: van a la pila de avisos de toda la app
    // (components/avisos, 20/10). Este monitor sólo conserva el contador de lecturas para revisar.
    const [eventsLoading, setEventsLoading] = useState(true);
    const [verDetecciones, setVerDetecciones] = useState(false);
    /* La columna de las interiores (26/11): se muestra si hay cámaras interiores y no se la ocultó.
       Se recuerda por navegador; es una preferencia de quien mira, no del sistema. */
    const [verInteriores, setVerInteriores] = useState(true);
    useEffect(() => { try { if (localStorage.getItem("monitorLpr.interiores") === "0") setTimeout(() => setVerInteriores(false), 0); } catch { } }, []);
    const cambiarInteriores = (v: boolean) => { setVerInteriores(v); try { localStorage.setItem("monitorLpr.interiores", v ? "1" : "0"); } catch { } };
    const [fichaInterior, setFichaInterior] = useState<string | null>(null);
    /** La detección abierta desde el cajón. Al cerrarla se vuelve al cajón, como en la ficha del evento. */
    const [fichaDet, setFichaDet] = useState<DetItem | null>(null);
    const [geomDet, setGeomDet] = useState<Geom | undefined>(undefined);
    // Las alarmas de intrusión y sus acciones (confirmar, falsa, resolver), las mismas que el
    // monitor de intrusión: la ficha y el cajón de Detecciones dejan de ser sólo para mirar.
    const alarmas = usarAlarmasIntrusion();
    useEffect(() => {
        setGeomDet(undefined);
        if (!fichaDet?.deviceId) return;
        getAnalyticsGeometryBatch([fichaDet.deviceId]).then((g) => setGeomDet(g?.[fichaDet.deviceId!])).catch(() => { });
    }, [fichaDet?.deviceId]);
    const pendingRef = useRef<any[]>([]);

    const lastEntry = events.find(e => e.direction === 'ENTRY');
    const lastExit = events.find(e => e.direction === 'EXIT');

    const claveDelPedido = () => JSON.stringify([idsAreaRef.current, filtrosRef.current]);
    const loadInitialData = async () => {
        // Uno por vez. Si llega otro pedido mientras tanto (cambió un filtro), se repite al terminar.
        if (pidiendoRef.current) { otraVezRef.current = true; return; }
        pidiendoRef.current = true;
        recienRef.current = new Set();
        const clave = claveDelPedido(), f = filtrosRef.current;
        try {
            const r = await leerMonitorLpr({ deviceIds: idsAreaRef.current, decision: f.decision, color: f.color, tipo: f.tipo, huella: reiniciarRef.current ? null : huellaRef.current });
            // Cambió el área o un filtro mientras viajaba: esta respuesta es de la pregunta anterior.
            if (clave !== claveDelPedido()) { otraVezRef.current = true; return; }
            if (!r?.ok) return;
            setUltimaBuena(Date.now());
            setEventsLoading(false);
            // «Igual que antes»: el navegador ya lo tiene, no viajó nada.
            if (r.igual || r.anteriores) return;
            huellaRef.current = r.huella;
            const desdeCero = reiniciarRef.current; reiniciarRef.current = false;
            const recien = recienRef.current;
            setEvents((prev) => unirLecturas(desdeCero ? prev.filter((e) => recien.has(e.id)) : prev, r.lecturas as unknown as FullAccessEvent[], topesRef.current, recien));
            setStats(r.hoy);
            setHayMas(r.hayMas);
            setOpciones(r.opciones);
        } catch (error) {
            console.error("Error loading LPR data:", error);
        } finally {
            pidiendoRef.current = false;
            if (otraVezRef.current) { otraVezRef.current = false; void loadInitialData(); }
        }
    };
    /** Empezar de nuevo: cambió el área o un filtro, lo que había en pantalla es de otra pregunta. */
    const pedirDeCero = () => {
        reiniciarRef.current = true; huellaRef.current = null;
        topesRef.current = { ENTRY: POR_SENTIDO, EXIT: POR_SENTIDO };
        setAgotado({ ENTRY: false, EXIT: false });
        setEventsLoading(true);
        void loadInitialData();
    };
    /** «Ver anteriores»: una tanda más vieja de ese sentido, con los mismos filtros. */
    const traerAnteriores = async (sentido: Sentido) => {
        const suyas = eventsRef.current.filter((e) => e.direction === sentido);
        const ultima = suyas[suyas.length - 1];
        if (!ultima || trayendo) return;
        setTrayendo(sentido);
        const clave = claveDelPedido(), f = filtrosRef.current;
        try {
            const r = await leerMonitorLpr({ deviceIds: idsAreaRef.current, decision: f.decision, color: f.color, tipo: f.tipo, antes: { sentido, ts: new Date(ultima.timestamp).toISOString() } });
            if (clave !== claveDelPedido() || !r?.ok || r.igual || !r.anteriores) return;
            const nuevas = r.lecturas as unknown as FullAccessEvent[];
            topesRef.current = { ...topesRef.current, [sentido]: Math.min(TOPE_POR_SENTIDO, topesRef.current[sentido] + POR_SENTIDO) };
            setEvents((prev) => { const ya = new Set(prev.map((e) => e.id)); return [...prev, ...nuevas.filter((e) => !ya.has(e.id))].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()); });
            if (!r.hayMas || topesRef.current[sentido] >= TOPE_POR_SENTIDO) setAgotado((a) => ({ ...a, [sentido]: true }));
        } catch { /* queda el botón para volver a probar */ }
        finally { setTrayendo(null); }
    };

    // Las lectoras de barrera y las interiores que miran un acceso (trackAcceso): a esas
    // últimas las lee el contenedor, no la cámara, y sus lecturas no llegan por el socket
    // de access_event, así que su última captura se vuelve a pedir cada tanto.
    const esCamaraDeAcceso = (x: any) => x.deviceType === "LPR_CAMERA" || (x.deviceType === "LPR_INTERIOR" && !!x.trackAcceso);
    // Sólo las que leen matrículas de un acceso —ANPR de la cámara (LPR_CAMERA) o lectura de OmniVision
    // (LPR_INTERIOR que mira un acceso)— y que no estén apagadas por su área (22/10).
    useEffect(() => { Promise.all([getDevices(), getEquiposApagados().catch(() => [] as string[])]).then(([d, off]: any) => { const ap = new Set<string>(off || []); setDevices((d || []).filter((x: any) => esCamaraDeAcceso(x) && !ap.has(x.id))); }).catch(() => {}); getLastEventPerDevice().then(setLastCapByDev).catch(() => {}); getAvailableStreams().then((s: any) => setStreams(s || [])).catch(() => {}); }, []);
    const hayInterioresDeAcceso = useMemo(() => devices.some((x: any) => x.deviceType === "LPR_INTERIOR"), [devices]);
    useEffect(() => {
        if (!hayInterioresDeAcceso) return;
        const iv = setInterval(() => { getLastEventPerDevice().then(setLastCapByDev).catch(() => {}); }, REFRESCO_LECTURAS_INTERIOR_MS);
        return () => clearInterval(iv);
    }, [hayInterioresDeAcceso]);
    const [platesPark, setPlatesPark] = useState<Set<string>>(new Set());
    /** La matrícula cuya plaza se está mirando o asignando. Un solo cajón para toda la pantalla, no uno por fila. */
    const [plazaDe, setPlazaDe] = useState<string | null>(null);
    const plazasOn = useFuncion("LPR_PLAZAS");
    useEffect(() => { Promise.all([getUnits(), getAccessGroups(), getParkingSlots()]).then(([u, g, p]: any) => { setUnits(u || []); setGroups(g || []); setParkingSlots(p || []); }).catch(() => {}); getPlatesWithParking().then((pl) => setPlatesPark(new Set(pl))).catch(() => {}); }, []);

    // Watchlist (lista negra / búsqueda / VIP) — resaltado + sonido
    const [watchMap, setWatchMap] = useState<Record<string, any>>({});
    const [showWatch, setShowWatch] = useState(false);
    // El silencio es el de la pila de avisos (lib/avisos-pantalla): uno solo para todo el panel.
    const [silencioAvisos, setSilencioAvisos] = useSilencioAvisos();
    const soundOn = !silencioAvisos;
    const soundOnRef = useRef(true);
    useEffect(() => { soundOnRef.current = soundOn; }, [soundOn]);
    const audioCtxRef = useRef<any>(null);
    const lastAlertRef = useRef<Record<string, number>>({});
    // Los interruptores de cada pestaña de Usuarios («Cómo se comporta»): color propio y sonido
    // al pasar. Se releen con la lista negra, así un cambio llega sin recargar la pantalla.
    const [comportamiento, setComportamiento] = useState<Comportamiento>(normalizarComportamiento(COMPORTAMIENTO_DEFECTO));
    const comportamientoRef = useRef(comportamiento);
    useEffect(() => { comportamientoRef.current = comportamiento; }, [comportamiento]);
    const refreshWatch = useCallback(() => {
        getWatchMap().then((m) => setWatchMap(m || {})).catch(() => { });
        getComportamientoPadron().then(setComportamiento).catch(() => { /* queda lo anterior */ });
    }, []);
    // Qué matrícula es de qué empresa (con logo): proveedores registrados y visitas abiertas.
    // Al ritmo de la lista de vigilancia: una visita nueva tarda a lo sumo un minuto en mostrar el logo.
    const [logos, setLogos] = useState<LogosMatricula>({});
    const refrescarLogos = useCallback(() => { logosPorMatricula().then(setLogos).catch(() => { }); }, []);
    useEffect(() => { refrescarLogos(); const iv = setInterval(refrescarLogos, 60000); return () => clearInterval(iv); }, [refrescarLogos]);
    useEffect(() => { refreshWatch(); const iv = setInterval(refreshWatch, 60000); return () => clearInterval(iv); }, [refreshWatch]);
    // El navegador bloquea el audio hasta que el usuario interactúa: desbloqueamos el
    // AudioContext en el primer gesto (click/tecla) para que las alertas suenen.
    useEffect(() => {
        const unlock = () => {
            try {
                const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
                if (!audioCtxRef.current) audioCtxRef.current = new AC();
                if (audioCtxRef.current.state === "suspended") audioCtxRef.current.resume();
            } catch { }
        };
        window.addEventListener("pointerdown", unlock);
        window.addEventListener("keydown", unlock);
        return () => { window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock); };
    }, []);
    // Beep sintetizado (Web Audio) — no depende de un archivo ni de la caché. urgent = patrón doble.
    const beep = useCallback((urgent = false) => {
        try {
            const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
            const ctx = audioCtxRef.current || (audioCtxRef.current = new AC());
            if (ctx.state === "suspended") ctx.resume();
            const now = ctx.currentTime;
            const tones = urgent ? [988, 1319, 988, 1319] : [880, 660];
            tones.forEach((f, i) => {
                const o = ctx.createOscillator(); const g = ctx.createGain();
                o.type = "square"; o.frequency.value = f;
                const t0 = now + i * 0.16;
                g.gain.setValueAtTime(0.0001, t0);
                g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.01);
                g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
                o.connect(g); g.connect(ctx.destination);
                o.start(t0); o.stop(t0 + 0.16);
            });
        } catch { }
    }, []);
    const playWatchAlert = useCallback((plate: string, urgent = false) => {
        if (!soundOnRef.current) return;
        const now = Date.now();
        if (lastAlertRef.current[plate] && now - lastAlertRef.current[plate] < 4000) return; // throttle por placa
        lastAlertRef.current[plate] = now;
        beep(urgent);
    }, [beep]);

    // Auto-refresh cada 5s: mismo efecto que el botón de refrescar (re-baja los eventos
    // con snapshotPath actualizado, no sólo cache-bust de imágenes).
    useEffect(() => {
        // Con la pestaña oculta no se pide: al volver se sincroniza (onVisible, más abajo).
        const id = setInterval(() => { if (!document.hidden) loadInitialData(); }, 5000);
        return () => clearInterval(id);
    }, []);

    useEffect(() => {
        loadInitialData();
        // Conectar al MISMO origen con el path proxificado por NPM/next-server (/io/socket.io).
        // Con el path por defecto (/socket.io) el socket quedaba OFFLINE al entrar por el dominio.
        // Transporte POLLING only: por el dominio, el upgrade a WebSocket pasa por el doble
        // proxy (NPM → next-server → server.js) y falla con "Invalid frame header", spameando
        // reintentos. El long-polling es estable y casi en tiempo real; evita el flood.
        const newSocket = io(window.location.origin, {
            path: "/io/socket.io",
            transports: ["polling"],
            upgrade: false,
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 8000,
            timeout: 8000,
        });

        // Robustez: si el server se reinicia o se corta la red, al RE-conectar re-sincronizamos
        // (los eventos emitidos durante la desconexión no se re-emiten solos).
        let hadSession = false;
        newSocket.on("connect", () => {
            setIsConnected(true);
            if (hadSession) loadInitialData();
            hadSession = true;
        });
        newSocket.on("disconnect", () => setIsConnected(false));
        newSocket.on("connect_error", () => setIsConnected(false));
        // Watchdog: si quedó desconectado (sesión muerta, 400 en polling), forzar reconexión limpia.
        const watchdog = setInterval(() => {
            if (!newSocket.connected) { try { newSocket.connect(); } catch { } }
        }, 10000);
        // Al volver a la pestaña: reconectar si hace falta y re-sincronizar.
        const onVisible = () => {
            if (document.visibilityState === "visible") {
                if (!newSocket.connected) { try { newSocket.connect(); } catch { } }
                loadInitialData();
            }
        };
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("online", onVisible);

        newSocket.on("access_event", (event: FullAccessEvent) => {
            // Only LPR events
            if (event.accessType !== "PLATE") return;

            const eventTime = new Date(event.timestamp).getTime();
            const limit = Date.now() - 24 * 60 * 60 * 1000;
            if (eventTime < limit) return;

            // Skip door open/close
            const plate = (event.plateDetected || '').toUpperCase();
            if (plate === 'DOOR_OPEN' || plate === 'DOOR_CLOSE') return;

            // Sonido al pasar, según la pestaña de quien pasa (Usuarios → «Cómo se comporta»): en
            // búsqueda suena por defecto; residentes, personal, etc. sólo si se prendió. La lista
            // NEGRA no pasa por acá: la maneja la pila crítica, con su alarma urgente aparte.
            const clase = claseDeLectura((event as any).user, (event as any).watch?.category);
            if (clase && clase !== "alerta" && plate && comportamientoRef.current[clase as ClaveComportamiento]?.sonido) playWatchAlert(plate);

            // Buffer the event; a 250ms flush loop coalesces bursts into a single render
            // so the main thread stays free to paint incoming snapshots.
            pendingRef.current.push(event);
            if (event.id) recienRef.current.add(event.id);
        });

        // Un disparo sin vehículo (OmniVision no vio ningún vehículo en la foto de una NO_LEIDA): se
        // mostró al llegar porque todavía no se sabía, y se saca apenas se sabe (24/10, vision-relectura).
        newSocket.on("lectura_descartada", (d: { accessEventId?: string }) => {
            const id = d?.accessEventId; if (!id) return;
            pendingRef.current = pendingRef.current.filter((e) => e.id !== id);
            setEvents((prev) => {
                const ev = prev.find((e) => e.id === id); if (!ev) return prev;
                setStats((s) => ({ total: Math.max(0, s.total - 1), grants: s.grants - (ev.decision === "GRANT" ? 1 : 0), denies: Math.max(0, s.denies - (ev.decision === "DENY" ? 1 : 0)) }));
                return prev.filter((e) => e.id !== id);
            });
        });

        // La relectura de OmniVision está lista (30/11): se la va a buscar ya, sin esperar al sondeo.
        // Las que llegan juntas (una tanda del worker) se piden en un solo viaje.
        let porPedir: string[] = [], tPedir: ReturnType<typeof setTimeout> | null = null;
        newSocket.on("relectura_lista", (d: { accessEventId?: string }) => {
            const id = d?.accessEventId; if (!id) return;
            porPedir.push(id);
            if (tPedir) return;
            tPedir = setTimeout(() => {
                const ids = [...new Set(porPedir)]; porPedir = []; tPedir = null;
                relecturasDeEventos(ids).then((m) => { if (Object.keys(m).length) setRelecturas((r) => ({ ...r, ...m })); }).catch(() => { });
            }, 300);
        });

        // OmniVision leyó una NO_LEIDA y la chapa es de alguien del padrón (26/11, vision-relectura):
        // el evento pasa a válido. Se actualiza en su lugar —la chapa, la persona y la decisión—, sin
        // volver a contarlo: ya estaba en el total, sólo cambia de denegado a permitido.
        newSocket.on("lectura_validada", (d: { accessEventId?: string; plate?: string; decision?: string; user?: FullAccessEvent["user"]; details?: string; porque?: unknown }) => {
            const id = d?.accessEventId; if (!id || !d.plate) return;
            const aplicar = (e: FullAccessEvent): FullAccessEvent => (e.id === id ? { ...e, plateDetected: d.plate!, decision: "GRANT", user: d.user ?? e.user, details: d.details ?? e.details, ...(d.porque ? { porque: d.porque } : {}) } as FullAccessEvent : e);
            pendingRef.current = pendingRef.current.map(aplicar);
            setEvents((prev) => {
                const ev = prev.find((e) => e.id === id); if (!ev) return prev;
                if (ev.decision !== "GRANT") {
                    setStats((s) => ({ ...s, grants: s.grants + 1, denies: Math.max(0, s.denies - (ev.decision === "DENY" ? 1 : 0)) }));
                }
                return prev.map(aplicar);
            });
            setLastCapByDev((m) => { const n = { ...m }; for (const k of Object.keys(n)) if (n[k]?.id === id) n[k] = aplicar(n[k]); return n; });
        });

        setSocket(newSocket);
        return () => {
            clearInterval(watchdog);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("online", onVisible);
            newSocket.disconnect();
        };
    }, []);

    // Flush buffered socket events at most ~4x/sec (batch) to avoid render storms.
    useEffect(() => {
        const iv = setInterval(() => {
            const batch = pendingRef.current;
            if (batch.length === 0) return;
            pendingRef.current = [];
            const ordered = batch.slice().reverse();
            // Por sentido: antes eran las 50 más nuevas de los dos juntos, y las salidas dejaban sin lugar a las entradas.
            setEvents(prev => sumarDelVivo(prev, ordered as FullAccessEvent[], topesRef.current));
            let g = 0, d = 0;
            for (const e of batch) { if (e.decision === "GRANT") g++; else if (e.decision === "DENY") d++; }
            setStats(s => ({ total: s.total + batch.length, grants: s.grants + g, denies: s.denies + d }));
        }, 250);
        return () => clearInterval(iv);
    }, []);

    // Popup automático de lecturas anómalas: cuando el toggle está activo, siembra las
    // mini-ventanas desde los eventos ya cargados (poll + socket), no solo de eventos nuevos.
    // Así aparecen apenas se activa, y quedan fijas hasta que el guardia las cierra.
    // Una sola fuente: el `watch` que trae el evento (socket o recarga) y, de respaldo, el mapa
    // de vigilancia por matrícula. El rol BLACKLISTED se sigue aceptando por el módulo facial.
    const esNegra = useCallback((e: any) => {
        const plate = String(e.plateDetected || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const cat = String(e.watch?.category || (plate && watchMap[plate]?.category) || "").toLowerCase();
        const role = String(e.user?.role || "").toUpperCase();
        return cat === "negra" || cat === "blacklisted" || role === "BLACKLISTED";
    }, [watchMap]);

    useEffect(() => { eventsRef.current = events; }, [events]);
    const vehFacets = opciones;
    // Un filtro cambia la pregunta: se le hace al servidor (antes se filtraban acá las 50 que hubiera).
    useEffect(() => {
        const antes = filtrosRef.current;
        if (antes.decision === activeFilter && antes.color === filterColor && antes.tipo === filterVehType) return;
        filtrosRef.current = { decision: activeFilter, color: filterColor, tipo: filterVehType };
        pedirDeCero();
    }, [activeFilter, filterColor, filterVehType]); // eslint-disable-line react-hooks/exhaustive-deps
    const filteredEvents = useMemo(() => {
        return events.filter(e => {
            const plate = (e.plateDetected || '').toUpperCase();
            if (plate === 'DOOR_OPEN' || plate === 'DOOR_CLOSE') return false;
            if (activeFilter !== "ALL" && e.decision !== activeFilter) return false;
            if (fa.filtrando && !fa.enArea((e as any).device?.id || (e as any).deviceId)) return false;
            if (filterColor !== "ALL" || filterVehType !== "ALL") {
                const m = parseVehicleMeta(e.details);
                if (filterColor !== "ALL" && m.color !== filterColor) return false;
                if (filterVehType !== "ALL" && m.typeLabel !== filterVehType) return false;
            }
            return true;
        });
    }, [events, activeFilter, filterColor, filterVehType, fa.filtrando, fa.enArea]);

    const entryEvents = useMemo(() => filteredEvents.filter(e => e.direction === 'ENTRY'), [filteredEvents]);
    const exitEvents = useMemo(() => filteredEvents.filter(e => e.direction === 'EXIT'), [filteredEvents]);
    const lprDevs = useMemo(() => devices.filter((x: any) => fa.enArea(x.id)), [devices, fa.enArea]);
    // Al cambiar el área: los ids nuevos y se vuelve a pedir enseguida (no al próximo refresco).
    const claveIds = fa.filtrando ? lprDevs.map((x: any) => x.id).sort().join(",") : "";
    const idsDelArea = useMemo(() => (fa.filtrando ? (claveIds ? claveIds.split(",") : []) : null), [fa.filtrando, claveIds]);
    useEffect(() => {
        idsAreaRef.current = fa.filtrando ? (claveIds ? claveIds.split(",") : []) : null;
        if (devices.length) { pedirDeCero(); contarFrecuentes(); }
    }, [claveIds, fa.filtrando, devices.length]); // eslint-disable-line react-hooks/exhaustive-deps
    // Las LPR de adentro (sentido INTERIOR, 26/11) se ven junto a las entradas, marcadas: su cuadro y su
    // última lectura, pero sus lecturas no entran a la lista ni a la foto grande de «Entradas».
    const interiorCams = useMemo(() => (lprDevs as { id: string; direction?: string }[]).filter((x) => x.direction === 'INTERIOR'), [lprDevs]);
    const columnaInterior = verInteriores && interiorCams.length > 0;
    // Con la columna del centro a la vista, las interiores viven ahí; oculta, vuelven junto a las entradas.
    const entryCams = useMemo(() => (lprDevs as any[]).filter((x: any) => x.direction === 'ENTRY' || (!columnaInterior && x.direction === 'INTERIOR')), [lprDevs, columnaInterior]);
    const exitCams = useMemo(() => (lprDevs as any[]).filter((x: any) => x.direction === 'EXIT'), [lprDevs]);
    /*
     * La doble verificación de OmniVision llega después que la NO_LEIDA: se pregunta cada pocos
     * segundos por las que todavía no la tienen (y son recientes), hasta que aparece.
     */
    const [relecturas, setRelecturas] = useState<Record<string, RelecturaEvento>>({});
    // Las cámaras con doble verificación (lib/modo-camara.ts): de esas se espera la relectura de
    // TODA lectura, no sólo de las NO_LEIDA. Sale de la lista de equipos y no del evento, porque el
    // evento que llega por el socket trae la cámara como la conoce server.js.
    const verifican = useMemo(() => new Set(devices.filter((x: any) => x.lprVerifica).map((x: any) => x.id as string)), [devices]);
    const esperando = useMemo(() => {
        const ahora = Date.now();
        const todos = [...events, ...Object.values(lastCapByDev)] as any[];
        return [...new Set(todos.filter((e) => e?.id && !e.sinEvento && (esSinLeer(e.plateDetected) || verifican.has(e.device?.id || e.deviceId)) && !e.relectura && !relecturas[e.id]
            && ahora - new Date(e.timestamp).getTime() < RELECTURA_ESPERA_MAX_MS).map((e) => e.id as string))];
    }, [events, lastCapByDev, relecturas, verifican]);
    useEffect(() => {
        if (!esperando.length) return;
        const desde = Date.now();
        const iv = setInterval(() => {
            if (Date.now() - desde > RELECTURA_ESPERA_MAX_MS) { clearInterval(iv); return; }
            relecturasDeEventos(esperando).then((m) => { if (Object.keys(m).length) setRelecturas((r) => ({ ...r, ...m })); }).catch(() => {});
        }, isConnected ? RELECTURA_SONDEO_CON_VIVO_MS : RELECTURA_SONDEO_MS);
        return () => clearInterval(iv);
    }, [esperando.join(","), isConnected]); // eslint-disable-line react-hooks/exhaustive-deps

    const lastByCam = useMemo(() => {
        const m: Record<string, any> = {};
        for (const e of events) { const id = (e as any).device?.id; if (id && !m[id]) m[id] = e; }
        return m;
    }, [events]);
    const openRegister = useCallback((plate?: string) => { if (!plate) return; setRegisterInit({ plate: String(plate).toUpperCase() }); setRegisterOpen(true); }, []);

    /* Las parecidas del padrón para las lecturas que no son de nadie (26/11). Se pide sólo por las
       chapas nuevas, todas juntas, y se recuerda lo pedido: la lista se re-renderiza cuatro veces por
       segundo con el socket y no puede convertirse en cuatro consultas por segundo. */
    const [parecidas, setParecidas] = useState<Record<string, Parecida<DelPadron>>>({});
    const pedidasRef = useRef<Set<string>>(new Set());
    useEffect(() => {
        const nuevas = [...new Set(events.filter((e) => e.decision !== "GRANT" && !e.user?.id && e.plateDetected && !esSinLeer(e.plateDetected))
            .map((e) => String(e.plateDetected).toUpperCase().replace(/[^A-Z0-9]/g, "")))].filter((p) => p.length >= 5 && !pedidasRef.current.has(p));
        if (!nuevas.length) return;
        for (const p of nuevas) pedidasRef.current.add(p);
        sugerenciasParecidas(nuevas).then((m) => { if (Object.keys(m).length) setParecidas((x) => ({ ...x, ...m })); }).catch(() => { });
    }, [events]);
    const alCorregirParecida = useCallback((eventId: string, plate: string, decision: string, sug: Parecida<DelPadron>) => {
        const usuario = { id: sug.userId, name: sug.nombre, role: sug.rol, vip: sug.vip, unit: sug.unidad ? { name: sug.unidad } : null } as unknown as FullAccessEvent["user"];
        /* La lectura de la cámara no se pierde: queda en el porqué del evento (el servidor la guardó) y acá, para que la fila diga «Corregida» sin esperar a recargar. */
        const aplicar = <T extends { id?: string; user?: unknown; plateDetected?: string | null; porque?: unknown }>(e: T): T => (e.id === eventId
            ? { ...e, plateDetected: plate, decision, user: decision === "GRANT" ? usuario : e.user, porque: { ...(e.porque && typeof e.porque === "object" ? e.porque : {}), corregida: { leida: corregidaDe(e.porque)?.leida || String(e.plateDetected || ""), a: plate, por: "mano" } } }
            : e);
        setEvents((prev) => {
            const ev = prev.find((e) => e.id === eventId);
            if (ev && ev.decision !== "GRANT" && decision === "GRANT") setStats((s) => ({ ...s, grants: s.grants + 1, denies: Math.max(0, s.denies - 1) }));
            return prev.map(aplicar) as FullAccessEvent[];
        });
        setLastCapByDev((m) => { const n = { ...m }; for (const k of Object.keys(n)) if (n[k]?.id === eventId) n[k] = aplicar(n[k]); return n; });
    }, []);
    const ctxParecidas = useMemo(() => ({ mapa: parecidas, alCorregir: alCorregirParecida }), [parecidas, alCorregirParecida]);

    return (
        <ParecidasCtx.Provider value={ctxParecidas}>
        <ComportamientoCtx.Provider value={comportamiento}>
        <RelecturasCtx.Provider value={relecturas}>
        <TooltipProvider>
            <div className="h-full flex flex-col bg-background text-foreground">
                {/* Cabecera en dos renglones (16/10, Nico: «mejorá los filtros de arriba, no se
                    entiende»). Arriba: qué pantalla es, el buscador de matrícula y las acciones.
                    Abajo: los filtros de la lista de lecturas, con los conteos de hoy adentro de cada
                    opción en vez de un bloque de números sueltos (✓ / ✗) que no decía qué filtraba.
                    Quién está adentro se mira en Gestión de alarmas y en la pared (Control LPR). */}
                {/* Cabecera en UN renglón (16/10, Nico: «los controles de arriba están en varias filas;
                    el buscador y los filtros tienen que caber en la misma»): qué pantalla es, el
                    buscador, los filtros de la lista —permitidas y denegadas con su ícono y su
                    número— y las acciones. Lo que se prende y se apaga (anomalías, intrusiones,
                    sonido) es sólo ícono; Detecciones y Lista negra conservan el rótulo. */}
                <div className="px-6 py-3 border-b border-border shrink-0 flex items-center gap-3">
                    <div className="flex items-center gap-3 shrink-0">
                        <span className="grid place-items-center w-10 h-10 rounded-[10px] bg-muted/60 text-[var(--accion)]">
                            <Car size={20} />
                        </span>
                        <div>
                            <h1 className="text-lg font-bold tracking-tight whitespace-nowrap">Monitor LPR</h1>
                            <EstadoDelVivo conectado={isConnected} ultimaBuena={ultimaBuena} />
                        </div>
                    </div>

                    <PlateCommandBar />

                    <Filtros className="flex-nowrap shrink-0"
                        grupos={[{
                            clave: "resultado", titulo: "Lecturas de hoy, por resultado",
                            valor: activeFilter, alElegir: (v) => setActiveFilter(v as any),
                            opciones: [
                                { valor: "ALL", rotulo: "Hoy", cuenta: stats.total },
                                { valor: "GRANT", rotulo: "", titulo: "Permitidas", icono: CheckCircle2, cuenta: stats.grants, tono: "bien" },
                                { valor: "DENY", rotulo: "", titulo: "Denegadas", icono: Ban, cuenta: stats.denies, tono: "mal" },
                            ],
                        }]}>
                        {fa.hayAreas && (
                            <ElegirArea areas={fa.areas} valor={fa.area} alElegir={fa.setArea} compacto
                                cuenta={(a) => devices.filter((x: any) => fa.enAreaDe(a, x.id)).length}
                                sinArea={devices.some((x: any) => !fa.areaDe(x.id))} />
                        )}
                        {vehFacets.colors.length > 0 && (
                            <select value={filterColor} onChange={(e) => setFilterColor(e.target.value)} title="Color del vehículo"
                                className={cn("h-[34px] rounded-lg bg-muted/60 border-0 px-3 text-[12px] font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--accion)]/40", filterColor === "ALL" ? "text-muted-foreground" : "text-foreground")}>
                                <option value="ALL">Color</option>
                                {vehFacets.colors.map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                        )}
                        {vehFacets.types.length > 0 && (
                            <select value={filterVehType} onChange={(e) => setFilterVehType(e.target.value)} title="Tipo de vehículo"
                                className={cn("h-[34px] rounded-lg bg-muted/60 border-0 px-3 text-[12px] font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--accion)]/40", filterVehType === "ALL" ? "text-muted-foreground" : "text-foreground")}>
                                <option value="ALL">Tipo</option>
                                {vehFacets.types.map((t) => <option key={t} value={t}>{t}</option>)}
                            </select>
                        )}
                        {(activeFilter !== "ALL" || filterColor !== "ALL" || filterVehType !== "ALL") && (
                            <button type="button" onClick={() => { setActiveFilter("ALL"); setFilterColor("ALL"); setFilterVehType("ALL"); }}
                                className="h-[34px] w-[34px] rounded-lg grid place-items-center text-muted-foreground hover:text-foreground hover:bg-accent" title="Quitar los filtros" aria-label="Quitar los filtros">
                                <X size={14} />
                            </button>
                        )}
                    </Filtros>

                    <div className="flex items-center gap-2.5 shrink-0">
                        {/* Las acciones: un solo grupo, un solo alto, la misma superficie que los filtros. */}
                        <div className="flex items-center h-[34px] rounded-lg bg-muted/60 p-0.5 gap-0.5">
                            {/* Las detecciones de las cámaras (cruces, zonas) vivían en la columna del centro; ahora en un cajón. */}
                            {interiorCams.length > 0 && (
                                <button onClick={() => cambiarInteriores(!verInteriores)} aria-pressed={verInteriores} title={verInteriores ? "Ocultar la columna de interiores" : "Mostrar la columna de interiores"}
                                    className={cn("h-[30px] px-2.5 rounded-md inline-flex items-center gap-1.5 text-[12px] font-semibold transition-colors", verInteriores ? "bg-background text-violet-500" : "text-muted-foreground hover:text-foreground hover:bg-background")}>
                                    <Waypoints size={15} /><span className="hidden 2xl:inline">Interiores</span>
                                </button>
                            )}
                            <button onClick={() => setVerDetecciones(true)} title="Detecciones de las cámaras (cruces de línea, zonas)" className="relative h-[30px] px-2.5 rounded-md inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground hover:text-foreground hover:bg-background transition-colors">
                                <Radar size={15} /><span className="hidden 2xl:inline">Detecciones</span>
                                {/* Cámaras que esperan una decisión (sin confirmar o confirmadas sin resolver). */}
                                {(alarmas.porCamara.size + alarmas.atencion.size) > 0 && <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full pleno-mal text-[9px] font-bold flex items-center justify-center">{new Set([...alarmas.porCamara.keys(), ...alarmas.atencion]).size}</span>}
                            </button>
                            {/* Las que vuelven y no son de nadie (30/11). El número va en neutro: no es una alarma, es trabajo por hacer. */}
                            <button onClick={() => setVerFrecuentes(true)} title="Matrículas sin registrar que vienen seguido: para registrarlas o sacarlas de la lista" className="relative h-[30px] px-2.5 rounded-md inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground hover:text-foreground hover:bg-background transition-colors">
                                <Repeat size={15} /><span className="hidden 2xl:inline">Frecuentes</span>
                                {!!frecuentes && <span className="min-w-[18px] h-[16px] px-1 rounded-full bg-foreground/75 text-background text-[10px] font-bold flex items-center justify-center tabular-nums">{frecuentes > 99 ? "99+" : frecuentes}</span>}
                            </button>
                            {/* Con el rótulo a la vista: sólo el escudo no se reconocía como la lista negra (San Nicolás, 15/10). */}
                            <button onClick={() => setShowWatch(true)} title="Lista negra" className="relative h-[30px] px-2.5 rounded-md inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground hover:text-foreground hover:bg-background transition-colors">
                                <ShieldAlert size={15} /><span className="hidden 2xl:inline">Lista negra</span>
                                {Object.keys(watchMap).length > 0 && <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full pleno-mal text-[9px] font-bold flex items-center justify-center tabular-nums">{Object.keys(watchMap).length}</span>}
                            </button>
                            {/* Qué avisos saltan y la lectura en voz alta (la pila de avisos, components/avisos). */}
                            <IconosAvisosMonitor />
                            <button onClick={() => setSilencioAvisos(!silencioAvisos)} title={soundOn ? "Silenciar alertas" : "Activar sonido"} aria-pressed={!soundOn}
                                className={cn("h-[30px] w-[30px] rounded-md grid place-items-center transition-colors", soundOn ? "text-muted-foreground hover:text-foreground hover:bg-background" : "bg-background tono-mal")}>
                                {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
                            </button>
                            <button onClick={loadInitialData} title="Volver a pedir" className="h-[30px] w-[30px] rounded-md grid place-items-center text-muted-foreground hover:text-foreground hover:bg-background transition-colors">
                                <RefreshCw size={15} />
                            </button>
                        </div>

                        <Cajon open={verDetecciones} onOpenChange={setVerDetecciones}>
                            <CajonContenido ancho="intermedio" titulo="Detecciones" descripcion="Cruces de línea, intrusiones y zonas de las cámaras, con la hora exacta. Tocá una para ver la captura y la grabación.">
                                {verDetecciones && <IntrusionPanel enCajon alarmas={alarmas} alAbrir={(d) => { setVerDetecciones(false); setFichaDet(d); }} />}
                            </CajonContenido>
                        </Cajon>
                        {showWatch && <WatchlistDialog onClose={() => { setShowWatch(false); refreshWatch(); }} />}
                    </div>
                </div>

                {/* Dos columnas, un sentido cada una; con interiores, la del centro es de ellas (26/11). */}
                <div className={cn("flex-1 min-h-0 grid grid-cols-1 divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden", columnaInterior ? "lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.62fr)_minmax(0,1fr)]" : "lg:grid-cols-2")}>
                    <ColumnaSentido dir="ENTRY" camaras={entryCams} eventos={entryEvents} ultimaPorCamara={(id) => lastByCam[id] || lastCapByDev[id]}
                        cargando={eventsLoading} onRegister={openRegister} platesPark={platesPark} watchMap={watchMap} onPlaza={plazasOn ? setPlazaDe : undefined} logos={logos}
                        hayMas={hayMas.ENTRY && !agotado.ENTRY} trayendo={trayendo === "ENTRY"} alTraerAnteriores={() => { void traerAnteriores("ENTRY"); }} />
                    {columnaInterior && (
                        <ColumnaInteriores camaras={interiorCams.length} alOcultar={() => cambiarInteriores(false)} alInvestigar={setFichaInterior}
                            tiles={interiorCams.map((d) => <CamTile key={d.id} dev={d} accent="violet" ev={lastByCam[d.id] || lastCapByDev[d.id]} onRegister={openRegister} className="aspect-video" />)} />
                    )}
                    <ColumnaSentido dir="EXIT" camaras={exitCams} eventos={exitEvents} ultimaPorCamara={(id) => lastByCam[id] || lastCapByDev[id]}
                        cargando={eventsLoading} onRegister={openRegister} platesPark={platesPark} watchMap={watchMap} onPlaza={plazasOn ? setPlazaDe : undefined} logos={logos}
                        hayMas={hayMas.EXIT && !agotado.EXIT} trayendo={trayendo === "EXIT"} alTraerAnteriores={() => { void traerAnteriores("EXIT"); }} />
                </div>
            </div>
                {fichaDet && <FichaDeteccion det={fichaDet} geom={geomDet} onClose={() => { setFichaDet(null); setVerDetecciones(true); }}
                    hasAlarm={alarmas.tieneAlarma(fichaDet.deviceId)} onResolveAlarm={(id, k) => { alarmas.resolver(id, k); setFichaDet(null); setVerDetecciones(true); }}
                    enAtencion={alarmas.enAtencion(fichaDet.deviceId)} onCerrarAtencion={(id, como) => { alarmas.cerrarAtencion(id, como); setFichaDet(null); setVerDetecciones(true); }}
                    onMarcar={alarmas.marcar} />}
                {plazasOn && <CajonPlaza plate={plazaDe} onClose={() => setPlazaDe(null)}
                    onRegistrar={(p) => { setPlazaDe(null); openRegister(p); }}
                    alCambiar={() => getPlatesWithParking().then((pl) => setPlatesPark(new Set(pl))).catch(() => { })} />}
                {/* Registrar pregunta primero qué es la matrícula (persona del barrio o seguimiento)
                    y recién ahí abre el cajón que corresponde. Antes abría el alta vieja de persona. */}
                <FichaMatriculaDrawer plate={fichaInterior} abierto={!!fichaInterior} onCerrar={() => setFichaInterior(null)} />
                <FrecuentesSinRegistrar abierto={verFrecuentes} alCerrar={() => setVerFrecuentes(false)} deviceIds={idsDelArea}
                    alRegistrar={(p) => { setVerFrecuentes(false); openRegister(p); }}
                    alInvestigar={(p) => { setVerFrecuentes(false); setFichaInterior(p); }}
                    alCambiar={setFrecuentes} />
                <RegistrarMatricula plate={registerOpen ? registerInit?.plate || null : null}
                    alCerrar={() => { setRegisterOpen(false); setRegisterInit(undefined); }}
                    alTerminar={() => { loadInitialData(); refreshWatch(); contarFrecuentes(); }}
                    units={units} groups={groups} devices={devices} parkingSlots={parkingSlots} />
        </TooltipProvider>
        </RelecturasCtx.Provider>
        </ComportamientoCtx.Provider>
        </ParecidasCtx.Provider>
    );
}
