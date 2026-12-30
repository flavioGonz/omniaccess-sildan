import http from "http";
import { hostHttp } from "@/lib/host-http";

/**
 * ¿La web del equipo contesta? Una pregunta corta antes de las largas (2/12).
 *
 * Nico: «al cargar el calibrador demora mucho», con dos 502 en la consola. La cámara era «MATRICULA
 * SALIDA»: aceptaba la conexión al puerto 80 y no contestaba nada (la web colgada; el video y el
 * puerto 8000 seguían andando). Medido: Imagen esperaba 6 s sus once lecturas y devolvía todo vacío
 * como si hubiera leído; después la región ANPR esperaba 7 s más, y Video otros 8. Más de veinte
 * segundos de «leyendo…» para terminar sin nada y sin decir por qué.
 *
 * Acá se pregunta una sola cosa, sin usuario ni clave, y se espera poco. Una Hikvision sana contesta
 * `401` al instante —eso ya es contestar—; una colgada no contesta nunca.
 *
 * Cuánto se espera, medido el 2/12 contra las 53 cámaras del lab: 52 contestaron, mediana 15 ms, y
 * las tres más lentas 224, 361 y 1.332 ms. La de 1,3 s es una de las del enlace que pierde
 * paquetes: un segundo de más es un intento de conexión repetido. Con 2,5 s (lo primero que se
 * probó) un segundo intento repetido —que llega a los 3 s— la daría por muerta estando viva. Por
 * eso 4 s: cubre dos repeticiones y sigue siendo la quinta parte de lo que se esperaba antes.
 *
 * Sin clave a propósito: no cuenta como un ingreso fallido, así que preguntar no puede bloquear al
 * usuario de la cámara.
 *
 * El resultado se recuerda unos segundos por equipo: el calibrador hace varias lecturas al abrir
 * (imagen, región, video) y no tiene sentido que cada una espere lo suyo para enterarse de lo mismo.
 */
export const ESPERA_MS = 4000;
/** Cuánto se recuerda que no contestó (corto: apenas la reinician tiene que volver a andar) y que sí. */
const RECUERDO_MAL_MS = 15_000, RECUERDO_BIEN_MS = 10_000;

export type Responde = { ok: true } | { ok: false; motivo: string; /** Aceptó la conexión y no contestó: la web colgada, no la red. */ colgada: boolean };
const g = globalThis as unknown as { __equipoResponde?: Map<string, { al: number; r: Responde }> };
const recuerdo = () => (g.__equipoResponde ||= new Map());

export const MOTIVO_COLGADA = "La cámara acepta la conexión pero su web no contesta (está colgada). El video puede seguir andando; se arregla reiniciándola.";
export const MOTIVO_SIN_RED = "La cámara no contesta: no se llega a su web. Revisar que esté prendida y en red.";

function preguntar(host: string, espera: number): Promise<Responde> {
    return new Promise((listo) => {
        const [hostname, puerto] = host.split(":");
        let conecto = false, hecho = false;
        const fin = (r: Responde) => { if (hecho) return; hecho = true; clearTimeout(reloj); req.destroy(); listo(r); };
        const req = http.request({ hostname, port: Number(puerto) || 80, path: "/ISAPI/System/deviceInfo", method: "GET", headers: { Accept: "application/xml" } }, (res) => { res.resume(); fin({ ok: true }); });
        req.on("socket", (s) => s.once("connect", () => { conecto = true; }));
        req.on("error", () => fin({ ok: false, motivo: conecto ? MOTIVO_COLGADA : MOTIVO_SIN_RED, colgada: conecto }));
        const reloj = setTimeout(() => fin({ ok: false, motivo: conecto ? MOTIVO_COLGADA : MOTIVO_SIN_RED, colgada: conecto }), espera);
        req.end();
    });
}

