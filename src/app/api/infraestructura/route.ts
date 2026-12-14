/**
 * GET /api/infraestructura → puntos de instalación y cámaras instaladas (con ver el mapa), y la red
 * (cajas, equipos, tramos) sólo si la sesión tiene «Infraestructura de cámaras». El filtro va acá,
 * en el servidor: ocultarlo en la pantalla no alcanza (14/12).
 */
import { NextResponse } from "next/server";
import { accesoInfra, puede, MENSAJE_SIN_PERMISO } from "@/lib/infraestructura-acceso";
import { leerPuntosYCamaras, leerRed } from "@/lib/infraestructura-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
    const a = await accesoInfra();
    if (!a) return NextResponse.json({ ok: false, error: "Sin sesión." }, { status: 401 });
    if (!puede(a, "ver")) return NextResponse.json({ ok: false, error: MENSAJE_SIN_PERMISO.ver }, { status: 403 });
    try {
        const conRed = puede(a, "red");
        const [base, red] = await Promise.all([leerPuntosYCamaras(), conRed ? leerRed() : Promise.resolve(null)]);
        return NextResponse.json({
            ok: true, ...base, red,
            puede: { editar: puede(a, "editar"), red: conRed },
        }, { headers: { "Cache-Control": "no-store" } });
    } catch {
        return NextResponse.json({ ok: false, error: "No se pudo leer la infraestructura." }, { status: 500 });
    }
}
