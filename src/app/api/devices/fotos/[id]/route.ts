/**
 * GET /api/devices/fotos/<id>?w=320|640&v=<cuándo> → la última foto guardada del equipo (JPEG).
 *
 * Sale del disco del servidor, no de la cámara. Con `v` (la fecha de la foto, que da
 * /api/devices/fotos) la dirección no cambia mientras la foto no cambie, y el navegador la guarda.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { leerFotoDeEquipo } from "@/lib/fotos-equipos";
import { ANCHOS_FOTO, type AnchoFoto } from "@/lib/fotos-equipos-reglas";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    if (!(await getSession().catch(() => null))) return new NextResponse("No autorizado", { status: 401 });
    const { id } = await params;
    const w = Number(req.nextUrl.searchParams.get("w"));
    const ancho: AnchoFoto = (ANCHOS_FOTO as readonly number[]).includes(w) ? (w as AnchoFoto) : 320;
    const foto = await leerFotoDeEquipo(id, ancho);
    if (!foto) return new NextResponse("Sin foto", { status: 404, headers: { "Cache-Control": "no-store" } });
    return new NextResponse(new Uint8Array(foto), {
        status: 200,
        headers: {
            "Content-Type": "image/jpeg", "Content-Length": String(foto.length),
            // Privada (es la imagen de una cámara) y, con la fecha en la dirección, para siempre.
            "Cache-Control": req.nextUrl.searchParams.get("v") ? "private, max-age=31536000, immutable" : "private, no-cache",
        },
    });
}
