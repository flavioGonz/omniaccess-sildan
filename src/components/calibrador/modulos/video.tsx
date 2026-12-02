"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { sileo as toast } from "sileo";
import { Film, MonitorPlay, LayoutGrid, Lightbulb, RefreshCw, AlertTriangle, Lock } from "lucide-react";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { cn } from "@/lib/utils";
import { BotonPanel, Pildoras, Seccion, Selector, type Modulo } from "@/components/calibrador/piezas";
import { bitratesPara, consejos, diferencia, megapixeles, nombreCodec, resumenFlujo, type Flujo, type FlujoId, type Opciones } from "@/lib/flujo-video";
import type { FlujoLeido } from "@/lib/flujo-video-camara";

/**
 * Módulo «Video» del calibrador único (2/12). Nico: «el calibrador debe tener también una pestaña
 * nueva para calibrar el video: flujo, códec, bitrate, resolución, tanto para el main como para el
 * sub, pero todo desde OmniAccess».
 *
 * Es lo que se venía a hacer a la web de la cámara: el flujo principal (el que se graba, el que lee
 * OmniVision, el de la cámara abierta) y el secundario (grillas, pared, celular), cada uno con su
 * códec, resolución, cuadros por segundo, bitrate, cuadro clave y códec inteligente.
 *
 * Tres reglas:
 *  · Sólo se ofrece lo que la cámara dijo que acepta (sus «capabilities»). Sin eso se muestra lo que
 *    hay y no se deja cambiar a ciegas.
 *  · Nada se escribe hasta «Guardar en la cámara». Lo que difiere de la cámara se marca en ámbar.
 *  · Después de escribir se vuelve a leer: la cámara a veces acepta y deja otro valor. Lo que no
 *    quedó, se dice.
 * Las reglas del XML están en lib/flujo-video (con sus pruebas); acá sólo va la pantalla.
 */
type Estado = Record<FlujoId, Flujo | null>;
const ICONO: Record<FlujoId, typeof Film> = { principal: MonitorPlay, secundario: LayoutGrid };
const PARA_QUE: Record<FlujoId, string> = {
    principal: "El de alta calidad: es el que se graba, el que lee OmniVision y el que se ve al abrir la cámara.",
    secundario: "El liviano: el de las grillas, la pared de video y el celular. Tiene que poder abrirse de a muchos a la vez.",
};
const SEGUNDOS_CLAVE = [1, 2, 4];

