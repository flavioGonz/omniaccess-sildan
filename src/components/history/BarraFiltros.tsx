"use client";

import { useMemo, useState } from "react";
import {
    Bike, Bus, CalendarRange, FolderTree, Camera, Car, Check, ChevronDown, CreditCard, Eraser, Layers, LogIn, LogOut,
    IdCard, Motorbike, PawPrint, PersonStanding, ScanEye, ScanFace, Shield, ShieldAlert, ShieldCheck, ShieldX, Sparkles, Truck,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Filtros, type GrupoFiltro } from "@/components/ui/filtros";
import { Pista } from "@/components/ui/pista";
import { Tooltip } from "react-tooltip";
import { cn } from "@/lib/utils";
import { fechaCorta, paraInput, periodoConHora } from "@/lib/fechas";
import { RASGOS } from "@/components/history/TablaUnificada";
import { OPCIONES_VISION, OPCION_RELEIDA } from "@/lib/historial-vision";
import type { CamaraHistorial } from "@/app/api/history/camaras/route";
import { TIPOS_CHAPA } from "@/lib/categoria-chapa";
import { SIN_AREA, filtroDeAreas, pasaAreas, type DatosAreasHistorial } from "@/lib/filtro-areas";

/**
 * Los filtros del historial, en una barra a la vista.
 *
 * Vivían en un cajón detrás de un botón «Filtros», con chips debajo para decir qué estaba
 * puesto. Funcionaba, pero para ver «sólo denegadas de hoy» había que abrir el cajón, elegir,
 * cerrarlo y leer los chips: tres pasos para algo que el operador hace veinte veces por turno.
 * En Olivos el historial pasó a una barra con los filtros frecuentes como botones y los demás en
 * desplegables (main 1013697), y acá se hizo lo mismo con los filtros de este historial, que son
 * más: clase de registro, cámaras, merodeo y lo que vio OmniVision.
 *
 *   - Resultado y sentido, que se tocan todo el tiempo: botones, una opción por grupo (el resultado,
 *     sólo con su escudo).
 *   - Registros, período, cámaras, OmniVision y tipo de chapa: un botón cada uno que dice lo que
 *     tiene puesto («Hoy», «2 cámaras») y despliega sus opciones con la explicación.
 *   - Merodeo: un ícono de acción con cuántas matrículas lo cumplen ahora.
 *
 * Cada botón dice su estado: no hacen falta chips para saber por qué no aparece algo.
 */

export type FiltrosHistorial = {
    desde: string; hasta: string;
    /** Hora opcional de cada extremo ("HH:MM", hora del barrio); vacío = el día entero (lib/fechas periodoConHora). */
    horaDesde: string; horaHasta: string;
    tipos: string[];
    identificacion: "ALL" | "PLATE" | "FACE" | "TAG";
    /**
     * Rostros (19/11, Nico: «/admin/history debe tener filtros face»). Las cuatro preguntas que se
     * hacen sobre una cara: a quién reconoció, a quién no, quién está en el padrón y quién no.
     */
    rostro: "ALL" | "RECONOCIDO" | "DESCONOCIDO" | "REGISTRADO" | "SIN_REGISTRAR";
    resultado: "ALL" | "GRANT" | "DENY";
    sentido: "ALL" | "ENTRY" | "EXIT";
    camaras: string[];
    /** Áreas de Dispositivos (ids, o SIN_AREA): las cámaras que están en ellas (lib/filtro-areas). */
    areas: string[];
    color: string;
    tipoVeh: string;
    merodeo: boolean;
    /** Ids de lib/historial-vision: qué tiene que haber visto OmniVision en la foto. */
    vision: string[];
    /** Ids de lib/categoria-chapa (TIPOS_CHAPA): taxi, policía, ambulancia… por cómo empieza la chapa. */
    chapa: string[];
    /** Disparos sin vehículo (sin chapa y OmniVision no vio ningún vehículo): ocultos por defecto (23/10). */
    sinVehiculo: "ocultar" | "mostrar" | "solo";
};

