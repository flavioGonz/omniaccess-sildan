"use client";

import nextDynamic from "next/dynamic";

import { useFuncion } from "@/lib/funciones-cliente";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { AnimatePresence, motion } from "framer-motion";
import {
    X, ChevronLeft, ChevronRight, ChevronDown, Camera, ZoomIn, ZoomOut, Maximize2,
    Scan, Car, Home, ParkingSquare, ShieldAlert, Star, Search as Lupa,
    UserPlus, Radio, LogIn, LogOut, Image as IconoFoto, Video, Eye, EyeOff,
    PlayCircle, Download, Archive, ShieldBan, ScanFace, Sparkles, Activity, GalleryHorizontal, Cctv, Undo2, Share2, ScanSearch,
    Repeat, Siren, TriangleAlert, Wrench, Phone, CalendarClock,
} from "lucide-react";
import { rolEtiqueta } from "@/lib/roles-etiquetas";
import { Girando as Loader2 } from "@/components/brand/CargaOmni";
import { REQUERIDA_CORTA, REQUERIDA_POLICIA, esRequerida } from "@/lib/min-interior";
import { CartelRequerida } from "@/components/CartelRequerida";
import { cn } from "@/lib/utils";
import { ChapaMercosur } from "@/components/tracking/ChapaMercosur";
import { ContornoDeteccion } from "@/components/tracking/ContornoDeteccion";
import { montarVivo } from "@/lib/vivo";
import { cajaVehiculo, leerRecuadro } from "@/lib/deteccion";
import { leerChapa } from "@/lib/categoria-chapa";
import { getCarLogo } from "@/lib/car-logos";
import { datoDeCamara, useMarcasCamara } from "@/lib/marca-vehiculo";
import { fechaCorta, hora, horaSeg } from "@/lib/fechas";
import { CapaAnalisis } from "@/components/vision/CapaAnalisis";
import { PorqueDecision } from "@/components/eventos/PorqueDecision";
import { LogoSobreFoto } from "@/components/empresas/LogoSobreFoto";
import { useSiluetas } from "@/lib/use-siluetas";
import { useSiluetaDeFoto } from "@/lib/use-silueta-foto";
import { MarcaEstadia, RelojRodante, type AnclaEstadia } from "@/components/tracking/MarcaEstadia";
import type { Analisis } from "@/lib/vision-capa";
import { BotonVisor, Dato, ListaVision, Seccion } from "@/components/visor/FichaVisor";
import { leerDetalleRostro, calidadRostro } from "@/lib/monitor/rostro";
import { nombreCamara } from "@/lib/rostros";
import { TiraPasos, type PasoVisor } from "@/components/visor/TiraPasos";
import { PanelComportamiento, type ComportamientoVisor } from "@/components/visor/PanelComportamiento";
import { ComportamientoRostro } from "@/components/visor/ComportamientoRostro";
import { PerfilChapa } from "@/components/visor/PerfilChapa";
import { VerGrabacion, canalDe } from "@/components/video/VerGrabacion";
import { CompartirEvento } from "@/components/visor/CompartirEvento";
import { GrabacionVisor } from "@/components/visor/GrabacionVisor";
import { SeguimientoVivo } from "@/components/visor/SeguimientoVivo";
/* La búsqueda de parecidos entra sin SSR: se dibuja en un portal al <body> (pantalla completa) y
   un portal necesita el documento. Además pesa, y nadie la ve hasta que la pide. */
const BuscarParecidos = nextDynamic(() => import("@/components/visor/BuscarParecidos").then((m) => m.BuscarParecidos), { ssr: false });
import { describirObjeto } from "@/components/visor/FichaVisor";
import { chapaDe, esSinLectura, MarcaOmniVision, MarcaVerificacion, textoChapa } from "@/components/vision/ChapaReleida";
import { useClipEvento } from "@/lib/clip-evento";
import { AjusteVideoFicha } from "@/components/video/AjusteVideoFicha";
import { MiradaUnaVez } from "@/components/brand/Mirada";

export type CuadroAvistamiento = {
    plate: string;
    cameraName?: string | null;
    deviceId?: string | null;
    timestamp: string | Date;
    confidence?: number | null;
    reads?: number | null;
    snapshotUrl?: string | null;
    bbox?: string | null;
    /** GRANT | DENY | UNKNOWN. Lo que decidió el control de acceso, si hubo uno. */
    decision?: string | null;
    estado?: string | null;
    estDesde?: string | Date | null;
    estHasta?: string | Date | null;
    estCerrada?: boolean | null;

    /* ── Lo que trae un evento de acceso y no trae una lectura de seguimiento ──
     *
     * Están en el MISMO tipo a propósito. Un paso por la barrera y una lectura de una
     * cámara de calle son el mismo hecho contado con distinto detalle: "a esta hora, esta
     * chapa, en esta cámara". Tener dos tipos obliga a tener dos visores, y ahí empiezan a
     * separarse — que es exactamente lo que había: dos ventanas que mostraban lo mismo y
     * se veían como dos productos distintos.
     *
     * Lo que no se comparte es el SIGNIFICADO, y eso se resuelve al dibujar: un acceso
     * decidió si la barrera abría y por eso lleva permitido o denegado; una lectura
     * interior no decide nada. Los campos que no vienen simplemente no se dibujan.
     */

    /** ENTRY | EXIT. */
    direccion?: string | null;
    /** PLATE | FACE | TAG. Con qué se identificó. */
    tipoAcceso?: string | null;
    /**
     * Qué CLASE de equipo lo registró. Un portero o un terminal facial no tiene matrícula que
     * buscar: la ficha abre con el rostro y no con una chapa «SIN LEER» (18/11).
     */
    tipoEquipo?: string | null;
    /** Cuánto estuvo adentro, si esto es una salida y se pudo calcular. */
    permanenciaMs?: number | null;
    /** El rostro capturado, cuando el acceso fue por cara. */
    rostroUrl?: string | null;
    /** Qué tanto coincidió el rostro, de 0 a 100. */
    similitud?: number | null;
    /**
     * El renglón crudo `Marca: X, Color: Y, Tipo: Z` que escriben los equipos Hikvision.
     *
     * Se parsea acá y no en cada pantalla: hoy lo parsean tres, cada una con su función, y
     * las tres cortan por coma y por el primer dos puntos — o sea, el mismo código escrito
     * tres veces esperando a que alguien lo cambie en una sola.
     */
    detalles?: string | null;
};

/** Lo que los equipos dejan escrito en `details`, desarmado. */
export function leerDetalles(detalles?: string | null): Record<string, string> {
    if (!detalles) return {};
    const d: Record<string, string> = {};
    for (const parte of String(detalles).split(",")) {
        const i = parte.indexOf(":");
        if (i <= 0) continue;
        const k = parte.slice(0, i).trim();
        const v = parte.slice(i + 1).trim();
        if (k && v) d[k] = v;
    }
    return d;
}

/** Lo que se sabe del vehículo, tal como lo devuelve /api/tracking/recent. */
export type FichaMatricula = {
    marca?: string | null;
    modelo?: string | null;
    color?: string | null;
    tipo?: string | null;
    dueno?: {
        id?: string; nombre?: string | null; telefono?: string | null;
        unidad?: string | null; apartamento?: string | null; cochera?: string | null; rol?: string | null;
    } | null;
    vigilancia?: { etiqueta?: string | null; categoria?: string | null; color?: string | null; motivo?: string | null } | null;
    /** Un proveedor de un lote que viene en este vehículo (ServicioLote por chapa). */
    proveedor?: { tipo?: string | null; nombre?: string | null; lote?: string | null; cuando?: string | null; entra?: boolean } | null;
    /** La visita que estaba abierta a esa hora: a qué lote iba y hasta cuándo. */
    visita?: { tipo?: string | null; lote?: string | null; nombre?: string | null; empresa?: string | null; entra?: string; vence?: string; sale?: string | null } | null;
};

/**
 * Lo que el visor sabe ADEMÁS de la lectura, cuando quien lo abre lo consulta (el historial,
 * por /api/history/ficha): lo que vio OmniVision en la foto, la relectura de una NO_LEIDA y la
 * empresa. Todo opcional: las pantallas que no lo pasan ven el visor como siempre.
 */
export type DatosVisor = {
    /** La chapa con la que se armó la ficha (la releída, si `porRelectura`). */
    plate?: string | null;
    porRelectura?: boolean;
    ficha?: FichaMatricula | null;
    vision?: Analisis | null;
    relectura?: {
        estado: string; plate: string | null; confianza: number | null; vehiculo?: string | null;
        recorte?: string | null; chapa?: string | null; otras?: { plate: string; confianza: number }[];
        /** Dónde está la chapa en la foto (normalizado): se dibuja con las siluetas. */
        caja?: [number, number, number, number] | null;
    } | null;
    empresa?: { nombre: string; logo: string; transparente: boolean } | null;
    /** La decisión del evento de matrícula y por qué se tomó (`AccessEvent.porque`; null en uno anterior). */
    decision?: { decision: string; porque: unknown } | null;
    /** Los pasos de la chapa en los últimos días y cuándo se la ve (panel «Comportamiento»). */
    comportamiento?: ComportamientoVisor | null;
    /** Una lectura de omni-lpr: dónde está la chapa en su foto y cuántos cuadros la confirmaron. */
    lectura?: { bbox: string | null; reads: number | null; confianza: number | null } | null;
    /** Cómo se ve el vehículo de la chapa según OmniVision, y si esta lectura no se le parece (lib/perfil-vision). */
    perfilVision?: {
        lecturas: number; fuerte: boolean;
        color: { valor: string; veces: number; de: number } | null;
        carroceria: { valor: string; veces: number; de: number } | null;
        noSeParece: { color: string; carroceria: string } | null;
        esta: { color: string | null; carroceria: string | null } | null;
    } | null;
};

/**
 * Lo que el equipo escribió como marca cuando no la reconoció: «Brand 1723», «Unknown», un
 * código suelto. Dibujado como título parecía una marca de verdad.
 */
const SIN_DATO = /^(brand\s*)?\d+$|^unknown$|^desconocid[oa]$|^other$|^otro$|^vehicle$|^veh[ií]culo$/i;
const dato = (v?: string | null) => (v && !SIN_DATO.test(v.trim()) ? v : null);

/**
 * Visor del cuadro de un avistamiento.
 *
 * Una ventana inmersiva: la foto ocupa todo y los datos flotan sobre ella, fundidos con un
 * lavado del color del estado en vez de encerrados en paneles con marco. La versión
 * anterior funcionaba pero se veía como tres cajas negras apoyadas sobre una foto, y un
 * marco separa dos cosas — acá los datos y la imagen son lo mismo: son el evento.
 *
 * **El color lo pone el estado, no el diseño.** Un solo dato, `--visor-tono`, baja por CSS
 * a todo lo que está encendido: el lavado ambiental, el resplandor, la retícula sobre la
 * chapa, el anillo del cronómetro, el tilde de la placa. Cambiar de un vehículo conocido a
 * uno en lista negra cambia una variable y se tiñe la ventana entera.
 *
 * Y ese tono no es el del ejemplo del que salió este diseño. Ahí había dos estados,
 * "autorizado" en verde y "no reconocido" en rojo. **Una matrícula desconocida no es una
 * alarma**: en un barrio pasan todo el día repartos, visitas, remises y obreros, y pintar
 * de rojo cada uno enseña al operador a ignorar el rojo, que es exactamente lo que no se
 * quiere el día que el rojo importe. Lo desconocido va en gris — que es lo que se sabe:
 * nada. El rojo queda para la lista negra, el ámbar para el pedido de captura.
 *
 * Tres zonas, y cada una contesta una pregunta distinta:
 *
 *   IZQUIERDA   la ficha, empezando por la chapa dibujada como chapa. El operador está
 *               comparando lo que dice el sistema contra lo que ve en la foto, y en la
 *               foto hay una matrícula: mismo formato y misma separación hacen esa
 *               comparación directa.
 *
 *   SOBRE EL    el estado y el tiempo, anclados al recuadro de la chapa con una guía fina.
 *   VEHÍCULO    Con tres vehículos en cuadro, un rótulo flotando no dice de cuál habla.
 *
 *   DERECHA     los controles, en vertical y en cápsula de vidrio. Son lo único que no es
 *               dato, así que van del otro lado y en otra orientación.
 *
 * La superficie es oscura en los dos temas, y no es una excepción: acá el fondo no lo pone
 * la aplicación, lo pone la cámara.
 *
 * Se puede acercar. Una matrícula chica en un cuadro de calle es justo lo que hay que
 * mirar de cerca para saber si el lector acertó, y sin acercar no se distingue una B de
 * una 8. El zoom va al puntero — no al centro — porque lo que interesa casi nunca está en
 * el medio, y con la rueda, el doble clic o el pellizco. Al acercar, TODO lo demás se
 * apaga: el lavado, la ficha, los rótulos. Quien acerca vino a ver píxeles.
 */

/** Dónde se recuerda, en este navegador, si el riel de controles quedó desplegado. */
const RIEL_CLAVE = "visor.riel";
const ESCALA_MAX = 8;
const ESCALA_DOBLE_CLIC = 3;

/**
 * La proporción de la ventana. Tiene que coincidir con `.visor-ventana` en globals.css —
 * es el mismo número dicho de los dos lados, uno para dibujar el marco y otro para decidir
 * si la foto lo cubre a lo ancho o a lo alto.
 */
const AR_VENTANA = 16 / 9;

/** Que la imagen no se pueda arrastrar fuera de su propio marco. */
function acotar(pos: { x: number; y: number }, escala: number, caja: DOMRect | null) {
    if (!caja || escala <= 1) return { x: 0, y: 0 };
    const margenX = (caja.width * (escala - 1)) / 2;
    const margenY = (caja.height * (escala - 1)) / 2;
    return {
        x: Math.max(-margenX, Math.min(margenX, pos.x)),
        y: Math.max(-margenY, Math.min(margenY, pos.y)),
    };
}

// Las categorías canónicas de la lista de vigilancia; las viejas (negra/busca/vip) se aceptan
// por si llega una ficha de una instancia sin migrar.
const ICONO_VIGILANCIA: Record<string, any> = { BLACKLISTED: ShieldAlert, SEARCH: Lupa, WHITELISTED: Star, negra: ShieldAlert, busca: Lupa, vip: Star };
const esNegra = (c?: string | null) => c === "BLACKLISTED" || c === "negra";
const esBusca = (c?: string | null) => c === "SEARCH" || c === "busca";
const esVip = (c?: string | null) => c === "WHITELISTED" || c === "vip";

/**
 * De qué color se tiñe la ventana.
 *
 * El orden importa: la lista manda sobre el padrón. Un vehículo puede estar perfectamente
 * registrado Y estar en la lista negra — de hecho es el caso que más importa —, y ahí lo
 * que hay que ver es la lista, no el registro.
 */
