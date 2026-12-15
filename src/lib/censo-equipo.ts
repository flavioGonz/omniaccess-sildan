/**
 * El censo del parque: qué se le pregunta a cada equipo y cómo se lee lo que contesta (3/12).
 *
 * Nico: «he importado canales de todos los NVR, necesito catalogar las cámaras correctamente: las
 * que tienen analíticas, de las que sólo video […] debemos aprontar, catalogar etc. todo el parque
 * que tenemos actualmente heredado de otro proveedor. Tenemos que asegurarnos las claves de todo,
 * ya que OmniAccess será nuestro inventario de dispositivos».
 *
 * Un parque heredado trae tres cosas que nadie sabe con certeza, y las tres se le preguntan al
 * equipo con la clave guardada, sin cambiarle nada:
 *  1. ¿La clave que tenemos es la que el equipo acepta? (GET /ISAPI/System/deviceInfo)
 *  2. ¿Qué es? Modelo, serie, firmware, MAC, el nombre y el «N.º de dispositivo» que tiene cargados.
 *  3. ¿Tiene alguna analítica PRENDIDA? Cruce de línea, intrusión en zona, entrada y salida de
 *     zona (GET /ISAPI/Smart/<regla>/1). Que la sepa hacer no alcanza: casi todas las Hikvision
 *     saben, y lo que separa una perimetral de una cámara de sólo video es si la tiene armada.
 *
 * La regla que manda sobre todo lo demás: **un solo intento con clave por equipo**. Un Hikvision
 * cuenta los ingresos fallidos y bloquea al usuario; un censo que insiste deja el parque peor de
 * lo que lo encontró. Por eso: sin clave guardada no se prueba, lo que rechazó hace poco no se
 * vuelve a probar solo, y lo que no contesta se descarta con una pregunta sin clave.
 *
 * Este archivo no tiene base ni red: leer XML, decidir y poner en palabras. El que habla con los
 * equipos es lib/censo-equipo-servidor.ts.
 */
import type { ModoIntrusion } from "@/lib/modo-camara";
import { NUMERO_MAX_EQUIPO, NUMERO_MIN_EQUIPO } from "@/lib/numero-equipo";

export type EstadoClave = "ok" | "rechaza" | "bloqueado" | "sin-respuesta" | "sin-clave" | "no-aplica" | "error";
export const ESTADOS_CLAVE: EstadoClave[] = ["ok", "rechaza", "bloqueado", "sin-respuesta", "sin-clave", "no-aplica", "error"];

/** Cómo se dice cada resultado, su tono (los de estado de DESIGN.md) y qué hay que hacer. */
export const TEXTO_CLAVE: Record<EstadoClave, { rotulo: string; tono: "bien" | "mal" | "aviso" | "quieto"; que: string }> = {
    ok: { rotulo: "Acepta la clave", tono: "bien", que: "El equipo aceptó el usuario y la clave guardados." },
    rechaza: { rotulo: "Rechaza la clave", tono: "mal", que: "El equipo contesta, pero no acepta el usuario o la clave guardados. Hay que cargarle los correctos en su ficha." },
    bloqueado: { rotulo: "Usuario bloqueado", tono: "mal", que: "El equipo bloqueó al usuario por intentos fallidos. Se destraba solo en unos minutos; antes de volver a probar, corregí la clave." },
    "sin-respuesta": { rotulo: "No contesta", tono: "aviso", que: "No contestó en la red: apagado, otra IP, otro puerto web o sin ruta. La clave no se llegó a probar." },
    "sin-clave": { rotulo: "Sin clave cargada", tono: "aviso", que: "OmniAccess no tiene clave guardada para este equipo. No se probó nada: una prueba sin clave cuenta como un intento fallido." },
    "no-aplica": { rotulo: "No se le pregunta", tono: "quieto", que: "No es un equipo al que OmniAccess sepa preguntarle (por ahora, sólo Hikvision)." },
    error: { rotulo: "Contestó con error", tono: "aviso", que: "El equipo contestó algo que no se pudo leer. La clave no quedó ni confirmada ni rechazada." },
};

