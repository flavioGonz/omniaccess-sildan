"use server";

import { prisma } from "@/lib/prisma";
import { matriculasParaCargar, listaParaMatricula } from "@/lib/lista-negra";
import { Device, DeviceBrand, DeviceDirection, DeviceType, AuthType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { HikvisionDriver } from "@/lib/drivers/HikvisionDriver";
import { uploadToS3 } from "@/lib/s3";
import { sinClaves } from "@/lib/equipo-publico";
import { olvidarPuertosHttp } from "@/lib/host-http";

async function saveFile(file: any, folder: string): Promise<string | null> {
    if (!file || typeof file === 'string' || !file.size) return null;
    try {
        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);
        const filename = `${folder}/${Date.now()}_${file.name.replace(/\s+/g, '_')}`;

        const fileUrl = await uploadToS3(buffer, filename, file.type || "image/jpeg", "lpr");
        return fileUrl;
    } catch (error) {
        console.error(`Error uploading file to S3 (${folder}):`, error);
        return null;
    }
}


/**
 * Campos propios de las camaras de seguimiento.
 *
 * Solo se toca lo que VIENE en el formulario. Antes se escribian los tres siempre, asi
 * que cualquier formulario que no los trajera —la ficha de una camara LPR, la de un
 * portero— le ponia rtspUrl en null a lo que hubiera guardado. Un formulario no dice
 * nada sobre los campos que no incluye, y tratar su silencio como un "borralo" es como
 * se pierde una configuracion sin que nadie toque nada.
 */
function camposSeguimiento(formData: FormData) {
    const datos: Record<string, unknown> = {};

    if (formData.has("rtspUrl")) {
        const rtsp = ((formData.get("rtspUrl") as string) || "").trim();
        datos.rtspUrl = rtsp || null;
    }
    if (formData.has("trackScene")) {
        const crudo = ((formData.get("trackScene") as string) || "").trim();
        const n = crudo === "" ? null : Number(crudo);
        datos.trackScene = n != null && !Number.isNaN(n) ? n : null;
    }
    if (formData.has("trackEnabled")) {
        datos.trackEnabled = (formData.get("trackEnabled") as string) !== "false";
    }
    /*
     * Como se entera la pasarela de que paso un vehiculo.
     *
     *   escena  lo decide ffmpeg mirando cambiar la imagen. Anda con cualquier camara,
     *           incluso una sin una sola analitica, y por eso es el unico modo que
     *           siempre esta disponible. Tambien es el mas caro: cada rafaga de cuadros
     *           sale de una sospecha, no de un hecho.
     *   linea   la camara avisa cuando algo cruzo la linea que le dibujaron. El disparo
     *           es el instante del cruce y entre auto y auto la GPU queda en reposo.
     *   zona    igual, pero con una region en vez de una linea.
     *   omnivision  dispara cuando OmniVision abre la pista de un vehiculo en esa camara.
     *           Para las que solo dan RTSP (la LPR Interior): la escena se despertaba con
     *           cualquier cosa y abria rafagas sin chapa, y OmniVision ya sabe que ahi paso
     *           un auto. Los vehiculos estacionados no disparan.
     *
     * Son los valores que entiende el worker (ver porAviso en tracking-worker.js);
     * "camara" se acepta por las camaras que ya estaban cargadas con ese nombre. Un valor
     * que no sea ninguno de esos cae en escena, que es el que funciona en todos lados.
     */
    if (formData.has("trackTrigger")) {
        const t = ((formData.get("trackTrigger") as string) || "").trim();
        datos.trackTrigger = ["escena", "linea", "zona", "camara", "omnivision"].includes(t) ? t : "escena";
    }
    /*
     * Que mira la camara interior: una calle de adentro (lo normal) o un acceso.
     *
     * Viene como un solo valor del formulario —"INTERNA", "ENTRY" o "EXIT"— porque para
     * quien la carga es UNA pregunta ("que mira esta camara"), no dos. Si mira un acceso,
     * `direction` toma ese sentido y la camara aparece en el monitor LPR como una lectora
     * mas; sigue siendo LPR_INTERIOR y el contenedor la sigue leyendo por RTSP.
     */
    if (formData.has("trackAcceso")) {
        const v = ((formData.get("trackAcceso") as string) || "").trim();
        const acceso = v === "ENTRY" || v === "EXIT";
        datos.trackAcceso = acceso;
        if (acceso) datos.direction = v;
    }
    return datos;
}

/**
 * El puerto HTTP/ISAPI que vino en el formulario (lib/host-http). `undefined` = el formulario no lo
 * trae (otras pantallas llaman a updateDevice): no se toca. Vacío u 80 = el de siempre (null).
 */
function puertoHttpDe(formData: FormData): number | null | undefined {
    if (!formData.has("httpPort")) return undefined;
    const n = parseInt(String(formData.get("httpPort") || ""));
    return n > 0 && n < 65536 && n !== 80 ? n : null;
}

export async function createDevice(formData: FormData) {
    const name = formData.get("name") as string;
    const ip = formData.get("ip") as string;
    const brand = formData.get("brand") as DeviceBrand;
    const deviceType = formData.get("deviceType") as DeviceType;
    const direction = formData.get("direction") as DeviceDirection;
    const location = formData.get("location") as string;
    const username = formData.get("username") as string;
    const password = formData.get("password") as string;
    let authType = formData.get("authType") as AuthType;
    const mac = formData.get("mac") as string;
    const portNum = parseInt(String(formData.get("port") || "")) || null;
    const groupId = formData.get("groupId") as string;
    // Hikvision LPR: por defecto DIGEST (evita snapshot 502 por Basic)
    if (brand === "HIKVISION" && (deviceType as any) === "LPR_CAMERA" && !authType) authType = "DIGEST" as AuthType;

    // Custom images
    const modelPhotoFile = formData.get("modelPhoto") as File;
    const brandLogoFile = formData.get("brandLogo") as File;

    const modelPhoto = await saveFile(modelPhotoFile, "devices");
    const brandLogo = await saveFile(brandLogoFile, "brands");

    const newDevice = await prisma.device.create({
        data: {
            name,
            ip,
            brand,
            deviceType,
            direction,
            location,
            username,
            password,
            authType,
            mac,
            port: portNum,
            httpPort: puertoHttpDe(formData) ?? null,
            modelPhoto,
            brandLogo,
            deviceModel: formData.get("deviceModel") as string,
            ...camposSeguimiento(formData),
            accessGroups: groupId && groupId !== "none" ? {
                connect: { id: groupId }
            } : undefined
        },
    });
    olvidarPuertosHttp();

    // Automatic sync on add
    try {
        const { syncHardwareLogs } = await import("@/app/actions/deviceMemory");
        await syncHardwareLogs(newDevice.id);
    } catch (err) {
        console.error("Auto-sync failed on device creation:", err);
    }

    // Auto-registrar el stream en go2rtc (LPR Hikvision)
    try {
        const { syncLprStream } = await import("@/lib/go2rtc-sync");
        await syncLprStream(newDevice as any);
    } catch (err) {
        console.error("go2rtc sync failed on create:", err);
    }

    // Puesta a punto automatica (config rapida): hora, HTTP host->server, ANPR, codec H264, stream.
    // Las matriculas NO aca (puede tardar): se cargan con el boton "Poner a punto".
    if (newDevice.brand === "HIKVISION" && (newDevice.deviceType as any) === "LPR_CAMERA" && formData.get("puestaManual") !== "1") {
        try { const { provisionLprDevice } = await import("@/app/actions/provision"); await provisionLprDevice(newDevice.id, false); }
        catch (err) { console.error("auto-provision failed on create:", err); }
    }

    revalidatePath("/admin/devices");
    /* El id vuelve porque el alta no termina al guardar: termina cuando alguien vio el
       equipo contestar. Y el video sale de go2rtc, que lo conoce por el id recién creado. */
    return { ok: true, id: newDevice.id };
}

