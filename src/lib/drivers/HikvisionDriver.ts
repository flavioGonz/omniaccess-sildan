import axios from "axios";
import { altaRostro, altaTarjeta, altaUsuario, modificarUsuario } from "@/lib/rostros-equipo";
import { bytesDeImagen } from "@/lib/imagen-bytes";
import { IDeviceDriver, ILprDriver, IFaceDriver, ILogDriver, IUsuariosDriver, ListaCamara } from "./IDeviceDriver";
import { parsearCuentasHik, parsearSesionesHik, parsearCapacidadesHik, type CuentaLeida, type SesionLeida, type CapacidadesLeidas } from "@/lib/usuarios-equipo/hikvision";
import { Device, Credential, CredentialType, AuthType } from "@prisma/client";
import {
    authenticatedRequest,
    parseWWWAuthenticate,
    buildDigestHeader,
    httpsAgent,
    DigestAuthDevice
} from "../digest-auth";
import crypto from "crypto";

/** Qué quedó cargado de una persona en un equipo. Lo que no se pudo, se dice. */
export type SyncPersona = { legajo: string; persona: boolean; tarjetas: number; rostro: boolean; avisos: string[] };

/*
 * SIN_CLAVE (3/12). Cuando un equipo no tenía clave guardada, acá se probaba con «12345», la de
 * fábrica de hace años. En un parque heredado eso es un ingreso fallido por cada foto de la grilla
 * y por cada consulta, contra equipos a los que todavía nadie les cargó la clave: la manera más
 * rápida de bloquearles el usuario. Ahora va vacía, y `authenticatedRequest` no manda credenciales
 * cuando no hay clave: el equipo contesta 401 y queda a la vista, en el censo, que le falta.
 */
export class HikvisionDriver implements ILprDriver, IFaceDriver, ILogDriver, IUsuariosDriver {
    /**
     * JSON request with automatic Basic/Digest auth via shared module.
     * Includes Hikvision-specific fallback: retry with path-only URI if query params cause 401.
     */
    private async request(
        method: "GET" | "POST" | "PUT" | "DELETE",
        url: string,
        data: any,
        device: Device
    ): Promise<any> {
        const authDevice: DigestAuthDevice = {
            ip: device.ip,
            username: device.username || "admin",
            password: device.password || "",   // sin clave guardada no se prueba la de fábrica: ver SIN_CLAVE abajo
            authType: device.authType,
        };

        try {
            return await authenticatedRequest(method, url, authDevice, {
                data,
                contentType: "application/json",
                accept: "application/json",
                timeout: 10000,
            });
        } catch (error: any) {
            // Hikvision-specific: some cameras need path-only URI (no query params) for digest
            if (error.response?.status === 401 && url.includes("?")) {
                const pathOnly = url.split("?")[0];
                return await authenticatedRequest(method, pathOnly, authDevice, {
                    data,
                    contentType: "application/json",
                    accept: "application/json",
                    timeout: 15000,
                });
            }
            throw error;
        }
    }

    /**
     * Cuentas locales y sesiones abiertas (openspec usuarios-de-equipos). Sólo GET: van por
     * authenticatedRequest, así que en un equipo de sólo lectura (OMNI_EQUIPOS_SOLO_LECTURA) también
     * andan. Con el puerto HTTP del equipo y un tope corto, porque la lectura recorre todos los equipos.
     */
    private async isapiXml(device: Device, ruta: string): Promise<string> {
        const d: DigestAuthDevice = { ip: device.ip, username: device.username || "admin", password: device.password || "", authType: device.authType, httpPort: device.httpPort };
        const opc = { accept: "application/xml", contentType: "application/xml", responseType: "text" as const, timeout: 6000 };
        try {
            return String(await authenticatedRequest("GET", ruta, d, opc));
        } catch (e: any) {
            // Un equipo dado de alta como BASIC que en realidad pide Digest (los Hikvision nuevos): se reintenta una vez.
            if (e?.response?.status === 401 && d.authType !== "DIGEST" && /digest/i.test(String(e.response.headers?.["www-authenticate"] || ""))) {
                return String(await authenticatedRequest("GET", ruta, { ...d, authType: "DIGEST" }, opc));
            }
            throw e;
        }
    }

    async listarCuentas(device: Device): Promise<{ cuentas: CuentaLeida[]; capacidades: CapacidadesLeidas | null }> {
        const cuentas = parsearCuentasHik(await this.isapiXml(device, "/ISAPI/Security/users"));
        // Las capacidades son un extra (topes y reglas): si el equipo no las da, la lectura igual vale.
        const capacidades = await this.isapiXml(device, "/ISAPI/Security/users/1/capabilities").then(parsearCapacidadesHik).catch(() => null);
        return { cuentas, capacidades };
    }

    async listarSesiones(device: Device): Promise<SesionLeida[]> {
        return parsearSesionesHik(await this.isapiXml(device, "/ISAPI/Security/onlineUser"));
    }

