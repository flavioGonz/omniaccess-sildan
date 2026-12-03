/**
 * El censo del parque, del lado del servidor: preguntarle a cada equipo y guardar lo que contestó
 * (3/12). Las reglas y la lectura del XML están en lib/censo-equipo.ts.
 *
 * Todo lo que hace `censarEquipo` es LEER (GET). Lo único de este archivo que escribe en un equipo
 * es `escribirNumero`, que alguien tiene que pedir aparte y que no sale hacia las redes de sólo
 * lectura (lib/solo-lectura, por `authenticatedRequest`).
 */
import { prisma } from "@/lib/prisma";
import { authenticatedRequest } from "@/lib/digest-auth";
import { hostHttp } from "@/lib/host-http";
import { frenado, limpiarRechazo } from "@/lib/equipo-rechazo";
import { respondeWeb, olvidarRespuesta } from "@/lib/equipo-responde";
import { esSoloLectura } from "@/lib/solo-lectura";
import { cabeEnElEquipo } from "@/lib/numero-equipo";
import { leerDeviceInfo, ponerNumero, reglaPrendida, seVuelveAProbar, REGLAS, type Analiticas, type EstadoClave, type Leido } from "@/lib/censo-equipo";

const FICHA = "/ISAPI/System/deviceInfo";
const TIEMPO_FICHA_MS = 6000;
const TIEMPO_REGLA_MS = 4500;
/** Los tipos a los que se les miran las analíticas: los que son una cámara. */
const ES_CAMARA = new Set(["CAMERA", "LPR_CAMERA", "LPR_INTERIOR"]);

export type FilaCenso = {
    id: string; estado: EstadoClave; vista: string; leido: Leido | null;
    /** Se devolvió lo guardado sin volver a preguntar (rechazó hace poco). */
    sinProbar?: boolean;
};

type Equipo = { id: string; ip: string; httpPort: number | null; username: string | null; password: string | null; authType: unknown; brand: unknown; deviceType: unknown };
const credencial = (d: Equipo, authType: "DIGEST" | "BASIC") => ({ ip: d.ip, httpPort: d.httpPort, username: d.username || "admin", password: d.password || "", authType }) as never;

/**
 * La ficha del equipo con la clave guardada: UN intento.
 *
 * Se entra por Digest —el primer pedido va sin clave y no cuenta como intento— y sólo si el equipo
 * pide Basic se le manda por Basic. Nunca las dos: sería gastar dos intentos para una respuesta.
 */
type Entrada = "DIGEST" | "BASIC";
async function pedirFicha(d: Equipo): Promise<{ xml: string; entrada: Entrada } | { estado: EstadoClave; detalle: string | null }> {
    const host = await hostHttp(d.ip, d.httpPort);
    const fallo = (e: unknown): { estado: EstadoClave; detalle: string | null } => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const err = e as any;
        const cuerpo = String(err?.response?.data || "");
        const freno = frenado(host);
        // «bloqueó al usuario» es el bloqueo; «le quedan N intentos antes de bloquearse» es un rechazo (lib/equipo-rechazo).
        if (/lockStatus>\s*lock\s*</i.test(cuerpo) || /bloque[óo] al usuario/i.test(freno || "")) return { estado: "bloqueado", detalle: freno };
        if (freno) return { estado: "rechaza", detalle: freno };
        const st = err?.response?.status;
        if (st === 401 || st === 403) return { estado: "rechaza", detalle: null };
        if (!err?.response) return { estado: "sin-respuesta", detalle: null };
        return { estado: "error", detalle: `contestó ${st}` };
    };
    try {
        const t = await authenticatedRequest("GET", FICHA, credencial(d, "DIGEST"), { responseType: "text", accept: "application/xml", timeout: TIEMPO_FICHA_MS });
        return { xml: String(t ?? ""), entrada: "DIGEST" };
    } catch (e) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const err = e as any;
        const pide = String(err?.response?.headers?.["www-authenticate"] || "");
        if (err?.response?.status === 401 && /^\s*basic/i.test(pide) && !/digest/i.test(pide)) {
            try {
                const t = await authenticatedRequest("GET", FICHA, credencial(d, "BASIC"), { responseType: "text", accept: "application/xml", timeout: TIEMPO_FICHA_MS });
                return { xml: String(t ?? ""), entrada: "BASIC" };
            } catch (e2) { return fallo(e2); }
        }
        return fallo(e);
    }
}