function tonoDelEstado(fila: CuadroAvistamiento, ficha?: FichaMatricula | null) {
    const cat = ficha?.vigilancia?.categoria;
    if (esNegra(cat)) return "var(--mal)";
    // Denegado: el sistema miró y dijo que no. Eso sí es rojo — es un hecho, no una
    // ausencia de datos.
    if (fila.decision === "DENY") return "var(--mal)";
    if (esBusca(cat)) return "var(--aviso)";
    if (esVip(cat)) return "var(--quieto)";
    if (ficha?.dueno || ficha?.marca) return "var(--bien)";
    // Desconocida: no se sabe nada, y eso no es una alarma.
    return "var(--muted-foreground)";
}

/**
 * En qué momento de su historia está este vehículo.
 *
 * Cuatro, y cada uno se dice distinto porque son cosas distintas:
 *
 *   pasó          cruzó el encuadre y siguió. No tiene duración: tiene hora.
 *   llegó         acaba de estacionar y la estadía todavía no se consolidó. Un auto
 *                 detenido dos minutos puede ser alguien que baja a abrir un portón, así
 *                 que hasta que cruza el umbral del servidor es "llegó", no "estacionado".
 *   estacionado   lleva ahí lo suficiente como para que sea una estadía de verdad.
 *   se fue        la estadía se cerró. El reloj queda quieto en cuánto estuvo.
 *
 * El umbral que separa "llegó" de "estacionado" es `limiteMin`, y viene del servidor: es
 * el mismo con el que el barrendero decide que una estadía se consolidó. Sin él no se
 * puede afirmar la diferencia, así que no se afirma: queda en "estacionado".
 */
function momentoDeLaEstadia(fila: CuadroAvistamiento, limiteMin?: number | null) {
    // "Visto" no es "pasó". La cámara lo vio en un rincón del cuadro que no vigila y no
    // volvió a verlo el tiempo suficiente: decir que pasó seria afirmar un recorrido que
    // nadie observó.
    if (fila.estado === "VISTO") {
        return { clave: "visto" as const, etiqueta: "Visto", icono: Eye };
    }
    if (fila.estado !== "ESTACIONADO") {
        return { clave: "paso" as const, etiqueta: "Pasó", icono: Car };
    }
    if (fila.estCerrada) {
        return { clave: "fue" as const, etiqueta: "Se fue", icono: LogOut };
    }
    const desde = fila.estDesde ? new Date(fila.estDesde).getTime() : null;
    const recien = desde != null && limiteMin != null && (Date.now() - desde) < limiteMin * 60000;
    return recien
        ? { clave: "llego" as const, etiqueta: "Llegó", icono: LogIn }
        : { clave: "quieto" as const, etiqueta: "Estacionado", icono: ParkingSquare };
}

