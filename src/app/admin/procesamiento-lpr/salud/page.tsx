"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, CalendarDays, Download, FileText, HeartPulse, Info, Moon, Scale, Sun, TriangleAlert } from "lucide-react";
import { sileo as toast } from "sileo";
import { saludLectura } from "@/app/actions/salud-lectura";
import type { CamaraSalud, SaludLectura } from "@/lib/salud-lectura-servidor";
import { ACUERDO_BIEN, ESTADO_DICE, FRANJA_DICE, SIN_LECTURA_AVISO, SIN_LECTURA_BIEN, mesAnterior, mesEnPalabras, quienSeEquivoca, type Franja, type ResumenSalud } from "@/lib/salud-lectura";
import { PestaniasLpr } from "@/components/lpr/PestaniasLpr";
import { Filtros } from "@/components/ui/filtros";
import { Tabla, type ColumnaTabla } from "@/components/ui/tabla";
import { Chip } from "@/components/ui/estados";
import { Pista } from "@/components/ui/pista";
import { Button } from "@/components/ui/button";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { Girando } from "@/components/brand/CargaOmni";
import { fechaCorta, hace } from "@/lib/fechas";
import { cn } from "@/lib/utils";

/**
 * Procesamiento LPR › Salud de lectura (30/11, Nico: «tasa de lectura, porcentaje corregido y sin
 * lectura, de día y de noche; aviso cuando una cámara se degrada; informe mensual para la
 * administración»).
 *
 * La tasa de lectura (Dispositivos › Tasa de lectura) dice cuánto LEE cada cámara. Esta pantalla
 * agrega lo que esa no puede ver:
 *   · si lo que lee está BIEN leído —cuánto coincide con OmniVision, que relee la misma foto—;
 *   · si la cámara está peor que lo habitual EN ELLA, que es lo que dispara el aviso;
 *   · cuánto se corrigió y cuánto completó OmniVision.
 *
 * Cada lectora se compara contra sí misma. Una que siempre dejó sin leer el 40 % está mal, pero no
 * «se degradó»: son dos cosas, y por eso van el estado por un lado y lo que cambió por el otro.
 *
 * Los números los cuenta el servidor una vez por hora y los guarda sumados por día: la pantalla
 * no recorre eventos.
 */
const n0 = (n: number) => n.toLocaleString("es-UY");
const p0 = (n: number | null) => (n == null ? "—" : `${Math.round(n)} %`);
const diaCorto = (dia: string) => fechaCorta(`${dia}T12:00:00.000Z`).replace(/\.$/, "");
/** El color de una barra dice su estado, con los mismos cortes que la columna Estado. */
const tonoDe = (sinLeer: number) => (sinLeer > SIN_LECTURA_AVISO ? "var(--mal)" : sinLeer > SIN_LECTURA_BIEN ? "var(--aviso)" : "var(--accion)");

/**
 * La tendencia en una celda: una línea de lo que quedó sin leer cada día. Sin ejes ni números —el
 * número está en la columna de al lado—; lo único que tiene que mostrar es si viene parejo, si
 * subió, o si tuvo un pico. El punto final marca dónde está hoy.
 */
