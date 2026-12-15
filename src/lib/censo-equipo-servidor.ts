/**
 * El censo del parque, del lado del servidor: preguntarle a cada equipo y guardar lo que contestó
 * (3/12). Las reglas y la lectura del XML están en lib/censo-equipo.ts.
 *
 * Todo lo que hace `censarEquipo` es LEER (GET). Lo único de este archivo que escribe en un equipo
 * es `escribirNumero`, que alguien tiene que pedir aparte y que no sale hacia las redes de sólo
 * lectura (lib/solo-lectura, por `authenticatedRequest`).
 */
import axios from "axios";
import { prisma } from "@/lib/prisma";
import { authenticatedRequest, buildDigestHeader, parseWWWAuthenticate, getBasicAuthHeader, httpsAgent } from "@/lib/digest-auth";
import { hostHttp } from "@/lib/host-http";
import { frenado, limpiarRechazo, leerUserCheck } from "@/lib/equipo-rechazo";
import { respondeWeb, olvidarRespuesta } from "@/lib/equipo-responde";
import { esSoloLectura } from "@/lib/solo-lectura";
import { cabeEnElEquipo } from "@/lib/numero-equipo";
import { leerDeviceInfo, leerP2p, leerTarjeta, ponerNumero, reglaPrendida, seVuelveAProbar, clavesAProbar, seguirProbando, REGLAS, RUTA_ALMACENAMIENTO, RUTA_P2P, type Analiticas, type EstadoClave, type IntentoClave, type Leido } from "@/lib/censo-equipo";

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
 * La nube del fabricante y la tarjeta (15/12, para el filtro «Estado» de Dispositivos). Con la clave
 * ya aceptada: no gastan intentos. Lo que el modelo no contesta (403, 404) queda en null: no se sabe.
 */
async function leerExtras(d: Equipo, entrada: Entrada): Promise<Pick<Leido, "p2p" | "tarjeta">> {
    const pedir = async (ruta: string): Promise<string | null> => {
        try { return String((await authenticatedRequest("GET", ruta, credencial(d, entrada), { responseType: "text", accept: "application/xml", timeout: TIEMPO_REGLA_MS })) ?? ""); }
        catch { return null; }
    };
    const nube = await pedir(RUTA_P2P);
    // La tarjeta sólo en las cámaras: los discos de un grabador ya los mira la salud de equipos.
    const discos = ES_CAMARA.has(String(d.deviceType)) ? await pedir(RUTA_ALMACENAMIENTO) : null;
    return { p2p: nube == null ? null : leerP2p(nube), tarjeta: discos == null ? null : leerTarjeta(discos) };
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
    return guardar("ok", { ...base, analiticas, ...(await leerExtras(d, ficha.entrada)) }, {
        comprobadoAt: ahora, authType: ficha.entrada,
        ...(base.modelo ? { deviceModel: base.modelo.slice(0, 120) } : {}),
        ...(base.firmware ? { firmware: base.firmware.slice(0, 120) } : {}),
        ...(base.mac ? { mac: base.mac.slice(0, 120) } : {}),
    });
}

/* ───────────────────────── Probar varias claves conocidas ─────────────────────────
 *
 * Para un equipo que rechaza la clave guardada: probar, una por una y mirando el contador de
 * intentos de la cámara, las claves que IES ya usa en el resto del parque (más las que cargue quien
 * administra), y si alguna entra, dejarla guardada en la ficha. La política que evita el bloqueo
 * está en lib/censo-equipo (seguirProbando, MARGEN_INTENTOS). Acá sólo se habla con el equipo.
 */

/**
 * Las claves que ya se usan en el parque, para probar en los que rechazan. Son las de los equipos
 * Hikvision que SÍ aceptan su clave (las confirmadas), ordenadas de la más repetida a la menos: la
 * más común es la más probable. Nunca salen de acá: la pantalla ve el total, no las claves.
 */
