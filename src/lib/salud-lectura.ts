/**
 * La salud de lectura de una lectora ANPR: las reglas (30/11). Nico: «tasa de lectura, porcentaje
 * corregido y sin lectura, de día y de noche; aviso cuando una cámara se degrada (lente sucio,
 * encuadre movido); informe mensual para la administración».
 *
 * La tasa de lectura que ya había (lib/tasa-lectura) contesta «¿cuánto lee?». Le faltaban dos
 * cosas, y las dos salieron de medir el lab antes de escribir esto:
 *
 * 1. LEER NO ES LEER BIEN. «LPR Salida» deja sin leer el 4 % —la mejor de las tres— y, sin
 *    embargo, cuando OmniVision relee la misma foto y está segura, coincide con ella sólo en el
 *    80 % (las otras dos, 97 %). Para la tasa era la cámara sana. El ACUERDO con OmniVision es el
 *    único número que ve una cámara que lee mal.
 *
 * 2. CADA CÁMARA TIENE SU NORMAL. «MATRICULA SALIDA» deja sin leer el 34 % de día con un desvío de
 *    15 puntos entre un día y otro; «LPR Entrada», 12 % con un desvío de 4. Un umbral fijo («avisar
 *    si pasa de 30 %») avisa siempre de una y nunca de la otra. Por eso la degradación se mide
 *    contra la base DE ESA CÁMARA en ESA franja, y la suba que cuenta depende de cuánto varía ella.
 *
 * Sin base ni red: lo usan el servidor (lib/salud-lectura-servidor), la pantalla, el informe y las
 * pruebas.
 */

export type Franja = "dia" | "noche";
export const FRANJAS: Franja[] = ["dia", "noche"];
export const FRANJA_DICE: Record<Franja, string> = { dia: "De día", noche: "De noche" };

/** Lo que se guarda por cámara, por día del barrio y por franja (el modelo SaludLecturaDia). */
export type DiaSalud = {
    dia: string; franja: Franja;
    /** Vehículos que la lectora avisó (sin los avisos dobles). */
    capturas: number;
    /** Avisos sin matrícula pegados a una lectura de la misma cámara: el mismo vehículo, que sí leyó. No cuentan. */
    dobles: number;
    /** De esas, las que la cámara no leyó (las haya completado después OmniVision o no). */
    sinLectura: number;
    /** De las que no leyó, las que completó OmniVision desde la foto. */
    completadas: number;
    /** Las que la cámara leyó y OmniVision releyó SEGURA: sólo ahí se puede comparar. */
    comparadas: number;
    /** De las comparadas, en cuántas leyeron lo mismo. */
    acuerdo: number;
    /** De las que no coinciden y se pudo saber: cuántas veces se equivocó la cámara, y cuántas OmniVision. */
    fallaCamara: number; fallaOmni: number;
    corregidasMano: number; corregidasOmni: number;
    confianzaSuma: number; confianzaN: number;
};

export type Metrica = "sin-lectura" | "desacuerdo";
export const METRICAS: Metrica[] = ["sin-lectura", "desacuerdo"];

/* ── Umbrales. Cada uno con el número que lo justifica; para tocarlos, volver a medir. ─────────── */

/** Un día con menos capturas que esto en la franja no se juzga: 3 sin leer de 8 no es una tendencia. */
export const MIN_BLOQUE = 20;
/** Para avisar por un solo día (el golpe) se pide más muestra. */
export const MIN_GOLPE = 30;
/** Días de base que hacen falta, y cuántos se miran hacia atrás. */
export const MIN_DIAS_BASE = 5;
export const DIAS_BASE = 14;
/** La suba mínima, en puntos, para hablar de degradación: menos que eso es el ruido de cualquier cámara. */
export const SUBA_MIN = 10;
/** …y cuántas veces el desvío habitual de esa cámara tiene que superar. */
export const K_DESVIO = 3;
/** Un solo día alcanza si la suba es brutal: una cámara movida o tapada no espera dos días. */
export const GOLPE_MIN = 30;
export const K_GOLPE = 5;

/** El acuerdo con OmniVision: medido, las cámaras sanas dan 95–99 % y la que lee mal 66–85 %. */
export const ACUERDO_BIEN = 95;
export const ACUERDO_AVISO = 88;
/** Sin lectura: los mismos cortes que la tasa de lectura (90 y 75 % leído). */
export const SIN_LECTURA_BIEN = 10;
export const SIN_LECTURA_AVISO = 25;

export const pct = (parte: number, total: number): number | null => (total > 0 ? Math.round((parte / total) * 1000) / 10 : null);

