/**
 * Los prefijos que de verdad se leen en este sitio, y la corrección por prefijo (28/11).
 *
 * Nico: «tener todos los prefijos bien mapeados, luego intentar match con las lecturas con posibles
 * correcciones según los prefijos existentes».
 *
 * DOS COSAS, y las dos salen de lo mismo —las lecturas de los últimos 90 días—:
 *
 * 1. LOS PREFIJOS OBSERVADOS. El mapa de `categoria-chapa` está escrito a mano y las fuentes no
 *    publican las series particulares del interior ni hasta dónde llegó la de Montevideo. Esto las
 *    cuenta solo: por cada prefijo de tres letras, cuántas chapas FIRMES (leídas tres veces o más)
 *    lo llevan, y qué dice el mapa de él. Un prefijo con chapas firmes que el mapa no conoce es
 *    «nuevo»: o la serie avanzó (SDP, SDQ…), o hay una localidad sin anotar, o es una mala lectura
 *    que se repite. Lo decide una persona mirando la tabla.
 *
 * 2. LA CORRECCIÓN POR PREFIJO, EN SOMBRA. Medido (90 días): de 16.757 chapas uruguayas distintas,
 *    10.765 se leyeron UNA sola vez, y las letras del interior están infladas por malas lecturas
 *    (por cada chapa firme de Montevideo hay 2,8 de una sola lectura; de Paysandú, 20). El prefijo
 *    sirve de GATILLO: una lectura cuyo prefijo no existe (empieza con T–Z), es raro en este sitio,
 *    o tiene formato extranjero, se compara con las chapas conocidas —el padrón y las leídas cinco
 *    veces o más—. Si hay UNA candidata clara, se anota. No cambia el evento: se registra para que
 *    alguien mire la foto y diga si acertó. Con dos semanas de eso se sabe si se puede prender.
 *
 *    El prefijo solo NO corrige: O, Q y D son tres departamentos válidos, y «SQH» puede ser «SDH»
 *    mal leída o una moto de verdad. Por eso la candidata tiene que EXISTIR.
 *
 * Sin base ni red: lo usan el servidor (lib/prefijos-servidor), las pantallas y las pruebas.
 */
import { normalizarChapa, type FormatoChapa } from "@/lib/formato-chapa";
import { leerChapa, SERIE_PARTICULAR } from "@/lib/categoria-chapa";
import { costoEntre, posicionesDistintas } from "@/lib/chapas-parecidas";

/** Con cuántas lecturas una chapa es «firme»: una sola puede ser cualquier cosa; tres, casi nunca. */
export const LECTURAS_FIRME = 3;
/** Con cuántas lecturas una chapa leída vale de candidata para corregir otra (más exigente que firme). */
export const LECTURAS_CONOCIDA = 5;
/** Un prefijo de dos letras con menos chapas firmes que esto es «raro» en este sitio. */
export const PREFIJO_RARO = 3;
/** Hasta qué distancia se sugiere: una letra cualquiera, o varias confusiones típicas del OCR. */
export const COSTO_SOMBRA = 1;
/** Cuánto mejor que la segunda tiene que ser la candidata para que sea «clara» (la regla de `sugerenciasParecidas`). */
export const VENTAJA_CLARA = 0.3;
/** Cuántos días de lecturas se miran. */
export const DIAS_OBSERVADOS = 90;

const limpia = (p: unknown) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const ES_UY = (f: FormatoChapa) => f === "UY" || f === "UY_MOTO";

export type ConteoChapa = { plate: string; lecturas: number; primera?: string | null; ultima?: string | null };

/**
 * Qué dice el mapa de un prefijo:
 *   particular        una serie particular que el mapa conoce
 *   categoria         una categoría o una serie fija (taxi, oficial, Ejército…)
 *   nuevo             chapas firmes en un prefijo particular que el mapa NO tiene anotado
 *   sin-departamento  empieza con T–Z
 */
export type EstadoPrefijo = "particular" | "categoria" | "nuevo" | "sin-departamento";
export type PrefijoObservado = {
    prefijo: string;
    estado: EstadoPrefijo;
    /** «Particular de Montevideo», «Taxi de Canelones»… lo que diría de una chapa con ese prefijo. */
    dice: string;
    /** Chapas firmes con ese prefijo, y cuántas de ellas son motos (tres números). */
    chapas: number;
    motos: number;
    lecturas: number;
    primera: string | null;
    ultima: string | null;
};
export type ResumenPrefijos = {
    prefijos: PrefijoObservado[];
    /** Chapas firmes por prefijo de DOS letras: es contra lo que se decide si un prefijo es raro. */
    dosLetras: Record<string, number>;
    /** Cuántas chapas uruguayas firmes entraron en la cuenta, y cuántas se leyeron una sola vez. */
    firmes: number;
    unaSolaVez: number;
};