function Chispa({ serie, alto = 28, ancho = 132 }: { serie: CamaraSalud["serie"]; alto?: number; ancho?: number }) {
    const [i, setI] = useState<number | null>(null);
    const vals = serie.map((s) => s.sinLecturaPct);
    const con = vals.filter((v): v is number => v != null);
    if (con.length < 2) return <span className="text-[11.5px] text-muted-foreground">Pocos días</span>;
    const tope = Math.max(20, ...con), paso = ancho / Math.max(1, serie.length - 1);
    const y = (v: number) => alto - 2 - (v / tope) * (alto - 4);
    // Un tramo por cada racha de días con dato: un día sin muestra corta la línea en vez de inventarla.
    const tramos: string[] = []; let actual = "";
    vals.forEach((v, k) => { if (v == null) { if (actual) tramos.push(actual); actual = ""; } else actual += `${actual ? "L" : "M"}${(k * paso).toFixed(1)},${y(v).toFixed(1)}`; });
    if (actual) tramos.push(actual);
    const ultimo = vals.length - 1 - [...vals].reverse().findIndex((v) => v != null);
    const s = i != null ? serie[i] : null;
    return (
        <div className="leading-none">
            <svg width={ancho} height={alto} className="block overflow-visible" role="img" aria-label={`Lo que quedó sin leer cada día: último ${p0(vals[ultimo])}`}
                onMouseLeave={() => setI(null)}
                onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setI(Math.max(0, Math.min(serie.length - 1, Math.round((e.clientX - r.left) / paso)))); }}>
                {tramos.map((d, k) => <path key={k} d={d} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" className="text-foreground/60" />)}
                <circle cx={ultimo * paso} cy={y(vals[ultimo]!)} r={2.6} fill={tonoDe(vals[ultimo]!)} stroke="var(--card)" strokeWidth={1.2} />
                {s && s.sinLecturaPct != null && <><line x1={i! * paso} x2={i! * paso} y1={0} y2={alto} stroke="currentColor" strokeWidth={1} className="text-border" /><circle cx={i! * paso} cy={y(s.sinLecturaPct)} r={2.6} fill="var(--foreground)" /></>}
            </svg>
            <div className="mt-1 h-[12px] text-[10.5px] tabular-nums text-muted-foreground whitespace-nowrap">{s ? `${diaCorto(s.dia)} · ${s.sinLecturaPct == null ? "pocos vehículos" : `${p0(s.sinLecturaPct)} sin leer`}` : ""}</div>
        </div>
    );
}

/** Día por día, en grande, para la ficha: una barra por día con su color de estado. */
function BarrasDia({ serie }: { serie: CamaraSalud["serie"] }) {
    const [i, setI] = useState<number | null>(null);
    const con = serie.map((s) => s.sinLecturaPct).filter((v): v is number => v != null);
    const tope = Math.max(20, Math.ceil(Math.max(0, ...con) / 10) * 10);
    const s = i != null ? serie[i] : null;
    return (
        <div>
            <div className="relative h-[120px] border-b border-border" onMouseLeave={() => setI(null)}>
                {[0.5, 1].map((k) => <div key={k} className="absolute inset-x-0 border-t border-dashed border-border/70" style={{ bottom: `${k * 100}%` }}><span className="absolute -top-[7px] right-0 bg-card pl-1 text-[10px] tabular-nums text-muted-foreground">{Math.round(tope * k)} %</span></div>)}
                <div className="absolute inset-0 flex items-end gap-[2px] pr-9">
                    {serie.map((d, k) => (
                        <div key={d.dia} className="relative h-full flex-1 min-w-0" onMouseEnter={() => setI(k)}>
                            {d.sinLecturaPct != null && <div className="absolute inset-x-0 bottom-0 rounded-t-[3px] transition-opacity" style={{ height: `${Math.max(1.5, (Math.min(tope, d.sinLecturaPct) / tope) * 100)}%`, background: tonoDe(d.sinLecturaPct), opacity: i == null || i === k ? 1 : 0.4 }} />}
                        </div>
                    ))}
                </div>
            </div>
            <div className="mt-1 flex justify-between pr-9 text-[10.5px] tabular-nums text-muted-foreground"><span>{serie.length ? diaCorto(serie[0].dia) : ""}</span><span>{serie.length ? diaCorto(serie[serie.length - 1].dia) : ""}</span></div>
            <p className="mt-1.5 h-[16px] text-[12px] tabular-nums">
                {s ? <><b>{diaCorto(s.dia)}</b> · {s.sinLecturaPct == null ? `${n0(s.capturas)} vehículos: muy pocos para juzgar el día` : <>{p0(s.sinLecturaPct)} sin leer de {n0(s.capturas)} vehículos{s.acuerdoPct != null ? ` · coincide en ${p0(s.acuerdoPct)}` : ""}</>}</> : <span className="text-muted-foreground">Pasá el mouse por una barra para ver ese día.</span>}
            </p>
        </div>
    );
}

