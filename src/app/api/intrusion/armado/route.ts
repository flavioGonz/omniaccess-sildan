import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { leerArmado, guardarArmado, armarAMano, estadoDe, armadoEsPropio, quitarArmadoPropio } from "@/lib/armado";
import { leerClientes } from "@/lib/bandeja";
import { avisarPorSocket } from "@/lib/avisar";

export const dynamic = "force-dynamic";

/** GET — el horario de armado y cómo está el sitio ahora. */
/** `?cliente=<id>`: el horario de ESE cliente (el suyo si tiene uno propio; si no, el general). */
async function clienteDelPedido(req: NextRequest): Promise<{ id: string | null; malo: boolean }> {
    const id = req.nextUrl.searchParams.get("cliente");
    if (!id) return { id: null, malo: false };
    const existe = (await leerClientes()).some((c) => c.id === id);
    return { id: existe ? id : null, malo: !existe };
}

export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const cl = await clienteDelPedido(req);
    if (cl.malo) return NextResponse.json({ ok: false, error: "Ese cliente no existe." }, { status: 404 });
    const cfg = await leerArmado(cl.id);
    const propio = cl.id ? await armadoEsPropio(cl.id) : false;
    // Qué puede hacer quien mira, para que la pantalla no ofrezca lo que la ruta va a rechazar.
    const perms = permisosDeSesion((await getSession().catch(() => null)) as any);
    return NextResponse.json({ ok: true, cfg, estado: estadoDe(cfg), propio, puede: { armar: !auth.pantalla && tieneAlguno(perms, "intrusion.armar"), horario: !auth.pantalla && tieneAlguno(perms, "intrusion.reglas") } });
}

/** POST { accion: "armar" | "desarmar" } — a mano, hasta el próximo cambio del horario.
 *  POST { activo, desarmado } — guardar el horario de trabajo (las franjas en que NO avisa). */
export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Un enlace de pantalla no arma ni desarma.");
    const b: any = await req.json().catch(() => ({}));
    const por = auth.name || auth.userId || null;
    const cl = await clienteDelPedido(req);
    if (cl.malo) return NextResponse.json({ ok: false, error: "Ese cliente no existe." }, { status: 404 });
    // { propio: true|false }: el cliente pasa a tener su horario (arranca copiando el general) o vuelve a seguir al general.
    if (cl.id && typeof b?.propio === "boolean") {
        const no = await rechazoPorPermiso("intrusion.reglas", "horario de armado"); if (no) return no;
        if (b.propio) { if (!(await armadoEsPropio(cl.id))) { const g = await leerArmado(); await guardarArmado({ activo: g.activo, desarmado: g.desarmado, manual: null } as any, cl.id); } }
        else await quitarArmadoPropio(cl.id);
        const cfg = await leerArmado(cl.id);
        return NextResponse.json({ ok: true, cfg, estado: estadoDe(cfg), propio: b.propio });
    }
    // Lo que sigue, con cliente, toca SU horario sólo si tiene uno propio; si no, no se toca el general desde su ficha.
    if (cl.id && !(await armadoEsPropio(cl.id))) return NextResponse.json({ ok: false, error: "Este cliente sigue el horario general. Dale un horario propio para cambiarlo desde acá." }, { status: 409 });
    if (b?.accion === "armar" || b?.accion === "desarmar") {
        const no = await rechazoPorPermiso("intrusion.armar", "armar o desarmar el sitio"); if (no) return no;
        const r = await armarAMano(b.accion === "armar" ? "armado" : "desarmado", por, cl.id);
        if (!cl.id) avisarPorSocket("intrusion_armado", { ...r.estado, por });
        return NextResponse.json({ ok: true, ...r });
    }
    if (typeof b?.activo !== "boolean" || typeof b?.desarmado !== "object") return NextResponse.json({ ok: false, error: "Falta el horario." }, { status: 400 });
    const no = await rechazoPorPermiso("intrusion.reglas", "horario de armado"); if (no) return no;
    const previo = await leerArmado(cl.id);
    // Cambiar el horario deja sin efecto lo que se había forzado a mano: manda el horario nuevo.
    const cfg = await guardarArmado({ activo: b.activo, desarmado: b.desarmado, manual: null } as any, cl.id);
    void previo;
    if (!cl.id) avisarPorSocket("intrusion_armado", { ...estadoDe(cfg), por });
    return NextResponse.json({ ok: true, cfg, estado: estadoDe(cfg) });
}