export async function updateDevice(id: string, formData: FormData) {
    const name = formData.get("name") as string;
    const ip = formData.get("ip") as string;
    const brand = formData.get("brand") as DeviceBrand;
    const deviceType = formData.get("deviceType") as DeviceType;
    const direction = formData.get("direction") as DeviceDirection;
    const location = formData.get("location") as string;
    const username = formData.get("username") as string;
    const password = formData.get("password") as string;
    let authType = formData.get("authType") as AuthType;
    const mac = formData.get("mac") as string;
    const portNum = parseInt(String(formData.get("port") || "")) || null;
    if (brand === "HIKVISION" && (deviceType as any) === "LPR_CAMERA" && !authType) authType = "DIGEST" as AuthType;

    // Custom images
    const modelPhotoFile = formData.get("modelPhoto") as File;
    const brandLogoFile = formData.get("brandLogo") as File;

    const modelPhoto = await saveFile(modelPhotoFile, "devices");
    const brandLogo = await saveFile(brandLogoFile, "brands");

    const deviceModel = formData.get("deviceModel") as string;

    /*
     * Cambiar el tipo se puede (una cámara importada como común que en realidad es LPR), pero
     * sólo dentro de la familia de las cámaras: un grabador no se vuelve cámara ni al revés —
     * sus campos, sus canales y lo que cuelga de él no tienen equivalente. El formulario no lo
     * ofrece; esto es para que tampoco se pueda por error o a mano.
     */
    const CAMARAS = ["LPR_CAMERA", "LPR_INTERIOR", "CAMERA"];
    const antes = await prisma.device.findUnique({ where: { id }, select: { deviceType: true, username: true, password: true } });
    if (antes && deviceType && antes.deviceType !== deviceType && !(CAMARAS.includes(String(antes.deviceType)) && CAMARAS.includes(String(deviceType)))) {
        throw new Error(`No se puede cambiar un ${antes.deviceType} por un ${deviceType}: sólo se cambia entre tipos de cámara.`);
    }
    const seguimiento = camposSeguimiento(formData);
    // Sólo la cámara de seguimiento le pide cuadros a la pasarela: al dejar de serlo, se apaga.
    // (Un portero también puede leer matrículas: se prende en su ficha, actions/portero.ts, y guardar no se lo apaga.)
    if (deviceType && !["LPR_INTERIOR", "DOOR_INTERCOM", "ACCESS_CONTROL"].includes(String(deviceType))) (seguimiento as any).trackEnabled = false;

    await prisma.device.update({
        where: { id },
        data: {
            name,
            ip,
            brand,
            deviceType,
            direction,
            location,
            // Vacío = no se tocó: el formulario recibe la clave aparte (getCredencialesDispositivo)
            // y, si no llegó, guardar no tiene que borrarla.
            ...(username ? { username } : {}),
            ...(password ? { password } : {}),
            authType,
            mac,
            port: portNum,
            ...(puertoHttpDe(formData) !== undefined ? { httpPort: puertoHttpDe(formData) } : {}),
            deviceModel,
            ...seguimiento,
            ...(modelPhoto && { modelPhoto }),
            ...(brandLogo && { brandLogo }),
        },
    });
    olvidarPuertosHttp();

    // Auto-registrar/actualizar el stream en go2rtc (LPR Hikvision)
    try {
        const { syncLprStream } = await import("@/lib/go2rtc-sync");
        // Las camaras interiores se registran por su rtspUrl, asi que hay que pasarla.
        await syncLprStream({ id, ip, username: username || antes?.username, password: password || antes?.password, brand, deviceType, ...camposSeguimiento(formData) } as any);
    } catch (err) {
        console.error("go2rtc sync failed on update:", err);
    }

    revalidatePath("/admin/devices");
}

/**
 * Borrar un equipo: de todos lados, no sólo su fila (lib/borrar-equipo). Pide el permiso
 * Dispositivos: antes no pedía nada.
 */
export async function deleteDevice(id: string): Promise<{ success: boolean; error?: string }> {
    const { getSession } = await import("@/app/actions/auth");
    const { permisosDeSesion } = await import("@/lib/permisos");
    const s: any = await getSession().catch(() => null);
    if (!s || !permisosDeSesion(s).includes("dispositivos.editar")) return { success: false, error: "Hace falta el permiso Editar dispositivos para borrar equipos." };
    const { borrarEquipoDeTodo } = await import("@/lib/borrar-equipo");
    const r = await borrarEquipoDeTodo(id, String(s.name || s.sub || "panel"));
    revalidatePath("/admin/devices");
    return r.ok ? { success: true } : { success: false, error: r.error };
}

export async function getDevices() {
    // El número de inventario se reparte acá, al listar: ver lib/numero-equipo-db.
    await import("@/lib/numero-equipo-db").then((m) => m.asegurarNumeros()).catch(() => 0);
    const equipos = await prisma.device.findMany({
        orderBy: { createdAt: 'desc' },
        // Los grupos vienen con el equipo porque son la respuesta a "quien puede pasar por
        // aca", que es media pantalla de /admin/devices y no se podia contestar sin esto.
        include: { accessGroups: { select: { id: true, name: true } } },
    });
    // Sin usuario, clave ni RTSP: esta lista la piden el monitor LPR, Usuarios, Vehículos y la
    // pantalla del mapa (/api/monitor/mapa, con enlace de pantalla). Ver lib/equipo-publico.
    return equipos.map(sinClaves);
}