    /**
     * Captura un snapshot JPEG del canal principal vía ISAPI (Digest).
     * Endpoint confiable: GET /ISAPI/Streaming/channels/<ch>01/picture
     * Devuelve el Buffer JPEG o null si falla.
     */
    /**
     * `ancho`: pedirle a la cámara la foto ya achicada (ISAPI videoResolutionWidth/Height, 16:9).
     * Medido el 8/10 en las perimetrales: 640 px son 22-28 KB en 0,15 s contra 230-290 KB en
     * 0,4 s a resolución completa. Para una baldosa de una grilla no hace falta más.
     */
    async captureSnapshot(device: Device, channel: number = 1, ancho?: number): Promise<Buffer | null> {
        const authDevice: DigestAuthDevice = {
            ip: device.ip,
            username: device.username || "admin",
            password: device.password || "",   // sin clave guardada no se prueba la de fábrica: ver SIN_CLAVE abajo
            authType: device.authType,
        };
        const candidates = [`${channel}01`, `${channel}`, "101", "1"];
        /*
         * Dos vueltas: con el tamaño pedido y, si ninguna cámara contestó, sin él.
         *
         * 18/11, medido: el portero DS-KV9503 contesta 404 (statusCode 6) a
         * `/picture?videoResolutionWidth=640` y 200 con 24 KB de JPEG a `/picture` pelado. Ese
         * modelo no sabe redimensionar. Como el parámetro iba en los cuatro candidatos, los cuatro
         * fallaban y el portero quedaba sin ninguna foto: la grilla daba 502 y comparar un rostro
         * decía «no llegó video del portero». El tamaño es una optimización de ancho de banda —si
         * el equipo no la soporta, se trae la foto entera, que es lo que el operador vino a ver.
         */
        const consultas = ancho
            ? [`?videoResolutionWidth=${ancho}&videoResolutionHeight=${Math.round(ancho * 9 / 16)}`, ""]
            : [""];
        for (const q of consultas) {
            const seen = new Set<string>();
            for (const ch of candidates) {
                if (seen.has(ch)) continue; seen.add(ch);
                try {
                    const data = await authenticatedRequest(
                        "GET",
                        `/ISAPI/Streaming/channels/${ch}/picture${q}`,
                        authDevice,
                        { accept: "image/jpeg", responseType: "arraybuffer", timeout: 12000 }
                    );
                    const buf = Buffer.from(data);
                    if (buf && buf.length > 500) return buf; // sanity: real JPEG, not an error page
                } catch { /* try next channel */ }
            }
        }
        return null;
    }

    /**
     * Lee /ISAPI/System/deviceInfo (Digest) -> model, firmware, MAC, serie, tipo.
     */
    async getDeviceInfo(device: Device): Promise<Record<string, string>> {
        const xml: string = await this.requestXML("GET", "/ISAPI/System/deviceInfo", null, device);
        const pick = (t: string) => {
            const m = (xml || "").match(new RegExp("<" + t + ">([^<]*)</" + t + ">"));
            return m ? m[1].trim() : "";
        };
        return {
            deviceName: pick("deviceName"),
            model: pick("model"),
            firmwareVersion: pick("firmwareVersion"),
            firmwareReleasedDate: pick("firmwareReleasedDate"),
            macAddress: pick("macAddress"),
            serialNumber: pick("serialNumber"),
            deviceType: pick("deviceType"),
        };
    }

    /**
     * Carga una matrícula en la cámara.
     *
     * ── QUÉ ESTABA MAL: EL `catch` QUE NO RELANZABA ──────────────────────────────────
     *
     * Este método atrapaba el error de `addPlateToCamera`, lo escribía en la consola del
     * servidor y **devolvía normalmente**. Para quien lo llama, fallar y funcionar se
     * veían exactamente igual.
     *
     * Eso no era un detalle de registro. Tenía dos consecuencias caras:
     *
     * 1. **`syncPlatesToDevice` borra la lista de la cámara ANTES de cargarla**, para
     *    dejarla igual a la base. Si después fallaban todas las cargas y ninguna lo
     *    decía, el resultado era: cámara VACÍA y el tablero informando
     *    «412 exitosas, 0 fallidas». Nadie entra por matrícula y la pantalla dice que
     *    está todo bien. De los defectos de este proyecto es el que más rápido se nota
     *    en la calle, y el que más tarda en entenderse.
     *
     * 2. **`liveSync` tiene un reintento con espera creciente que NUNCA se ejecutaba.**
     *    Está escrito para reintentar ante una excepción, y acá no había ninguna. Un
     *    mecanismo de tolerancia a fallos completo, probado en el papel, desactivado por
     *    un `catch` a tres archivos de distancia.
     *
     * Todos los que llaman a este método ya lo envuelven en `try/catch` — estaban
     * esperando el error que no llegaba nunca. Así que relanzar no rompe a nadie:
     * reactiva lo que ya estaba escrito.
     */
    /** `lista`: la lista de la cámara en la que va la chapa; quien llama la resuelve con lib/lista-negra. */
    async upsertCredential(credential: Credential, device: Device, lista: ListaCamara = "whiteList"): Promise<void> {
        if (credential.type !== CredentialType.PLATE) return;
        try {
            await this.addPlateToCamera(device, credential.value, lista);
        } catch (e: any) {
            /* Se relanza con contexto: qué chapa y a qué equipo. El mensaje crudo de
               ISAPI no dice ninguna de las dos cosas, y sin eso el error que llega
               arriba no alcanza para saber a qué cámara hay que ir. */
            throw new Error(`No se pudo cargar la matrícula ${credential.value} en ${device.ip}: ${e?.message || e}`);
        }
    }

    async deleteCredential(credentialValue: string, device: Device): Promise<void> {
        // 1. Try LPR Delete (Traffic API)
        if (device.deviceType === 'LPR_CAMERA') {
            try {
                await this.removePlateFromCamera(device, credentialValue);
                return;
            } catch (e: any) {
                console.error(`[Hikvision LPR] Failed to delete plate:`, e.message);
            }
        }

        // 2. Try UserInfo Delete (Access Control Terminals)
        try {
            await this.request("PUT", `/ISAPI/AccessControl/UserInfo/Delete?format=json`, {
                UserInfoDelCond: {
                    EmployeeNoList: [{ employeeNo: credentialValue }]
                }
            }, device);
        } catch (e: any) {
            console.error(`[Hikvision AC] Failed to delete user:`, e.message);
        }
    }

    async getPlatesFromCamera(device: Device): Promise<string[]> {
        const searchId = Date.now().toString(16).slice(-8) + Math.random().toString(16).slice(2, 6);
        return this.getPlatesExhaustive(device, searchId);
    }