/** Los estados que piden que alguien haga algo. */
export const pideAtencion = (e: EstadoClave | null | undefined) => e === "rechaza" || e === "bloqueado" || e === "sin-respuesta" || e === "sin-clave" || e === "error";

/**
 * Lo que rechazó la clave no se vuelve a probar solo hasta pasado este rato: cada prueba es un
 * intento fallido más en el equipo. Para probar antes hay que pedirlo equipo por equipo.
 */
export const ESPERA_TRAS_RECHAZO_MS = 30 * 60_000;
export function seVuelveAProbar(estado: string | null | undefined, vista: Date | string | null | undefined, ahora = Date.now()): boolean {
    if (estado !== "rechaza" && estado !== "bloqueado") return true;
    if (!vista) return true;
    return ahora - new Date(vista).getTime() >= ESPERA_TRAS_RECHAZO_MS;
}

/**
 * Probar VARIAS claves conocidas en un equipo que rechaza la guardada, sin bloquearlo (3/12).
 *
 * Nico: «¿podés hacerlo más inteligente, si tenemos varias claves para probar? evitando bloqueos
 * etc. Si logra entrar, modificar la clave del dispositivo al obtenerla de claves posibles».
 *
 * El parque es de IES y las claves son de IES: un parque heredado reusa un puñado de claves, y al
 * importar los canales de un NVR varias cámaras quedaron con la clave del grabador en vez de la
 * suya. Esto NO es adivinar una clave: es probar, contra un equipo propio, las pocas claves que la
 * empresa ya usa en el resto del parque (más las que cargue quien administra), para encontrar cuál
 * de ellas es la de esta cámara y dejarla guardada.
 *
 * El único riesgo real es bloquear al usuario `admin` del equipo, y es el que manda sobre todo lo
 * demás. Un Hikvision cuenta los ingresos fallidos y, cuando dice que no, avisa cuántos le quedan
 * (`retryLoginTime`, lib/equipo-rechazo). Entonces la regla es: **se prueba de a una clave, mirando
 * ese contador después de cada fallo, y se para dejando SIEMPRE un margen** (`MARGEN_INTENTOS`)
 * antes del bloqueo. Si el equipo no dice cuántos quedan, se prueban muy pocas a ciegas
 * (`CLAVES_A_CIEGAS`) y se para. Nunca se hace el intento que podría bloquear.
 */
export const MARGEN_INTENTOS = 2;
export const CLAVES_A_CIEGAS = 2;
/** Tope de claves distintas que se prueban por equipo, aunque el contador diera para más. */
export const MAX_CLAVES = 20;

export type IntentoClave = { ok: true } | { ok: false; quedan: number | null; bloqueado: boolean; sinRed?: boolean };

/**
 * ¿Probar otra clave después de este resultado? El margen es lo que evita el bloqueo:
 *  · entró o el equipo ya está bloqueado → se para;
 *  · el equipo dijo cuántos intentos quedan → se sigue sólo si quedan MÁS que el margen;
 *  · no dijo nada (contador desconocido) → se sigue sólo hasta CLAVES_A_CIEGAS probadas.
 */
export function seguirProbando(ultimo: IntentoClave, yaProbadas: number): boolean {
    if (ultimo.ok || ultimo.bloqueado || ultimo.sinRed) return false;
    if (ultimo.quedan != null) return ultimo.quedan > MARGEN_INTENTOS;
    return yaProbadas < CLAVES_A_CIEGAS;
}

/**
 * Las claves a probar en un equipo: las candidatas, sin vacías, sin repetir y SIN la que ya tiene
 * guardada (que es la que acaba de fallar: gastar un intento en ella sería tirar margen). Se respeta
 * el orden recibido (las más probables primero) y se corta en MAX_CLAVES.
 */
export function clavesAProbar(candidatas: (string | null | undefined)[], claveActual: string | null | undefined): string[] {
    const vistas = new Set<string>(), out: string[] = [];
    for (const c of candidatas) {
        const v = typeof c === "string" ? c.replace(/\s+$/, "") : "";
        if (!v || v === (claveActual ?? "") || vistas.has(v)) continue;
        vistas.add(v); out.push(v);
        if (out.length >= MAX_CLAVES) break;
    }
    return out;
}

