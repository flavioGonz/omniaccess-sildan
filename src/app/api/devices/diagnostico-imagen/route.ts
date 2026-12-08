import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";
import { aceptarEncuadre, diagnosticar, estadoImagen } from "@/lib/diagnostico-imagen";

export const dynamic = "force-dynamic";

/**
 * GET ?deviceId= → el último diagnóstico de imagen (lib/diagnostico-imagen).
 * POST ?deviceId= → diagnosticar ahora.
 * POST ?deviceId=&accion=aceptar → dar por bueno el encuadre de ahora: se olvida lo aprendido, la
 *   cámara aprende de cero y la alerta de «movida» se cierra (8/12). El permiso (Dispositivos · editar)
 *   lo pide el middleware, como a todo POST de /api/devices (lib/permisos-api).
 */
export async function GET(req: NextRequest) {
    const a = await verifyApiAuth();
    if (!a.authenticated) return unauthorizedResponse();
    const id = req.nextUrl.searchParams.get("deviceId") || "";
    if (!/^[\w-]{1,100}$/.test(id)) return NextResponse.json({ error: "deviceId" }, { status: 400 });
    return NextResponse.json(await estadoImagen(id), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
    const a = await verifyApiAuth();
    if (!a.authenticated || a.pantalla) return unauthorizedResponse();
    const id = req.nextUrl.searchParams.get("deviceId") || "";
    const d = /^[\w-]{1,100}$/.test(id) ? await prisma.device.findUnique({ where: { id }, select: { id: true, name: true } }) : null;
    if (!d) return NextResponse.json({ error: "No existe ese equipo." }, { status: 404 });
    if (req.nextUrl.searchParams.get("accion") === "aceptar") {
        await aceptarEncuadre(d);
        console.log(`[diagnostico-imagen] ${a.name || "alguien"} aceptó el encuadre de ${d.name}`);
        return NextResponse.json(await estadoImagen(id));
    }
    const e = await diagnosticar(d).catch(() => null);
    if (!e) return NextResponse.json({ error: "No se pudo tomar un cuadro de la cámara." }, { status: 502 });
    return NextResponse.json(await estadoImagen(id));
}
