"use client";

import { useEffect, useState } from "react";
import { Cpu, MemoryStick, Gauge, Video, ScanEye } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Lo que cuesta la pared ahora, en una tira: CPU, memoria, GPU y los vivos que sirve go2rtc.
 *
 * Por qué está en la pared (pedido 15/10): convertir video es lo único de la pared que le
 * cuesta CPU al servidor, y esa CPU es la misma que usa la lectura de matrículas. Quien arma
 * una vista de 25 canales tiene que ver el precio mientras la arma, no enterarse después por
 * una barrera que tarda.
 *
 * Cada medidor lleva su tono por umbral (ver UMBRALES), nunca un color suelto: verde es «sobra»,
 * ámbar «se está usando mucho», rojo «está al límite».
 */
type Medida = {
    ts: number;
    cpu: { uso: number | null; carga: number; nucleos: number; temp: number | null };
    memoria: { usada: number; total: number };
    gpu: { uso: number | null; mem: number | null; memTotal: number | null; temp: number | null; w: number | null } | null;
    gpuFalla: "sin-placa" | "sin-driver" | null;
    video: { activos: number; convertidos: number; directos: number; espectadores: number } | null;
    vision?: { total: number; tope: number; medido: boolean } | null;
};

/** Cada cuánto se pregunta. La ruta guarda la medida 2,5 s: más seguido no trae nada nuevo. */
const INTERVALO_MS = 3000;
/** Porcentaje desde el que un medidor pasa a ámbar y a rojo. */
const UMBRALES = { aviso: 70, mal: 90 };
/** Temperatura (°C) desde la que el número pasa a ámbar y a rojo. */
const TEMP = { aviso: 80, mal: 90 };

/** «quieto» acá es «sin dato»: la barra va gris, no en el violeta del tono quieto. */
const tono = (pct: number | null | undefined) => pct == null ? "quieto" : pct >= UMBRALES.mal ? "mal" : pct >= UMBRALES.aviso ? "aviso" : "bien";
const tonoTemp = (t: number | null | undefined) => t == null ? null : t >= TEMP.mal ? "tono-mal" : t >= TEMP.aviso ? "tono-aviso" : null;
const gb = (b: number) => (b / 1024 ** 3).toLocaleString("es-UY", { maximumFractionDigits: 1 });

/** La forma de cada medidor: una ficha con su fondo, o —dentro de la cápsula de la barra— sin fondo, que el vidrio ya es la superficie. */
const FICHA = "h-10 rounded-[10px] bg-muted/60", EN_CAPSULA = "h-9 rounded-full";