/**
 * Las credenciales de UN equipo, para editarlo. Sólo con el permiso Dispositivos: es la única
 * pantalla que las muestra, y antes viajaban en getDevices a todas las que listan equipos.
 */
export async function getCredencialesDispositivo(id: string): Promise<{ username: string | null; password: string | null; rtspUrl: string | null } | null> {
    const { getSession } = await import("@/app/actions/auth");
    const { permisosDeSesion } = await import("@/lib/permisos");
    const s: any = await getSession().catch(() => null);
    if (!s || !permisosDeSesion(s).includes("dispositivos.editar")) return null;
    return prisma.device.findUnique({ where: { id }, select: { username: true, password: true, rtspUrl: true } });
}

/** Los equipos apagados por su área (lib/apagado): las pantallas que listan cámaras los dejan afuera. */
export async function getEquiposApagados(): Promise<string[]> {
    const { equiposApagados } = await import("@/lib/apagado");
    return [...(await equiposApagados().catch(() => new Set<string>()))];
}

export async function getDevicesCount() {
    return await prisma.device.count();
}

export async function testDeviceConnection(id: string) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device) {
            return { success: false, message: "Device not found" };
        }

        if (device.brand === "HIKVISION") {
            try {
                const driver = new HikvisionDriver();
                // We'll use getPlates as a proxy for connection test
                const plates = await driver.getPlates(device);
                await prisma.device.update({
                    where: { id },
                    data: { lastOnlinePull: new Date() }
                });
                return {
                    success: true,
                    message: "Conectado a Hikvision",
                    details: `Placas en memoria: ${plates.length}`
                };
            } catch (error: any) {
                return {
                    success: false,
                    message: error.message || "Connection failed"
                };
            }
        }

        if (device.brand === "AKUVOX") {
            try {
                const { AkuvoxDriver } = await import("@/lib/drivers/AkuvoxDriver");
                const driver = new AkuvoxDriver();
                // We use any as any to access the private request for testing, 
                // or just use getDeviceStats. Let's use getDeviceStats as a proxy for connection.
                const stats = await driver.getDeviceStats(device);
                await prisma.device.update({
                    where: { id },
                    data: { lastOnlinePull: new Date() }
                });

                return {
                    success: true,
                    message: "Conectado a Akuvox",
                    details: `Identidades detectadas: ${stats.faces + stats.tags}`
                };
            } catch (error: any) {
                return {
                    success: false,
                    message: `Akuvox Error: ${error.message}`,
                };
            }
        }
        return { success: false, message: "Prueba de conexión no implementada para esta marca" };
    } catch (error: any) {
        return {
            success: false,
            message: error.message || "Error al intentar conectar",
            details: error.response?.data ? JSON.stringify(error.response.data) : "Timeout o IP no alcanzable"
        };
    }
}

/**
 * Lo que «Comprobar» leyó del equipo, guardado en el momento (26/11). Nico: «el botón de comprobar
 * debe guardar los datos comprobados cuando se obtienen». Antes el modelo, la MAC y el firmware
 * quedaban en la pantalla y se perdían si se cerraba la ficha sin «Guardar cambios». Sólo se
 * escribe lo que vino (un campo vacío no borra el guardado) y nunca el nombre ni las credenciales:
 * eso sigue siendo del formulario.
 */
export async function guardarComprobado(id: string, datos: { mac?: string | null; deviceModel?: string | null; firmware?: string | null; authType?: string | null }) {
    const { getSession } = await import("@/app/actions/auth");
    const { permisosDeSesion } = await import("@/lib/permisos");
    const s: any = await getSession().catch(() => null);
    if (!s || !permisosDeSesion(s).includes("dispositivos.editar")) return { ok: false, error: "Hace falta el permiso Editar dispositivos." };
    const limpio = (v?: string | null) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : undefined);
    const auth = datos.authType === "DIGEST" || datos.authType === "BASIC" || datos.authType === "NONE" ? (datos.authType as AuthType) : undefined;
    await prisma.device.update({ where: { id }, data: { mac: limpio(datos.mac), deviceModel: limpio(datos.deviceModel), firmware: limpio(datos.firmware), authType: auth, comprobadoAt: new Date() } });
    return { ok: true };
}

/**
 * Lo que el calibrador único necesita saber de un equipo para decidir qué módulos ofrece (26/11):
 * tipo, marca, modos y si tiene video. Los que lo abren a veces pasan un objeto recortado (el
 * monitor de intrusión manda id, nombre y tipo): el calibrador pregunta acá y no adivina.
 */
export async function equipoParaCalibrar(id: string) {
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession())) return null;
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, name: true, deviceType: true, brand: true, deviceModel: true, direction: true, trackAcceso: true, lprVerifica: true, lprAbre: true, intrusionModo: true, ip: true, rtspUrl: true } });
    if (!d) return null;
    const { rtspUrl, ...resto } = d;
    return { ...resto, deviceType: String(d.deviceType), brand: String(d.brand), direction: String(d.direction), tieneRtsp: !!rtspUrl };
}

