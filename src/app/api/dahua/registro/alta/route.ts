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

    const esCamara = b?.tipo === "camara";
    /** El cliente de Intrusión, en el mismo paso: uno que ya existe, o uno nuevo con ese nombre. */
    const asignarCliente = async (id: string): Promise<string | null> => {
        const clienteId = String(b?.clienteId ?? "").trim(), clienteNuevo = String(b?.clienteNuevo ?? "").trim().slice(0, 80);
        if (!clienteId && !clienteNuevo) return null;
        try {
            const previo = clienteId ? (await leerClientes()).find((c) => c.id === clienteId) : null;
            const r = previo ? await guardarCliente({ ...previo, grabadores: [...new Set([...previo.grabadores, id])] }) : clienteNuevo ? await guardarCliente({ nombre: clienteNuevo, grabadores: [id] }) : { ok: false, motivo: "Ese cliente ya no existe." };
            return (r as any).ok ? null : (r as any).motivo || "No se pudo asignar el cliente.";
        } catch { return "No se pudo asignar el cliente."; }
    };

    /*
     * Hikvision por ISUP (7/12). No lleva usuario ni clave del equipo: lo que lo autoriza es la clave ISUP
     * del centro, que el equipo tiene cargada. Queda como grabador (o cámara) sin dirección propia, y sus
     * canales se crean solos cuando está conectado.
     */
    if (b?.marca === "hikvision") {
        const { leerAjusteIsup, guardarAjusteIsup, asegurarCanalesIsup } = await import("@/lib/hik-isup");
        const isup = await leerAjusteIsup();
        if (!String(b?.idRegistro ?? "").trim()) { do { idRegistro = `OMNI${randomBytes(4).toString("hex").toUpperCase()}`; } while (Object.values(isup.equipos).includes(idRegistro)); }
        if (!/^[A-Za-z0-9]{3,32}$/.test(idRegistro)) return error("El ID de un equipo Hikvision lleva sólo letras y números (de 3 a 32).");
        if (Object.values(isup.equipos).includes(idRegistro)) return error("Ese ID ya es de otro equipo.");
        const nombre = String(b?.nombre ?? "").trim().slice(0, 80);
        if (!nombre) return error("Falta el nombre del equipo.");
        const d = await prisma.device.create({ data: { name: nombre, deviceType: esCamara ? "CAMERA" : "NVR", brand: "HIKVISION", ip: `p2p:${idRegistro}`, authType: "DIGEST" }, select: { id: true } });
        isup.equipos[d.id] = idRegistro;
        await guardarAjusteIsup(isup);
        const avisoCliente = await asignarCliente(d.id);
        let canales = 0; try { await new Promise((ok) => setTimeout(ok, 600)); canales = (await asegurarCanalesIsup(d.id)).canales; } catch { /* se crean al conectarse */ }
        return NextResponse.json({ ok: true, deviceId: d.id, idRegistro, avisoCliente, canales });
    }

    let deviceId = String(b?.deviceId ?? "").trim();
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
    // Una cámara suelta: al mapa de canales apuntando a sí misma, sus lentes de más como cámaras, y el vivo registrado.
    try { const { asegurarCamaraP2P } = await import("@/lib/camara-p2p"); await asegurarCamaraP2P(deviceId); } catch { /* se completa al abrir Monitor CCTV */ }
    const avisoCliente = await asignarCliente(deviceId);
    return NextResponse.json({ ok: true, deviceId, idRegistro, avisoCliente });
}