/** Un dato de la ficha con su explicación al lado: el número solo no dice sobre qué se calculó. */
function Dato({ rotulo, valor, sobre, ayuda, tono }: { rotulo: string; valor: string; sobre?: string; ayuda: string; tono?: string }) {
    return (
        <div className="rounded-[10px] border border-border px-3 py-2.5">
            <Pista titulo={rotulo} texto={ayuda} ancho={270}><p className="inline-block cursor-help text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground underline decoration-dotted underline-offset-2">{rotulo}</p></Pista>
            <p className={cn("mt-1 text-[20px] font-bold leading-none tabular-nums", tono)}>{valor}</p>
            {sobre && <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">{sobre}</p>}
        </div>
    );
}

function FilaFranja({ franja, r, base, baseAcuerdo }: { franja: Franja; r: ResumenSalud; base: number | null; baseAcuerdo: number | null }) {
    const I = franja === "dia" ? Sun : Moon;
    return (
        <tr className="border-t border-border">
            <td className="py-2 pr-3"><span className="inline-flex items-center gap-1.5 font-semibold"><I size={13} className="text-muted-foreground" />{FRANJA_DICE[franja]}</span><span className="block text-[11px] text-muted-foreground">{franja === "dia" ? "de 7 a 19" : "de 19 a 7"}</span></td>
            <td className="py-2 pr-3 text-right tabular-nums">{n0(r.capturas)}</td>
            <td className="py-2 pr-3 text-right tabular-nums"><b>{p0(r.sinLecturaPct)}</b><span className="block text-[11px] text-muted-foreground">{base == null ? "sin base todavía" : `lo habitual: ${p0(base)}`}</span></td>
            <td className="py-2 text-right tabular-nums"><b>{p0(r.acuerdoPct)}</b><span className="block text-[11px] text-muted-foreground">{r.acuerdoPct == null ? "pocas relecturas" : baseAcuerdo == null ? `sobre ${n0(r.comparadas)}` : `lo habitual: ${p0(100 - baseAcuerdo)}`}</span></td>
        </tr>
    );
}

/** La ficha de una lectora: cómo está, contra qué se la compara y qué significa cada número. */
function FichaSalud({ c, dias, alCerrar }: { c: CamaraSalud | null; dias: number; alCerrar: () => void }) {
    const baseDe = (f: Franja, m: "sin-lectura" | "desacuerdo") => c?.bases.find((b) => b.franja === f && b.metrica === m)?.base ?? null;
    const quien = c ? quienSeEquivoca(c.total) : null;
    const e = c ? ESTADO_DICE[c.estado] : null;
    return (
        <Cajon open={!!c} onOpenChange={(o) => { if (!o) alCerrar(); }}>
            {c && e && (
                <CajonContenido ancho="medio" titulo={c.nombre} descripcion={`Cómo leyó en los últimos ${dias} días, comparada contra sí misma.`}>
                    <CajonSeccion titulo="Cómo está" icono={Activity} ayuda="El estado sale de lo peor de dos cosas: cuánto deja sin leer y cuánto coincide con OmniVision.">
                        <div className={cn("rounded-[10px] px-3.5 py-3", e.tono === "bien" ? "chip-bien" : e.tono === "mal" ? "chip-mal" : e.tono === "aviso" ? "chip-aviso" : "bg-muted")}>
                            <p className="text-[13.5px] font-bold">{e.rotulo}</p>
                            <p className="mt-0.5 text-[12.5px] leading-snug">{c.porque}</p>
                        </div>
                        {c.degradaciones.map((d, k) => (
                            <div key={k} className="mt-2 flex items-start gap-2 rounded-[10px] border border-border px-3.5 py-3">
                                <TriangleAlert size={15} className={cn("mt-[1px] shrink-0", d.como === "golpe" ? "tono-mal" : "tono-aviso")} />
                                <div className="min-w-0"><p className="text-[12.5px] font-bold">{d.como === "golpe" ? "Cayó de golpe" : "Lee peor que lo habitual"}</p><p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{d.frase}</p></div>
                            </div>
                        ))}
                        {!c.degradaciones.length && c.estado !== "sin-datos" && <p className="mt-2 text-[12px] text-muted-foreground">No está peor que lo habitual en ella: no hay ningún aviso abierto.</p>}
                    </CajonSeccion>

                    <CajonSeccion titulo="Los números" icono={HeartPulse}>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            <Dato rotulo="Vehículos" valor={n0(c.total.capturas)} sobre={c.total.dobles ? `${n0(c.total.dobles)} avisos dobles no se cuentan` : undefined}
                                ayuda="Cada aviso de la lectora con un vehículo delante. Cuando la cámara avisa dos veces del mismo vehículo —una sin matrícula y otra leída, a un segundo— cuenta una sola vez: eso es un aviso doble." />
                            <Dato rotulo="Sin leer" valor={p0(c.total.sinLecturaPct)} sobre={`${n0(c.total.sinLectura)} vehículos`} tono={(c.total.sinLecturaPct ?? 0) > SIN_LECTURA_AVISO ? "tono-mal" : (c.total.sinLecturaPct ?? 0) > SIN_LECTURA_BIEN ? "tono-aviso" : undefined}
                                ayuda={`La cámara vio el vehículo y no leyó la matrícula. Hasta ${SIN_LECTURA_BIEN} % es normal; arriba de ${SIN_LECTURA_AVISO} % hay que revisarla. Si después la completó OmniVision, para la cámara sigue contando como no leída.`} />
                            <Dato rotulo="Completó OmniVision" valor={n0(c.total.completadas)} sobre={c.total.sinLectura ? `${p0(c.total.completadasPct)} de las que no leyó` : undefined}
                                ayuda="De las que la cámara no leyó, las que OmniVision leyó mirando la foto. Si son muchas, la matrícula se veía: el problema es el lector de la cámara, no la imagen." />
                            <Dato rotulo="Coincide con OmniVision" valor={p0(c.total.acuerdoPct)} sobre={c.total.comparadas ? `sobre ${n0(c.total.comparadas)} relecturas seguras` : "sin relecturas en el período"} tono={c.total.acuerdoPct != null && c.total.acuerdoPct < ACUERDO_BIEN ? (c.estado === "mal" ? "tono-mal" : "tono-aviso") : undefined}
                                ayuda={`OmniVision relee por su cuenta la foto de cada matrícula que la cámara leyó. Acá, en cuántas leyeron lo mismo, contando sólo las relecturas en las que OmniVision está segura. Una cámara sana coincide en ${ACUERDO_BIEN} % o más. Las relecturas se guardan siete días; el número de cada día queda guardado.`} />
                            <Dato rotulo="Corregidas" valor={n0(c.total.corregidas)} sobre={c.total.corregidas ? `${n0(c.total.corregidasOmni)} sola · ${n0(c.total.corregidasMano)} a mano` : undefined}
                                ayuda="Matrículas que la cámara leyó mal y se corrigieron: solas, cuando OmniVision leyó una matrícula conocida en la misma foto, o a mano desde el monitor. La lectura original queda guardada en el evento." />
                            <Dato rotulo="Confianza media" valor={c.total.confianza == null ? "—" : `${c.total.confianza} %`}
                                ayuda="La confianza que la propia cámara le da a lo que lee. Sirve para comparar una cámara consigo misma en el tiempo; no dice si leyó bien —para eso está la coincidencia con OmniVision—." />
                        </div>
                    </CajonSeccion>

                    <CajonSeccion titulo="De día y de noche" icono={Sun} ayuda="Cada franja se compara contra lo habitual de esta cámara en esa franja: la mediana de las dos semanas anteriores.">
                        <table className="w-full text-[12.5px]">
                            <thead><tr className="text-left text-[11px] text-muted-foreground"><th className="pb-1.5 font-normal" /><th className="pb-1.5 text-right font-normal">Vehículos</th><th className="pb-1.5 text-right font-normal">Sin leer</th><th className="pb-1.5 text-right font-normal">Coincide</th></tr></thead>
                            <tbody>
                                <FilaFranja franja="dia" r={c.dia} base={baseDe("dia", "sin-lectura")} baseAcuerdo={baseDe("dia", "desacuerdo")} />
                                <FilaFranja franja="noche" r={c.noche} base={baseDe("noche", "sin-lectura")} baseAcuerdo={baseDe("noche", "desacuerdo")} />
                            </tbody>
                        </table>
                        {c.dia.sinLecturaPct != null && c.noche.sinLecturaPct != null && c.noche.sinLecturaPct - c.dia.sinLecturaPct >= 15 && <p className="mt-2 text-[12px] tono-aviso">De noche deja sin leer {Math.round(c.noche.sinLecturaPct - c.dia.sinLecturaPct)} puntos más que de día: suele ser el infrarrojo o la obturación.</p>}
                    </CajonSeccion>

                    <CajonSeccion titulo="Día por día" icono={CalendarDays} ayuda="Qué parte de los vehículos quedó sin leer cada día. Un día sin barra tuvo muy pocos vehículos para juzgarlo.">
                        <BarrasDia serie={c.serie} />
                    </CajonSeccion>

                    {c.total.comparadas - c.total.acuerdo > 0 && (
                        <CajonSeccion titulo="Cuando no coinciden" icono={Scale} ayuda="Que la cámara y OmniVision lean distinto no dice cuál se equivocó. Se sabe cuando sólo una de las dos lecturas es una matrícula conocida: del padrón, o leída cinco veces en noventa días.">
                            <div className="grid grid-cols-3 gap-2">
                                <Dato rotulo="No coincidieron" valor={n0(c.total.comparadas - c.total.acuerdo)} ayuda="Fotos donde la cámara leyó una matrícula y OmniVision, segura, leyó otra." />
                                <Dato rotulo="Se equivocó la cámara" valor={n0(c.total.fallaCamara)} ayuda="La de OmniVision es una matrícula conocida y la de la cámara no." />
                                <Dato rotulo="Se equivocó OmniVision" valor={n0(c.total.fallaOmni)} ayuda="La de la cámara es una matrícula conocida y la de OmniVision no." />
                            </div>
                            <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">{quien || "Todavía son pocos los casos en los que se pudo saber quién tenía razón."} En el resto, las dos eran conocidas o ninguna lo era.</p>
                        </CajonSeccion>
                    )}
                </CajonContenido>
            )}
        </Cajon>
    );
}

/** Elegir el mes y bajar el informe para la administración. */
function InformeMensual({ abierto, alCerrar }: { abierto: boolean; alCerrar: () => void }) {
    const este = new Date().toLocaleDateString("en-CA", { timeZone: "America/Montevideo" }).slice(0, 7);
    const meses = useMemo(() => { const out = [este]; for (let i = 0; i < 5; i++) out.push(mesAnterior(out[out.length - 1])); return out; }, [este]);
    const [mes, setMes] = useState(mesAnterior(este));
    const [bajando, setBajando] = useState(false);
    const bajar = async () => {
        setBajando(true);
        try {
            const r = await fetch(`/api/lpr/salud/informe?mes=${mes}`, { cache: "no-store" });
            if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `El servidor respondió ${r.status}`); }
            const a = document.createElement("a");
            a.href = URL.createObjectURL(await r.blob()); a.download = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "")?.[1] || `lectura-de-matriculas-${mes}.pdf`;
            document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
            toast.success({ title: "Informe descargado" }); alCerrar();
        } catch (e) { toast.error({ title: "No se pudo armar el informe", description: e instanceof Error ? e.message : "No hubo respuesta del servidor." }); }
        finally { setBajando(false); }
    };
    return (
        <Cajon open={abierto} onOpenChange={(o) => { if (!o && !bajando) alCerrar(); }}>
            <CajonContenido ancho="angosto" titulo="Informe mensual de lectura" descripcion="Un PDF para la administración: cómo leyeron las lectoras en el mes, cuál hay que mandar a revisar y cómo fue contra el mes anterior."
                pie={<div className="flex w-full items-center gap-3"><span className="flex-1 min-w-0 truncate text-[12px] text-muted-foreground">{bajando ? "Armando el PDF…" : mesEnPalabras(mes).replace(/^./, (x) => x.toUpperCase())}</span><Button variant="ghost" onClick={alCerrar} disabled={bajando}>Cancelar</Button><Button onClick={bajar} disabled={bajando}>{bajando ? <Girando className="animate-spin" /> : <Download />} Descargar</Button></div>}>
                <CajonSeccion titulo="Mes" icono={CalendarDays} ayuda="El mes en curso sale hasta hoy. Los meses anteriores al primer día en que se empezó a contar pueden salir sin la coincidencia con OmniVision.">
                    <div className="grid grid-cols-2 gap-2">
                        {meses.map((m) => (
                            <button key={m} type="button" onClick={() => setMes(m)} aria-pressed={mes === m}
                                className={cn("rounded-[10px] border px-3 py-2.5 text-left transition-colors", mes === m ? "border-[var(--accion)] bg-[color-mix(in_oklab,var(--accion)_7%,transparent)]" : "border-border hover:bg-accent/50")}>
                                <span className="block text-[13px] font-bold capitalize">{mesEnPalabras(m).split(" de ")[0]}</span>
                                <span className="block text-[11.5px] text-muted-foreground tabular-nums">{m.slice(0, 4)}{m === este ? " · en curso" : ""}</span>
                            </button>
                        ))}
                    </div>
                </CajonSeccion>
                <CajonSeccion titulo="Qué trae" icono={FileText}>
                    <ul className="space-y-1.5 text-[12.5px] leading-snug text-muted-foreground">
                        <li><b className="text-foreground">El mes en pocas palabras</b>: cuántos vehículos pasaron y de cuántos se leyó la matrícula, contra el mes anterior.</li>
                        <li><b className="text-foreground">Cada lectora</b>: su estado, lo que deja sin leer de día y de noche, y cuánto coincide con OmniVision.</li>
                        <li><b className="text-foreground">Qué conviene hacer</b> con las que no están bien, y los avisos de lectura que hubo en el mes.</li>
                        <li><b className="text-foreground">Día por día</b>, y al final cómo se mide cada número.</li>
                    </ul>
                </CajonSeccion>
            </CajonContenido>
        </Cajon>
    );
}

