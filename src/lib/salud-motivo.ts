/**
 * Por qué un equipo no contestó la consulta de salud.
 *
 * 4/12, Nico, mirando la lista de Dispositivos con el video de esas mismas cámaras andando en el
 * monitor: «en la columna estado debería decir contraseña incorrecta, ¿no?». «Sin respuesta» juntaba
 * cosas que se arreglan en lugares distintos. Ese día se separó la clave.
 *
 * 15/12, Nico, con el filtro «Sin respuesta» marcando 22 equipos y «Clave incorrecta» marcando LOS
 * MISMOS 22: «debemos identificar cuándo es error de conexión, estado, o error de credenciales».
 * El filtro, la fila («Off») y la alerta guardada seguían contando una sola cosa. Ahora toda falla
 * cae en una de tres CLASES, y cada clase manda a un lugar distinto:
 *
 *  · CONEXIÓN — no se llega al equipo. Se va a mirar el cable, el switch, la fuente, el enlace.
 *  · CREDENCIALES — está en la red y contesta, pero rechaza la clave guardada, no hay ninguna
 *    cargada, o bloqueó al usuario. Se corrige en su ficha, sin moverse de la silla. Y puede estar
 *    dando video igual, por el grabador: decirle «sin respuesta» a una cámara que se ve es mentir.
 *  · ESTADO — está en la red pero ELLA anda mal: acepta la conexión y su web no contesta (colgada),
 *    o contesta con un error que no es de clave. Se arregla reiniciándola o mirando su firmware.
 *
 * Sólo se nombra lo que se SABE. Una falla que no entra en nada de esto sigue siendo «Sin
 * respuesta», sin clase.
 *
 * Sin red ni base: lo importan las pantallas, así que acá no entra nada de Node.
 */

export type ClaseFalla = "conexion" | "credenciales" | "estado";
export type MotivoSalud = "clave" | "falta-clave" | "bloqueado" | "sin-red" | "colgada" | "error";

export const CLASE_DE: Record<MotivoSalud, ClaseFalla> = {
    clave: "credenciales", "falta-clave": "credenciales", bloqueado: "credenciales",
    "sin-red": "conexion", colgada: "estado", error: "estado",
};
export const ROTULO_CLASE: Record<ClaseFalla, string> = { conexion: "Error de conexión", credenciales: "Error de credenciales", estado: "Error del equipo" };

/**
 * Cómo se dice en un chip de estado. «Clave» y no «contraseña»: la columna es angosta y el rótulo largo
 * se partía en dos renglones; la ayuda al pasar el mouse lo dice entero.
 */
export const ROTULO_MOTIVO: Record<MotivoSalud, string> = {
    clave: "Clave incorrecta", "falta-clave": "Falta la clave", bloqueado: "Usuario bloqueado",
    "sin-red": "Sin conexión", colgada: "Web colgada", error: "Contesta con error",
};
/** Lo mismo, para donde entra una sola palabra (la columna Estado de la lista por áreas). */
export const CORTO_MOTIVO: Record<MotivoSalud, string> = { clave: "Clave", "falta-clave": "Sin clave", bloqueado: "Bloqueado", "sin-red": "Sin red", colgada: "Colgada", error: "Error" };

/** Qué quiere decir y qué se hace, para la ayuda al pasar el mouse. */
export const DETALLE_MOTIVO: Record<MotivoSalud, string> = {
    clave: "El equipo está en la red, pero rechaza la contraseña guardada. Se corrige en su ficha. Si graba en un NVR, el video en vivo llega por ahí mientras tanto.",
    "falta-clave": "El equipo está en la red y pide contraseña, pero no hay ninguna guardada. Se carga en su ficha.",
    bloqueado: "El equipo está en la red, pero bloqueó al usuario por demasiados intentos con una clave equivocada. Se desbloquea solo en unos minutos; antes de reintentar hay que corregir la clave en su ficha.",
    "sin-red": "No se llega al equipo: no contesta por la red. Revisar que esté prendido, su cable o enlace, el switch y la fuente.",
    colgada: "El equipo acepta la conexión pero su web no contesta: está colgado. El video puede seguir andando; se arregla reiniciándolo.",
    error: "El equipo está en la red y contesta, pero con un error que no es de clave. Suele ser un equipo arrancando, un firmware que no tiene esa consulta, o un usuario sin permiso.",
};

/** El número que contestó, si contestó con un error HTTP. */
export function codigoDeFalla(e: unknown): number | null {
    const s = (e as { response?: { status?: unknown } } | null)?.response?.status;
    return typeof s === "number" ? s : null;
}

