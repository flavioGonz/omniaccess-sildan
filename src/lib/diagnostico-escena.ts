/**
 * El veredicto de «cámara movida», sólo con números (sin archivos, sin base, sin red): lo que se
 * puede probar. Lo usa lib/diagnostico-imagen, que es quien saca el cuadro, guarda lo aprendido y avisa.
 *
 * ── Por qué se reescribió el 8/12 ──────────────────────────────────────────────────────────────
 *
 * Nico: «tema cámaras movidas, debe ser inteligente; me pasa que hay alertas de cámara movida por
 * cambio de escena, luces puntualmente, día/noche».
 *
 * Lo que se midió ese día en el lab, sobre 302 imágenes de referencia de 67 cámaras:
 *
 *  · La MEDIDA sirve. Dos imágenes de cámaras distintas (lo que se ve si una cámara queda apuntando
 *    a otro lado) se parecen 0,10 de mediana y 0,28 como máximo, buscando el mejor corrimiento
 *    (392 pares). La misma cámara con otra luz (otra franja horaria) se parece 0,71 de mediana y
 *    0,46 en el peor 5 % (1.090 pares). Y un corrimiento de verdad se encuentra aunque la luz sea
 *    otra: 66 de 67 a ±1 px. O sea que «girada» y «corrida» se distinguen bien de «cambió la luz».
 *
 *  · Lo que fallaba era LA REGLA alrededor de la medida, en tres lugares:
 *
 *    1. Comparaba sólo con la franja de la hora y sus dos vecinas. Pero la luz no sigue al reloj:
 *       un día nublado, un reflector que se prende, el atardecer que se corre con la estación.
 *       → Ahora un cuadro se compara con TODOS los aspectos que esa cámara ya mostró. Si se parece
 *         a cualquiera, sin correrse, no se movió.
 *
 *    2. Juzgaba una hora que todavía no conocía contra la franja de al lado. El lab había aprendido
 *       de 8 a 20 h y nada de la noche: el primer cuadro nocturno se comparaba con el de las 18 h,
 *       no se parecía, y salía «girada». Y como una cámara en «movida» no aprendía, esa franja no
 *       se aprendía nunca: la alerta volvía todas las noches.
 *       → Ahora «girada» sólo se dice cuando la cámara ya conoce su día (MADURA_FRANJAS franjas
 *         aprendidas, la de esta hora incluida). Antes de eso aprende y no opina.
 *
 *    3. Con un cuadro dudoso contestaba «sin problema», y dos «sin problema» seguidos cerraban una
 *       alerta abierta. Una cámara corrida de verdad se daba por normalizada de noche y se volvía
 *       a alertar a la mañana.
 *       → Ahora abstenerse no es estar sano: no cierra ni abre nada.
 *
 *  · «Corrida» (la geometría: el mismo encuadre, unos píxeles más allá) no dio NINGÚN falso en los
 *    1.090 pares de la misma cámara con otra luz, así que no se tocó. La única alerta abierta ese
 *    día (Av. del Lago y Queguay, «3 % hacia arriba») era cierta: los doce bloques del cuadro
 *    coincidían en el mismo corrimiento contra las cinco referencias.
 */

/** Tamaño de la imagen con la que se busca el corrimiento. */
export const RW = 128, RH = 72;
/** Hasta dónde se busca: ±12 px de 128 y ±8 de 72, ≈ ±10 % del cuadro. */
export const RANGO_X = 12, RANGO_Y = 8;
/** Un calce a 1 px es ruido de la compresión; desde 2 px (≈ 1,6 % del ancho) es un corrimiento. */
export const DESPLAZA_MIN = 2;
/** Lo que tiene que ganar el calce corrido sobre el calce sin correr. */
export const GANANCIA_MIN = 0.08;
/** Franjas horarias del día en que se parte lo habitual (2 h cada una → 12). */
export const FRANJA_HORAS = 2;
export const NFRANJAS = Math.round(24 / FRANJA_HORAS);
/** Cuadros para dar por aprendida una franja. */
export const APRENDER_MIN = 3;
/** Sano: el parecido llega al menos a esta fracción de lo habitual de ese aspecto. */
export const RSANO = 0.65;
/** Distinta: el parecido cae por debajo de esta fracción de lo habitual. Entre medio no se alerta. */
export const RDISTINTA = 0.45;
/**
 * Debajo de esto, en absoluto, dos imágenes no son la misma escena. Medido el 8/12: cámaras
 * distintas, 0,28 como máximo (p95 0,20); la misma cámara con otra luz, 0,46 en el peor 5 %.
 * Para decir «girada» el cuadro tiene que quedar debajo de esto contra TODOS sus aspectos.
 */