/** Si la web del equipo contesta. No tira. `espera` sólo lo cambian las pruebas. */
export async function respondeWeb(ip: string, httpPort?: number | string | null, espera = ESPERA_MS): Promise<Responde> {
    return respondeHost(await hostHttp(ip || "", httpPort).catch(() => String(ip || "")), espera);
}
/** Lo mismo, con el `host:puerto` ya resuelto (lo usa digest-auth, que ya lo tiene). */
export async function respondeHost(host: string, espera = ESPERA_MS): Promise<Responde> {
    const previo = recuerdo().get(host);
    if (previo && Date.now() - previo.al < (previo.r.ok ? RECUERDO_BIEN_MS : RECUERDO_MAL_MS)) return previo.r;
    const r = await preguntar(host, espera);
    recuerdo().set(host, { al: Date.now(), r });
    return r;
}
/**
 * Lo mismo, diciendo cuánto tardó (el barrido lo guarda como latencia, lib/barrido-parque). `ms` es
 * null cuando no contestó, y también cuando la respuesta salió del recuerdo: ese tiempo no es del equipo.
 */
export async function respondeWebMedido(ip: string, httpPort?: number | string | null): Promise<{ r: Responde; ms: number | null }> {
    const host = await hostHttp(ip || "", httpPort).catch(() => String(ip || ""));
    const previo = recuerdo().get(host);
    const recordada = !!previo && Date.now() - previo.al < (previo.r.ok ? RECUERDO_BIEN_MS : RECUERDO_MAL_MS);
    const t0 = Date.now();
    const r = await respondeHost(host);
    return { r, ms: r.ok && !recordada ? Date.now() - t0 : null };
}
/** Para las pruebas, y para «Reintentar»: volver a preguntar ya. */
export function olvidarRespuesta(ip?: string) { if (!ip) recuerdo().clear(); else for (const k of [...recuerdo().keys()]) if (k.split(":")[0] === ip) recuerdo().delete(k); }

// ── Un equipo que viene sin contestar no vuelve a hacer esperar a nadie el tiempo entero ──────────
/*
 * 3/12, Nico: «resolvé las cámaras que no contestan y frenan a OmniAccess».
 *
 * La pregunta corta de arriba se hacía en tres rutas del calibrador. Pero a una cámara colgada le
 * habla todo el sistema: la sincronización de la lectora la esperaba 20 s cada pocos minutos (estaba
 * en el registro: «timeout of 20000ms exceeded»), la salud, las lecturas de configuración… Cada uno
 * con su propia espera, y cada uno ocupando un pedido del servidor mientras tanto.
 *
 * Ahora lo sabe el lugar por donde pasan todos los pedidos a un equipo (digest-auth):
 *  · Un pedido que falla por la red (sin respuesta, conexión rechazada) deja al equipo «en duda».
 *  · Mientras está en duda, antes de cada pedido se le hace la pregunta corta (4 s, y recordada 15 s):
 *    si no contesta, el pedido falla ahí, con el motivo; si contesta, sale de la duda y se sigue.
 *  · A un equipo sano no se le pregunta nada: cero pedidos de más.
 * La duda dura diez minutos desde el último fallo: después se lo vuelve a tratar como a cualquiera
 * (y si sigue mal, el primer pedido lo vuelve a poner en duda).
 */
export const DUDA_MS = 10 * 60_000;
const gd = globalThis as unknown as { __equiposEnDuda?: Map<string, number> };
const enDuda = () => (gd.__equiposEnDuda ||= new Map());

/** ¿El error es que el equipo no contestó (y no que contestó otra cosa)? */
export function esSinRespuesta(e: unknown): boolean {
    const x = e as { response?: unknown; code?: string; message?: string } | null;
    if (!x || x.response) return false;
    return /^(ECONNABORTED|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ECONNRESET|EPIPE|ERR_SOCKET_CONNECTION_TIMEOUT)$/.test(String(x.code || "")) || /timeout of \d+ms|socket hang up/i.test(String(x.message || ""));
}
export function anotarSinRespuesta(host: string) { enDuda().set(host, Date.now() + DUDA_MS); }
/** El motivo si el equipo está en duda y sigue sin contestar; null si se le puede hablar. No tira. */
export async function sigueSinContestar(host: string, espera = ESPERA_MS): Promise<string | null> {
    const hasta = enDuda().get(host);
    if (!hasta) return null;
    if (Date.now() > hasta) { enDuda().delete(host); return null; }
    const r = await respondeHost(host, espera);
    if (r.ok) { enDuda().delete(host); return null; }
    return r.motivo;
}
/** Para las pruebas. */
export function olvidarDudas() { enDuda().clear(); }
