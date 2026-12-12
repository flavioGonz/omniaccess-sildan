import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { prisma } from "@/lib/prisma";
import { clientesDeLaBandeja } from "@/lib/bandeja";
import { camarasConArmadoPropio, leerArmadoDeCamara, guardarArmadoDeCamara, quitarArmadoDeCamara, estadoDeEquipo, type ConfigArmado } from "@/lib/armado";
import { avisarPorSocket } from "@/lib/avisar";

export const dynamic = "force-dynamic";

/**
 * El armado de las CÁMARAS de un cliente (12/12, Mauricio: «dentro del cliente, poder darle horarios y
 * calendario individual a cada cámara, así como desactivar sus alertas individuales, sin desactivar el
 * cliente completo»).
 *
 *  GET  ?cliente=<id> → sus cámaras, cada una con cómo está ahora y, si tiene algo propio, su configuración.
 *  POST ?cliente=<id> { camara, accion: "apagar" | "prender" | "seguir" }   (permiso: armar y desarmar)
 *       ?cliente=<id> { camara, activo, desarmado, fechas }                  (permiso: reglas de intrusión)
 *
 * «Apagar» una cámara es desarmarla a mano sin plazo: sus eventos se guardan con su foto y no saltan ni
 * avisan, hasta que alguien la prenda. «Seguir» le quita todo lo propio: vuelve a hacer lo que su cliente.
 * Quién manda sobre quién está en lib-armado.js (estadoDeEquipo).
 */
async function camarasDe(cliente: string) {
    const { clienteDe, guardados } = await clientesDeLaBandeja();
    if (!guardados.some((c) => c.id === cliente)) return null;
    const ids = Object.entries(clienteDe).filter(([, c]) => c === cliente).map(([id]) => id);
    const equipos = await prisma.device.findMany({ where: { id: { in: ids }, deviceType: { not: "NVR" as any } }, select: { id: true, name: true, deviceModel: true }, orderBy: { name: "asc" } });
    return equipos;
}

export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const cliente = req.nextUrl.searchParams.get("cliente") || "";
    const equipos = await camarasDe(cliente);
    if (!equipos) return NextResponse.json({ ok: false, error: "Ese cliente no existe." }, { status: 404 });
    const propias = await camarasConArmadoPropio();
    const camaras = await Promise.all(equipos.map(async (e) => {
        const cfg = propias[e.id] || null;
        return { id: e.id, nombre: e.name, modelo: e.deviceModel || null, cfg, estado: await estadoDeEquipo(cliente, e.id) };
    }));
    const perms = permisosDeSesion((await getSession().catch(() => null)) as any);
    return NextResponse.json({ ok: true, camaras, puede: { armar: !auth.pantalla && tieneAlguno(perms, "intrusion.armar"), horario: !auth.pantalla && tieneAlguno(perms, "intrusion.reglas") } }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Un enlace de pantalla no arma ni desarma.");
    const cliente = req.nextUrl.searchParams.get("cliente") || "";
    const b: any = await req.json().catch(() => ({}));
    const equipos = await camarasDe(cliente);
    if (!equipos) return NextResponse.json({ ok: false, error: "Ese cliente no existe." }, { status: 404 });
    const camara = equipos.find((e) => e.id === String(b?.camara || ""));
    if (!camara) return NextResponse.json({ ok: false, error: "Esa cámara no es de este cliente." }, { status: 404 });
    const por = auth.name || auth.userId || null;
    const vacia: ConfigArmado = { activo: false, desarmado: {}, fechas: [], manual: null };
    const previa = (await leerArmadoDeCamara(camara.id)) || vacia;
    const tieneHorario = (c: ConfigArmado) => c.activo || (c.fechas || []).length > 0;

    if (b?.accion === "apagar" || b?.accion === "prender" || b?.accion === "seguir") {
        const no = await rechazoPorPermiso("intrusion.armar", "apagar o prender los avisos de una cámara"); if (no) return no;
        if (b.accion === "apagar") await guardarArmadoDeCamara(camara.id, { ...previa, manual: { estado: "desarmado", hasta: null, desde: Date.now(), por } });
        // Prender: se le saca lo forzado a mano. Si no le queda nada propio, vuelve a seguir a su cliente.
        else if (b.accion === "prender" && tieneHorario(previa)) await guardarArmadoDeCamara(camara.id, { ...previa, manual: null });
        else await quitarArmadoDeCamara(camara.id);
    } else if (typeof b?.activo === "boolean" && b?.desarmado && typeof b.desarmado === "object") {
        const no = await rechazoPorPermiso("intrusion.reglas", "horario de una cámara"); if (no) return no;
        const nueva: ConfigArmado = { activo: b.activo, desarmado: b.desarmado, fechas: Array.isArray(b.fechas) ? b.fechas : [], manual: previa.manual };
        // Sin horario, sin días y sin nada a mano no hay nada que guardar: sigue a su cliente.
        if (!tieneHorario(nueva) && !nueva.manual) await quitarArmadoDeCamara(camara.id); else await guardarArmadoDeCamara(camara.id, nueva);
    } else return NextResponse.json({ ok: false, error: "Falta qué hacer con la cámara." }, { status: 400 });

    const estado = await estadoDeEquipo(cliente, camara.id);
    avisarPorSocket("intrusion_armado", { cliente, camara: camara.id, armado: estado.armado, por });
    return NextResponse.json({ ok: true, camara: { id: camara.id, nombre: camara.name, modelo: camara.deviceModel || null, cfg: await leerArmadoDeCamara(camara.id), estado } });
}
