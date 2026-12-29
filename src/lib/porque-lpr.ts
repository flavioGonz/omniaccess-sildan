/**
 * El porqué de una decisión de acceso, dicho para una persona (openspec motor-unico-decision-lpr).
 *
 * `AccessEvent.porque` guarda un DATO: la regla que decidió, el camino por el que llegó la
 * lectura, de quién es la matrícula, lo que dijo la cámara de su lista y qué pasó con la barrera.
 * Acá se lo convierte en lo que lee la guardia. La frase no se guarda: así se puede mejorar el
 * texto sin tocar un solo evento, y contar («¿cuántos invitados entraron por la lectora sin que
 * la barrera abriera?») sin leer oraciones.
 *
 * Este archivo no trae la regla ni habla con la base: lo usan la ficha del evento (en el
 * navegador) y las pruebas. La regla es `lib-decision-lpr.js`, y `src/lib/decision-lpr.ts` la
 * trae para el servidor.
 */

import { hora } from "@/lib/fechas";

export type ReglaLpr =
    | "lista-negra" | "camara-negra" | "modo-lista-negra" | "camara-blanca" | "padron"
    | "proveedor" | "proveedor-fuera-de-horario" | "invitado" | "desconocida" | "sin-lectura";
export type CaminoLpr = "ANPR" | "RTSP" | "MANUAL" | "RELECTURA";
export type DecisionLpr = "GRANT" | "DENY";
export type EventoLpr = "ALLOW" | "DENY" | "UNKNOWN";

export type DeQuienLpr = { tipo: "padron" | "proveedor" | "invitado"; nombre: string | null; lote: string | null; anfitrion: string | null; cuando?: string | null };
export type BarreraLpr = { que: string; detalle: string | null };

/** Con qué se leyó la matrícula (lib-decision-lpr, `lecturaDe`). La confianza va de 0 a 100. */
export type LecturaLpr = {
    lector: "camara" | "omnivision";
    confianza?: number;
    /** En cuántos cuadros de la ráfaga se leyó exactamente esta matrícula, y de cuántos. */
    lecturas?: number; cuadros?: number;
    /** Caracteres en los que los cuadros no coincidieron: cuál ganó el voto y contra cuáles. La posición empieza en 0. */
    dudas?: { i: number; gano: string; contra: string }[];
    /** Caracteres corregidos por la forma de la matrícula (una O donde va un número es un 0). */
    molde?: { i: number; de: string; a: string }[];
};
/** Las lecturas repetidas que el evento absorbió sin abrir uno nuevo, por capa de antirrebote. */
export type AntirreboteLpr = { pasada?: number; rebote?: number; quieto?: number; /** Avisos sin matrícula del mismo vehículo (lib-aviso-doble.js). */ doble?: number; hasta?: string };

/**
 * Dónde estaba la matrícula en el cuadro (lib-geometria-anpr.js). `cajas`: el recuadro de la foto del
 * evento y los de los avisos repetidos de la misma pasada, en fracciones 0..1 del cuadro, con `s` =
 * segundos desde el primero. `camara`: el sentido que dijo la cámara, tal cual. `veredicto`: qué
 * carril, zona o línea del calibrador tomó la lectura; `mov`, hacia dónde se movió la matrícula.
 */
export type GeometriaLpr = {
    v: number;
    cajas?: { x: number; y: number; w: number; h: number; s?: number | null }[];
    camara?: "forward" | "reverse" | null;
    indice?: number | null;
    veredicto?: { pasa: boolean; motivo: string; elemento?: string; nombre?: string; sentido?: "entra" | "sale"; mov?: "derecha" | "izquierda" | "abajo" | "arriba" };
};