export async function clavesDelParque(): Promise<string[]> {
    const ds = await prisma.device.findMany({ where: { brand: "HIKVISION", NOT: { password: null } }, select: { password: true, claveEstado: true } });
    const peso = new Map<string, number>();
    for (const d of ds) {
        const c = d.password; if (!c) continue;
        // La de un equipo que acepta su clave cuenta como confirmada (peso alto); la de uno que no se
        // probó, como posible (peso bajo). La de uno que rechaza no se cuenta: ya se sabe que falla en él.
        const p = d.claveEstado === "ok" ? 1000 : d.claveEstado === "rechaza" || d.claveEstado === "bloqueado" ? 0 : 1;
        if (p) peso.set(c, (peso.get(c) || 0) + p);
    }
    return [...peso.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

const FICHA_URL = (host: string) => `http://${host}${FICHA}`;

/** Un intento con UNA clave: un GET sin credenciales para el desafío (no cuenta) y otro con la clave. */
async function unIntento(host: string, username: string, password: string): Promise<IntentoClave & { xml?: string; entrada?: Entrada }> {
    const comun = { httpsAgent, timeout: TIEMPO_FICHA_MS, responseType: "text" as const, headers: { Accept: "application/xml" }, validateStatus: () => true };
    let reto;
    try { reto = await axios.get(FICHA_URL(host), comun); }
    catch { return { ok: false, quedan: null, bloqueado: false, sinRed: true }; }
    if (reto.status >= 200 && reto.status < 300) return { ok: true, xml: String(reto.data ?? ""), entrada: "DIGEST" };
    const www = String(reto.headers?.["www-authenticate"] || "");
    let headers: Record<string, string>, entrada: Entrada;
    if (/digest/i.test(www)) {
        const challenge = parseWWWAuthenticate(www);
        if (!challenge) return { ok: false, quedan: null, bloqueado: false };
        headers = { Accept: "application/xml", Authorization: buildDigestHeader("GET", FICHA, username, password, challenge) };
        entrada = "DIGEST";
    } else if (/basic/i.test(www)) {
        headers = { Accept: "application/xml", ...getBasicAuthHeader(username, password) };
        entrada = "BASIC";
    } else return { ok: false, quedan: null, bloqueado: false };
    let res;
    try { res = await axios.get(FICHA_URL(host), { ...comun, headers }); }
    catch { return { ok: false, quedan: null, bloqueado: false, sinRed: true }; }
    if (res.status >= 200 && res.status < 300) return { ok: true, xml: String(res.data ?? ""), entrada };
    const aviso = leerUserCheck(String(res.data || ""));
    return { ok: false, quedan: aviso?.quedan ?? null, bloqueado: !!aviso?.bloqueado };
}

export type PruebaClaves = FilaCenso & { claveRecuperada?: boolean; probadas?: number };

/**
 * Prueba en UN equipo las claves candidatas, en orden, parando antes de arriesgar un bloqueo. Si
 * una entra, la guarda en la ficha (la base la cifra sola) y lo deja en «ok». Devuelve cómo quedó.
 */
export async function probarClaves(id: string, candidatas: string[]): Promise<PruebaClaves | null> {
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, ip: true, httpPort: true, username: true, password: true, brand: true, deviceType: true, censo: true } });
    if (!d) return null;
    const ahora = new Date();
    const previo = (d.censo as Leido | null) ?? null;
    const guardar = async (estado: EstadoClave, extra: Record<string, unknown>, detalle: string | null): Promise<PruebaClaves> => {
        const censo = previo || detalle ? { ...(previo || { serie: null, nombre: null, modelo: null, firmware: null, mac: null, numeroEquipo: null, analiticas: null }), detalle } : null;
        await prisma.device.update({ where: { id }, data: { claveEstado: estado, claveVista: ahora, censo: (censo ?? undefined) as never, ...extra } });
        return { id, estado, vista: ahora.toISOString(), leido: censo };
    };
    if (String(d.brand) !== "HIKVISION" || !d.ip) return guardar("no-aplica", {}, null);

    const claves = clavesAProbar(candidatas, d.password);
    if (!claves.length) return { id, estado: (await prisma.device.findUnique({ where: { id }, select: { claveEstado: true } }))?.claveEstado as EstadoClave ?? "rechaza", vista: ahora.toISOString(), leido: previo, probadas: 0 };

    // El freno de este servidor es nuestro; acá lo manejamos con el contador del equipo, así que se suelta.
    const host = await hostHttp(d.ip, d.httpPort);
    limpiarRechazo(host); olvidarRespuesta(d.ip);
    const r = await respondeWeb(d.ip, d.httpPort);
    if (!r.ok) return guardar("sin-respuesta", {}, r.motivo);

    const usuario = d.username || "admin";
    let probadas = 0, ultimo: IntentoClave = { ok: false, quedan: null, bloqueado: false };
    for (const clave of claves) {
        const res = await unIntento(host, usuario, clave);
        if (res.ok) {
            // Entró: se guarda esta clave en la ficha y se lee lo que haga falta, ya con la clave buena.
            const base = leerDeviceInfo(res.xml || "");
            const analiticas = ES_CAMARA.has(String(d.deviceType)) ? await leerAnaliticas({ ...d, password: clave, authType: res.entrada } as Equipo, res.entrada || "DIGEST") : null;
            const censo: Leido = { ...base, analiticas, ...(await leerExtras({ ...d, password: clave, authType: res.entrada } as Equipo, res.entrada || "DIGEST")) };
            await prisma.device.update({ where: { id }, data: {
                password: clave, authType: res.entrada || "DIGEST", claveEstado: "ok", claveVista: ahora, comprobadoAt: ahora, censo: censo as never,
                ...(base.modelo ? { deviceModel: base.modelo.slice(0, 120) } : {}),
                ...(base.firmware ? { firmware: base.firmware.slice(0, 120) } : {}),
                ...(base.mac ? { mac: base.mac.slice(0, 120) } : {}),
            } });
            return { id, estado: "ok", vista: ahora.toISOString(), leido: censo, claveRecuperada: true, probadas: probadas + 1 };
        }
        probadas++;
        ultimo = res;
        if (!seguirProbando(res, probadas)) break;
    }
    // No entró ninguna. Se cuenta por qué se paró, sin decir ni una clave.
    const detalle = ultimo.bloqueado ? "El equipo bloqueó al usuario: se esperará a que se destrabe."
        : ultimo.sinRed ? "El equipo dejó de contestar a mitad de la prueba."
        : ultimo.quedan != null && ultimo.quedan <= 2 ? `Ninguna de las ${probadas} claves probadas entró; se paró para no bloquear el equipo (le quedaban ${ultimo.quedan} intentos).`
        : `Ninguna de las ${probadas} claves probadas entró.`;
    return guardar(ultimo.bloqueado ? "bloqueado" : "rechaza", {}, detalle).then((f) => ({ ...f, probadas }));
}

/** Prueba las claves en varios equipos, de a `de` a la vez (cada uno contra un equipo distinto). */
export async function probarClavesVarios(ids: string[], candidatas: string[], o: { de?: number } = {}): Promise<PruebaClaves[]> {
    const cola = [...new Set(ids)], out: PruebaClaves[] = [];
    await Promise.all(Array.from({ length: Math.min(o.de || 3, cola.length) }, async () => {
        for (let id = cola.shift(); id; id = cola.shift()) {
            const f = await probarClaves(id, candidatas).catch(() => null);
            if (f) out.push(f);
        }
    }));
    return out;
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
