"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, DoorOpen, FlaskConical, Scale, ShieldCheck } from "lucide-react";
import { sileo as toast } from "sileo";
import { Switch } from "@/components/ui/switch";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Chip, ErrorEstado } from "@/components/ui/estados";
import { Pista } from "@/components/ui/pista";
import { ConfirmarAccion } from "@/components/DeleteConfirmDialog";
import { fecha } from "@/lib/fechas";
import { EVENTO_DICE, REGLA_DICE, type ReglaLpr } from "@/lib/porque-lpr";
import { estadoReglaUnica, prenderReglaUnica, type CambioDeRegla, type EstadoReglaUnica } from "@/app/actions/decision-lpr";

/**
 * Ajustes › Matrículas: el interruptor de la regla única de decisión, con su medición al lado
 * (30/11, openspec motor-unico-decision-lpr).
 *
 * La decisión de una matrícula estaba escrita cuatro veces —la lectora, la cámara leída por el
 * servidor, la corrección a mano y la relectura de OmniVision— y las cuatro decidían distinto.
 * La regla única ya está puesta en las cuatro, pero APAGADA: se sigue escribiendo la decisión de
 * siempre y en cada evento queda anotado qué haría la regla nueva. Esta pantalla muestra esa
 * cuenta, que es con lo que se decide prenderla.
 *
 * El interruptor pide confirmación en los dos sentidos: cambia a quién se le permite el paso, y
 * en una cámara que abre la barrera eso es abrirle a alguien.
 *
 * La pieza de dibujo (`PanelReglaUnica`) está separada de la que pide los datos para poder verla
 * con números inventados sin una base.
 */

const CAMINO: Record<string, string> = { ANPR: "Lectora (ANPR)", RTSP: "Leída por el servidor", MANUAL: "Corregida a mano", RELECTURA: "Relectura OmniVision" };
const DECISION: Record<string, { dice: string; tono: "bien" | "neutro" }> = { GRANT: { dice: "Permitido", tono: "bien" }, DENY: { dice: "Denegado", tono: "neutro" } };
const numero = (n: number) => n.toLocaleString("es-UY");

function Cifra({ icono: I, valor, rotulo, ayuda }: { icono: React.ComponentType<{ size?: number; className?: string }>; valor: string; rotulo: string; ayuda: string }) {
    return (
        <div className="rounded-[var(--radius)] bg-muted px-4 py-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground"><I size={12} />{rotulo}</div>
            <div className="mt-1 text-[22px] font-bold leading-none tracking-[-0.02em] tabular-nums text-foreground">{valor}</div>
            <p className="mt-1.5 text-[11px] leading-[1.4] text-muted-foreground">{ayuda}</p>
        </div>
    );
}