/** Lo que queda guardado en `AccessEvent.porque`. */
export type PorqueLpr = {
    v: number;
    regla: ReglaLpr;
    camino: CaminoLpr;
    de: DeQuienLpr | null;
    camara: "blanca" | "negra" | null;
    barrera: BarreraLpr | null;
    parecida: { a: string; de: DeQuienLpr } | null;
    /** Lo que se les informó a las reglas de aviso. */
    evento?: EventoLpr;
    /** La decisión la escribió la regla única (true) o la de antes, en la etapa de sombra (false). */
    unica?: boolean;
    /**
     * Sólo en sombra, y sólo si la regla única haría algo distinto: otra decisión (`cambia:
     * "decision"`), o la misma pero informando otra cosa a las reglas de aviso (`"aviso"`).
     */
    nueva?: { cambia?: "decision" | "aviso"; decision: DecisionLpr; regla: ReglaLpr; evento?: EventoLpr; de?: DeQuienLpr | null };
    /**
     * La matrícula del evento se corrigió: qué había leído la cámara (no se pierde), a qué se
     * corrigió y quién — una persona, o OmniVision al leer la misma foto.
     */
    corregida?: { leida: string; a: string; por: "mano" | "omnivision"; confianza?: number };
    /** Con qué se leyó: quién, con qué confianza y qué caracteres se resolvieron por voto o por la forma. */
    lectura?: LecturaLpr;
    /** Las lecturas repetidas que este evento absorbió. */
    antirrebote?: AntirreboteLpr;
    /**
     * Este evento es el aviso de más de un vehículo que la cámara avisó dos veces (lib-aviso-doble.js):
     * de qué evento es gemelo y a cuántos segundos está (positivo: la lectura vino después).
     */
    doble?: { de: string; seg: number };
    /** Dónde estaba la matrícula en el cuadro y qué elemento del calibrador la tomó (lectora ANPR; en prueba). */
    geometria?: GeometriaLpr;
    /** En una reevaluación: qué decisión tenía el evento. */
    antes?: { decision: string; regla: ReglaLpr | null };
    fallas?: string[];
};

// ── La frase ────────────────────────────────────────────────────────────────────────────────

export const REGLA_DICE: Record<ReglaLpr, string> = {
    "lista-negra": "Lista negra",
    "camara-negra": "Lista negra de la cámara",
    "modo-lista-negra": "Sitio en modo lista negra",
    "camara-blanca": "Lista blanca de la cámara",
    padron: "Del padrón",
    proveedor: "Proveedor en su horario",
    "proveedor-fuera-de-horario": "Proveedor fuera de su horario",
    invitado: "Invitado",
    desconocida: "Desconocida",
    "sin-lectura": "Sin lectura",
};

const CAMINO_DICE: Record<CaminoLpr, string> = {
    ANPR: "La leyó la lectora de la cámara (ANPR).",
    RTSP: "La leyó OmniVision sobre el video de la cámara.",
    MANUAL: "La matrícula se cargó a mano.",
    RELECTURA: "La cámara no la leyó: la leyó OmniVision en la foto del evento.",
};

const BARRERA_DICE: Record<string, string> = {
    "abrio-la-camara": "La cámara informó que la tiene en su lista blanca: abre sola con esa lista.",
    "la-camara-no-la-tiene": "La cámara no informó tenerla en su lista. El servidor la da por permitida, pero esta barrera la abre la cámara con su propia lista: el servidor no la acciona.",
    "no-corresponde": "No correspondía abrir.",
    "abrio-el-servidor": "La barrera se abrió por esta lectura.",
    "ya-estaba-abierta": "La barrera ya se había abierto hace segundos por otra lectura.",
    "servidor-sin-llave": "La barrera no se abrió: este servidor no tiene habilitado abrir barreras.",
    "esta-camara-no-abre": "Esta cámara sólo registra: no tiene elegido «Abre la barrera».",
    "no-se-pudo-abrir": "No se pudo abrir la barrera",
    "no-se-acciona": "Corregir o completar la matrícula no acciona la barrera: el vehículo ya había pasado o se había ido.",
};

const lote = (l?: string | null) => (l ? `lote ${l}` : "sin lote cargado");
const persona = (d: DeQuienLpr | null) => (d ? `${d.nombre || "sin nombre"} (${lote(d.lote)})` : "");
const proveedorDice = (d: DeQuienLpr | null) => (d ? `${d.nombre || "un proveedor"}, del ${lote(d.lote)}${d.cuando ? ` (viene ${d.cuando})` : ""}` : "un proveedor de un lote");
const invitadoDice = (d: DeQuienLpr | null) => (d ? `${d.nombre || "sin nombre"}, invitado de ${d.anfitrion || "un residente"}${d.lote ? ` (${d.lote})` : ""}` : "un invitado");

