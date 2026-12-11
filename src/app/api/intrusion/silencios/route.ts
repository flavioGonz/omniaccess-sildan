import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { leerSilencios, silenciar, reactivar, silenciables, silencioDeEquipo, type Alcance } from "@/lib/silencios";
import { avisarPorSocket } from "@/lib/avisar";

export const dynamic = "force-dynamic";

/**
 * Silenciar los avisos de intrusión por nivel (lib-silencios.js): todo, un cliente, un área, un
 * grabador o una cámara. El evento se sigue recibiendo y viendo; lo que no sale es el aviso.
 *
 *  GET    → { silencios, catalogo, puede }   (con sesión; un enlace de pantalla también lo lee)
 *  GET ?equipo=<id> → { vigente, opciones, puede }   lo que calla a ese equipo y lo que se puede callar desde su ficha
 *  POST   { alcance, id, hasta }             → silenciar (hasta: ms, o null = hasta reactivar)
 *  DELETE ?alcance=&id=                      → reactivar
 * Cambiar pide «Armar y desarmar el sitio» (el middleware ya lo exige: permisos-api.ts).
 */
const ALCANCES: Alcance[] = ["todo", "cliente", "area", "grabador", "camara"];

export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const perms = permisosDeSesion((await getSession().catch(() => null)) as any);
    // ?equipo=<id>: sólo lo de ese equipo (la ficha de la detección), sin el catálogo entero.
    const equipo = req.nextUrl.searchParams.get("equipo");
    if (equipo) {
        if (!/^[\w-]{1,120}$/.test(equipo)) return NextResponse.json({ ok: false, error: "Equipo inválido." }, { status: 400 });
        const e = await silencioDeEquipo(equipo);
        return NextResponse.json({ ok: true, ...e, puede: !auth.pantalla && tieneAlguno(perms, "intrusion.armar") }, { headers: { "Cache-Control": "no-store" } });
    }
    const [silencios, catalogo] = await Promise.all([leerSilencios(), silenciables()]);
    return NextResponse.json({ ok: true, silencios, catalogo, puede: !auth.pantalla && tieneAlguno(perms, "intrusion.armar") }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Un enlace de pantalla no silencia avisos.");
    const no = await rechazoPorPermiso("intrusion.armar", "silenciar avisos"); if (no) return no;
    const b: any = await req.json().catch(() => ({}));
    if (!ALCANCES.includes(b?.alcance)) return NextResponse.json({ ok: false, error: "Falta qué silenciar." }, { status: 400 });
    const hasta = b.hasta == null ? null : Number(b.hasta);
    if (hasta != null && (!Number.isFinite(hasta) || hasta <= Date.now() || hasta > Date.now() + 366 * 86_400_000)) return NextResponse.json({ ok: false, error: "Ese vencimiento no sirve." }, { status: 400 });
    // El nombre sale de lo que existe, no de lo que manda la pantalla: no se silencia algo que no está.
    const que = (await silenciables()).find((s) => s.alcance === b.alcance && (b.alcance === "todo" || s.id === b.id));
    if (!que) return NextResponse.json({ ok: false, error: "Eso ya no existe." }, { status: 404 });
    const s = await silenciar({ alcance: que.alcance, id: que.id, nombre: que.nombre, hasta, por: auth.name || auth.userId || null });
    avisarPorSocket("intrusion_silencios", { cambio: "silenciar", ...s });
    return NextResponse.json({ ok: true, silencio: s, silencios: await leerSilencios() });
}

export async function DELETE(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Un enlace de pantalla no cambia los avisos.");
    const no = await rechazoPorPermiso("intrusion.armar", "reactivar avisos"); if (no) return no;
    const alcance = req.nextUrl.searchParams.get("alcance") as Alcance, id = req.nextUrl.searchParams.get("id") || "todo";
    if (!ALCANCES.includes(alcance)) return NextResponse.json({ ok: false, error: "Falta qué reactivar." }, { status: 400 });
    const quitados = await reactivar(alcance, id);
    if (quitados) avisarPorSocket("intrusion_silencios", { cambio: "reactivar", alcance, id });
    return NextResponse.json({ ok: true, quitados, silencios: await leerSilencios() });
}