    /**
     * Internal exhaustive fetch (legacy/background)
     */
    private async getPlatesExhaustive(device: Device, searchId: string): Promise<string[]> {
        const page_size = 400;
        let start_position = 0;
        let all_plates: string[] = [];
        let keep_fetching = true;
        let total_matches = 0;


        while (keep_fetching) {
            const url = `/ISAPI/Traffic/channels/1/searchLPListAudit`;
            const xml_data = `<?xml version="1.0" encoding="UTF-8"?><LPSearchCond><searchID>${searchId}</searchID><maxResult>${page_size}</maxResult><searchResultPosition>${start_position}</searchResultPosition></LPSearchCond>`;

            try {
                const response = await this.requestXML("POST", url, xml_data, device);
                const result = this.parseLPRSearchResponse(response);
                const plates = result.plates;

                if (start_position === 0) {
                    total_matches = result.totalMatches;
                }

                if (plates.length === 0 && result.numOfMatches === 0) {
                    keep_fetching = false;
                } else {
                    all_plates.push(...plates);

                    const advancedBy = result.numOfMatches > 0 ? result.numOfMatches : plates.length;
                    start_position += advancedBy;


                    // Stop condition: Check for "OK" status (end of results) or if we got less than requested
                    const isLastPage = response.includes("<responseStatusStrg>OK</responseStatusStrg>") ||
                        (result.numOfMatches < page_size && result.numOfMatches >= 0);

                    if (isLastPage) {
                        keep_fetching = false;
                    } else if (total_matches > 0 && start_position >= total_matches) {
                        keep_fetching = false;
                    }
                }
            } catch (error: any) {
                console.error(`[Hikvision LPR] Error at pos ${start_position}:`, error.message);
                /* Si falla la PRIMERA página no se leyó nada: devolver [] decía «la cámara está vacía»,
                   que es otra cosa (26/11: tres cámaras figuraban con 0 y la sincronización quería
                   cargarles todo). Se avisa el error; a mitad de camino se devuelve lo leído. */
                if (start_position === 0) throw error;
                keep_fetching = false;
            }

            if (start_position > 50000) break;
        }

        // Return all plates as found (Raw). This ensures the UI matches the hardware count.
        // We handle deduplication only when importing or syncing.
        return all_plates;
    }

    /**
     * Individual page fetch for progress tracking in UI
     */
    async getPlatesPage(device: Device, searchId: string, start: number, max: number = 400) {
        const url = `/ISAPI/Traffic/channels/1/searchLPListAudit`;
        const xml_data = `<?xml version="1.0" encoding="UTF-8"?><LPSearchCond><searchID>${searchId}</searchID><maxResult>${max}</maxResult><searchResultPosition>${start}</searchResultPosition></LPSearchCond>`;

        try {
            const response = await this.requestXML("POST", url, xml_data, device);
            const result = this.parseLPRSearchResponse(response);
            const isLastPage = response.includes("<responseStatusStrg>OK</responseStatusStrg>") ||
                (result.numOfMatches < max && result.numOfMatches >= 0);

            return {
                plates: result.plates,
                totalMatches: result.totalMatches,
                numOfMatches: result.numOfMatches,
                isLastPage
            };
        } catch (error: any) {
            console.error(`[Hikvision LPR] Error at pos ${start}:`, error.message);
            throw error;
        }
    }

    /**
     * Deletes ALL plates from the camera whitelist.
     * Matches the PHP 'deleteAllPlatesFromCamera' logic.
     */
    async clearWhiteList(device: Device): Promise<void> {
        const url = `/ISAPI/Traffic/channels/1/DelLicensePlateAuditData?format=json`;
        const payload = {
            id: [],
            deleteAllEnabled: true
        };

        try {
            await this.request("PUT", url, payload, device);
        } catch (error: any) {
            console.error(`[Hikvision LPR] Failed to clear whitelist on ${device.ip}:`, error.message);
            throw error;
        }
    }

    /**
     * Busca el id interno que la cámara le dio a una matrícula (y en qué lista está).
     *
     * Hace falta porque `DelLicensePlateAuditData` NO acepta la matrícula: acepta el `id`
     * del registro, como string. El código viejo mandaba la matrícula y la cámara contestaba
     * "Invalid JSON Content": borrar una chapa de la cámara nunca había funcionado. Medido
     * el 7/10 en la iDS-2CD7A46G0/P de salida: `{"id":["2"]}` borra; `{"id":[2]}` contesta OK
     * y no borra nada; `{"id":["PRU3BA"]}` es rechazado.
     */
    async findPlateOnCamera(device: Device, plate: string): Promise<{ id: string; lista: ListaCamara } | null> {
        const url = `/ISAPI/Traffic/channels/1/searchLPListAudit`;
        const xml = `<?xml version="1.0" encoding="UTF-8"?><LPSearchCond><searchID>${Date.now().toString(36)}</searchID><maxResult>10</maxResult><searchResultPosition>0</searchResultPosition><LicensePlate>${plate}</LicensePlate></LPSearchCond>`;
        const response: string = await this.requestXML("POST", url, xml, device);
        const bloques = response.match(/<LicensePlateInfo>[\s\S]*?<\/LicensePlateInfo>/g) || [];
        for (const b of bloques) {
            const lp = (b.match(/<LicensePlate>([^<]*)<\/LicensePlate>/) || [])[1] || "";
            if (lp.toUpperCase() !== plate.toUpperCase()) continue;   // el filtro de la cámara es "contiene"
            const id = (b.match(/<id>([^<]*)<\/id>/) || [])[1] || "";
            const tipo = (b.match(/<type>([^<]*)<\/type>/) || [])[1] || "whiteList";
            if (id) return { id, lista: tipo === "blackList" ? "blackList" : "whiteList" };
        }
        return null;
    }

    async removePlateFromCamera(device: Device, plate: string): Promise<void> {
        const hallada = await this.findPlateOnCamera(device, plate);
        if (!hallada) return;   // no estaba: nada que borrar
        const url = `/ISAPI/Traffic/channels/1/DelLicensePlateAuditData?format=json`;
        await this.request("PUT", url, { id: [String(hallada.id)], deleteAllEnabled: false }, device);
    }

