/**
 * La web de un equipo, dentro de OmniAccess: el intermediario (30/11). Las reglas y el porqué están en
 * lib/web-equipo-reglas.ts.
 *
 * Trae del equipo lo que pide el navegador y lo devuelve. Tres cosas las hace él:
 *   · el ingreso: reemplaza el resumen de la clave por el calculado con la clave guardada del equipo
 *     (la clave no sale nunca del servidor);
 *   · la página de entrada: le suma el guion que completa el formulario de ingreso;
 *   · los equipos de sólo lectura (lib/solo-lectura): deja mirar e ingresar, no cambiar.
 *
 * CUIDADO CON LOS INTENTOS FALLIDOS. Estos equipos bloquean la dirección de quien se equivoca de
 * clave varias veces, y la dirección de OmniAccess es la misma con la que les lee las matrículas y la
 * salud. Si el equipo rechaza un ingreso, no se vuelve a intentar por un rato (`PAUSA_MS`): un
 * segundo intento lo tiene que decidir una persona, después de corregir la clave en la ficha.
 *
 * Sin dependencias de Next: lo usa la ruta /api/equipo-web y se puede probar suelto.
 */
import http from "node:http";
import zlib from "node:zlib";
import { esSoloLectura } from "@/lib/solo-lectura";
import {
    ES_DESAFIO, ES_ENTRADA, ES_INGRESO, claveDeSesion, conGuion, conUsuarioDelEquipo, encabezadosDeIda, encabezadosDeVuelta, guionDeIngreso,
    ingresoAceptado, leerDesafio, reescribirIngreso, sesionDelIngreso, soloMira, type DesafioDeSesion,
} from "@/lib/web-equipo-reglas";

export type EquipoWeb = { id: string; name: string; ip: string; httpPort?: number | null; username?: string | null; password?: string | null };
export type PedidoWeb = { metodo: string; /** Camino y consulta, como los pidió el navegador. */ ruta: string; encabezados: Record<string, string | undefined>; cuerpo: Buffer | null };
export type RespuestaWeb = { status: number; encabezados: [string, string][]; cuerpo: Buffer | NodeJS.ReadableStream; /** Si este pedido era el ingreso que completa OmniAccess: qué contestó el equipo. */ ingreso?: "aceptado" | "rechazado" };

/** Cuánto vale un desafío sin usar, y cuánto se espera después de un ingreso rechazado. */
const DESAFIO_MS = 2 * 60_000, PAUSA_MS = 15 * 60_000, ESPERA_MS = 20_000;
/** Cuánto se espera la raíz del equipo al abrir su web: es la pregunta «¿hay alguien en ese puerto?», y la persona está mirando el intro. */
const SONDEO_MS = 9_000;

type Memoria = { desafios: Map<string, DesafioDeSesion & { al: number }>; pausas: Map<string, { hasta: number; motivo: string }> };
const g = globalThis as unknown as { __webEquipo?: Memoria };
const memoria = (): Memoria => (g.__webEquipo ||= { desafios: new Map(), pausas: new Map() });

/** Si el ingreso a ese equipo está en pausa por un rechazo: hasta cuándo y por qué. */
export function pausaDeIngreso(equipoId: string): { hasta: number; motivo: string } | null {
    const p = memoria().pausas.get(equipoId);
    if (!p) return null;
    if (p.hasta <= Date.now()) { memoria().pausas.delete(equipoId); return null; }
    return p;
}
/** Levantar la pausa: lo hace una persona, después de corregir la clave del equipo. */
export function levantarPausa(equipoId: string) { memoria().pausas.delete(equipoId); }