export type CambiarFiltros = <K extends keyof FiltrosHistorial>(clave: K, valor: FiltrosHistorial[K]) => void;

export const SIN_FILTROS: FiltrosHistorial = {
    desde: "", hasta: "", horaDesde: "", horaHasta: "", tipos: [], identificacion: "ALL", rostro: "ALL", resultado: "ALL", sentido: "ALL",
    camaras: [], areas: [], color: "ALL", tipoVeh: "ALL", merodeo: false, vision: [], chapa: [], sinVehiculo: "ocultar",
};

/** Los atajos de período. Se calculan al apretar: la medianoche puede pasar con la pantalla abierta. */
const ATAJOS: { rotulo: string; dias: number }[] = [
    { rotulo: "Hoy", dias: 0 }, { rotulo: "Ayer", dias: 1 }, { rotulo: "7 días", dias: 7 }, { rotulo: "30 días", dias: 30 },
];
const diasAtras = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return paraInput(d); };

const CLASES: { valor: string; rotulo: string; Ico: any; ayuda: string }[] = [
    { valor: "ACCESO", rotulo: "Accesos", Ico: LogIn, ayuda: `${RASGOS.ACCESO_ENTRY.ayuda} Entradas y salidas.` },
    { valor: "PASO", rotulo: "LPR OmniVision", Ico: RASGOS.PASO.Ico, ayuda: RASGOS.PASO.ayuda },
    { valor: "ESTACIONADO", rotulo: "Estacionados", Ico: RASGOS.ESTACIONADO.Ico, ayuda: RASGOS.ESTACIONADO.ayuda },
    { valor: "VISTO", rotulo: "Vistos", Ico: RASGOS.VISTO.Ico, ayuda: RASGOS.VISTO.ayuda },
    { valor: "OV_CHAPA", rotulo: "Chapas OmniVision", Ico: RASGOS.OV_CHAPA.Ico, ayuda: RASGOS.OV_CHAPA.ayuda },
    { valor: "OV_OBJETO", rotulo: "Objetos OmniVision", Ico: RASGOS.OV_OBJETO.Ico, ayuda: RASGOS.OV_OBJETO.ayuda },
];

/** Los grupos del filtro de cámaras, en el orden en que se muestran. */
const GRUPOS_CAMARA: { origen: CamaraHistorial["origen"]; titulo: string; Ico: any }[] = [
    { origen: "lpr", titulo: "Cámaras LPR", Ico: Camera },
    { origen: "seguimiento", titulo: "Seguimiento", Ico: Camera },
    { origen: "omnivision", titulo: "OmniVision (cámaras RTSP)", Ico: Sparkles },
];

const ICONO_VISION: Record<string, any> = { persona: PersonStanding, auto: Car, camion: Truck, moto: Motorbike, bici: Bike, omnibus: Bus, animal: PawPrint };

/** El botón de un desplegable: dice lo que tiene puesto, y en azul si filtra algo. */
function Desplegable({ Ico, rotulo, puesto, children, ancho = 300, ayuda, titulo, desactivado }: {
    Ico: any; rotulo: string; puesto: boolean; children: React.ReactNode; ancho?: number; ayuda?: string; titulo?: string; desactivado?: string;
}) {
    const boton = (
        <PopoverTrigger asChild disabled={!!desactivado}>
            <button type="button" aria-label={titulo || rotulo}
                className={cn("inline-flex items-center gap-1.5 h-[34px] pl-2.5 pr-2 rounded-lg border text-[12px] font-semibold transition-colors whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none",
                    puesto ? "accion border-transparent" : "border-border text-foreground hover:bg-accent")}>
                <Ico size={14} className={puesto ? "" : "text-muted-foreground"} />
                {rotulo}
                <ChevronDown size={13} className="opacity-60" />
            </button>
        </PopoverTrigger>
    );
    return (
        <Popover>
            {ayuda || desactivado ? <Pista titulo={titulo || rotulo} texto={desactivado || ayuda || ""} lado="abajo" ancho={260}><span className="inline-flex">{boton}</span></Pista> : boton}
            <PopoverContent align="start" className="p-3 space-y-3" style={{ width: ancho }}>{children}</PopoverContent>
        </Popover>
    );
}