/** Las cuatro reglas que se miran. `true` prendida · `false` apagada · `null` no la tiene o no contestó. */
export type Analiticas = { linea: boolean | null; zona: boolean | null; entrada: boolean | null; salida: boolean | null };
export const REGLAS: { k: keyof Analiticas; ruta: string; rotulo: string }[] = [
    { k: "linea", ruta: "/ISAPI/Smart/LineDetection/1", rotulo: "cruce de línea" },
    { k: "zona", ruta: "/ISAPI/Smart/FieldDetection/1", rotulo: "intrusión en zona" },
    { k: "entrada", ruta: "/ISAPI/Smart/regionEntrance/1", rotulo: "entrada a zona" },
    { k: "salida", ruta: "/ISAPI/Smart/regionExiting/1", rotulo: "salida de zona" },
];

/** Lo que se leyó del equipo. Es lo que se guarda en Device.censo. */
export type Leido = {
    serie: string | null; nombre: string | null; modelo: string | null; firmware: string | null; mac: string | null;
    /** El «N.º de dispositivo» que el equipo tiene cargado (Hikvision: telecontrolID). */
    numeroEquipo: number | null;
    /** null = no se miraron (no es una cámara, o la clave no entró). */
    analiticas: Analiticas | null;
    /** Lo que el equipo dijo al rechazar («le quedan 3 intentos»), si dijo algo. */
    detalle?: string | null;
    /** El acceso por la nube del fabricante (Hik-Connect) está prendido. null/ausente: no se pudo leer. (15/12) */
    p2p?: boolean | null;
    /** La tarjeta de memoria: en buen estado, con falla, o sin tarjeta. null/ausente: no se miró. (15/12) */
    tarjeta?: "ok" | "falla" | "sin" | null;
};

/** Dónde se le pregunta a una Hikvision por la nube del fabricante y por su almacenamiento. */
export const RUTA_P2P = "/ISAPI/System/Network/EZVIZ";
export const RUTA_ALMACENAMIENTO = "/ISAPI/ContentMgmt/Storage/hdd";

/** ¿Tiene prendido Hik-Connect? Lo dice <enabled> dentro de <EZVIZ>. Sin ese dato, null. */
export function leerP2p(xml: string): boolean | null {
    if (!/<EZVIZ[\s>]/i.test(xml)) return null;
    const m = xml.match(/<enabled>\s*(true|false)\s*<\/enabled>/i);
    return m ? m[1].toLowerCase() === "true" : null;
}

/**
 * La tarjeta de una cámara, por la lista de sus discos: sin ninguno, «sin»; con alguno en «ok»,
 * «ok»; con alguno pero ninguno sano (sin formato, con error), «falla».
 */
export function leerTarjeta(xml: string): "ok" | "falla" | "sin" {
    const discos = xml.match(/<hdd[\s>][\s\S]*?<\/hdd>/gi) || [];
    if (!discos.length) return "sin";
    return discos.some((d) => /<status>\s*ok\s*<\/status>/i.test(d)) ? "ok" : "falla";
}

const etiqueta = (xml: string, k: string): string | null => {
    const m = xml.match(new RegExp(`<${k}(?:\\s[^>]*)?>\\s*([^<]*?)\\s*</${k}>`, "i"));
    return m && m[1] ? m[1] : null;
};

/** La ficha del equipo (Hikvision, /ISAPI/System/deviceInfo). Lo que no viene queda en null. */
export function leerDeviceInfo(xml: string): Omit<Leido, "analiticas" | "detalle"> {
    const n = Number(etiqueta(xml, "telecontrolID"));
    const version = etiqueta(xml, "firmwareVersion"), build = etiqueta(xml, "firmwareReleasedDate");
    return {
        serie: etiqueta(xml, "serialNumber"), nombre: etiqueta(xml, "deviceName"), modelo: etiqueta(xml, "model"),
        firmware: version ? `${version}${build ? ` ${build}` : ""}` : null,
        mac: etiqueta(xml, "macAddress")?.toLowerCase() || null,
        numeroEquipo: Number.isInteger(n) && n >= NUMERO_MIN_EQUIPO && n <= NUMERO_MAX_EQUIPO ? n : null,
    };
}