/** El estado de un prefijo de tres letras, según el mapa escrito a mano. */
export function estadoDePrefijo(prefijo: string, moto: boolean): { estado: EstadoPrefijo; dice: string } {
    const l = leerChapa(prefijo + (moto ? "123" : "1234"));
    if (!l) return { estado: "nuevo", dice: "—" };
    if (l.sinDepartamento) return { estado: "sin-departamento", dice: l.frase };
    if (l.categoria) return { estado: "categoria", dice: l.frase };
    const s = SERIE_PARTICULAR[prefijo[0]];
    const conocida = !!s && (moto && s.motos ? s.motos : s.autos).includes(prefijo[1]);
    return { estado: conocida ? "particular" : "nuevo", dice: l.frase };
}

/** De las lecturas agrupadas por chapa, los prefijos observados. Sólo chapas uruguayas con forma exacta. */
export function resumirPrefijos(conteos: ConteoChapa[]): ResumenPrefijos {
    const por = new Map<string, { chapas: number; motos: number; lecturas: number; primera: string | null; ultima: string | null }>();
    const dosLetras: Record<string, number> = {};
    let firmes = 0, unaSolaVez = 0;
    for (const c of conteos) {
        const p = limpia(c.plate), n = normalizarChapa(p);
        if (!n || n.plate !== p || !ES_UY(n.formato)) continue;
        if (c.lecturas === 1) unaSolaVez++;
        if (c.lecturas < LECTURAS_FIRME) continue;
        firmes++;
        dosLetras[p.slice(0, 2)] = (dosLetras[p.slice(0, 2)] || 0) + 1;
        const k = p.slice(0, 3), v = por.get(k) || { chapas: 0, motos: 0, lecturas: 0, primera: null, ultima: null };
        v.chapas++; v.lecturas += c.lecturas; if (n.formato === "UY_MOTO") v.motos++;
        if (c.primera && (!v.primera || c.primera < v.primera)) v.primera = c.primera;
        if (c.ultima && (!v.ultima || c.ultima > v.ultima)) v.ultima = c.ultima;
        por.set(k, v);
    }
    // Un prefijo con autos y motos se mira como lo que más tiene; empatado, como moto (SPA: la serie es de motos).
    const prefijos = [...por.entries()].map(([prefijo, v]) => ({ prefijo, ...estadoDePrefijo(prefijo, v.motos * 2 >= v.chapas && v.motos > 0), ...v }))
        .sort((a, b) => a.prefijo.localeCompare(b.prefijo));
    return { prefijos, dosLetras, firmes, unaSolaVez };
}

export type MotivoSombra = "sin-departamento" | "fuera-del-mapa" | "prefijo-raro" | "formato-extranjero";
/** A una chapa FIRME sólo se le discute el prefijo con confusiones típicas del OCR, no con una letra cualquiera. */
export const COSTO_SOMBRA_FIRME = 0.7;
export type Conocida = { plate: string; padron: boolean; lecturas: number };
export type SugerenciaSombra = {
    sugerida: string;
    costo: number;
    motivo: MotivoSombra;
    /** La sugerida es del padrón (si no, es una chapa que se leyó varias veces). */
    padron: boolean;
    lecturas: number;
    /** Qué posiciones cambian, para marcarlas. */
    distintas: number[];
};

/**
 * Por qué una lectura es sospechosa por su prefijo, o null si no lo es.
 * `propias`: cuántas veces se leyó esa misma chapa.
 *
 * Una chapa FIRME también puede ser una mala lectura, si la cámara se equivoca siempre igual. Medido
 * el 28/11: en Montevideo aparecieron 17 chapas firmes con «SQ» (SQL 5, SQA 4, SQM 3…), una serie que
 * no existe: son SDL, SDA, SDM —las series más comunes— con la D leída como Q. Por conteo, «SQ» no
 * es raro; por el mapa, sí. Por eso el mapa se mira antes que la cuenta, y vale también para las
 * firmes. Lo que NO vale para una firme es «raro en este sitio» ni «formato extranjero»: si se leyó
 * tres veces igual y el mapa no la contradice, lo raro no es la lectura.
 */
