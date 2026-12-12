"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Cpu } from "lucide-react";
import { cn } from "@/lib/utils";
import { Pista } from "@/components/ui/pista";

/**
 * La GPU, en vivo y de reojo, en el sidebar: el uso en porcentaje, y al pasar el mouse la
 * memoria de video, los vatios y la temperatura.
 *
 * Antes mostraba vatios y no porcentaje, y había una razón: con el lector de matrículas
 * trabado, un hilo de CUDA girando en vacío marcaba 100 % con la placa a 37,5 de 70 W. Medido
 * el 9/10/2026, con el lector de a un pedido (MAX_EN_VUELO=1) y el carril rápido de visión
 * sólo con movimiento: en reposo 2 % y 24 W, así que el porcentaje vuelve a decir trabajo. Igual
 * se cuida el caso viejo: uso alto con vatios bajos no se pinta como carga, se avisa como
 * «uso sin consumo», que es la firma de ese giro en vacío.
 *
 * El dato viene de /api/gpu/vivo, que comparte una lectura cada pocos segundos entre todas las
 * sesiones. Si deja de llegar, el indicador se apaga solo: un número viejo mostrado como de
 * ahora es peor que ninguno.
 */

type Vivo = {
    hay: boolean; uso?: number; memUsada?: number; memTotal?: number; watts?: number | null; limite?: number | null;
    temp?: number | null; enGpu?: boolean | null; edadSeg?: number;
    /** Sin lectura: por qué (ver /api/gpu/vivo). */
    motivo?: "sin-placa" | "sin-driver"; detalle?: string | null;
    /** Sin placa: la CPU y la memoria del servidor, que es donde corre todo (lib/cpu-ahora). */
    cpu?: { uso: number | null; nucleos: number; espera: number | null; memUsada: number | null; memTotal: number | null };
};

/** Cada cuánto se pregunta: la ruta comparte una lectura de 4 s, más seguido no trae nada nuevo. */
const CADA_MS = 5000;
/** Más viejo que esto ya no es «en vivo». */
const VIEJA_SEG = 30;
/** Uso alto con menos de esta fracción del límite de potencia: la placa no está calculando. */
const GIRO_EN_VACIO = { uso: 85, potencia: 0.6 };

