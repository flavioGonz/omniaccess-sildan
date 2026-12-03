/**
 * Módulo compartido de Digest Authentication
 * Reemplaza las 5 implementaciones duplicadas en HikvisionDriver, AkuvoxDriver y server.js
 */
import crypto from "crypto";
import axios, { AxiosRequestConfig, Method } from "axios";
import * as https from "https";
import { hostHttp } from "@/lib/host-http";
import { exigirEscritura } from "@/lib/solo-lectura";
import { anotarSinRespuesta, esSinRespuesta, sigueSinContestar } from "@/lib/equipo-responde";
import { anotarRechazo, frenado, leerUserCheck, limpiarRechazo } from "@/lib/equipo-rechazo";

const httpsAgent = new https.Agent({ rejectUnauthorized: false });

export interface DigestAuthDevice {
    ip: string;
    /** Puerto HTTP del equipo; si no viene, el guardado para esa IP (lib/host-http). */
    httpPort?: number | string | null;
    username?: string | null;
    password?: string | null;
    authType?: string | null;
}

interface DigestChallenge {
    realm: string;
    nonce: string;
    qop?: string | null;
    opaque?: string | null;
    algorithm?: string;
}

/** El cuerpo de un error de axios, como texto: puede venir como string, Buffer u objeto. */
function cuerpoDe(e: unknown): string {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- el error de axios no está tipado
    const d = (e as any)?.response?.data;
    if (!d) return "";
    if (typeof d === "string") return d;
    if (Buffer.isBuffer(d)) return d.toString("utf8");
    try { return JSON.stringify(d); } catch { return ""; }
}

function parseWWWAuthenticate(header: string): DigestChallenge | null {
    const getVal = (key: string): string | null => {
        const match = header.match(new RegExp(`${key}="?([^",]+)"?`));
        return match ? match[1].trim() : null;
    };

    const realm = getVal("realm");
    const nonce = getVal("nonce");
    if (!realm || !nonce) return null;

    return {
        realm,
        nonce,
        qop: getVal("qop"),
        opaque: getVal("opaque"),
        algorithm: getVal("algorithm") || "MD5",
    };
}