export async function probeDeviceInfo(input: { ip: string; username?: string; password?: string; authType?: string; brand?: string; }) {
    const ip = (input.ip || "").trim();
    if (!ip) return { ok: false, error: "IP requerida" };
    const brand = (input.brand || "HIKVISION").toUpperCase();
    if (brand === "DAHUA") {
        const probar = async (username: string, password: string): Promise<any> => {
            // Dahua: RPC2 (lo mismo que usa su web). Modelo, firmware, serie, nombre y MAC.
            try {
                const { rpc2Sesion, rpc2Varios } = await import("@/lib/dahua-rpc2");
                const sesion = await rpc2Sesion({ ip, username, password }, 7000);
                try {
                    const r = await rpc2Varios(sesion, { tipo: ["magicBox.getDeviceType"], ver: ["magicBox.getSoftwareVersion"], sn: ["magicBox.getSerialNo"], nombre: ["magicBox.getMachineName"], red: ["netApp.getNetInterfaces"] });
                    const eth = (r.red?.netInterface || []).find((n: any) => n.ConnStatus === "Connected") || (r.red?.netInterface || [])[0];
                    return { ok: true, online: true, authType: "DIGEST", model: r.tipo?.type || "", firmwareVersion: r.ver?.version?.Version || "", serialNumber: r.sn?.sn || "", deviceName: r.nombre?.name || "", macAddress: eth?.PhysicalAddress || "" };
                } finally { await sesion.close(); }
            } catch (e: any) {
                // Fallback CGI (equipos viejos sin RPC2)
                try {
                    const { authenticatedRequest } = await import("@/lib/digest-auth");
                    const dev: any = { ip, username, password, authType: "DIGEST" };
                    const tipo = String(await authenticatedRequest("GET", "/cgi-bin/magicBox.cgi?action=getDeviceType", dev, { responseType: "text", timeout: 6000 }));
                    const ver = String(await authenticatedRequest("GET", "/cgi-bin/magicBox.cgi?action=getSoftwareVersion", dev, { responseType: "text", timeout: 6000 }).catch(() => ""));
                    const sn = String(await authenticatedRequest("GET", "/cgi-bin/magicBox.cgi?action=getSerialNo", dev, { responseType: "text", timeout: 6000 }).catch(() => ""));
                    return { ok: true, online: true, authType: "DIGEST", model: (/type=(.+)/.exec(tipo)?.[1] || "").trim(), firmwareVersion: (/version=([^,\r\n]+)/.exec(ver)?.[1] || "").trim(), serialNumber: (/sn=(.+)/.exec(sn)?.[1] || "").trim(), macAddress: "" };
                } catch (e2: any) {
                    const m = String(e?.message || e2?.message || "");
                    return { ok: false, online: false, authError: /incorrect|401|Invalid Authority|password|locked/i.test(m), error: /incorrect|401|Invalid Authority/i.test(m) ? "El equipo respondió pero no acepta ese usuario y contraseña" : m || "Sin respuesta (revisá IP/credenciales)" };
                }
            }
        };
        const r1 = await probar(input.username || "admin", input.password || "");
        if (r1.ok) return r1;
        // Una cámara que graba en un NVR Dahua: el NVR sabe con qué usuario y clave entra a
        // ella (suelen no ser las del NVR, que son las que se copian al importar).
        try {
            const { camaraSegunNvr } = await import("@/lib/camara-desde-nvr");
            const n = await camaraSegunNvr(ip);
            if (n) {
                if (n.username && (n.username !== input.username || n.password !== input.password)) {
                    const r2 = await probar(n.username, n.password);
                    if (r2.ok) return { ...r2, credenciales: { username: n.username, password: n.password }, nota: `Respondió con el usuario y la clave que usa ${n.nvrNombre} para esta cámara. Guardá para quedarte con esas.` };
                }
                return { ok: true, online: null, viaNvr: true, authType: "DIGEST", model: n.model, firmwareVersion: n.firmwareVersion, serialNumber: n.serialNumber, macAddress: n.macAddress, deviceName: n.deviceName,
                    nota: `La cámara no aceptó las credenciales; los datos son los que informa ${n.nvrNombre}, que sí la ve.` };
            }
        } catch { /* sin NVR Dahua o no respondió: queda el error original */ }
        return r1;
    }
    if (brand === "GRANDSTREAM") {
        // Portero IP Grandstream GDS: la detección hace el login challenge/response de su
        // HTTP API. Si entra, las credenciales y la IP son correctas y el servidor lo alcanza.
        // El GDS devuelve su config por P-parámetros (no por tags con nombre), así que no se
        // autocompleta modelo/MAC acá; el modelo queda como el del equipo (GDS37xx).
        try {
            const { GrandstreamDriver } = await import("@/lib/drivers/GrandstreamDriver");
            const drv = new GrandstreamDriver();
            const dev: any = { ip, username: input.username || "admin", password: input.password || "", deviceModel: null };
            const r = await drv.probarConexion(dev);
            if (r.ok) return { ok: true, online: true, authType: "NONE", model: r.modelo || "Grandstream GDS", firmwareVersion: r.version || "", macAddress: "" };
            const m = String(r.error || "");
            const authError = /rechazad|credencial|ResCode|usuario|contrase/i.test(m);
            return { ok: false, online: false, authError, error: authError ? "El equipo respondió pero no acepta ese usuario y contraseña" : (m || "Sin respuesta (revisá IP/credenciales)") };
        } catch (e: any) {
            return { ok: false, error: e?.message || "Sin respuesta" };
        }
    }
    if (brand !== "HIKVISION") return { ok: false, error: `Autodetección no disponible para ${brand}` };
    const driver = new HikvisionDriver();
    const order = (input.authType || "DIGEST").toUpperCase() === "BASIC" ? ["BASIC", "DIGEST"] : ["DIGEST", "BASIC"];
    let lastErr = "";
    for (const a of order) {
        try {
            const dev: any = { ip, username: input.username || "admin", password: input.password || "", authType: a };
            const info = await driver.getDeviceInfo(dev);
            if (info && (info.model || info.macAddress || info.serialNumber)) {
                return { ok: true, online: true, authType: a, ...info };
            }
        } catch (e: any) {
            lastErr = e?.message || String(e);
        }
    }
    return { ok: false, online: false, error: lastErr || "Sin respuesta ISAPI (revisa IP/credenciales)" };
}

export async function triggerDeviceRelay(id: string) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device) return { success: false, message: "Dispositivo no encontrado" };

        if (device.brand === "AKUVOX") {
            const { AkuvoxDriver } = await import("@/lib/drivers/AkuvoxDriver");
            const driver = new AkuvoxDriver();
            await driver.triggerRelay(device);
            return { success: true, message: "Relé activado" };
        }

        if (device.brand === "HIKVISION") {
            const driver = new HikvisionDriver();
            // abrirRele dice si el equipo aceptó (triggerRelay se traga el error): «enviado» a una
            // puerta que no abrió es peor que decir que no se pudo.
            const r = await driver.abrirRele(device);
            const que = HikvisionDriver.abrePorCerradura(device) ? "la cerradura" : "el relé";
            return r.ok ? { success: true, message: `El equipo aceptó abrir ${que}` } : { success: false, message: `No abrió ${que}: ${r.error}` };
        }

        return { success: false, message: "Marca no compatible con disparo remoto" };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}
export async function getDeviceStats(id: string) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device) return { faces: 0, tags: 0, plates: 0 };

        if (device.brand === "AKUVOX") {
            const { AkuvoxDriver } = await import("@/lib/drivers/AkuvoxDriver");
            const driver = new AkuvoxDriver();
            const stats = await driver.getDeviceStats(device);
            // Non-blocking update
            prisma.device.update({ where: { id }, data: { lastOnlinePull: new Date() } }).catch(() => { });
            return { ...stats, plates: 0 };
        }

        if (device.brand === "HIKVISION") {
            const driver = new HikvisionDriver();
            const plates = await driver.getPlates(device);
            // Non-blocking update
            prisma.device.update({ where: { id }, data: { lastOnlinePull: new Date() } }).catch(() => { });
            return { faces: 0, tags: 0, plates: plates.length };
        }

        return { faces: 0, tags: 0, plates: 0 };
    } catch (error) {
        return { faces: 0, tags: 0, plates: 0 };
    }
}