/** Las malas de un día para una métrica, y sobre cuántas. */
export function bloqueDe(d: DiaSalud, m: Metrica): { n: number; malas: number } {
    return m === "sin-lectura" ? { n: d.capturas, malas: d.sinLectura } : { n: d.comparadas, malas: d.comparadas - d.acuerdo };
}

const mediana = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = (n: number) => Math.round(n * 10) / 10;
/** El día anterior a un «YYYY-MM-DD». A mediodía UTC para que ningún cambio de hora lo corra. */
export function diaMenos(dia: string, n: number): string {
    const d = new Date(`${dia}T12:00:00.000Z`); d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
}

export type Degradacion = {
    estado: "pocos-datos" | "estable" | "degradada";
    /** sostenida: dos días seguidos por encima. golpe: un solo día, muy por encima. */
    como: "sostenida" | "golpe" | null;
    /** Lo habitual de esta cámara en esta franja (%), lo de ahora, y cuánto subió. */
    base: number | null; reciente: number | null; suba: number | null;
    /** La suba que hacía falta para avisar (puntos). */
    umbral: number | null;
    /** Los dos umbrales con los que se midió (sostenida y golpe): es lo que se congela al abrir el aviso. */
    umbrales: { sostenida: number; golpe: number } | null;
    /** ¿Volvió a lo suyo? Dos días seguidos cerca de la base: es lo que cierra un aviso abierto. */
    recuperada: boolean;
    /** Sobre cuántas capturas se midió lo reciente. */
    n: number;
};

/**
 * ¿Esta cámara, en esta franja, está peor que lo habitual en ella?
 *
 * `dias`: los bloques de la cámara en UNA franja y UNA métrica, por día (el orden no importa; un
 * día sin capturas puede faltar). `hoy`: el día del barrio en curso, que está incompleto.
 * `congelada`: mientras hay un aviso abierto se compara contra la base Y los umbrales de cuando se
 * abrió —si no, a los pocos días lo degradado pasa a ser «lo habitual» y el aviso se cierra solo
 * sin que nadie haya limpiado el lente—. Los umbrales también, y no es un detalle: visto al probar
 * la regla sobre la historia del lab, una cámara que pasó de 15 % a 43 % cerró su aviso a los cinco
 * días sin haber mejorado, porque con la mitad de los días en 15 y la otra en 43 su «desvío
 * habitual» se había triplicado, y contra ese desvío 43 % ya no era noticia.
 *
 * Dos formas de degradarse, porque son dos problemas:
 *   · SOSTENIDA — ayer y anteayer, los dos, por encima de la base más el umbral. Es el lente que
 *     se ensució o el infrarrojo que murió. Se piden dos días porque uno solo es ruido: en 45 días
 *     del lab, «un día 15 puntos arriba» pasó 7 veces en una cámara que no tenía nada.
 *   · GOLPE — un solo día (el de hoy si ya tiene muestra; si no, ayer) brutalmente arriba. Es la
 *     cámara que se movió o quedó tapada: esa no puede esperar dos días.
 *
 * La base es la MEDIANA de los días anteriores y no el promedio: un día malo suelto (medido: 84 %
 * sin leer en un día, con la semana en 40 %) no corre la mediana, y sí corría el promedio y el
 * desvío. El desvío también es el robusto (el de la mediana), por lo mismo.
 */
