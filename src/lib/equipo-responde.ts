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
    const host = await hostHttp(ip || "", httpPort).catch(() => String(ip || ""));
    const previo = recuerdo().get(host);
    if (previo && Date.now() - previo.al < (previo.r.ok ? RECUERDO_BIEN_MS : RECUERDO_MAL_MS)) return previo.r;
    const r = await preguntar(host, espera);
    recuerdo().set(host, { al: Date.now(), r });
    return r;
}
/** Para las pruebas, y para «Reintentar»: volver a preguntar ya. */
export function olvidarRespuesta(ip?: string) { if (!ip) recuerdo().clear(); else for (const k of [...recuerdo().keys()]) if (k.split(":")[0] === ip) recuerdo().delete(k); }