/**
 * Deja la cámara igual a la base: borra su lista y la vuelve a cargar.
 *
 * ── QUÉ ESTABA MAL: EL TABLERO CONTABA INTENTOS, NO RESULTADOS ───────────────────────
 *
 * Decía siempre «N exitosas, 0 fallidas». Siempre, pasara lo que pasara. Por dos razones
 * encadenadas:
 *
 * 1. `upsertCredential` se tragaba el error y devolvía normalmente (ya arreglado, ver el
 *    comentario en HikvisionDriver), así que el `catch` de este bucle no se ejecutaba
 *    nunca y `failCount` valía cero por construcción.
 * 2. Aunque hubiera fallado, `successCount++` cuenta **llamadas que volvieron**, no
 *    matrículas que quedaron en la cámara. Son dos cosas distintas y sólo una le importa
 *    al operador.
 *
 * Y lo peligroso es el orden: la lista se borra PRIMERO. Cámara vacía + todas las cargas
 * fallando + «412 exitosas, 0 fallidas» es un barrio entero sin acceso por matrícula, con
 * la pantalla diciendo que salió bien.
 *
 * ── CÓMO QUEDA: SE PREGUNTA A LA CÁMARA ──────────────────────────────────────────────
 *
 * Al terminar se le vuelve a leer la lista al equipo. Eso convierte el informe de «lo que
 * creo que hice» en «lo que el equipo tiene», que es lo único que se puede afirmar. Si esa
 * lectura tampoco se puede hacer, se dice — no se rellena con el conteo optimista.
 *
 * Y el caso catastrófico —se borró y no entró nada— tiene su propio mensaje, porque no es
 * «una sincronización con errores»: es una cámara que quedó vacía y hay que atender ya.
 */
export async function syncPlatesToDevice(deviceId: string) {
    try {
        const device = await prisma.device.findUnique({ where: { id: deviceId } });
        if (!device || device.brand !== "HIKVISION") {
            return { success: false, message: "Dispositivo no compatible para sincronización LPR" };
        }

        // Cada matrícula con SU lista: las credenciales a la blanca, la lista negra a la
        // negra. Antes iban todas las credenciales a la blanca, incluidas las de lista negra.
        const plates = await matriculasParaCargar();
        const driver = new HikvisionDriver();

        /* Si el borrado falla, la cámara conserva lo que tenía y esto pasa a ser un
           agregado, no un espejo. Cambia lo que se puede afirmar después, así que se
           recuerda en vez de sólo escribirlo en la consola. */
        let vaciada = true;
        let motivoVaciado = "";
        try {
            await driver.clearWhiteList(device);
        } catch (e: any) {
            vaciada = false;
            motivoVaciado = e?.message || String(e);
        }

        const fallidas: { plate: string; error: string }[] = [];
        let enviadas = 0;

        for (const plate of plates) {
            try {
                await driver.addPlateToCamera(device, plate.plate, plate.lista);
                enviadas++;
            } catch (err: any) {
                fallidas.push({ plate: plate.plate, error: `No se pudo cargar la matrícula ${plate.plate} en ${device.ip}: ${err?.message || String(err)}` });
            }
        }

        /* La verificación: qué tiene la cámara AHORA. */
        let enElEquipo: number | null = null;
        try {
            enElEquipo = (await driver.getPlatesFromCamera(device)).length;
        } catch {
            enElEquipo = null;
        }

        revalidatePath("/admin/devices");

        const total = plates.length;
        const vacia = enElEquipo === 0 && total > 0;

        /* El peor caso primero, y nombrado por lo que es. */
        if (vaciada && vacia) {
            return {
                success: false,
                critico: true,
                message: `LA CÁMARA QUEDÓ VACÍA. Se borró su lista y no entró ninguna de las ${total} matrículas`
                    + `${fallidas[0] ? ` (${fallidas[0].error})` : ""}. Nadie puede entrar por matrícula por esta cámara.`,
                total, enviadas, fallidas: fallidas.length, enElEquipo,
            };
        }

        if (fallidas.length) {
            const muestra = fallidas.slice(0, 3).map((f) => f.plate).join(", ");
            return {
                success: false,
                message: `${fallidas.length} de ${total} matrículas no entraron (${muestra}${fallidas.length > 3 ? "…" : ""}). `
                    + (enElEquipo != null ? `La cámara tiene ${enElEquipo}.` : "No se pudo leer la lista de la cámara para verificar.")
                    + (vaciada ? "" : ` Además no se pudo borrar la lista previa (${motivoVaciado}), así que puede haber matrículas viejas.`),
                total, enviadas, fallidas: fallidas.length, enElEquipo,
            };
        }

        /* Sin fallas, pero la verificación puede contradecir igual: si la cámara reporta
           menos de lo enviado, algo se perdió en silencio del otro lado. */
        if (enElEquipo != null && enElEquipo < total) {
            return {
                success: false,
                message: `Se enviaron ${total} matrículas sin error, pero la cámara reporta ${enElEquipo}. `
                    + `Faltan ${total - enElEquipo} y el equipo no avisó de ninguna.`,
                total, enviadas, fallidas: 0, enElEquipo,
            };
        }

        return {
            success: true,
            message: enElEquipo != null
                ? `${enElEquipo} matrículas en la cámara.`
                : `${total} matrículas enviadas sin error (no se pudo leer la lista para verificar).`,
            total, enviadas, fallidas: 0, enElEquipo,
        };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

export async function getDevicePlates(id: string) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device || device.brand !== "HIKVISION") {
            return { success: false, message: "Dispositivo no compatible", data: [] };
        }

        const driver = new HikvisionDriver();
        const plates = await driver.getPlatesFromCamera(device);

        return { success: true, data: plates };
    } catch (error: any) {
        return { success: false, message: error.message, data: [] };
    }
}

export async function getDevicePlatesPage(id: string, searchId: string, start: number) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device || device.brand !== "HIKVISION") {
            return { success: false, message: "Dispositivo no compatible" };
        }

        const driver = new HikvisionDriver();
        const result = await driver.getPlatesPage(device, searchId, start);

        return { success: true, ...result };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

export async function addDevicePlate(id: string, plate: string) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device || device.brand !== "HIKVISION") {
            return { success: false, message: "Dispositivo no compatible" };
        }

        const driver = new HikvisionDriver();
        await driver.addPlateToCamera(device, plate, await listaParaMatricula(plate));

        return { success: true, message: `Matrícula ${plate} añadida correctamente a la cámara.` };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