function ControlesFlujo({ id, leido, valor, cambiar, bloqueado }: { id: FlujoId; leido: FlujoLeido; valor: Flujo; cambiar: (c: Partial<Flujo>) => void; bloqueado: boolean }) {
    const camara = leido.actual!, op: Opciones | null = leido.opciones;
    const off = bloqueado || !op;
    const res = op?.resoluciones.length ? op.resoluciones : (valor.ancho && valor.alto ? [{ ancho: valor.ancho, alto: valor.alto }] : []);
    const fps = op?.fps.length ? op.fps : (valor.fps != null ? [valor.fps] : []);
    const variable = /^vbr$/i.test(valor.modo || "");
    // El cuadro clave se elige en segundos, que es lo que se nota al abrir el vivo; la cámara lo guarda en cuadros.
    const claves = useMemo(() => {
        const f = valor.fps || 25;
        const base = SEGUNDOS_CLAVE.map((s) => Math.round(f * s)).filter((g) => !op?.gop || (g >= op.gop.min && g <= op.gop.max));
        return [...new Set([...base, ...(valor.gop ? [valor.gop] : [])])].sort((a, b) => a - b).map((g) => ({ v: g, t: `${Math.round((g / f) * 10) / 10} s · GOP ${g}` }));
    }, [valor.fps, valor.gop, op]);
    return (
        <div className="space-y-3">
            <p className="text-[11.5px] leading-snug text-foreground/45">En la cámara: <b className="font-semibold text-foreground/75">{resumenFlujo(camara)}</b></p>
            {!op && <p className="flex items-start gap-1.5 rounded-[8px] bg-amber-500/10 px-2.5 py-2 text-[11.5px] leading-snug text-amber-700 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" />La cámara no dijo qué valores acepta en este flujo: se muestra lo que tiene, sin cambiarlo desde acá. «Volver a leer» lo intenta de nuevo.</p>}
            <div>
                <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-foreground/80">Códec{valor.codec !== camara.codec && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-amber-400" title="Distinto de lo que tiene la cámara" />}</span>
                <Pildoras valor={valor.codec} deshabilitado={off} cambiar={(v) => cambiar({ codec: v })}
                    opciones={(op?.codecs.length ? op.codecs : valor.codec ? [valor.codec] : []).map((c) => ({ v: c, t: nombreCodec(c), ayuda: /265/.test(c) ? "Ocupa cerca de la mitad que H.264 a igual calidad. No todos los navegadores lo reproducen." : /264/.test(c) ? "Se ve en todos los navegadores sin convertir." : "Cuadro por cuadro: pesa muchísimo. Sólo para equipos que no reproducen otra cosa." }))} />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
                <Selector etiqueta="Resolución" valor={valor.ancho && valor.alto ? `${valor.ancho}x${valor.alto}` : null} deshabilitado={off} cambiado={valor.ancho !== camara.ancho || valor.alto !== camara.alto}
                    ayuda={id === "principal" ? "Más resolución es más detalle para leer una chapa lejos, y más disco y más red." : "Para una baldosa de la pared alcanza con 640×360. 1280×720 si se mira en grande."}
                    opciones={res.map((r) => ({ v: `${r.ancho}x${r.alto}`, t: `${r.ancho}×${r.alto} · ${megapixeles(r.ancho, r.alto)}` }))}
                    cambiar={(v) => { const [a, b] = String(v).split("x").map(Number); cambiar({ ancho: a, alto: b }); }} />
                <Selector etiqueta="Cuadros por segundo" valor={valor.fps} deshabilitado={off} cambiado={valor.fps !== camara.fps}
                    ayuda="Cuántas imágenes por segundo. Para un auto que pasa, 15 a 25. Menos cuadros es menos bitrate con la misma nitidez por cuadro."
                    opciones={fps.map((f) => ({ v: f, t: `${f} c/s` }))} cambiar={(v) => cambiar({ fps: Number(v) })} />
            </div>
            <div>
                <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-foreground/80">Bitrate{valor.modo !== camara.modo && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-amber-400" title="Distinto de lo que tiene la cámara" />}</span>
                <Pildoras valor={valor.modo} deshabilitado={off} cambiar={(v) => cambiar({ modo: v })}
                    opciones={(op?.modos.length ? op.modos : valor.modo ? [valor.modo] : []).map((m) => ({ v: m, t: /^vbr$/i.test(m) ? "Variable" : /^cbr$/i.test(m) ? "Constante" : m, ayuda: /^vbr$/i.test(m) ? "Gasta según lo que pasa en la escena, hasta un tope. Lo usual." : "Gasta siempre lo mismo: previsible para un enlace justo, desperdicia con la escena quieta." }))} />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
                <Selector etiqueta={variable ? "Tope" : "Bitrate fijo"} valor={valor.kbps} deshabilitado={off} cambiado={valor.kbps !== camara.kbps}
                    ayuda="En kilobits por segundo. Es lo que ocupa en la red y en el disco: 4096 kbps son unos 44 GB por día si lo usa entero."
                    opciones={bitratesPara(op, valor.kbps).map((k) => ({ v: k, t: `${k.toLocaleString("es-UY")} kbps` }))} cambiar={(v) => cambiar({ kbps: Number(v) })} />
                <Selector etiqueta="Cuadro clave" valor={valor.gop} deshabilitado={off} cambiado={valor.gop !== camara.gop}
                    ayuda="Cada cuánto va un cuadro completo, del que dependen los siguientes (el GOP, en cuadros). El vivo no arranca hasta que llega uno: cada 1 o 2 segundos abre enseguida."
                    opciones={claves} cambiar={(v) => cambiar({ gop: Number(v) })} />
            </div>
            {camara.smart != null && (
                <div>
                    <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-foreground/80" title="H.264+ / H.265+. Ahorra disco estirando el tiempo entre cuadros clave según la escena.">
                        Códec inteligente ({nombreCodec(valor.codec)}+){valor.smart !== camara.smart && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-amber-400" title="Distinto de lo que tiene la cámara" />}
                    </span>
                    <Pildoras valor={valor.smart ? "si" : "no"} deshabilitado={bloqueado} cambiar={(v) => cambiar({ smart: v === "si" })}
                        opciones={[{ v: "no", t: "Apagado", ayuda: "Cuadros clave a intervalo fijo: el vivo arranca enseguida y el seguimiento recibe cuadros completos." }, { v: "si", t: "Prendido", ayuda: "Ahorra disco. El vivo tarda más en arrancar y quien entra a mitad de camino puede recibir cuadros incompletos." }]} />
                    <p className="mt-1.5 text-[11px] leading-snug text-foreground/45">Algunas cámaras se reinician al prenderlo o apagarlo.</p>
                </div>
            )}
        </div>
    );
}