const xmlDeError = (status: number, texto: string) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><ResponseStatus><statusCode>4</statusCode><statusString>${texto}</statusString><subStatusCode>omniaccess</subStatusCode><httpStatus>${status}</httpStatus></ResponseStatus>`);
const cortar = (status: number, texto: string): RespuestaWeb => ({ status, encabezados: [["content-type", "application/xml; charset=utf-8"], ["cache-control", "no-store"]], cuerpo: xmlDeError(status, texto) });

function pedir(equipo: EquipoWeb, metodo: string, ruta: string, encabezados: Record<string, string>, cuerpo: Buffer | null, espera = ESPERA_MS): Promise<http.IncomingMessage> {
    return new Promise((resolver, rechazar) => {
        const h: Record<string, string | number> = { ...encabezados };
        if (cuerpo) h["content-length"] = cuerpo.length;
        const r = http.request({ host: equipo.ip, port: equipo.httpPort || 80, method: metodo, path: ruta, headers: h, timeout: espera }, resolver);
        r.on("error", rechazar);
        r.on("timeout", () => r.destroy(new Error("el equipo no contestó a tiempo")));
        if (cuerpo) r.write(cuerpo);
        r.end();
    });
}

function entero(r: http.IncomingMessage, tope = 8_000_000): Promise<Buffer> {
    return new Promise((resolver, rechazar) => {
        const partes: Buffer[] = []; let n = 0;
        r.on("data", (c: Buffer) => { n += c.length; if (n > tope) { r.destroy(); rechazar(new Error("la respuesta del equipo es demasiado grande")); return; } partes.push(c); });
        r.on("end", () => resolver(Buffer.concat(partes)));
        r.on("error", rechazar);
    });
}

/** El texto de una respuesta ya leída entera, descomprimida si vino comprimida. */
function texto(r: http.IncomingMessage, cuerpo: Buffer): string {
    try { return (r.headers["content-encoding"] === "gzip" ? zlib.gunzipSync(cuerpo) : cuerpo).toString("utf8"); } catch { return ""; }
}

/**
 * Por qué rechazó, con lo que el propio equipo cuenta en la respuesta: si bloqueó al usuario y por
 * cuánto, o cuántos intentos le quedan antes de bloquearlo.
 */
export function motivoDelRechazo(status: number, xml: string): string {
    const n = (e: string) => { const m = xml.match(new RegExp(`<${e}>\\s*(\\d+)\\s*</${e}>`, "i")); return m ? Number(m[1]) : null; };
    if (/<lockStatus>\s*lock\s*<\/lockStatus>/i.test(xml)) { const s = n("unlockTime"); return `el equipo tiene bloqueado al usuario${s ? ` por ${Math.ceil(s / 60)} min` : ""}`; }
    const quedan = n("retryLoginTime");
    return `no aceptó el usuario y la clave guardados${quedan != null ? `; ${quedan === 1 ? "le queda 1 intento" : `le quedan ${quedan} intentos`} antes de bloquear al usuario` : ""}${status !== 401 && status !== 200 ? ` (respondió ${status})` : ""}`;
}

const sinLargo = (h: [string, string][]) => h.filter(([k]) => !["content-length", "content-encoding"].includes(k.toLowerCase()));

/**
 * Un pedido del navegador a la web del equipo. No tira por lo que conteste el equipo: un error de
 * red vuelve como 502 con un texto que se entiende.
 */
export async function pedirAlEquipo(equipo: EquipoWeb, p: PedidoWeb, opc: { /** Ingreso a mano: no se toca el ingreso ni la página; la clave la escribe la persona en la web del equipo. */ manual?: boolean } = {}): Promise<RespuestaWeb> {
    const metodo = p.metodo.toUpperCase();
    const usuario = equipo.username || "admin";
    const origen = `http://${equipo.ip}${equipo.httpPort && equipo.httpPort !== 80 ? `:${equipo.httpPort}` : ""}`;
    let ruta = p.ruta, cuerpo = p.cuerpo && p.cuerpo.length ? p.cuerpo : null;

    // Un equipo de sólo lectura: se lo puede mirar, y entrar y salir de su web. Cambiarlo, no.
    if (esSoloLectura(equipo.ip) && !soloMira(metodo, ruta)) return cortar(403, "Este equipo es de solo lectura para este servidor: su web se puede mirar, no cambiar.");

    const referente = (() => { try { const u = new URL(String(p.encabezados.referer || "")); return u.pathname + u.search; } catch { return null; } })();
    const ida = encabezadosDeIda(p.encabezados, origen, referente);
    const m = memoria();

    // Paso 1 del ingreso: con el usuario del equipo, y se recuerda el desafío.
    const esDesafio = !opc.manual && metodo === "GET" && ES_DESAFIO.test(ruta);
    if (esDesafio) ruta = conUsuarioDelEquipo(ruta, usuario);

    // Paso 2: el resumen de la clave lo pone el servidor.
    const esIngreso = !opc.manual && metodo === "POST" && ES_INGRESO.test(ruta) && !ES_DESAFIO.test(ruta);
    if (esIngreso) {
        const pausa = pausaDeIngreso(equipo.id);
        if (pausa) return cortar(423, `El equipo rechazó el ingreso hace poco (${pausa.motivo}). No se vuelve a intentar hasta dentro de ${Math.ceil((pausa.hasta - Date.now()) / 60_000)} min, para no bloquear a OmniAccess en el equipo. Revisá los datos de acceso.`);
        if (!equipo.password) return cortar(409, "El equipo no tiene clave guardada: OmniAccess no puede ingresar por vos.");
        const xml = cuerpo ? cuerpo.toString("utf8") : "";
        const sesion = sesionDelIngreso(xml);
        const d = sesion ? m.desafios.get(`${equipo.id}|${sesion}`) : null;
        if (sesion) m.desafios.delete(`${equipo.id}|${sesion}`);
        // Sin el desafío de ESTE ingreso no se manda nada: un resumen armado a ciegas es un intento fallido seguro.
        if (!d || Date.now() - d.al > DESAFIO_MS) return cortar(409, "El ingreso venció o no pasó por OmniAccess. Recargá la web del equipo.");
        const nuevo = reescribirIngreso(xml, usuario, claveDeSesion(equipo.password, usuario, d));
        if (!nuevo) return cortar(400, "El ingreso no tiene la forma esperada: no se envió al equipo.");
        cuerpo = Buffer.from(nuevo, "utf8");
    }

    let r: http.IncomingMessage;
    try { r = await pedir(equipo, metodo, ruta, ida, cuerpo); }
    catch (e) { return cortar(502, `No se pudo hablar con el equipo: ${porQueNoSeLlega(e)}.`); }
    const vuelta = encabezadosDeVuelta(r.headers);
    const status = r.statusCode || 502;

    try {
        if (esDesafio) {
            const b = await entero(r, 200_000);
            const d = leerDesafio(texto(r, b));
            if (d) {
                if (m.desafios.size > 500) for (const [k, v] of m.desafios) if (Date.now() - v.al > DESAFIO_MS) m.desafios.delete(k);
                m.desafios.set(`${equipo.id}|${d.sessionID}`, { ...d, al: Date.now() });
            }
            return { status, encabezados: vuelta, cuerpo: b };
        }
        if (esIngreso) {
            const b = await entero(r, 200_000);
            const xml = texto(r, b), bien = ingresoAceptado(status, xml);
            if (!bien) m.pausas.set(equipo.id, { hasta: Date.now() + PAUSA_MS, motivo: motivoDelRechazo(status, xml) });
            // Sin cuerpos ni claves: sólo qué equipo y qué contestó. Es lo que hay para mirar cuando «no entra».
            console.log(`[web-equipo] ingreso a «${equipo.name}»: ${bien ? "aceptado" : `RECHAZADO (${motivoDelRechazo(status, xml)})`}`);
            return { status, encabezados: vuelta, cuerpo: b, ingreso: bien ? "aceptado" : "rechazado" };
        }
        // La página de entrada: con el guion que completa el ingreso.
        if (!opc.manual && metodo === "GET" && status === 200 && ES_ENTRADA.test(p.ruta) && /text\/html/i.test(String(r.headers["content-type"] || ""))) {
            const b = await entero(r);
            const html = conGuion(texto(r, b), guionDeIngreso(usuario));
            return { status, encabezados: [...sinLargo(vuelta), ["cache-control", "no-store"]], cuerpo: Buffer.from(html, "utf8") };
        }
    } catch (e) { return cortar(502, `El equipo cortó la respuesta: ${(e as Error)?.message || ""}.`); }
    // Todo lo demás pasa tal cual, sin leerlo entero (los guiones pesan megas y vienen comprimidos).
    return { status, encabezados: vuelta, cuerpo: r };
}