export function PanelReglaUnica({ estado, cargando, error, alReintentar, alCambiar, guardando }: {
    estado: EstadoReglaUnica | null; cargando?: boolean; error?: string | null; alReintentar?: () => void;
    alCambiar: (prendida: boolean) => void; guardando?: boolean;
}) {
    const columnas = useMemo<ColumnaTabla<CambioDeRegla>[]>(() => [
        { clave: "camino", titulo: "Por dónde llegó", ancho: 190, ordenable: true, valor: (c) => CAMINO[c.camino] || c.camino, celda: (c) => <span className="text-[12.5px] font-semibold text-foreground">{CAMINO[c.camino] || c.camino}</span> },
        {
            clave: "hoy", titulo: "Hoy queda", ancho: 120, valor: (c) => DECISION[c.hoy]?.dice || c.hoy,
            celda: (c) => <Chip tono={DECISION[c.hoy]?.tono || "neutro"}>{DECISION[c.hoy]?.dice || c.hoy}</Chip>,
        },
        {
            clave: "nueva", titulo: "Con la regla única", ancho: 270, ordenable: true,
            tituloAyuda: "Qué decidiría", ayuda: "La decisión que escribiría la regla única y el motivo. Si dice lo mismo que hoy, lo único que cambia es el aviso.",
            valor: (c) => `${DECISION[c.nueva]?.dice || c.nueva} · ${REGLA_DICE[c.regla as ReglaLpr] || c.regla}`,
            celda: (c) => (
                <span className="inline-flex items-center gap-2">
                    <Chip tono={DECISION[c.nueva]?.tono || "neutro"}>{DECISION[c.nueva]?.dice || c.nueva}</Chip>
                    <span className="text-[12px] text-muted-foreground">{REGLA_DICE[c.regla as ReglaLpr] || c.regla}</span>
                </span>
            ),
        },
        {
            clave: "aviso", titulo: "Aviso a las reglas", ancho: 230,
            tituloAyuda: "Qué les llega a las reglas de aviso", ayuda: "El tipo de evento que reciben las reglas de Notificaciones. Hoy la lectora informa «denegado» para toda matrícula leída, también la de un residente.",
            valor: (c) => `${EVENTO_DICE[c.eventoHoy || ""] || "—"} → ${EVENTO_DICE[c.eventoNuevo || ""] || "—"}`,
            celda: (c) => c.eventoHoy === c.eventoNuevo
                ? <span className="text-[12px] text-muted-foreground">Sin cambio ({EVENTO_DICE[c.eventoHoy || ""] || "—"})</span>
                : <span className="text-[12px] text-foreground">{EVENTO_DICE[c.eventoHoy || ""] || "—"} <span className="text-muted-foreground">→</span> <b>{EVENTO_DICE[c.eventoNuevo || ""] || "—"}</b></span>,
        },
        { clave: "n", titulo: "Eventos", ancho: 100, alinear: "der", ordenable: true, valor: (c) => c.n, celda: (c) => <span className="tabular-nums text-[12.5px] font-semibold">{numero(c.n)}</span> },
    ], []);

    const e = estado;
    const sinMedir = !!e && e.conPorque === 0;
    return (
        <div className="rounded-[var(--radius)] border border-border bg-card p-5">
            <div className="flex items-start justify-between gap-6">
                <div className="min-w-0">
                    <div className="flex items-center gap-2">
                        <Scale size={15} className="text-muted-foreground" />
                        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">Regla única de decisión</h2>
                        {e && (e.prendida ? <Chip tono="bien" icono={ShieldCheck}>Prendida</Chip> : <Chip tono="info" icono={FlaskConical}>En prueba</Chip>)}
                    </div>
                    <p className="mt-1.5 max-w-2xl text-[12px] leading-[1.5] text-muted-foreground">
                        Una misma matrícula debe quedar igual la lea quien la lea. Con la regla única, la lectora de la barrera, una cámara leída
                        por el servidor, la matrícula corregida a mano y la relectura de OmniVision deciden con el mismo orden: lista negra,
                        lista de la cámara, padrón, proveedor del lote en su horario e invitado vigente con la matrícula exacta.
                        {" "}<b className="text-foreground">Apagada</b>, cada evento queda con la decisión de siempre y se anota qué cambiaría; eso es lo que se cuenta acá abajo.
                    </p>
                </div>
                <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
                    <span className="text-[12px] font-semibold text-foreground">{e?.prendida ? "Prendida" : "Apagada"}</span>
                    <Switch checked={!!e?.prendida} disabled={!e || guardando} onCheckedChange={(v) => alCambiar(v)} aria-label="Regla única de decisión LPR" />
                </div>
            </div>

            {error ? (
                <ErrorEstado mensaje={error} alReintentar={alReintentar} className="mt-4" />
            ) : (
                <>
                    <div className="mt-4 grid gap-3 md:grid-cols-3">
                        <Cifra icono={Scale} rotulo="Cambiarían de decisión" valor={cargando || !e || sinMedir ? "—" : numero(e.cambianDecision)}
                            ayuda={e?.prendida ? "Medido mientras estuvo apagada. Con la regla prendida ya no se anotan diferencias." : "Eventos que hoy quedan de una manera y con la regla única quedarían de otra."} />
                        <Cifra icono={BellRing} rotulo="Cambiarían sólo de aviso" valor={cargando || !e || sinMedir ? "—" : numero(e.cambianAviso)}
                            ayuda="Misma decisión, pero a las reglas de aviso les llegaría otro tipo de evento (un residente por la lectora pasa de «denegado» a «permitido»)." />
                        <Cifra icono={DoorOpen} rotulo="Barreras que puede abrir distinto" valor={cargando || !e ? "—" : e.servidorAbre ? numero(e.camarasQueAbren) : "0"}
                            ayuda={!e ? "" : e.servidorAbre
                                ? `Cámaras leídas por el servidor con «Abre la barrera». Les abriría también a un proveedor en horario o a un invitado. Las lectoras ANPR abren solas con su lista: esto no las acciona.`
                                : `Este servidor no tiene habilitado abrir barreras${e.camarasQueAbren ? ` (hay ${e.camarasQueAbren} cámara${e.camarasQueAbren === 1 ? "" : "s"} con «Abre la barrera», que acá no abren)` : ""}. Las lectoras ANPR abren solas con su lista: esto no las acciona.`} />
                    </div>

                    {e && (
                        <p className="mt-3 text-[11.5px] leading-[1.5] text-muted-foreground">
                            <BellRing size={11} className="mr-1 inline -translate-y-px" />
                            Reglas de aviso de matrículas activas: <b className="text-foreground tabular-nums">{e.reglasAviso.permitido}</b> escuchan «permitido»,{" "}
                            <b className="text-foreground tabular-nums">{e.reglasAviso.denegado}</b> «denegado» y <b className="text-foreground tabular-nums">{e.reglasAviso.desconocido}</b> «desconocido».
                            {e.reglasAviso.denegado > 0 && !e.prendida && <> Hoy la lectora informa «denegado» para toda matrícula leída; con la regla única, una que no es de nadie pasa a «desconocido»: conviene revisar esas reglas antes de prender.</>}
                        </p>
                    )}

                    <div className="mt-4 flex items-center justify-between gap-3">
                        <h3 className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Qué cambiaría, por camino</h3>
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                            {cargando || !e ? "Contando…" : sinMedir
                                ? `Últimos ${e.dias} días · todavía no hay eventos con el porqué guardado`
                                : <>Últimos {e.dias} días · {numero(e.conPorque)} de {numero(e.eventos)} eventos con el porqué guardado{e.desde ? <> · desde el {fecha(new Date(e.desde))}</> : null}{" "}
                                    <Pista titulo="Por qué no son todos" texto="El porqué se guarda desde que se instaló la regla única. Los eventos anteriores no lo tienen y no entran en la cuenta: conviene mirar una semana completa antes de prender." ancho={270}>
                                        <span className="cursor-help underline decoration-dotted underline-offset-2">¿por qué?</span>
                                    </Pista></>}
                        </span>
                    </div>
                    <div className="mt-2">
                        <Tabla<CambioDeRegla>
                            id="regla-unica-cambios" nombreArchivo="regla-unica-cambios"
                            filas={e?.cambios || []} clave={(c) => [c.camino, c.cambia, c.hoy, c.nueva, c.regla, c.eventoHoy, c.eventoNuevo].join("|")}
                            columnas={columnas} cargando={cargando}
                            vacio={{
                                icono: Scale,
                                titulo: e?.prendida ? "La regla única está prendida" : sinMedir ? "Todavía no hay nada medido" : "Ningún evento cambiaría",
                                ayuda: e?.prendida ? "Los eventos nuevos ya se deciden con ella; no hay diferencias que anotar."
                                    : sinMedir ? "En cuanto lleguen lecturas, cada evento guarda su porqué y acá aparece lo que la regla única haría distinto."
                                        : "En este período la regla única habría decidido lo mismo que hoy en todos los eventos medidos.",
                            }} />
                    </div>
                </>
            )}
        </div>
    );
}