/** Las reglas que tiene prendidas. La clave ya entró: estos pedidos no gastan intentos. */
async function leerAnaliticas(d: Equipo, entrada: Entrada): Promise<Analiticas> {
    const a: Analiticas = { linea: null, zona: null, entrada: null, salida: null };
    for (const r of REGLAS) {
        try {
            const t = await authenticatedRequest("GET", r.ruta, credencial(d, entrada), { responseType: "text", accept: "application/xml", timeout: TIEMPO_REGLA_MS });
            a[r.k] = reglaPrendida(String(t ?? ""));
        } catch (e) {
            // Sin respuesta en la primera: el equipo se cayó a mitad del censo, no tiene sentido esperar las otras tres.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            if (!(e as any)?.response && r === REGLAS[0]) break;
            a[r.k] = null;   // 403 o 404: el modelo no tiene esa regla
        }
    }
    return a;
}

/**
 * Pregunta a un equipo y guarda el resultado. `forzar` vuelve a probar aunque haya rechazado hace
 * poco: es para cuando alguien acaba de corregir la clave, equipo por equipo.
 */
export async function censarEquipo(id: string, o: { forzar?: boolean } = {}): Promise<FilaCenso | null> {
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, ip: true, httpPort: true, username: true, password: true, authType: true, brand: true, deviceType: true, claveEstado: true, claveVista: true, censo: true } });
    if (!d) return null;
    const ahora = new Date();
    const guardar = async (estado: EstadoClave, leido: Leido | null, extra: Record<string, unknown> = {}): Promise<FilaCenso> => {
        await prisma.device.update({ where: { id }, data: { claveEstado: estado, claveVista: ahora, censo: (leido ?? undefined) as never, ...extra } });
        return { id, estado, vista: ahora.toISOString(), leido };
    };
    // Cuando no se pudo leer, lo que se había leído antes (la serie, el número) no se pierde: se le suma el porqué.
    const previo = (d.censo as Leido | null) ?? null;
    const soloDetalle = (detalle: string | null): Leido | null => (previo || detalle ? { ...(previo || { serie: null, nombre: null, modelo: null, firmware: null, mac: null, numeroEquipo: null, analiticas: null }), detalle } : null);

    if (String(d.brand) !== "HIKVISION" || !d.ip) return guardar("no-aplica", null);
    if (!d.password) return guardar("sin-clave", null);
    if (!o.forzar && !seVuelveAProbar(d.claveEstado, d.claveVista, ahora.getTime())) {
        return { id, estado: d.claveEstado as EstadoClave, vista: d.claveVista!.toISOString(), leido: (d.censo as Leido | null) ?? null, sinProbar: true };
    }
    if (o.forzar) {
        // Lo pidió una persona, que acaba de corregir algo: se suelta el freno que este servidor le
        // tenía puesto al equipo por rechazar (lib/equipo-rechazo) y lo que recordaba de su red.
        limpiarRechazo(await hostHttp(d.ip, d.httpPort)); olvidarRespuesta(d.ip);
    }
    // Sin clave: si no contesta, no hay nada que probar.
    const r = await respondeWeb(d.ip, d.httpPort);
    if (!r.ok) return guardar("sin-respuesta", soloDetalle(r.motivo));

    const ficha = await pedirFicha(d);
    if ("estado" in ficha) return guardar(ficha.estado, soloDetalle(ficha.detalle));

    const base = leerDeviceInfo(ficha.xml);
    if (!base.serie && !base.modelo) return guardar("error", soloDetalle("contestó, pero no con la ficha de un equipo Hikvision"));
    const analiticas = ES_CAMARA.has(String(d.deviceType)) ? await leerAnaliticas(d, ficha.entrada) : null;
    // Lo que el equipo dice de sí mismo queda en su ficha, como hace «Comprobar»: sólo lo que vino.
    // También con qué forma de ingreso entró: es la que van a usar la salud y las demás consultas.
    return guardar("ok", { ...base, analiticas }, {
        comprobadoAt: ahora, authType: ficha.entrada,
        ...(base.modelo ? { deviceModel: base.modelo.slice(0, 120) } : {}),
        ...(base.firmware ? { firmware: base.firmware.slice(0, 120) } : {}),
        ...(base.mac ? { mac: base.mac.slice(0, 120) } : {}),
    });
}