/** A qué página entra la web del equipo: la que su propia raíz indica (cambia con la generación de la interfaz). */
export async function entradaDeLaWeb(equipo: EquipoWeb): Promise<string> { return (await entradaOFalla(equipo)).entrada; }

/** Por qué no se llegó al equipo, dicho para alguien que tiene que decidir si el puerto está mal. */
export function porQueNoSeLlega(e: unknown): string {
    const c = String((e as { code?: string })?.code || ""), m = String((e as Error)?.message || "");
    if (c === "ECONNREFUSED") return "nadie atiende en ese puerto";
    if (c === "EHOSTUNREACH" || c === "ENETUNREACH" || c === "EHOSTDOWN") return "no se llega a esa dirección desde este servidor";
    if (c === "ETIMEDOUT" || /no contestó a tiempo/.test(m)) return "no contestó a tiempo";
    if (c === "ECONNRESET" || /socket hang up/i.test(m)) return "cortó la conexión: en ese puerto puede haber otra cosa que no es su web";
    if (c === "ENOTFOUND" || c === "EAI_AGAIN") return "esa dirección no se resuelve";
    return m || c || "sin respuesta";
}

/**
 * Lo mismo, y además si el equipo contestó. Desde que el puerto se elige (30/11), «no hay nadie en
 * ese puerto» es lo primero que hay que poder decir: `falla` es ese porqué, o null si contestó.
 */
export async function entradaOFalla(equipo: EquipoWeb): Promise<{ entrada: string; falla: string | null }> {
    const DE_SIEMPRE = "/doc/page/login.asp";
    let r: http.IncomingMessage;
    try { r = await pedir(equipo, "GET", "/", { "accept-encoding": "gzip", "user-agent": "Mozilla/5.0" }, null, SONDEO_MS); }
    catch (e) { return { entrada: DE_SIEMPRE, falla: porQueNoSeLlega(e) }; }
    try {
        const cabecera = String(r.headers.location || "");
        const html = texto(r, await entero(r, 300_000));
        const destino = cabecera || (html.match(/(?:location\.href|window\.location(?:\.href)?)\s*=\s*["']([^"'?]+)/) || [])[1] || "";
        const camino = destino.replace(/^https?:\/\/[^/]+/i, "").replace(/^\.\//, "/");
        if (camino.startsWith("/doc/")) return { entrada: camino, falla: null };
    } catch { /* contestó, pero la raíz no se pudo leer: se prueba con la entrada de siempre */ }
    return { entrada: DE_SIEMPRE, falla: null };
}