export const PISO_ESCENA = 0.30;
/**
 * Cuántas franjas (de 12) tiene que haber aprendido una cámara para que se le crea un «girada».
 * Diez y no doce: una cámara que pasa un par de horas sin video todos los días no deja de vigilarse.
 */
export const MADURA_FRANJAS = 10;

/** El calce con una referencia: sin correr (`cero`) y el mejor corriendo (`mejor`, en dx/dy). */
export type Calce = { cero: number; mejor: number; dx: number; dy: number };
/**
 * Un aspecto conocido de la cámara contra el cuadro de ahora: el calce con la referencia de una
 * franja, su parecido habitual y cuántos cuadros la formaron. `buscado: false` = sólo se midió sin
 * correr (mejor = cero): alcanza para decir «sano», no para decir «girada».
 */
export type Cand = Calce & { habitual: number; nr: number; franja?: number; buscado?: boolean };

type Gradiente = { gx: Float32Array; gy: Float32Array; m: Float32Array };
export function gradiente(g: ArrayLike<number>): Gradiente {
    const gx = new Float32Array(RW * RH), gy = new Float32Array(RW * RH), m = new Float32Array(RW * RH);
    for (let y = 1; y < RH - 1; y++) for (let x = 1; x < RW - 1; x++) {
        const p = (dx: number, dy: number) => g[(y + dy) * RW + x + dx];
        const a = -p(-1, -1) - 2 * p(-1, 0) - p(-1, 1) + p(1, -1) + 2 * p(1, 0) + p(1, 1);
        const b = -p(-1, -1) - 2 * p(0, -1) - p(1, -1) + p(-1, 1) + 2 * p(0, 1) + p(1, 1);
        const i = y * RW + x; gx[i] = a; gy[i] = b; m[i] = Math.hypot(a, b);
    }
    return { gx, gy, m };
}
/**
 * Cuánto coinciden las orientaciones de los bordes de A y de B corrida (dx, dy), en la zona común:
 * coseno del ángulo entre gradientes, al cuadrado con su signo, pesado por el borde más débil de
 * los dos. 1 = mismos bordes en el mismo lugar; ~0 = nada que ver.
 */
export function coincidencia(A: Gradiente, B: Gradiente, dx: number, dy: number): number {
    let num = 0, den = 0;
    for (let y = 2; y < RH - 2; y++) {
        const yb = y + dy; if (yb < 2 || yb >= RH - 2) continue;
        for (let x = 2; x < RW - 2; x++) {
            const xb = x + dx; if (xb < 2 || xb >= RW - 2) continue;
            const i = y * RW + x, j = yb * RW + xb, ma = A.m[i], mb = B.m[j];
            if (ma < 1 || mb < 1) continue;
            const c = (A.gx[i] * B.gx[j] + A.gy[i] * B.gy[j]) / (ma * mb);
            const w = Math.min(ma, mb); num += w * c * Math.abs(c); den += w;
        }
    }
    return den ? num / den : 0;
}
/** El calce entero: sin correr y el mejor corrimiento dentro del rango. */
export function calce(ref: ArrayLike<number>, ahora: ArrayLike<number>): Calce {
    return calceG(gradiente(ref), gradiente(ahora));
}
export function calceG(A: Gradiente, B: Gradiente): Calce {
    let mejor = -Infinity, mdx = 0, mdy = 0;
    for (let dy = -RANGO_Y; dy <= RANGO_Y; dy++) for (let dx = -RANGO_X; dx <= RANGO_X; dx++) {
        const v = coincidencia(A, B, dx, dy);
        if (v > mejor) { mejor = v; mdx = dx; mdy = dy; }
    }
    return { cero: coincidencia(A, B, 0, 0), mejor, dx: mdx, dy: mdy };
}

