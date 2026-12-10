/**
 * Las reglas del Monitor LPR que no dependen de la pantalla (30/11).
 *
 * Salieron de medir el lab una semana (claude/monitor-lpr-mejoras-propuesta-2026-11-30.md):
 *  · la pantalla traía las últimas 50 lecturas para las dos columnas juntas: 21 minutos de mediana,
 *    7 en la hora pico; con 74 % de salidas, a Entradas le quedaban unas 13. Ahora se piden POR
 *    SENTIDO, y las anteriores se traen de a tandas;
 *  · todas las filas pesaban igual (71 % eran chapas que no son de nadie, 19 % sin leer): `atencion`
 *    dice cuáles piden que alguien las mire, y el resto queda tranquilo;
 *  · el pedido se repetía entero cada 5 s (141 KB): app/actions/monitor-lpr.ts contesta «igual que
 *    antes» cuando el navegador ya lo tiene.
 *
 * Sin nada de Node: este archivo lo usa también la pantalla.
 */
export type Sentido = "ENTRY" | "EXIT";
export const SENTIDOS: Sentido[] = ["ENTRY", "EXIT"];
/** Cuántas lecturas se traen por sentido, y de a cuántas las anteriores. */
export const POR_SENTIDO = 30;
/** Hasta cuántas se guardan por sentido cuando se van trayendo las anteriores: es un monitor, no el historial. */
export const TOPE_POR_SENTIDO = 240;
/** La ventana del monitor. Lo anterior se mira en el Historial. */
export const VENTANA_MS = 24 * 3600_000;

const SIN_LEER = new Set(["NO_LEIDA", "UNKNOWN", "S/P"]);
export const esSinLeer = (p?: string | null) => !p || SIN_LEER.has(String(p).toUpperCase());

type Fila = { id: string; timestamp: string | Date; direction?: string | null };
const ms = (f: Fila) => new Date(f.timestamp).getTime();

/**
 * Lo que queda en pantalla después de un refresco. `cabeza` es lo que contestó el servidor: las más
 * nuevas de cada sentido. De lo que ya había se conserva:
 *  · lo ANTERIOR a la cabeza, que la persona fue trayendo con «Ver anteriores» (sólo si la cabeza
 *    vino llena: si vino corta, el servidor no tiene nada más viejo y lo que hubiera sobra);
 *  · lo que entró por el vivo mientras el pedido viajaba (`recienLlegadas`): el servidor contestó
 *    antes de verlo, y sacarlo lo haría parpadear hasta el refresco siguiente.
 * Lo demás sale: una lectura que el servidor ya no devuelve dentro de su tramo se juntó con otra,
 * se descartó o dejó de cumplir el filtro.
 */
export function unirLecturas<T extends Fila>(previas: T[], cabeza: T[], topes: Record<Sentido, number>, recienLlegadas: ReadonlySet<string> = new Set(), porSentido = POR_SENTIDO): T[] {
    const enCabeza = new Set(cabeza.map((f) => f.id));
    const out: T[] = [];
    for (const s of SENTIDOS) {
        const c = cabeza.filter((f) => f.direction === s);
        const llena = c.length >= porSentido;
        const piso = c.length ? Math.min(...c.map(ms)) : null;
        const viejas = llena && piso != null ? previas.filter((f) => f.direction === s && !enCabeza.has(f.id) && ms(f) < piso) : [];
        const nuevas = previas.filter((f) => f.direction === s && !enCabeza.has(f.id) && recienLlegadas.has(f.id));
        out.push(...[...nuevas, ...c, ...viejas].sort((a, b) => ms(b) - ms(a)).slice(0, Math.max(porSentido, topes[s] || porSentido)));
    }
    // Lo que no es entrada ni salida (lecturas de adentro): sólo lo del vivo que todavía no se refrescó.
    out.push(...cabeza.filter((f) => f.direction !== "ENTRY" && f.direction !== "EXIT"), ...previas.filter((f) => f.direction !== "ENTRY" && f.direction !== "EXIT" && !enCabeza.has(f.id) && recienLlegadas.has(f.id)));
    const vistos = new Set<string>();
    return out.filter((f) => (vistos.has(f.id) ? false : (vistos.add(f.id), true))).sort((a, b) => ms(b) - ms(a));
}