    /**
     * Carga (o mueve) una matrícula en la cámara. Mismo registro, distinta lista: medido el
     * 7/10, volver a mandar la misma chapa con otro `listType` la REEMPLAZA (mismo id), así que
     * pasar de blanca a negra o al revés es un solo PUT, sin borrar antes.
     */
    async addPlateToCamera(device: Device, plate: string, lista: ListaCamara = "whiteList"): Promise<void> {
        const url = `/ISAPI/Traffic/channels/1/licensePlateAuditData/record?format=json`;
        const now = new Date();
        const createTime = now.toISOString().split('.')[0].replace('Z', ''); // YYYY-MM-DDTHH:mm:ss
        const startDate = now.toISOString().split('T')[0];
        const end = new Date();
        end.setFullYear(end.getFullYear() + 10);
        const endDate = end.toISOString().split('T')[0];

        const payload = {
            LicensePlateInfoList: [
                {
                    LicensePlate: plate,
                    listType: lista,
                    createTime: createTime,
                    effectiveStartDate: startDate,
                    effectiveTime: endDate,
                    id: ""
                }
            ]
        };

        await this.request("PUT", url, payload, device);
    }

    async getPlates(device: Device): Promise<string[]> {
        return this.getPlatesFromCamera(device);
    }

    /**
     * Lo mismo que triggerRelay, pero diciendo si salió. triggerRelay se traga el error (lo usa
     * el botón «Relé», que avisa igual); para una apertura automática hay que poder anotar en el
     * evento si la barrera se accionó o no: un «abrió» que no abrió es peor que no decir nada.
     */
    async abrirRele(device: Device): Promise<{ ok: boolean; error?: string }> {
        if (HikvisionDriver.abrePorCerradura(device)) return this.abrirCerradura(device);
        try {
            await this.request("PUT", `/ISAPI/System/IO/outputs/1/trigger?format=json`, { IOPortData: { outputState: "high" } }, device);
            return { ok: true };
        } catch (e: any) {
            return { ok: false, error: e?.response?.status ? `la cámara respondió ${e.response.status}` : (e?.message || "sin respuesta") };
        }
    }

    /**
     * Un portero o un control de acceso Hikvision no abre por la salida de alarma de una cámara
     * (System/IO/outputs): abre por su CERRADURA, con el comando de puerta. Visto el 12/11 en el
     * portero de Otto (DS-KB8113-IME1(B), V2.2.60), sólo leyendo: RemoteControl/door acepta
     * `open`, `alwaysOpen` y `resume` sobre la puerta 1, y su salida 1 está declarada `electricLock`.
     * El comando de apertura NO se probó contra el equipo: es la puerta de un cliente.
     */
    static abrePorCerradura(device: Pick<Device, "deviceType">): boolean {
        // 18/11: faltaba el terminal facial, que también abre por cerradura; con la salida de
        // alarma de una cámara habría contestado 404 y dicho «no abrió» sin saber por qué.
        return device.deviceType === "DOOR_INTERCOM" || device.deviceType === "ACCESS_CONTROL" || device.deviceType === "FACE_TERMINAL";
    }

    /** Abre la cerradura (la puerta 1) y dice si el equipo lo aceptó. El tiempo abierto lo pone el equipo (Door/param). */
    async abrirCerradura(device: Device, puerta = 1): Promise<{ ok: boolean; error?: string }> {
        const d: DigestAuthDevice = { ip: device.ip, username: device.username || "admin", password: device.password || "", authType: device.authType, httpPort: device.httpPort };
        const cuerpo = `<?xml version="1.0" encoding="UTF-8"?><RemoteControlDoor version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><cmd>open</cmd></RemoteControlDoor>`;
        try {
            await authenticatedRequest("PUT", `/ISAPI/AccessControl/RemoteControl/door/${puerta}`, d, { data: cuerpo, contentType: "application/xml", accept: "application/xml", responseType: "text", timeout: 8000 });
            return { ok: true };
        } catch (e: any) {
            return { ok: false, error: e?.response?.status ? `el equipo respondió ${e.response.status}` : (e?.message || "sin respuesta") };
        }
    }

    async triggerRelay(device: Device): Promise<void> {
        if (HikvisionDriver.abrePorCerradura(device)) {
            const r = await this.abrirCerradura(device);
            if (!r.ok) console.error(`[Hikvision] no abrió la cerradura de ${device.ip}: ${r.error}`);
            return;
        }
        try {
            await this.request(
                "PUT",
                `/ISAPI/System/IO/outputs/1/trigger?format=json`,
                {
                    IOPortData: {
                        outputState: "high"
                    }
                },
                device
            );
        } catch (e: any) {
            if (e.response?.status === 401) {
                console.error(`[Hikvision Relay] 401 Unauthorized for ${device.ip}. Check credentials.`);
            }
            console.error(`Failed to open gate ${device.ip}:`, e.message);
        }
    }

    private parseLPRSearchResponse(xml: string) {
        const plates = this.extractPlatesFromXML(xml);

        // Improved regex for totalMatches and numOfMatches to handle namespaces (e.g. <search:totalMatches> or <totalMatches xmlns="...">)
        const totalMatchesMatch = xml.match(/<(?:[^:>\s]+:)?totalMatches[^>]*>(\d+)<\/(?:[^:>\s]+:)?totalMatches>/i);
        const totalMatches = totalMatchesMatch ? parseInt(totalMatchesMatch[1]) : 0;

        const numOfMatchesMatch = xml.match(/<(?:[^:>\s]+:)?numOfMatches[^>]*>(\d+)<\/(?:[^:>\s]+:)?numOfMatches>/i);
        const numOfMatches = numOfMatchesMatch ? parseInt(numOfMatchesMatch[1]) : plates.length;


        return {
            plates,
            totalMatches: totalMatches || plates.length, // Fallback if not found but we got plates
            numOfMatches
        };
    }