/**
 * ¿La regla está prendida? El primer `<enabled>` del documento es el de la regla; los de adentro
 * son de cada línea o zona dibujada. Null si el XML no lo trae (no es el de una regla).
 */
export function reglaPrendida(xml: string): boolean | null {
    const v = etiqueta(xml || "", "enabled");
    return v == null ? null : /^true$/i.test(v);
}

/** ¿Tiene alguna analítica prendida? Null si no se pudo leer ninguna regla: no se sabe. */
export function tieneAnalitica(a: Analiticas | null | undefined): boolean | null {
    if (!a) return null;
    const v = [a.linea, a.zona, a.entrada, a.salida];
    if (v.some((x) => x === true)) return true;
    return v.some((x) => x === false) ? false : null;
}

/** «cruce de línea y intrusión en zona», o «ninguna». */
export function analiticasTxt(a: Analiticas | null | undefined): string {
    if (!a) return "sin leer";
    const p = REGLAS.filter((r) => a[r.k] === true).map((r) => r.rotulo);
    if (p.length) return p.join(" · ");
    return tieneAnalitica(a) === false ? "ninguna prendida" : "sin leer";
}

/**
 * Cómo catalogar una cámara según lo que tiene prendido. Sólo propone cuando el equipo contestó:
 * lo que no se pudo leer queda como está.
 *  · sin ninguna analítica prendida y figurando como de intrusión (o sin catalogar) → «Sólo video»;
 *  · con alguna prendida y sin catalogar → queda como intrusión con verificación, que es como ya
 *    se la venía tratando, pero ahora elegido;
 *  · con alguna prendida y catalogada «Sólo video» → se avisa: o está mal catalogada o hay que
 *    apagarle la regla.
 * Una cámara que analiza OmniVision («omnivision») no se toca: su analítica no está en la cámara.
 */
export function propuestaDeModo(tipo: string, modoActual: string | null | undefined, a: Analiticas | null | undefined): { modo: ModoIntrusion; por: string; revisar?: boolean } | null {
    if (tipo !== "CAMERA") return null;
    const tiene = tieneAnalitica(a);
    if (tiene == null || modoActual === "omnivision") return null;
    if (!tiene) return modoActual === "video" ? null : { modo: "video", por: "no tiene ninguna analítica prendida" };
    const cuales = analiticasTxt(a);
    if (modoActual === "video") return { modo: "doble", por: `tiene prendida ${cuales} y figura como sólo video`, revisar: true };
    if (!modoActual) return { modo: "doble", por: `tiene prendida ${cuales}` };
    return null;
}

/**
 * El XML de la ficha con otro «N.º de dispositivo». Leer, cambiar ESA etiqueta y devolver lo
 * mismo: el nombre y todo lo demás vuelven como estaban. Null si la ficha no trae la etiqueta
 * (el equipo no tiene ese dato) o el número no entra en el equipo.
 */
export function ponerNumero(xml: string, n: number): string | null {
    if (!Number.isInteger(n) || n < NUMERO_MIN_EQUIPO || n > NUMERO_MAX_EQUIPO) return null;
    const re = /(<telecontrolID(?:\s[^>]*)?>)\s*[^<]*?\s*(<\/telecontrolID>)/i;
    return re.test(xml) ? xml.replace(re, `$1${n}$2`) : null;
}

/** La cuenta del parque, para la cabecera del censo. */
export function resumenDeClaves(estados: (string | null | undefined)[]): Record<EstadoClave | "sin-revisar", number> {
    const r = { ok: 0, rechaza: 0, bloqueado: 0, "sin-respuesta": 0, "sin-clave": 0, "no-aplica": 0, error: 0, "sin-revisar": 0 };
    for (const e of estados) { if (e && e in r) r[e as EstadoClave]++; else r["sin-revisar"]++; }
    return r;
}
