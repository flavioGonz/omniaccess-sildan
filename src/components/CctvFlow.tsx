"use client";

/**
 * CCTV Flow (6/12, idea de Nico): qué flujos de video están abiertos, con qué calidad y quién
 * los mira. Dato de /api/cctv-flow, que lo lee de go2rtc.
 *
 * Es una tabla (6/12, Nico: «prefiero una tabla estilizada y clara»), y desde el 8/12 es la tabla
 * de la casa (ui/tabla): trae el encabezado fijo, el vacío, el error con reintento, la densidad y
 * exportar. La fila se abre y muestra las dos cosas que Nico pidió ese día: TODA la calidad del
 * flujo y, uno por uno, quién lo está mirando (usuario, pantalla, equipo).
 *
 * Los dos caudales son medidos, no declarados: la diferencia de bytes entre un refresco y el
 * siguiente (go2rtc da acumulados). El de entrada, por flujo; el de cada espectador, por su id.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Cpu, HardDrive, Monitor, Radio, Server, ShieldCheck, User, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Chip } from "@/components/ui/estados";
import { Pista } from "@/components/ui/pista";

type Quien = {
    id: number | null; tipo: "panel" | "guardia" | "pantalla" | "anonimo" | "sin-dato";
    usuario: string | null; rol: string | null; pantalla: string | null; pantallaNombre: string | null;
    ip: string | null; navegador: string | null; formato: string | null; codec: string | null; bytes: number;
};
type Flujo = {
    stream: string; deviceId: string | null; canal: number | null; clase: "camara" | "nvr" | "otro";
    nombre: string; calidad: "hd" | "sd";
    origen: { conectado: boolean; esquema: string | null; transporte: string | null; codec: string | null; bytesRecv: number; convierte: boolean };
    video: { codec: string | null; perfil: string | null; nivel: string | null; ancho: number | null; alto: number | null; resolucion: string | null; fps: number | null; kbpsDeclarado: number | null; audio: string | null };
    espectadores: { total: number; navegadores: number; internos: number; porClase: Record<string, number>; quienes: Quien[] };
};
type Portero = { pedidos: number; compartidos: number; frenados: number; fallos: number; ok: number; enUso: number; enCola: number; frenadosAhora: number };
type Resp = {
    ok: boolean; go2rtc?: boolean; ts: number; error?: string;
    totales?: { activos: number; espectadores: number; personas: number; internos: number; bytesRecv: number; configurados: number; convirtiendo: number };
    portero?: Portero; flujos?: Flujo[];
};

/** Cada cuánto se refresca. Es también la ventana sobre la que se mide el caudal. */
const REFRESCO_MS = 4000;

const fmtTasa = (bps: number) => bps <= 0 ? "—" : bps >= 1e6 ? `${(bps / 1e6).toFixed(1).replace(".", ",")} Mbps` : bps >= 1e3 ? `${Math.round(bps / 1e3)} kbps` : `${Math.round(bps)} bps`;
const fmtCodec = (c: string | null) => c === "H265" ? "H.265" : c === "H264" ? "H.264" : c || null;
const fmtFps = (f: number | null) => f == null ? null : `${String(f).replace(".", ",")} fps`;

/** Cómo se nombra a quien mira: su usuario, o lo que se sabe de él cuando no tiene. */
const nombreDe = (q: Quien) => q.usuario || (q.tipo === "pantalla" ? "Pantalla (enlace)" : q.tipo === "guardia" ? "Guardia" : q.tipo === "anonimo" ? "Sin sesión" : "Sin identificar");
const iconoDe = (q: Quien) => q.tipo === "pantalla" ? Monitor : q.tipo === "guardia" ? ShieldCheck : User;

/** Una línea del detalle: rótulo a la izquierda, dato a la derecha. Lo que no se sabe dice «—», no se inventa. */
function Dato({ rotulo, children, ayuda }: { rotulo: string; children: React.ReactNode; ayuda?: string }) {
    const vacio = children == null || children === false || children === "";
    return (
        <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-border/50 last:border-0">
            <span className="text-[12px] text-muted-foreground shrink-0">{ayuda ? <Pista texto={ayuda}><span className="border-b border-dotted border-muted-foreground/50 cursor-help">{rotulo}</span></Pista> : rotulo}</span>
            <span className={cn("text-[13px] tabular-nums text-right", vacio && "text-muted-foreground")}>{vacio ? "—" : children}</span>
        </div>
    );
}