    private extractPlatesFromXML(xml: string): string[] {
        const plates: string[] = [];
        // Support for a wider range of Hikvision LPR tags
        const tags = [
            "LicensePlate", "licensePlate", "plateNumber", "PlateNumber", "plateNo", "PlateNo", "plateNum"
        ];

        for (const tag of tags) {
            // Regex supporting optional namespace prefix and any attributes
            const regex = new RegExp(`<(?:[^:>\\s]+:)?${tag}[^>]*>([^<]+)</(?:[^:>\\s]+:)?${tag}>`, "gi");
            let match;
            while ((match = regex.exec(xml)) !== null) {
                // Filter out Hikvision placeholders and normalize
                const plate = match[1].trim().toUpperCase();
                if (plate && plate !== 'N/A' && plate !== '*' && plate.length > 2) {
                    plates.push(plate);
                }
            }
        }

        const uniquePlates = Array.from(new Set(plates));
        return uniquePlates;
    }

    /**
     * XML request with automatic Basic/Digest auth via shared module.
     * Returns raw text response for XML parsing.
     */
    private async requestXML(
        method: "GET" | "POST" | "PUT" | "DELETE",
        url: string,
        data: string | null,
        device: Device
    ): Promise<string> {
        const authDevice: DigestAuthDevice = {
            ip: device.ip,
            username: device.username || "admin",
            password: device.password || "",   // sin clave guardada no se prueba la de fábrica: ver SIN_CLAVE abajo
            authType: device.authType,
        };

        try {
            return await authenticatedRequest(method, url, authDevice, {
                data,
                contentType: "application/xml",
                accept: "application/xml",
                responseType: "text",
                timeout: 20000,
            });
        } catch (error: any) {
            // Hikvision-specific: retry with path-only URI
            if (error.response?.status === 401 && url.includes("?")) {
                const pathOnly = url.split("?")[0];
                return await authenticatedRequest(method, pathOnly, authDevice, {
                    data,
                    contentType: "application/xml",
                    accept: "application/xml",
                    responseType: "text",
                    timeout: 25000,
                });
            }
            throw error;
        }
    }

    async getFacesFromCamera(device: Device): Promise<any[]> {
        const allFaces: any[] = [];
        let position = 0;
        const maxResults = 50;

        let keepFetching = true;

        while (keepFetching) {
            try {
                let matches: any[] = [];

                // Try Access Control Terminal (MinMoe)
                const url = `/ISAPI/AccessControl/UserInfo/Search?format=json`;
                // Some devices restrict searchID length/format
                const shortSearchId = Date.now().toString(16).slice(-8);
                const payload = {
                    UserInfoSearchCond: {
                        searchID: shortSearchId,
                        searchResultPosition: position,
                        maxResults: maxResults
                    }
                };

                let data;
                try {
                    data = await this.request("POST", url, payload, device);
                } catch (e: any) {
                    console.warn(`[Hikvision Face] UserInfo/Search failed at pos ${position}: ${e.message}`);
                    if (position === 0) return this.getFacesFromFDSearch(device);
                    break;
                }

                // Use the universal extractor for robustness
                matches = this.extractMatches(data);

                // If the extractor failed but we have data, try manual check for UserInfoSearch specific structure
                if (matches.length === 0 && data?.UserInfoSearch) {
                    if (Array.isArray(data.UserInfoSearch.UserInfo)) matches = data.UserInfoSearch.UserInfo;
                }

                if (matches.length > 0) {
                    allFaces.push(...matches);
                    position += matches.length;

                    if (matches.length < maxResults) keepFetching = false;
                } else {
                    keepFetching = false;
                }

            } catch (error: any) {
                console.error(`[Hikvision Face] Error loop: ${error.message}`);
                keepFetching = false;
            }

            if (position > 5000) keepFetching = false;
        }

        if (allFaces.length === 0) {
            return this.getFacesFromFDSearch(device);
        }

        return allFaces;
    }