export function evaluarDegradacion(dias: { dia: string; n: number; malas: number }[], o: { hoy: string; congelada?: { base: number; sostenida: number; golpe: number } | null }): Degradacion {
    const por = new Map(dias.map((d) => [d.dia, d]));
    const de = (dia: string) => por.get(dia) || { dia, n: 0, malas: 0 };
    const tasa = (b: { n: number; malas: number }) => (b.malas / b.n) * 100;
    const ayer = de(diaMenos(o.hoy, 1)), anteayer = de(diaMenos(o.hoy, 2)), enCurso = de(o.hoy);

    // La base: los días anteriores a los dos que se juzgan.
    const previos = Array.from({ length: DIAS_BASE }, (_, i) => de(diaMenos(o.hoy, i + 3))).filter((b) => b.n >= MIN_BLOQUE);
    const nada: Degradacion = { estado: "pocos-datos", como: null, base: null, reciente: null, suba: null, umbral: null, umbrales: null, recuperada: false, n: 0 };
    let base: number, umbral: number, umbralGolpe: number;
    if (o.congelada) ({ base, sostenida: umbral, golpe: umbralGolpe } = o.congelada);
    else {
        if (previos.length < MIN_DIAS_BASE) return nada;
        const tasas = previos.map(tasa);
        base = mediana(tasas);
        // El desvío robusto: 1,4826 × la mediana de las distancias a la mediana.
        const desvio = 1.4826 * mediana(tasas.map((t) => Math.abs(t - base)));
        umbral = Math.max(SUBA_MIN, K_DESVIO * desvio); umbralGolpe = Math.max(GOLPE_MIN, K_GOLPE * desvio);
    }

    const sostenida = ayer.n >= MIN_BLOQUE && anteayer.n >= MIN_BLOQUE && tasa(ayer) - base >= umbral && tasa(anteayer) - base >= umbral;
    // El golpe mira lo más nuevo que tenga muestra: hoy si ya la tiene, si no ayer.
    const ultimo = enCurso.n >= MIN_GOLPE ? enCurso : ayer.n >= MIN_GOLPE ? ayer : null;
    const golpe = !!ultimo && tasa(ultimo) - base >= umbralGolpe;

    // Lo «reciente» que se informa: lo que disparó, o lo último que se pudo medir.
    const visto = sostenida ? { n: ayer.n + anteayer.n, malas: ayer.malas + anteayer.malas } : ultimo || (ayer.n >= MIN_BLOQUE ? ayer : null);
    const reciente = visto ? tasa(visto) : null;
    // Volver a lo suyo también pide dos días seguidos, como degradarse: un día bueno suelto en una
    // cámara que sigue mal cerraría el aviso, y al otro día habría que abrirlo de nuevo.
    const recuperada = !sostenida && !golpe && ayer.n >= MIN_BLOQUE && anteayer.n >= MIN_BLOQUE && tasa(ayer) - base < umbral / 2 && tasa(anteayer) - base < umbral / 2;
    return {
        estado: sostenida || golpe ? "degradada" : "estable", como: golpe && !sostenida ? "golpe" : sostenida ? "sostenida" : null,
        base: r1(base), reciente: reciente == null ? null : r1(reciente), suba: reciente == null ? null : r1(reciente - base), umbral: r1(sostenida || !golpe ? umbral : umbralGolpe),
        umbrales: { sostenida: r1(umbral), golpe: r1(umbralGolpe) }, recuperada, n: visto ? visto.n : 0,
    };
}

const entero = (n: number | null) => (n == null ? "—" : `${Math.round(n)} %`);

/** El aviso, en palabras: qué pasó, contra qué se compara y por dónde empezar a mirar. */
export function fraseDeDegradacion(d: Degradacion, m: Metrica, f: Franja): string {
    const cuando = d.como === "golpe" ? "En las últimas horas" : "Ayer y anteayer";
    const franja = f === "noche" ? "de noche" : "de día";
    if (m === "sin-lectura") {
        const que = `${cuando}, ${franja}, dejó sin leer el ${entero(d.reciente)} de los vehículos; lo habitual en esta cámara es ${entero(d.base)}.`;
        const mirar = d.como === "golpe" ? "Revisar si la cámara se movió, quedó tapada o perdió el foco." : f === "noche" ? "Revisar el infrarrojo y si el lente está sucio." : "Revisar si el lente está sucio, el encuadre y el sol de frente.";
        return `${que} ${mirar}`;
    }
    return `${cuando}, ${franja}, la cámara y OmniVision leyeron matrículas distintas en el ${entero(d.reciente)} de las fotos; lo habitual en esta cámara es ${entero(d.base)}. Dejaron de coincidir: revisar el foco, la suciedad del lente y el encuadre.`;
}

/* ── El resumen de un período, para la pantalla y el informe ─────────────────────────────────── */

export type ResumenSalud = {
    capturas: number; sinLectura: number; sinLecturaPct: number | null;
    completadas: number; completadasPct: number | null;
    comparadas: number; acuerdo: number; acuerdoPct: number | null;
    /** De las que no coinciden y se pudo saber quién leyó mal. */
    fallaCamara: number; fallaOmni: number;
    dobles: number;
    corregidas: number; corregidasPct: number | null; corregidasMano: number; corregidasOmni: number;
    confianza: number | null;
};

