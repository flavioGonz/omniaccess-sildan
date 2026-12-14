/**
 * GET /api/infraestructura/red → sólo la red: cajas estancas con sus equipos y los tramos (14/12).
 * Sin «Infraestructura de cámaras», 403: es la consulta directa que la spec pide negar.
 */
import { NextResponse } from "next/server";
import { accesoInfra, puede, MENSAJE_SIN_PERMISO } from "@/lib/infraestructura-acceso";
import { leerRed } from "@/lib/infraestructura-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
    const a = await accesoInfra();
    if (!a) return NextResponse.json({ ok: false, error: "Sin sesión." }, { status: 401 });
    if (!puede(a, "red")) return NextResponse.json({ ok: false, error: MENSAJE_SIN_PERMISO.red }, { status: 403 });
    try {
        return NextResponse.json({ ok: true, ...(await leerRed()) }, { headers: { "Cache-Control": "no-store" } });
    } catch {
        return NextResponse.json({ ok: false, error: "No se pudo leer la red." }, { status: 500 });
    }
}
