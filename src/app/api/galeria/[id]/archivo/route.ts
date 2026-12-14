/**
 * GET /api/galeria/<id>/archivo[?que=mini|vista|bajar] — la foto o el video (9/12).
 *
 *  · sin `que`: el original, para reproducir un video (con `Range`, que es lo que deja adelantarlo).
 *  · `mini`: la miniatura de la grilla. `vista`: la foto a tamaño de pantalla.
 *  · `bajar`: el original, como descarga.
 *
 * Tres cuidados, porque sale del mismo origen que el panel:
 *  · pide sesión y permiso de ver (el middleware deja pasar cualquier GET con sesión);
 *  · el tipo es el que se midió al guardar, y va con `nosniff`: el navegador no adivina otro;
 *  · no se guarda en cachés compartidas (`private`): es material de un cliente.
 */
import fs from "fs";
import { Readable } from "stream";
import { NextRequest, NextResponse } from "next/server";
import { leerRango } from "@/lib/galeria";
import { archivoDeItem } from "@/lib/galeria-servidor";
import { sesionGaleria } from "@/lib/galeria-acceso";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!/^[a-z0-9]{10,40}$/.test(id)) return new NextResponse(null, { status: 404 });
    const a = await sesionGaleria("ver", { itemId: id });
    if (a.no) return a.no;
    const pedido = req.nextUrl.searchParams.get("que");
    const que = pedido === "mini" || pedido === "vista" ? pedido : "original";
    const f = await archivoDeItem(id, que).catch(() => null);
    if (!f) return new NextResponse(null, { status: 404 });

    const cabeceras: Record<string, string> = {
        "Content-Type": f.mime,
        "X-Content-Type-Options": "nosniff",
        "Accept-Ranges": "bytes",
        // Un ítem no cambia nunca (se borra y se sube otro): se puede guardar un buen rato.
        "Cache-Control": "private, max-age=86400",
        "Content-Disposition": `${pedido === "bajar" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.nombre)}`,
    };
    const rango = leerRango(req.headers.get("range"), f.bytes);
    if (rango === null) return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${f.bytes}` } });
    const desde = rango === "todo" ? 0 : rango.desde, hasta = rango === "todo" ? f.bytes - 1 : rango.hasta;
    const flujo = Readable.toWeb(fs.createReadStream(f.ruta, { start: desde, end: hasta })) as unknown as ReadableStream;
    cabeceras["Content-Length"] = String(hasta - desde + 1);
    if (rango !== "todo") cabeceras["Content-Range"] = `bytes ${desde}-${hasta}/${f.bytes}`;
    return new NextResponse(flujo, { status: rango === "todo" ? 200 : 206, headers: cabeceras });
}