/** La frase de una regla, con de quién es la matrícula. `unica`: si la escribió la regla única. */
function fraseDeRegla(regla: ReglaLpr, de: DeQuienLpr | null, unica: boolean): string {
    switch (regla) {
        case "lista-negra": return `La matrícula está en lista negra${de ? `. Es de ${de.tipo === "proveedor" ? proveedorDice(de) : de.tipo === "invitado" ? invitadoDice(de) : persona(de)}, pero la lista negra manda sobre todo lo demás` : ""}.`;
        case "camara-negra": return "La cámara informó que la tiene en su lista negra.";
        case "modo-lista-negra": return `El sitio está en modo «lista negra» y la matrícula es de ${persona(de) || "alguien del padrón"}.`;
        case "camara-blanca": return de
            ? `La cámara informó que la tiene en su lista blanca. Es de ${de.tipo === "proveedor" ? proveedorDice(de) : de.tipo === "invitado" ? invitadoDice(de) : persona(de)}.`
            : "La cámara informó que la tiene en su lista blanca.";
        case "padron": return `Es del padrón: ${persona(de) || "una persona registrada"}.`;
        case "proveedor": return `Es ${proveedorDice(de)}, con la entrada habilitada y dentro de su horario.`;
        case "proveedor-fuera-de-horario": return `Es ${proveedorDice(de)}, pero está fuera de sus días y horario.`;
        case "invitado": return `Es ${invitadoDice(de)}, con la invitación vigente.`;
        case "desconocida": return unica
            ? "La matrícula no es de nadie del padrón, ni de un proveedor con la entrada habilitada, ni de un invitado vigente."
            : "La matrícula no es de nadie del padrón.";
        case "sin-lectura": return "No se leyó la matrícula.";
    }
}

const ORDINAL = ["1.er", "2.º", "3.er", "4.º", "5.º", "6.º", "7.º", "8.º", "9.º", "10.º"];
const caracter = (i: number) => `${ORDINAL[i] || `${i + 1}.º`} carácter`;
const enLista = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);

/** Qué carácter cambió entre lo leído y lo corregido (sólo si tienen el mismo largo y cambian hasta tres). */
function cambioDice(leida: string, a: string): string {
    if (leida.length !== a.length) return "";
    const dif = [...a].map((c, i) => (c !== leida[i] ? `el ${caracter(i)} (${leida[i]} → ${c})` : "")).filter(Boolean);
    return dif.length && dif.length <= 3 ? ` Cambió ${enLista(dif)}.` : "";
}

/** Con qué se leyó, en una o dos oraciones. Null si no se guardó nada de la lectura. */
function lecturaDice(l0: LecturaLpr | undefined): string | null {
    if (!l0 || typeof l0 !== "object") return null;
    // Un 0 guardado no es una lectura al 0 %: es una cámara que no mandó confianza. No se dice.
    const l = l0.confianza ? l0 : { ...l0, confianza: undefined };
    const partes: string[] = [];
    const quien = l.lector === "omnivision" ? "OmniVision" : "La cámara";
    const cuadros = l.lecturas != null && l.cuadros != null && l.cuadros >= l.lecturas
        ? (l.cuadros === l.lecturas ? ` en ${l.cuadros === 1 ? "un cuadro" : `los ${l.cuadros} cuadros`}` : ` en ${l.lecturas} de ${l.cuadros} cuadros`)
        : l.lecturas != null ? ` en ${l.lecturas === 1 ? "un cuadro" : `${l.lecturas} cuadros`}` : "";
    if (l.confianza != null || cuadros) partes.push(`${quien} la leyó${cuadros}${l.confianza != null ? `${cuadros ? "," : ""} con ${l.confianza} % de confianza` : ""}.`);
    if (l.dudas?.length) partes.push(`Los cuadros no coincidieron en ${enLista(l.dudas.map((d) => `el ${caracter(d.i)} (ganó ${d.gano} contra ${enLista([...d.contra])})`))}.`);
    if (l.molde?.length) partes.push(`Por la forma de la matrícula se tomó ${enLista(l.molde.map((m) => `${m.de} como ${m.a} en el ${caracter(m.i)}`))}.`);
    return partes.length ? partes.join(" ") : null;
}

