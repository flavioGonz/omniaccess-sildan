import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { leerClientes, guardarCliente } from "@/lib/bandeja";

export const dynamic = "force-dynamic";
const CLAVE = "DAHUA_REGISTRO";
const CONTROL = `http://127.0.0.1:${process.env.DAHUA_REGISTRO_CONTROL || 8557}`;

/**
 * Asociar un grabador por P2P en un paso (1/12, Mauricio: «debe asignarle el id, y ser simple»).
 *  POST { idRegistro?, deviceId }                      → a un grabador ya cargado se le da ese ID.
 *  POST { idRegistro?, nombre, usuario, clave }        → se crea el grabador y queda con ese ID.
 * Sin `idRegistro` se genera uno. Devuelve { deviceId, idRegistro }: el servicio lo toma en el acto
 * y entra en cuanto el grabador vuelve a llamar.
 */
export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse();
    if (auth.role === "OPERATOR") return forbiddenResponse("Tu usuario no puede dar de alta equipos.");
    const b = await req.json().catch(() => ({}));
    const error = (m: string) => NextResponse.json({ error: m }, { status: 400 });

    const fila = await prisma.setting.findUnique({ where: { key: CLAVE } }).catch(() => null);
    let aj: any = {}; try { aj = fila ? JSON.parse(fila.value) : {}; } catch { aj = {}; }
    const equipos: Record<string, string> = aj.equipos && typeof aj.equipos === "object" ? aj.equipos : {};

    let idRegistro = String(b?.idRegistro ?? "").trim();
    if (idRegistro && !/^[A-Za-z0-9_.-]{3,32}$/.test(idRegistro)) return error("Ese ID no sirve: de 3 a 32 letras, números, guion, punto o guion bajo.");
    if (!idRegistro) { do { idRegistro = `OMNI-${randomBytes(4).toString("hex").toUpperCase()}`; } while (Object.values(equipos).includes(idRegistro)); }

    let deviceId = String(b?.deviceId ?? "").trim();
    const esCamara = b?.tipo === "camara";
    const duenio = Object.entries(equipos).find(([, id]) => id === idRegistro)?.[0];
    if (duenio && duenio !== deviceId) return error("Ese ID ya es de otro equipo.");

    if (deviceId) {
        const d = await prisma.device.findFirst({ where: { id: deviceId, deviceType: { in: ["NVR", "CAMERA"] }, brand: "DAHUA" }, select: { id: true } });
        if (!d) return error("Ese equipo no existe o no es un Dahua.");
        // { deviceId, tipo: "camara" }: se adoptó como grabador y era una cámara suelta (7/12). Sólo si no tiene canales cargados.
        if (esCamara) {
            const fm = await prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } }).catch(() => null);
            let mapa: Record<string, any> = {}; try { mapa = JSON.parse(fm?.value || "{}") || {}; } catch { mapa = {}; }
            if (Object.values(mapa).some((e: any) => (e?.nvr || e?.nvrId) === deviceId && e?.ch)) return error("Ese grabador ya tiene cámaras en sus canales: no es una cámara suelta.");
            await prisma.device.update({ where: { id: deviceId }, data: { deviceType: "CAMERA" } });
        }
    } else {
        const nombre = String(b?.nombre ?? "").trim().slice(0, 80), usuario = String(b?.usuario ?? "").trim().slice(0, 64), clave = String(b?.clave ?? "");
        if (!nombre) return error("Falta el nombre del equipo.");
        if (!usuario || !clave) return error("Faltan el usuario y la clave del equipo: con ellos se entra por el canal.");
        // Sin dirección propia: a este grabador no se lo va a buscar, llama él. La marca `p2p:` lo dice.
        // `tipo: "camara"` (7/12): una cámara suelta también llama al centro; queda como cámara de intrusión.
        const d = await prisma.device.create({ data: { name: nombre, deviceType: esCamara ? "CAMERA" : "NVR", brand: "DAHUA", ip: `p2p:${idRegistro}`, username: usuario, password: clave, authType: "DIGEST" }, select: { id: true } });
        deviceId = d.id;
    }
    equipos[deviceId] = idRegistro;
    const valor = JSON.stringify({ activo: aj.activo !== false, puerto: Number(aj.puerto) >= 1024 ? Number(aj.puerto) : 7000, equipos, video: aj.video === true });
    await prisma.setting.upsert({ where: { key: CLAVE }, update: { value: valor }, create: { key: CLAVE, value: valor } });
    await fetch(`${CONTROL}/releer`, { method: "POST", signal: AbortSignal.timeout(4000) }).catch(() => null);
    /*
     * Una cámara suelta es «su propio grabador de un canal»: se la anota en el mapa de canales apuntando
     * a sí misma (canal 1). Con eso todo lo que ya resuelve cámara → grabador + canal (foto, vivo, clip
     * del evento, grabación, entorno) le sirve sin tocarlo. No pisa a una cámara que ya es canal de un grabador.
     */
    try {
        const cam = await prisma.device.findFirst({ where: { id: deviceId, deviceType: "CAMERA" }, select: { ip: true } });
        if (cam?.ip) {
            const fm = await prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } });
            let mapa: Record<string, any> = {}; try { mapa = JSON.parse(fm?.value || "{}") || {}; } catch { mapa = {}; }
            if (!mapa[cam.ip]) { mapa[cam.ip] = { nvr: deviceId, ch: 1 }; const value = JSON.stringify(mapa); await prisma.setting.upsert({ where: { key: "NVR_CHANNEL_MAP" }, update: { value }, create: { key: "NVR_CHANNEL_MAP", value } }); }
        }
    } catch { /* sin mapa: el vivo igual se registra abajo */ }
    // Una cámara suelta: su vivo se registra ya (el de un grabador sale de sus canales, al importarlos).
    try { const cam = await prisma.device.findFirst({ where: { id: deviceId, deviceType: "CAMERA" } }); if (cam && String(cam.ip).startsWith("p2p:")) { const { syncLprStream } = await import("@/lib/go2rtc-sync"); await syncLprStream(cam as any); } } catch { /* se registra al guardarla */ }
    // El cliente de Intrusión, en el mismo paso: uno que ya existe, o uno nuevo con ese nombre.
    let avisoCliente: string | null = null;
    const clienteId = String(b?.clienteId ?? "").trim(), clienteNuevo = String(b?.clienteNuevo ?? "").trim().slice(0, 80);
    if (clienteId || clienteNuevo) {
        try {
            const previo = clienteId ? (await leerClientes()).find((c) => c.id === clienteId) : null;
            const r = previo ? await guardarCliente({ ...previo, grabadores: [...new Set([...previo.grabadores, deviceId])] }) : clienteNuevo ? await guardarCliente({ nombre: clienteNuevo, grabadores: [deviceId] }) : { ok: false, motivo: "Ese cliente ya no existe." };
            if (!(r as any).ok) avisoCliente = (r as any).motivo || "No se pudo asignar el cliente.";
        } catch { avisoCliente = "No se pudo asignar el cliente."; }
    }
    return NextResponse.json({ ok: true, deviceId, idRegistro, avisoCliente });
}