export async function importPlateBatch(id: string, plates: string[]) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device) return { success: false, message: "Dispositivo no encontrado" };

        let importedCount = 0;

        // Prefetch all existing credentials and vehicles in batch to avoid N+1
        const normalizedPlates = plates
            .map(p => p.trim().toUpperCase().replace(/[^A-Z0-9]/g, ""))
            .filter(p => p.length >= 3);
        const [existingCreds, existingVehicles] = await Promise.all([
            prisma.credential.findMany({
                where: { type: 'PLATE', value: { in: normalizedPlates } }
            }),
            prisma.vehicle.findMany({
                where: { plate: { in: normalizedPlates } }
            })
        ]);
        const credMap = new Map(existingCreds.map(c => [c.value, c]));
        const vehicleMap = new Map(existingVehicles.map(v => [v.plate, v]));

        for (const rawPlate of plates) {
            // Normalización
            const plateNum = rawPlate.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
            if (!plateNum || plateNum.length < 3) continue;

            // Use prefetched data instead of per-iteration queries
            const existingCred = credMap.get(plateNum) || null;
            const existingVehicle = vehicleMap.get(plateNum) || null;

            let userId = existingCred?.userId || existingVehicle?.userId;

            // Si no existe usuario asociado, creamos uno nuevo específico para esta matrícula
            if (!userId) {
                try {
                    const newUser = await prisma.user.create({
                        data: {
                            name: `Usuario ${plateNum}`,
                            dni: `IMP-${plateNum}`, // Generamos un ID único basado en la matrícula
                            phone: "N/A",
                            role: 'RESIDENT'
                        }
                    });
                    userId = newUser.id;
                    importedCount++;
                } catch (userError) {
                    console.error(`Error creando usuario para placa ${plateNum}`, userError);
                    // Si falla por unique constraint (ej. DNI duplicado por alguna razón), 
                    // intentamos buscar si ya existe un usuario con ese DNI para vincularlo (fallback)
                    const fallbackUser = await prisma.user.findFirst({ where: { dni: `IMP-${plateNum}` } });
                    if (fallbackUser) userId = fallbackUser.id;
                    else continue; // Si falla fatalmente, saltamos
                }
            }

            // Asegurar Credencial
            if (!existingCred && userId) {
                await prisma.credential.create({
                    data: {
                        type: 'PLATE',
                        value: plateNum,
                        userId: userId,
                        notes: `Importado de ${device.name}`
                    }
                });
            }

            // Asegurar Ficha Vehicular
            if (!existingVehicle && userId) {
                await prisma.vehicle.create({
                    data: {
                        plate: plateNum,
                        userId: userId,
                        brand: "LPR",
                        model: "IMPORTADO",
                        notes: `Sincro Hardware ${device.name}`
                    }
                });
            }
        }

        // Revalidar todas las rutas relacionadas
        revalidatePath("/admin/vehicles");
        revalidatePath("/admin/credentials");
        revalidatePath("/admin/devices");
        revalidatePath("/admin/dashboard");

        return { success: true, count: importedCount };
    } catch (error: any) {
        console.error("[ImportBatch] Error:", error);
        return { success: false, message: error.message };
    }
}

export async function getPlatesEnrichment() {
    try {
        // Query the latest 1000 events with plate info
        const events = await prisma.accessEvent.findMany({
            where: {
                plateNumber: { not: null },
                details: { contains: "Marca:" }
            },
            orderBy: { timestamp: "desc" },
            take: 2000
        });

        const enrichment: Record<string, { brand: string, color: string, model: string }> = {};

        events.forEach(event => {
            if (!event.plateNumber) return;
            const plate = event.plateNumber.toUpperCase();
            if (enrichment[plate]) return; // Already have latest

            const details = event.details || "";
            // Extract: Marca: Mitsubishi, Modelo: Unknown, Color: Gris, Tipo: Unknown, Source: Camera
            const brandMatch = details.match(/Marca:\s*(.*?),/);
            const modelMatch = details.match(/Modelo:\s*(.*?),/);
            const colorMatch = details.match(/Color:\s*(.*?),/);

            enrichment[plate] = {
                brand: brandMatch ? brandMatch[1].trim() : "Unknown",
                model: modelMatch ? modelMatch[1].trim() : "Unknown",
                color: colorMatch ? colorMatch[1].trim() : "Unknown"
            };
        });

        return enrichment;
    } catch (error) {
        console.error("Enrichment error:", error);
        return {};
    }
}

export async function getLprSyncMap() {
    try {
        const devices = await prisma.device.findMany({
            where: { deviceType: 'LPR_CAMERA' }
        });

        const syncMap: Record<string, string[]> = {};
        const driver = new HikvisionDriver();

        // Normalize helper
        const normalize = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

        await Promise.all(devices.map(async (device) => {
            if (device.brand === 'HIKVISION') {
                try {
                    // We use getPlatesPage with a large max or just getPlates if it exists
                    const plates = await driver.getPlates(device);
                    plates.forEach(p => {
                        const plate = normalize(p);
                        if (!plate) return;
                        if (!syncMap[plate]) syncMap[plate] = [];
                        if (!syncMap[plate].includes(device.name)) {
                            syncMap[plate].push(device.name);
                        }
                    });
                } catch (err) {
                    console.error(`Error fetching plates from ${device.name}:`, err);
                }
            }
        }));

        return syncMap;
    } catch (error) {
        console.error("Global Sync Map error:", error);
        return {};
    }
}

