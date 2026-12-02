import { authenticatedRequest } from "@/lib/digest-auth";
import { FLUJOS, aplicarCambios, leerFlujo, leerOpciones, loQueNoQuedo, type Cambios, type Flujo, type FlujoId, type Opciones } from "@/lib/flujo-video";

/**
 * Los flujos de video, contra la cámara (2/12). Las reglas —qué se lee, qué se valida, qué se
 * cambia en el XML— están en lib/flujo-video; acá sólo van los pedidos a ISAPI.
 *
 * Escribir pasa por `authenticatedRequest`, que corta el pedido si el equipo es de sólo lectura
 * para este servidor (lib/solo-lectura): desde el lab no se le cambia el códec a una cámara de
 * San Nicolás por más que la pantalla lo deje apretar.
 */
export type EquipoIsapi = { ip: string; httpPort?: number | string | null; username?: string | null; password?: string | null; authType?: string | null };
export type FlujoLeido = { id: FlujoId; canal: number; rotulo: string; actual: Flujo | null; opciones: Opciones | null; error: string | null };

const equipo = (d: EquipoIsapi) => ({ ...d, authType: d.authType || "DIGEST" });
const ruta = (canal: number) => `/ISAPI/Streaming/channels/${canal}`;
const get = (d: EquipoIsapi, path: string): Promise<string> => authenticatedRequest("GET", path, equipo(d) as never, { responseType: "text", accept: "application/xml", timeout: 8000 });
const put = (d: EquipoIsapi, path: string, body: string): Promise<string> => authenticatedRequest("PUT", path, equipo(d) as never, { data: body, contentType: "application/xml", responseType: "text", timeout: 12000 });
/**
 * Las opciones del flujo. Un reintento, sólo si falló por la red: en el lab una cámara con el enlace
 * flojo dio el canal y no las opciones, y sin opciones no se puede ofrecer qué cambiar. No se
 * reintenta si lo que falló es la clave.
 */
async function opcionesDe(d: EquipoIsapi, canal: number): Promise<Opciones | null> {
    for (let i = 0; i < 2; i++) {
        try { return leerOpciones(String(await get(d, `${ruta(canal)}/capabilities`))); }
        catch (e) { if (/rechazó/.test(motivo(e))) return null; }
    }
    return null;
}
const motivo = (e: unknown) => { const m = String((e as Error)?.message || e || "").slice(0, 200); return /401|Unauthorized/i.test(m) ? "La cámara rechazó el usuario y la clave guardados." : /timeout|ECONN|EHOST|ENET|socket/i.test(m) ? "La cámara no contesta." : m || "La cámara no contestó lo esperado."; };

/**
 * Los dos flujos con lo que tienen puesto y lo que la cámara acepta.
 *
 * De a uno y no los cuatro pedidos juntos: si el primero falla porque la cámara no contesta o
 * rechaza la clave, no se le insiste con los otros tres. Una Hikvision bloquea al usuario tras
 * unos pocos ingresos fallidos, y cuatro pedidos en paralelo con una clave vieja son cuatro.
 */
export async function leerFlujosDeCamara(d: EquipoIsapi): Promise<FlujoLeido[]> {
    const out: FlujoLeido[] = [];
    let corte: string | null = null;
    for (const f of FLUJOS) {
        if (corte) { out.push({ ...f, actual: null, opciones: null, error: corte }); continue; }
        try {
            const actual = leerFlujo(String(await get(d, ruta(f.canal))));
            if (!actual) { out.push({ ...f, actual: null, opciones: null, error: "La cámara no tiene ese flujo." }); continue; }
            // Sin las opciones se puede ver igual lo que hay; sólo no se ofrece cambiar a ciegas.
            const opciones = await opcionesDe(d, f.canal);
            out.push({ ...f, actual, opciones, error: null });
        } catch (e) {
            const m = motivo(e);
            out.push({ ...f, actual: null, opciones: null, error: m });
            // La cámara entera no contesta o no acepta la clave: el otro flujo va a dar lo mismo.
            if (/no contesta|rechazó/.test(m)) corte = m;
        }
    }
    return out;
}

/**
 * Cambia un flujo: lee el XML de la cámara, le pone lo pedido, lo escribe y lo VUELVE A LEER.
 * La cámara a veces contesta que sí y deja otro valor (un bitrate que redondea, una resolución que
 * no combina con el códec): lo que cuenta es lo que quedó, y lo que no quedó se dice.
 */
export async function escribirFlujo(d: EquipoIsapi, id: FlujoId, cambios: Cambios): Promise<{ ok: boolean; errores: string[]; antes: Flujo | null; actual: Flujo | null; noQuedo: string[]; /** El pedido estaba mal (no la cámara): no se le llegó a escribir. */ invalido?: boolean }> {
    const f = FLUJOS.find((x) => x.id === id);
    if (!f) return { ok: false, errores: ["Ese flujo no existe."], antes: null, actual: null, noQuedo: [] };
    let xml: string;
    try { xml = String(await get(d, ruta(f.canal))); } catch (e) { return { ok: false, errores: [motivo(e)], antes: null, actual: null, noQuedo: [] }; }
    const antes = leerFlujo(xml);
    const opciones = await opcionesDe(d, f.canal);
    const r = aplicarCambios(xml, cambios, opciones);
    if (r.errores.length) return { ok: false, errores: r.errores, antes, actual: antes, noQuedo: [], invalido: true };
    if (r.xml === xml) return { ok: true, errores: [], antes, actual: antes, noQuedo: [] };
    try { await put(d, ruta(f.canal), r.xml); } catch (e) { return { ok: false, errores: [motivo(e)], antes, actual: antes, noQuedo: [] }; }
    const actual = await get(d, ruta(f.canal)).then((x) => leerFlujo(String(x))).catch(() => null);
    return { ok: true, errores: [], antes, actual, noQuedo: loQueNoQuedo(cambios, actual) };
}
