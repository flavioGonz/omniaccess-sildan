/**
 * Por qué un equipo no contestó la consulta de salud, cuando el motivo es la CLAVE (4/12, Nico, mirando
 * la lista de Dispositivos con el video de esas mismas cámaras andando en el monitor: «en la columna
 * estado debería decir contraseña incorrecta, ¿no?»).
 *
 * «Sin respuesta» juntaba dos cosas que se arreglan en lugares distintos: la cámara que no está en la
 * red (se va a mirar el cable, el switch, la fuente) y la que está, contesta, y rechaza la clave que
 * tenemos guardada (se corrige en su ficha, sin moverse de la silla). Y la segunda puede estar dando
 * video igual, por el grabador: decirle «sin respuesta» a una cámara que se está viendo es mentir.
 *
 * Sólo se nombra lo que el equipo DIJO. Lo demás —no se llegó, cortó, tardó— sigue siendo
 * «Sin respuesta», que es lo único que se sabe.
 */

export type MotivoSalud = "clave" | "falta-clave";

/**
 * Cómo se dice en un chip de estado. «Clave» y no «contraseña»: la columna es angosta y el rótulo largo
 * se partía en dos renglones; la ayuda al pasar el mouse lo dice entero.
 */
export const ROTULO_MOTIVO: Record<MotivoSalud, string> = { clave: "Clave incorrecta", "falta-clave": "Falta la clave" };

/** Qué quiere decir y qué se hace, para la ayuda al pasar el mouse. */
export const DETALLE_MOTIVO: Record<MotivoSalud, string> = {
    clave: "El equipo está en la red, pero rechaza la contraseña guardada. Se corrige en su ficha. Si graba en un NVR, el video en vivo llega por ahí mientras tanto.",
    "falta-clave": "El equipo está en la red y pide contraseña, pero no hay ninguna guardada. Se carga en su ficha.",
};

/**
 * El motivo, a partir de lo que tiró lib/digest-auth. Es de clave cuando el equipo contestó 401, o
 * cuando el freno de lib/equipo-rechazo no dejó salir el pedido porque ya lo venía viendo rechazar
 * (su mensaje dice «rechazando la clave», «rechazó la clave» o «bloqueó al usuario»).
 * `tieneClave`: sin clave guardada el pedido sale sin credenciales, y el 401 no es un rechazo.
 */
export function motivoDeFalla(e: unknown, tieneClave: boolean): MotivoSalud | null {
    const x = e as { response?: { status?: number }; message?: unknown } | null;
    const deClave = x?.response?.status === 401 || /rechaz[óa]|bloque[óo] al usuario/i.test(String(x?.message ?? ""));
    return deClave ? (tieneClave ? "clave" : "falta-clave") : null;
}

/** El motivo que vino en la respuesta de salud, si es uno de los que se saben decir. */
export const motivoConocido = (m: unknown): MotivoSalud | null => (m === "clave" || m === "falta-clave" ? m : null);