const horaCorta = (iso?: string) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? hora(d) : null; };

/** Las lecturas repetidas que el evento absorbió, y qué capa de antirrebote las frenó. */
function antirreboteDice(a: AntirreboteLpr | undefined): string | null {
    if (!a || typeof a !== "object") return null;
    const n = (x: unknown) => (typeof x === "number" && x > 0 ? Math.round(x) : 0);
    const pasada = n(a.pasada), rebote = n(a.rebote), quieto = n(a.quieto), doble = n(a.doble), total = pasada + rebote + quieto;
    // El aviso doble no es una lectura repetida: es un aviso SIN matrícula del mismo vehículo. Va en su propia oración.
    const dobleDice = doble ? `La cámara avisó ${doble === 1 ? "otra vez" : `${doble} veces más`} de este vehículo sin leerle la matrícula: OmniVision la leyó en ${doble === 1 ? "esa foto" : "esas fotos"} y es la misma, así que no ${doble === 1 ? "se cuenta" : "se cuentan"} aparte.` : "";
    if (!total) return dobleDice || null;
    const capas = [
        pasada ? `${pasada} de la misma pasada (la cámara avisó otra vez a los pocos segundos)` : "",
        rebote ? `${rebote} recibida${rebote === 1 ? "" : "s"} casi al mismo tiempo` : "",
        quieto ? `${quieto} con el vehículo quieto frente a la cámara` : "",
    ].filter(Boolean);
    const hasta = horaCorta(a.hasta);
    return `Este evento absorbió ${total} lectura${total === 1 ? "" : "s"} repetida${total === 1 ? "" : "s"} del mismo vehículo, que no abri${total === 1 ? "ó" : "eron"} un evento nuevo: ${enLista(capas)}${hasta ? `. La última, a las ${hasta}` : ""}.` + (dobleDice ? ` ${dobleDice}` : "");
}

const HACIA: Record<string, string> = { derecha: "hacia la derecha", izquierda: "hacia la izquierda", abajo: "hacia abajo", arriba: "hacia arriba" };

/**
 * Qué carril, zona o línea del calibrador tomó la lectura de la cámara. Sólo si la cámara tiene algo
 * dibujado: sin dibujo no hay nada que decir. Está en prueba, y lo dice: hoy no cambia nada del evento.
 */
function geometriaDice(g: GeometriaLpr | undefined): string | null {
    const v = g?.veredicto;
    if (!g || g.v !== 1 || !v || typeof v !== "object") return null;
    const nombre = v.nombre ? `«${v.nombre}»` : null;
    const donde = v.motivo === "carril" ? `La matrícula estaba en el carril ${nombre || "dibujado"}${v.sentido ? `, que es de ${v.sentido === "entra" ? "entrada" : "salida"}` : ""}.`
        : v.motivo === "zona" ? `La matrícula estaba dentro de la zona ${nombre || "dibujada"}.`
        : v.motivo === "linea" ? `La matrícula pasó por la línea ${nombre || "dibujada"}.`
        : v.motivo === "contramano" ? `La matrícula estaba en ${nombre || "un carril"}, pero se movió al revés de su flecha.`
        : v.motivo === "fuera" ? "La matrícula quedó fuera de lo dibujado en el calibrador de esta cámara."
        : null;
    if (!donde) return null;
    const avisos = Array.isArray(g.cajas) ? g.cajas.length : 0;
    const mov = v.mov && HACIA[v.mov] ? ` La cámara avisó ${avisos} veces en la pasada y la matrícula se movió ${HACIA[v.mov]} en la imagen.` : "";
    return `${donde}${mov} Está en prueba: no cambió nada de este evento.`;
}

