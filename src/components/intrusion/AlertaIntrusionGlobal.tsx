"use client";

import { useLatidoOperador } from "@/lib/latido-operador";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import io from "socket.io-client";
import { ShieldAlert, Check, X, Volume2, VolumeX, Radar, Clock, MonitorPlay, Eye, Hand, ArrowRightLeft, UserRound } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { getActiveAlarms, ackAlarms, setAttending, getIntrusionCameras, reclasificarComoFalsa, getIntrusionesConfirmadas, getOperadores, tomarGestion, pasarGestion, getAnalyticsGeometryBatch, type ActiveAlarm, type OperadorVista, type IntrusionCam } from "@/app/actions/detections";
import { FichaDeteccion } from "@/components/intrusion/FichaDeteccion";
import type { Geom } from "@/components/intrusion/comun";
import { getImagePath } from "@/lib/image-path";
import { usePublicarAvisos, useSilencioAvisos, usePrefsAvisos, type Aviso } from "@/lib/avisos-pantalla";

/**
 * La alerta de intrusión que se ve en TODA la aplicación.
 *
 * Hasta el 7/10 una intrusión confirmada por la cámara (cruce de línea, zona) sólo se veía
 * en /admin/monitor-intrusion: quien estaba en Historial, en Usuarios o en Ajustes no se
 * enteraba hasta volver al monitor. Esto se monta en el layout del panel: mientras haya
 * detecciones sin aceptar, toda la pantalla respira en rojo y una ficha pide una decisión
 * — intrusión real o falsa alarma — por cámara. No se cierra sin decidir: la alerta es el
 * dato de que hay un problema, y un problema no se descarta, se atiende. Lo único que se
 * puede apagar es el sonido.
 *
 * Fuente de verdad: Detection.acknowledged (misma que el monitor). Llega en vivo por el
 * socket `general_detection` y se reconstruye al cargar con getActiveAlarms(), así que una
 * pestaña recién abierta también la ve. En el monitor de intrusión no se muestra: ahí
 * cada mosaico ya tiene su overlay y su confirmación.
 */

const TIPOS: Record<string, string> = { LINECROSS: "Cruce de línea", INTRUSION: "Intrusión en zona", REGION_ENTER: "Entró a la zona", REGION_EXIT: "Salió de la zona", OTHER: "Detección" };
const CLASES: Record<string, string> = { human: "persona", vehicle: "vehículo" };
/** Cada cuánto suena mientras la alerta siga sin aceptar. */
const INTERVALO_SONIDO_MS = 6000;
/** Con la intrusión ya confirmada como real, el pitido se espacia: se sabe, pero no se olvida. */
const INTERVALO_SONIDO_REAL_MS = 15000;
/** Cada cuánto se reconfirma contra la base, por si se aceptó desde otra pantalla. */
const INTERVALO_RELECTURA_MS = 30000;
/** En la pared se relee más seguido: es la única forma en que se entera de que la resolvieron. */
const INTERVALO_RELECTURA_PARED_MS = 10000;

/**
 * El video del evento en la ventana: desde unos segundos ANTES de la detección, en bucle.
 * Pedido de la guardia de San Nicolás (15/10): con la foto sola no se sabe qué pasó; con los
 * segundos previos se ve quién cruzó y desde dónde. Es la misma miniatura del monitor de
 * intrusión (mismos segundos), sacada del NVR que graba la cámara.
 */
const VIDEO_ANTES_SEG = 3;
const VIDEO_DUR_SEG = 14;