/** Lo que entra por el vivo, arriba de lo que había, sin pasarse del tope de su sentido. */
export function sumarDelVivo<T extends Fila>(previas: T[], nuevas: T[], topes: Record<Sentido, number>, porSentido = POR_SENTIDO): T[] {
    const ids = new Set(nuevas.map((f) => f.id));
    const todas = [...nuevas, ...previas.filter((f) => !ids.has(f.id))].sort((a, b) => ms(b) - ms(a));
    const cuenta: Record<string, number> = {};
    return todas.filter((f) => {
        const s = f.direction === "ENTRY" || f.direction === "EXIT" ? f.direction : "OTRO";
        cuenta[s] = (cuenta[s] || 0) + 1;
        return cuenta[s] <= (s === "OTRO" ? porSentido : Math.max(porSentido, topes[s as Sentido] || porSentido));
    });
}

/* ───────── Qué pide atención ───────── */

export type Atencion = {
    /** "alerta": lista negra o en búsqueda. "mirar": alguien tiene que decidir algo. null: fila tranquila. */
    nivel: "alerta" | "mirar" | null;
    /** Por qué, en pocas palabras, para el pie de la fila. */
    motivo: string | null;
};

export type LecturaParaAtencion = {
    decision?: string | null; plateDetected?: string | null; timestamp: string | Date;
    user?: { id?: string | null } | null; details?: string | null;
    watch?: { category?: string | null } | null;
};
/** Cuánto se le da a OmniVision para completar una sin leer antes de contarla como «para mirar» (medido: p90 3,8 s). */
export const ESPERA_RELECTURA_MS = 8_000;

/**
 * ¿Esta lectura pide que alguien la mire? Las que no, van tranquilas: en el lab, 7 de cada 10 son
 * chapas que no son de nadie pasando, y con el mismo sello rojo que una lista negra no se ve nada.
 */
export function atencionDe(e: LecturaParaAtencion, extra: { /** Hay una chapa del padrón parecida a la leída. */ parecida?: boolean; /** La relectura de OmniVision, si ya llegó. */ relectura?: { estado?: string | null; plate?: string | null } | null; /** Para saber si una sin leer es reciente; sin esto, la hora de ahora. */ ahora?: number } = {}): Atencion {
    const cat = String(e.watch?.category || "").toUpperCase();
    // Las categorías de lib/watch-categories. La autorizada (WHITELISTED) no pide nada.
    if (cat === "BLACKLISTED") return { nivel: "alerta", motivo: "En la lista negra" };
    if (cat === "SEARCH") return { nivel: "alerta", motivo: "En búsqueda" };
    const permitida = e.decision === "GRANT";
    const det = String(e.details || "");
    if (!permitida && det.startsWith("Proveedor del lote")) return { nivel: "mirar", motivo: "Proveedor fuera de su horario" };
    if (!permitida && e.user?.id) return { nivel: "mirar", motivo: "Es del padrón y no se le permitió" };
    if (esSinLeer(e.plateDetected)) {
        const r = extra.relectura;
        // OmniVision ya la leyó: hay una chapa para confirmar. Si miró y no pudo, o no llegó, la lee una persona.
        if (r?.plate) return { nivel: "mirar", motivo: "Sin lectura: OmniVision propone una" };
        if (r) return { nivel: "mirar", motivo: "Sin lectura: OmniVision tampoco la leyó" };
        const hace = (extra.ahora ?? Date.now()) - new Date(e.timestamp).getTime();
        return hace > ESPERA_RELECTURA_MS ? { nivel: "mirar", motivo: "Sin lectura" } : { nivel: null, motivo: null };
    }
    if (!permitida && extra.parecida) return { nivel: "mirar", motivo: "Se parece a una del padrón" };
    return { nivel: null, motivo: null };
}

/** El resultado, dicho en castellano y sin gritar: sólo «Denegada» a alguien del padrón va en rojo. */
export function resultadoDe(e: LecturaParaAtencion): { texto: string; tono: "bien" | "mal" | "aviso" | "quieto" } {
    if (e.decision === "GRANT") return { texto: "Permitida", tono: "bien" };
    if (esSinLeer(e.plateDetected)) return { texto: "Sin lectura", tono: "aviso" };
    if (e.user?.id) return { texto: "Denegada", tono: "mal" };
    if (String(e.details || "").startsWith("Proveedor del lote")) return { texto: "Fuera de horario", tono: "aviso" };
    return { texto: "No registrada", tono: "quieto" };
}

/**
 * La segunda imagen que mandó la cámara con el evento (details: «PlateCrop: clave»). OJO: no
 * siempre es la chapa — ver `fotosDeFila`. Para mostrar una chapa se usa aquella, no ésta.
 */
export function recorteDeCamara(details?: string | null): string | null {
    const m = String(details || "").match(/PlateCrop:\s*([^,\s]+)/);
    return m ? m[1] : null;
}