export function resumir(filas: DiaSalud[]): ResumenSalud {
    const s = filas.reduce((a, d) => ({
        capturas: a.capturas + d.capturas, sinLectura: a.sinLectura + d.sinLectura, completadas: a.completadas + d.completadas, comparadas: a.comparadas + d.comparadas, acuerdo: a.acuerdo + d.acuerdo,
        mano: a.mano + d.corregidasMano, omni: a.omni + d.corregidasOmni, cs: a.cs + d.confianzaSuma, cn: a.cn + d.confianzaN,
        fc: a.fc + d.fallaCamara, fo: a.fo + d.fallaOmni, dobles: a.dobles + d.dobles,
    }), { capturas: 0, sinLectura: 0, completadas: 0, comparadas: 0, acuerdo: 0, mano: 0, omni: 0, cs: 0, cn: 0, fc: 0, fo: 0, dobles: 0 });
    const leidas = s.capturas - s.sinLectura;
    return {
        capturas: s.capturas, sinLectura: s.sinLectura, sinLecturaPct: pct(s.sinLectura, s.capturas),
        completadas: s.completadas, completadasPct: pct(s.completadas, s.sinLectura),
        comparadas: s.comparadas, acuerdo: s.acuerdo, acuerdoPct: s.comparadas >= MIN_BLOQUE ? pct(s.acuerdo, s.comparadas) : null,
        fallaCamara: s.fc, fallaOmni: s.fo, dobles: s.dobles,
        corregidas: s.mano + s.omni, corregidasPct: pct(s.mano + s.omni, leidas), corregidasMano: s.mano, corregidasOmni: s.omni,
        confianza: s.cn ? Math.round(s.cs / s.cn) : null,
    };
}

export type EstadoSalud = "bien" | "regular" | "mal" | "sin-datos";

/**
 * Cuando no coinciden, quién se equivocó. Sólo se dice con diez casos o más en los que se pudo
 * saber: con menos, «2 de 3» no es un dato.
 */
export function quienSeEquivoca(r: Pick<ResumenSalud, "fallaCamara" | "fallaOmni">): string | null {
    const n = r.fallaCamara + r.fallaOmni;
    if (n < 10) return null;
    const c = Math.round((r.fallaCamara / n) * 10);
    return c >= 8 ? "Cuando se pudo saber quién tenía razón, casi siempre se equivocó la cámara."
        : c <= 2 ? "Cuando se pudo saber quién tenía razón, casi siempre se equivocó OmniVision: la cámara lee bien y es la relectura la que falla en este encuadre."
            : `Cuando se pudo saber quién tenía razón, ${c} de cada 10 veces se equivocó la cámara y ${10 - c} OmniVision.`;
}

/**
 * El estado de una cámara en una palabra. Manda lo peor de las dos cosas: cuánto deja sin leer y
 * cuánto coincide con OmniVision. Una cámara sin relecturas se juzga sólo por lo primero.
 */
export function estadoDe(r: ResumenSalud): { estado: EstadoSalud; porque: string } {
    if (r.capturas < MIN_BLOQUE) return { estado: "sin-datos", porque: "Todavía no hay capturas suficientes para juzgarla." };
    const sl = r.sinLecturaPct ?? 0, ac = r.acuerdoPct;
    const quien = quienSeEquivoca(r);
    const noCoincide = (a: number) => `En el ${entero(100 - a)} de las matrículas, la cámara y OmniVision leen cosas distintas.${quien ? " " + quien : ""}`;
    if (ac != null && ac < ACUERDO_AVISO) return { estado: "mal", porque: noCoincide(ac) };
    if (sl > SIN_LECTURA_AVISO) return { estado: "mal", porque: `Deja sin leer el ${entero(sl)} de los vehículos.` };
    if (ac != null && ac < ACUERDO_BIEN) return { estado: "regular", porque: noCoincide(ac) };
    if (sl > SIN_LECTURA_BIEN) return { estado: "regular", porque: `Deja sin leer el ${entero(sl)} de los vehículos.` };
    return { estado: "bien", porque: ac != null ? `Lee el ${entero(100 - sl)} de los vehículos y coincide con OmniVision en el ${entero(ac)}.` : `Lee el ${entero(100 - sl)} de los vehículos.` };
}

export const ESTADO_DICE: Record<EstadoSalud, { rotulo: string; tono: "bien" | "aviso" | "mal" | "quieto" }> = {
    bien: { rotulo: "Lee bien", tono: "bien" }, regular: { rotulo: "Para mirar", tono: "aviso" }, mal: { rotulo: "Para revisar", tono: "mal" }, "sin-datos": { rotulo: "Sin datos", tono: "quieto" },
};

/** Los días de un mes «YYYY-MM», y los del mes anterior, para comparar. */
export function mesAnterior(mes: string): string {
    const [a, m] = mes.split("-").map(Number);
    return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}
export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const mesEnPalabras = (mes: string) => { const [a, m] = mes.split("-").map(Number); return `${MESES[m - 1]} de ${a}`; };