export function motivoDeSospecha(leida: string, propias: number, dosLetras: Record<string, number>): MotivoSombra | null {
    const p = limpia(leida), n = normalizarChapa(p);
    // Sólo lo que tiene forma exacta de chapa: lo que ya hubo que corregir por posición es otro asunto.
    if (!n || n.plate !== p) return null;
    const firme = propias >= LECTURAS_FIRME;
    if (n.formato === "BR" || n.formato === "AR" || n.formato === "PY") return firme ? null : "formato-extranjero";
    if (!ES_UY(n.formato)) return null;
    const e = estadoDePrefijo(p.slice(0, 3), n.formato === "UY_MOTO").estado;
    if (e === "sin-departamento") return "sin-departamento";
    if (e === "nuevo") return "fuera-del-mapa";
    return !firme && (dosLetras[p.slice(0, 2)] || 0) < PREFIJO_RARO ? "prefijo-raro" : null;
}

/**
 * La corrección que se sugeriría para una lectura sospechosa: la chapa conocida más parecida, sólo si
 * es UNA y clara. Con dos candidatas igual de cerca no se sugiere ninguna: sugerir es casi decidir.
 */
export function sugerirPorPrefijo(leida: string, c: { propias: number; dosLetras: Record<string, number>; conocidas: Conocida[] }): SugerenciaSombra | null {
    const p = limpia(leida);
    const motivo = motivoDeSospecha(p, c.propias, c.dosLetras);
    if (!motivo) return null;
    // A una firme se le exige más: sólo confusiones típicas, y contra una chapa que se leyó MÁS que ella.
    const firme = c.propias >= LECTURAS_FIRME, tope = firme ? COSTO_SOMBRA_FIRME : COSTO_SOMBRA;
    let a: (Conocida & { costo: number }) | null = null, b: number | null = null;
    for (const k of c.conocidas) {
        if (k.plate === p) { if (k.padron) return null; continue; }   // es de alguien del padrón: no hay nada que corregir
        if (k.plate.length !== p.length) continue;         // el prefijo se corrige cambiando letras, no agregando
        if (firme && !k.padron && k.lecturas <= c.propias) continue;
        const costo = costoEntre(p, k.plate);
        if (costo > tope) continue;
        if (!a || costo < a.costo) { b = a ? a.costo : b; a = { ...k, costo }; }
        else if (b === null || costo < b) b = costo;
    }
    if (!a || (b !== null && b - a.costo < VENTAJA_CLARA)) return null;
    return { sugerida: a.plate, costo: a.costo, motivo, padron: a.padron, lecturas: a.lecturas, distintas: posicionesDistintas(p, a.plate) };
}

/** Cómo se dice el parecido, para una persona: no «0,35». */
export function parecidoEnPalabras(costo: number): string {
    if (costo <= 0.35) return "una confusión típica";
    if (costo <= 0.7) return "dos confusiones típicas";
    if (costo < 1) return "varias confusiones típicas";
    return "una letra cualquiera";
}

export const MOTIVO_DICE: Record<MotivoSombra, { rotulo: string; explica: string }> = {
    "sin-departamento": { rotulo: "Sin departamento", explica: "Empieza con una letra que no es de ningún departamento (van de la A a la S)." },
    "fuera-del-mapa": { rotulo: "Fuera del mapa", explica: "Sus letras no son una serie particular ni una categoría que el mapa de prefijos conozca para ese departamento. Si la serie existe de verdad, hay que anotarla en el mapa." },
    "prefijo-raro": { rotulo: "Prefijo raro", explica: "Sus dos primeras letras casi no aparecen entre las chapas que se leen seguido en este sitio." },
    "formato-extranjero": { rotulo: "Formato extranjero", explica: "Tiene forma de chapa de Brasil, Argentina o Paraguay, se leyó una sola vez y se parece a una chapa conocida." },
};

/**
 * EL VEREDICTO DE OMNIVISION (30/11). Nico: «intentar que la moderación manual sea mínima».
 *
 * La corrección en sombra esperaba que una persona mirara 402 fotos, y no las miró nadie: sin
 * veredictos no había con qué decidir si se prende. Pero las cámaras con doble verificación ya
 * tienen un segundo lector que miró la MISMA foto por su cuenta —OmniVision—, y ese sí contesta:
 *
 *   · leyó la SUGERIDA: acertó. La regla del prefijo eligió una matrícula conocida sin mirar la
 *     foto, y un lector que no sabe nada del prefijo leyó justo esa. Que coincidan por azar en una
 *     matrícula entera no pasa (medido con un padrón de mentira: 50 contra 1 y 0).
 *   · leyó LO MISMO que la cámara: no acertó. Dos lectores distintos vieron lo mismo; la matrícula
 *     rara era de verdad y «corregirla» la habría roto.
 *   · leyó una TERCERA: no dice nada. Medido en el lab: de 97, 88 las leyó con dudas y 78 no las leyó
 *     nunca ninguna cámara: ahí OmniVision tampoco vio bien. Queda para una persona.
 *   · no leyó matrícula, o no hay relectura: queda para una persona.
 *
 * El criterio es el MISMO para los dos lados (cuenta lo que leyó, con dudas o sin ellas): exigirle
 * seguridad a un lado y no al otro habría inflado el acierto. La seguridad se guarda aparte, para
 * poder mirar el acierto de las seguras y el de las dudosas por separado.
 */