export function GpuPulso({ collapsed }: { collapsed?: boolean }) {
    const [p, setP] = useState<Vivo | null>(null);
    const [recibido, setRecibido] = useState(0);

    useEffect(() => {
        let vivo = true;
        const leer = async () => {
            if (document.hidden) return;
            try {
                const r = await fetch("/api/gpu/vivo", { cache: "no-store" });
                if (!r.ok) return;
                const d = await r.json();
                if (vivo) { setP(d); setRecibido(Date.now()); }
            } catch { }
        };
        leer();
        const iv = setInterval(leer, CADA_MS);
        return () => { vivo = false; clearInterval(iv); };
    }, []);

    // Sin lectura no se esconde: una placa que no responde es justo lo que hay que ver. Antes el
    // indicador desaparecía y el lab corría todo en CPU sin que el menú lo dijera.
    /*
     * Sin placa de video (11/12, Mauricio: «debe tener los datos de consumo y CPU»): el indicador muestra
     * la CPU, que es donde corre todo. El color lo decide también la ESPERA por CPU: que algo esté
     * haciendo cola por un núcleo es lo que frena los videos, aunque el uso no haya llegado a 100.
     */
    if (p && !p.hay && p.motivo === "sin-placa" && p.cpu) return <PulsoCpu c={p.cpu} collapsed={!!collapsed} />;
    if (p && !p.hay) {
        const sinDriver = p.motivo !== "sin-placa";
        const texto = (
            <span className="block space-y-1.5 text-[12px] leading-snug">
                {sinDriver ? (
                    <>
                        <span className="block text-[var(--mal-texto)] font-semibold">La placa no responde.</span>
                        <span className="block">El driver de NVIDIA no está cargado (o el servidor no deja usarlo): OmniVision y el lector de matrículas corren en CPU, mucho más lentos, y no se puede entrenar.</span>
                        <span className="block text-muted-foreground">Si el equipo tiene Secure Boot, hay que enrolar la llave del driver en la consola, o apagar Secure Boot.</span>
                        {p.detalle && <span className="block text-muted-foreground font-mono text-[10.5px] break-words">{p.detalle}</span>}
                    </>
                ) : (
                    <span className="block">Este servidor no tiene una placa NVIDIA (no hay nvidia-smi): todo corre en CPU.</span>
                )}
            </span>
        );
        return (
            <Pista titulo={sinDriver ? "GPU sin driver" : "Sin GPU"} texto={texto} ancho={270}>
                <Link href="/admin/vision/entrenar/salud" aria-label={sinDriver ? "GPU sin driver" : "Sin GPU"}
                    className={cn("flex items-center gap-1.5 rounded-lg border px-2 py-1.5 shrink-0 transition-colors hover:bg-accent", sinDriver ? "border-[color-mix(in_oklab,var(--mal)_45%,var(--border))]" : "border-border bg-card/60", collapsed && "px-1.5")}>
                    <span className={cn("h-2 w-2 rounded-full shrink-0", sinDriver ? "bg-[var(--mal)] animate-pulse" : "bg-muted-foreground/40")} />
                    {!collapsed && <span className={cn("text-xs font-semibold", sinDriver ? "text-[var(--mal-texto)]" : "text-muted-foreground")}><span className="text-[10px] mr-0.5 opacity-75">GPU</span>{sinDriver ? "sin driver" : "no hay"}</span>}
                    {collapsed && <Cpu size={13} className="text-muted-foreground" />}
                </Link>
            </Pista>
        );
    }
    if (!p?.hay || p.uso == null) return null;

    const edad = (p.edadSeg ?? 0) + (Date.now() - recibido) / 1000;
    const vieja = edad > VIEJA_SEG;
    const fracW = p.watts != null && p.limite ? p.watts / p.limite : null;
    const giro = p.uso >= GIRO_EN_VACIO.uso && fracW != null && fracW < GIRO_EN_VACIO.potencia;

    const tono = vieja ? "bg-muted-foreground/40"
        : giro ? "bg-[var(--aviso)]"
            : p.uso >= 85 ? "bg-[var(--mal)]"
                : p.uso >= 60 ? "bg-[var(--aviso)]"
                    : "bg-[var(--bien)]";

    const fila = (k: string, v: string) => <span className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="tabular-nums">{v}</span></span>;
    const detalle = (
        <span className="block space-y-1 text-[12px]">
            {fila("Uso", `${p.uso} %`)}
            {p.memUsada != null && p.memTotal ? fila("Memoria de video", `${(p.memUsada / 1024).toFixed(1)} de ${(p.memTotal / 1024).toFixed(0)} GB`) : null}
            {p.watts != null ? fila("Potencia", p.limite ? `${Math.round(p.watts)} de ${Math.round(p.limite)} W` : `${Math.round(p.watts)} W`) : null}
            {p.temp != null ? fila("Temperatura", `${p.temp} °C`) : null}
            {giro && <span className="block pt-1 text-[var(--aviso-texto)]">Uso alto sin consumo: la placa no está calculando. Suele ser el lector trabado girando en vacío.</span>}
            {p.enGpu === false && <span className="block pt-1 text-[var(--mal-texto)]">El lector de matrículas NO está usando la placa.</span>}
            {vieja && <span className="block pt-1 text-muted-foreground">Sin datos nuevos hace {Math.round(edad)} s.</span>}
        </span>
    );

    return (
        <Pista titulo="GPU en vivo" texto={detalle} ancho={250}>
            <Link
                href="/admin/settings"
                className={cn(
                    "flex items-center gap-1.5 rounded-lg border border-border bg-card/60 hover:bg-accent transition-colors px-2 py-1.5 shrink-0",
                    collapsed && "px-1.5",
                )}
            >
                <span className={cn("h-2 w-2 rounded-full shrink-0", tono)} />
                {!collapsed && (
                    <span className={cn("text-xs font-semibold tabular-nums", vieja ? "text-muted-foreground" : "text-foreground/90")}>
                        <span className="text-[10px] text-muted-foreground mr-0.5">GPU</span>{p.uso}<span className="text-[10px] text-muted-foreground ml-0.5">%</span>
                    </span>
                )}
                {collapsed && <Cpu size={13} className="text-muted-foreground" />}
            </Link>
        </Pista>
    );
}


type CpuDelPulso = NonNullable<Vivo["cpu"]>;
type RecursosDelServidor = { cpu?: { temp: number | null }; video?: { directos: number; convertidos: number; espectadores: number } | null; vision?: { total: number; tope: number; medido: boolean } | null };

