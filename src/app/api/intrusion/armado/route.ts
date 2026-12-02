import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { leerArmado, guardarArmado, armarAMano, estadoDe } from "@/lib/armado";
import { avisarPorSocket } from "@/lib/avisar";

export const dynamic = "force-dynamic";

/** GET — el horario de armado y cómo está el sitio ahora. */
export async function GET() {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const cfg = await leerArmado();
    // Qué puede hacer quien mira, para que la pantalla no ofrezca lo que la ruta va a rechazar.
    const perms = permisosDeSesion((await getSession().catch(() => null)) as any);
    return NextResponse.json({ ok: true, cfg, estado: estadoDe(cfg), puede: { armar: !auth.pantalla && tieneAlguno(perms, "intrusion.armar"), horario: !auth.pantalla && tieneAlguno(perms, "intrusion.reglas") } });
}

/** POST { accion: "armar" | "desarmar" } — a mano, hasta el próximo cambio del horario.
 *  POST { activo, desarmado } — guardar el horario de trabajo (las franjas en que NO avisa). */
export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Un enlace de pantalla no arma ni desarma.");
    const b: any = await req.json().catch(() => ({}));
    const por = auth.name || auth.userId || null;
    if (b?.accion === "armar" || b?.accion === "desarmar") {
        const no = await rechazoPorPermiso("intrusion.armar", "armar o desarmar el sitio"); if (no) return no;
        const r = await armarAMano(b.accion === "armar" ? "armado" : "desarmado", por);
        avisarPorSocket("intrusion_armado", { ...r.estado, por });
        return NextResponse.json({ ok: true, ...r });
    }
    if (typeof b?.activo !== "boolean" || typeof b?.desarmado !== "object") return NextResponse.json({ ok: false, error: "Falta el horario." }, { status: 400 });
    const no = await rechazoPorPermiso("intrusion.reglas", "horario de armado"); if (no) return no;
    const previo = await leerArmado();
    // Cambiar el horario deja sin efecto lo que se había forzado a mano: manda el horario nuevo.
    const cfg = await guardarArmado({ activo: b.activo, desarmado: b.desarmado, manual: null } as any);
    void previo;
    avisarPorSocket("intrusion_armado", { ...estadoDe(cfg), por });
    return NextResponse.json({ ok: true, cfg, estado: estadoDe(cfg) });
}