export type FrasePorque = {
    /** Hay una explicación guardada y se entiende. */
    hay: boolean;
    /** Lo que decide, en dos o tres palabras: «Del padrón». Null si no hay explicación. */
    regla: string | null;
    /** La explicación, en una o dos oraciones. Si no hay, dice por qué no. */
    frase: string;
    /** Cómo llegó la lectura. */
    camino: string | null;
    /** Qué pasó con la barrera. */
    barrera: string | null;
    /** Cosas que la guardia tiene que saber además (la chapa se parece a la de un invitado, la cámara la tiene y el padrón no). */
    avisos: string[];
    /** Si la matrícula se corrigió: qué había leído la cámara, qué carácter cambió y quién la corrigió. */
    correccion: string | null;
    /** Con qué se leyó: confianza, cuadros y los caracteres que se resolvieron por voto o por la forma. */
    lectura: string | null;
    /** Las lecturas repetidas que absorbió el evento, por capa de antirrebote. */
    antirrebote: string | null;
    /** Qué carril, zona o línea del calibrador tomó la lectura de la cámara (en prueba). */
    geometria: string | null;
    /** En una reevaluación: cómo estaba antes. */
    antes: string | null;
    /** En la etapa de sombra: qué decidiría la regla única. */
    sombra: string | null;
};

/** El tipo de evento de las reglas de aviso, como lo nombra la pantalla de Notificaciones. */
export const EVENTO_DICE: Record<string, string> = { ALLOW: "permitido", DENY: "denegado", UNKNOWN: "desconocido" };
const DECISION_DICE = (d: string) => (d === "GRANT" ? "PERMITIDO" : d === "DENY" ? "DENEGADO" : d);
const REGLAS = new Set(Object.keys(REGLA_DICE));

/**
 * El porqué guardado, dicho para una persona. Nunca inventa: un evento anterior a esta capacidad
 * (sin porqué) dice que no se guardó, y uno guardado con otra versión dice eso.
 */