const hace = (ts: string) => { const s = Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 1000)); return s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`; };

type Alarma = ActiveAlarm & { deviceName?: string | null; label?: string | null; snapshotPath?: string | null };

function pitido(urgente = true) {
    try {
        const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext; if (!Ctx) return;
        const ctx = new Ctx(); const tonos = urgente ? [988, 1319, 988, 1319] : [880];
        tonos.forEach((f, i) => { const o = ctx.createOscillator(); const g = ctx.createGain(); o.connect(g); g.connect(ctx.destination); o.type = "square"; o.frequency.value = f; const t = ctx.currentTime + i * 0.16; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14); o.start(t); o.stop(t + 0.15); });
    } catch { /* sin audio */ }
}

/**
 * Encima de la foto: la grabación desde VIDEO_ANTES_SEG antes. Si la cámara no está en un NVR o
 * el NVR no la tiene, queda la foto y se dice por qué — no un cuadro negro que parece cargando.
 */
function VideoDelEvento({ deviceId, ts }: { deviceId: string; ts: string }) {
    const [canal, setCanal] = useState<{ ch: number; nvr: string } | null | undefined>(undefined);
    const [estado, setEstado] = useState<"cargando" | "andando" | "sin">("cargando");
    useEffect(() => {
        let vivo = true;
        setCanal(undefined); setEstado("cargando");
        fetch(`/api/nvr/channel?deviceId=${encodeURIComponent(deviceId)}`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => { if (!vivo) return; if (j && j.nvr && j.channel != null) setCanal({ ch: j.channel, nvr: String(j.nvr) }); else { setCanal(null); setEstado("sin"); } })
            .catch(() => { if (vivo) { setCanal(null); setEstado("sin"); } });
        return () => { vivo = false; };
    }, [deviceId]);
    const t = new Date(ts).getTime();
    return (<>
        {canal && estado !== "sin" && (
            <video key={`${deviceId}-${t}`} autoPlay muted loop playsInline onPlaying={() => setEstado("andando")} onError={() => setEstado("sin")}
                src={`/api/nvr/playback?ch=${canal.ch}&t=${t}&pre=${VIDEO_ANTES_SEG}&dur=${VIDEO_DUR_SEG}&nvr=${canal.nvr}`}
                className={cn("absolute inset-0 w-full h-full object-contain bg-black transition-opacity", estado === "andando" ? "opacity-100" : "opacity-0")} />
        )}
        <span className="absolute top-[86px] right-4 z-[1] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 text-[11px] font-semibold text-white/85 pointer-events-none">
            {estado === "cargando" ? <><Loader2 size={11} className="animate-spin" /> Cargando el video del evento…</>
                : estado === "andando" ? <>Video · desde {VIDEO_ANTES_SEG} s antes</>
                    : <>Sin grabación del momento: se ve la foto</>}
        </span>
    </>);
}

/**
 * `soloLectura`: la misma alerta en una pantalla de pared (/monitor). Ahí no hay quien
 * decida: se ve la intrusión, pendiente o confirmada sin resolver, y se retira sola cuando
 * alguien la resuelve en el panel. Los datos llegan por /api/monitor/alarmas y no por
 * server actions, porque un enlace de pantalla no puede invocarlas.
 */
/** Lo pendiente más viejo que esto, al cargar la página, no salta como ventana: arranca postergado. */
const RECIEN_MS = 90_000;

export default function AlertaIntrusionGlobal({ soloLectura = false, decide = false }: {
    soloLectura?: boolean;
    /**
     * Pared mirada por alguien que entró al panel con el permiso del monitor de intrusión:
     * los datos siguen llegando por /api/monitor/alarmas, pero se muestran los botones para
     * decidir (pendiente: real / falsa; confirmada: resuelta / era falsa).
     */
    decide?: boolean;
} = {}) {
    // «Sigo acá»: con esto el servidor sabe qué operadores están (colas de operadores, etapa 2).
    useLatidoOperador();
    const pathname = usePathname();
    const router = useRouter();
    /**
     * La detección salta en la ficha de intrusión (la ventana grande, con lo que vio OmniVision) y
     * no en la ventana vieja de la pared (11/12, Mauricio: «ésta es la ventana que debe mostrarse en
     * el wall cuando salta un evento; actualmente salta otra»). Vale para el panel y para la pared
     * mirada por alguien con sesión y permiso de decidir.
     */
    const conFicha = !soloLectura || decide;
    const [alarmas, setAlarmas] = useState<Alarma[]>([]);
    const [nombres, setNombres] = useState<Record<string, string>>({});
    // El silencio es el de toda la pila de avisos (lib/avisos-pantalla): uno solo para LPR e intrusión.
    const [silencio, setSilencio] = useSilencioAvisos();
    const [resolviendo, setResolviendo] = useState<string | null>(null);
    const [snapshots, setSnapshots] = useState<Record<string, string>>({});
    // En el monitor y en la bandeja de eventos los avisos sobran: la pantalla YA es la cola, y encima
    // tapaban los botones de decidir (1/12).
    const enMonitor = pathname?.startsWith("/admin/monitor-intrusion") || pathname?.startsWith("/admin/bandeja");
    /**
     * Pared: lo que alguien cerró a mano. Una pantalla de pared no decide, pero tampoco puede
     * quedar tapada: el 9/10 una intrusión confirmada hacía 22 minutos cubría el monitor
     * entero y no había cómo sacarla. Se cierra con la X y vuelve sólo si llega una detección
     * nueva (otra clave); mientras tanto queda una píldora abajo para volver a abrirla.
     */
    const [ocultas, setOcultas] = useState<Set<string>>(() => new Set());
    /** En la vista Intrusión cada canal ya muestra su alarma: ahí la ventana sólo salta por una detección nueva. */
    const enVistaIntrusion = soloLectura && !!pathname?.startsWith("/monitor/intrusion");
    /**
     * La consola de escritorio de /monitor/intrusion (11/12) ya ES la cola: el evento nuevo entra ahí,
     * suena ahí y se decide ahí. Una ventana encima le tapaba la pantalla a quien está trabajando otro.
     * «Escritorio» = puntero fino (mouse), lo mismo que mira el marco del monitor para no ser táctil.
     */
    const [punteroFino, setPunteroFino] = useState(false);
    useEffect(() => { try { const mq = window.matchMedia("(any-pointer: coarse)"); const leer = () => setPunteroFino(!mq.matches); leer(); mq.addEventListener("change", leer); return () => mq.removeEventListener("change", leer); } catch { } }, []);
    // La ventana de video del segundo monitor (?sigue=intrusion) obedece a la consola: tampoco avisa por su cuenta.
    const [sigueConsola, setSigueConsola] = useState(false);
    useEffect(() => { try { setSigueConsola(new URLSearchParams(window.location.search).get("sigue") === "intrusion"); } catch { } }, [pathname]);
    const enConsola = (enVistaIntrusion && punteroFino) || (soloLectura && sigueConsola);

    /** Pared: las confirmadas sin resolver también se imponen (en el panel ya las muestra el monitor). */
    const [confirmadas, setConfirmadas] = useState<{ deviceId: string; deviceName: string; id: string | null; type: string; label?: string | null; ts: string | null; snapshotPath: string | null; clave?: string }[]>([]);
    /*
     * Quién opera cada alarma (16/10, Nico: «al tomar una alerta debe quedar registrado qué usuario
     * la está operando; un botón para pasarla, para que otro compañero la tome»). Una pendiente que
     * ya tomó otro deja de imponerse en esta pantalla (la está atendiendo alguien): queda en la barra
     * con su nombre. La que yo pasé, tampoco: la pasé para que la tome otro.
     */
    const [ops, setOps] = useState<Record<string, OperadorVista>>({});
    const [pasadas, setPasadas] = useState<Set<string>>(() => new Set());
    /*
     * UNA sola ventana (18/10, Nico: «hay dos y quiero una sola»). La alerta del panel era una
     * ventana propia (foto, video y los botones) y «Ver evento» abría encima OTRA, la ficha de
     * intrusión, que es la que de verdad sirve para decidir. Ahora la detección salta directamente
     * en la ficha, con sus botones de decisión. Lo que la ventana vieja agregaba (el sonido, las
     * otras cámaras) va en la cabecera de la ficha. Cerrarla sin decidir no la descarta: queda
     * POSTERGADA en la barra de arriba, con «Ver evento», hasta que alguien decida. Una detección
     * nueva vuelve a saltar.
     */
    const [postergadas, setPostergadas] = useState<Set<string>>(() => new Set());
    const [camsInfo, setCamsInfo] = useState<Record<string, IntrusionCam>>({});
    /** «Ver evento»: la ficha de intrusión, abierta ahí mismo sobre la alerta. */
    const [ficha, setFicha] = useState<null | { det: any; confirmada: boolean }>(null);
    const [geomFicha, setGeomFicha] = useState<Geom | undefined>(undefined);

    const primeraLectura = useRef(false);
    const releer = useCallback(() => {
        const juntar = (rows: ActiveAlarm[]) => setAlarmas((prev) => {
            // Conservar lo que ya se sabía de cada alarma (nombre, foto) y quedarse con las vigentes.
            const previas = new Map(prev.map((a) => [a.id, a]));
            // Las de una central de alarma tienen su propia ventana (AlertaCentralGlobal): se tratan, no se aceptan.
            return rows.filter((r) => r.type !== "CENTRAL").map((r) => ({ ...r, ...(previas.get(r.id) || {}), silenciada: !!r.silenciada }));   // silenciada: lo de AHORA, no lo que se sabía
        });
        if (soloLectura) {
            fetch("/api/monitor/alarmas", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => {
                if (!j) return;
                juntar(j.pendientes || []);
                setNombres((n) => ({ ...n, ...Object.fromEntries((j.pendientes || []).map((a: any) => [a.deviceId, a.deviceName])) }));
                setConfirmadas(j.confirmadas || []);
            }).catch(() => { });
            return;
        }
        getActiveAlarms().then((rows) => {
            /*
             * Al cargar la página, lo que ya estaba pendiente NO salta como ventana (1/12, Mauricio:
             * «cada vez que recargo la página se me llena de popups viejos»). Eran decenas, una atrás
             * de la otra. Lo viejo arranca postergado: queda en la barra de arriba y en la bandeja,
             * con «Ver evento». La ventana salta sólo por lo que llega con la página abierta, o por
             * lo de los últimos segundos (que pudo llegar mientras cargaba).
             */
            if (!primeraLectura.current) {
                primeraLectura.current = true;
                const viejas = rows.filter((r) => r.type !== "CENTRAL" && Date.now() - new Date(r.ts).getTime() > RECIEN_MS).map((r) => `d:${r.id}`);
                if (viejas.length) setPostergadas((p) => new Set([...p, ...viejas]));
            }
            juntar(rows);
        }).catch(() => { });
        // Las confirmadas como reales y sin resolver: la barra roja de todo el panel.
        getIntrusionesConfirmadas().then((c) => setConfirmadas(c)).catch(() => { });
    }, [soloLectura]);

    const releerRef = useRef(releer);
    releerRef.current = releer;
    useEffect(() => {
        if (conFicha) getIntrusionCameras().then((cams) => { setNombres(Object.fromEntries(cams.map((c: any) => [c.id, c.name]))); setCamsInfo(Object.fromEntries(cams.map((c) => [c.id, c]))); }).catch(() => { });
        releer();
        const iv = setInterval(releer, soloLectura ? INTERVALO_RELECTURA_PARED_MS : INTERVALO_RELECTURA_MS);
        return () => clearInterval(iv);
    }, [releer, soloLectura, conFicha]);

    useEffect(() => {
        let s: any = null;
        try {
            s = io(window.location.origin, { path: "/io/socket.io", transports: ["polling"], upgrade: false });
            s.on("general_detection", (d: any) => {
                if (!d?.id || !d.deviceId || d.type === "MOTION" || d.type === "CENTRAL") return;
                setAlarmas((prev) => prev.some((a) => a.id === d.id) ? prev : [{ id: d.id, deviceId: d.deviceId, type: d.type, ts: d.timestamp || new Date().toISOString(), deviceName: d.deviceName, label: d.label, silenciada: !!d.silenciada }, ...prev]);
            });
            // Alguien silenció o reactivó algo: lo pendiente de esa cámara deja de imponerse (o vuelve).
            s.on("intrusion_silencios", () => releerRef.current());
            s.on("detection_snapshot", (d: any) => { if (d?.id && d.snapshotPath) setSnapshots((p) => ({ ...p, [d.id]: d.snapshotPath })); });
            // Alguien confirmó o desactivó una intrusión real en otra pantalla.
            s.on("intrusion_atencion", () => releerRef.current());
            // Alguien tomó o pasó una alarma: se relee quién opera cada una.
            s.on("alarma_gestion", () => setPulsoOps((n) => n + 1));
            // El reparto asignó, alguien tomó o soltó un cliente: se vuelve a leer quién tiene cada alarma, para que
            // lo que es de otro deje de imponerse acá (colas de operadores, 14/12).
            for (const ev of ["caso_tomado", "caso_soltado", "caso_reofrecido", "operador_estado"]) s.on(ev, () => setPulsoOps((n) => n + 1));
        } catch { /* sin socket: queda la relectura periódica */ }
        return () => { try { s && s.disconnect(); } catch { } };
    }, []);

    const [pulsoOps, setPulsoOps] = useState(0);
    const clavesVivas = useMemo(() => [...new Set([...alarmas.map((a) => `d:${a.id}`), ...confirmadas.map((c) => c.clave || "").filter(Boolean)])].sort().join(","), [alarmas, confirmadas]);
    useEffect(() => {
        if (soloLectura || !clavesVivas) { setOps({}); return; }
        getOperadores(clavesVivas.split(",")).then(setOps).catch(() => { });
    }, [clavesVivas, pulsoOps, soloLectura]);
    useEffect(() => { setGeomFicha(undefined); const id = ficha?.det?.deviceId; if (id) getAnalyticsGeometryBatch([id]).then((g) => setGeomFicha((g as any)?.[id])).catch(() => { }); }, [ficha?.det?.deviceId]);

    const claveConfirmada = (c: { deviceId: string; id: string | null }) => `c:${c.deviceId}:${c.id || ""}`;
    const confirmadasVisibles = useMemo(() => (enVistaIntrusion ? [] : confirmadas.filter((c) => !ocultas.has(claveConfirmada(c)))), [confirmadas, ocultas, enVistaIntrusion]);
    // Agrupadas por cámara, la más nueva primero (sin las que se cerraron a mano en la pared).
    const porCamara = useMemo(() => {
        const m = new Map<string, Alarma[]>();
        for (const a of alarmas) if (!ocultas.has(a.id)) m.set(a.deviceId, [...(m.get(a.deviceId) || []), a]);
        return [...m.entries()].map(([deviceId, lista]) => ({ deviceId, lista: lista.sort((x, y) => y.ts.localeCompare(x.ts)) })).sort((x, y) => y.lista[0].ts.localeCompare(x.lista[0].ts));
    }, [alarmas, ocultas]);
    /** De una cámara con detecciones pendientes, la clave de la más nueva: la que se toma y se pasa. */
    const claveDe = (c: { lista: Alarma[] }) => `d:${c.lista[0].id}`;
    const ajena = (clave: string) => { const o = ops[clave]; return (!!o?.operador && !o.soyYo) || pasadas.has(clave) || postergadas.has(clave); };
    /*
     * Una cámara SILENCIADA no se impone (11/12, Mauricio: «si los eventos están pausados, el popup
     * no debe saltar»): ni ventana, ni sonido, ni franja en la pila de avisos. Su detección sigue pendiente
     * y a la vista en la bandeja y en la consola, porque silenciar no es desarmar.
     */
    const callada = (c: { lista: Alarma[] }) => !!c.lista[0].silenciada;
    const porCamaraViva = useMemo(() => porCamara.filter((c) => !callada(c)), [porCamara]);
    const alarmasVivas = useMemo(() => alarmas.filter((a) => !a.silenciada).length, [alarmas]);
    // 15/12 (Mauricio, con la captura de una franja roja que decía «Avisos silenciados: no salta ni suena»:
    // «incluso esto sigue avisando»). Lo silenciado tampoco va a la pila de avisos: una franja roja en pantalla
    // es un aviso, diga lo que diga su letra chica. Queda pendiente y a la vista en la bandeja y en la consola.
    const pendientesAjenas = soloLectura ? [] : porCamara.filter((c) => !callada(c) && ajena(claveDe(c)));
    const porCamaraMias = soloLectura ? porCamaraViva : porCamaraViva.filter((c) => !ajena(claveDe(c)));
    /**
     * La ventana propia queda sólo para la pared que NO decide (un enlace de pantalla, sin sesión:
     * la ficha necesita la sesión para leer la verificación, la gestión y el clip) y, en la que
     * decide, para la intrusión confirmada sin resolver. La detección nueva salta en la ficha, en
     * el panel y en la pared de quien decide (alertaPanel).
     */
    const visible = !enConsola && !ficha && soloLectura && (conFicha ? porCamaraViva.length === 0 && confirmadasVisibles.length > 0 : (porCamaraViva.length > 0 || confirmadasVisibles.length > 0));
    const alertaPanel = conFicha && !enConsola && !ficha && !enMonitor && porCamaraMias.length > 0;
    /* La detección que salta en la ficha: el mismo objeto mientras sea la misma (si cambiara en cada
       render, la ficha volvería a esa detección cada vez que se lee algo y no se podría navegar). */
    const primeraId = alertaPanel ? porCamaraMias[0].lista[0].id : null;
    const detPanel = useMemo(() => {
        if (!alertaPanel) return null;
        const a = porCamaraMias[0].lista[0];
        return {
            id: a.id, deviceId: a.deviceId, deviceName: a.deviceName || nombres[a.deviceId] || null, type: a.type, eventType: null,
            snapshotPath: snapshots[a.id] || a.snapshotPath || null, timestamp: a.ts, label: a.label || null, acknowledged: false, ackKind: null,
        };
    }, [primeraId, snapshots[primeraId || ""]]); // eslint-disable-line react-hooks/exhaustive-deps
    const [geomPanel, setGeomPanel] = useState<Geom | undefined>(undefined);
    const devPanel = detPanel?.deviceId;
    useEffect(() => { setGeomPanel(undefined); if (devPanel) getAnalyticsGeometryBatch([devPanel]).then((g) => setGeomPanel((g as any)?.[devPanel])).catch(() => { }); }, [devPanel]);
    /** Pared con la ventana cerrada a mano y la alarma todavía vigente: la píldora para volver a verla. */
    const quedanOcultas = soloLectura && !enConsola && !visible && !alertaPanel && !enVistaIntrusion && (alarmasVivas > 0 || confirmadas.length > 0);
    const cerrar = () => setOcultas((o) => new Set([...o, ...alarmas.map((a) => a.id), ...confirmadas.map(claveConfirmada)]));

    // Suena al aparecer y cada tanto mientras siga sin aceptar.
    const ultimaCantidad = useRef(0);
    // Apagada en esta pantalla (Avisos en pantalla → Intrusión): la barra no sale, así que tampoco suena.
    const apagadaAca = usePrefsAvisos().apagados.includes("intrusion");
    // En la consola no hay ventana, pero lo pendiente sigue sonando como cuando la había.
    // La bandeja del panel es la misma consola (30/12): ahí tampoco hay ventana, y lo pendiente suena igual que en /monitor/intrusion.
    const enBandejaPanel = !soloLectura && !!pathname?.startsWith("/admin/bandeja");
    const suena = (visible || alertaPanel || ((enVistaIntrusion || enBandejaPanel) && punteroFino && porCamaraViva.length > 0)) && !apagadaAca;
    useEffect(() => {
        if (!suena) { ultimaCantidad.current = 0; return; }
        if (!silencio && alarmasVivas > ultimaCantidad.current) pitido(true);
        ultimaCantidad.current = alarmasVivas;
        if (silencio) return;
        const iv = setInterval(() => pitido(false), INTERVALO_SONIDO_MS);
        return () => clearInterval(iv);
    }, [suena, alarmasVivas, silencio]);

    const resolver = async (deviceId: string, kind: "real" | "false") => {
        setResolviendo(deviceId);
        try {
            await ackAlarms(deviceId, kind);
            if (kind === "real") await setAttending(deviceId, true).catch(() => null);
            setAlarmas((prev) => prev.filter((a) => a.deviceId !== deviceId));
        } finally { setResolviendo(null); releer(); }
    };
    /** Cerrar una confirmada desde la pared: resuelta la deja como real; falsa corrige el registro. */
    const cerrarConfirmada = async (deviceId: string, como: "resuelta" | "falsa") => {
        setResolviendo(deviceId);
        try {
            await setAttending(deviceId, false);
            if (como === "falsa") await reclasificarComoFalsa(deviceId).catch(() => null);
            setConfirmadas((prev) => prev.filter((c) => c.deviceId !== deviceId));
        } finally { setResolviendo(null); releer(); }
    };

    /*
     * La intrusión REAL en curso (16/10, Nico: «debe ser un evento llamativo, que debe ser
     * desactivado; es un evento grave»). Hasta acá, al decir «Intrusión real: la atiendo» la
     * ventana se cerraba y lo único que quedaba era el borde del canal en el monitor de intrusión:
     * en cualquier otra pantalla la intrusión en curso desaparecía. Ahora queda una barra roja
     * que late arriba de todo, en todas las pantallas del panel, con los bordes respirando y un
     * pitido cada tanto, hasta que alguien la DESACTIVA (resuelta) o la corrige (era falsa).
     * Desactivar pide confirmar: es una decisión, no un clic al pasar.
     */
    const barraVisible = !soloLectura && (confirmadas.length > 0 || pendientesAjenas.length > 0) && !alertaPanel && !ficha;

    /** «Ver evento»: si nadie la tiene, la tomo; y se abre la ficha de intrusión ahí mismo. */
    const verEvento = (d: { id: string | null; deviceId: string; deviceName?: string | null; type: string; label?: string | null; ts: string | null; snapshotPath?: string | null }, confirmada: boolean, clave: string) => {
        if (!ops[clave]?.operador) void tomarGestion(clave, d.deviceId).then(() => setPulsoOps((n) => n + 1));
        setPasadas((p) => { const n = new Set(p); n.delete(clave); return n; });
        setFicha({ confirmada, det: {
            id: d.id || `live-${d.deviceId}`, deviceId: d.deviceId, deviceName: d.deviceName || nombres[d.deviceId] || null, type: d.type, eventType: null,
            snapshotPath: (d.id && snapshots[d.id]) || d.snapshotPath || null, timestamp: d.ts || new Date().toISOString(), label: d.label || null,
            acknowledged: confirmada, ackKind: confirmada ? "real" : null,
        } });
    };
    const tomar = async (clave: string, deviceId: string) => { setPasadas((p) => { const n = new Set(p); n.delete(clave); return n; }); await tomarGestion(clave, deviceId).catch(() => null); setPulsoOps((n) => n + 1); };
    const pasar = async (clave: string, deviceId: string) => { setPasadas((p) => new Set(p).add(clave)); await pasarGestion(clave, null, deviceId).catch(() => null); setPulsoOps((n) => n + 1); };
    /** El renglón de quién la opera. */
    const quienOpera = (clave: string) => { const o = ops[clave]; return o?.soyYo ? "La atendés vos" : o?.operador ? `La atiende ${o.operador}` : pasadas.has(clave) ? "La pasaste: esperando que la tome otro" : "Nadie la tomó"; };
    useEffect(() => {
        if (!barraVisible || silencio) return;
        pitido(false);
        const iv = setInterval(() => pitido(false), INTERVALO_SONIDO_REAL_MS);
        return () => clearInterval(iv);
    }, [barraVisible, silencio]);
    const cambiarSilencio = () => setSilencio(!silencio);

    /*
     * La barra de intrusión ya no se dibuja acá: se publica en la pila de avisos (20/10, Nico:
     * «ése es el que vamos a usar, pero desde abajo»), que la pone abajo al centro junto con lo de
     * LPR, patrones y OmniVision, con la misma forma. La real en curso es crítica (respira, no se
     * cierra sin desactivar); la que tomó otro compañero, una alerta con su nombre. El sonido
     * sigue siendo el de acá (sonidoPropio), con su ritmo de siempre.
     */
    const primeraVista = useRef<Record<string, string>>({});
    const desde = (k: string, ts: string | null) => ts || (primeraVista.current[k] ||= new Date().toISOString());
    const operarAccion = (clave: string, deviceId: string) => ops[clave]?.soyYo
        ? { clave: "pasar", etiqueta: "Pasar", icono: "pasar" as const, ayuda: "Queda libre para que la tome otro compañero", correr: () => pasar(clave, deviceId) }
        : { clave: "tomar", etiqueta: "Tomar", icono: "tomar" as const, ayuda: ops[clave]?.operador ? `La tiene ${ops[clave].operador}` : "Queda a tu nombre", correr: () => tomar(clave, deviceId) };
    const minuto = Math.floor(Date.now() / 60000);
    const avisosIntrusion: Aviso[] = !barraVisible ? [] : [
        ...confirmadas.map((c): Aviso => ({
            id: `intrusion-real:${c.deviceId}`, tipo: "intrusion-real", nivel: "critico", ts: desde(`c:${c.deviceId}`, c.ts), sonidoPropio: true,
            foto: getImagePath(c.snapshotPath) || `/api/snapshot/${c.deviceId}?t=${minuto}`,
            rotulo: "Intrusión real en curso", titulo: c.deviceName || nombres[c.deviceId] || "Cámara",
            detalle: `${TIPOS[c.type] || TIPOS.OTHER}${c.label && CLASES[c.label] ? ` · ${CLASES[c.label]}` : ""}`,
            operador: c.clave ? quienOpera(c.clave) : undefined,
            acciones: [
                { clave: "ver", etiqueta: "Ver evento", icono: "ver", ayuda: "La ficha de intrusión, acá mismo", correr: () => verEvento(c, true, c.clave || `c:${c.deviceId}`) },
                ...(c.clave ? [operarAccion(c.clave, c.deviceId)] : []),
                { clave: "falsa", etiqueta: "Era falsa", icono: "falsa", ayuda: "No era real: se corrige en el historial", correr: () => cerrarConfirmada(c.deviceId, "falsa") },
                { clave: "desactivar", etiqueta: "Desactivar", icono: "desactivar", principal: true, confirmar: "¿Resuelta? Desactivar", correr: () => cerrarConfirmada(c.deviceId, "resuelta") },
            ],
        })),
        // Detecciones sin confirmar que ya tomó otro compañero (o que pasé): no se imponen, quedan en la pila.
        ...pendientesAjenas.map((c): Aviso => {
            const a = c.lista[0], clave = claveDe(c);
            return {
                id: `intrusion:${c.deviceId}`, tipo: "intrusion", nivel: "alerta", ts: a.ts, sonidoPropio: true, veces: c.lista.length,
                foto: getImagePath(snapshots[a.id] || a.snapshotPath) || `/api/snapshot/${c.deviceId}?t=${minuto}`,
                rotulo: "Intrusión detectada · sin confirmar", titulo: a.deviceName || nombres[c.deviceId] || "Cámara",
                detalle: TIPOS[a.type] || TIPOS.OTHER, operador: a.silenciada ? "Avisos silenciados: no salta ni suena" : quienOpera(clave),
                acciones: [
                    { clave: "ver", etiqueta: "Ver evento", icono: "ver", correr: () => verEvento({ ...a, ts: a.ts }, false, clave) },
                    operarAccion(clave, c.deviceId),
                ],
            };
        }),
    ];
    usePublicarAvisos("intrusion", avisosIntrusion);

    if (quedanOcultas) {
        const total = new Set([...alarmas.map((a) => a.deviceId), ...confirmadas.map((c) => c.deviceId)]).size;
        return (
            <button type="button" onClick={() => setOcultas(new Set())}
                className="fixed left-4 bottom-4 z-[2400] inline-flex items-center gap-2.5 h-14 pl-3 pr-5 rounded-full bg-[var(--mal)] text-white text-[16px] font-bold animate-pulse active:scale-[0.97] transition-transform">
                <ShieldAlert size={22} /> {total === 1 ? "1 cámara" : `${total} cámaras`} con intrusión sin resolver · Ver
            </button>
        );
    }
    const fichaEl = ficha ? (
        <FichaDeteccion det={ficha.det} cam={camsInfo[ficha.det.deviceId]} geom={geomFicha} zCapa={2450} onClose={() => setFicha(null)}
            hasAlarm={!ficha.confirmada} onResolveAlarm={(id, k) => { setFicha(null); void resolver(id, k); }}
            enAtencion={ficha.confirmada} onCerrarAtencion={(id, como) => { setFicha(null); void cerrarConfirmada(id, como); }} />
    ) : null;
    /* La detección del panel, directo en la ficha (ver `postergadas`). */
    const actualPanel = alertaPanel ? porCamaraMias[0] : null;
    const primeraPanel = actualPanel?.lista[0] || null;
    const otrasPanel = alertaPanel ? porCamara.filter((c) => c.deviceId !== actualPanel!.deviceId) : [];
    const fichaAlerta = actualPanel && primeraPanel ? (
        <>
            {/* La respiración roja de toda la pantalla, por encima del fondo de la ficha. */}
            <div aria-hidden className="fixed inset-0 z-[2460] pointer-events-none respirar-intrusion" />
            <FichaDeteccion key={primeraPanel.id} det={detPanel!} cam={camsInfo[actualPanel.deviceId]} geom={geomPanel} zCapa={2450}
                hasAlarm onResolveAlarm={(id, k) => { void resolver(id, k); }}
                onClose={() => {
                    // En la pared no hay barra donde postergarla: se cierran las de ESA cámara (salta la
                    // siguiente, si hay) y queda la píldora de abajo para volver a verlas.
                    if (soloLectura) setOcultas((o) => new Set([...o, ...actualPanel.lista.map((a) => a.id)]));
                    else setPostergadas((p) => new Set(p).add(`d:${primeraPanel.id}`));
                }}
                extraArriba={<>
                    {(actualPanel.lista.length > 1 || otrasPanel.length > 0) && (
                        <span className="hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full visor-vidrio text-[11px] font-semibold tabular-nums"
                            title={otrasPanel.map((c) => `${nombres[c.deviceId] || c.lista[0].deviceName || c.deviceId} · ${c.lista.length}`).join("\n") || undefined}>
                            <Radar size={12} />
                            {actualPanel.lista.length > 1 ? `${actualPanel.lista.length} en esta cámara` : ""}
                            {actualPanel.lista.length > 1 && otrasPanel.length > 0 ? " · " : ""}
                            {otrasPanel.length > 0 ? `${otrasPanel.length === 1 ? "1 cámara más" : `${otrasPanel.length} cámaras más`}` : ""}
                        </span>
                    )}
                    <button type="button" onClick={cambiarSilencio} title={silencio ? "Activar el sonido" : "Silenciar (la alerta sigue)"} aria-label={silencio ? "Activar el sonido" : "Silenciar"}
                        className="visor-vidrio w-9 h-9 rounded-full grid place-items-center">{silencio ? <VolumeX size={15} /> : <Volume2 size={15} />}</button>
                </>} />
        </>
    ) : null;
    if (!visible) return <>{fichaEl}{fichaAlerta}</>;
    // En la pared, sin pendientes, se muestra la confirmada más reciente.
    const confirmada = porCamaraMias.length === 0 ? confirmadasVisibles[0] : null;
    const actual = porCamaraMias[0] || { deviceId: confirmada!.deviceId, lista: [{ id: confirmada!.id || confirmada!.deviceId, deviceId: confirmada!.deviceId, type: confirmada!.type, ts: confirmada!.ts || new Date().toISOString(), deviceName: confirmada!.deviceName, snapshotPath: confirmada!.snapshotPath } as Alarma] };
    const primera = actual.lista[0];
    const nombre = primera.deviceName || nombres[actual.deviceId] || "Cámara";
    const foto = getImagePath(snapshots[primera.id] || primera.snapshotPath) || `/api/snapshot/${actual.deviceId}?t=${Math.floor(Date.now() / 15000)}`;

    return (
        <>
            {/* La respiración roja en los bordes de toda la pantalla. No bloquea clics: el bloqueo es la ficha. */}
            <div aria-hidden className="fixed inset-0 z-[2390] pointer-events-none respirar-intrusion" />
            <div className="fixed inset-0 z-[2400] flex items-center justify-center p-4 sm:p-8 bg-black/70 backdrop-blur-[2px]" role="alertdialog" aria-modal="true" aria-label="Intrusión detectada"
                onClick={soloLectura ? (e) => { if (e.target === e.currentTarget) cerrar(); } : undefined}>
                <div className="relative w-full max-w-4xl rounded-[14px] overflow-hidden bg-black ring-2 ring-[var(--mal)]">
                    <div className="relative aspect-video max-h-[62vh] w-full bg-black">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={foto} alt="" className="absolute inset-0 w-full h-full object-contain" />
                        <VideoDelEvento deviceId={actual.deviceId} ts={primera.ts} />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-black/60 pointer-events-none" />
                        <div className="absolute top-0 inset-x-0 p-4 flex items-start gap-3">
                            <span className="w-11 h-11 rounded-xl bg-[var(--mal)] grid place-items-center shrink-0 respirar-icono"><ShieldAlert size={22} className="text-white" /></span>
                            <div className="min-w-0">
                                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-red-200">{confirmada ? "Intrusión confirmada · sin resolver" : soloLectura ? "Intrusión detectada · esperando confirmación en el panel" : "Intrusión · requiere confirmación"}</div>
                                <div className="text-xl font-extrabold text-white leading-tight truncate">{TIPOS[primera.type] || TIPOS.OTHER}{primera.label && CLASES[primera.label] ? ` · ${CLASES[primera.label]}` : ""}</div>
                                <div className="text-[13px] text-white/80 truncate">{nombre} · {hace(primera.ts)}{actual.lista.length > 1 ? ` · ${actual.lista.length} detecciones en esta cámara` : ""}</div>
                                {!soloLectura && <div className="text-[12px] font-semibold text-white/85 inline-flex items-center gap-1"><UserRound size={12} /> {quienOpera(`d:${primera.id}`)}</div>}
                            </div>
                            <div className="ml-auto flex items-center gap-2 shrink-0">
                                <button onClick={cambiarSilencio} title={silencio ? "Activar sonido" : "Silenciar (la alerta sigue)"} aria-label={silencio ? "Activar sonido" : "Silenciar"} className={cn("grid place-items-center rounded-full bg-black/40 hover:bg-black/70 text-white/80 active:scale-95 transition-transform", soloLectura ? "h-12 w-12" : "h-9 w-9")}>{silencio ? <VolumeX size={soloLectura ? 22 : 16} /> : <Volume2 size={soloLectura ? 22 : 16} />}</button>
                                {/* La pared no decide, pero se puede despejar: la alarma sigue en el canal y en la píldora. */}
                                {soloLectura && <button onClick={cerrar} title="Cerrar esta ventana (la alarma sigue)" aria-label="Cerrar la ventana" className="h-12 w-12 grid place-items-center rounded-full bg-black/40 hover:bg-black/70 text-white active:scale-95 transition-transform"><X size={24} /></button>}
                            </div>
                        </div>
                        {porCamara.length > 1 && (
                            <div className="absolute top-20 left-4 flex flex-col gap-1">
                                {porCamara.slice(1, 4).map((c) => <span key={c.deviceId} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/60 text-[11px] font-bold text-red-200 w-fit"><Radar size={11} /> También: {nombres[c.deviceId] || c.lista[0].deviceName || c.deviceId} · {c.lista.length}</span>)}
                                {porCamara.length > 4 && <span className="text-[11px] text-white/60 px-1">y {porCamara.length - 4} más</span>}
                            </div>
                        )}
                        <div className="absolute bottom-0 inset-x-0 p-4 sm:p-5 flex flex-wrap items-end gap-3">
                            <div className="min-w-0 flex-1">
                                {soloLectura && !decide ? (
                                    <p className="text-[15px] text-white/85 leading-snug">{confirmada ? <>Un operador confirmó <b className="text-white">{(TIPOS[primera.type] || "una detección").toLowerCase()}</b> en <b className="text-white">{nombre}</b> y todavía no la resolvió.</> : <>La cámara detectó <b className="text-white">{(TIPOS[primera.type] || "una detección").toLowerCase()}</b> en <b className="text-white">{nombre}</b>. Se decide desde el panel; esta pantalla se libera sola.</>}</p>
                                ) : (<>
                                    <p className="text-[13px] text-white/85 leading-snug">La cámara confirmó <b className="text-white">{(TIPOS[primera.type] || "una detección").toLowerCase()}</b> en <b className="text-white">{nombre}</b>. Decidí qué es: la alerta no se cierra sola.</p>
                                </>)}
                            </div>
                            {decide && confirmada && (
                                <div className="flex items-center gap-2 shrink-0">
                                    <button onClick={() => cerrarConfirmada(confirmada.deviceId, "falsa")} disabled={!!resolviendo} className="inline-flex items-center gap-1.5 px-5 h-12 rounded-[10px] bg-white/10 hover:bg-white/20 text-amber-200 text-[14px] font-extrabold ring-1 ring-white/15 disabled:opacity-50 active:scale-[0.97] transition-transform">{resolviendo === confirmada.deviceId ? <Loader2 size={15} className="animate-spin" /> : <X size={15} />} Era falsa alarma</button>
                                    <button onClick={() => cerrarConfirmada(confirmada.deviceId, "resuelta")} disabled={!!resolviendo} className="inline-flex items-center gap-2 px-6 h-12 rounded-[10px] bg-[var(--accion)] hover:opacity-90 text-white text-[15px] font-extrabold disabled:opacity-50 active:scale-[0.97] transition-transform"><Check size={17} /> Resuelta</button>
                                </div>
                            )}
                            {(!soloLectura || (decide && !confirmada)) && (
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    {/* Era una frase subrayada y la guardia no la veía como algo que se toca (15/10): ahora es un botón más. */}
                                    {/* «Ver evento» (16/10): la ficha de intrusión acá mismo, y la tomo si nadie la tenía. Era «Ver en el monitor», que sacaba de la pantalla. */}
                                    {!soloLectura && <button onClick={() => verEvento({ ...primera, ts: primera.ts }, false, `d:${primera.id}`)} title="La ficha de la detección: captura, grabación y lo que vio OmniVision" className="inline-flex items-center gap-1.5 px-4 h-11 rounded-[10px] bg-white/10 hover:bg-white/20 text-white text-[13px] font-bold ring-1 ring-white/15"><Eye size={15} /> Ver evento</button>}
                                    {!soloLectura && ops[`d:${primera.id}`]?.soyYo && <button onClick={() => pasar(`d:${primera.id}`, actual.deviceId)} title="Pasarla: queda libre para que la tome otro compañero" className="inline-flex items-center gap-1.5 px-4 h-11 rounded-[10px] bg-white/10 hover:bg-white/20 text-white text-[13px] font-bold ring-1 ring-white/15"><ArrowRightLeft size={15} /> Pasar</button>}
                                    <button onClick={() => resolver(actual.deviceId, "false")} disabled={!!resolviendo} className="inline-flex items-center gap-1.5 px-5 h-11 rounded-[10px] bg-white/10 hover:bg-white/20 text-amber-200 text-[13px] font-extrabold ring-1 ring-white/15 disabled:opacity-50">{resolviendo === actual.deviceId ? <Loader2 size={15} className="animate-spin" /> : <X size={15} />} Falsa alarma</button>
                                    <button onClick={() => resolver(actual.deviceId, "real")} disabled={!!resolviendo} className="inline-flex items-center gap-2 px-6 h-11 rounded-[10px] bg-[var(--mal)] hover:opacity-90 text-white text-[14px] font-extrabold disabled:opacity-50"><Check size={17} /> Intrusión real: la atiendo</button>
                                </div>
                            )}
                        </div>
                    </div>
                    <div className="px-4 py-2 bg-neutral-950 text-[11px] text-white/55 flex items-center gap-2"><Clock size={11} /> {soloLectura && !decide ? "Esta pantalla no decide: la alarma se resuelve desde el panel de OmniAccess. Con la X se cierra esta ventana; vuelve si llega una detección nueva." : soloLectura && confirmada ? "Resuelta: fue real y ya se atendió. Era falsa: se corrige en el historial. Con la X sólo se cierra esta ventana." : "Al confirmarla como real, la cámara queda \"en atención\" en el monitor hasta que se resuelva. Falsa alarma la archiva como tal en el historial."}</div>
                </div>
            </div>
            <style jsx global>{`
                @keyframes respirar-intrusion {
                    0%, 100% { box-shadow: inset 0 0 0 0 rgba(239, 68, 68, 0), inset 0 0 90px 10px rgba(239, 68, 68, 0.0); }
                    50% { box-shadow: inset 0 0 0 6px rgba(239, 68, 68, 0.9), inset 0 0 140px 40px rgba(239, 68, 68, 0.45); }
                }
                .respirar-intrusion { animation: respirar-intrusion 2.2s ease-in-out infinite; }
                @keyframes respirar-icono { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.08); opacity: 0.85; } }
                .respirar-icono { animation: respirar-icono 2.2s ease-in-out infinite; }
                @media (prefers-reduced-motion: reduce) { .respirar-intrusion, .respirar-icono { animation: none; box-shadow: inset 0 0 0 6px rgba(239, 68, 68, 0.9); } }
            `}</style>
        </>
    );
}