export function VisorCuadro({
    fila, ficha, onRegistrar, limiteMin,
    historial, cargandoHistorial,
    onGrabacion, hrefClip, onClip, onExportar, onListaNegra, enListaNegra, ocupadoLista,
    hayAnterior, haySiguiente, onAnterior, onSiguiente, onCerrar,
    datos, cargandoFicha, tapado,
}: {
    fila: CuadroAvistamiento;
    ficha?: FichaMatricula | null;
    /** OmniVision, relectura y empresa (ver DatosVisor). */
    datos?: DatosVisor | null;
    /** La ficha se está consultando: no decir «no figura en el padrón» antes de saberlo. */
    cargandoFicha?: boolean;
    /** Dar de alta esta matrícula. Sin esto, los campos vacíos solo informan. */
    onRegistrar?: (plate: string) => void;
    /**
     * Un cajón abierto desde el visor (el alta de la matrícula) va encima. El visor vive sobre
     * la capa de los paneles para poder abrirse desde una ficha en un cajón, así que el alta
     * quedaba DEBAJO, tapada. Mientras esto está prendido el visor baja una capa y deja el
     * teclado: Esc cierra el cajón, no el evento que se está registrando.
     */
    tapado?: boolean;
    /** Contra qué minutos se mide el anillo de la estadía. Sin esto el anillo barre el minuto. */
    limiteMin?: number | null;

    /**
     * Los pasos anteriores de esta chapa.
     *
     * Viene de afuera y no se pide acá: quien lo pide sabe si está mirando accesos, o
     * lecturas de calle, o las dos cosas. El visor sólo lo dibuja — y mientras no venga, la
     * solapa del historial no aparece, que es más honesto que una lista vacía.
     */
    historial?: PasoVisor[];
    cargandoHistorial?: boolean;

    /* Las acciones. Cada una se dibuja SÓLO si le pasan el manejador: un botón que no hace
       nada es peor que no tenerlo, porque el operador lo aprieta igual y aprende que la
       pantalla a veces no responde. */
    onGrabacion?: () => void;
    hrefClip?: string | null;
    /** Si viene, "Clip" abre el diálogo (qué trae, cambiarlo, mandarlo por WhatsApp) en vez de bajar directo. */
    onClip?: () => void;
    onExportar?: () => void;
    onListaNegra?: () => void;
    enListaNegra?: boolean;
    ocupadoLista?: boolean;

    hayAnterior?: boolean;
    haySiguiente?: boolean;
    onAnterior?: () => void;
    onSiguiente?: () => void;
    onCerrar: () => void;
}) {
    // La cochera del dueño, sólo con «Plazas de parking» prendida (función de LPR).
    const plazasOn = useFuncion("LPR_PLAZAS");
    const [escala, setEscala] = useState(1);
    const [pos, setPos] = useState({ x: 0, y: 0 });
    const [verContorno, setVerContorno] = useState(true);
    /**
     * Las siluetas de OmniVision encima de la foto. La misma preferencia que las miniaturas del
     * historial (lib/use-siluetas): apagarlas acá las apaga también atrás.
     */
    const [verSiluetas, setVerSiluetas] = useSiluetas();
    const vision = datos?.vision && datos.vision.objetos?.length ? datos.vision : null;
    const pv = datos?.perfilVision || null;
    const [copiada, setCopiada] = useState(false);
    /**
     * Sin nada encima. Mirando el vivo (o una foto) a veces lo que estorba es la ficha, la
     * cápsula, los lavados y los botones: con H (o el ojo tachado) se va todo y queda la imagen
     * limpia; con H, Esc o el botón chico de la esquina vuelve.
     */
    const [limpio, setLimpio] = useState(false);
    /** Qué consulta está abierta: la tira de pasos anteriores o el panel de comportamiento. */
    const [panel, setPanel] = useState<null | "pasos" | "comportamiento">(null);
    /** Un paso anterior mostrado en grande en lugar de la foto del evento (desde la tira o el panel). */
    const [pasoViendo, setPasoViendo] = useState<PasoVisor | null>(null);
    /** El visor completo de la cámara (vivo con sus controles, o la grabación de este instante). */
    const [abrirCamara, setAbrirCamara] = useState<null | "live" | "rec">(null);
    /** El diálogo para mandar el evento por WhatsApp o Telegram. */
    const [compartir, setCompartir] = useState(false);
    /**
     * Si la cámara graba en un NVR: entonces la grabación se mira ACÁ, en el lugar de la foto
     * (GrabacionVisor). Sin canal, se usa lo que haya traído quien abrió el visor (`onGrabacion`),
     * y si tampoco, no hay botón: un botón de grabación sin grabación no se dibuja.
     */
    const [hayGrabacion, setHayGrabacion] = useState(false);
    useEffect(() => {
        if (!fila.deviceId) { setHayGrabacion(false); return; }
        let vivo = true;
        canalDe(fila.deviceId).then((c) => { if (vivo) setHayGrabacion(c.ch != null); });
        return () => { vivo = false; };
    }, [fila.deviceId]);
    /**
     * La proporcion de la foto. Arranca en 16:9 — que es lo que entrega cualquier camara
     * de seguridad — y se corrige con la medida real en cuanto la imagen carga. Arrancar
     * en un valor razonable evita el salto de un cuadro sin proporcion a uno con ella.
     */
    const [proporcion, setProporcion] = useState(AR_VENTANA);
    /** Qué se está mirando: el cuadro guardado o lo que la cámara ve ahora. */
    const [modo, setModo] = useState<"foto" | "vivo" | "grabacion">("foto");
    /*
     * El video del evento, en loop sobre la foto, también en la ficha LPR (21/10, Nico: «tenemos varias
     * ventanas modales, LPR, intrusión…»): era la única sin él. Mismo clip, misma preferencia (V acá,
     * C en las otras, que acá ya marca el lector) y mismo ajuste de segundos que las demás.
     * Mientras corre, el recuadro de la chapa y las siluetas se apagan: son de la foto, y sobre un
     * auto que se mueve marcarían el lugar equivocado.
     */
    const conPaso = !!pasoViendo?.foto;
    const idClip = fila.deviceId ? `lpr-${fila.deviceId}-${new Date(fila.timestamp).getTime()}-${fila.plate}` : null;
    const clipEv = useClipEvento({ id: idClip, deviceId: fila.deviceId, instante: fila.timestamp, activo: hayGrabacion && modo === "foto" && !conPaso });
    const enVideo = clipEv.clipOn && clipEv.clip.estado === "listo" && clipEv.clipVisible && modo === "foto" && !conPaso;
    /** El cajón del clip de la grabación: se abre desde la barra del reproductor o desde los íconos de arriba. */
    const [clip, setClip] = useState(false);
    /** Buscar lo que se ve en la foto en todas las cámaras (recorte → OmniVision / NVR). */
    const [parecidos, setParecidos] = useState(false);
    /** La grabación de OTRA cámara, abierta desde un resultado de «Buscar parecidos». */
    const [grabacionDe, setGrabacionDe] = useState<{ deviceId: string; ms: number; camara: string } | null>(null);
    useEffect(() => { if (modo !== "grabacion") setClip(false); }, [modo]);
    // El cajón del clip entra por la derecha del reproductor: con la ficha y la barra de arriba a la
    // vista, se le encimarían. Mientras está abierto, la vista queda limpia.
    useEffect(() => { if (clip) setLimpio(true); }, [clip]);
    const [vivoListo, setVivoListo] = useState(false);
    /**
     * La proporción del VIDEO en vivo (19/10, Nico mandó la captura del vivo con marcos alrededor).
     * La caja tomaba la proporción de la FOTO del evento, y la foto de una lectora no tiene la del
     * flujo en vivo (la de LPR Salida trae abajo la franja de texto de la cámara, más alta): la caja
     * quedaba más angosta que la ventana y el video, encajado adentro, además dejaba franjas arriba
     * y abajo. Con la proporción del video, un vivo 16:9 llena la ventana a sangre.
     */
    const [proporcionVivo, setProporcionVivo] = useState<number | null>(null);
    /** HD (flujo principal) o SD (secundario, liviano), como el botón del visor de intrusión. */
    const [calidad, setCalidad] = useState<"hd" | "sd">("hd");
    const [avisoCalidad, setAvisoCalidad] = useState(0);
    useEffect(() => { if (!avisoCalidad) return; const t = setTimeout(() => setAvisoCalidad(0), 1200); return () => clearTimeout(t); }, [avisoCalidad]);
    /** Siguiendo a otra cámara con el seguimiento visual (null = la del evento). */
    /* El rastro del seguimiento en vivo (15/12, Nico: «estiliza al cambiar a cámaras de seguimiento,
       y permite volver atrás»). Antes se recordaba una sola cámara: de la tercera sólo se podía
       volver a la del evento. Ahora queda el camino entero, y «atrás» deshace de a un paso. */
    const [camPila, setCamPila] = useState<{ id: string; nombre: string }[]>([]);
    const camVivo = camPila[camPila.length - 1] || null;
    const seguirCamara = (c: { id: string; nombre: string }) => setCamPila((pila) => {
        if (c.id === fila.deviceId) return [];
        const ya = pila.findIndex((x) => x.id === c.id);
        return ya >= 0 ? pila.slice(0, ya + 1) : [...pila, c];   // volver a una del camino lo corta ahí
    });
    const camAtras = () => setCamPila((pila) => pila.slice(0, -1));
    const vivoRef = useRef<HTMLVideoElement | null>(null);
    const marco = useRef<HTMLDivElement | null>(null);
    /** La caja de la imagen: mas chica que la ventana cuando la foto no es 16:9. */
    const cajaImg = useRef<HTMLDivElement | null>(null);
    const arrastre = useRef<{ x: number; y: number; px: number; py: number; movio: boolean } | null>(null);
    const pellizco = useRef<number | null>(null);

    const acercado = escala > 1.01;
    const recuadro = leerRecuadro(fila.bbox);
    /* El riel de controles, plegado (ver «DERECHA» más abajo). Se abre y se cierra SÓLO con su
       pestaña, y queda como se lo dejó (se recuerda en este navegador). La primera versión se
       desplegaba sola al pasarle el mouse y Nico la devolvió el mismo día: «se estira y contrae sin
       mucho control, queda raro, más sólido». Con la imagen acercada queda abierto: ahí están
       alejar y volver al tamaño original. */
    const [rielFijo, setRielFijo] = useState(false);
    useEffect(() => { try { if (localStorage.getItem(RIEL_CLAVE) === "1") setTimeout(() => setRielFijo(true), 0); } catch { /* sin almacenamiento: plegado */ } }, []);
    const alternarRiel = () => setRielFijo((v) => { try { localStorage.setItem(RIEL_CLAVE, v ? "0" : "1"); } catch { /* idem */ } return !v; });
    const rielAbierto = rielFijo || acercado;
    /** Lo que está prendido y, con el riel plegado, no se ve: se cuenta en la pestaña. */
    const rielPrendidos = (clipEv.clipOn ? 1 : 0) + (verContorno && recuadro ? 1 : 0) + (verSiluetas && vision ? 1 : 0);

    const reiniciar = useCallback(() => { setEscala(1); setPos({ x: 0, y: 0 }); }, []);

    /** La proporción real de la foto, de donde venga. */
    /** La foto que ya terminó de cargar: la mirada corre sobre ella, no sobre el hueco mientras baja. */
    const [fotoCargada, setFotoCargada] = useState<string | null>(null);
    const medir = useCallback((i: HTMLImageElement) => {
        if (i.naturalWidth && i.naturalHeight) { setProporcion(i.naturalWidth / i.naturalHeight); setFotoCargada(i.getAttribute("src")); }
    }, []);

    // Cada foto se abre sin acercar: heredar el zoom de la anterior desorienta.
    useEffect(() => { reiniciar(); setProporcion(AR_VENTANA); setModo("foto"); setLimpio(false); setPasoViendo(null); }, [fila.snapshotUrl, reiniciar]);
    // Al pasar a un paso anterior (o volver), la foto es otra: se abre sin acercar y se vuelve a medir.
    useEffect(() => { reiniciar(); setProporcion(AR_VENTANA); }, [pasoViendo?.foto, reiniciar]);

    /**
     * Acerca manteniendo quieto el punto que está bajo el puntero.
     * Escalar sobre el centro hace que lo que se quería mirar se escape del marco.
     */
    const zoomEn = useCallback((nueva: number, clienteX?: number, clienteY?: number) => {
        const caja = cajaImg.current?.getBoundingClientRect() || null;
        const destino = Math.max(1, Math.min(ESCALA_MAX, nueva));
        setPos((p) => {
            if (destino <= 1) return { x: 0, y: 0 };
            if (!caja || clienteX == null || clienteY == null) return acotar(p, destino, caja);
            const cx = clienteX - (caja.left + caja.width / 2);
            const cy = clienteY - (caja.top + caja.height / 2);
            const k = destino / (escala || 1);
            return acotar({ x: cx - (cx - p.x) * k, y: cy - (cy - p.y) * k }, destino, caja);
        });
        setEscala(destino);
    }, [escala]);

    /**
     * Acercar la chapa, de una. Es la razón por la que se abre este visor nueve de cada
     * diez veces, y a mano son tres gestos: acercar, encontrarla y centrarla.
     */
    const irALaChapa = useCallback(() => {
        const caja = cajaImg.current?.getBoundingClientRect();
        if (!recuadro || !caja) return;
        // Que la chapa ocupe alrededor de un tercio del ancho del marco.
        const destino = Math.max(1, Math.min(ESCALA_MAX, 0.34 / recuadro.w));
        const cx = (recuadro.x + recuadro.w / 2 - 0.5) * caja.width;
        const cy = (recuadro.y + recuadro.h / 2 - 0.5) * caja.height;
        setEscala(destino);
        setPos(acotar({ x: -cx * destino, y: -cy * destino }, destino, caja));
    }, [recuadro]);

    /**
     * El vivo de la cámara, dentro del mismo visor.
     *
     * Una captura contesta "qué pasó"; el vivo contesta "qué está pasando", que es la
     * pregunta siguiente y hasta ahora obligaba a irse a otra pantalla — perdiendo de paso
     * la ficha y la chapa que se estaban mirando. Van las dos en la misma ventana y se
     * alterna con un botón.
     *
     * El flujo se monta sólo cuando se lo pide: abrir el visor de un evento de hace tres
     * días no tiene por qué levantar un RTSP.
     */
    const idVivo = camVivo?.id || fila.deviceId;
    useEffect(() => { if (modo !== "vivo") setCamPila([]); }, [modo]);
    useEffect(() => { setCamPila([]); }, [fila.deviceId]);
    useEffect(() => {
        if (modo !== "vivo") return;
        const v = vivoRef.current;
        if (!v || !idVivo) return;
        setVivoListo(false);
        setProporcionVivo(null);
        const alAndar = () => setVivoListo(true);
        const medirVivo = () => { if (v.videoWidth && v.videoHeight) setProporcionVivo(v.videoWidth / v.videoHeight); };
        v.addEventListener("playing", alAndar);
        v.addEventListener("loadedmetadata", medirVivo);
        v.addEventListener("resize", medirVivo);
        const cortar = montarVivo(v, idVivo, 4, calidad);
        return () => { v.removeEventListener("playing", alAndar); v.removeEventListener("loadedmetadata", medirVivo); v.removeEventListener("resize", medirVivo); cortar(); };
    }, [modo, idVivo, calidad]);

    /**
     * Ir a mirar si el vehículo sigue ahí.
     *
     * El estado que muestra la cápsula sale de la última vez que la cámara lo vio, y entre
     * que un auto se va y que el sistema se entera pasan minutos — irse no genera ninguna
     * lectura. Para lo que se mira de pasada alcanza; para cuando alguien está por llamar
     * al dueño o por anotar una novedad, no. Esto pide un cuadro AHORA y pregunta.
     *
     * Las tres respuestas son tres, no dos: sigue, se fue, y **no se pudo mirar**. La
     * tercera se dice como lo que es, porque confundirla con "se fue" haría que el sistema
     * diera por retirado a un vehículo que está ahí.
     */
    const [verificando, setVerificando] = useState(false);
    const [veredicto, setVeredicto] = useState<{ tono: "bien" | "mal" | "aviso"; texto: string } | null>(null);

    const verificar = useCallback(async () => {
        setVerificando(true);
        setVeredicto(null);
        try {
            const r = await fetch("/api/tracking/stays/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ plate: fila.plate }),
            });
            const j = await r.json().catch(() => ({}));
            if (j?.resultado === "sigue") setVeredicto({ tono: "bien", texto: j.mensaje });
            else if (j?.resultado === "se_fue") setVeredicto({ tono: "mal", texto: j.mensaje });
            else if (j?.resultado === "cerrada") setVeredicto({ tono: "aviso", texto: j.mensaje });
            else setVeredicto({ tono: "aviso", texto: j?.mensaje || j?.error || "No se pudo mirar la cámara." });
        } catch (e: any) {
            setVeredicto({ tono: "aviso", texto: e?.message || "No se pudo consultar." });
        } finally {
            setVerificando(false);
        }
    }, [fila.plate]);

    /** La chapa que se muestra: la de la cámara o, en una NO_LEIDA, la que leyó OmniVision. */
    const chapaVisor = chapaDe(fila.plate, datos?.relectura);
    const copiar = useCallback(() => {
        try { navigator.clipboard?.writeText(chapaVisor.plate || fila.plate); setCopiada(true); setTimeout(() => setCopiada(false), 1600); } catch { }
    }, [fila.plate, chapaVisor.plate]);

    useEffect(() => {
        const tecla = (e: KeyboardEvent) => {
            // Con el visor completo de la cámara abierto encima, las teclas son de él.
            if (tapado || abrirCamara || compartir || clip || parecidos || grabacionDe) return;
            if (e.key === "Backspace" && modo === "vivo" && camPila.length && !(e.target as HTMLElement)?.closest?.("input,textarea,[contenteditable]")) { e.preventDefault(); camAtras(); return; }
            if (e.key === "Escape") {
                // Esc deshace de a una cosa, de la más nueva a la más vieja: no cierra el evento
                // de golpe estando en un paso anterior o con un panel abierto.
                if (acercado) { reiniciar(); return; }
                if (pasoViendo) { setPasoViendo(null); return; }
                if (panel) { setPanel(null); return; }
                if (modo !== "foto") { setModo("foto"); setLimpio(false); return; }
                if (limpio) { setLimpio(false); return; }
                onCerrar();
                return;
            }
            if (e.key === "h" || e.key === "H") { setLimpio((v) => !v); return; }
            // En la grabación, las flechas, el espacio y la E son del reproductor (GrabacionVisor).
            if (modo === "grabacion") return;
            if (e.key === "ArrowLeft" && hayAnterior && !acercado) onAnterior?.();
            if (e.key === "ArrowRight" && haySiguiente && !acercado) onSiguiente?.();
            if (e.key === "+" || e.key === "=") zoomEn(escala * 1.5);
            if (e.key === "-" || e.key === "_") zoomEn(escala / 1.5);
            if (e.key === "0") reiniciar();
            if (e.key === "c" || e.key === "C") setVerContorno((v) => !v);
            if ((e.key === "v" || e.key === "V") && hayGrabacion) clipEv.cambiarClip(!clipEv.clipOn);
            if ((e.key === "o" || e.key === "O") && vision) setVerSiluetas(!verSiluetas);
            if ((e.key === "p" || e.key === "P") && recuadro) irALaChapa();
        };
        window.addEventListener("keydown", tecla);
        return () => window.removeEventListener("keydown", tecla);
    }, [hayAnterior, haySiguiente, onAnterior, onSiguiente, onCerrar, acercado, escala, zoomEn, reiniciar, irALaChapa, recuadro, vision, verSiluetas, setVerSiluetas, abrirCamara, compartir, pasoViendo, panel, limpio, modo, clip, parecidos, grabacionDe, tapado, camPila.length, hayGrabacion, clipEv.clipOn]);

    // La rueda se escucha a mano y no con onWheel: React lo registra como pasivo y no
    // deja frenar el desplazamiento de la página detrás del visor.
    useEffect(() => {
        const el = marco.current;
        if (!el) return;
        const rueda = (e: WheelEvent) => {
            e.preventDefault();
            zoomEn(escala * (e.deltaY < 0 ? 1.18 : 1 / 1.18), e.clientX, e.clientY);
        };
        el.addEventListener("wheel", rueda, { passive: false });
        return () => el.removeEventListener("wheel", rueda);
    }, [escala, zoomEn]);

    /**
     * Dónde va la cápsula del estado y el tiempo.
     *
     * Sobre el VEHÍCULO, no sobre la matrícula. Pegada a la chapa tapaba justo lo que se
     * vino a mirar, y además quedaba a la altura de la parrilla, que no es donde uno espera
     * el nombre de una cosa: un rótulo se pone arriba del objeto que nombra.
     *
     * La distancia se mide en ALTURAS DE LA CHAPA LEÍDA, no en fracciones fijas del cuadro.
     * Una matrícula mide 13 cm, así que siete alturas son unos 90 cm por encima de ella:
     * más o menos el techo de un auto. Y como la chapa se ve más chica cuanto más lejos
     * está, la cápsula se aleja menos en los autos del fondo y más en los de adelante,
     * sola. Nada de esto necesita calibración ni supone que la chapa mire de frente: es un
     * desplazamiento, no una medición, y si cae diez centímetros arriba o abajo no afirma
     * nada falso.
     */
    const ALTURAS_SOBRE_EL_AUTO = 7;

    const conf = typeof fila.confidence === "number" ? Math.round(fila.confidence * 100) : null;
    const momento = new Date(fila.timestamp);
    const tonoConf = conf == null ? "text-white/30" : conf >= 85 ? "visor-bien" : conf >= 65 ? "visor-aviso" : "visor-mal";

    const estacionado = fila.estado === "ESTACIONADO";
    const cerrada = !!fila.estCerrada;
    const dueno = ficha?.dueno;
    const vig = ficha?.vigilancia;
    const IconoVig = vig?.categoria ? (ICONO_VIGILANCIA[vig.categoria] || ShieldAlert) : null;
    const conocida = !!(ficha?.dueno || ficha?.marca);
    /*
     * Quién es, sobre la silueta del vehículo (27/11): en lugar de «hatchback 95 %», el residente y
     * su lote, el proveedor, la visita o la lista negra; y si no se lo conoce, que se diga.
     */
    const quienCapa = cargandoFicha ? null
        : vig?.categoria === "BLACKLISTED" ? { texto: vig.etiqueta || "Lista negra", color: "#f87171" }
            : dueno?.nombre ? { texto: [dueno.nombre, dueno.unidad].filter(Boolean).join(" · "), color: "#6ee7b7" }
                : ficha?.proveedor ? { texto: ["Proveedor", ficha.proveedor.tipo, ficha.proveedor.lote].filter(Boolean).join(" · "), color: "#7dd3fc" }
                    : ficha?.visita ? { texto: ["Visita", ficha.visita.lote].filter(Boolean).join(" · "), color: "#fcd34d" }
                        : { texto: "No está en el padrón", color: "rgba(248,250,252,0.7)" };
    /*
     * La chapa dibujada con la forma de siempre (la matrícula Mercosur bajo el recuadro): la releída
     * por OmniVision, o si no, la del lector (PlateRect del ANPR o el recuadro de omni-lpr). Antes la
     * del lector iba aparte, como un segundo recuadro con otro rótulo, y la chapa salía dos veces.
     */
    const chapaCapa = datos?.relectura?.plate && datos.relectura.caja ? { plate: datos.relectura.plate, caja: datos.relectura.caja }
        : recuadro && fila.plate ? { plate: fila.plate, caja: [recuadro.x, recuadro.y, recuadro.x + recuadro.w, recuadro.y + recuadro.h] as [number, number, number, number] }
            : null;

    /**
     * Marca, modelo y color: primero lo del padrón, después lo que vio la cámara.
     *
     * El padrón es lo que alguien cargó a mano y verificó; el renglón `Marca: X` lo escribe
     * el equipo Hikvision con lo que reconoció en ese cuadro. Cuando los dos existen gana
     * el padrón — y se marca de dónde salió cada dato, porque "Peugeot gris" cargado por
     * el administrador y "Peugeot gris" adivinado por una cámara no valen lo mismo.
     */
    useMarcasCamara();
    const meta = useMemo(() => leerDetalles(fila.detalles), [fila.detalles]);
    /** La leyó omni-lpr (RTSP Detect), no el ANPR de la cámara. */
    const porOmniLpr = /rtsp|omni/i.test(String(meta.Metodo || ""));
    // La marca y el modelo de la cámara sólo con LPR_MARCAS prendida: fallan seguido (lib/marca-vehiculo).
    const marca = ficha?.marca || datoDeCamara(dato(meta.Marca));
    const modelo = ficha?.modelo || datoDeCamara(dato(meta.Modelo));
    const color = ficha?.color || dato(meta.Color);
    // SEDAN es el tipo por defecto del padrón (432 de 442 en el lab): si OmniVision sabe la carrocería, no se contradice con un dato que nadie cargó.
    const tipoVeh = (ficha?.tipo && !(ficha.tipo === "SEDAN" && pv?.carroceria) ? ficha.tipo : null) || dato(meta.Tipo);
    const deLaCamara = !ficha?.marca && !!datoDeCamara(dato(meta.Marca));

    const logo = getCarLogo(marca);
    /**
     * De quién es la chapa, para decirlo en grande (15/12): el residente, el proveedor de un lote o
     * la visita. Null: nadie del padrón la reconoce.
     */
    const dueno_ = ficha?.dueno || null;
    type Renglon = { I: React.ComponentType<{ size?: number; className?: string }>; t: string };
    const renglonesDe = (xs: (Renglon | null)[]): Renglon[] => xs.filter((r): r is Renglon => !!r);
    const quien: { titulo: string; rol: string; tono: "bien" | "info" | "aviso"; lote: string | null; iniciales?: string; icono?: React.ComponentType<{ size?: number }>; renglones: Renglon[] } | null = dueno_ ? {
        titulo: dueno_.nombre || "Sin nombre", rol: rolEtiqueta(dueno_.rol) || "Residente", tono: "bien", iniciales: iniciales(dueno_.nombre),
        lote: [dueno_.unidad, dueno_.apartamento].filter(Boolean).join(" · ") || null,
        renglones: renglonesDe([dueno_.telefono ? { I: Phone, t: dueno_.telefono } : null, plazasOn ? { I: ParkingSquare, t: dueno_.cochera ? `Cochera ${dueno_.cochera}` : "Cochera sin asignar" } : null]),
    } : ficha?.proveedor ? {
        titulo: ficha.proveedor.nombre || ficha.proveedor.tipo || "Proveedor", rol: `Proveedor${ficha.proveedor.tipo ? ` · ${ficha.proveedor.tipo}` : ""}`, tono: "info", icono: Wrench,
        lote: ficha.proveedor.lote || null,
        renglones: renglonesDe([ficha.proveedor.cuando ? { I: CalendarClock, t: ficha.proveedor.cuando } : null, { I: ShieldAlert, t: ficha.proveedor.entra ? "Entra solo en su horario" : "Identificado, sin entrada propia" }]),
    } : ficha?.visita ? {
        titulo: ficha.visita.nombre || ficha.visita.empresa || ficha.visita.tipo || "Visita", rol: `Visita${ficha.visita.tipo ? ` · ${ficha.visita.tipo}` : ""}`, tono: "aviso", icono: UserPlus,
        lote: ficha.visita.lote ? `a ${ficha.visita.lote}` : null,
        renglones: [{ I: CalendarClock, t: ficha.visita.sale ? `Salió ${hora(new Date(ficha.visita.sale))}` : ficha.visita.vence ? `Hasta las ${hora(new Date(ficha.visita.vence))}` : "Visita abierta" }],
    } : null;
    const tono = tonoDelEstado(fila, ficha);
    const momentoEst = momentoDeLaEstadia(fila, limiteMin);

    /** Un acceso es un hecho distinto de una lectura: decidió si la barrera abría. */
    const esAcceso = !!fila.decision;
    const salida = fila.direccion === "EXIT";
    const rostro = fila.rostroUrl || meta.FaceImage || null;
    /*
     * Un evento de ROSTRO (14/11, Nico: «es una ventana modal que muestra el evento face, pero con
     * temática LPR»). El visor nació para matrículas y a un acceso por cara le dibujaba igual la
     * chapa («SIN LEER»), la marca («SIN MARCA») y «esta matrícula no está en el padrón»: tres
     * cosas que no existen en ese evento, y la cara —que es el evento— en un cuadrito al lado.
     * Con un acceso por rostro la ficha es la de una PERSONA: su cara en grande, quién es o cómo la
     * conoce el sistema, cuánto se parece al padrón y qué tan buena salió la captura.
     */
    const esRostro = String(fila.tipoAcceso || "").toUpperCase() === "FACE";
    /*
     * Los equipos que miran personas, no vehículos. En uno de estos la ficha abre con el rostro
     * aunque el evento no sea un acceso por cara: un paso detectado por OmniVision frente al
     * portero mostraba «SIN LEER / SIN MARCA / esta matrícula no está en el padrón», tres renglones
     * hablando de algo que en ese equipo no existe. Si además hubo una chapa leída, se muestra
     * igual debajo: un auto frente al portero se lee y eso sigue valiendo.
     */
    const equipoDePersonas = ["DOOR_INTERCOM", "ACCESS_CONTROL", "FACE_TERMINAL"].includes(String(fila.tipoEquipo || ""));
    const abreConRostro = esRostro || equipoDePersonas;
    const dr = useMemo(() => (esRostro ? leerDetalleRostro(fila.detalles) : null), [esRostro, fila.detalles]);
    const calidadCara = dr ? calidadRostro(dr.deteccion, dr.caraFrac) : null;
    /** El nombre de la cámara como se lee: en la base está con las entidades de HTML («Ext. -&gt; Cairoli»). */
    const camNombre = nombreCamara(fila.cameraName);

    /**
     * Los pasos anteriores, de las dos fuentes: los que trajo quien abrió el visor (en el
     * historial, lo cargado en la tabla, que incluye las cámaras de calle) y los de los últimos
     * días que trae la ficha del servidor (accesos, con foto). Se juntan sin repetir: el mismo
     * acceso viene de los dos lados, con id «a_<id>» en la tabla.
     */
    const pasos = useMemo<PasoVisor[]>(() => {
        const comp = datos?.comportamiento?.pasos || [];
        const ids = new Set(comp.map((p) => p.id));
        const segundos = new Set(comp.map((p) => Math.floor(+new Date(p.momento) / 1000)));
        const lista: PasoVisor[] = comp.filter((p) => !p.actual);
        for (const h of historial || []) {
            const id = h.id?.replace(/^a_/, "");
            if (id && ids.has(id)) continue;
            if (segundos.has(Math.floor(+new Date(h.momento) / 1000))) continue;
            lista.push(h);
        }
        return lista.sort((a, b) => +new Date(b.momento) - +new Date(a.momento));
    }, [datos?.comportamiento, historial]);
    const hayPasos = !!historial || !!datos?.comportamiento;
    const comportamiento = datos?.comportamiento && datos.comportamiento.pasos.length ? datos.comportamiento : null;

    /** Lo que la cámara LPR dijo del vehículo (no el padrón): se muestra aparte, con su origen. */
    const vehiculoCamara = [dato(meta.Marca), dato(meta.Modelo), dato(meta.Color), dato(meta.Tipo)].filter(Boolean).join(" · ");
    const sentido = esAcceso
        ? (salida ? "Salida" : fila.direccion === "ENTRY" ? "Entrada" : "Acceso")
        : momentoEst.etiqueta;
    /** Mirando un paso anterior: la foto es otra y lo que se dibuja encima (chapa, siluetas, cápsula) es del evento. */
    const enPaso = !!pasoViendo?.foto;
    const fotoUrl = enPaso ? pasoViendo!.foto! : (fila.snapshotUrl || "");
    /* La grabación se mira limpia, como el vivo: el reproductor trae su propia barra. */
    const verGrabacion = hayGrabacion ? () => { setPasoViendo(null); reiniciar(); setModo("grabacion"); setLimpio(true); } : onGrabacion;

    /** Lo que sale al compartir: lo mismo que dice la ficha, en renglones (sin lo que no se sabe). */
    const textoCompartir = useMemo(() => {
        const chapaTexto = chapaVisor.omni ? `${textoChapa(chapaVisor)} (la cámara no la leyó; la leyó OmniVision)` : chapaVisor.plate || "sin leer";
        const lineas = [
            `${sentido}${fila.decision === "DENY" ? " · no abrió" : fila.decision === "GRANT" ? " · abrió" : ""} · ${fechaCorta(momento)} ${horaSeg(momento)}`,
            `Matrícula ${chapaTexto}${[marca, color].filter(Boolean).length ? ` · ${[marca, color].filter(Boolean).join(" ")}` : ""}`,
            dueno?.nombre ? `${dueno.nombre}${[dueno.unidad, dueno.apartamento].filter(Boolean).length ? ` · ${[dueno.unidad, dueno.apartamento].filter(Boolean).join(" ")}` : ""}` : (cargandoFicha ? "" : "No figura en el padrón"),
            ficha?.visita ? `Visita${ficha.visita.lote ? ` a ${ficha.visita.lote}` : ""}${ficha.visita.nombre ? ` · ${ficha.visita.nombre}` : ""}` : "",
            vig ? `Lista: ${vig.etiqueta || vig.categoria}` : "",
            vision ? `OmniVision: ${vision.objetos.slice(0, 4).map((o) => describirObjeto(o)).join("; ")}` : "",
        ].filter(Boolean);
        return { titulo: `📷 ${nombreCamara(fila.cameraName) || "Cámara"}`, lineas };
    }, [datos, fila, sentido, momento, marca, color, dueno, cargandoFicha, ficha, vig, vision, chapaVisor]);

    /**
     * La cápsula del estado y el tiempo.
     *
     * Se arma una sola vez y se dibuja en uno de dos lugares, según haya o no recuadro:
     * anclada al vehículo cuando se sabe dónde está, y arriba al centro cuando no.
     *
     * Ese segundo caso era, hasta acá, ningún caso: la cápsula sólo existía si había
     * `bbox`, así que en todos los avistamientos viejos y en todo lo que llega desde el
     * historial —que no traía el recuadro— el visor abría sin estado y sin cronómetro. Y
     * el estado no depende del recuadro: que no se sepa DÓNDE está el auto no quiere decir
     * que no se sepa que estacionó hace cuarenta minutos.
     */
    /*
     * La cápsula sobre la foto, sólo para un estacionado (19/10, Nico: «el chip dentro de la foto
     * que dice Entró, con la hora, no debe estar ahí, retíralo»). En un acceso repetía lo que ya
     * dice el título —sentido, «no abrió» y la hora— y tapaba el auto. En un estacionado es otra
     * cosa: el cronómetro de cuánto lleva, que no está en ningún otro lado.
     */
    const conCapsula = estacionado;
    /** El botón de la lista negra: va en el padrón, al lado de Registrar (o debajo del dueño). */
    const listaNegraBoton = onListaNegra ? (
        <BotonVisor icono={ShieldBan} onClick={onListaNegra} peligro encendida={enListaNegra} ocupada={ocupadoLista}
            title={enListaNegra ? "Sacar de la lista negra: vuelve a decidir la credencial y el modo LPR; si tiene credencial vuelve a la lista blanca de las lectoras" : "Lista negra: toda lectura se registra DENEGADA (aunque tenga credencial), va a la lista negra de las lectoras, el monitor la muestra en rojo y avisa"}>
            {enListaNegra ? "Quitar de la lista" : "Lista negra"}
        </BotonVisor>
    ) : null;
    /** Lo que acompaña al tiempo: la lista de vigilancia si está, o si figura en el padrón. */
    // Confirmada por el Ministerio (entra sola a la lista negra con esa etiqueta: lib/min-interior).
    const requerida = esNegra(vig?.categoria) && esRequerida(vig?.etiqueta, vig?.motivo);
    /**
     * En el rótulo sobre la foto va el NOMBRE de la lista, no su etiqueta (13/11, Nico: «el mensaje
     * está repetido, y en la foto dibujado desfasado, no se lee completo»). La etiqueta de una
     * entrada puede ser una frase entera («Sospechoso: marcado desde el vivo de…») que ya está
     * escrita arriba, en la cápsula; repetida en el rótulo se salía del cuadro.
     */
    const subEstadia = vig ? (requerida ? REQUERIDA_CORTA : esNegra(vig.categoria) ? "Lista negra" : esBusca(vig.categoria) ? "Lista Amarilla" : esVip(vig.categoria) ? "VIP" : vig.etiqueta || "")
        : cargandoFicha ? "" : conocida ? "En el padrón" : "Sin registrar";
    /**
     * El auto de la estadía: el vehículo cuya caja contiene el centro de la chapa. Sale del análisis
     * guardado si la foto lo trae; si no, se le pide a OmniVision al abrir (una vez por foto).
     */
    const analisisPedido = useSiluetaDeFoto(fotoUrl, estacionado && !vision && !!recuadro && modo === "foto" && !enPaso);
    const analisisAuto = vision || analisisPedido;
    const autoEstacionado = useMemo(() => {
        if (!recuadro || !analisisAuto) return null;
        const cx = recuadro.x + recuadro.w / 2, cy = recuadro.y + recuadro.h / 2;
        return analisisAuto.objetos.filter((o) => o.grupo === "vehiculo" && o.caja?.length === 4 && cx >= o.caja[0] && cx <= o.caja[2] && cy >= o.caja[1] && cy <= o.caja[3])
            .sort((a, b) => (a.caja[2] - a.caja[0]) * (a.caja[3] - a.caja[1]) - (b.caja[2] - b.caja[0]) * (b.caja[3] - b.caja[1]))[0] || null;
    }, [recuadro?.x, recuadro?.y, recuadro?.w, recuadro?.h, analisisAuto]); // eslint-disable-line react-hooks/exhaustive-deps
    /**
     * En la lista negra, el vehículo de la chapa se pinta entero de rojo (13/11): también cuando se
     * están viendo las siluetas de OmniVision, que antes lo dejaban violeta como a cualquier otro.
     */
    const alertaAuto = esNegra(vig?.categoria) ? (requerida ? REQUERIDA_POLICIA : "Lista negra") : null;
    const visionConAlerta = useMemo(() => (vision && autoEstacionado && alertaAuto
        ? { ...vision, objetos: vision.objetos.map((o) => (o === autoEstacionado ? { ...o, alerta: alertaAuto } : o)) } : null), [vision, autoEstacionado, alertaAuto]);
    /**
     * De dónde sale la guía (la chapa) y hasta dónde llega el auto: con su caja si se sabe, y si no
     * a ojo desde la chapa (unas alturas de chapa hacia arriba: el rótulo cae sobre el techo).
     */
    const anclaEstadia: AnclaEstadia | null = recuadro ? {
        x: (recuadro.x + recuadro.w / 2) * 100, y: (recuadro.y + recuadro.h / 2) * 100,
        techo: autoEstacionado ? autoEstacionado.caja[1] * 100 : (recuadro.y - ALTURAS_SOBRE_EL_AUTO * recuadro.h) * 100 + 3.2,
        piso: autoEstacionado ? autoEstacionado.caja[3] * 100 : (recuadro.y + recuadro.h * 2.5) * 100,
    } : null;

    /** En vivo manda la proporción del video (cuando ya se conoce); en la foto, la de la foto. */
    const cajaProporcion = modo === "vivo" && proporcionVivo ? proporcionVivo : proporcion;

    return (
        /*
         * El fondo NO cierra.
         *
         * Cerraba con un clic afuera, que es la costumbre — y acá está mal por una razón
         * concreta: en esta ventana se arrastra. Se acerca a una chapa, se corre la imagen
         * para encontrarla, y si el puntero sale del marco mientras se arrastra, el clic
         * cae en el fondo y la ventana desaparece con todo el trabajo de encuadre adentro.
         * El costo de equivocarse en un sentido (cerrar sin querer) es mucho mayor que en
         * el otro (tener que apuntarle a la cruz).
         */
        <div className={cn("visor-raiz visor-fondo fixed inset-0 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 md:p-6 animate-in fade-in duration-150",
            tapado ? "z-[calc(var(--capa-panel)-1)]" : "z-[3400]")}>

            <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.7 }}
                onClick={(e) => e.stopPropagation()}
                style={{ ["--visor-tono" as any]: tono, borderRadius: "var(--radio-ventana)" }}
                className="visor-ventana visor-marco relative overflow-hidden border border-white/15 shadow-[0_25px_70px_rgba(0,0,0,0.85)] bg-[#05070b]">

                <div
                    ref={marco}
                    className={cn("absolute inset-0 overflow-hidden flex items-center justify-center", acercado ? (arrastre.current ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in")}
                    onDoubleClick={(e) => zoomEn(acercado ? 1 : ESCALA_DOBLE_CLIC, e.clientX, e.clientY)}
                    onPointerDown={(e) => {
                        if (!acercado) return;
                        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                        arrastre.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y, movio: false };
                    }}
                    onPointerMove={(e) => {
                        const a = arrastre.current;
                        if (!a) return;
                        const dx = e.clientX - a.x, dy = e.clientY - a.y;
                        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) a.movio = true;
                        setPos(acotar({ x: a.px + dx, y: a.py + dy }, escala, cajaImg.current?.getBoundingClientRect() || null));
                    }}
                    onPointerUp={() => { arrastre.current = null; }}
                    onPointerCancel={() => { arrastre.current = null; }}
                    onTouchStart={(e) => {
                        if (e.touches.length === 2) {
                            pellizco.current = Math.hypot(
                                e.touches[0].clientX - e.touches[1].clientX,
                                e.touches[0].clientY - e.touches[1].clientY,
                            );
                        }
                    }}
                    onTouchMove={(e) => {
                        if (e.touches.length !== 2 || pellizco.current == null) return;
                        const d = Math.hypot(
                            e.touches[0].clientX - e.touches[1].clientX,
                            e.touches[0].clientY - e.touches[1].clientY,
                        );
                        zoomEn(escala * (d / pellizco.current),
                            (e.touches[0].clientX + e.touches[1].clientX) / 2,
                            (e.touches[0].clientY + e.touches[1].clientY) / 2);
                        pellizco.current = d;
                    }}
                    onTouchEnd={() => { pellizco.current = null; }}
                >
                    {/* La imagen, su retícula y la cápsula se mueven JUNTAS: van dentro del
                        mismo transform, si no el recuadro se despega de la chapa al acercar. */}
                    {/* En vivo, el cuadro guardado desenfocado detrás de toda la ventana: rellena lo que el
                        vivo (entero, sin recortar) no ocupa, en vez de franjas lisas. */}
                    {modo === "vivo" && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <>
                            {/* Como el ambiente de la grabación: fuerte y oscurecido. A 50 % sobre el marco
                                (claro en el tema claro) se veía como un marco gris liso. */}
                            <img src={fotoUrl} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover blur-[28px] opacity-80 scale-110 pointer-events-none" />
                            <span aria-hidden className="absolute inset-0 bg-black/30 pointer-events-none" />
                        </>
                    )}
                    <div
                        ref={cajaImg}
                        className="relative"
                        style={{
                            /*
                             * La caja toma la proporción REAL de la foto y CUBRE la ventana:
                             * el lado que sobra se recorta contra el marco.
                             *
                             * Antes se encajaba (`contain`) y quedaban franjas negras arriba
                             * y abajo, que es lo primero que se ve y lo primero que molesta.
                             * Cubrir recorta unos píxeles de los bordes — casi siempre cielo
                             * o vereda — a cambio de que la foto llene la ventana.
                             *
                             * La caja sigue siendo exactamente la imagen, no la ventana, y por
                             * eso las superposiciones se pueden seguir midiendo en porcentaje:
                             * el recuadro de la chapa no se despega aunque sobresalga.
                             */
                            /*
                             * En vivo, al revés: la caja se ENCAJA (contain) para que el cuadro de la
                             * cámara se vea entero (18/10, Nico: «que quepa en la ventana completo»).
                             * En la foto recortar cielo o vereda no molesta; en el vivo, lo que pasa
                             * en el borde es justo lo que se está mirando.
                             */
                            height: (cajaProporcion >= AR_VENTANA) !== (modo === "vivo") ? "100%" : "auto",
                            width: (cajaProporcion >= AR_VENTANA) !== (modo === "vivo") ? "auto" : "100%",
                            aspectRatio: String(cajaProporcion),
                            transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${escala})`,
                            transformOrigin: "center",
                            transition: arrastre.current || pellizco.current != null ? "none" : "transform 160ms cubic-bezier(.22,1,.36,1)",
                        }}>
                        {/*
                          * `ref` Y `onLoad`, y no sólo `onLoad`.
                          *
                          * Acá estaba el defecto que corría las detecciones. Si la foto ya
                          * estaba en la caché del navegador, el evento `load` ocurre ANTES de
                          * que React alcance a enganchar el manejador: `onLoad` no se llama
                          * nunca, la proporción queda en el 16:9 de arranque, y el recuadro
                          * de la chapa — que se mide en porcentaje de la caja — apunta a otro
                          * lado. Se notaba al cambiar el tamaño de la ventana justamente
                          * porque ahí la foto sí venía de caché. El `ref` pregunta por
                          * `complete`, que es un estado y no un evento, así que no se puede
                          * perder.
                          */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            ref={(i) => { if (i?.complete && i.naturalWidth) medir(i); }}
                            src={fotoUrl} alt={fila.plate}
                            onLoad={(e) => medir(e.currentTarget)}
                            className={cn("block w-full h-full object-cover select-none",
                                modo === "vivo" && "invisible")}
                            draggable={false} />
                        {modo === "foto" && !enPaso && clipEv.clipOn && clipEv.clip.estado === "listo" && clipEv.clip.url && (
                            <video key={clipEv.clip.url} src={clipEv.clip.url} autoPlay muted loop playsInline
                                onPlaying={() => clipEv.setClipVisible(true)} onError={() => clipEv.setClipVisible(false)}
                                className={cn("absolute inset-0 w-full h-full object-cover transition-opacity duration-500 pointer-events-none", clipEv.clipVisible ? "opacity-100" : "opacity-0")} />
                        )}
                        {modo === "vivo" && (
                            <>
                                {/* contain, no cover (18/10, Nico: «que quepa en la ventana completo»): con cover
                                    el vivo se recortaba arriba y abajo y no se veía el cuadro entero de la cámara. */}
                                <video ref={vivoRef} muted autoPlay playsInline
                                    className="absolute inset-0 w-full h-full object-contain" />
                                {/* Los enlaces del seguimiento visual: tocar uno sigue en la cámara vecina. */}
                                {vivoListo && idVivo && <SeguimientoVivo deviceId={idVivo} onSeguir={seguirCamara} />}
                                {avisoCalidad > 0 && (
                                    <div className="absolute inset-0 grid place-items-center pointer-events-none z-[8]">
                                        <span className="px-5 py-2.5 rounded-2xl bg-black/55 backdrop-blur-md text-white text-lg font-extrabold tracking-[0.25em] ring-1 ring-white/15">{calidad === "hd" ? "HD · ALTA" : "SD · ESTÁNDAR"}</span>
                                    </div>
                                )}
                                {/* Mientras go2rtc levanta el flujo. Era un rectángulo negro con un cartel chico: al
                                    saltar de una cámara a otra parecía que se había roto. Ahora se ve la última
                                    foto guardada de ESA cámara, desenfocada (se sabe a dónde se está yendo), con
                                    su nombre y de cuál se viene; al llegar el video, se funde. */}
                                <div className={cn("absolute inset-0 overflow-hidden bg-[#05070b] transition-opacity duration-500", vivoListo ? "opacity-0 pointer-events-none" : "opacity-100")} aria-hidden={vivoListo}>
                                    {idVivo && (
                                        /* eslint-disable-next-line @next/next/no-img-element */
                                        <img key={idVivo} src={`/api/devices/fotos/${idVivo}?w=640`} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }}
                                            className="visor-espera-foto absolute inset-0 h-full w-full scale-110 object-cover blur-2xl saturate-[.8]" />
                                    )}
                                    <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(5,7,11,.35),rgba(5,7,11,.85))]" />
                                    <div className="absolute inset-0 grid place-items-center">
                                        <div className="visor-panel flex min-w-[260px] max-w-[80%] flex-col items-center gap-3 rounded-[14px] px-7 py-6 text-center">
                                            <span className="relative grid h-12 w-12 place-items-center">
                                                <span className="visor-espera-onda absolute inset-0 rounded-full border border-white/30" />
                                                <span className="visor-espera-onda absolute inset-0 rounded-full border border-white/30 [animation-delay:.7s]" />
                                                <Cctv size={22} className="relative text-white" />
                                            </span>
                                            <div className="min-w-0">
                                                <p className="truncate text-[19px] font-bold leading-tight tracking-[-0.01em] text-white">{camVivo?.nombre || camNombre || "Cámara"}</p>
                                                <p className="mt-1 text-[12px] text-white/60">
                                                    {camVivo ? <>Siguiendo desde <b className="font-semibold text-white/85">{camPila[camPila.length - 2]?.nombre || camNombre || "la cámara del evento"}</b></> : "Conectando con la cámara…"}
                                                </p>
                                            </div>
                                            <span className="visor-espera-barra h-[3px] w-40 overflow-hidden rounded-full bg-white/12"><span /></span>
                                        </div>
                                    </div>
                                </div>
                            </>
                        )}

                        {/* La mirada (components/brand/Mirada): al abrir la captura, la trama pasa UNA vez sobre
                            el vehículo y resuelve con el tono del evento. Es la firma de que esto lo
                            reconoció OmniAccess; después se va y queda la foto. Sin dónde cayó la chapa,
                            mira el centro del cuadro. */}
                        {modo === "foto" && !enPaso && !limpio && !enVideo && (
                            <MiradaUnaVez clave={fotoUrl} activa={!!fotoUrl && fotoCargada === fotoUrl} caja={cajaVehiculo(recuadro) || recuadro} holgura={cajaVehiculo(recuadro) ? 0.9 : 2.6}
                                tono={tono} resultado="neutro" conMarco={!verContorno && !!recuadro} className="z-[5]" />
                        )}

                        {/* La retícula marca dónde estaba la chapa EN ESA FOTO. Sobre el vivo
                            sería una marca sobre una escena que ya cambió, así que se apaga. */}
                        {modo === "foto" && !enPaso && !limpio && verContorno && !enVideo && !(verSiluetas && vision) && (
                            <ContornoDeteccion bbox={fila.bbox} plate={fila.plate} escala={escala} />
                        )}

                        {/* Lo que vio OmniVision: siluetas y rótulos. La caja es exactamente la
                            foto (misma proporción), así que el ajuste «contain» cae justo. */}
                        {modo === "foto" && !enPaso && !limpio && verSiluetas && vision && !enVideo && (
                            <CapaAnalisis analisis={visionConAlerta || vision} atributos className="z-[6]" rotuloAlerta={!conCapsula}
                                chapa={chapaCapa} quien={quienCapa}
                                /* En el playback la insignia de categoría igual se ve: la matrícula la
                                   trae el evento aunque no se sepa dónde cae la chapa en la foto. */
                                matricula={fila.plate} />
                        )}

                        {/* El auto estacionado, con su silueta (12/11). Si ya se están viendo las
                            siluetas de OmniVision, la suya está entre ellas y no se dibuja dos veces. */}
                        {conCapsula && autoEstacionado && analisisAuto && modo === "foto" && !enPaso && !limpio && !enVideo && !(verSiluetas && vision) && (
                            <CapaAnalisis analisis={{ ancho: analisisAuto.ancho, alto: analisisAuto.alto, objetos: [alertaAuto ? { ...autoEstacionado, alerta: alertaAuto } : autoEstacionado] }} etiquetas={false} className="z-[6]" />
                        )}

                        {/* El tiempo estacionado: un punto en la chapa, la guía hasta arriba del auto
                            y el reloj sin fondo. Va DENTRO del transform para seguir al auto al
                            acercar; el texto se achica al revés para no crecer con la foto. */}
                        {anclaEstadia && conCapsula && !enPaso && !limpio && (
                            <MarcaEstadia ancla={anclaEstadia} escala={escala}
                                desde={fila.estDesde} hasta={cerrada ? fila.estHasta : null}
                                etiqueta={momentoEst.etiqueta} sub={subEstadia} />
                        )}
                    </div>

                    {/* El lavado ambiental del estado, fundido sobre la imagen. Se apaga al
                        acercar: quien acerca vino a ver píxeles, no un degradado encima. */}
                    {/* El tinte del estado no va sobre el vivo: es del evento, y sobre un video lo ensucia. */}
                    <div className={cn("visor-ambiente absolute inset-0 z-[5] pointer-events-none transition-opacity duration-300",
                        (acercado || limpio || modo === "vivo") && "opacity-0")} />
                    <div className={cn("visor-velo-vert absolute inset-0 z-[5] pointer-events-none bg-gradient-to-t from-black/80 via-transparent to-black/55 transition-opacity duration-300",
                        (acercado || limpio) && "opacity-0")} />
                    {/* Detrás de la ficha: la ficha ahora es texto en renglones, y el texto sobre
                        una calle de día necesita un fondo que le gane, no una caja. */}
                    <div className={cn("visor-velo-izq absolute inset-y-0 left-0 w-[58%] z-[5] pointer-events-none bg-gradient-to-r from-black/80 via-black/45 to-transparent transition-opacity duration-300",
                        (acercado || limpio) && "opacity-0")} />
                    {/* El orbe late con una animación de opacidad, que le gana a la clase: en la
                        vista limpia directamente no se dibuja. */}
                    {!limpio && <div className={cn("visor-orbe absolute left-[-6%] top-[24%] w-[460px] h-[460px] rounded-full z-[4] pointer-events-none transition-opacity duration-300",
                        acercado && "!opacity-0")} />}
                </div>

                {/* La grabación del NVR, en el lugar de la foto y con su propia barra de tiempo. */}
                {modo === "grabacion" && fila.deviceId && (
                    <GrabacionVisor deviceId={fila.deviceId} camara={fila.cameraName} instanteMs={momento.getTime()}
                        poster={fila.snapshotUrl} matricula={chapaVisor.plate} clip={clip} onClip={setClip}
                        marcas={pasos.filter((p) => p.camara && p.camara === fila.cameraName).map((p) => ({ ms: new Date(p.momento).getTime(), titulo: `Paso anterior · ${fechaCorta(p.momento)} ${horaSeg(p.momento)}` }))} />
                )}

                {/* Sin recuadro no hay a qué anclarla, pero el estado sigue siendo un
                    dato: va arriba al centro, donde no tapa la ficha ni los controles. */}
                {!anclaEstadia && conCapsula && !enPaso && modo !== "grabacion" && (
                    <div className={cn("absolute top-24 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 text-white pointer-events-none transition-opacity duration-200",
                        (acercado || limpio) && "opacity-0")}>
                        <RelojRodante desde={fila.estDesde} hasta={cerrada ? fila.estHasta : null} className="text-[26px]" />
                        <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] whitespace-nowrap [text-shadow:0_1px_2px_rgba(2,6,23,0.95)]">
                            {momentoEst.etiqueta}{subEstadia && <span className="text-white/75"> · {subEstadia}</span>}
                        </span>
                    </div>
                )}

                {/* ── ARRIBA · el título: de qué cámara y cuándo ──────────────────────
                    Era un chip chico («LPR Entrada») perdido en la esquina: lo primero que uno
                    quiere saber de un evento — dónde y cuándo — estaba escrito en 11px. Ahora es
                    el título de la ventana, y el punto del color del estado lo ata a la cápsula. */}
                <div className={cn("visor-zona absolute top-0 inset-x-0 z-30 flex items-start justify-between gap-4 p-4 md:px-7 md:py-5 pointer-events-none transition-opacity duration-200",
                    limpio && "opacity-0")}>
                    <div className={cn("flex items-center gap-4 min-w-0", !limpio && "pointer-events-auto")}>
                        <div className="min-w-0 visor-sombra-texto">
                            <h1 className="text-[20px] md:text-[22px] font-bold tracking-[-0.015em] text-white leading-tight truncate max-w-[46vw]">
                                {camNombre || fila.deviceId || "Cámara desconocida"}
                            </h1>
                            <p className="flex items-center gap-2 mt-0.5 text-[12.5px] text-white/70 tabular-nums">
                                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: "var(--visor-tono)" }} />
                                <span className="font-semibold text-white/90">{sentido}</span>
                                {fila.decision === "DENY" && <span className="visor-mal font-semibold">no abrió</span>}
                                <span className="text-white/30">·</span>
                                <span>{fechaCorta(momento)}</span>
                                <span className="text-white/30">·</span>
                                <span>{horaSeg(momento)}</span>
                            </p>
                        </div>
                        {vig && requerida && (
                            // El cartel: qué es, quién lo dice y cuándo se confirmó (pieza compartida con los monitores).
                            <CartelRequerida motivo={vig.motivo} className="shrink-0" />
                        )}
                        {vig && !requerida && (
                            <span className="visor-vig shrink-0 h-8 px-3 rounded-[8px] border flex items-center gap-1.5 text-[11.5px] font-bold"
                                style={{
                                    background: "color-mix(in oklab, var(--visor-tono) 22%, transparent)",
                                    borderColor: "color-mix(in oklab, var(--visor-tono) 50%, transparent)",
                                    color: "color-mix(in oklab, var(--visor-tono) 65%, #fff)",
                                }}>
                                {IconoVig && <IconoVig size={13} />}
                                {vig.etiqueta || vig.categoria}
                            </span>
                        )}
                    </div>

                    <div className={cn("flex items-center gap-1.5 shrink-0", !limpio && "pointer-events-auto")}>
                        {(hayAnterior || haySiguiente) && (
                            <span className="visor-panel rounded-full p-1 flex items-center gap-0.5">
                                <button type="button" onClick={onAnterior} disabled={!hayAnterior} title="Anterior  ( ← )"
                                    className="w-8 h-8 rounded-full text-white/75 hover:text-white hover:bg-white/10 disabled:opacity-20 disabled:hover:bg-transparent flex items-center justify-center transition-colors">
                                    <ChevronLeft size={17} />
                                </button>
                                <button type="button" onClick={onSiguiente} disabled={!haySiguiente} title="Siguiente  ( → )"
                                    className="w-8 h-8 rounded-full text-white/75 hover:text-white hover:bg-white/10 disabled:opacity-20 disabled:hover:bg-transparent flex items-center justify-center transition-colors">
                                    <ChevronRight size={17} />
                                </button>
                            </span>
                        )}
                        <button type="button" onClick={onCerrar} title="Cerrar  ( Esc )"
                            className="visor-vidrio w-9 h-9 rounded-full text-white/85 hover:text-white flex items-center justify-center">
                            <X size={16} />
                        </button>
                    </div>
                </div>

                {/* El rastro del seguimiento en vivo: por qué cámaras se vino, y cómo volver. Cada una se
                    puede tocar; «atrás» deshace un paso. Sin seguimiento no se dibuja: no hay camino. */}
                {modo === "vivo" && camPila.length > 0 && !clip && (
                    <div className="absolute left-4 top-4 z-40 flex max-w-[calc(100%-120px)] items-center gap-1 rounded-full border border-white/15 bg-black/50 p-1 text-[12px] text-white/85 backdrop-blur-xl">
                        <button type="button" onClick={camAtras} title="Volver a la cámara anterior  ( Retroceso )"
                            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 font-semibold text-black hover:bg-white/90">
                            <Undo2 size={14} /> Atrás
                        </button>
                        <span className="flex min-w-0 items-center gap-1 overflow-hidden px-1.5">
                            <button type="button" onClick={() => setCamPila([])} className="truncate rounded px-1 py-0.5 text-white/60 hover:bg-white/10 hover:text-white" title="Volver a la cámara del evento">{camNombre || "Cámara del evento"}</button>
                            {camPila.map((c, i) => (
                                <span key={c.id} className="flex min-w-0 items-center gap-1">
                                    <ChevronRight size={12} className="shrink-0 text-white/35" />
                                    {i === camPila.length - 1
                                        ? <span className="flex min-w-0 items-center gap-1.5 font-semibold text-white"><Radio size={12} className="shrink-0 animate-pulse text-[var(--mal)]" /><span className="truncate">{c.nombre}</span></span>
                                        : <button type="button" onClick={() => seguirCamara(c)} className="truncate rounded px-1 py-0.5 text-white/60 hover:bg-white/10 hover:text-white">{c.nombre}</button>}
                                </span>
                            ))}
                        </span>
                    </div>
                )}

                {/* Mirando un paso anterior: se dice cuál, y se ofrece volver. */}
                {enPaso && pasoViendo && (
                    <div className={cn("visor-zona absolute top-[92px] left-1/2 -translate-x-1/2 z-30 visor-panel rounded-[10px] pl-3.5 pr-1.5 py-1.5 flex items-center gap-3 text-[12px] text-white/85 tabular-nums",
                        limpio && "hidden")}>
                        <GalleryHorizontal size={14} className="text-white/55" />
                        <span>
                            Paso del <b className="text-white">{fechaCorta(pasoViendo.momento)} · {horaSeg(pasoViendo.momento)}</b>
                            {pasoViendo.camara ? <span className="text-white/55"> · {pasoViendo.camara}</span> : null}
                        </span>
                        <BotonVisor icono={Undo2} onClick={() => setPasoViendo(null)} title="Volver a la foto de este evento  ( Esc )">Volver al evento</BotonVisor>
                    </div>
                )}

                {/* ── IZQUIERDA · LA FICHA ─────────────────────────────────────────── */}
                {/* Todo a la vista y nada en cajones: con OmniVision la ficha puede pasar del alto
                    de la ventana, así que se desplaza (centrada si entra). */}
                <div className={cn(
                    "visor-zona absolute left-5 md:left-8 top-[88px] z-20 w-[min(420px,42vw)] overflow-y-auto overscroll-contain [scrollbar-width:none] flex flex-col transition-opacity duration-200",
                    panel === "pasos" ? "bottom-[214px]" : modo === "grabacion" ? "bottom-[150px]" : "bottom-12",
                    (acercado || limpio) && "opacity-0 pointer-events-none",
                )}>
                <div className="my-auto flex flex-col gap-3 py-2 visor-sombra-texto">
                    {abreConRostro ? (<>
                        {/* Equipo de personas: la cara y quién es. La chapa sólo si de verdad se leyó una. */}
                        <div className="flex items-center gap-4">
                            {rostro
                                /* eslint-disable-next-line @next/next/no-img-element */
                                ? <img src={rostro} alt="" width={104} height={104} className="w-[104px] h-[104px] rounded-[14px] object-cover border border-white/25 bg-black shrink-0" />
                                : <span className="w-[104px] h-[104px] rounded-[14px] grid place-items-center bg-white/10 border border-white/20 text-white/60 shrink-0"><ScanFace size={36} /></span>}
                            <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.14em] text-white/60"><ScanFace size={12} /> {rostro || esRostro ? "Reconocimiento facial" : "Paso frente al equipo"}</div>
                                <h2 className="mt-1 text-2xl md:text-[28px] font-bold text-white leading-tight truncate">
                                    {dueno?.nombre || dr?.nombre || (rostro || esRostro ? "Desconocido" : "Sin rostro")}
                                </h2>
                                <p className="mt-1 text-[12.5px] text-white/70 tabular-nums">
                                    {fila.similitud != null
                                        ? <><span className={cn("font-bold", fila.similitud >= 85 ? "visor-bien" : fila.similitud >= 65 ? "visor-aviso" : "visor-mal")}>{Math.round(fila.similitud)} %</span> de parecido con {dueno ? "su foto del padrón" : "lo más parecido del padrón"}</>
                                        : rostro || esRostro ? "Sin comparación con el padrón" : "El equipo no guardó una cara en este paso."}
                                </p>
                                {/* Una cara que el sistema ya vio sin que nadie la registrara (R-0008): cuántas veces. */}
                                {!dueno && dr?.veces != null && dr.veces > 1 && <p className="text-[12px] text-white/55 tabular-nums">Vista {dr.veces} veces por las cámaras</p>}
                            </div>
                        </div>
                        {/* Un vehículo frente al portero sí se lee: si hubo chapa, va abajo y en chico. */}
                        {chapaVisor.plate && !esSinLectura(chapaVisor.plate) && (
                            <div className="flex items-center gap-3">
                                <ChapaMercosur plate={textoChapa(chapaVisor)} omnivision={chapaVisor.omni ? datos?.relectura : undefined}
                                    conocida={conocida && !datos?.porRelectura} onCopiar={copiar} />
                                {copiada && <span className="text-[11px] font-semibold text-white/70">copiada</span>}
                            </div>
                        )}
                    </>) : (<>
                    <div className="flex items-center gap-3">
                        {/* Una NO_LEIDA lleva la chapa que leyó OmniVision, con su marca en la banda. */}
                        <ChapaMercosur plate={chapaVisor.plate ? textoChapa(chapaVisor) : esSinLectura(fila.plate) ? "SIN LEER" : fila.plate}
                            omnivision={chapaVisor.omni ? datos?.relectura : undefined}
                            conocida={chapaVisor.plate ? conocida && !datos?.porRelectura : undefined} onCopiar={chapaVisor.plate ? copiar : undefined} />
                        {datos?.empresa && <LogoSobreFoto empresa={datos.empresa} className="h-9 max-w-[120px]" />}
                        {copiada && <span className="text-[11px] font-semibold text-white/70">copiada</span>}
                        {!chapaVisor.plate && chapaVisor.intento && datos?.relectura && <MarcaOmniVision r={datos.relectura} oscuro tamano="md" />}
                        {!chapaVisor.omni && <MarcaVerificacion plate={fila.plate} r={datos?.relectura} oscuro tamano="md" />}
                    </div>

                    {/*
                      * El rostro, cuando el acceso fue por cara. Va al lado de la chapa y no en su
                      * lugar: un mismo evento puede tener las dos cosas. El porcentaje lleva su tono
                      * porque una coincidencia del 62% y una del 97% llevan a decisiones distintas.
                      */}
                    {rostro && (
                        <div className="flex items-center gap-3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={rostro} alt="" width={56} height={56}
                                className="w-14 h-14 rounded-[10px] object-cover border border-white/25 bg-black shrink-0" />
                            <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white/90">
                                    <ScanFace size={13} className="text-white/55" />
                                    Reconocimiento facial
                                </div>
                                {fila.similitud != null && (
                                    <div className="text-[12px] mt-0.5">
                                        <span className={cn("font-bold tabular-nums",
                                            fila.similitud >= 85 ? "visor-bien" : fila.similitud >= 65 ? "visor-aviso" : "visor-mal")}>
                                            {Math.round(fila.similitud)}%
                                        </span>
                                        <span className="text-white/50"> de coincidencia</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Quién es, en grande, donde antes iba la marca del vehículo (15/12, Nico: «retirar el
                        modelo y colocar ahí los datos del reconocimiento, residente, lote, con ese tamaño
                        estilizado»). Lo que el guardia vino a saber es de quién es la chapa; la marca que
                        adivina la cámara («BYD · Unknown») ocupaba el lugar principal y queda en un renglón. */}
                    <div className="flex items-start gap-3.5 pt-1">
                        <span className={cn("relative w-11 h-11 rounded-[10px] grid place-items-center shrink-0 text-[15px] font-bold",
                            quien ? (quien.tono === "bien" ? "pleno-bien" : quien.tono === "info" ? "pleno-info" : "pleno-aviso") : "bg-white/10 border border-white/20 text-white/70")}>
                            {quien ? (quien.icono ? <quien.icono size={20} /> : quien.iniciales) : <Car size={20} />}
                        </span>
                        <div className="min-w-0">
                            {cargandoFicha && !quien ? <div className="h-7 w-56 rounded bg-white/10 animate-pulse" /> : (
                                <h2 className="text-2xl md:text-[28px] font-bold tracking-[0.04em] uppercase text-white truncate leading-tight" title={quien?.titulo}>
                                    {quien ? quien.titulo : chapaVisor.plate ? "No registrada" : "Sin identificar"}
                                </h2>
                            )}
                            {/* El vehículo, en un renglón: del padrón si está cargado, si no lo que dijo la cámara. */}
                            {([marca, modelo, color, tipoVeh].some(Boolean)) && (
                                <p className="text-[12.5px] text-white/70 truncate mt-1.5 flex items-center gap-1.5">
                                    {logo
                                        ? <span className="relative h-4 w-4 shrink-0 rounded-[3px] bg-white/90"><Image src={logo} alt="" fill sizes="16px" className="object-contain p-px" /></span>
                                        : <Car size={12} className="shrink-0 text-white/45" />}
                                    <span className="truncate">{[marca, modelo, color, tipoVeh].filter(Boolean).join(" · ")}
                                        {/* "Peugeot gris" cargado por el administrador y adivinado por una
                                            cámara no valen lo mismo: se dice de dónde salió. */}
                                        {deLaCamara && <span className="text-white/45 italic"> · según la cámara</span>}</span>
                                </p>
                            )}
                            {/* Cómo se ve siempre este vehículo según OmniVision: lo aprende de sus propias
                                lecturas (el padrón casi nunca tiene color ni carrocería). */}
                            {pv && pv.lecturas >= 3 && (pv.color || pv.carroceria) && (
                                <p className="mt-1 flex items-center gap-1 truncate text-[11.5px] text-white/55" title={`Lo más visto en ${pv.lecturas} lecturas con análisis de OmniVision`}>
                                    <Sparkles size={11} className="shrink-0 text-[var(--accion-en-oscuro)]" />
                                    <span className="truncate">Suele verse {[pv.color?.valor, pv.carroceria?.valor].filter(Boolean).join(" · ")}
                                        <span className="text-white/40"> · {Math.max(pv.color?.veces || 0, pv.carroceria?.veces || 0)} de {pv.lecturas}</span></span>
                                </p>
                            )}
                            {pv?.noSeParece && (
                                <p className="mt-1.5 inline-flex max-w-full items-start gap-1.5 rounded-[6px] bg-amber-500/15 px-2 py-1 text-[11.5px] leading-snug text-amber-200">
                                    <TriangleAlert size={12} className="mt-0.5 shrink-0" />
                                    <span>Acá se ve {pv.noSeParece.color} · {pv.noSeParece.carroceria}. Puede ser otra chapa o una mala lectura: mirá la foto.</span>
                                </p>
                            )}
                        </div>
                    </div>

                    </>)}

                    {/* ── Los hábitos de la chapa: frecuencia, horarios y cámaras habituales. Acá, debajo de
                        quién es (15/12, Nico: «hábitos en lugar de decisiones, invertí de lugar estos dos
                        bloques»): la decisión pasó a la derecha, encima del padrón. ── */}
                    {(chapaVisor.plate || fila.plate) && !esSinLectura(chapaVisor.plate || fila.plate) && <PerfilChapa plate={chapaVisor.plate || fila.plate} />}


                    {/* ── Lo que dijo la cámara LPR ── separado de OmniVision: son dos equipos distintos
                        mirando la misma foto, y cuando no coinciden hay que poder ver quién dijo qué. */}
                    {/* ── Rostro: qué tan buena salió la captura (lo medible: detección y tamaño de la cara) ── */}
                    {esRostro && dr && (dr.deteccion != null || dr.caraFrac != null) && (
                        <Seccion titulo="Calidad de la captura" icono={ScanFace}
                            extra={calidadCara != null ? <span className={cn("text-[11px] font-semibold", calidadCara >= 70 ? "visor-bien" : calidadCara >= 45 ? "visor-aviso" : "visor-mal")}>{calidadCara >= 70 ? "Rostro nítido" : calidadCara >= 45 ? "Aceptable" : "Rostro pobre"}</span> : null}>
                            <dl>
                                {calidadCara != null && <Dato rotulo="Puntaje" tono="font-bold tabular-nums" valor={`${calidadCara} / 100`} />}
                                {dr.deteccion != null && <Dato rotulo="Detección" tono="tabular-nums" valor={`${Math.round(dr.deteccion)} %`} sufijo="de confianza" />}
                                {dr.caraFrac != null && <Dato rotulo="Tamaño" tono="tabular-nums" valor={`${Math.round(dr.caraFrac)} % del alto`} sufijo={dr.caraFrac < 8 ? "chico: puede no reconocer" : null} />}
                            </dl>
                        </Seccion>
                    )}

                    {/* «Según la cámara» habla de la LECTURA de la chapa: en un portero sin chapa leída
                        no hay nada que contar ahí (18/11). Con chapa, se muestra igual. */}
                    {(!abreConRostro || (chapaVisor.plate && !esSinLectura(chapaVisor.plate))) && (conf != null || fila.reads != null || recuadro || vehiculoCamara) && (
                        <Seccion titulo={porOmniLpr ? "Según OmniVision" : "Según la cámara"} icono={porOmniLpr ? Sparkles : Camera}>
                            <dl>
                                {/* Quién leyó y dónde (27/11, Nico: «ANPR de la cámara o el nuestro, siempre mostrar los datos de captura»). */}
                                <Dato rotulo="Lector" valor={porOmniLpr ? "OmniVision · lector de OmniAccess" : meta.Metodo ? "ANPR de la cámara" : null} falta="sin dato" />
                                {fila.cameraName && <Dato rotulo="Cámara" valor={fila.cameraName} />}
                                {(conf != null || fila.reads != null) && (
                                    <Dato rotulo="Lectura" tono={cn("font-bold tabular-nums", tonoConf)}
                                        valor={conf != null ? `${conf} %` : null} falta="sin dato"
                                        sufijo={fila.reads != null ? `en ${fila.reads} ${fila.reads === 1 ? "cuadro" : "cuadros"}` : null} />
                                )}
                                {recuadro && (
                                    <Dato rotulo="Chapa"
                                        tono={cn("font-semibold tabular-nums", recuadro.w >= 0.05 ? "visor-bien" : recuadro.w >= 0.03 ? "visor-aviso" : "visor-mal")}
                                        valor={`${(recuadro.w * 100).toFixed(1)} % del ancho`}
                                        sufijo={recuadro.w < 0.03 ? "chica: el lector puede fallar" : null} />
                                )}
                                {vehiculoCamara && <Dato rotulo="Vehículo" valor={vehiculoCamara} />}
                            </dl>
                        </Seccion>
                    )}

                    {/* ── Lo que vio OmniVision ── */}
                    {(vision || datos?.relectura) && (
                        <Seccion titulo="OmniVision" icono={Sparkles}
                            extra={vision ? <span className="text-[11px] text-white/45 tabular-nums">{vision.objetos.length} {vision.objetos.length === 1 ? "objeto" : "objetos"}</span> : null}>
                            {vision && <ListaVision objetos={vision.objetos} />}
                            {datos?.relectura && <Relectura r={datos.relectura} />}
                        </Seccion>
                    )}

                    {/* ── Historia y acciones ── */}
                    <div className="flex flex-wrap items-center gap-2 border-t border-white/12 pt-3">
                        {hayPasos && (
                            <BotonVisor icono={GalleryHorizontal} encendida={panel === "pasos"}
                                onClick={() => setPanel(panel === "pasos" ? null : "pasos")}
                                title="Las fotos de las veces anteriores que pasó esta matrícula">
                                Pasos anteriores{pasos.length ? <span className="tabular-nums text-white/55">· {pasos.length}</span> : null}
                            </BotonVisor>
                        )}
                        {/* En un evento de rostro el sujeto es la CARA, y su comportamiento sale de
                            sus pasadas (19/11, Nico: «la ventana del evento face debe tener el botón
                            de comportamiento, para ver la frecuencia similar a git»). */}
                        {(comportamiento || (abreConRostro && dr?.rostroId)) && (
                            <BotonVisor icono={Activity} encendida={panel === "comportamiento"}
                                onClick={() => setPanel(panel === "comportamiento" ? null : "comportamiento")}
                                title={abreConRostro && dr?.rostroId ? "Con qué frecuencia pasa esta cara y en qué horarios" : "Cuándo entra, cuánto se queda y en qué horarios se la ve"}>
                                Comportamiento
                            </BotonVisor>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 -mt-1">
                        {fila.snapshotUrl && (
                            <BotonVisor icono={Share2} onClick={() => setCompartir(true)} title="Mandar la foto con los datos del evento por WhatsApp o Telegram">
                                Compartir
                            </BotonVisor>
                        )}
                        {fila.snapshotUrl && (
                            <BotonVisor icono={ScanSearch} onClick={() => setParecidos(true)} title="Recortar algo de la foto y buscarlo en todas las cámaras con OmniVision (y en el NVR, si es VPro)">
                                Buscar parecidos
                            </BotonVisor>
                        )}
                        {estacionado && !cerrada && fila.deviceId && (
                            <BotonVisor icono={Eye} onClick={verificar} ocupada={verificando}
                                title="Toma un cuadro de la cámara ahora y busca esta matrícula en el encuadre">
                                {verificando ? "Mirando…" : "¿Sigue ahí?"}
                            </BotonVisor>
                        )}
                        {(onClip || hrefClip) && (
                            <BotonVisor icono={Download} onClick={onClip} href={onClip ? undefined : hrefClip}
                                title={onClip ? "Bajar o mandar por WhatsApp un clip de este instante" : "Bajar el clip de este instante (la duración es la de Ajustes → Video del evento)"}>
                                Clip
                            </BotonVisor>
                        )}
                        {onExportar && (
                            <BotonVisor icono={Archive} onClick={onExportar} title="Un ZIP con la foto, el clip y los datos del evento">
                                Exportar
                            </BotonVisor>
                        )}
                    </div>

                    {veredicto && (
                        <div className={cn("flex items-start gap-2 px-3 py-2 rounded-[8px] bg-black/55 border border-white/15 text-[12px] max-w-[380px]",
                            veredicto.tono === "bien" ? "visor-bien" : veredicto.tono === "mal" ? "visor-mal" : "visor-aviso")}>
                            <Eye size={13} className="mt-0.5 shrink-0" />
                            <span className="font-medium">{veredicto.texto}</span>
                        </div>
                    )}
                </div>
                </div>

                {/* ── ABAJO A LA DERECHA · LA DECISIÓN Y EL PADRÓN ───────────────────
                    15/12, Nico, en tres pasos el mismo día: «trasladar el bloque del padrón aquí»;
                    «donde dice Residente y K 11 (1-3), eso también al bloque de padrón»; y, después de
                    ver los hábitos acá arriba, «hábitos en lugar de decisiones, invertí estos dos
                    bloques». Queda: a la izquierda, la chapa, de quién es y cómo se mueve; a la
                    derecha, qué se decidió y por qué, y debajo el padrón, que es donde se ACTÚA sobre
                    ella. Del lado de los controles, sin tapar el vehículo. Si no entran los dos, se
                    desplaza la decisión: el padrón, con sus botones, queda siempre a la vista. */}
                <div className={cn("visor-zona absolute right-[68px] md:right-[76px] top-[88px] z-20 w-[min(380px,40vw)] flex flex-col justify-end gap-2 pointer-events-none transition-opacity duration-200",
                    panel === "pasos" ? "bottom-[214px]" : modo === "grabacion" ? "bottom-[150px]" : "bottom-12",
                    (acercado || limpio) && "opacity-0 [&_*]:pointer-events-none")}>
                {/* Por qué quedó permitido o denegado, cómo llegó la lectura y qué pasó con la barrera. */}
                {datos?.decision && (
                    <div className="visor-panel pointer-events-auto min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:none] rounded-[14px] px-4 pt-1 pb-3 [&>section:first-child]:border-t-0">
                        <PorqueDecision decision={datos.decision.decision} porque={datos.decision.porque} />
                    </div>
                )}
                <div className="visor-panel pointer-events-auto shrink-0 rounded-[14px] px-4 pt-1 pb-3">
                {/* Dentro del panel la sección no lleva su línea de arriba: el borde lo pone el panel. */}
                <Seccion titulo="Padrón" icono={Home} className="border-t-0"
                    extra={<span className={cn("text-[11px] font-semibold", cargandoFicha ? "text-white/45" : conocida ? "visor-bien" : ficha?.proveedor ? "text-sky-300" : ficha?.visita ? "visor-aviso" : "text-white/55")}>
                        {cargandoFicha ? "Consultando…" : conocida ? "Registrada" : ficha?.proveedor ? "Proveedor de un lote" : ficha?.visita ? "Visita" : "No figura"}
                    </span>}>
                    {cargandoFicha && !dueno ? (
                        <div className="h-4 w-48 rounded bg-white/10 animate-pulse my-1" />
                    ) : quien ? (
                        /* El nombre va en grande, arriba a la izquierda. Acá, su papel y su lote, y lo
                           que sirve para actuar (teléfono, cochera, cuándo viene). */
                        <div className="space-y-1.5 pb-1">
                            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pb-0.5">
                                <span className={cn("rounded-full px-2 py-0.5 text-[11.5px] font-bold", quien.tono === "bien" ? "chip-bien" : quien.tono === "info" ? "chip-info" : "chip-aviso")}>{quien.rol}</span>
                                {quien.lote && <span className="inline-flex items-center gap-1 text-[16px] font-semibold text-white"><Home size={14} className="text-white/60" />{quien.lote}</span>}
                            </p>
                            {quien.renglones.map(({ I: Ico, t }, i) => (
                                <p key={i} className="flex items-center gap-2 text-[13.5px] tabular-nums text-white/85"><Ico size={14} className="shrink-0 text-white/50" />{t}</p>
                            ))}
                        </div>
                    ) : null}
                    {cargandoFicha && !dueno ? null : dueno || ficha?.proveedor ? (
                        listaNegraBoton && <div className="flex justify-end pt-1">{listaNegraBoton}</div>
                    ) : (
                        <div className="flex items-center justify-between gap-3 py-0.5">
                            {/* Lo que dice la chapa sola (18/10, Nico: «dar una mejor descripción a desconocidos»). */}
                            <span className="text-[12.5px] text-white/60">
                                {abreConRostro ? (dr?.nombre && dr.identidad !== "padron" ? <>No está en el padrón. El sistema la conoce como <b className="text-white/90">{dr.nombre}</b>.</> : rostro || esRostro ? "Esta persona no está en el padrón." : "Nadie quedó identificado en este paso.") : null}
                                {!abreConRostro && (() => { const l = chapaVisor.plate ? leerChapa(chapaVisor.plate) : null; return l && (l.categoria || l.extranjera) ? <>No está en el padrón. <b className="text-white/90">{l.frase}</b>{l.confianza === "probable" ? " (probable)" : ""}.</> : "Esta matrícula no está en el padrón."; })()}
                            </span>
                            {/* Con la chapa que se ve (la releída, en una NO_LEIDA). Sin chapa no hay qué dar de alta. */}
                            {/* Lista negra al lado de Registrar (19/10, Nico): son las dos decisiones sobre
                                una chapa que no está en el padrón, y la lista negra quedaba abajo, entre
                                Clip y Exportar. */}
                            <span className="flex items-center gap-1.5 shrink-0">
                                {listaNegraBoton}
                                {onRegistrar && chapaVisor.plate && (
                                    <BotonVisor icono={UserPlus} destacada onClick={() => onRegistrar(chapaVisor.plate!)}>Registrar</BotonVisor>
                                )}
                                {/* Por rostro: el alta arranca con esta cara (quien abrió el visor sabe cómo). */}
                                {onRegistrar && esRostro && !chapaVisor.plate && rostro && (
                                    <BotonVisor icono={UserPlus} destacada onClick={() => onRegistrar("")}>Registrar</BotonVisor>
                                )}
                            </span>
                        </div>
                    )}
                    {ficha?.visita && (dueno || ficha?.proveedor) && (
                        <div className="mt-2.5">
                            <TarjetaQuien icono={UserPlus} titulo={ficha.visita.nombre || ficha.visita.empresa || ficha.visita.tipo || "Visita"}
                                rol={`Visita${ficha.visita.tipo ? ` · ${ficha.visita.tipo}` : ""}`} tono="aviso"
                                lote={ficha.visita.lote ? `a ${ficha.visita.lote}` : null}
                                renglones={[{ I: CalendarClock, t: ficha.visita.sale ? `Salió ${hora(new Date(ficha.visita.sale))}` : ficha.visita.vence ? `Hasta las ${hora(new Date(ficha.visita.vence))}` : "Visita abierta" }]} />
                        </div>
                    )}
                    {datos?.porRelectura && datos.plate && (
                        <p className="text-[11.5px] text-white/55 mt-1 leading-snug">
                            La cámara no leyó la chapa: estos datos son de <b className="text-white/90 tracking-wider">{datos.plate}</b>, la que releyó OmniVision. Confirmalo mirando la foto.
                        </p>
                    )}
                </Seccion>
                </div>
                </div>

                {/* ── DERECHA · LOS CONTROLES, EN VERTICAL ─────────────────────────── */}
                {/* Plegado (15/12, Nico: «más compacta, contraída, animada, como ocultando íconos, pocos a
                    la vista siempre… la actual ocupa mucho espacio»). Eran hasta trece botones de punta a
                    punta de la ventana. Quedan a la vista los que cambian QUÉ se mira y una pestaña, que
                    despliega el resto y lo deja así hasta que se la vuelve a tocar. Va anclado arriba y
                    crece hacia abajo: centrado, al desplegarse se movían también los botones que ya
                    estaban a la vista. Lo que está prendido y escondido se cuenta en la pestaña. */}
                <div className={cn("visor-zona absolute right-4 md:right-5 top-[92px] visor-panel rounded-full p-1.5 flex flex-col items-center gap-1.5 transition-opacity duration-200",
                    // En la vista limpia queda, pero apagado hasta que se le acerca el mouse: es la forma de volver.
                    limpio ? "z-40 opacity-55 hover:opacity-100 focus-within:opacity-100" : "z-30", clip && "opacity-0 pointer-events-none")}
                >
                    {fila.deviceId && (
                        <>
                            <BotonRiel activo={modo === "vivo"}
                                onClick={() => {
                                    /* El vivo se mira limpio: la ficha, la cápsula y los lavados tapaban el video
                                       (pedido el 12/10). Al volver a la foto, vuelve todo. */
                                    const n = modo === "vivo" ? "foto" : "vivo";
                                    setPasoViendo(null); setModo(n); setLimpio(n === "vivo");
                                }}
                                title={modo === "vivo" ? "Volver al cuadro guardado" : "Ver acá lo que la cámara ve ahora"}>
                                {modo === "vivo" ? <IconoFoto size={15} /> : <Video size={15} />}
                            </BotonRiel>
                            {/* Se sacó «Abrir la cámara en vivo, con todos sus controles» (17/10, Nico): el vivo
                                ya se ve acá con el botón de arriba, y abrir otro visor encima de la ficha confundía. */}
                            {verGrabacion && (
                                <BotonRiel activo={modo === "grabacion"} onClick={modo === "grabacion" ? () => { setModo("foto"); setLimpio(false); } : verGrabacion}
                                    title={modo === "grabacion" ? "Volver a la foto del evento" : "Ver la grabación del NVR en este instante, acá"}>
                                    <PlayCircle size={15} />
                                </BotonRiel>
                            )}
                        </>
                    )}
                    {/* Lo que estaba en una cápsula aparte, arriba a la derecha (15/12, Nico: «estos controles
                        deben ser parte de la otra barra de control vertical que ya tenemos»). */}
                    {modo === "vivo" && (
                        <BotonRiel activo={calidad === "hd"} onClick={() => { setCalidad((c) => (c === "hd" ? "sd" : "hd")); setAvisoCalidad(Date.now()); }}
                            title={calidad === "hd" ? "Flujo principal (HD) · cambiar a sub-flujo, más liviano" : "Sub-flujo (SD) · cambiar a flujo principal (HD)"}>
                            <span className="text-[10px] font-bold tracking-wide">{calidad === "hd" ? "HD" : "SD"}</span>
                        </BotonRiel>
                    )}
                    {modo === "grabacion" && (
                        <BotonRiel activo={clip} onClick={() => setClip(true)} title="Exportar un clip: descargarlo o mandarlo por WhatsApp"><Download size={15} /></BotonRiel>
                    )}
                    {limpio && (
                        <>
                            <BotonRiel onClick={() => setLimpio(false)} title="Mostrar la ficha y los controles  ( H )"><Eye size={15} /></BotonRiel>
                            <BotonRiel onClick={onCerrar} title="Cerrar el visor"><X size={15} /></BotonRiel>
                        </>
                    )}
                    <div className={cn("visor-riel-pliegue", rielAbierto && !limpio && "abierto")} inert={!rielAbierto || limpio}><div>
                    {/* El video del evento en loop, y cuánto trae (21/10). */}
                    {modo === "foto" && !enPaso && hayGrabacion && (
                        <>
                            <span className="relative">
                                <BotonRiel activo={clipEv.clipOn} onClick={() => clipEv.cambiarClip(!clipEv.clipOn)}
                                    title={!clipEv.clipOn ? `Ver en loop el video del evento (${clipEv.ventana.antes} s antes, ${clipEv.ventana.despues} s después)  ( V )`
                                        : clipEv.clip.estado === "sin" ? `Sin video: ${clipEv.clip.motivo}. Tocá para ver sólo la foto  ( V )`
                                            : clipEv.clip.estado === "listo" ? `Video del evento en loop. Tocá para ver sólo la foto  ( V )` : "Trayendo el video del grabador…  ( V )"}>
                                    {clipEv.clipOn && clipEv.clip.estado === "cargando" ? <Loader2 size={15} className="animate-spin" /> : <Repeat size={15} />}
                                </BotonRiel>
                                {clipEv.clipOn && clipEv.clip.estado === "sin" && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--aviso)] ring-2 ring-black/60 pointer-events-none" />}
                            </span>
                            <AjusteVideoFicha />
                        </>
                    )}
                    {modo === "foto" && fila.snapshotUrl && (
                        <BotonRiel onClick={() => setParecidos(true)} title="Buscar parecidos: recortar algo de la foto y buscarlo en todas las cámaras">
                            <ScanSearch size={15} />
                        </BotonRiel>
                    )}
                    <BotonRiel onClick={() => setLimpio(true)} title="Ocultar la ficha y los controles, ver la imagen limpia  ( H )">
                        <EyeOff size={15} />
                    </BotonRiel>
                    {modo === "foto" && !enPaso && recuadro && (
                        <>
                            <BotonRiel onClick={irALaChapa} title="Acercar a la matrícula  ( P )"><Lupa size={15} /></BotonRiel>
                            <BotonRiel activo={verContorno} onClick={() => setVerContorno((v) => !v)} title="Marcar lo que detectó el lector  ( C )"><Scan size={15} /></BotonRiel>
                        </>
                    )}
                    {modo !== "grabacion" && <>
                    <span className="w-4 h-px bg-white/15" />
                    <BotonRiel onClick={() => zoomEn(escala * 1.6)} disabled={escala >= ESCALA_MAX} title="Acercar  ( + )"><ZoomIn size={15} /></BotonRiel>
                    <span className="text-[10.5px] font-bold tabular-nums text-white/65 select-none">
                        {escala.toFixed(1)}×
                    </span>
                    <BotonRiel onClick={() => zoomEn(escala / 1.6)} disabled={!acercado} title="Alejar  ( − )"><ZoomOut size={15} /></BotonRiel>
                    <BotonRiel onClick={reiniciar} disabled={!acercado} title="Volver al tamaño original  ( 0 )"><Maximize2 size={14} /></BotonRiel>
                    </>}
                    {/* OmniVision, al final del riel y sólo el ícono (19/10, Nico): era una píldora
                        con interruptor al lado del título, y competía con el nombre de la cámara.
                        El número de objetos va en un puntito sobre el ícono. */}
                    {vision && modo === "foto" && !enPaso && (
                        <>
                            <span className="w-4 h-px bg-white/15" />
                            <span className="relative">
                                <BotonRiel activo={verSiluetas} onClick={() => setVerSiluetas(!verSiluetas)}
                                    title={verSiluetas ? `Ocultar lo que detectó OmniVision (${vision.objetos.length})  ( O )` : `Mostrar lo que detectó OmniVision (${vision.objetos.length})  ( O )`}>
                                    <Sparkles size={15} />
                                </BotonRiel>
                                {vision.objetos.length > 0 && (
                                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--accion)] text-white text-[9.5px] font-bold tabular-nums grid place-items-center pointer-events-none">{vision.objetos.length}</span>
                                )}
                            </span>
                        </>
                    )}
                    </div></div>
                    {!limpio && <button type="button" onClick={alternarRiel} aria-expanded={rielAbierto} disabled={acercado && !rielFijo}
                        title={rielAbierto ? "Contraer los controles" : "Más controles: acercar, buscar parecidos, contorno, OmniVision…"}
                        aria-label={rielAbierto ? "Contraer los controles" : "Más controles"}
                        className="relative grid h-6 w-9 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white">
                        <ChevronDown size={15} className={cn("transition-transform duration-300", rielAbierto && "rotate-180")} />
                        {!rielAbierto && rielPrendidos > 0 && (
                            <span className="absolute -top-0.5 -right-0.5 grid h-3.5 min-w-[14px] place-items-center rounded-full bg-[var(--accion)] px-0.5 text-[9px] font-bold tabular-nums text-white pointer-events-none"
                                title={`${rielPrendidos} ${rielPrendidos === 1 ? "control prendido" : "controles prendidos"}`}>{rielPrendidos}</span>
                        )}
                    </button>}
                </div>

                {/* ── ABAJO · con qué se está mirando ──────────────────────────────── */}
                {!panel && modo !== "grabacion" && (
                    <div className={cn("visor-zona absolute bottom-0 inset-x-0 z-30 flex items-center justify-between px-5 md:px-7 py-3.5 pointer-events-none text-[11px] text-white/50 tabular-nums transition-opacity",
                        limpio && "opacity-0")}>
                        <span className="flex items-center gap-2.5">
                            {modo === "vivo" ? (
                                <>
                                    <Radio size={11} className="animate-pulse" style={{ color: "var(--visor-tono)" }} />
                                    <span className="font-semibold" style={{ color: "color-mix(in oklab, var(--visor-tono) 60%, #fff)" }}>
                                        En vivo
                                    </span>
                                    <span className="text-white/20">·</span>
                                    <span>el cuadro guardado es de {horaSeg(momento)}</span>
                                </>
                            ) : (
                                <span>H para ver la imagen limpia</span>
                            )}
                        </span>
                        <span className="flex items-center gap-2.5">
                            {acercado && <span>arrastrar para mover</span>}
                            {acercado && <span className="text-white/20">·</span>}
                            <span>Esc para {acercado ? "alejar" : enPaso ? "volver al evento" : "cerrar"}</span>
                        </span>
                    </div>
                )}

                {panel === "pasos" && !limpio && (
                    <TiraPasos pasos={pasos} viendo={pasoViendo?.id || null}
                        cargando={!!cargandoHistorial || (!!cargandoFicha && !pasos.length)}
                        onElegir={(p) => { setModo("foto"); setPasoViendo(p); }}
                        onCerrar={() => setPanel(null)} />
                )}
                {panel === "comportamiento" && abreConRostro && dr?.rostroId && !limpio && (
                    <ComportamientoRostro rostroId={dr.rostroId} nombre={dueno?.nombre || dr?.nombre || "Esta cara"} onCerrar={() => setPanel(null)} />
                )}
                {panel === "comportamiento" && !(abreConRostro && dr?.rostroId) && comportamiento && !limpio && (
                    <PanelComportamiento plate={datos?.plate || fila.plate} datos={comportamiento} viendo={pasoViendo?.id || null}
                        onElegir={(p) => { setModo("foto"); setPasoViendo(p.actual ? null : p); }}
                        onCerrar={() => setPanel(null)} />
                )}
                {/* Buscar parecidos baja como persiana DENTRO de esta ventana (antes era otra ventana a la derecha). */}
                <AnimatePresence>
                    {parecidos && fila.snapshotUrl && (
                        /*
                         * En un portero la búsqueda arranca por la PERSONA, no por el vehículo
                         * (18/11, Nico: «el botón de buscar parecidos en este tipo de eventos debe
                         * adaptarse, actualmente no anda»). Buscaba el objeto más grande del cuadro
                         * —que frente a un portero es el marco de la puerta o un auto de la calle— y
                         * comparaba contra una chapa que no existe. Ahora se limita a personas y
                         * entra con la persona que OmniVision ya marcó en esta foto.
                         */
                        <BuscarParecidos key="parecidos" foto={fila.snapshotUrl} instanteMs={new Date(fila.timestamp).getTime()}
                            chapa={abreConRostro && !chapaVisor.plate ? null : (chapaVisor.plate || fila.plate || null)}
                            grupo={abreConRostro && !chapaVisor.plate ? "persona" : undefined}
                            cajaInicial={abreConRostro ? (datos?.vision?.objetos || []).find((o) => o.grupo === "persona")?.caja ?? null : null}
                            titulo={abreConRostro && !chapaVisor.plate ? "Buscar esta persona" : undefined}
                            onCerrar={() => setParecidos(false)}
                            onVerGrabacion={(deviceId, ms, camara) => setGrabacionDe({ deviceId, ms, camara })} />
                    )}
                </AnimatePresence>
                {/* Compartir: un cajón dentro de la ventana, como «Exportar clip». */}
                {compartir && (
                    <CompartirEvento foto={fila.snapshotUrl || null} deviceId={fila.deviceId || null} deviceName={fila.cameraName || null}
                        instante={fila.timestamp} titulo={textoCompartir.titulo} lineas={textoCompartir.lineas} onCerrar={() => setCompartir(false)} />
                )}
            </motion.div>

            {grabacionDe && (
                <VerGrabacion deviceId={grabacionDe.deviceId} nombre={grabacionDe.camara} instanteMs={grabacionDe.ms} onClose={() => setGrabacionDe(null)} />
            )}
            {abrirCamara && fila.deviceId && (
                <VerGrabacion deviceId={fila.deviceId} nombre={fila.cameraName} tab={abrirCamara}
                    instanteMs={new Date(fila.timestamp).getTime()} onClose={() => setAbrirCamara(null)} />
            )}
        </div>
    );
}

/** Un botón del riel de la derecha: redondo y de vidrio, como el resto del riel. */
function BotonRiel({ children, onClick, title, activo, disabled }: {
    children: React.ReactNode; onClick: () => void; title: string; activo?: boolean; disabled?: boolean;
}) {
    return (
        <button type="button" onClick={onClick} title={title} aria-label={title} disabled={disabled}
            className={cn("visor-vidrio w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-25",
                activo ? "visor-vidrio-activo text-white" : "text-white/85 hover:text-white")}>
            {children}
        </button>
    );
}

/**
 * La relectura de OmniVision: si la cámara no leyó la chapa, qué leyó OmniVision recortando el
 * vehículo. Un renglón más de la sección, con el recorte de la chapa para comparar.
 */
function Relectura({ r }: { r: NonNullable<DatosVisor["relectura"]> }) {
    const leyo = r.plate && (r.estado === "LEIDA" || r.estado === "DUDOSA");
    return (
        <div className="grid grid-cols-[92px_1fr] items-center gap-3 py-[3px] mt-0.5 text-[12.5px] leading-snug">
            <span className="text-white/50">Releyó</span>
            <span className="flex items-center gap-2.5 min-w-0">
                {r.chapa && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={r.chapa} alt="" className="h-7 w-auto max-w-[96px] rounded-[4px] object-contain bg-black border border-white/20" />
                )}
                {leyo ? (
                    <span className="min-w-0">
                        <b className="text-white tracking-wider">{r.plate}</b>
                        {r.confianza != null && <span className="text-white/50 tabular-nums"> · {Math.round(r.confianza * 100)} %</span>}
                        <span className={cn("block text-[11px]", r.estado === "DUDOSA" ? "visor-aviso" : "text-white/45")}>
                            {r.estado === "DUDOSA" ? "Dudosa: confirmala mirando la foto." : "Sugerencia: no cambia el evento ni la barrera."}
                        </span>
                    </span>
                ) : (
                    <span className="text-white/55">
                        {r.estado === "SIN_CHAPA" ? "Recortó el vehículo pero no encontró la chapa."
                            : r.estado === "SIN_VEHICULO" ? "No encontró un vehículo para releer."
                                : "No pudo releer la chapa."}
                    </span>
                )}
            </span>
        </div>
    );
}

const iniciales = (n?: string | null) => String(n || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase() || "").join("") || "?";

/**
 * Quién es, en grande: el residente, el proveedor o la visita (27/11). El nombre a 20 px, su papel
 * en una pastilla del tono que corresponde y el lote con su ícono; abajo, lo que sirve para actuar
 * (teléfono, cuándo viene, hasta cuándo). Tonos de estado, no de acción: bien = del padrón,
 * info = proveedor, aviso = visita.
 */
function TarjetaQuien({ icono: I, iniciales: ini, titulo, rol, lote, renglones, tono }: {
    icono: React.ComponentType<{ size?: number; className?: string }> | null; iniciales?: string;
    titulo: string; rol: string; lote: string | null; tono: "bien" | "info" | "aviso";
    renglones: ({ I: React.ComponentType<{ size?: number; className?: string }>; t: string } | null)[];
}) {
    return (
        <div className="rounded-[10px] bg-white/[0.06] p-3.5">
            <div className="flex items-start gap-3">
                <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-full text-[16px] font-bold", tono === "bien" ? "pleno-bien" : tono === "info" ? "pleno-info" : "pleno-aviso")}>
                    {I ? <I size={20} /> : ini}
                </span>
                <div className="min-w-0 flex-1">
                    <p className="truncate text-[20px] font-bold leading-tight tracking-[-0.01em] text-white" title={titulo}>{titulo}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className={cn("rounded-full px-2 py-0.5 text-[11.5px] font-bold", tono === "bien" ? "chip-bien" : tono === "info" ? "chip-info" : "chip-aviso")}>{rol}</span>
                        {lote && <span className="inline-flex items-center gap-1 text-[14px] font-semibold text-white/90"><Home size={14} className="text-white/60" />{lote}</span>}
                    </div>
                </div>
            </div>
            {renglones.some(Boolean) && (
                <div className="mt-3 space-y-1.5 border-t border-white/10 pt-2.5">
                    {renglones.filter((r): r is NonNullable<typeof r> => !!r).map(({ I: Ico, t }, i) => (
                        <p key={i} className="flex items-center gap-2 text-[13.5px] tabular-nums text-white/85"><Ico size={14} className="shrink-0 text-white/50" />{t}</p>
                    ))}
                </div>
            )}
        </div>
    );
}