export function useVideo(deviceId: string, activo: boolean, leeMatriculas: boolean, alRefrescar: () => void, /** El rol puede cambiar equipos; si no, se ve y no se escribe (el cartel lo pone el calibrador). */ puedeEditar = true): Modulo {
    const [leidos, setLeidos] = useState<FlujoLeido[] | null>(null);
    const [valores, setValores] = useState<Estado>({ principal: null, secundario: null });
    const [error, setError] = useState<string | null>(null);
    const [soloLectura, setSoloLectura] = useState(false);
    const [cargando, setCargando] = useState(false);
    const [guardando, setGuardando] = useState(false);

    const leer = useCallback(async () => {
        setCargando(true); setError(null);
        try {
            const j = await fetch(`/api/devices/flujo-video?deviceId=${deviceId}`, { cache: "no-store" }).then((r) => r.json());
            if (!j?.ok) { setError(j?.error || "No se pudo leer la cámara."); setLeidos(null); return; }
            const fl = j.flujos as FlujoLeido[];
            setLeidos(fl); setSoloLectura(!!j.soloLectura);
            setValores({ principal: fl.find((f) => f.id === "principal")?.actual || null, secundario: fl.find((f) => f.id === "secundario")?.actual || null });
        } catch { setError("Sin conexión con el servidor."); }
        finally { setCargando(false); }
    }, [deviceId]);
    useEffect(() => { if (!activo || leidos || error) return; const t = setTimeout(() => void leer(), 0); return () => clearTimeout(t); }, [activo, leidos, error, leer]);

    const cambios = useMemo(() => (leidos || []).map((f) => ({ id: f.id, rotulo: f.rotulo, c: f.actual && valores[f.id] ? diferencia(f.actual, valores[f.id]!) : {} })).filter((x) => Object.keys(x.c).length), [leidos, valores]);
    const sucio = cambios.length > 0;
    const avisos = useMemo(() => consejos(valores, { leeMatriculas }), [valores, leeMatriculas]);

    const guardar = async () => {
        if (!sucio) return;
        setGuardando(true);
        try {
            // De a un flujo: si el primero falla, el segundo no se toca y se dice cuál quedó.
            for (const x of cambios) {
                const r = await fetch(`/api/devices/flujo-video?deviceId=${deviceId}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ flujo: x.id, cambios: x.c }) });
                const j = await r.json().catch(() => null);
                if (!r.ok || !j?.ok) { toast.error({ title: `No se pudo cambiar el ${x.rotulo.toLowerCase()}`, description: j?.error || `La cámara respondió ${r.status}.` }); break; }
                if (j.noQuedo?.length) toast.warning({ title: `${x.rotulo}: la cámara no tomó todo`, description: `No quedó ${j.noQuedo.join(", ")}. Quedó: ${resumenFlujo(j.actual)}.` });
                else toast.success({ title: `${x.rotulo} guardado en la cámara`, description: resumenFlujo(j.actual) });
            }
            // Lo que vale es lo que tiene la cámara ahora: se vuelve a leer todo.
            await leer(); alRefrescar();
        } finally { setGuardando(false); }
    };

    const panel = (
        <>
            <Seccion titulo="Video" icono={Film} ayuda="Cómo codifica la cámara el video que manda: de esto depende lo que ocupa en disco, cómo se ve la pared y si se puede leer una chapa."
                accion={<BotonPanel onClick={() => void leer()} deshabilitado={cargando || guardando} title="Volver a leer lo que tiene la cámara (descarta lo que no se guardó)">{cargando ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Volver a leer</BotonPanel>}>
                <p className="text-[12px] leading-snug text-foreground/60">
                    Cada cámara manda <b className="text-foreground/85">dos flujos</b> a la vez: uno pesado para grabar y leer, y uno liviano para mirar muchas juntas. Acá se ajustan los dos, sin entrar a la web de la cámara.
                </p>
                {soloLectura && <p className="flex items-start gap-1.5 rounded-[8px] bg-foreground/[0.06] px-2.5 py-2 text-[11.5px] leading-snug text-foreground/70"><Lock size={13} className="mt-0.5 shrink-0" />Esta cámara es de sólo lectura para este servidor: se ve lo que tiene, pero desde acá no se le cambia nada.</p>}
                {sucio && <p className="flex items-start gap-1.5 rounded-[8px] bg-amber-500/10 px-2.5 py-2 text-[11.5px] leading-snug text-amber-700 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" />Al guardar, la cámara reinicia el flujo que cambia: el vivo y la grabación de esa cámara pueden cortarse unos segundos.</p>}
            </Seccion>

            {cargando && !leidos ? <div className="flex items-center gap-2 p-5 text-[12.5px] text-foreground/60"><Loader2 size={14} className="animate-spin" /> Leyendo los flujos de la cámara…</div>
                : error ? (
                    <div className="space-y-3 p-5">
                        <p className="flex items-start gap-2 text-[12.5px] text-red-500"><AlertTriangle size={15} className="mt-0.5 shrink-0" /><span><b>No se pudieron leer los flujos.</b> {error}</span></p>
                        <BotonPanel onClick={() => void leer()}><RefreshCw size={13} /> Reintentar</BotonPanel>
                    </div>
                ) : (leidos || []).map((f) => (
                    <Seccion key={f.id} titulo={f.rotulo} icono={ICONO[f.id]} ayuda={PARA_QUE[f.id]}>
                        <p className="text-[11.5px] leading-snug text-foreground/55">{PARA_QUE[f.id]}</p>
                        {f.actual && valores[f.id]
                            ? <ControlesFlujo id={f.id} leido={f} valor={valores[f.id]!} bloqueado={soloLectura || guardando || !puedeEditar} cambiar={(c) => setValores((v) => ({ ...v, [f.id]: { ...v[f.id]!, ...c } }))} />
                            : <p className="text-[12px] text-foreground/55">{f.error || "La cámara no tiene este flujo."}</p>}
                    </Seccion>
                ))}

            {avisos.length > 0 && (
                <Seccion titulo="Qué conviene revisar" icono={Lightbulb} ayuda="Sale de lo que está elegido arriba (se actualiza al cambiar algo, antes de guardar). Son cosas que OmniAccess sufre: conversiones, vivos que tardan, chapas chicas.">
                    <ul className="space-y-1.5">
                        {avisos.map((a) => (
                            <li key={a.flujo + a.titulo} className={cn("flex items-start gap-2 rounded-[8px] px-2.5 py-2 text-[12px] leading-snug", a.gravedad === "aviso" ? "bg-amber-500/10" : "bg-foreground/[0.05]")}>
                                <Lightbulb size={14} className={cn("mt-0.5 shrink-0", a.gravedad === "aviso" ? "text-amber-600 dark:text-amber-300" : "text-foreground/45")} />
                                <span><b className="text-foreground/90">{a.titulo}.</b> <span className="text-foreground/60">{a.detalle}</span></span>
                            </li>
                        ))}
                    </ul>
                </Seccion>
            )}
        </>
    );

    return {
        disponible: true,
        formas: [], seleccion: null, setSeleccion: () => { },
        herramienta: null, setHerramienta: () => { },
        dock: [],
        alCrear: () => { }, alCambiar: () => { },
        panel,
        sucio, guardando,
        guardar: soloLectura || !puedeEditar ? undefined : guardar,
        revertir: () => setValores({ principal: leidos?.find((f) => f.id === "principal")?.actual || null, secundario: leidos?.find((f) => f.id === "secundario")?.actual || null }),
        rotuloGuardar: "Guardar en la cámara",
    };
}