export function fraseDelPorque(crudo: unknown): FrasePorque {
    const nada = (frase: string): FrasePorque => ({ hay: false, regla: null, frase, camino: null, barrera: null, avisos: [], correccion: null, lectura: null, antirrebote: null, geometria: null, antes: null, sombra: null });
    if (!crudo || typeof crudo !== "object") return nada("Este evento no tiene la explicación guardada: es anterior a que el sistema guardara por qué decide.");
    const p = crudo as Partial<PorqueLpr>;
    /* Lecturas que la cámara hizo y no llegaron en vivo, pasadas al historial desde su memoria
       (LecturaCamara). Las del 14 y 15/12 las pasó un guion a mano, que sólo miraba la matrícula
       exacta en el padrón: no tienen regla guardada. Desde el 29/12 las pasa solo
       lib-relleno-lecturas y las decide la misma regla que una lectura en vivo: esas se explican
       como cualquiera, con el aviso de que son recuperadas. */
    const recuperada = (crudo as { origen?: unknown }).origen === "memoria-camara";
    const veces = Number((crudo as { lecturas?: unknown }).lecturas) || 0;
    if (recuperada && (p.v !== 1 || !p.regla)) {
        return nada("Lectura recuperada de la memoria de la cámara: no llegó en vivo porque se cortó la red del barrio. No tiene foto (la cámara no la guarda) y la decisión se reconstruyó buscando la matrícula exacta en el padrón.");
    }
    if (p.v !== 1 || !p.regla || !REGLAS.has(p.regla)) return nada(`La explicación de este evento se guardó con otra versión${p.v != null ? ` (v${p.v})` : ""} y no se puede mostrar acá.`);
    const unica = p.unica !== false;
    const avisos: string[] = [];
    if (recuperada) avisos.push(`Lectura recuperada de la memoria de la cámara: el aviso no llegó en vivo y se pasó al historial después. No tiene foto (la cámara no la guarda), no abrió ninguna barrera ni disparó avisos.${veces > 1 ? ` La cámara la leyó ${veces} veces en esa pasada.` : ""}`);
    if (p.regla === "camara-blanca" && !p.de) avisos.push("La matrícula está en la lista de la cámara y no en el padrón: conviene revisar la lista de la cámara.");
    if (p.parecida?.a) avisos.push(`Se parece a ${p.parecida.a}, la matrícula de ${invitadoDice(p.parecida.de)}. Difiere en alguna letra, y por eso no se la permite como invitado: confirmalo mirando la foto.`);
    if (p.fallas?.length) avisos.push("No se pudo consultar todo al decidir (se decidió con lo que se supo). Faltó: " + p.fallas.map((f) => f.split(":")[0]).join(", ") + ".");
    const b = p.barrera;
    const barrera = b ? (BARRERA_DICE[b.que] ? BARRERA_DICE[b.que] + (b.que === "no-se-pudo-abrir" ? `${b.detalle ? `: ${b.detalle.replace(/^no se pudo abrir:\s*/i, "")}` : ""}.` : "") : b.detalle || null) : null;
    return {
        hay: true,
        regla: REGLA_DICE[p.regla],
        // El aviso de más de un vehículo que la cámara avisó dos veces: lo que importa decir es eso, no «no se leyó».
        frase: p.doble ? `Es el mismo vehículo que la lectura de ${Math.abs(p.doble.seg) < 1 ? "ese mismo segundo" : `${Math.abs(p.doble.seg)} s ${p.doble.seg > 0 ? "después" : "antes"}`}: la cámara avisó dos veces, y en este aviso no leyó la matrícula. OmniVision la leyó en la foto y es la misma. No cuenta como un paso aparte.` : fraseDeRegla(p.regla, p.de || null, unica),
        // Corregida por OmniVision: la cámara SÍ había leído, así que «la cámara no la leyó» sería falso.
        // Sin lectura: «la leyó la lectora» al lado de «no se leyó la matrícula» se contradice. La lectora avisó, no leyó.
        camino: p.regla === "sin-lectura" ? (p.camino === "ANPR" ? "La lectora de la cámara (ANPR) avisó el paso, sin matrícula." : p.camino === "RTSP" ? "OmniVision vio el paso en el video de la cámara, sin matrícula." : null)
            : p.camino === "RELECTURA" && p.corregida ? "OmniVision releyó la foto del evento." : p.camino && CAMINO_DICE[p.camino] ? CAMINO_DICE[p.camino] : null,
        barrera,
        avisos,
        correccion: p.corregida?.leida && p.corregida.a
            ? `La cámara leyó ${p.corregida.leida}. ${p.corregida.por === "omnivision"
                ? `Se corrigió sola a ${p.corregida.a}: OmniVision leyó esa matrícula en la misma foto${p.corregida.confianza != null ? `, con ${p.corregida.confianza} % de confianza` : ""}.`
                : `Se corrigió a mano a ${p.corregida.a}.`}${cambioDice(p.corregida.leida, p.corregida.a)} La lectura original queda guardada.`
            : null,
        // En un evento sin matrícula no hay con qué se leyó, aunque la cámara haya mandado su confianza.
        lectura: p.regla === "sin-lectura" ? null : lecturaDice(p.lectura),
        antirrebote: antirreboteDice(p.antirrebote),
        geometria: geometriaDice(p.geometria),
        antes: p.antes ? `Antes de esto el evento estaba ${DECISION_DICE(p.antes.decision)}${p.antes.regla && REGLA_DICE[p.antes.regla] ? ` (${REGLA_DICE[p.antes.regla].toLowerCase()})` : ""}.` : null,
        sombra: !p.nueva ? null : p.nueva.cambia === "aviso"
            ? `Con la regla única la decisión sería la misma, pero a las reglas de aviso les llegaría «${EVENTO_DICE[p.nueva.evento || ""] || p.nueva.evento}» en lugar de «${EVENTO_DICE[p.evento || ""] || p.evento}».`
            : `Con la regla única quedaría ${DECISION_DICE(p.nueva.decision)}: ${fraseDeRegla(p.nueva.regla, p.nueva.de || null, true).replace(/^./, (c) => c.toLowerCase())}`,
    };
}
