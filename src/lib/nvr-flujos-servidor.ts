/**
 * La lista de flujos de un grabador (lib/nvr-flujos), leída del equipo y guardada un rato.
 * Una consulta de sólo lectura por grabador cada media hora, no una por canal ni por pantalla.
 */
import { prisma } from "@/lib/prisma";
import { authenticatedRequest } from "@/lib/digest-auth";
import { flujosDeLista } from "@/lib/nvr-flujos";

/** Lo que ofrece un grabador cambia sólo cuando alguien toca una cámara: media hora alcanza. */
const VIGENTE_MS = 30 * 60_000;
/** Si no contestó, no se le vuelve a preguntar enseguida: cada registro de canal no es un pedido más. */
const REINTENTO_MS = 2 * 60_000;
const ESPERA_MS = 6000;

type Guardado = { flujos: Set<number> | null; t: number };
const guardados = new Map<string, Guardado>();
const enCurso = new Map<string, Promise<Set<number> | null>>();

/** Lo que ya se sabe de un grabador, sin salir a preguntarle. `undefined`: todavía no se le preguntó (o venció). */
export function flujosConocidos(nvrId: string): Set<number> | null | undefined {
    const g = guardados.get(nvrId);
    if (!g || Date.now() - g.t > (g.flujos ? VIGENTE_MS : REINTENTO_MS)) return undefined;
    return g.flujos;
}

/** Los flujos que lista el grabador; null si no es Hikvision o no contestó (y entonces no se cambia nada). */
export async function flujosDelNvr(nvrId: string): Promise<Set<number> | null> {
    const ya = flujosConocidos(nvrId);
    if (ya !== undefined) return ya;
    const corriendo = enCurso.get(nvrId);
    if (corriendo) return corriendo;
    const p = (async () => {
        let flujos: Set<number> | null = null;
        try {
            const d = await prisma.device.findUnique({ where: { id: nvrId }, select: { ip: true, httpPort: true, username: true, password: true, authType: true, brand: true, deviceType: true } });
            if (d?.ip && String(d.deviceType) === "NVR" && String(d.brand || "HIKVISION").toUpperCase() === "HIKVISION") {
                const xml = String(await authenticatedRequest("GET", "/ISAPI/Streaming/channels",
                    { ip: d.ip, httpPort: d.httpPort, username: d.username || "admin", password: d.password || "", authType: d.authType || "DIGEST" } as never,
                    { responseType: "text", accept: "application/xml", timeout: ESPERA_MS }));
                const leidos = flujosDeLista(xml);
                flujos = leidos.size ? leidos : null;
            }
        } catch { flujos = null; }
        guardados.set(nvrId, { flujos, t: Date.now() });
        enCurso.delete(nvrId);
        return flujos;
    })();
    enCurso.set(nvrId, p);
    return p;
}