export async function importFaceBatch(id: string, faces: any[]) {
    try {
        const device = await prisma.device.findUnique({ where: { id } });
        if (!device) return { success: false, message: "Dispositivo no encontrado" };

        let importedCount = 0;
        let failedCount = 0;

        // Prefetch all users by DNI and name in batch to avoid N+1
        const faceIds = faces.map(f => f.UserID || f.ID).filter(Boolean);
        const faceNames = faces.map(f => f.Name).filter(n => n && n.length > 3);
        const [usersByDni, usersByName] = await Promise.all([
            prisma.user.findMany({ where: { dni: { in: faceIds } } }),
            faceNames.length > 0
                ? prisma.user.findMany({ where: { name: { in: faceNames, mode: 'insensitive' } } })
                : Promise.resolve([])
        ]);
        const dniMap = new Map(usersByDni.map(u => [u.dni, u]));
        const nameMap = new Map(usersByName.map(u => [u.name?.toLowerCase(), u]));

        for (const face of faces) {
            // face object is { UserID, Name, FaceUrl, ... }
            const userId = face.UserID || face.ID; // Usually employeeNo or ID
            const name = face.Name || `Usuario ${userId}`;

            if (!userId) continue;

            // Use prefetched maps instead of per-iteration queries
            let user = dniMap.get(userId) || null;

            // Fallback: Check by exact name match if ID didn't match and name is substantial
            if (!user && name && name.length > 3) {
                user = nameMap.get(name.toLowerCase()) || null;
            }

            if (!user) {
                try {
                    user = await prisma.user.create({
                        data: {
                            name: name,
                            dni: userId,
                            phone: "N/A",
                            role: 'RESIDENT',
                            cara: face.FaceUrl || null // Use URL if available
                        }
                    });
                    importedCount++;
                } catch (userError) {
                    console.error(`Error creating user for face ${name}`, userError);
                    failedCount++;
                    continue;
                }
            } else {
                // Update face URL if missing
                if (!user.cara && face.FaceUrl) {
                    await prisma.user.update({
                        where: { id: user.id },
                        data: { cara: face.FaceUrl }
                    });
                }
            }

            // Ensure Credential Exists
            if (user) {
                // Check if FACE credential exists
                const existingCred = await prisma.credential.findFirst({
                    where: {
                        userId: user.id,
                        type: 'FACE'
                    }
                });

                if (!existingCred) {
                    await prisma.credential.create({
                        data: {
                            type: 'FACE',
                            value: userId, // Store the ID as the credential value
                            userId: user.id,
                            notes: `Importado de ${device.name}`
                        }
                    });
                }
            }
        }

        revalidatePath("/admin/users");
        revalidatePath("/admin/credentials");
        revalidatePath("/admin/devices");

        return { success: true, count: importedCount, failed: failedCount };
    } catch (error: any) {
        console.error("[ImportFaceBatch] Error:", error);
        return { success: false, message: error.message };
    }
}

export async function syncPlatesToAllDevices() {
    try {
        // Get all LPR devices
        const devices = await prisma.device.findMany({
            where: {
                deviceType: "LPR_CAMERA",
                brand: "HIKVISION"
            }
        });

        if (devices.length === 0) {
            return { success: false, message: "No hay dispositivos LPR compatibles" };
        }

        // Cada matrícula con su lista (blanca = credenciales, negra = lista de vigilancia).
        const plates = await matriculasParaCargar();

        const results = [];
        const driver = new HikvisionDriver();

        for (const device of devices) {
            try {
                // Get current plates from camera
                let currentPlates: any[] = [];
                try {
                    const cameraData = await driver.getPlatesFromCamera(device);
                    currentPlates = cameraData || [];
                } catch (err) {
                    console.warn(`Could not fetch current plates from ${device.name}:`, err);
                }

                // Clear camera list
                try {
                    await driver.clearWhiteList(device);
                } catch (wipeError) {
                    console.warn(`[SyncAll] Could not wipe ${device.name}:`, wipeError);
                }

                // Sync all plates
                let successCount = 0;
                let failCount = 0;

                for (const plate of plates) {
                    try {
                        await driver.addPlateToCamera(device, plate.plate, plate.lista);
                        successCount++;
                    } catch (err) {
                        failCount++;
                        console.error(`[SyncAll] Failed to sync plate ${plate.plate} to ${device.name}:`, err);
                    }
                }

                results.push({
                    deviceId: device.id,
                    deviceName: device.name,
                    deviceIp: device.ip,
                    success: true,
                    previousCount: currentPlates.length,
                    syncedCount: successCount,
                    failedCount: failCount,
                    totalPlates: plates.length
                });

            } catch (error: any) {
                results.push({
                    deviceId: device.id,
                    deviceName: device.name,
                    deviceIp: device.ip,
                    success: false,
                    error: error.message
                });
            }
        }

        revalidatePath("/admin/devices");
        revalidatePath("/admin/users");

        return {
            success: true,
            totalDevices: devices.length,
            totalPlates: plates.length,
            results
        };

    } catch (error: any) {
        console.error("[SyncAll] Error:", error);
        return { success: false, message: error.message };
    }
}

export async function getFaceDevices() {
    try {
        const devices = await prisma.device.findMany({
            where: {
                OR: [
                    { deviceType: 'FACE_TERMINAL' },
                    { deviceType: 'LPR_CAMERA' }
                ]
            }
        });
        return devices;
    } catch (error) {
        console.error("Error fetching face devices:", error);
        return [];
    }
}

export async function updateDevicePosition(id: string, x: number, y: number, floorPlanId?: string) {
    try {
        await prisma.device.update({
            where: { id },
            data: {
                mapX: x,
                mapY: y,
                floorPlanId: floorPlanId || undefined
            }
        });
        revalidatePath("/admin/dashboard-face");
        return { success: true };
    } catch (error) {
        console.error("Error updating device position:", error);
        return { success: false };
    }
}

export async function deleteDevicePosition(id: string) {
    try {
        await prisma.device.update({
            where: { id },
            data: {
                mapX: null,
                mapY: null,
                floorPlanId: null
            }
        });
        revalidatePath("/admin/dashboard-face");
        return { success: true };
    } catch (error) {
        console.error("Error deleting device position:", error);
        return { success: false };
    }
}

export async function getAvailableStreams(): Promise<string[]> {
    try {
        const base = process.env.GO2RTC_API || "http://127.0.0.1:1984";
        const res = await fetch(`${base}/api/streams`, { cache: "no-store" });
        if (!res.ok) return [];
        const data = await res.json();
        return data && typeof data === "object" ? Object.keys(data) : [];
    } catch {
        return [];
    }
}


// Conteo de matrículas/usuarios cargados (lista blanca ANPR) por cámara Hikvision LPR.
// Liviano: usa totalMatches del primer resultado de searchLPListAudit (no baja toda la lista).
export async function getCameraUserCounts(): Promise<Record<string, number | null>> {
    const devices = await prisma.device.findMany({
        where: { brand: "HIKVISION", deviceType: "LPR_CAMERA" as any },
    });
    const driver = new HikvisionDriver();
    const out: Record<string, number | null> = {};
    await Promise.all(devices.map(async (d) => {
        try {
            const searchId = Date.now().toString(16).slice(-8) + Math.random().toString(16).slice(2, 6);
            const r = await driver.getPlatesPage({ ...d, authType: (d.authType || "DIGEST") } as any, searchId, 0, 1);
            out[d.id] = typeof r.totalMatches === "number" ? r.totalMatches : (Array.isArray(r.plates) ? r.plates.length : null);
        } catch {
            out[d.id] = null;
        }
    }));
    return out;
}