function buildDigestHeader(
    method: string,
    uri: string,
    username: string,
    password: string,
    challenge: DigestChallenge
): string {
    const { realm, nonce, qop, opaque, algorithm } = challenge;

    const ha1 = crypto.createHash("md5").update(`${username}:${realm}:${password}`).digest("hex");
    const ha2 = crypto.createHash("md5").update(`${method}:${uri}`).digest("hex");

    const nc = "00000001";
    const cnonce = crypto.randomBytes(8).toString("hex");

    let response: string;
    if (qop === "auth") {
        response = crypto.createHash("md5")
            .update(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
            .digest("hex");
    } else {
        response = crypto.createHash("md5")
            .update(`${ha1}:${nonce}:${ha2}`)
            .digest("hex");
    }

    let authString = `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", algorithm="${algorithm}", response="${response}"`;
    if (opaque) authString += `, opaque="${opaque}"`;
    if (qop) authString += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;

    return authString;
}

/**
 * Ejecuta un request HTTP con soporte automático de Basic y Digest auth.
 * Maneja el challenge-response de Digest de forma transparente.
 */
export async function authenticatedRequest(
    method: Method,
    url: string,
    device: DigestAuthDevice,
    options: {
        data?: any;
        contentType?: string;
        accept?: string;
        responseType?: "json" | "text" | "arraybuffer";
        timeout?: number;
    } = {}
): Promise<any> {
    // Equipos de sólo lectura para este servidor (lib/solo-lectura): un pedido que cambie algo no sale.
    exigirEscritura(device.ip || "", String(method), url);
    const username = device.username || "admin";
    const password = device.password || "";
    const host = await hostHttp(device.ip || "", device.httpPort);
    const baseURL = `http://${host}`;

    const contentType = options.contentType || "application/json";
    const accept = options.accept || contentType;
    const timeout = options.timeout || 15000;

    const headers: Record<string, string> = {
        "Content-Type": contentType,
        "Accept": accept,
    };

    /* Sin clave guardada no se manda ninguna (3/12). Mandar el usuario con la clave vacía es un
       ingreso fallido para el equipo, y lo hacía cada consulta de salud contra un equipo al que
       todavía no se le había cargado la clave: así se bloquea un usuario sin que nadie haga nada.
       El pedido sale igual, sin credenciales: si el equipo no las pide, contesta. */
    const sinClave = !password;

    // Basic auth: add header upfront
    if (device.authType === "BASIC" && !sinClave) {
        const token = Buffer.from(`${username}:${password}`).toString("base64");
        headers["Authorization"] = `Basic ${token}`;
    }

    const config: AxiosRequestConfig = {
        method,
        baseURL,
        url,
        data: options.data,
        headers,
        httpsAgent,
        timeout,
        responseType: options.responseType || "json",
    };

    /* Si este equipo nos viene rechazando, no se le habla. Ver lib/equipo-rechazo: insistir
       contra un Hikvision que cuenta los intentos es lo que lo termina bloqueando, y basta con
       que alguien abra una pantalla para gastar uno. */
    const freno = frenado(host);
    if (freno) throw new Error(freno);
    /* Y si viene sin contestar, antes de esperarlo otra vez el tiempo entero se le hace una pregunta
       corta (lib/equipo-responde). A un equipo sano no se le pregunta nada. */
    const mudo = await sigueSinContestar(host);
    if (mudo) throw new Error(mudo);

    try {
        const response = await axios.request(config);
        limpiarRechazo(host);
        return options.responseType === "text" ? response.data : response.data;
    } catch (error: any) {
        // Digest auth: handle 401 challenge
        const authHeader = error.response?.headers?.["www-authenticate"];
        if (
            device.authType === "DIGEST" &&
            error.response?.status === 401 &&
            authHeader
        ) {
            const challenge = parseWWWAuthenticate(authHeader);
            if (!challenge) throw error;
            if (sinClave) throw error;   // el equipo pide clave y no la tenemos: no se le contesta con una vacía

            const digestHeader = buildDigestHeader(method, url, username, password, challenge);

            const retryConfig: AxiosRequestConfig = {
                ...config,
                headers: {
                    ...headers,
                    Authorization: digestHeader,
                },
                timeout: timeout + 5000, // Extra time for retry
            };

            try {
                const response = await axios.request(retryConfig);
                limpiarRechazo(host);
                return options.responseType === "text" ? response.data : response.data;
            } catch (e2: any) {
                /* El segundo 401 sí es un intento fallido para el equipo, y Hikvision avisa en el
                   cuerpo cuántos le quedan. Eso se lee y se frena, en vez de tirarlo. */
                if (esSinRespuesta(e2)) anotarSinRespuesta(host);
                const aviso = leerUserCheck(cuerpoDe(e2));
                if (aviso) { anotarRechazo(host, aviso, `El equipo ${device.ip}`, Date.now()); throw new Error(frenado(host) || "el equipo rechazó la clave"); }
                throw e2;
            }
        }

        if (esSinRespuesta(error)) anotarSinRespuesta(host);
        const aviso = leerUserCheck(cuerpoDe(error));
        if (aviso) { anotarRechazo(host, aviso, `El equipo ${device.ip}`, Date.now()); throw new Error(frenado(host) || "el equipo rechazó la clave"); }
        throw error;
    }
}

/**
 * Helper para Basic auth header (usado en requests directos con axios)
 */
export function getBasicAuthHeader(username: string, password: string): Record<string, string> {
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    return { Authorization: `Basic ${token}` };
}

export { parseWWWAuthenticate, buildDigestHeader, httpsAgent };