export type JuicioOmni = "leyo-la-sugerida" | "leyo-lo-mismo" | "leyo-otra" | "sin-chapa" | "sin-relectura";
export type RelecturaDeSombra = { estado?: string | null; plate?: string | null; confianza?: number | null } | null | undefined;
/** Con quién firma OmniVision un veredicto: es lo que distingue los suyos de los de una persona. */
export const JUEZ_OMNIVISION = "OmniVision";

/** Los estados de una relectura en los que OmniVision no llegó a mirar la foto. */
const NO_MIRO = new Set(["SIN_FOTO", "ERROR"]);
/** ¿Esta relectura ya dice algo que valga guardar? Una con error se puede reintentar: se espera. */
export const relecturaSirve = (r: RelecturaDeSombra): boolean => !!r && !!r.estado && !NO_MIRO.has(r.estado);

export function juicioDeOmniVision(leida: string, sugerida: string, r: RelecturaDeSombra): { juicio: JuicioOmni; veredicto: "bien" | "mal" | null; segura: boolean; confianza: number | null } {
    const nada = { veredicto: null, segura: false, confianza: null } as const;
    // Sin foto o con error no la miró: no es lo mismo que mirarla y no encontrar una matrícula.
    if (!r || !r.estado || NO_MIRO.has(r.estado)) return { juicio: "sin-relectura", ...nada };
    const o = limpia(r.plate);
    if (!o) return { juicio: "sin-chapa", ...nada };
    // La relectura guarda la confianza de 0 a 1; acá sale en por ciento, como en el resto de las pantallas.
    const confianza = typeof r.confianza === "number" && isFinite(r.confianza) ? Math.round(Math.max(0, Math.min(1, r.confianza)) * 100) : null;
    const segura = r.estado === "LEIDA";
    if (o === limpia(sugerida)) return { juicio: "leyo-la-sugerida", veredicto: "bien", segura, confianza };
    if (o === limpia(leida)) return { juicio: "leyo-lo-mismo", veredicto: "mal", segura, confianza };
    return { juicio: "leyo-otra", veredicto: null, segura, confianza };
}

export const JUICIO_DICE: Record<JuicioOmni, { rotulo: string; explica: string }> = {
    "leyo-la-sugerida": { rotulo: "Leyó la conocida", explica: "OmniVision miró la misma foto y leyó la matrícula conocida que sugería el prefijo: la corrección acertó." },
    "leyo-lo-mismo": { rotulo: "Leyó lo mismo", explica: "OmniVision miró la misma foto y leyó lo mismo que la cámara: la matrícula era así de verdad, y corregirla la habría roto." },
    "leyo-otra": { rotulo: "Leyó otra", explica: "OmniVision leyó una tercera matrícula, que no es la de la cámara ni la sugerida. No alcanza para decir quién tiene razón: mirá la foto." },
    "sin-chapa": { rotulo: "No leyó matrícula", explica: "OmniVision miró la foto y no encontró una matrícula legible. Mirá la foto." },
    "sin-relectura": { rotulo: "Sin relectura", explica: "OmniVision no miró esta foto, o la miró hace tanto que su relectura ya se borró antes de que se guardara acá." },
};

/**
 * Entre cuánto y cuánto puede estar el acierto de verdad, con las que se revisaron (intervalo de
 * Wilson al 95 %). «33 de 42 bien» es 79 %, pero con 42 casos el acierto real puede ser 64 % u 88 %:
 * un porcentaje sin su margen invita a prender algo que no se midió lo suficiente.
 */
export function margenDeAcierto(bien: number, revisadas: number): { desde: number; hasta: number } | null {
    if (!(revisadas > 0) || bien < 0 || bien > revisadas) return null;
    const z = 1.96, p = bien / revisadas, d = 1 + (z * z) / revisadas;
    const centro = (p + (z * z) / (2 * revisadas)) / d;
    const medio = (z * Math.sqrt((p * (1 - p)) / revisadas + (z * z) / (4 * revisadas * revisadas))) / d;
    return { desde: Math.max(0, Math.round((centro - medio) * 100)), hasta: Math.min(100, Math.round((centro + medio) * 100)) };
}