export default function ReglaUnicaLpr() {
    const [estado, setEstado] = useState<EstadoReglaUnica | null>(null);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [pide, setPide] = useState<boolean | null>(null);
    const [guardando, setGuardando] = useState(false);
    const [vuelta, setVuelta] = useState(0);

    useEffect(() => {
        let vivo = true;
        estadoReglaUnica()
            .then((e) => { if (vivo) { setEstado(e); setError(null); } })
            .catch((e) => { if (vivo) setError(String(e?.message || e)); })
            .finally(() => { if (vivo) setCargando(false); });
        return () => { vivo = false; };
    }, [vuelta]);
    const reintentar = useCallback(() => { setCargando(true); setVuelta((v) => v + 1); }, []);

    const aplicar = async () => {
        if (pide == null) return { success: false, error: "Nada que aplicar." };
        setGuardando(true);
        const r = await prenderReglaUnica(pide).catch((e) => ({ ok: false, error: String(e?.message || e) }));
        setGuardando(false);
        return r.ok ? { success: true } : { success: false, error: r.error || "No se pudo guardar." };
    };

    const e = estado;
    return (
        <>
            <PanelReglaUnica estado={estado} cargando={cargando} error={error} alReintentar={reintentar} alCambiar={setPide} guardando={guardando} />
            <ConfirmarAccion
                open={pide != null} onOpenChange={(o) => { if (!o) setPide(null); }} id="regla-unica"
                title={pide ? "Prender la regla única de decisión" : "Apagar la regla única de decisión"}
                description={pide
                    ? `Desde ahora todas las lecturas de matrícula se deciden con la misma regla. Quedan PERMITIDOS, por cualquier cámara, el proveedor de un lote en su horario y el invitado con invitación vigente y la matrícula exacta. ${e?.servidorAbre && e.camarasQueAbren ? `En este servidor hay ${e.camarasQueAbren} cámara${e.camarasQueAbren === 1 ? "" : "s"} que abre${e.camarasQueAbren === 1 ? "" : "n"} la barrera: también les va a abrir a ellos. ` : "Ninguna barrera se abre distinto en este servidor. "}A las reglas de aviso la lectora les va a informar «permitido» para un residente y «desconocido» para una matrícula que no es de nadie (hoy informa «denegado» para todas)${e && e.reglasAviso.denegado ? `: hay ${e.reglasAviso.denegado} regla${e.reglasAviso.denegado === 1 ? "" : "s"} que escucha${e.reglasAviso.denegado === 1 ? "" : "n"} «denegado» y conviene revisarla${e.reglasAviso.denegado === 1 ? "" : "s"}` : ""}. Los eventos ya guardados no cambian, y se puede volver atrás apagándola.`
                    : "Las lecturas vuelven a decidirse como antes: cada camino con su regla. Los eventos ya guardados no cambian. Se sigue anotando qué haría la regla única."}
                etiquetaAccion={pide ? "Prender la regla" : "Apagar la regla"}
                onDelete={aplicar}
                onSuccess={() => { toast.success({ title: pide ? "Regla única prendida" : "Regla única apagada", description: "Vale para las lecturas que lleguen desde ahora (las cámaras lo toman en menos de medio minuto)." }); setPide(null); reintentar(); }}
            />
        </>
    );
}