/** Varios equipos, de a `de` a la vez. Cada uno contra un equipo distinto: ninguno recibe más de un intento. */
export async function censarVarios(ids: string[], o: { forzar?: boolean; de?: number } = {}): Promise<FilaCenso[]> {
    const cola = [...new Set(ids)], out: FilaCenso[] = [];
    await Promise.all(Array.from({ length: Math.min(o.de || 4, cola.length) }, async () => {
        for (let id = cola.shift(); id; id = cola.shift()) {
            const f = await censarEquipo(id, { forzar: o.forzar }).catch(() => null);
            if (f) out.push(f);
        }
    }));
    return out;
}

export type EscrituraNumero = { id: string; ok: boolean; numero: number | null; error?: string };

/**
 * Escribe el número de inventario como «N.º de dispositivo» del equipo (Hikvision).
 *
 * Lee la ficha, cambia SÓLO esa etiqueta, la manda de vuelta y vuelve a leer para confirmar que
 * quedó. Es lo único del censo que cambia algo en un equipo: se pide aparte y queda en Auditoría.
 */
export async function escribirNumero(id: string): Promise<EscrituraNumero> {
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, numero: true, ip: true, httpPort: true, username: true, password: true, authType: true, brand: true, deviceType: true, claveEstado: true, censo: true } });
    if (!d) return { id, ok: false, numero: null, error: "El equipo no existe." };
    const n = d.numero;
    if (String(d.brand) !== "HIKVISION") return { id, ok: false, numero: n, error: "Sólo se escribe en equipos Hikvision." };
    if (!cabeEnElEquipo(n)) return { id, ok: false, numero: n, error: n == null ? "El equipo todavía no tiene número de inventario." : `El equipo sólo guarda números de 1 a 255, y éste es el ${n}.` };
    if (esSoloLectura(d.ip)) return { id, ok: false, numero: n, error: "Es un equipo de sólo lectura para este servidor: desde acá no se le cambia nada." };
    // Sólo a los que ya aceptaron la clave en el censo: escribir no es el momento de descubrir que no entra.
    if (d.claveEstado !== "ok") return { id, ok: false, numero: n, error: "Primero tiene que aceptar la clave en el censo." };
    try {
        const cred = credencial(d, String(d.authType) === "BASIC" ? "BASIC" : "DIGEST");
        const xml = String(await authenticatedRequest("GET", FICHA, cred, { responseType: "text", accept: "application/xml", timeout: TIEMPO_FICHA_MS }) ?? "");
        const nuevo = ponerNumero(xml, n);
        if (!nuevo) return { id, ok: false, numero: n, error: "La ficha del equipo no trae el número de dispositivo." };
        if (leerDeviceInfo(xml).numeroEquipo !== n) {
            await authenticatedRequest("PUT", FICHA, cred, { data: nuevo, contentType: "application/xml", accept: "application/xml", responseType: "text", timeout: TIEMPO_FICHA_MS });
        }
        const despues = leerDeviceInfo(String(await authenticatedRequest("GET", FICHA, cred, { responseType: "text", accept: "application/xml", timeout: TIEMPO_FICHA_MS }) ?? ""));
        const censo = { ...((d.censo as Leido | null) || { serie: null, nombre: null, modelo: null, firmware: null, mac: null, analiticas: null }), numeroEquipo: despues.numeroEquipo };
        await prisma.device.update({ where: { id }, data: { censo: censo as never } });
        if (despues.numeroEquipo !== n) return { id, ok: false, numero: n, error: `El equipo aceptó el pedido pero quedó con el ${despues.numeroEquipo ?? "?"}.` };
        return { id, ok: true, numero: n };
    } catch (e) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const err = e as any;
        return { id, ok: false, numero: n, error: err?.response?.status ? `El equipo contestó ${err.response.status}.` : String(err?.message || "No contestó.").slice(0, 160) };
    }
}
