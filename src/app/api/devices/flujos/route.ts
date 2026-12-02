import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { leerFlujos, guardarFlujos } from "@/lib/flujos-camara";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";

export const dynamic = "force-dynamic";

/** GET ?deviceId= — los flujos de video de la cámara y qué valores acepta. */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const id = req.nextUrl.searchParams.get("deviceId") || "";
    if (!id) return NextResponse.json({ ok: false, motivo: "Falta la cámara." }, { status: 400 });
    const perms = permisosDeSesion((await getSession().catch(() => null)) as any);
    return NextResponse.json({ ...(await leerFlujos(id)), puedeGuardar: !auth.pantalla && tieneAlguno(perms, "dispositivos.editar") });
}

/** POST { deviceId, principal?, secundario? } — escribe en la cámara y devuelve lo que quedó. */
export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Un enlace de pantalla no cambia la configuración de una cámara.");
    // El permiso «Editar dispositivos» lo pide el middleware para todo /api/devices (lib/permisos-api).
    const b: any = await req.json().catch(() => ({}));
    if (!b?.deviceId || (!b.principal && !b.secundario)) return NextResponse.json({ ok: false, motivo: "Falta qué cambiar." }, { status: 400 });
    return NextResponse.json(await guardarFlujos(String(b.deviceId), { principal: b.principal, secundario: b.secundario }));
}