export type Veredicto = "sano" | "corrida" | "distinta" | "abstener";
/** Por qué no se opinó: para el registro y para explicarlo en la ficha de la cámara. */
export type MotivoAbstencion = "sin-referencia" | "reflejo" | "duda" | "sin-buscar" | "franja-nueva" | "aprendiendo-el-dia" | "otra-iluminacion";
export type Contexto = {
    /** El cuadro está quemado por reflejo o sol. */
    flare: boolean;
    /** ¿La franja de esta hora está aprendida? Sin eso no se sabe cómo se ve la cámara a esta hora. */
    franjaAprendida: boolean;
    /** Cuántas franjas aprendió la cámara (ver MADURA_FRANJAS). */
    aprendidas: number;
    /**
     * La cámara está en un modo de luz que no es el de esta hora (infrarrojo donde siempre hay
     * color, o al revés): se prendió o se apagó una luz. Es un aspecto que puede no conocer.
     */
    modoRaro: boolean;
};
const DE_ANTES = (flare: boolean): Contexto => ({ flare, franjaAprendida: true, aprendidas: NFRANJAS, modoRaro: false });

/**
 * El veredicto de escena. `cands`: el cuadro de ahora contra cada aspecto conocido de la cámara.
 *
 *  · SANO      se parece a alguno sin correrse.
 *  · CORRIDA   algún aspecto recupera un parecido alto corriéndose: el mismo encuadre, movido.
 *  · DISTINTA  no se parece a ninguno, ni corriéndose, y la cámara ya conoce su día.
 *  · ABSTENER  no hay con qué opinar. No es «sano»: no abre ni cierra una alerta.
 */
export function veredictoEscena(cands: Cand[], contexto: Contexto | boolean): { tipo: Veredicto; best?: Cand; motivo?: MotivoAbstencion } {
    const ctx = typeof contexto === "boolean" ? DE_ANTES(contexto) : contexto;
    const listas = cands.filter((c) => c.nr >= APRENDER_MIN && c.habitual > 0);
    if (!listas.length) return { tipo: "abstener", motivo: "sin-referencia" };
    let best = listas[0];
    for (const c of listas) if (c.cero > best.cero) best = c;
    if (best.cero >= best.habitual * RSANO) return { tipo: "sano", best };
    // Corrida: algún aspecto recupera un parecido alto desplazándose.
    let corr: Cand | undefined;
    for (const c of listas) {
        const mv = Math.max(Math.abs(c.dx), Math.abs(c.dy));
        if (mv >= DESPLAZA_MIN && c.mejor - c.cero >= GANANCIA_MIN && c.mejor >= c.habitual * RSANO && (!corr || c.mejor > corr.mejor)) corr = c;
    }
    if (ctx.flare) return { tipo: "abstener", best, motivo: "reflejo" };
    if (corr) return { tipo: "corrida", best: corr };
    // Distinta: debajo del piso contra TODOS, y debajo de lo que cada uno considera distinto.
    const lejos = listas.every((c) => Math.max(c.cero, c.mejor) < Math.min(PISO_ESCENA, c.habitual * RDISTINTA));
    if (!lejos) return { tipo: "abstener", best, motivo: "duda" };
    // Para decir que no se parece a ninguno hay que haber buscado el corrimiento en todos.
    if (listas.some((c) => c.buscado === false)) return { tipo: "abstener", best, motivo: "sin-buscar" };
    if (!ctx.franjaAprendida) return { tipo: "abstener", best, motivo: "franja-nueva" };
    if (ctx.aprendidas < MADURA_FRANJAS) return { tipo: "abstener", best, motivo: "aprendiendo-el-dia" };
    if (ctx.modoRaro) return { tipo: "abstener", best, motivo: "otra-iluminacion" };
    return { tipo: "distinta", best };
}

/**
 * ¿Es el ambiente y no las cámaras? Si muchas cámaras «se giraron» a la vez, lo que cambió es lo que
 * tienen delante (niebla, tormenta, un corte de luz en el barrio): no se abre una alerta por cada una.
 * `distintas`: cuántas están ahora en racha de «girada»; `juzgadas`: cuántas se miraron en la última hora.
 */
export const AMBIENTE_MIN = 4, AMBIENTE_FRACCION = 0.2;
export function esAmbiente(distintas: number, juzgadas: number): boolean {
    return distintas >= AMBIENTE_MIN && juzgadas > 0 && distintas / juzgadas >= AMBIENTE_FRACCION;
}

/**
 * ¿El modo de luz de ahora es raro para esta franja? `irHabitual` es la fracción de los cuadros
 * aprendidos de la franja que eran infrarrojo (0..1); undefined = no se sabe (lo aprendido antes del
 * 8/12 no lo guardaba), y entonces no se opina.
 */
export function modoRaro(irHabitual: number | undefined | null, ahoraEsIr: boolean): boolean {
    if (irHabitual == null) return false;
    return ahoraEsIr ? irHabitual < 0.2 : irHabitual > 0.8;
}