/**
 * El webhook guarda la segunda imagen como `plate_<lo que leyó la cámara>_<hora>.jpg`. Si ahí dice
 * NO_LEIDA, la cámara no leyó — aunque después el evento tenga chapa, porque la validó OmniVision
 * o la cargó el guardia. El nombre no cambia con esas correcciones; `plateDetected` sí.
 */
const RECORTE_SIN_LECTURA = /(^|\/)plate_(NO_LEIDA|UNKNOWN)_/i;

export type FotosDeFila = {
    /** Recortes de la CHAPA, en el orden en que se prueban (si uno no carga, el siguiente). */
    chapas: string[];
    /** Foto del vehículo, cuando no hay chapa que mostrar. Es grande: se pide achicada. */
    vehiculo: string | null;
};

/**
 * Qué foto va a la izquierda de la fila (10/12, Nico: «en algunas no muestra la matrícula,
 * inclusive si es OmniAccess únicamente quien la lee»).
 *
 * La cámara manda siempre una segunda imagen y se guardaba como «recorte de la chapa» fuera lo que
 * fuera. Medido en el lab sobre 3 días: cuando la cámara leyó, el 94 % es la chapa (128×64 px,
 * 4 KB); cuando NO leyó, el 100 % es el vehículo (mediana 1776×1440 px, 217 KB). La fila prefería
 * eso antes que el recorte de OmniVision, que en 4.425 lecturas suyas no se mostró ni una vez: en
 * las 219 que leyó sólo ella, el guardia veía el auto y no la chapa que tenía que comparar.
 *
 * Entonces: si la cámara no leyó, lo suyo no es una chapa. La chapa es la de OmniVision, y la
 * imagen de la cámara pasa a ser lo que es: la foto del vehículo, para cuando nadie leyó nada.
 */
export function fotosDeFila(
    ev: { plateDetected?: string | null; details?: string | null },
    relectura?: { chapa?: string | null; recorte?: string | null } | null,
): FotosDeFila {
    const camara = recorteDeCamara(ev.details);
    const laCamaraLeyo = !esSinLeer(ev.plateDetected) && !(camara && RECORTE_SIN_LECTURA.test(camara));
    const lista = (l: (string | null | undefined)[]) => l.filter((x): x is string => !!x);
    if (laCamaraLeyo) return { chapas: lista([camara, relectura?.chapa]), vehiculo: null };
    return { chapas: lista([relectura?.chapa]), vehiculo: camara || relectura?.recorte || null };
}

/* ───────── Frecuentes sin registrar ───────── */

/**
 * Una chapa que no es de nadie y vuelve. En el lab, 354 chapas sin dueño aparecieron en tres días
 * distintos o más en una semana, y eran el 35 % de las lecturas sin dueño: en un barrio son el
 * servicio de una casa, un familiar, un proveedor sin cargar. Se cuenta por DÍAS y no por lecturas:
 * un auto que pasa seis veces en una tarde no es frecuente, uno que viene cuatro días sí.
 */
export const FRECUENTE_VENTANA_DIAS = 7;
export const FRECUENTE_DIAS_MIN = 3;
/** Cuántas se muestran en la bandeja, y cuántas chapas «no es de acá» se recuerdan como mucho. */
export const FRECUENTES_A_LA_VISTA = 60;
export const TOPE_IGNORADAS = 3000;

export const normalizarChapa = (p?: string | null) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** «4 de los últimos 7 días». */
export function fraseDeFrecuencia(dias: number, ventana = FRECUENTE_VENTANA_DIAS): string {
    return dias >= ventana ? `los ${ventana} días de la última semana` : `${dias} de los últimos ${ventana} días`;
}

/** La lista de chapas marcadas «no es de acá», como está guardada. Lo que no se entiende, se ignora. */
export function leerIgnoradas(crudo?: string | null): string[] {
    try {
        const v = JSON.parse(crudo || "[]");
        return Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === "string" || typeof x === "number").map((x) => normalizarChapa(String(x))).filter((x) => x.length >= 4 && x.length <= 12))] : [];
    } catch { return []; }
}

/** La lista con una chapa sumada o quitada. Si se pasa del tope salen las más viejas (las primeras). */
export function conIgnorada(lista: string[], chapa: string, ignorar: boolean): string[] {
    const c = normalizarChapa(chapa);
    if (c.length < 4 || c.length > 12) return lista;
    const sin = lista.filter((x) => x !== c);
    return ignorar ? [...sin, c].slice(-TOPE_IGNORADAS) : sin;
}
