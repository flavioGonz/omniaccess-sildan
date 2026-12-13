"use client";

import { useEffect, useState } from "react";
import { Car, MapPinned, Radar, Radio, ScanFace, ShieldCheck, Siren, Users, Video, Wrench, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { Pestanias, type Pestania } from "@/components/ui/pestanias";
import { sileo as toast } from "sileo";
import { Button } from "@/components/ui/button";
import { Cajon, CajonContenido, CajonSeccion } from "@/components/ui/cajon";
import { FilaFuncion } from "@/components/ajustes/piezas-funciones";
import { FUNCIONES, FUNCIONES_INSTALACION, dependenciaCumplida, type FuncionId, type Funcion } from "@/lib/funciones";
import { MODULE_DEFINITIONS, type ModuleId } from "@/lib/module-definitions";
import { getEnabledModules, toggleModule } from "@/app/actions/modules";
import { getFunciones, toggleFuncion } from "@/app/actions/funciones";
import { fijarMarcasCamara } from "@/lib/marca-vehiculo";
import { fijarFuncion } from "@/lib/funciones-cliente";

/**
 * Características: todo lo que esta instalación puede prender y apagar, en un solo lugar.
 *
 * Pedido de Nico (18/11): «donde estén todas las built-in features juntas, así podemos activarlas
 * ahí y sacarlas de Modo de la instalación, que no dependen del modo LPR necesariamente».
 *
 * El orden que arregla: **un modo es qué hace esta instalación** (matrículas, rostro, filas, y hay
 * uno solo puesto); **una característica es algo que puede hacer o no hacer**. La intrusión, las
 * alarmas y el censo valen igual con cualquier modo, y estaban colgando de la pantalla de modos
 * por donde se habían escrito primero, no por donde correspondían.
 *
 * Las que SÍ dependen de un modo siguen diciéndolo —van agrupadas bajo su modo y sólo aparecen si
 * ese modo está puesto—, porque prender «estadías» con el modo Rostro no significaría nada.
 */
const ICONO_FUNCION: Partial<Record<FuncionId, LucideIcon>> = { FUNC_INTRUSION: Radar, FUNC_ALARMAS_RECEPCION: Radio, FUNC_ALARMAS_GESTION: Siren };

/*
 * Los que eran «modos» (3/12, SST: «ya no existen más modos, sino características activables»).
 * Matrículas, Rostro, Filas y Guardia se prenden y se apagan acá como cualquier otra característica:
 * pueden convivir, y pueden estar todos apagados (una instalación sólo de intrusión). Se dibujan con
 * la misma fila, así que se les da la forma de una función.
 */
const ICONO_MODULO: Record<ModuleId, LucideIcon> = { MODULE_LPR: Car, MODULE_FACE: ScanFace, MODULE_QUEUE: Users, MODULE_GUARD: ShieldCheck };
const SI_SE_APAGA_MODULO: Record<ModuleId, string> = {
    MODULE_LPR: "Desaparecen del menú el Monitor LPR, Vehículos y matrículas, Invitados, Plazas y el Procesamiento LPR, y las características que cuelgan de Matrículas. Las lecturas, los vehículos y las listas guardadas no se borran: vuelven al prenderlo.",
    MODULE_FACE: "Desaparece del menú el monitor de entrada y salida por rostro. Los rostros cargados y las capturas no se borran.",
    MODULE_QUEUE: "Desaparecen del menú las pantallas de filas (monitor, flujo, despachos, reportes, kiosko) y la alerta de aforo. Lo medido no se borra.",
    MODULE_GUARD: "Desaparecen del menú la bitácora, las visitas y los puestos de guardia. Lo registrado no se borra.",
};
/*
 * LAS PESTAÑAS (13/12/2026, Mauricio: «debe agrupar si son de intrusión, si son de LPR, si son de video
 * análisis… en tabs, para ordenar mejor»). Cada característica va en UN grupo por lo que es, no por cómo
 * se guarda (módulo o función). Lo que no esté en ninguna lista cae en «Operación»: una característica
 * nueva nunca desaparece de la pantalla por haberse olvidado de anotarla acá.
 */
type GrupoId = "intrusion" | "lpr" | "video" | "ubicacion" | "operacion";
const GRUPOS: { id: GrupoId; rotulo: string; icono: LucideIcon; que: string; modulos: ModuleId[]; funciones: string[] }[] = [
    { id: "intrusion", rotulo: "Intrusión y alarmas", icono: Radar, que: "El centro de eventos: las detecciones de las cámaras y las centrales de alarma.", modulos: [], funciones: ["FUNC_INTRUSION", "FUNC_ALARMAS_RECEPCION", "FUNC_ALARMAS_GESTION"] },
    { id: "lpr", rotulo: "Matrículas", icono: Car, que: "La lectura de matrículas y lo que cuelga de ella. Sus opciones aparecen con Matrículas prendido.", modulos: ["MODULE_LPR"], funciones: ["LPR_ESTADIAS", "LPR_OCUPACION", "LPR_MARCAS", "LPR_PLAZAS", "LPR_BUSQUEDA", "LPR_MIN_INTERIOR"] },
    { id: "video", rotulo: "Video y análisis", icono: Video, que: "Lo que se hace con la imagen: rostros, verificación y timelapse.", modulos: ["MODULE_FACE"], funciones: ["FUNC_FACE", "FACE_DOBLE_VERIFICACION", "FUNC_TIMELAPSE"] },
    { id: "ubicacion", rotulo: "Mapa y GPS", icono: MapPinned, que: "El mapa de la instalación y el seguimiento por GPS.", modulos: [], funciones: ["FUNC_MAPA", "FUNC_GPS", "GPS_DIRECCIONES", "GPS_POR_CALLE"] },
    { id: "operacion", rotulo: "Operación", icono: Wrench, que: "Filas, guardia y lo que es del día a día de la instalación.", modulos: ["MODULE_QUEUE", "MODULE_GUARD"], funciones: ["EQUIPOS_USUARIOS", "PADRON_CENSO"] },
];
const YA_AGRUPADAS = new Set(GRUPOS.flatMap((g) => g.funciones));
const suave = { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const };

const comoFuncion = (m: (typeof MODULE_DEFINITIONS)[number]): Funcion =>
    ({ id: m.id as any, alcance: "instalacion", nombre: m.name, que: m.description, siSeApaga: SI_SE_APAGA_MODULO[m.id], porDefecto: m.defaultEnabled });

export default function CaracteristicasSection({ extra }: {
    /** Lo que es una característica pero no vive en `lib/funciones` todavía: hoy, Omni-LPR. */
    extra?: React.ReactNode;
}) {
    const [funciones, setFunciones] = useState<Record<string, boolean>>({});
    const [modulos, setModulos] = useState<Record<string, boolean>>({});
    const [alternando, setAlternando] = useState<string | null>(null);
    /** Apagar una característica de la instalación se confirma: saca menús, alertas y hasta puertos. */
    const [confirmar, setConfirmar] = useState<Funcion | null>(null);
    const [grupo, setGrupo] = useState<GrupoId>("intrusion");

    useEffect(() => {
        getFunciones().then(setFunciones).catch(() => { });
        getEnabledModules().then(setModulos).catch(() => { });
    }, []);

    const prendido = (id: ModuleId) => modulos[id] ?? MODULE_DEFINITIONS.find((m) => m.id === id)?.defaultEnabled ?? false;

    const esModulo = (id: string) => MODULE_DEFINITIONS.some((m) => m.id === id);
    const alternarModulo = async (f: Funcion) => {
        setAlternando(f.id);
        const valor = !prendido(f.id as any);
        const r = await toggleModule(f.id as any, valor).catch(() => ({ success: false }));
        if (r.success) {
            setModulos((p) => ({ ...p, [f.id]: valor }));
            window.dispatchEvent(new Event("oa-modulos"));  // el menú del panel lo ve sin recargar
            toast.success({ title: valor ? `${f.nombre}: activado` : `${f.nombre}: apagado` });
        } else toast.error({ title: "No se pudo cambiar", description: "Hace falta el permiso Ajustes." });
        setAlternando(null);
    };

    const alternarFuncion = async (f: Funcion) => {
        if (esModulo(f.id)) return alternarModulo(f);
        setAlternando(f.id);
        // `f.porDefecto` y no `true`: una característica que nace apagada tiene que prenderse al
        // primer clic aunque su valor todavía no esté leído.
        const valor = !(funciones[f.id] ?? f.porDefecto);
        const r = await toggleFuncion(f.id as FuncionId, valor);
        if (r.ok) {
            setFunciones((p) => ({ ...p, [f.id]: valor }));
            if (f.id === "LPR_MARCAS") fijarMarcasCamara(valor);  // el resto del panel, sin recargar
            fijarFuncion(f.id, valor);  // menú, monitor, fichas: lo ven sin recargar (lib/funciones-cliente)
            toast.success({ title: valor ? `${f.nombre}: activada` : `${f.nombre}: apagada` });
        } else {
            toast.error({ title: "No se pudo cambiar", description: r.error });
        }
        setAlternando(null);
    };

    /** Prender es directo; apagar pasa por el cajón que dice qué deja de pasar. */
    const pedir = (f: Funcion) => {
        const encendida = esModulo(f.id) ? prendido(f.id as any) : (funciones[f.id] ?? f.porDefecto);
        if (f.alcance === "instalacion" && encendida) setConfirmar(f); else alternarFuncion(f);
    };

    const fila = (f: Funcion) => (
        <FilaFuncion
            key={f.id}
            f={f}
            icono={ICONO_FUNCION[f.id]}
            encendida={funciones[f.id] ?? f.porDefecto}
            ocupada={alternando === f.id}
            bloqueada={!dependenciaCumplida(f, funciones)}
            padre={f.requiere ? FUNCIONES.find((x) => x.id === f.requiere)?.nombre : undefined}
            onToggle={() => pedir(f)}
        />
    );

    // Las de la instalación que existen acá, más las que cuelgan de un módulo (sólo con ese módulo prendido).
    const visibles: Funcion[] = [...FUNCIONES_INSTALACION(), ...FUNCIONES.filter((f) => f.alcance === "modulo" && !!f.modulo && prendido(f.modulo))];
    const deGrupo = (g: (typeof GRUPOS)[number]) => visibles.filter((f) => g.funciones.includes(f.id) || (g.id === "operacion" && !YA_AGRUPADAS.has(f.id)))
        .sort((a, b) => { const ia = g.funciones.indexOf(a.id), ib = g.funciones.indexOf(b.id); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    const prendidas = (g: (typeof GRUPOS)[number]) => g.modulos.filter((m) => prendido(m)).length + deGrupo(g).filter((f) => (funciones[f.id] ?? f.porDefecto) && dependenciaCumplida(f, funciones)).length;
    const opciones: Pestania<GrupoId>[] = GRUPOS.map((g) => ({ valor: g.id, rotulo: g.rotulo, icono: g.icono, cuenta: prendidas(g), ayuda: `${prendidas(g)} prendidas` }));
    const g = GRUPOS.find((x) => x.id === grupo) || GRUPOS[0];
    const filas = deGrupo(g);
    const ocultasDeModulo = g.modulos.some((m) => !prendido(m) && FUNCIONES.some((f) => f.alcance === "modulo" && f.modulo === m));

    return (
        <div className="space-y-4">
            <p className="max-w-2xl text-[11px] leading-[1.45] text-muted-foreground">
                Lo que esta instalación hace, agrupado por lo que es. Cada una se prende y se apaga por separado, sin recargar:
                el menú, las alertas y las vistas de pared obedecen enseguida. Apagar no borra nada. El número de cada pestaña es cuántas tiene prendidas.
            </p>
            <Pestanias valor={grupo} opciones={opciones} alElegir={setGrupo} />
            <AnimatePresence mode="wait" initial={false}>
                <motion.section key={g.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={suave} className="space-y-2.5">
                    <p className="max-w-2xl text-[11px] leading-[1.45] text-muted-foreground">{g.que}</p>
                    {g.modulos.length + filas.length === 0 ? (
                        <p className="rounded-[var(--radius)] border border-dashed border-border px-4 py-6 text-center text-[12.5px] text-muted-foreground">Esta instalación no tiene características de este grupo.</p>
                    ) : (
                        <div className="divide-y divide-border rounded-[var(--radius)] border border-border bg-card">
                            {g.modulos.map((id) => { const m = MODULE_DEFINITIONS.find((x) => x.id === id); if (!m) return null; const f = comoFuncion(m); return (
                                <FilaFuncion key={m.id} f={f} icono={ICONO_MODULO[m.id]} encendida={prendido(m.id)} ocupada={alternando === m.id} bloqueada={false} onToggle={() => pedir(f)} />
                            ); })}
                            {filas.map(fila)}
                        </div>
                    )}
                    {ocultasDeModulo && <p className="text-[11px] text-muted-foreground">Hay más opciones de este grupo que aparecen al prender su característica principal.</p>}
                    {/* Omni-LPR es de Matrículas: sin Matrículas no se ofrece. */}
                    {g.id === "lpr" && prendido("MODULE_LPR") && extra}
                </motion.section>
            </AnimatePresence>

            <Cajon open={!!confirmar} onOpenChange={(o) => { if (!o) setConfirmar(null); }}>
                <CajonContenido ancho="angosto" titulo={confirmar ? `Apagar ${confirmar.nombre}` : ""}
                    descripcion="Vale para toda la instalación. Queda registrado con tu nombre."
                    pie={<>
                        <Button variant="outline" onClick={() => setConfirmar(null)}>Cancelar</Button>
                        <Button variant="destructive" disabled={alternando === confirmar?.id}
                            onClick={async () => { const f = confirmar; if (!f) return; await alternarFuncion(f); setConfirmar(null); }}>Apagar</Button>
                    </>}>
                    {confirmar && (
                        <CajonSeccion titulo="Qué deja de pasar">
                            <p className="text-[13px] leading-relaxed">{confirmar.siSeApaga}</p>
                            {!esModulo(confirmar.id) && FUNCIONES.some((x) => x.requiere === confirmar.id && (funciones[x.id] ?? x.porDefecto)) && (
                                <p className="mt-2 text-[12.5px] text-[var(--aviso-texto)]">
                                    También queda sin efecto «{FUNCIONES.filter((x) => x.requiere === confirmar.id).map((x) => x.nombre).join("», «")}», que depende de ésta. Su ajuste se conserva: vuelve a andar al prender ésta.
                                </p>
                            )}
                        </CajonSeccion>
                    )}
                </CajonContenido>
            </Cajon>
        </div>
    );
}