/**
 * El motivo, a partir de lo que tiró lib/digest-auth. `null`: falló y no se sabe decir por qué.
 *
 *  · De clave cuando el equipo contestó 401, o cuando el freno de lib/equipo-rechazo no dejó salir el
 *    pedido porque ya lo venía viendo rechazar (su mensaje dice «rechazando la clave», «rechazó la
 *    clave» o «bloqueó al usuario»). `tieneClave`: sin clave guardada el pedido sale sin credenciales,
 *    y el 401 no es un rechazo.
 *  · De conexión cuando no hubo respuesta: no conectó, tardó de más, o la pregunta corta de
 *    lib/equipo-responde dice que no se llega.
 *  · De estado cuando esa pregunta corta dice que conecta y no contesta, o contestó otro error HTTP.
 */
export function motivoDeFalla(e: unknown, tieneClave: boolean): MotivoSalud | null {
    const x = e as { response?: { status?: number }; message?: unknown; code?: unknown } | null;
    if (!x) return null;
    const dice = String(x.message ?? "");
    if (/bloque[óo] al usuario/i.test(dice)) return "bloqueado";
    if (x.response?.status === 401 || /rechaz[óa]/i.test(dice)) return tieneClave ? "clave" : "falta-clave";
    if (x.response?.status) return "error";
    // Los dos mensajes de lib/equipo-responde (acá no se importa: trae `http` de Node).
    if (/acepta la conexi[óo]n pero su web no contesta/i.test(dice)) return "colgada";
    if (/no se llega a su web/i.test(dice)) return "sin-red";
    if (/^(ECONNABORTED|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ECONNRESET|EPIPE|ERR_SOCKET_CONNECTION_TIMEOUT)$/.test(String(x.code ?? "")) || /timeout of \d+ms|socket hang up/i.test(dice)) return "sin-red";
    return null;
}

/** El motivo que vino en la respuesta de salud (o en una muestra guardada), si es uno de los que se saben decir. */
export const motivoConocido = (m: unknown): MotivoSalud | null => (typeof m === "string" && Object.prototype.hasOwnProperty.call(CLASE_DE, m) ? m as MotivoSalud : null);
export const claseDe = (m: unknown): ClaseFalla | null => { const k = motivoConocido(m); return k ? CLASE_DE[k] : null; };

/** Lo que la consulta de salud dice de un equipo. */
export type SaludDe = { reachable?: boolean | null; apagado?: boolean; motivo?: unknown; codigo?: unknown; nota?: unknown; latencyMs?: number | null } | null | undefined;

export type Diagnostico = {
    /** `sin-dato`: todavía no se le preguntó (o es de un tipo al que no se le pregunta). */
    estado: "bien" | "falla" | "apagado" | "sin-dato";
    clase: ClaseFalla | null; motivo: MotivoSalud | null;
    rotulo: string; corto: string; detalle: string;
    /** Conexión es `mal` (no está). Credenciales y estado son `aviso`: está, y hay que hacer algo en ella. */
    tono: "bien" | "mal" | "aviso" | "quieto";
};

/** Una sola forma de decir cómo está un equipo, para la fila, la baldosa, el árbol y el filtro. */
export function diagnosticoDe(h: SaludDe): Diagnostico {
    if (!h || h.reachable == null) {
        return h?.apagado
            ? { estado: "apagado", clase: null, motivo: null, rotulo: "Apagado", corto: "Apagado", detalle: "Su área está apagada: OmniAccess no lo consume (sin vivo, análisis ni consultas). Se reactiva desde el árbol de áreas.", tono: "quieto" }
            : { estado: "sin-dato", clase: null, motivo: null, rotulo: "Sin sondeo todavía", corto: "…", detalle: "Todavía no se sabe si responde.", tono: "quieto" };
    }
    if (h.reachable) return { estado: "bien", clase: null, motivo: null, rotulo: "En línea", corto: "On", detalle: h.latencyMs != null ? `Responde · ${h.latencyMs} ms` : "Responde.", tono: "bien" };
    const motivo = motivoConocido(h.motivo);
    if (!motivo) return { estado: "falla", clase: null, motivo: null, rotulo: "Sin respuesta", corto: "Off", detalle: "No contestó la consulta de salud, y no se pudo saber por qué.", tono: "mal" };
    const clase = CLASE_DE[motivo];
    const codigo = motivo === "error" && typeof h.codigo === "number" ? ` (HTTP ${h.codigo})` : "";
    const nota = typeof h.nota === "string" && h.nota ? ` ${h.nota}` : "";
    return { estado: "falla", clase, motivo, rotulo: ROTULO_MOTIVO[motivo] + codigo, corto: CORTO_MOTIVO[motivo], detalle: `${ROTULO_CLASE[clase]}. ${DETALLE_MOTIVO[motivo]}${nota}`, tono: clase === "conexion" ? "mal" : "aviso" };
}