export default function CctvFlow() {
    const [data, setData] = useState<Resp | null>(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [abierta, setAbierta] = useState<string | null>(null);
    // Los acumulados del refresco anterior, para sacar el caudal por diferencia.
    const prev = useRef<{ ts: number; recv: Map<string, number>; envio: Map<number, number> } | null>(null);
    const [tasa, setTasa] = useState<{ recv: Map<string, number>; envio: Map<number, number>; totRecv: number }>({ recv: new Map(), envio: new Map(), totRecv: 0 });

    const tirar = useCallback(async () => {
        try {
            const r = await fetch("/api/cctv-flow", { cache: "no-store" });
            const j: Resp = await r.json();
            if (!j.ok) { setError(j.error || (r.status === 403 ? "Tu rol no tiene permiso para ver Consumo CCTV." : "No respondió el servidor de video (go2rtc).")); return; }
            setError(null); setData(j);
            const recvAbs = new Map((j.flujos || []).map((f) => [f.stream, f.origen.bytesRecv] as const));
            const envioAbs = new Map((j.flujos || []).flatMap((f) => f.espectadores.quienes).filter((q) => q.id != null).map((q) => [q.id as number, q.bytes] as const));
            const p = prev.current;
            const recv = new Map<string, number>(), envio = new Map<number, number>();
            let totRecv = 0;
            const dt = p ? (j.ts - p.ts) / 1000 : 0;
            if (p && dt > 0.3) {
                for (const [k, v] of recvAbs) { const d = v - (p.recv.get(k) ?? v); const bps = d > 0 ? (d * 8) / dt : 0; recv.set(k, bps); totRecv += bps; }
                for (const [k, v] of envioAbs) { const d = v - (p.envio.get(k) ?? v); envio.set(k, d > 0 ? (d * 8) / dt : 0); }
            }
            prev.current = { ts: j.ts, recv: recvAbs, envio: envioAbs };
            setTasa({ recv, envio, totRecv });
        } catch { setError("No se pudo consultar el servidor."); }
        finally { setCargando(false); }
    }, []);

    useEffect(() => {
        tirar();
        const id = setInterval(tirar, REFRESCO_MS);
        return () => clearInterval(id);
    }, [tirar]);

    const filas = useMemo(() => (data?.flujos || [])
        .filter((f) => f.espectadores.total > 0 || (tasa.recv.get(f.stream) || 0) > 0 || f.origen.conectado)
        // Primero lo que alguien está mirando; después por lo que más pesa.
        .sort((a, b) => (b.espectadores.navegadores - a.espectadores.navegadores) || ((tasa.recv.get(b.stream) || 0) - (tasa.recv.get(a.stream) || 0)) || a.nombre.localeCompare(b.nombre, "es")),
        [data, tasa]);
    const maxRecv = Math.max(1, ...filas.map((f) => tasa.recv.get(f.stream) || 0));
    const t = data?.totales;

    const columnas: ColumnaTabla<Flujo>[] = useMemo(() => [
        {
            clave: "origen", titulo: "Origen", ordenable: true, valor: (f) => f.nombre + (f.canal != null ? ` · ch ${f.canal}` : ""),
            celda: (f) => {
                const vivo = (tasa.recv.get(f.stream) || 0) > 0;
                return (
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className={cn("w-1 h-8 rounded-full shrink-0", vivo ? "pleno-bien" : f.origen.conectado ? "pleno-info" : "bg-muted-foreground/30")} />
                        {f.clase === "nvr" ? <HardDrive size={15} className="text-muted-foreground shrink-0" /> : <Video size={15} className="text-muted-foreground shrink-0" />}
                        <div className="min-w-0">
                            <div className="text-[13px] font-semibold truncate leading-tight">{f.nombre}{f.canal != null && <span className="text-muted-foreground font-normal"> · ch {f.canal}</span>}</div>
                            <div className="text-[11px] text-muted-foreground truncate">{f.clase === "nvr" ? "Grabador" : "Cámara"} · flujo {f.calidad === "hd" ? "principal" : "secundario"}{!f.origen.conectado && " · sin origen"}</div>
                        </div>
                    </div>
                );
            },
        },
        {
            clave: "imagen", titulo: "Imagen", ayuda: "La resolución y los cuadros por segundo que manda la cámara en este flujo. Sale del propio video, no de una consulta a la cámara.",
            ordenable: true, valor: (f) => f.video.ancho && f.video.alto ? f.video.ancho * f.video.alto : null,
            celda: (f) => f.video.ancho && f.video.alto ? (
                <div>
                    <div className="text-[13px] tabular-nums leading-tight">{f.video.ancho}×{f.video.alto}</div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">{[f.video.resolucion, fmtFps(f.video.fps)].filter(Boolean).join(" · ")}</div>
                </div>
            ) : <span className="text-muted-foreground">—</span>,
        },
        {
            clave: "codec", titulo: "Códec", ayuda: "Cómo viene comprimido el video. H.265 pesa menos pero no todos los navegadores lo reproducen: cuando no, el servidor lo convierte a H.264 y eso le cuesta procesador.",
            ordenable: true, valor: (f) => [fmtCodec(f.video.codec), f.video.perfil, f.origen.convierte ? "convirtiendo" : ""].filter(Boolean).join(" "),
            celda: (f) => (
                <div>
                    <div className="text-[13px] leading-tight">{fmtCodec(f.video.codec) || <span className="text-muted-foreground">—</span>}{f.video.perfil && <span className="text-muted-foreground"> {f.video.perfil}</span>}</div>
                    {f.origen.convierte
                        ? <Chip tono="aviso" icono={Cpu} className="mt-0.5" title="El servidor está convirtiendo este flujo a H.264 para un navegador que no reproduce H.265. Usa procesador mientras alguien lo mira así.">convirtiendo</Chip>
                        : f.video.nivel && <div className="text-[11px] text-muted-foreground tabular-nums">nivel {f.video.nivel.replace(".", ",")}</div>}
                </div>
            ),
        },
        {
            clave: "caudal", titulo: "Caudal", ayuda: "Lo que está entrando de la cámara ahora, medido. Abajo, el bitrate que la cámara tiene configurado: si lo medido queda muy por debajo, la cámara está comprimiendo de más o la escena está quieta.",
            ordenable: true, valor: (f) => Math.round((tasa.recv.get(f.stream) || 0) / 1000), ancho: 190,
            celda: (f) => {
                const bps = tasa.recv.get(f.stream) || 0;
                return (
                    <div>
                        <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden min-w-[40px]">
                                <div className={cn("h-full rounded-full transition-[width] duration-700 ease-out", bps > 0 && "pleno-bien")} style={{ width: `${bps > 0 ? Math.max(6, Math.round((bps / maxRecv) * 100)) : 0}%` }} />
                            </div>
                            <span className="text-[13px] tabular-nums w-[74px] text-right shrink-0">{fmtTasa(bps)}</span>
                        </div>
                        {f.video.kbpsDeclarado != null && <div className="text-[11px] text-muted-foreground tabular-nums text-right">configurado {fmtTasa(f.video.kbpsDeclarado * 1000)}</div>}
                    </div>
                );
            },
        },
        {
            clave: "quien", titulo: "Quién mira", ayuda: "Las personas que tienen este video abierto ahora, con la pantalla desde la que lo miran. Los pedidos del propio servidor (fotos, analíticas) no son gente y se cuentan aparte.",
            ordenable: true, valor: (f) => f.espectadores.quienes.map(nombreDe).join(", "),
            celda: (f) => {
                const qs = f.espectadores.quienes;
                if (!qs.length) return <span className="text-[12px] text-muted-foreground">{f.espectadores.internos > 0 ? `Nadie · ${f.espectadores.internos} del servidor` : "Nadie"}</span>;
                return (
                    <div className="min-w-0">
                        {qs.slice(0, 2).map((q, i) => { const Ic = iconoDe(q); return (
                            <div key={q.id ?? i} className="flex items-center gap-1.5 min-w-0 text-[13px] leading-snug">
                                <Ic size={12} className="tono-accion shrink-0" />
                                <span className="font-semibold truncate">{nombreDe(q)}</span>
                                {q.pantallaNombre && <span className="text-muted-foreground truncate">· {q.pantallaNombre}</span>}
                            </div>
                        ); })}
                        {(qs.length > 2 || f.espectadores.internos > 0) && <div className="text-[11px] text-muted-foreground">{[qs.length > 2 && `+${qs.length - 2} más`, f.espectadores.internos > 0 && `${f.espectadores.internos} del servidor`].filter(Boolean).join(" · ")}</div>}
                    </div>
                );
            },
        },
        {
            clave: "abrir", titulo: "", auxiliar: true, ancho: 36,
            celda: (f) => <ChevronDown size={15} className={cn("text-muted-foreground transition-transform", abierta === f.stream && "rotate-180")} />,
        },
    ], [tasa, maxRecv, abierta]);

    const detalle = (f: Flujo) => {
        const bps = tasa.recv.get(f.stream) || 0;
        const v = f.video;
        return (
            <div className="grid gap-x-10 gap-y-4 md:grid-cols-2 px-5 py-4 bg-muted/40">
                <div>
                    <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">Calidad del flujo</div>
                    <Dato rotulo="Resolución">{v.ancho && v.alto ? `${v.ancho} × ${v.alto}${v.resolucion ? ` (${v.resolucion})` : ""}` : null}</Dato>
                    <Dato rotulo="Cuadros por segundo" ayuda="Sólo cuando el flujo lo declara. Hay cámaras que no lo mandan: ahí no se muestra un número supuesto.">{fmtFps(v.fps)}</Dato>
                    <Dato rotulo="Códec">{[fmtCodec(v.codec), v.perfil, v.nivel && `nivel ${v.nivel.replace(".", ",")}`].filter(Boolean).join(" · ") || null}</Dato>
                    <Dato rotulo="Bitrate configurado" ayuda="Lo que la cámara dice tener puesto para este flujo (el tope, si es variable).">{v.kbpsDeclarado != null ? fmtTasa(v.kbpsDeclarado * 1000) : null}</Dato>
                    <Dato rotulo="Caudal medido" ayuda={`Lo que entró de la cámara en los últimos ${REFRESCO_MS / 1000} segundos.`}>{bps > 0 ? `${fmtTasa(bps)}${v.kbpsDeclarado ? ` · ${Math.round((bps / (v.kbpsDeclarado * 1000)) * 100)} % de lo configurado` : ""}` : null}</Dato>
                    <Dato rotulo="Audio">{v.audio || (v.codec ? "Sin audio" : null)}</Dato>
                    <Dato rotulo="Transporte">{[f.origen.esquema?.toUpperCase(), f.origen.transporte].filter(Boolean).join(" sobre ") || null}</Dato>
                    <Dato rotulo="Flujo de la cámara">{f.calidad === "hd" ? "Principal (alta)" : "Secundario (baja)"}</Dato>
                    <Dato rotulo="Conversión en el servidor" ayuda="Cuando un navegador no reproduce H.265, el servidor convierte el video a H.264. Mientras dura, usa procesador.">{f.origen.convierte ? <span className="tono-aviso font-semibold">Convirtiendo a H.264</span> : "No hace falta"}</Dato>
                </div>
                <div>
                    <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">Quién lo mira ahora</div>
                    {f.espectadores.quienes.length === 0 && <div className="text-[13px] text-muted-foreground py-1.5">Nadie tiene este video abierto.</div>}
                    {f.espectadores.quienes.map((q, i) => {
                        const Ic = iconoDe(q);
                        const recibe = q.id != null ? tasa.envio.get(q.id) || 0 : 0;
                        return (
                            <div key={q.id ?? i} className="flex items-start gap-2.5 py-2 border-b border-border/50 last:border-0">
                                <span className="mt-0.5 grid place-items-center w-7 h-7 rounded-full bg-background border border-border shrink-0"><Ic size={13} className="tono-accion" /></span>
                                <div className="min-w-0 flex-1">
                                    <div className="text-[13px] leading-tight"><span className="font-semibold">{nombreDe(q)}</span>{q.rol && <span className="text-muted-foreground"> · {q.rol}</span>}</div>
                                    <div className="text-[12px] text-muted-foreground truncate">
                                        {q.pantallaNombre ? <Pista texto={q.pantalla || q.pantallaNombre}><span>{q.pantallaNombre}</span></Pista> : "Pantalla sin identificar"}
                                        {q.navegador && ` · ${q.navegador}`}{q.ip && ` · ${q.ip}`}
                                    </div>
                                </div>
                                <div className="text-right shrink-0">
                                    <div className="text-[13px] tabular-nums">{fmtTasa(recibe)}</div>
                                    <div className="text-[11px] text-muted-foreground">{[q.formato, fmtCodec(q.codec)].filter(Boolean).join(" · ")}</div>
                                </div>
                            </div>
                        );
                    })}
                    {f.espectadores.internos > 0 && (
                        <div className="flex items-center gap-2 pt-2 text-[12px] text-muted-foreground">
                            <Server size={13} className="shrink-0" />
                            {f.espectadores.internos} {f.espectadores.internos === 1 ? "pedido" : "pedidos"} del propio servidor (fotos de las baldosas, analíticas). No es gente mirando.
                        </div>
                    )}
                </div>
            </div>
        );
    };

    const tarjetas = [
        { l: "Flujos abiertos", v: String(t?.activos ?? 0), sub: t ? `de ${t.configurados} configurados` : "", activo: (t?.activos ?? 0) > 0 },
        { l: "Mirando ahora", v: String(t?.personas ?? 0), sub: t && t.espectadores !== t.personas ? `${t.espectadores} videos abiertos` : (t?.internos ?? 0) > 0 ? `+${t?.internos} pedidos del servidor` : "", activo: (t?.personas ?? 0) > 0 },
        { l: "Caudal de entrada", v: fmtTasa(tasa.totRecv), sub: "medido", activo: tasa.totRecv > 0 },
        { l: "Convirtiendo", v: String(t?.convirtiendo ?? 0), sub: (t?.convirtiendo ?? 0) > 0 ? "H.265 → H.264, usa procesador" : "sin conversiones", activo: false, aviso: (t?.convirtiendo ?? 0) > 0 },
    ];
    const frenados = data?.portero?.frenadosAhora ?? 0;

    return (
        <div className="h-full w-full flex flex-col bg-background">
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 pt-4 pb-3">
                <div>
                    <h1 className="text-lg font-bold flex items-center gap-2"><Radio size={18} className="tono-accion" /> Consumo CCTV</h1>
                    <p className="text-[12px] text-muted-foreground mt-0.5">Qué video está abierto, con qué calidad llega y quién lo está mirando.</p>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><span className={cn("w-2 h-2 rounded-full", error ? "pleno-mal" : "pleno-bien cctv-dot")} />{error ? "sin datos" : "en vivo"}</div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 px-4 sm:px-6 mb-3">
                {tarjetas.map((c) => (
                    <div key={c.l} className="rounded-[10px] border border-border bg-card px-3.5 py-2.5">
                        <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{c.l}</div>
                        <div className={cn("text-xl font-bold tabular-nums mt-0.5", c.aviso ? "tono-aviso" : c.activo && "tono-accion")}>{c.v}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums h-4">{c.sub}</div>
                    </div>
                ))}
            </div>

            <div className="flex-1 min-h-0 px-4 sm:px-6 pb-4 flex flex-col">
                <Tabla<Flujo>
                    id="cctv-flow" nombreArchivo="cctv-flow"
                    filas={filas} clave={(f) => f.stream} columnas={columnas}
                    cargando={cargando && !data} error={!data || data.go2rtc === false ? error : null} alReintentar={tirar}
                    vacio={{ icono: Radio, titulo: "No hay video abierto ahora", ayuda: "Cuando alguien abra una cámara, o el servidor pida una foto, el flujo aparece acá." }}
                    alClickFila={(f) => setAbierta((a) => (a === f.stream ? null : f.stream))}
                    filaActiva={(f) => abierta === f.stream}
                    expandir={(f) => (abierta === f.stream ? detalle(f) : null)}
                    seleccionCeldas={false} alto="calc(100vh - 250px)"
                    pie={
                        <span className="text-[11px] text-muted-foreground">
                            Tocá un flujo para ver toda su calidad y quién lo mira.
                            {frenados > 0 && <> · <Pista texto="Flujos a los que el servidor dejó de pedirles fotos por un rato porque no contestan. Vuelve a preguntar solo, cada vez más espaciado, hasta cinco minutos."><span className="tono-aviso border-b border-dotted border-current cursor-help">{frenados} {frenados === 1 ? "flujo no contesta" : "flujos no contestan"} a los pedidos de foto</span></Pista></>}
                        </span>
                    }
                />
            </div>
            <style>{`@keyframes cctvDot{0%,100%{opacity:1}50%{opacity:.35}} .cctv-dot{animation:cctvDot 1.4s ease-in-out infinite}`}</style>
        </div>
    );
}
