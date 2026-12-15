"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, FileCheck2, HelpCircle, ListChecks } from "lucide-react";
import { Pista } from "@/components/ui/pista";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Estado, Momento } from "@/components/ui/celdas";
import { cuidadoDelSistema, type ConfigCuidada, type Cuidado } from "@/app/actions/procesos";
import { CANAL_DICE, type Latido } from "@/lib/silencio-dice";
import { lapsoLegible } from "@/lib/latido";

/**
 * Procesos y tareas → lo que «todo en línea» no dice (15/12).
 *
 * Salió de comparar OmniAccess con la radiografía de DSS Pro: aquel VMS vigila que sus procesos
 * EXISTAN y por eso muestra «running» con la base colgada. Acá los procesos ya se prueban de
 * verdad (el vigía); lo que faltaba ver en esta pantalla son tres cosas que pueden estar mal con
 * todos los procesos en verde:
 *
 *  · LATIDO DE DATOS — cada equipo que manda eventos, contra su propio ritmo. El 14/12 las tres
 *    lectoras dejaron de mandar con todo «en línea».
 *  · CONFIGURACIÓN — los archivos que el guardián valida y de los que guarda la última copia buena.
 *  · MANIFIESTO — lo que corre contra lo que está declarado.
 */

const CADA_MS = 30_000;
const TONO: Record<Latido["estado"], { tono: "bien" | "mal" | "aviso" | "quieto" | "neutro"; dice: string }> = {
    "al-dia": { tono: "bien", dice: "Al día" },
    callado: { tono: "mal", dice: "Callado" },
    caido: { tono: "mal", dice: "No responde" },
    "sin-base": { tono: "quieto", dice: "Sin ritmo propio" },
    apagado: { tono: "neutro", dice: "Apagado" },
};
/** «20261215T123456Z» → fecha legible. Es el nombre que el guardián le pone a cada copia. */
const delSello = (s: string | null) => (s && /^\d{8}T\d{6}Z$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z` : null);

function Titulo({ icono: Ic, titulo, cuenta, ayuda }: { icono: React.ComponentType<{ size?: number; className?: string }>; titulo: string; cuenta?: string; ayuda: string }) {
    return (
        <div className="flex items-center gap-2">
            <Ic size={14} className="text-muted-foreground" />
            <h3 className="text-[13px] font-bold">{titulo}</h3>
            {cuenta && <span className="text-[12px] text-muted-foreground tabular-nums">{cuenta}</span>}
            <Pista titulo={titulo} texto={ayuda} ancho={320}><HelpCircle size={12.5} className="text-muted-foreground/60 hover:text-[var(--accion)] cursor-help" /></Pista>
        </div>
    );
}

function FilaConfig({ c }: { c: ConfigCuidada }) {
    const copia = delSello(c.ultimaCopia);
    return (
        <div className="flex items-start gap-3 rounded-[10px] border border-border px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold">{c.rotulo}</div>
                <div className="text-[11.5px] text-muted-foreground">
                    {c.estado === "dañado" ? <span className="tono-mal font-semibold">{c.motivo}</span>
                        : <>{c.copias} {c.copias === 1 ? "copia buena guardada" : "copias buenas guardadas"}{copia ? <>, la última <Momento t={copia} /></> : null}</>}
                    {c.restauradoAl ? <> · restaurado <Momento t={c.restauradoAl} /></> : null}
                </div>
                {c.faltan.length > 0 && (
                    <div className="mt-1 text-[11.5px] tono-aviso">Ya no {c.faltan.length === 1 ? "está" : "están"}, y la copia anterior {c.faltan.length === 1 ? "la" : "las"} tenía: <span className="font-mono">{c.faltan.join(", ")}</span></div>
                )}
            </div>
            {c.estado === "bien" ? <Estado tono="bien">Sana</Estado> : c.estado === "restaurado" ? <Estado tono="aviso">Restaurada</Estado> : <Estado tono="mal">Dañada</Estado>}
        </div>
    );
}

export default function CuidadoSection({ enPausa }: { enPausa: boolean }) {
    const [d, setD] = useState<Cuidado | null>(null);
    const [error, setError] = useState<string | null>(null);
    const leer = useCallback(async () => {
        try { setD(await cuidadoDelSistema()); setError(null); }
        catch (e) { setError((e as Error)?.message || "No se pudo leer."); }
    }, []);
    useEffect(() => {
        // La primera lectura, fuera del cuerpo del efecto: pedir datos no es parte del render.
        const primera = setTimeout(() => void leer(), 0);
        const t = enPausa ? null : setInterval(() => { if (document.visibilityState === "visible") void leer(); }, CADA_MS);
        return () => { clearTimeout(primera); if (t) clearInterval(t); };
    }, [enPausa, leer]);

    const callados = d?.latidos.filter((l) => l.estado === "callado" || l.estado === "caido").length || 0;
    const columnas = useMemo<ColumnaTabla<Latido>[]>(() => [
        {
            clave: "equipo", titulo: "Equipo", ancho: 240, ordenable: true, valor: (l) => l.nombre,
            celda: (l) => (
                <div className="min-w-0">
                    <div className="text-[13px] font-semibold truncate">{l.nombre}</div>
                    <div className="text-[11px] text-muted-foreground truncate">{CANAL_DICE[l.canal].nombre}</div>
                </div>
            ),
        },
        {
            clave: "estado", titulo: "Estado", ancho: 150, ordenable: true, valor: (l) => `${l.estado === "callado" || l.estado === "caido" ? "0" : "1"}${l.estado}`,
            celda: (l) => <Estado tono={TONO[l.estado].tono}>{TONO[l.estado].dice}</Estado>,
        },
        {
            clave: "ultimo", titulo: "Último evento", ancho: 170, ordenable: true, valor: (l) => l.ultimo,
            celda: (l) => <span className="text-[12.5px] tabular-nums">hace {lapsoLegible(l.minutos)} <span className="text-muted-foreground">· <Momento t={l.ultimo} /></span></span>,
        },
        {
            clave: "ritmo", titulo: "A esta hora", ancho: 120, alinear: "der", ordenable: true, valor: (l) => String(Math.round((l.porHoraAhora ?? -1) * 10)).padStart(8, "0"),
            tituloAyuda: "Lo que manda a esta hora", ayuda: "El promedio de sus últimos 14 días a esta hora. Sin un ritmo propio (pocos días o pocos eventos) se juzga con el tope fijo de siempre: 8 h una lectora de acceso, 72 h una de intrusión.",
            celda: (l) => <span className="text-[12.5px] tabular-nums">{l.porHoraAhora == null ? <span className="text-muted-foreground">—</span> : `${l.porHoraAhora < 10 ? l.porHoraAhora.toFixed(1) : Math.round(l.porHoraAhora)} por hora`}</span>,
        },
        {
            clave: "faltan", titulo: "Deberían haber llegado", ancho: 170, alinear: "der",
            tituloAyuda: "Eventos que faltan", ayuda: "Cuántos eventos tendrían que haber llegado desde el último, según su ritmo. Con 15 o más y al menos 20 minutos de silencio, se avisa.",
            celda: (l) => <span className="text-[12.5px] tabular-nums">{l.esperados == null ? <span className="text-muted-foreground">—</span> : Math.round(l.esperados)}</span>,
        },
    ], []);

    const vigiaViejo = d?.vigiaHace != null && d.vigiaHace > 120;
    const des = d?.desfase;
    const hayDesfase = !!des && (des.sinDeclarar.length > 0 || des.sinCorrer.length > 0);

    return (
        <>
            <section className="space-y-2.5">
                <Titulo icono={Activity} titulo="Latido de datos" cuenta={d ? `${d.latidos.length - callados}/${d.latidos.length}` : undefined}
                    ayuda="Cada equipo que manda eventos, contra su propio ritmo de los últimos 14 días. «Callado»: responde, pero sus eventos dejaron de llegar. Se avisa por los canales de salud de los equipos, y si varios se callan juntos, en un solo aviso." />
                <Tabla<Latido> id="procesos-latido" filas={d?.latidos || []} clave={(l) => `${l.deviceId}:${l.canal}`} columnas={columnas}
                    cargando={!d && !error} error={!d ? error : null} alReintentar={leer} filasFantasma={4} controles={false}
                    vacio={{ icono: Activity, titulo: "Ningún equipo mandó eventos en 30 días", ayuda: "Cuando una cámara mande lecturas o analíticas, aparece acá con su ritmo." }} />
            </section>

            <section className="space-y-2.5">
                <Titulo icono={FileCheck2} titulo="Configuración cuidada" cuenta={d ? String(d.config.length) : undefined}
                    ayuda="El vigía valida estos archivos cada 30 segundos y guarda la última copia buena de cada uno. Si uno queda roto (vacío, cortado, sin lo imprescindible) dos vueltas seguidas, vuelve a la copia buena, aparta el roto y avisa. Un archivo que cambió y sigue sano no se toca." />
                {d && vigiaViejo && <p className="rounded-[10px] border chip-aviso px-3.5 py-2 text-[12.5px]">El vigía no escribe hace {lapsoLegible((d.vigiaHace || 0) / 60)}: lo de abajo es lo último que vio.</p>}
                {d && d.config.length === 0 && !vigiaViejo && <p className="text-[12.5px] text-muted-foreground">El vigía todavía no informó la configuración (tarda una vuelta, 30 segundos, después de arrancar).</p>}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">{d?.config.map((c) => <FilaConfig key={c.nombre} c={c} />)}</div>
            </section>

            <section className="space-y-2.5">
                <Titulo icono={ListChecks} titulo="Manifiesto de procesos"
                    ayuda="ecosystem.config.json es la lista de procesos con la que se rearma este servidor. Si algo corre sin estar ahí, un servidor nuevo saldría sin eso." />
                {!d ? null : !des ? <p className="text-[12.5px] text-muted-foreground">No se pudo comparar: {d.avisos.join(" · ") || "sin datos de PM2"}.</p>
                    : !hayDesfase ? <p className="text-[12.5px] text-muted-foreground">Lo que corre es lo que está declarado.</p> : (
                        <div className="rounded-[10px] border chip-aviso px-4 py-3 text-[12.5px] space-y-1">
                            {des.sinDeclarar.length > 0 && <p><span className="font-semibold">Corren sin estar declarados:</span> <span className="font-mono">{des.sinDeclarar.join(", ")}</span>. Un servidor rearmado desde el manifiesto saldría sin ellos.</p>}
                            {des.sinCorrer.length > 0 && <p><span className="font-semibold">Declarados y sin correr:</span> <span className="font-mono">{des.sinCorrer.join(", ")}</span>. Si es a propósito en esta instalación, no hay que hacer nada.</p>}
                        </div>
                    )}
            </section>
        </>
    );
}
