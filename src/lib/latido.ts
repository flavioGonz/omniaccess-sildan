/**
 * El latido de datos: ¿este equipo está callado MÁS de lo que se calla él a esta hora? (15/12)
 *
 * Lo que había (lib/silencio, 21/10) avisaba con un tope fijo: una LPR sin lecturas en 8 horas.
 * El 14/12 las tres lectoras de San Nicolás dejaron de mandar a las 09:12 y el aviso salió a las
 * 17:20: ocho horas tarde, a media mañana de un día hábil en que entran ochenta autos por hora.
 * Un tope fijo es largo de día (para no sonar de madrugada) y aun así suena de madrugada donde
 * de noche no pasa nadie.
 *
 * Acá el tope lo pone el propio equipo: de sus últimos 14 días sale cuántos eventos manda a cada
 * hora, y la pregunta es cuántos DEBERÍAN haber llegado desde el último. Si a esta hora llegan
 * ochenta por hora, veinte minutos de silencio son veintiséis eventos que faltan: no es
 * casualidad. Si son las cuatro de la mañana y llega uno por hora, veinte minutos no dicen nada,
 * y siete horas tampoco.
 *
 * Sin base ni red: lo usan lib/silencio (que lee la base y avisa), la pantalla y las pruebas.
 * Las horas son UTC de punta a punta: el ritmo por hora del día es el mismo dato en cualquier
 * huso, y así no hay zona horaria que configurar ni que errar.
 */

/** Días de historia para sacar el ritmo. Dos semanas: cada día de la semana entra dos veces. */
export const DIAS_BASE = 14;
/**
 * Eventos que tendrían que haber llegado para llamarlo silencio. Si los eventos llegaran parejos,
 * la probabilidad de que falten quince por azar es de una en tres millones; el tránsito llega en
 * tandas y los días no son iguales (un domingo de lluvia es la mitad de un lunes), así que el
 * margen real es mucho menor, y por eso no es un número más chico.
 */
export const ESPERADOS_PARA_AVISAR = 15;
/** Ni con ritmo alto se avisa antes: un corte de red de diez minutos se arregla solo. */
export const SILENCIO_MIN_MINUTOS = 20;
/** Para confiar en el ritmo: días con eventos, y eventos por día. Menos que eso es un equipo que manda cuando quiere. */
export const DIAS_VIVOS_MIN = 5;
export const POR_DIA_MIN = 30;

export type ConteoHora = { dia: string; hora: number; n: number };
export type Ritmo = {
    /** Eventos por hora, para cada hora UTC del día (24 valores). */
    porHora: number[];
    diasVivos: number;
    porDia: number;
    /** Hay historia suficiente para juzgar con el ritmo. */
    solido: boolean;
};

/** El ritmo de un equipo: el promedio por hora del día, sobre los días en que mandó algo. */
export function ritmoDe(conteos: ConteoHora[]): Ritmo {
    const dias = new Set<string>();
    const suma = new Array<number>(24).fill(0);
    let total = 0;
    for (const c of conteos) {
        if (!(c.n > 0) || c.hora < 0 || c.hora > 23) continue;
        dias.add(c.dia); suma[c.hora] += c.n; total += c.n;
    }
    const diasVivos = dias.size;
    const porHora = suma.map((s) => (diasVivos ? s / diasVivos : 0));
    const porDia = diasVivos ? total / diasVivos : 0;
    return { porHora, diasVivos, porDia, solido: diasVivos >= DIAS_VIVOS_MIN && porDia >= POR_DIA_MIN };
}

/** Cuántos eventos tendrían que haber llegado entre dos momentos, según el ritmo. */
export function esperadosEntre(ritmo: Ritmo, desde: Date, hasta: Date): number {
    let t = desde.getTime();
    const fin = hasta.getTime();
    if (!(fin > t)) return 0;
    // Más de dos días callado: no hace falta ir hora por hora.
    if (fin - t > 48 * 36e5) return ((fin - t) / 864e5) * ritmo.porDia;
    let esperados = 0;
    while (t < fin) {
        const finDeHora = Math.floor(t / 36e5) * 36e5 + 36e5;
        const hasta2 = Math.min(fin, finDeHora);
        esperados += ritmo.porHora[new Date(t).getUTCHours()] * ((hasta2 - t) / 36e5);
        t = hasta2;
    }
    return esperados;
}

export type Juicio = {
    estado: "al-dia" | "callado" | "sin-base";
    minutos: number;
    /** Eventos que deberían haber llegado desde el último (null sin base). */
    esperados: number | null;
    /** Lo que manda a esta hora, por hora (null sin base). */
    porHoraAhora: number | null;
};

/**
 * @param techoHoras el tope fijo de siempre (8 h una LPR de acceso, 72 h una de intrusión): vale
 *   para el equipo sin ritmo confiable, y como último recurso para el que lo tiene.
 */
export function juzgar(ultimo: Date, ahora: Date, ritmo: Ritmo | null, techoHoras: number): Juicio {
    const minutos = Math.max(0, (ahora.getTime() - ultimo.getTime()) / 60_000);
    const porTecho = minutos > techoHoras * 60;
    if (!ritmo?.solido) return { estado: porTecho ? "callado" : "sin-base", minutos, esperados: null, porHoraAhora: null };
    const esperados = esperadosEntre(ritmo, ultimo, ahora);
    const porHoraAhora = ritmo.porHora[ahora.getUTCHours()];
    const porRitmo = minutos >= SILENCIO_MIN_MINUTOS && esperados >= ESPERADOS_PARA_AVISAR;
    return { estado: porRitmo || porTecho ? "callado" : "al-dia", minutos, esperados, porHoraAhora };
}

/**
 * Los que se callaron juntos. Cuando dos o más equipos dejan de mandar con minutos de diferencia,
 * casi nunca son las cámaras: es lo que tienen en común (el receptor, el túnel, un switch). Decirlo
 * en UN aviso ahorra ir a mirar tres cámaras sanas.
 */
export const JUNTOS_MINUTOS = 10;
export function agruparCallados<T extends { ultimo: Date }>(callados: T[]): T[][] {
    const orden = [...callados].sort((a, b) => a.ultimo.getTime() - b.ultimo.getTime());
    const grupos: T[][] = [];
    for (const c of orden) {
        const g = grupos[grupos.length - 1];
        if (g && c.ultimo.getTime() - g[0].ultimo.getTime() <= JUNTOS_MINUTOS * 60_000) g.push(c);
        else grupos.push([c]);
    }
    return grupos;
}

/** «35 min», «6 h», «3 días». */
export function lapsoLegible(minutos: number): string {
    if (minutos < 90) return `${Math.round(minutos)} min`;
    if (minutos < 48 * 60) return `${Math.round(minutos / 60)} h`;
    return `${Math.round(minutos / 1440)} días`;
}