/** Un renglón del detalle: rótulo, valor y su barra. Sin dato, la barra queda vacía y el valor en «—». */
function Renglon({ rotulo, valor, nota, pct, tono }: { rotulo: string; valor: string; nota?: string; pct?: number | null; tono?: string }) {
    return (
        <span className="block">
            <span className="flex items-baseline justify-between gap-6"><span className="text-muted-foreground">{rotulo}</span><span><b>{valor}</b>{nota && <span className="text-muted-foreground"> {nota}</span>}</span></span>
            {pct !== undefined && <span className="mt-1 block h-[3px] rounded-full bg-border overflow-hidden"><span className="block h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: tono || "var(--muted-foreground)" }} /></span>}
        </span>
    );
}

/**
 * El indicador del menú en un servidor SIN placa de video (12/12, Mauricio: los recursos salen de la
 * barra del Monitor CCTV —«ya los tenemos en el sidebar, mejóralo»—): acá queda todo lo que mostraba
 * aquel botón. Uso de CPU con su barra, espera por CPU, memoria, temperatura, cuántos vivos hay
 * abiertos (y cuántos se están convirtiendo en el servidor, que es lo que más CPU gasta) y la carga de
 * OmniVision. Lo que no se pudo leer va en «—».
 */
function PulsoCpu({ c, collapsed }: { c: CpuDelPulso; collapsed: boolean }) {
    const [r, setR] = useState<RecursosDelServidor | null>(null);
    useEffect(() => {
        let vivo = true;
        const pedir = () => { if (document.visibilityState !== "visible") return; fetch("/api/monitor/camaras/recursos", { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).then((j) => { if (vivo && j) setR(j); }).catch(() => { }); };
        pedir(); const iv = setInterval(pedir, 10_000);
        return () => { vivo = false; clearInterval(iv); };
    }, []);
    const gb = (mb: number | null) => (mb == null ? "—" : (mb / 1024).toFixed(1));
    const nivel = c.uso == null ? null : c.uso >= 85 || (c.espera ?? 0) >= 40 ? "mal" : c.uso >= 60 || (c.espera ?? 0) >= 15 ? "aviso" : "bien";
    const color = nivel ? `var(--${nivel})` : "var(--muted-foreground)";
    const memPct = c.memUsada != null && c.memTotal ? (c.memUsada / c.memTotal) * 100 : null;
    const temp = r?.cpu?.temp ?? null;
    const v = r?.video, vi = r?.vision;
    const texto = (
        <span className="block space-y-2 text-[12px] leading-snug tabular-nums">
            <Renglon rotulo="Uso de CPU" valor={c.uso == null ? "—" : `${Math.round(c.uso)} %`} nota={`de ${c.nucleos} núcleos${temp != null ? ` · ${Math.round(temp)} °C` : ""}`} pct={c.uso} tono={color} />
            <Renglon rotulo="Esperando CPU" valor={c.espera == null ? "—" : `${Math.round(c.espera)} %`} nota="del tiempo" pct={c.espera} tono={(c.espera ?? 0) >= 40 ? "var(--mal)" : (c.espera ?? 0) >= 15 ? "var(--aviso)" : "var(--bien)"} />
            <Renglon rotulo="Memoria" valor={gb(c.memUsada)} nota={`de ${gb(c.memTotal)} GB`} pct={memPct} tono={(memPct ?? 0) >= 90 ? "var(--mal)" : (memPct ?? 0) >= 75 ? "var(--aviso)" : "var(--bien)"} />
            <span className="block h-px bg-border" />
            <Renglon rotulo="Video en vivo" valor={v ? String(v.directos + v.convertidos) : "—"} nota={v ? `abiertos · ${v.convertidos} convirtiéndose acá` : undefined} />
            <Renglon rotulo="OmniVision" valor={vi ? `${vi.total}/${vi.tope}` : "—"} nota={vi ? "cámaras analizadas" : undefined} />
            <span className="block text-muted-foreground">Sin placa de video: todo corre en la CPU. Tocá para ver la historia.</span>
        </span>
    );
    return (
        <Pista titulo="Recursos del servidor" texto={texto} ancho={290}>
            <Link href="/admin/vision/entrenar/salud" aria-label={`CPU ${c.uso == null ? "sin dato" : `${Math.round(c.uso)} por ciento`}`}
                className={cn("relative flex items-center gap-1.5 overflow-hidden rounded-lg border border-border bg-card/60 px-2 py-1.5 shrink-0 transition-colors hover:bg-accent", collapsed && "px-1.5")}>
                <span className="h-2 w-2 rounded-full shrink-0 transition-colors duration-500" style={{ background: color }} />
                {!collapsed && <span className="text-xs font-semibold tabular-nums"><span className="text-[10px] mr-1 opacity-75">CPU</span>{c.uso == null ? "—" : `${Math.round(c.uso)} %`}</span>}
                {collapsed && <Cpu size={13} className="text-muted-foreground" />}
                {/* La barra del uso, al pie del botón: se ve la carga sin leer el número. */}
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-border"><span className="block h-full transition-[width] duration-700" style={{ width: `${Math.max(0, Math.min(100, c.uso ?? 0))}%`, background: color }} /></span>
            </Link>
        </Pista>
    );
}