/**
 * Qué sabe hacer una cámara (lib/capacidades-camara): ANPR, cruce de línea, zona, y qué tipo y
 * modo le conviene. Con `deviceId` usa las credenciales guardadas (la ficha); sin él, las del
 * formulario (el alta, antes de guardar). Sólo pregunta: no cambia nada en la cámara.
 */
export async function detectarCapacidades(input: { deviceId?: string; ip?: string; username?: string; password?: string; authType?: string; brand?: string; deviceModel?: string }) {
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession())) return { ok: false as const, error: "Hace falta una sesión del panel." };
    const { capacidadesCamara } = await import("@/lib/capacidades-camara");
    let e: { ip: string; username?: string | null; password?: string | null; authType?: string | null; brand?: string | null; deviceModel?: string | null };
    if (input.deviceId) {
        const d = await prisma.device.findUnique({ where: { id: input.deviceId }, select: { ip: true, username: true, password: true, authType: true, brand: true, deviceModel: true, deviceType: true } });
        if (!d || String(d.deviceType) === "NVR") return { ok: false as const, error: "No es una cámara" };
        e = { ...d, brand: String(d.brand), authType: d.authType ? String(d.authType) : null };
    } else {
        const ip = (input.ip || "").trim();
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return { ok: false as const, error: "IP inválida" };
        e = { ip, username: input.username, password: input.password, authType: input.authType, brand: input.brand, deviceModel: input.deviceModel };
    }
    return { ok: true as const, capacidades: await capacidadesCamara(e) };
}

/**
 * Las capacidades de los canales de un NVR que todavía no se dio de alta (el alta de NVR lee sus
 * canales con las credenciales del formulario): se prueban con esas mismas, que son con las que
 * se van a crear las cámaras.
 */
export async function detectarCapacidadesCanales(input: { canales: { ip: string; model?: string | null; brand?: string | null }[]; username?: string; password?: string; authType?: string }) {
    const { getSession } = await import("@/app/actions/auth");
    if (!(await getSession())) return {};
    const { capacidadesDeVarias } = await import("@/lib/capacidades-camara");
    const lista = (input.canales || []).filter((c) => c?.ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(c.ip)).slice(0, 128);
    const m = await capacidadesDeVarias(lista.map((c) => ({ ip: c.ip, username: input.username, password: input.password, authType: input.authType, brand: c.brand || "HIKVISION", deviceModel: c.model })));
    return Object.fromEntries(m);
}

// ─── Logo por driver/marca (lo sube el usuario desde la sección Drivers) ───

export async function getDriverLogos(): Promise<Record<string, string>> {
    const rows = await prisma.setting.findMany({ where: { key: { startsWith: "DRIVER_LOGO_" } } });
    const m: Record<string, string> = {};
    for (const r of rows) if (r.value) m[r.key.replace("DRIVER_LOGO_", "")] = r.value;
    return m;
}

export async function saveDriverLogo(brand: string, formData: FormData) {
    try {
        const { uploadBrandingFile } = await import("./settings");
        const up = await uploadBrandingFile(formData);
        if (!up.success || !up.url) return { success: false, error: up.message || "No se pudo subir el logo" };
        const key = "DRIVER_LOGO_" + brand.toUpperCase();
        await prisma.setting.upsert({ where: { key }, update: { value: up.url }, create: { key, value: up.url } });
        revalidatePath("/admin/settings");
        return { success: true, url: up.url };
    } catch (e: any) {
        return { success: false, error: e?.message || "No se pudo subir el logo" };
    }
}

export async function deleteDriverLogo(brand: string) {
    await prisma.setting.deleteMany({ where: { key: "DRIVER_LOGO_" + brand.toUpperCase() } });
    revalidatePath("/admin/settings");
    return { success: true };
}

/**
 * Reiniciar un equipo desde Dispositivos (15/12, Nico). Hikvision por ISAPI (PUT /System/reboot),
 * Dahua por CGI (magicBox reboot). Pide «Editar dispositivos» (permisos-acciones) y queda en
 * Auditoría con quién lo hizo. La pantalla confirma antes: se corta el video y la grabación.
 * Un equipo de una red marcada de sólo lectura para este servidor (OMNI_EQUIPOS_SOLO_LECTURA) no
 * se reinicia salvo OMNI_PERMITE_REINICIO=1 (lib/solo-lectura).
 */
export async function reiniciarEquipo(id: string): Promise<{ ok: boolean; error?: string }> {
    const { getSession } = await import("@/app/actions/auth");
    const { auditar } = await import("@/lib/centrales/sesion");
    const { esSoloLectura, reinicioPermitidoEnSoloLectura } = await import("@/lib/solo-lectura");
    const { authenticatedRequest } = await import("@/lib/digest-auth");
    const s = await getSession();
    if (!s) return { ok: false, error: "Sin sesión." };
    const d = await prisma.device.findUnique({ where: { id: String(id) }, select: { id: true, name: true, ip: true, brand: true, username: true, password: true, authType: true } });
    if (!d) return { ok: false, error: "Ese equipo ya no existe." };
    const ruta = d.brand === "HIKVISION" ? "/ISAPI/System/reboot" : d.brand === "DAHUA" ? "/cgi-bin/magicBox.cgi?action=reboot" : null;
    if (!ruta) return { ok: false, error: "Reiniciar desde acá está disponible para equipos Hikvision y Dahua." };
    if (esSoloLectura(d.ip) && !reinicioPermitidoEnSoloLectura()) {
        return { ok: false, error: "Este servidor tiene ese equipo en sólo lectura: no lo reinicia. Hacelo desde el servidor de ese barrio." };
    }
    const dev = { ip: d.ip, username: d.username, password: d.password, authType: (d.authType || "DIGEST") as "DIGEST" };
    try {
        if (d.brand === "HIKVISION") await authenticatedRequest("PUT", ruta, dev, { responseType: "text", accept: "application/xml", timeout: 8000 });
        else await authenticatedRequest("GET", ruta, dev, { responseType: "text", timeout: 8000 });
        await auditar(s, "Reinició un equipo", d.name, true);
        return { ok: true };
    } catch (e) {
        const st = (e as { response?: { status?: number } })?.response?.status;
        const motivo = st === 401 ? "el equipo rechazó el usuario o la clave guardados" : st === 403 ? "ese usuario no tiene permiso para reiniciar" : st ? `el equipo contestó ${st}` : "el equipo no contestó (para reiniciarlo hay que llegar a él: si figura sin respuesta, el problema está antes, en la red o en la corriente)";
        await auditar(s, "Reinició un equipo", d.name, false, motivo);
        return { ok: false, error: `No se pudo reiniciar: ${motivo}.` };
    }
}

