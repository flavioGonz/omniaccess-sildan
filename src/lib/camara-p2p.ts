import { prisma } from "@/lib/prisma";
import { REGISTRO } from "@/lib/registro-video";

/*
 * Una cámara Dahua SUELTA adoptada por P2P (7/12, Mauricio: «no son sólo los NVR, las cámaras
 * individuales también»). Se la trata como «su propio grabador»: en el mapa de canales apunta a sí
 * misma, y con eso foto, vivo, clip y grabación le sirven sin tocar nada más.
 *
 * Una cámara puede tener MÁS DE UN LENTE (medido con una DH-P3D-3F-PV-P: «PT Lens» y «Fixed Lens»,
 * canales 1 y 2). Cada lente de más queda como otra cámara, con dirección «p2p:<ID>#<canal>», que
 * apunta al canal de la primera. Sus eventos llegan con el número de canal y caen en la que corresponde.
 */
const MAPA = "NVR_CHANNEL_MAP", AREAS = "DEVICE_AREAS";

async function titulos(deviceId: string): Promise<string[]> {
    try {
        const r = await fetch(`${REGISTRO}/rpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ deviceId, method: "configManager.getConfig", params: { name: "ChannelTitle" } }), signal: AbortSignal.timeout(6000) });
        const j: any = await r.json();
        return Array.isArray(j?.params?.table) ? j.params.table.map((t: any) => String(t?.Name || "").trim()).slice(0, 8) : [];
    } catch { return []; }
}

/** Deja a la cámara (y a sus lentes) en el mapa de canales y con su vivo registrado. Se puede llamar las veces que haga falta. */
export async function asegurarCamaraP2P(deviceId: string): Promise<{ lentes: number }> {
    const cam = await prisma.device.findFirst({ where: { id: deviceId, deviceType: "CAMERA", brand: "DAHUA" } });
    if (!cam?.ip || !String(cam.ip).startsWith("p2p:") || String(cam.ip).includes("#")) return { lentes: 0 };
    const fm = await prisma.setting.findUnique({ where: { key: MAPA } });
    let mapa: Record<string, any> = {}; try { mapa = JSON.parse(fm?.value || "{}") || {}; } catch { mapa = {}; }
    let cambio = false;
    if (!mapa[cam.ip]) { mapa[cam.ip] = { nvr: cam.id, ch: 1 }; cambio = true; }
    const nombres = await titulos(cam.id);
    const todas: any[] = [cam];
    for (let ch = 2; ch <= nombres.length; ch++) {
        const ip = `${cam.ip}#${ch}`;
        let lente = await prisma.device.findFirst({ where: { ip } });
        if (!lente) {
            lente = await prisma.device.create({ data: { name: `${cam.name} · ${nombres[ch - 1] || `lente ${ch}`}`.slice(0, 80), deviceType: "CAMERA", brand: "DAHUA", ip, username: cam.username, password: cam.password, authType: cam.authType } });
            // Misma área que la cámara, para que herede el cliente.
            try {
                const fa = await prisma.setting.findUnique({ where: { key: AREAS } }); const a = JSON.parse(fa?.value || "{}");
                if (a?.equipos?.[cam.id]) { a.equipos[lente.id] = a.equipos[cam.id]; await prisma.setting.update({ where: { key: AREAS }, data: { value: JSON.stringify(a) } }); }
            } catch { /* queda sin área */ }
        }
        if (!mapa[ip]) { mapa[ip] = { nvr: cam.id, ch }; cambio = true; }
        todas.push(lente);
    }
    if (cambio) { const value = JSON.stringify(mapa); await prisma.setting.upsert({ where: { key: MAPA }, update: { value }, create: { key: MAPA, value } }); }
    const { syncLprStream } = await import("@/lib/go2rtc-sync");
    for (const d of todas) await syncLprStream(d as any).catch(() => { });
    return { lentes: todas.length };
}