    private async getFacesFromFDSearch(device: Device): Promise<any[]> {

        const foundFDIDs: string[] = [];
        // Attempt to list libraries first to find valid UUIDs or IDs
        try {
            const libData = await this.request("GET", "/ISAPI/Intelligent/FDLib?format=json", null, device);
            if (libData?.FDLibList?.FDLib && Array.isArray(libData.FDLibList.FDLib)) {
                libData.FDLibList.FDLib.forEach((l: any) => {
                    const id = l.FDID || l.id || l.ID || l.uuid;
                    if (id) foundFDIDs.push(String(id));
                });
            } else if (libData?.FDLibList && Array.isArray(libData.FDLibList)) {
                libData.FDLibList.forEach((l: any) => {
                    const id = l.FDID || l.id || l.ID || l.uuid;
                    if (id) foundFDIDs.push(String(id));
                });
            }
        } catch (e: any) {
            console.warn(`[Hikvision Face] Could not list FDLib: ${e.message}`);
        }

        // Add common FDIDs and a small range for discovery if listing failed
        const commonFDIDs = [...new Set([...foundFDIDs, "1", "0", "999", "2", "3", "4", "5"])];

        const searchId = "sid_" + Date.now().toString(16).slice(-8);

        // --- PHASE 1: FDLib Strategies (Intelligent Cameras / NVRs) ---
        for (const fdid of commonFDIDs) {
            // Strategy J.1: Direct GET /picture (Listing) - XML preferred
            try {
                const xmlRes = await this.requestXML("GET", `/ISAPI/Intelligent/FDLib/${fdid}/picture`, null, device);
                if (xmlRes && (xmlRes.includes('<name>') || xmlRes.includes('<FaceInfo>') || xmlRes.includes('<FaceRecord>'))) {
                    const results = this.parseFaceXML(xmlRes);
                    if (results.length > 0) {
                        return results;
                    }
                }
            } catch (e) { /* silenced */ }

            // Strategy J.2: Direct GET /picture?format=json (Listing) 
            try {
                const data = await this.request("GET", `/ISAPI/Intelligent/FDLib/${fdid}/picture?format=json`, null, device);
                let matches = this.extractMatches(data);
                if (matches.length > 0) {
                    return matches;
                }
            } catch (e) { /* silenced */ }

            // Strategy A: JSON FDSearch (Standard envelope)
            try {
                const data = await this.request("POST", `/ISAPI/Intelligent/FDLib/FDSearch?format=json`, {
                    FDSearchDescription: { searchID: searchId, searchResultPosition: 0, maxResults: 100, FDID: fdid }
                }, device);
                let matches = this.extractMatches(data);
                if (matches.length > 0) {
                    return matches;
                }
            } catch (e) { /* silenced */ }

            // Strategy B: JSON FDSearch (Flat envelope)
            try {
                const data = await this.request("POST", `/ISAPI/Intelligent/FDLib/FDSearch?format=json`, {
                    searchID: searchId,
                    searchResultPosition: 0,
                    maxResults: 100,
                    fdID: fdid
                }, device);
                let matches = this.extractMatches(data);
                if (matches.length > 0) {
                    return matches;
                }
            } catch (e) { /* silenced */ }

            // Strategy C: FaceDataRecord Search (Alternative intelligent path)
            try {
                const data = await this.request("POST", "/ISAPI/Intelligent/FDLib/FaceDataRecord/Search?format=json", {
                    FaceDataSearchDescription: {
                        searchID: searchId,
                        searchResultPosition: 0,
                        maxResults: 100,
                        fdID: fdid
                    }
                }, device);
                let matches = this.extractMatches(data);
                if (matches.length > 0) {
                    return matches;
                }
            } catch (e) { /* silenced */ }
        }

        // --- PHASE 2: Access Control Search (Terminals) ---
        // Strategy L: AccessControl UserInfo Search (Standard for terminals)
        try {
            const data = await this.request("POST", "/ISAPI/AccessControl/UserInfo/Search?format=json", {
                UserInfoSearchCond: {
                    searchID: searchId,
                    searchResultPosition: 0,
                    maxResults: 100
                }
            }, device);
            let matches = this.extractMatches(data);
            if (matches.length > 0) {
                return matches;
            }
        } catch (e) { /* silenced */ }

        // --- PHASE 3: Face Record Search (Advanced modern terminals) ---
        try {
            const data = await this.request("POST", "/ISAPI/AccessControl/Face/Record/Search?format=json", {
                FaceRecordSearchCond: {
                    searchID: searchId,
                    searchResultPosition: 0,
                    maxResults: 100
                }
            }, device);
            let matches = this.extractMatches(data);
            if (matches.length > 0) {
                return matches;
            }
        } catch (e) { /* silenced */ }

        // --- PHASE 4: Bulk Listing & Fallbacks ---

        // Strategy G: GET Direct FaceDataRecordList (NVR style list)
        try {
            const data = await this.request("GET", "/ISAPI/Intelligent/FDLib/FaceDataRecordList?format=json", null, device);
            let matches = this.extractMatches(data);
            if (matches.length > 0) {
                return matches;
            }
        } catch (e) { /* silenced */ }

        // Strategy H: GET Direct FaceRecordList
        try {
            const data = await this.request("GET", "/ISAPI/Intelligent/FDLib/FaceRecordList?format=json", null, device);
            let matches = this.extractMatches(data);
            if (matches.length > 0) {
                return matches;
            }
        } catch (e) { /* silenced */ }

        // Strategy E: Direct FaceDataRecord GET
        try {
            const data = await this.request("GET", "/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json", null, device);
            let matches = this.extractMatches(data);
            if (matches.length > 0) {
                return matches;
            }
        } catch (e) { /* silenced */ }

        // Strategy F: Direct UserInfo GET (Some terminals allow simple list)
        try {
            const data = await this.request("GET", "/ISAPI/AccessControl/UserInfo?format=json", null, device);
            let matches = this.extractMatches(data);
            if (matches.length > 0) {
                return matches;
            }
        } catch (e) { /* silenced */ }

        // --- PHASE 4: XML Fallbacks (Old/Legacy/Specialized) ---
        const fdidToTry = ["1", "0"];
        for (const fdid of fdidToTry) {
            try {
                // Try Strategy 1: FDSearchDescription
                const xmlFDSearch = `<?xml version="1.0" encoding="UTF-8"?><FDSearchDescription><searchID>xml_${Date.now()}</searchID><searchResultPosition>0</searchResultPosition><maxResults>100</maxResults><FDID>${fdid}</FDID></FDSearchDescription>`;
                let xmlRes = await this.requestXML("POST", "/ISAPI/Intelligent/FDLib/FDSearch", xmlFDSearch, device).catch(() => null);

                // Try Strategy 2: FaceDataSearchDescription (ContentMgmt) - Professional Series
                if (!xmlRes || !xmlRes.includes('<name>')) {
                    const xmlFaceSearch = `<?xml version="1.0" encoding="UTF-8"?><FaceDataSearchDescription><searchID>xml_${Date.now()}</searchID><searchResultPosition>0</searchResultPosition><maxResults>100</maxResults></FaceDataSearchDescription>`;
                    xmlRes = await this.requestXML("POST", "/ISAPI/ContentMgmt/FaceDataSearch", xmlFaceSearch, device).catch(() => null);
                }

                if (xmlRes) {
                    const results = this.parseFaceXML(xmlRes);
                    if (results.length > 0) {
                        return results;
                    }
                }
            } catch (e: any) { /* silenced */ }
        }

        return [];
    }