/** Una opción dentro de un desplegable: fila con casilla, ícono, rótulo y su explicación debajo. */
function Casilla({ activa, onClick, Ico, rotulo, ayuda, tono }: { activa: boolean; onClick: () => void; Ico?: any; rotulo: string; ayuda?: string; tono?: string }) {
    return (
        <button type="button" onClick={onClick} aria-pressed={activa}
            className={cn("w-full flex items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors", activa ? "bg-[color-mix(in_oklab,var(--accion)_12%,transparent)]" : "hover:bg-accent")}>
            <span className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border", activa ? "accion border-transparent" : "border-border")}>
                {activa && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="min-w-0">
                <span className={cn("flex items-center gap-1.5 text-[12.5px] font-semibold", tono)}>{Ico && <Ico size={13} />}{rotulo}</span>
                {ayuda && <span className="block text-[11px] text-muted-foreground leading-snug">{ayuda}</span>}
            </span>
        </button>
    );
}

/** La ayuda de las opciones de sólo ícono de la barra (react-tooltip). */
const AYUDA_FILTROS = "historial-filtros";

const Titulo = ({ children }: { children: React.ReactNode }) => (
    <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{children}</div>
);

export function BarraFiltros({ f, cambiar, limpiar, puestos, camarasDisponibles, camarasServidor, areasDatos, soloSeguimiento, modo, merodeando, conRostros = false }: {
    f: FiltrosHistorial; cambiar: CambiarFiltros; limpiar: () => void;
    /** Cuántos filtros hay puestos (más la búsqueda): con alguno aparece «Limpiar». */
    puestos: number;
    camarasDisponibles: string[];
    /** Las cámaras del período según el servidor, con su origen. Si llegaron, mandan sobre las de lo cargado. */
    camarasServidor?: CamaraHistorial[] | null;
    /** Las áreas de Dispositivos con sus cámaras (api/history/areas). Sin áreas creadas, no hay filtro. */
    areasDatos?: DatosAreasHistorial | null;
    soloSeguimiento: boolean;
    modo: "LPR" | "FACE" | "QUEUE" | null;
    merodeando: number;
    /** Hay equipos que miran caras: sin eso, los filtros de rostro no se ofrecen. */
    conRostros?: boolean;
}) {
    const alternar = (clave: "tipos" | "camaras" | "areas" | "vision" | "chapa", v: string) => {
        const actual = f[clave];
        cambiar(clave, actual.includes(v) ? actual.filter((x) => x !== v) : [...actual, v]);
    };

    // Período: el rótulo del botón dice lo que está puesto.
    const periodoActivo = (dias: number) => dias === 1
        ? !f.horaDesde && !f.horaHasta && f.desde === diasAtras(1) && f.hasta === diasAtras(1)
        : !f.horaDesde && !f.horaHasta && f.desde === diasAtras(dias) && (!f.hasta || f.hasta === paraInput(new Date()));
    const ponerPeriodo = (dias: number) => {
        cambiar("horaDesde", ""); cambiar("horaHasta", "");
        if (dias === 1) { cambiar("desde", diasAtras(1)); cambiar("hasta", diasAtras(1)); return; }
        cambiar("desde", diasAtras(dias)); cambiar("hasta", "");
    };
    const rotuloPeriodo = useMemo(() => {
        if (!f.desde && !f.hasta && !f.horaDesde && !f.horaHasta) return "Cualquier fecha";
        const atajo = ATAJOS.find((a) => periodoActivo(a.dias));
        if (atajo) return atajo.dias > 1 ? `Últimos ${atajo.rotulo}` : atajo.rotulo;
        // Con hora: el mismo período que se le manda al servidor (una hora sin día es de hoy).
        const p = periodoConHora(f.desde, f.hasta, f.horaDesde, f.horaHasta);
        const dia = (s: string) => fechaCorta(new Date(`${s.slice(0, 10)}T12:00:00`));
        const con = (s: string) => (s.length > 10 ? `${dia(s)} ${s.slice(11)}` : dia(s));
        if (p.desde && p.hasta) {
            if (p.desde.slice(0, 10) === p.hasta.slice(0, 10)) return p.desde.length > 10 || p.hasta.length > 10 ? `${dia(p.desde)} ${p.desde.slice(11) || "00:00"}–${p.hasta.slice(11) || "23:59"}` : dia(p.desde);
            return `${con(p.desde)} – ${con(p.hasta)}`;
        }
        return p.desde ? `Desde ${con(p.desde)}` : `Hasta ${con(p.hasta)}`;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [f.desde, f.hasta, f.horaDesde, f.horaHasta]);

    const rotuloTipos = f.tipos.length === 0 ? "Todos los registros"
        : f.tipos.length === 1 ? CLASES.find((c) => c.valor === f.tipos[0])?.rotulo || f.tipos[0] : `${f.tipos.length} clases`;

    const grupos: GrupoFiltro[] = [
        {
            clave: "ident", titulo: "Con qué se identificó", valor: f.identificacion, alElegir: (v) => cambiar("identificacion", v as any),
            oculto: soloSeguimiento || modo !== null,
            opciones: [{ valor: "ALL", rotulo: "Todas" }, { valor: "PLATE", rotulo: "LPR", icono: Car }, { valor: "FACE", rotulo: "Rostro", icono: ScanFace }, { valor: "TAG", rotulo: "RFID", icono: CreditCard }],
        },
        {
            /* Sólo donde hay caras: en un barrio que no mira rostros, cuatro opciones que nunca
               devuelven nada son ruido. Se muestra con el modo Rostro puesto o cuando hay un
               equipo que las mira (`conRostros`). */
            clave: "rostro", titulo: "Rostros", valor: f.rostro, alElegir: (v) => cambiar("rostro", v as any),
            oculto: soloSeguimiento || !conRostros,
            opciones: [
                { valor: "ALL", rotulo: "Todos" },
                { valor: "RECONOCIDO", rotulo: "Reconocidos", icono: ScanFace, titulo: "El motor dijo a quién se parece esa cara" },
                { valor: "DESCONOCIDO", rotulo: "Sin reconocer", titulo: "Pasó una cara y no se pareció a ninguna conocida" },
                { valor: "REGISTRADO", rotulo: "En el padrón", titulo: "La cara está atada a una persona del padrón" },
                { valor: "SIN_REGISTRAR", rotulo: "Sin registrar", titulo: "Se la reconoce entre ella misma, pero nadie le puso nombre" },
            ],
        },
        {
            clave: "resultado", titulo: "Si se abrió o no (sólo accesos)", valor: f.resultado, alElegir: (v) => cambiar("resultado", v as any), oculto: soloSeguimiento,
            // Sólo el ícono (23/10, Nico: «denegados y permitidos, también íconos de acción»): el
            // escudo con tilde o con cruz se reconoce antes de leerlo, y la barra gana el ancho de dos rótulos.
            opciones: [{ valor: "ALL", rotulo: "", icono: Shield, titulo: "Permitidos y denegados" }, { valor: "GRANT", rotulo: "", tono: "bien", icono: ShieldCheck, titulo: "Sólo permitidos" }, { valor: "DENY", rotulo: "", tono: "mal", icono: ShieldX, titulo: "Sólo denegados" }],
        },
        {
            clave: "sentido", titulo: "Entradas o salidas (sólo accesos)", valor: f.sentido, alElegir: (v) => cambiar("sentido", v as any), oculto: soloSeguimiento,
            opciones: [{ valor: "ALL", rotulo: "Ambos" }, { valor: "ENTRY", rotulo: "Entrada", icono: LogIn }, { valor: "EXIT", rotulo: "Salida", icono: LogOut }],
        },
    ];

    const visionPuesta = f.vision.length;
    const filtroArea = useMemo(() => filtroDeAreas(f.areas, areasDatos || null), [f.areas, areasDatos]);
    const [verTodasCamaras, setVerTodasCamaras] = useState(false);
    const CAMARAS_A_LA_VISTA = 12;

    return (
        <div className="flex items-center flex-wrap gap-2">
            <Desplegable Ico={Layers} rotulo={rotuloTipos} puesto={f.tipos.length > 0} titulo="Clase de registro" ancho={320}>
                <Titulo>Qué registros se muestran</Titulo>
                <div className="space-y-0.5">
                    <Casilla activa={f.tipos.length === 0} onClick={() => cambiar("tipos", [])} rotulo="Todos" ayuda="Accesos y seguimiento juntos, ordenados por hora." />
                    {CLASES.map((c) => <Casilla key={c.valor} activa={f.tipos.includes(c.valor)} onClick={() => alternar("tipos", c.valor)} Ico={c.Ico} rotulo={c.rotulo} ayuda={c.ayuda} />)}
                </div>
            </Desplegable>

            <Filtros grupos={grupos} ayudaId={AYUDA_FILTROS} />
            <Tooltip id={AYUDA_FILTROS} place="bottom" positionStrategy="fixed" className="!text-[12px] !rounded-lg !z-[9999]" />
            {/* Merodeo, como ícono de acción (23/10, Nico): el escudo con la cuenta de matrículas que lo
                cumplen ahora; prendido, en rojo lleno. */}
            {!soloSeguimiento && (
                <Pista titulo={f.merodeo ? "Merodeo · prendido" : "Merodeo"} texto={`La misma matrícula cuatro veces o más en lo cargado sin llegar a entrar (denegada, o vista pasar). Es una señal para mirar, no una conclusión.${merodeando ? ` Ahora: ${merodeando} ${merodeando === 1 ? "matrícula" : "matrículas"}.` : " Ahora no hay ninguna."}`} lado="abajo" ancho={260}>
                    <button type="button" onClick={() => cambiar("merodeo", !f.merodeo)} aria-pressed={f.merodeo} aria-label="Merodeo"
                        className={cn("relative grid place-items-center h-[34px] w-[34px] rounded-lg border transition-colors",
                            f.merodeo ? "pleno-mal border-transparent" : "border-border text-muted-foreground hover:text-foreground hover:bg-accent")}>
                        <ShieldAlert size={16} />
                        {merodeando > 0 && (
                            <span className={cn("absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9.5px] font-bold tabular-nums grid place-items-center", f.merodeo ? "bg-white text-[var(--mal)]" : "pleno-mal")}>{merodeando > 99 ? "99+" : merodeando}</span>
                        )}
                    </button>
                </Pista>
            )}

            <Desplegable Ico={CalendarRange} rotulo={rotuloPeriodo} puesto={!!(f.desde || f.hasta || f.horaDesde || f.horaHasta)} titulo="Período" ancho={300}>
                <Titulo>Período</Titulo>
                <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => { cambiar("desde", ""); cambiar("hasta", ""); cambiar("horaDesde", ""); cambiar("horaHasta", ""); }}
                        className={cn("h-7 px-2.5 rounded-full border text-[12px] font-semibold", !f.desde && !f.hasta && !f.horaDesde && !f.horaHasta ? "accion border-transparent" : "border-border hover:bg-accent")}>Todo</button>
                    {ATAJOS.map((a) => (
                        <button key={a.rotulo} type="button" onClick={() => ponerPeriodo(a.dias)}
                            className={cn("h-7 px-2.5 rounded-full border text-[12px] font-semibold", periodoActivo(a.dias) ? "accion border-transparent" : "border-border hover:bg-accent")}>{a.rotulo}</button>
                    ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                    {(["desde", "hasta"] as const).map((k) => (
                        <label key={k} className="block">
                            <span className="block text-[11px] font-medium text-muted-foreground mb-1">{k === "desde" ? "Desde" : "Hasta"}</span>
                            <input type="date" value={f[k]} min={k === "hasta" ? f.desde || undefined : undefined} max={k === "desde" ? f.hasta || undefined : undefined}
                                onChange={(e) => cambiar(k, e.target.value)}
                                className="w-full h-9 rounded-md border border-border bg-muted/40 px-2 text-[12.5px] tabular-nums outline-none focus:border-[var(--accion)]" />
                            {/* La hora es opcional: vacía, el día entero. */}
                            <input type="time" value={k === "desde" ? f.horaDesde : f.horaHasta} aria-label={k === "desde" ? "Hora desde" : "Hora hasta"}
                                onChange={(e) => cambiar(k === "desde" ? "horaDesde" : "horaHasta", e.target.value)}
                                className={cn("mt-1.5 w-full h-9 rounded-md border border-border bg-muted/40 px-2 text-[12.5px] tabular-nums outline-none focus:border-[var(--accion)]", !(k === "desde" ? f.horaDesde : f.horaHasta) && "text-muted-foreground")} />
                        </label>
                    ))}
                </div>
                <p className="text-[11px] text-muted-foreground leading-snug">La hora es opcional: sin hora va el día entero. Con hora y sin día, es de hoy; «hasta» sin día usa el día de «desde».</p>
            </Desplegable>

            {/* Áreas (21/10, Nico: «filtrar búsquedas por áreas; los dispositivos los agrupamos en áreas»). */}
            {!!areasDatos?.areas.length && (
                <Desplegable Ico={FolderTree} titulo="Áreas" ancho={300} puesto={f.areas.length > 0}
                    rotulo={f.areas.length === 0 ? "Áreas" : f.areas.length === 1 ? (f.areas[0] === SIN_AREA ? "Sin área" : areasDatos.areas.find((a) => a.id === f.areas[0])?.nombre || "1 área") : `${f.areas.length} áreas`}>
                    <Titulo>Las áreas de Dispositivos</Titulo>
                    <div className="space-y-0.5 max-h-[380px] overflow-auto custom-scrollbar">
                        <Casilla activa={f.areas.length === 0} onClick={() => cambiar("areas", [])} rotulo="Todas" />
                        {areasDatos.areas.map((a) => (
                            <div key={a.id} style={{ paddingLeft: a.nivel * 14 }}>
                                <Casilla activa={f.areas.includes(a.id)} onClick={() => alternar("areas", a.id)}
                                    Ico={({ size }: { size: number }) => <span className="inline-block rounded-[3px] shrink-0" style={{ width: size - 3, height: size - 3, background: a.color }} />}
                                    rotulo={a.nombre}
                                    ayuda={a.camaras.length ? `${a.camaras.length} ${a.camaras.length === 1 ? "equipo" : "equipos"}${a.nivel === 0 && areasDatos.areas.some((x) => x.padre === a.id) ? ", con los de sus áreas" : ""}` : "sin equipos"} />
                            </div>
                        ))}
                        <Casilla activa={f.areas.includes(SIN_AREA)} onClick={() => alternar("areas", SIN_AREA)} Ico={Camera} rotulo="Sin área"
                            ayuda="Las cámaras que no están en ningún área, y las de OmniVision que no son un equipo." />
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">Un área incluye las de adentro. Con una cámara elegida además, cuentan las dos cosas.</p>
                </Desplegable>
            )}

            {(camarasServidor ? camarasServidor.length >= 1 : camarasDisponibles.length >= 2) && (
                <Desplegable Ico={Camera} rotulo={f.camaras.length ? (f.camaras.length === 1 ? f.camaras[0] : `${f.camaras.length} cámaras`) : "Cámaras"}
                    puesto={f.camaras.length > 0} titulo="Cámaras" ancho={300}>
                    <div className="space-y-0.5 max-h-[380px] overflow-auto custom-scrollbar">
                        <Casilla activa={f.camaras.length === 0} onClick={() => cambiar("camaras", [])} rotulo="Todas" />
                        {camarasServidor ? (
                            /* Agrupadas por de dónde sale lo que registran (18/10): las RTSP de OmniVision tienen que estar. */
                            GRUPOS_CAMARA.map((g) => {
                                // Con un área elegida, sólo las cámaras de esa área.
                                const lista = camarasServidor.filter((c) => c.origen === g.origen && pasaAreas(filtroArea, c.nombre));
                                if (!lista.length) return null;
                                return (
                                    <div key={g.origen} className="pt-1.5">
                                        <Titulo>{g.titulo}</Titulo>
                                        {lista.map((c) => (
                                            <Casilla key={c.nombre} activa={f.camaras.includes(c.nombre)} onClick={() => alternar("camaras", c.nombre)} Ico={g.Ico}
                                                rotulo={`${c.nombre} · ${c.n.toLocaleString("es-UY")}`}
                                                ayuda={c.origen === "omnivision" ? (c.chapas ? `${c.chapas} con chapa leída` : "sin chapas leídas: sólo objetos") : undefined} />
                                        ))}
                                    </div>
                                );
                            })
                        ) : (
                            <>
                                <Titulo>Cámaras con registros en lo cargado</Titulo>
                                {(verTodasCamaras ? camarasDisponibles : camarasDisponibles.slice(0, CAMARAS_A_LA_VISTA)).map((c) => (
                                    <Casilla key={c} activa={f.camaras.includes(c)} onClick={() => alternar("camaras", c)} Ico={Camera} rotulo={c} />
                                ))}
                                {camarasDisponibles.length > CAMARAS_A_LA_VISTA && !verTodasCamaras && (
                                    <button type="button" onClick={() => setVerTodasCamaras(true)} className="text-[12px] font-semibold tono-accion">Ver las {camarasDisponibles.length}</button>
                                )}
                            </>
                        )}
                    </div>
                    {camarasServidor && <p className="text-[11px] text-muted-foreground leading-snug">{f.desde || f.hasta ? "En el período elegido." : "En los últimos 30 días."} Una cámara de OmniVision muestra también sus objetos.</p>}
                </Desplegable>
            )}

            {/* El desplegable «Vehículo» (color y tipo según la cámara LPR) se sacó el 23/10 a pedido de
                Nico: lo que se ve de un vehículo se busca escribiéndolo («moto blanca») o con OmniVision,
                y dos desplegables para lo mismo confundían. Los filtros siguen en FiltrosHistorial por si
                vuelven, pero nada los prende. */}
            <Desplegable Ico={Sparkles} rotulo={visionPuesta ? `OmniVision · ${visionPuesta}` : f.sinVehiculo === "solo" ? "Sólo sin vehículo" : f.sinVehiculo === "mostrar" ? "OmniVision · con sin vehículo" : "OmniVision"} puesto={visionPuesta > 0 || f.sinVehiculo !== "ocultar"} titulo="OmniVision" ancho={340}
                desactivado={soloSeguimiento ? "OmniVision analiza la foto de los accesos: con sólo seguimiento elegido no hay nada que filtrar." : undefined}>
                <div>
                    <Titulo>Lo que vio OmniVision en la foto</Titulo>
                    <p className="text-[11px] text-muted-foreground leading-snug mt-1">
                        La inteligencia mira la foto de cada lectura de acceso y anota qué hay. Con varias tildadas alcanza con una. Con este filtro sólo quedan accesos, y sólo los ya analizados (desde el 9/10).
                    </p>
                </div>
                <div className="space-y-0.5">
                    {OPCIONES_VISION.map((o) => (
                        <Casilla key={o.id} activa={f.vision.includes(o.id)} onClick={() => alternar("vision", o.id)} Ico={ICONO_VISION[o.id] || ScanEye} rotulo={o.rotulo} ayuda={o.ayuda} />
                    ))}
                    <div className="border-t border-border my-1.5" />
                    <Casilla activa={f.vision.includes(OPCION_RELEIDA.id)} onClick={() => alternar("vision", OPCION_RELEIDA.id)} Ico={ScanEye} rotulo={OPCION_RELEIDA.rotulo} ayuda={OPCION_RELEIDA.ayuda} />
                </div>
                {visionPuesta > 0 && <button type="button" onClick={() => cambiar("vision", [])} className="text-[12px] font-semibold tono-accion">Quitar este filtro</button>}
                <div className="border-t border-border pt-2">
                    <Titulo>Disparos sin vehículo y avisos dobles</Titulo>
                    <p className="text-[11px] text-muted-foreground leading-snug mt-1 mb-1.5">
                        La cámara disparó sin leer chapa y OmniVision no vio ningún vehículo en la foto (de noche, luces y reflejos), o era el segundo aviso de un vehículo que la cámara sí leyó. No son accesos: por defecto no se muestran.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                        {([["ocultar", "Ocultar"], ["mostrar", "Mostrar"], ["solo", "Sólo esos"]] as const).map(([v, t]) => (
                            <button key={v} type="button" onClick={() => cambiar("sinVehiculo", v)}
                                className={cn("h-7 px-2.5 rounded-full border text-[12px] font-semibold", f.sinVehiculo === v ? "accion border-transparent" : "border-border hover:bg-accent")}>{t}</button>
                        ))}
                    </div>
                </div>
            </Desplegable>

            <Desplegable Ico={IdCard} rotulo={f.chapa.length ? (f.chapa.length === 1 ? TIPOS_CHAPA.find((t) => t.id === f.chapa[0])?.rotulo || "Tipo de chapa" : `Tipo de chapa · ${f.chapa.length}`) : "Tipo de chapa"} puesto={f.chapa.length > 0} titulo="Tipo de chapa" ancho={320}>
                <div>
                    <Titulo>Lo que dice la matrícula</Titulo>
                    <p className="text-[11px] text-muted-foreground leading-snug mt-1">
                        Por las letras de la chapa uruguaya: en Montevideo es seguro (STX taxi, SMI policía, SCD diplomático); en el interior, probable. Taxi suma también los que OmniVision reconoce como taxi por su aspecto. Con varias tildadas alcanza con una.
                    </p>
                </div>
                <div className="space-y-0.5">
                    {TIPOS_CHAPA.map((t) => (
                        <Casilla key={t.id} activa={f.chapa.includes(t.id)} onClick={() => alternar("chapa", t.id)} rotulo={t.rotulo} />
                    ))}
                </div>
                {f.chapa.length > 0 && <button type="button" onClick={() => cambiar("chapa", [])} className="text-[12px] font-semibold tono-accion">Quitar este filtro</button>}
            </Desplegable>

            {puestos > 0 && (
                <button type="button" onClick={limpiar}
                    className="inline-flex items-center gap-1.5 h-[34px] px-2.5 rounded-lg text-[12px] font-semibold text-muted-foreground hover:text-foreground hover:bg-accent">
                    <Eraser size={14} /> Limpiar
                </button>
            )}
        </div>
    );
}
