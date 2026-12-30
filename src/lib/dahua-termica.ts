import "server-only";
import { conexionDahua, configDahuaFresca, ponerConfigDahua, pedirDahua } from "@/lib/dahua-ivs";
import { leerDeTextos, renglones, problema, diferencias, type Termica, type CambioTermica } from "@/lib/dahua-termica-reglas";

/**
 * Leer y guardar las funciones térmicas de una cámara por su grabador (el qué y el porqué, en dahua-termica-reglas).
 * Hoy sólo por la dirección del grabador (HTTP), que es como se midió. Un grabador que sólo se alcanza por P2P
 * contesta «todavía no»: no se probó, y escribirle a ciegas a la cámara de un cliente no es una opción.
 */
export type EstadoTermica = Termica & { esTermico: boolean; canal: number };

async function conexion(deviceId: string) {
    const dh = await conexionDahua(deviceId);
    if (!dh) throw new Error("Esta cámara no es Dahua o no se sabe por qué grabador llegar a ella.");
    if (String(dh.conn.ip || "").startsWith("p2p:")) throw new Error("Este grabador sólo se alcanza por P2P: las funciones térmicas todavía se leen sólo por su dirección.");
    return dh;
}

async function leer(conn: Awaited<ReturnType<typeof conexion>>["conn"], ch: number): Promise<EstadoTermica> {
    const idx = ch - 1; const o = (p: Promise<string>) => p.catch(() => "");
    const [fuego, punto, calor, modo, caps] = await Promise.all([
        o(configDahuaFresca(conn, `FireWarning[${idx}]`)), o(configDahuaFresca(conn, `HeatImagingThermometry[${idx}]`)), o(configDahuaFresca(conn, `HeatImagingTemper[${idx}]`)),
        o(configDahuaFresca(conn, `FireWarningMode[${idx}]`)), o(pedirDahua(conn, `/cgi-bin/RadiometryManager.cgi?action=getCaps&channel=${ch}`)),
    ]);
    if (!fuego && !punto && !calor) throw new Error("El grabador no contestó las funciones térmicas de este canal.");
    // FireWarningMode sólo existe en el canal del sensor térmico: el visible de la misma cámara no lo trae.
    return { ...leerDeTextos(idx, { fuego, punto, calor, caps }), esTermico: new RegExp(`FireWarningMode\\[${idx}\\]\\.`).test(modo), canal: ch };
}

export async function leerTermica(deviceId: string): Promise<EstadoTermica> { const dh = await conexion(deviceId); return leer(dh.conn, dh.ch); }

/** Guarda sólo lo que cambia, vuelve a leer el equipo y dice qué no quedó como se pidió. */
export async function guardarTermica(deviceId: string, cambio: CambioTermica): Promise<{ estado: EstadoTermica; escritos: number; diferencias: string[] }> {
    const dh = await conexion(deviceId); const antes = await leer(dh.conn, dh.ch);
    if (!antes.esTermico) throw new Error("Este canal no es el del sensor térmico: no se le escribe nada.");
    const mal = problema(antes, cambio); if (mal) throw new Error(mal);
    const r = renglones(dh.ch - 1, antes, cambio);
    if (r.length && !(await ponerConfigDahua(dh.conn, r))) throw new Error("El grabador no aceptó el cambio.");
    const estado = r.length ? await leer(dh.conn, dh.ch) : antes;
    return { estado, escritos: r.length, diferencias: diferencias(estado, cambio) };
}