function Medidor({ Icono, rotulo, pct, valor, extra, titulo, className, enCapsula }: { Icono: any; rotulo: string; pct: number | null; valor: string; extra?: React.ReactNode; titulo: string; className?: string; enCapsula?: boolean }) {
    const t = tono(pct);
    return (
        <div title={titulo} className={cn("flex items-center gap-2 pl-2.5 pr-3 min-w-0 shrink-0", enCapsula ? EN_CAPSULA : FICHA, className)}>
            <Icono size={15} className="text-muted-foreground shrink-0" />
            <div className="min-w-0">
                <div className="flex items-baseline gap-1.5 leading-none">
                    <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{rotulo}</span>
                    <span className="text-[13px] font-semibold tabular-nums">{valor}</span>
                    {extra}
                </div>
                <div className="mt-1 h-[3px] w-16 rounded-full bg-border overflow-hidden">
                    <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.max(2, Math.min(100, pct ?? 0))}%`, background: t === "quieto" ? "var(--muted-foreground)" : `var(--${t})` }} />
                </div>
            </div>
        </div>
    );
}

/** La medida de recursos del servidor, renovada cada INTERVALO_MS. Con `activo` en false no pide nada (la trae quien lo usa). */
export function useMedida(activo = true): { m: Medida | null; error: boolean } {
    const [m, setM] = useState<Medida | null>(null);
    const [error, setError] = useState(false);
    useEffect(() => {
        if (!activo) return;
        let vivo = true;
        const pedir = () => fetch("/api/monitor/camaras/recursos", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((j) => { if (vivo) { setM(j); setError(false); } })
            .catch(() => { if (vivo) setError(true); });
        pedir();
        const iv = setInterval(pedir, INTERVALO_MS);
        return () => { vivo = false; clearInterval(iv); };
    }, [activo]);
    return { m, error };
}

/** El peor tono entre varios: con uno al límite, el resumen está al límite. */
const ORDEN_TONO = ["quieto", "bien", "aviso", "mal"] as const;
const peorTono = (ts: string[]) => ts.reduce((a, t) => (ORDEN_TONO.indexOf(t as never) > ORDEN_TONO.indexOf(a as never) ? t : a), "quieto");

/**
 * LOS RECURSOS EN UN SOLO BOTÓN (4/12, Nico: la barra del Monitor CCTV «debe ser una sola, compacta;
 * expandirse si es necesario o tener sub elementos»). Los cinco medidores ocupaban media barra para
 * decir casi siempre lo mismo: que sobra. En la barra queda el procesador y un tono que sólo importa
 * cuando algo está exigido o al límite; los medidores enteros se despliegan al tocarlo. Esto arma ese
 * resumen con la misma medida y los mismos umbrales que los medidores.
 */
export function resumenDeRecursos(m: Medida | null, error: boolean, h265: boolean | null, directosOk: number, directosMal: number): { cpu: string; tono: "bien" | "aviso" | "mal" | "quieto"; titulo: string } {
    const memPct = m && m.memoria.total ? Math.round((m.memoria.usada / m.memoria.total) * 100) : null;
    const navegador = h265 === null ? null : h265 && !(directosMal && !directosOk) ? "bien" : "aviso";
    const calor = Math.max(m?.cpu.temp ?? 0, m?.gpu?.temp ?? 0);
    const t = peorTono([tono(m?.cpu.uso), tono(memPct), tono(m?.gpu?.uso), m?.vision?.medido ? tono(Math.round((m.vision.total / m.vision.tope) * 100)) : "quieto",
        calor >= TEMP.mal ? "mal" : calor >= TEMP.aviso ? "aviso" : "quieto", m?.gpuFalla === "sin-driver" ? "mal" : "quieto", navegador === "aviso" ? "aviso" : "quieto"]);
    const detalle = m ? `Procesador ${m.cpu.uso ?? "—"} %${memPct != null ? `, memoria ${memPct} %` : ""}${m.gpu ? `, placa de video ${m.gpu.uso ?? "—"} %` : ""}` : error ? "Sin medida de recursos" : "Midiendo";
    return { cpu: m?.cpu.uso != null ? `${m.cpu.uso} %` : "—", tono: t as "bien" | "aviso" | "mal" | "quieto", titulo: `Recursos del servidor. ${detalle}. Tocá para ver todos los medidores.` };
}

export function Recursos({ h265, directosOk, directosMal, envolver, enCapsula, medida }: { h265: boolean | null; directosOk: number; directosMal: number; envolver?: boolean;
    /** Va adentro de la cápsula de vidrio de la barra (MarcoMonitor): los medidores no llevan fondo propio. */
    enCapsula?: boolean;
    /** La medida ya pedida por quien lo pone (RecursosCompacto): así no se le pregunta dos veces al servidor. */
    medida?: { m: Medida | null; error: boolean } }) {
    const propia = useMedida(!medida);
    const { m, error } = medida || propia;


    const memPct = m ? Math.round((m.memoria.usada / m.memoria.total) * 100) : null;
    const gpuMemPct = m?.gpu?.mem != null && m.gpu.memTotal ? Math.round((m.gpu.mem / m.gpu.memTotal) * 100) : null;
    const v = m?.video;
    // En el navegador: lo que dice saber y lo que de verdad arrancó.
    const navegador = h265 === null ? null : h265 && !(directosMal && !directosOk) ? "bien" : "aviso";
    return (
        <div className={cn("flex items-center min-w-0", enCapsula ? "gap-0" : "gap-1.5", envolver ? "flex-wrap" : "overflow-x-auto [scrollbar-width:none]",
            // En la cápsula, lo que no entra se desvanece hacia la derecha en vez de quedar cortado contra el borde
            // redondo; el relleno final hace que, cuando entra todo, el último medidor no quede a medio desvanecer.
            enCapsula && "pr-5 [mask-image:linear-gradient(to_right,#000_calc(100%-22px),transparent)]")}>
            {error && !m && <span className="text-[12px] text-muted-foreground px-2">Sin medida de recursos</span>}
            {m && (<>
                <Medidor enCapsula={enCapsula} Icono={Cpu} rotulo="CPU" pct={m.cpu.uso} valor={m.cpu.uso != null ? `${m.cpu.uso} %` : "—"}
                    extra={m.cpu.temp != null ? <span className={cn("text-[12px] tabular-nums text-muted-foreground", tonoTemp(m.cpu.temp))}>{Math.round(m.cpu.temp)}°</span> : null}
                    titulo={`Procesador del servidor: ${m.cpu.uso ?? "—"} % de ${m.cpu.nucleos} núcleos (carga ${m.cpu.carga.toLocaleString("es-UY")}). Es la que se usa para convertir video y la que comparte con la lectura de matrículas.`} />
                <Medidor enCapsula={enCapsula} Icono={MemoryStick} rotulo="RAM" className={envolver ? undefined : "hidden min-[1750px]:flex"} pct={memPct} valor={`${gb(m.memoria.usada)}/${gb(m.memoria.total)} GB`}
                    titulo={`Memoria en uso del servidor: ${memPct} %. No cuenta la caché que el sistema suelta cuando hace falta.`} />
                {m.gpu ? (
                    <Medidor enCapsula={enCapsula} Icono={Gauge} rotulo="GPU" pct={m.gpu.uso} valor={`${m.gpu.uso ?? "—"} %`}
                        extra={<span className="text-[12px] tabular-nums text-muted-foreground">{gpuMemPct != null ? `· ${gb((m.gpu.mem || 0) * 1024 ** 2)} GB` : ""}{m.gpu.temp != null ? <span className={cn("ml-1", tonoTemp(m.gpu.temp))}>{Math.round(m.gpu.temp)}°</span> : null}</span>}
                        titulo={`Placa de video: ${m.gpu.uso ?? "—"} % de uso, ${m.gpu.mem ?? "—"} de ${m.gpu.memTotal ?? "—"} MB de memoria${m.gpu.w != null ? `, ${Math.round(m.gpu.w)} W` : ""}. La usan el lector de matrículas y OmniVision; la pared no la usa.`} />
                ) : (
                    <span title={m.gpuFalla === "sin-driver" ? "Hay placa pero no responde (driver)" : "Este servidor no tiene placa de video NVIDIA"}
                        className={cn("px-3 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] font-semibold", enCapsula ? "h-8 rounded-full" : "h-10 rounded-[10px]", m.gpuFalla === "sin-driver" ? "chip-mal border" : enCapsula ? "text-muted-foreground" : "bg-muted/60 text-muted-foreground")}>
                        <Gauge size={15} /> {m.gpuFalla === "sin-driver" ? "GPU sin driver" : "Sin GPU"}
                    </span>
                )}
                {m.vision?.medido && (
                    <Medidor enCapsula={enCapsula} Icono={ScanEye} rotulo="Omni" pct={Math.round((m.vision.total / m.vision.tope) * 100)} valor={`${m.vision.total.toLocaleString("es-UY", { maximumFractionDigits: 1 })}/${m.vision.tope}`}
                        titulo={`OmniVision hace ${m.vision.total.toLocaleString("es-UY", { maximumFractionDigits: 2 })} análisis por segundo de un tope de ${m.vision.tope}. Al llegar al tope no deja agregar cámaras, y la ronda espera en vez de saturar la GPU.`} />
                )}
                {v && (
                    <div title={`go2rtc está sirviendo ${v.activos} vivos a ${v.espectadores} navegadores: ${v.directos} directos (sólo reempaqueta, casi no cuesta) y ${v.convertidos} convertidos a H.264 (cada uno usa CPU).`}
                        className={cn("flex items-center gap-2 pl-2.5 pr-3 whitespace-nowrap shrink-0", enCapsula ? EN_CAPSULA : FICHA)}>
                        <Video size={15} className="text-muted-foreground shrink-0" />
                        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Vivos</span>
                        <span className="text-[13px] font-semibold tabular-nums">{v.directos}</span><span className="text-[12px] text-muted-foreground">{envolver ? "directos" : "dir."}</span>
                        <span className={cn("text-[13px] font-semibold tabular-nums", v.convertidos > 0 && "tono-aviso")}>{v.convertidos}</span><span className="text-[12px] text-muted-foreground">{envolver ? "convertidos" : "conv."}</span>
                    </div>
                )}
            </>)}
            {navegador && (
                <span title={h265 ? "Este navegador decodifica H.265: sus vivos no le cuestan nada al servidor." : "Este navegador no reproduce H.265: el servidor convierte unos pocos canales y el resto son fotos. Chrome o Edge en Windows con aceleración por hardware lo reproducen directo."}
                    className={cn("px-3 border inline-flex items-center gap-1.5 text-[12px] font-semibold whitespace-nowrap shrink-0", enCapsula ? "h-8 rounded-full ml-1" : "h-10 rounded-[10px]", `chip-${navegador}`)}>
                    {h265 ? (directosMal && !directosOk ? "H.265 no reproduce" : `H.265${directosMal ? ` · ${directosMal} fallaron` : envolver ? " en este equipo" : ""}`) : envolver ? "Sin H.265 en este equipo" : "Sin H.265"}
                </span>
            )}
        </div>
    );
}
