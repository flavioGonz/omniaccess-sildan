/**
 * El filtro «Estado» de Dispositivos (15/12).
 *
 * Nico, con un parque de 80 equipos heredado de otro proveedor: «debajo de tipo de equipo, otro
 * bloque, Estado: estado del dispositivo, clave incorrecta, P2P, avisa, analítica, sin NVR,
 * grabación MicroSD». Son las preguntas que se le hacen a un parque para aprontarlo: cuáles no
 * contestan, de cuáles no tenemos la clave, cuáles siguen colgadas de la nube del fabricante,
 * cuáles reportan eventos, cuáles no graba ningún NVR.
 *
 * De dónde sale cada respuesta (ninguna se adivina; lo que no se sabe NO pasa el filtro):
 *  · en línea / sin conexión / clave incorrecta / error del equipo — la consulta de salud, que dice
 *    por qué no contestó (lib/salud-motivo). Los cuatro se excluyen: un equipo cae en uno solo, y
 *    la suma da los equipos consultados. Antes «Sin respuesta» y «Clave incorrecta» marcaban los
 *    mismos 22 equipos (15/12, Nico: «debemos identificar cuándo es error de conexión, estado, o
 *    error de credenciales»);
 *  · clave incorrecta, si la salud todavía no dijo nada de ese equipo — lo que leyó el Censo;
 *  · P2P, analítica, MicroSD — lo que leyó el Censo del parque la última vez;
 *  · avisa — llegó algún evento suyo en los últimos 30 días (lib/silencio);
 *  · sin NVR — es una cámara y no figura en el canal de ningún grabador.
 *
 * Sin base ni red: lo usan la ruta que junta los datos, la pantalla y las pruebas.
 */

import { claseDe } from "./salud-motivo";

export type Tarjeta = "ok" | "falla" | "sin";
export type DatoEstado = {
    /** Estado de la clave según el censo (lib/censo-equipo): ok, rechaza, bloqueado… null: sin censar. */
    clave: string | null;
    analitica: boolean | null;
    p2p: boolean | null;
    tarjeta: Tarjeta | null;
    avisa: boolean;
    sinNvr: boolean;
};
export type Salud = { reachable?: boolean | null; apagado?: boolean; motivo?: unknown } | undefined;

export type FiltroEstado = "en-linea" | "sin-respuesta" | "clave" | "error" | "p2p" | "avisa" | "analitica" | "sin-nvr" | "microsd";
export const FILTROS_ESTADO: { clave: FiltroEstado; rotulo: string; ayuda: string; /** Lo que cuenta es un problema: el número va en tono de alerta. */ alerta?: boolean }[] = [
    { clave: "en-linea", rotulo: "En línea", ayuda: "Contestaron en la última revisión de salud (una por minuto)." },
    /* La clave sigue siendo `sin-respuesta` (está en direcciones guardadas), pero lo que cuenta es la
       CONEXIÓN: los que no contestan por la clave o por un error propio van a los dos de abajo. */
    { clave: "sin-respuesta", rotulo: "Sin conexión", ayuda: "Error de conexión: no se llega al equipo por la red. Revisar que esté prendido, su cable o enlace, el switch y la fuente.", alerta: true },
    { clave: "clave", rotulo: "Clave incorrecta", ayuda: "Error de credenciales: el equipo está en la red, pero rechaza la clave guardada, no tiene ninguna cargada o bloqueó al usuario. Se corrige en su ficha.", alerta: true },
    { clave: "error", rotulo: "Error del equipo", ayuda: "El equipo está en la red pero anda mal: acepta la conexión y su web no contesta (colgado), o contesta con un error que no es de clave.", alerta: true },
    { clave: "p2p", rotulo: "P2P prendido", ayuda: "Tienen prendido el acceso por la nube del fabricante (Hik-Connect), según el último censo. Un equipo así se puede ver desde afuera sin pasar por OmniAccess." },
    { clave: "avisa", rotulo: "Avisa", ayuda: "Llegó a OmniAccess algún evento suyo (lectura o analítica) en los últimos 30 días." },
    { clave: "analitica", rotulo: "Con analítica", ayuda: "Tienen prendida alguna regla (cruce de línea, zona, entrada o salida), según el último censo." },
    { clave: "sin-nvr", rotulo: "Sin NVR", ayuda: "Cámaras que no figuran en el canal de ningún grabador: nadie las graba.", alerta: true },
    { clave: "microsd", rotulo: "Graba en MicroSD", ayuda: "Tienen una tarjeta de memoria en buen estado, según el último censo." },
];
export const esFiltroEstado = (x: unknown): x is FiltroEstado => FILTROS_ESTADO.some((f) => f.clave === x);

/** ¿El equipo pasa el filtro? Lo que no se sabe (sin censar, sin muestra de salud) no pasa. */
export function pasaEstado(filtro: FiltroEstado, d: DatoEstado | undefined, salud: Salud): boolean {
    switch (filtro) {
        case "en-linea": return !salud?.apagado && salud?.reachable === true;
        // Sin motivo conocido también cuenta acá: «no contestó y no se sabe por qué» es, hasta saber más, no llegar.
        case "sin-respuesta": return !salud?.apagado && salud?.reachable === false && (claseDe(salud.motivo) ?? "conexion") === "conexion";
        /* Manda lo que dice la salud AHORA. El censo sólo se escucha si la salud todavía no dijo nada de
           este equipo: uno que hoy contesta bien no tiene la clave mal aunque el censo viejo lo diga, y
           de uno al que hoy no se llega no se sabe. */
        case "clave": return salud?.apagado ? false : salud?.reachable == null ? (d?.clave === "rechaza" || d?.clave === "bloqueado") : salud.reachable === false && claseDe(salud.motivo) === "credenciales";
        case "error": return !salud?.apagado && salud?.reachable === false && claseDe(salud.motivo) === "estado";
        case "p2p": return d?.p2p === true;
        case "avisa": return d?.avisa === true;
        case "analitica": return d?.analitica === true;
        case "sin-nvr": return d?.sinNvr === true;
        case "microsd": return d?.tarjeta === "ok";
    }
}

/** Cuántos equipos pasan cada filtro, para los números del bloque. */
export function contarEstados(ids: string[], datos: Record<string, DatoEstado>, salud: Record<string, Salud>): Record<FiltroEstado, number> {
    const out = Object.fromEntries(FILTROS_ESTADO.map((f) => [f.clave, 0])) as Record<FiltroEstado, number>;
    for (const id of ids) for (const f of FILTROS_ESTADO) if (pasaEstado(f.clave, datos[id], salud[id])) out[f.clave]++;
    return out;
}