    async getFaceImage(device: Device, faceId: string): Promise<Buffer | null> {
        // Strategy 1: Intelligent/FDLib (Cameras/NVRs)
        try {
            const url = `/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json&faceId=${faceId}`;
            const data = await this.request("GET", url, null, device);
            if (data?.FaceDataRecord?.faceData) {
                return Buffer.from(data.FaceDataRecord.faceData, 'base64');
            }
        } catch (e) { /* silenced */ }

        // Strategy 2: Access Control (Terminals/MinMoe)
        try {
            const searchUrl = `/ISAPI/AccessControl/Face/Record/Search?format=json`;
            const payload = {
                FaceRecordSearchCond: {
                    searchID: "img_" + Date.now().toString(16),
                    searchResultPosition: 0,
                    maxResults: 10,
                    employeeNo: faceId
                }
            };
            const data = await this.request("POST", searchUrl, payload, device);
            if (data?.FaceRecordSearch?.FaceRecord && Array.isArray(data.FaceRecordSearch.FaceRecord)) {
                const record = data.FaceRecordSearch.FaceRecord[0];
                if (record.faceData) return Buffer.from(record.faceData, 'base64');
            }
        } catch (e) { /* silenced */ }

        return null;
    }

    private parseFaceXML(xml: string): any[] {
        if (!xml) return [];
        // Manual regex extraction for high resilience across different XML schemas
        const rawNames = xml.match(/<name>(.*?)<\/name>/g)?.map(n => n.replace(/<\/?name>/g, '').trim()) || [];
        const rawFPIDs = xml.match(/<FPID>(.*?)<\/FPID>/g)?.map(n => n.replace(/<\/?FPID>/g, '').trim()) || [];
        const rawFaceIDs = xml.match(/<faceId>(.*?)<\/faceId>/g)?.map(n => n.replace(/<\/?faceId>/g, '').trim()) || [];
        const rawEmployeeNos = xml.match(/<employeeNo>(.*?)<\/employeeNo>/g)?.map(t => t.replace(/<\/?employeeNo>/g, '').trim()) || [];

        const results: any[] = [];
        const maxLen = Math.max(rawNames.length, rawFPIDs.length, rawFaceIDs.length, rawEmployeeNos.length);

        for (let i = 0; i < maxLen; i++) {
            const fpid = rawFPIDs[i] || rawFaceIDs[i] || rawEmployeeNos[i] || `PID-${i}`;
            if (fpid && fpid !== '0') {
                results.push({
                    FPID: fpid,
                    employeeNo: rawEmployeeNos[i] || fpid,
                    name: rawNames[i] || `Hard-ID ${fpid}`,
                    faceURL: "" // Content retrieval requires separate call, but we have the ID now
                });
            }
        }
        return results;
    }