const PERIODOS = [{ valor: "7", rotulo: "7 días" }, { valor: "30", rotulo: "30 días" }, { valor: "90", rotulo: "90 días" }];

export default function SaludDeLectura() {
    const [dias, setDias] = useState("30");
    const [ficha, setFicha] = useState<string | null>(null);
    const [informe, setInforme] = useState(false);
    // Lo último que contestó el servidor, con el período que se le había pedido: «cargando» sale de
    // comparar los dos, sin tocar el estado adentro del efecto.
    const [r, setR] = useState<{ dias: string; d: SaludLectura | null; error: string | null } | null>(null);
    const [vuelta, setVuelta] = useState(0);
    useEffect(() => {
        let vivo = true;
        saludLectura(Number(dias))
            .then((d) => { if (vivo) setR({ dias, d, error: null }); })
            .catch((e) => { if (vivo) setR({ dias, d: null, error: e instanceof Error ? e.message : "No se pudo traer la salud de lectura." }); });
        return () => { vivo = false; };
    }, [dias, vuelta]);
    const traer = useCallback(() => { setR(null); setVuelta((v) => v + 1); }, []);
    const d = r?.d ?? null, error = r?.error ?? null, cargando = !r || r.dias !== dias;

    const camaras = d?.camaras || [];
    const degradadas = camaras.filter((c) => c.degradaciones.length);
    const columnas = useMemo<ColumnaTabla<CamaraSalud>[]>(() => [
        {
            clave: "nombre", titulo: "Lectora", ancho: 210, ordenable: true, valor: (c) => c.nombre,
            celda: (c) => <div className="leading-tight"><span className="block font-semibold">{c.nombre}</span>{c.degradaciones.length > 0 && <div className={cn("mt-0.5 flex items-center gap-1 text-[11px] font-semibold", c.degradaciones.some((x) => x.como === "golpe") ? "tono-mal" : "tono-aviso")}><TriangleAlert size={11} strokeWidth={2.4} />{c.degradaciones.some((x) => x.como === "golpe") ? "Cayó de golpe" : "Peor que lo habitual"}</div>}</div>,
        },
        {
            clave: "estado", titulo: "Estado", ancho: 140, ordenable: true, valor: (c) => ESTADO_DICE[c.estado].rotulo,
            tituloAyuda: "Cómo está la lectora", ayuda: `Lee bien: deja sin leer hasta ${SIN_LECTURA_BIEN} % y coincide con OmniVision en ${ACUERDO_BIEN} % o más. Para revisar: deja sin leer más de ${SIN_LECTURA_AVISO} %, o coincide en menos de 88 %. Para mirar: lo del medio.`,
            celda: (c) => { const e = ESTADO_DICE[c.estado]; return <Pista titulo={e.rotulo} texto={c.porque} ancho={280}><span className="cursor-help"><Chip tono={e.tono}>{e.rotulo}</Chip></span></Pista>; },
        },
        {
            clave: "capturas", titulo: "Vehículos", ancho: 110, ordenable: true, alinear: "der", valor: (c) => c.total.capturas,
            celda: (c) => <span className="tabular-nums">{n0(c.total.capturas)}</span>,
        },
        {
            clave: "sin", titulo: "Sin leer", ancho: 150, ordenable: true, valor: (c) => c.total.sinLecturaPct ?? -1,
            tituloAyuda: "Lo que la cámara no leyó", ayuda: "De los vehículos que avisó, en cuántos no leyó la matrícula. Debajo, de día (7 a 19) y de noche (19 a 7): una diferencia grande suele ser el infrarrojo.",
            celda: (c) => <div className="leading-tight tabular-nums"><b className={cn("text-[14px]", (c.total.sinLecturaPct ?? 0) > SIN_LECTURA_AVISO ? "tono-mal" : (c.total.sinLecturaPct ?? 0) > SIN_LECTURA_BIEN ? "tono-aviso" : undefined)}>{p0(c.total.sinLecturaPct)}</b><div className="text-[11px] text-muted-foreground">día {p0(c.dia.sinLecturaPct)} · noche {p0(c.noche.sinLecturaPct)}</div></div>,
        },
        {
            clave: "tendencia", titulo: "Día por día", ancho: 160, auxiliar: true,
            tituloAyuda: "Lo que quedó sin leer cada día", ayuda: "Una línea pareja es una cámara estable. Una suba que se sostiene es lo que dispara el aviso. Pasá el mouse para ver un día.",
            celda: (c) => <Chispa serie={c.serie} />,
        },
        {
            clave: "acuerdo", titulo: "Coincide con OmniVision", ancho: 190, ordenable: true, valor: (c) => c.total.acuerdoPct ?? -1,
            tituloAyuda: "Si lo que lee está bien leído", ayuda: "OmniVision relee por su cuenta la foto de cada matrícula que la cámara leyó. Acá, en cuántas leyeron lo mismo. Es el único número que ve a una cámara que lee todo, pero lee mal.",
            celda: (c) => <div className="leading-tight tabular-nums"><b className={cn("text-[14px]", c.total.acuerdoPct != null && c.total.acuerdoPct < 88 ? "tono-mal" : c.total.acuerdoPct != null && c.total.acuerdoPct < ACUERDO_BIEN ? "tono-aviso" : undefined)}>{p0(c.total.acuerdoPct)}</b><div className="text-[11px] text-muted-foreground">{c.total.comparadas ? `sobre ${n0(c.total.comparadas)} relecturas` : "sin relecturas"}</div></div>,
        },
        {
            clave: "completadas", titulo: "Completó OmniVision", ancho: 170, ordenable: true, valor: (c) => c.total.completadas,
            tituloAyuda: "Las que la cámara no leyó y OmniVision sí", ayuda: "OmniVision las leyó mirando la foto. Muchas completadas quiere decir que la matrícula se veía: el problema es el lector de la cámara.",
            celda: (c) => <div className="leading-tight tabular-nums"><span>{n0(c.total.completadas)}</span>{c.total.completadas > 0 && <div className="text-[11px] text-muted-foreground">{p0(c.total.completadasPct)} de las no leídas</div>}</div>,
        },
        {
            clave: "corregidas", titulo: "Corregidas", ancho: 130, ordenable: true, valor: (c) => c.total.corregidas,
            tituloAyuda: "Mal leídas que se corrigieron", ayuda: "Solas (OmniVision leyó una matrícula conocida en la misma foto) o a mano desde el monitor. La lectura original queda guardada.",
            celda: (c) => <div className="leading-tight tabular-nums"><span>{n0(c.total.corregidas)}</span>{c.total.corregidas > 0 && <div className="text-[11px] text-muted-foreground">{n0(c.total.corregidasOmni)} sola · {n0(c.total.corregidasMano)} a mano</div>}</div>,
        },
    ], []);

    const abierta = camaras.find((c) => c.deviceId === ficha) || null;
    return (
        <div className="p-6 lg:p-8 space-y-4 max-w-[1500px] mx-auto">
            <div className="flex items-center gap-3 flex-wrap">
                <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-foreground text-background shrink-0"><HeartPulse size={18} strokeWidth={2.3} /></span>
                <div className="min-w-0 flex-1">
                    <h1 className="text-[17px] font-bold leading-tight">Salud de lectura</h1>
                    <p className="text-[12px] text-muted-foreground leading-snug">Cómo lee cada lectora, de día y de noche, y si lo que lee está bien leído. Cada una se compara <b className="text-foreground">contra sí misma</b>: cuando lee peor que lo habitual en ella, se abre un aviso.</p>
                </div>
                <PestaniasLpr actual="salud" />
            </div>

            {degradadas.length > 0 && (
                <div className="space-y-2">
                    {degradadas.flatMap((c) => c.degradaciones.map((x, k) => (
                        <button key={`${c.deviceId}-${k}`} type="button" onClick={() => setFicha(c.deviceId)} className={cn("flex w-full items-start gap-2.5 rounded-[10px] px-4 py-3 text-left", x.como === "golpe" ? "chip-mal" : "chip-aviso")}>
                            <TriangleAlert size={16} className="mt-[1px] shrink-0" />
                            <span className="min-w-0 text-[12.5px] leading-snug"><b>{c.nombre}</b> · {x.frase}</span>
                        </button>
                    )))}
                </div>
            )}

            <Tabla<CamaraSalud> id="salud-lectura" nombreArchivo="salud-de-lectura" filas={camaras} clave={(c) => c.deviceId} columnas={columnas}
                cargando={cargando && !d} error={!d ? error : null} alReintentar={traer} filasFantasma={3} seleccionCeldas={false}
                alClickFila={(c) => setFicha(c.deviceId)}
                barra={
                    <Filtros grupos={[{ clave: "dias", titulo: "Período", valor: dias, alElegir: setDias, opciones: PERIODOS }]}
                        acciones={<Button variant="outline" onClick={() => setInforme(true)}><FileText /> Informe mensual</Button>} />
                }
                vacio={{ icono: Info, titulo: "No hay lectoras de matrículas", ayuda: "Esta pantalla mide las cámaras LPR con lector propio. Las interiores que lee OmniVision se miden en Dispositivos › Tasa de lectura." }}
                pie={<span className="tabular-nums">{camaras.length} {camaras.length === 1 ? "lectora" : "lectoras"}{d?.calculadoAt ? ` · contado ${hace(d.calculadoAt)}` : ""} · se vuelve a contar cada hora</span>} />

            <FichaSalud c={abierta} dias={d?.dias || Number(dias)} alCerrar={() => setFicha(null)} />
            <InformeMensual abierto={informe} alCerrar={() => setInforme(false)} />
        </div>
    );
}