    private extractMatches(data: any): any[] {
        if (!data) return [];

        // Recursive search for arrays that likely contain records
        const findRecordArray = (obj: any): any[] | null => {
            if (!obj || typeof obj !== 'object') return null;

            // Priority keys for face/user records
            const keys = [
                "MatchList", "matchList",
                "UserInfo", "userInfo",
                "FaceDataRecord", "faceDataRecord",
                "FaceInfo", "faceInfo",
                "FaceRecord", "faceRecord",
                "UserInfoList", "userInfoList"
            ];
            for (const key of keys) {
                if (Array.isArray(obj[key])) return obj[key];
                // Sometimes it's nested like data.UserInfoList.UserInfo
                if (obj[key] && typeof obj[key] === 'object') {
                    for (const subKey of keys) {
                        if (Array.isArray(obj[key][subKey])) return obj[key][subKey];
                    }
                }
            }

            // Check nested objects (limit depth to avoid infinite loops)
            for (const k in obj) {
                if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k]) && k !== 'httpsAgent') {
                    const found = findRecordArray(obj[k]);
                    if (found) return found;
                }
            }
            return null;
        };

        const matches = findRecordArray(data);
        if (matches) {
            return matches;
        }

        return [];
    }

    async getDoorlog(device: Device, num: number = 50, offset: number = 0): Promise<any[]> {
        // Mode 1: Access Control Search (Terminals)
        try {
            const payload = {
                AcsEventSearchDescription: {
                    searchID: "log_" + Date.now().toString(16).slice(-8),
                    searchResultPosition: offset,
                    maxResults: num,
                    major: 0,
                    minor: 0
                }
            };
            const data = await this.request("POST", "/ISAPI/AccessControl/AcsEvent?format=json", payload, device);
            if (data?.AcsEventSearch?.AcsEvent) {
                return data.AcsEventSearch.AcsEvent.map((item: any) => ({
                    ID: item.serialNo,
                    Name: item.name || item.employeeNoString || "Acceso Hardware",
                    Date: item.time?.split('T')[0] || "",
                    Time: item.time?.split('T')[1]?.split('.')[0] || "",
                    Detail: item.currentVerifyMode || "Verificado"
                }));
            }
        } catch (e: any) {
            console.warn(`[Hikvision Log] Access Control strategy failed: ${e.message}`);
        }

        // Mode 2: LPR Audit Search (ANPR Cameras)
        try {
            // We use requestXML because searchLPListAudit often requires direct XML
            const xml = `<?xml version="1.0" encoding="UTF-8"?><LPSearchCond><searchID>${Date.now()}</searchID><maxResult>${num}</maxResult><searchResultPosition>${offset}</searchResultPosition></LPSearchCond>`;
            const res = await this.requestXML("POST", "/ISAPI/Traffic/channels/1/searchLPListAudit", xml, device);

            const rawPlates = res.match(/<licensePlate>(.*?)<\/licensePlate>/g)?.map(n => n.replace(/<\/?licensePlate>/g, '')) || [];
            const rawTimes = res.match(/<absTime>(.*?)<\/absTime>/g)?.map(n => n.replace(/<\/?absTime>/g, '')) || [];

            return rawPlates.map((plate, i) => ({
                ID: `LPR-${i}`,
                Name: plate,
                Date: rawTimes[i]?.split('T')[0] || "",
                Time: rawTimes[i]?.split('T')[1]?.split('Z')[0] || "",
                Detail: "Detección LPR"
            }));
        } catch (e: any) {
            console.error(`[Hikvision Log] LPR strategy failed: ${e.message}`);
        }

        return [];
    }

    private getNumericId(stringId: string): string {
        let hash = 0;
        for (let i = 0; i < stringId.length; i++) {
            const char = stringId.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return Math.abs(hash % 1000000).toString();
    }

    /**
     * Carga a una persona del padrón en un control de acceso Hikvision: su nombre, su tarjeta y
     * su cara.
     *
     * **Esto antes no cargaba ninguna cara y no se quejaba.** Dos defectos que se tapaban entre
     * sí (medidos el 19 y 20/11 contra el DS-KV9503 del lab y el DS-K1T343 de San Nicolás):
     *
     *  · La cara se mandaba a `/AccessControl/Face/Record` y a `/Snapshot/Face`, que en estos
     *    equipos no existen. El camino real es **PUT** `/Intelligent/FDLib/FDSetUp` multipart,
     *    con la persona YA creada (si no, `deviceUserNotExist`).
     *  · La foto sólo se bajaba `if (user.cara.startsWith("http"))`, y la cara de un residente se
     *    guarda como `face/abc.jpg` en MinIO. El `if` no entraba nunca.
     *
     * Y los dos errores terminaban en `.catch(() => {})`, así que la pantalla decía «sincronizado»
     * igual. Ahora devuelve QUÉ se hizo y QUÉ falló, porque «se cargó» y «se intentó» son cosas
     * distintas cuando de eso depende que alguien pueda entrar.
     *
     * El legajo (`employeeNo`) se elige midiendo, no inventando: ver `legajoParaEquipo`.
     */
    async syncUserWithFace(user: any, device: Device): Promise<void> {
        await this.sincronizarPersona(user, device);
    }

    /**
     * Qué número le corresponde a esta persona EN ESTE equipo.
     *
     * El número de la persona tiene que ser estable (si cambia, la próxima sincronización crea un
     * duplicado en vez de actualizar) y, a ser posible, reconocible (los equipos de San Nicolás
     * usan el número de unidad, y el cruce con el padrón se hace por ahí). Las dos cosas chocan,
     * así que se resuelve preguntándole al equipo:
     *
     *  1. Si el número histórico (el hash del id) YA existe en el equipo, es nuestro: se usa ese.
     *  2. Si no, y la persona tiene una tarjeta cuyo número está LIBRE en el equipo, se usa ese.
     *  3. Si no, el hash.
     *
     * Nunca se toma un número ocupado por otro: ahí no estaríamos actualizando a nadie, le
     * estaríamos cambiando el nombre a un vecino.
     */
    private async legajoParaEquipo(user: any, device: Device): Promise<string> {
        const hash = this.getNumericId(user.id);
        const existe = async (n: string) => {
            try {
                const r = await this.request("POST", "/ISAPI/AccessControl/UserInfo/Search?format=json", {
                    UserInfoSearchCond: { searchID: "oa-legajo", searchResultPosition: 0, maxResults: 1, EmployeeNoList: [{ employeeNo: n }] },
                }, device);
                return Number(r?.UserInfoSearch?.numOfMatches || 0) > 0;
            } catch { return false; }
        };
        if (await existe(hash)) return hash;
        const tag = (user.credentials || []).find((c: any) => c.type === "TAG" && /^[0-9]{1,16}$/.test(String(c.value || "")));
        if (tag && !(await existe(String(tag.value)))) return String(tag.value);
        return hash;
    }

    /** Lo de arriba, con el resultado a la vista. */
    async sincronizarPersona(user: any, device: Device): Promise<SyncPersona> {
        const d = { ip: device.ip, username: device.username, password: device.password, authType: device.authType, httpPort: device.httpPort };
        const legajo = await this.legajoParaEquipo(user, device);
        const r: SyncPersona = { legajo, persona: false, tarjetas: 0, rostro: false, avisos: [] };

        /* La persona. `Record` con un legajo que ya existe contesta `employeeNoAlreadyExist`: no
           es un error, es que había que modificar en vez de crear. */
        const alta = await altaUsuario(d, legajo, user.name);
        if (alta.ok) r.persona = true;
        else {
            const mod = await modificarUsuario(d, legajo, { nombre: user.name });
            if (mod.ok) r.persona = true;
            else r.avisos.push(`la persona no se pudo cargar: ${mod.error || alta.error}`);
        }

        for (const c of (user.credentials || []).filter((x: any) => x.type === "TAG" && x.value)) {
            const t = await altaTarjeta(d, legajo, String(c.value));
            if (t.ok) r.tarjetas++;
            else if (!/alreadyexist/i.test(t.error || "")) r.avisos.push(`la tarjeta ${c.value}: ${t.error}`);
            else r.tarjetas++;
        }

        if (user.cara) {
            const jpeg = await bytesDeImagen(user.cara);
            if (!jpeg) r.avisos.push("no se pudo leer la foto de la persona");
            else {
                const f = await altaRostro(d, legajo, user.name, jpeg);
                if (f.ok) r.rostro = true;
                else r.avisos.push(`el rostro: ${f.error}`);
            }
        }

        /* Se anota con qué número quedó cargada. Sin esto, la persona que OmniAccess acaba de
           empujar aparecía como «no figura en el padrón» en la base del propio lector, que es
           exactamente la pregunta que esa pantalla existe para contestar. Guarda el último
           número usado: si un equipo le tocara otro, el cruce igual tiene sus otras vías. */
        if (r.persona && user.id) {
            try {
                const { prisma } = await import("@/lib/prisma");
                if (user.legajoEquipos !== legajo) await prisma.user.update({ where: { id: user.id }, data: { legajoEquipos: legajo } });
            } catch { /* anotar el número no puede hacer fallar la carga, que ya pasó */ }
        }
        return r;
    }
}
