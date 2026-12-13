import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";

export const dynamic = "force-dynamic";

/**
 * GET /api/timelapse/video/archivo?id=<video>[&descargar=1] — el MP4, con sesión y permiso.
 * Pasa el pedido de rango al almacén: sin eso el reproductor del navegador no puede saltar a la mitad.
 */
export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const v = await prisma.timelapseVideo.findUnique({ where: { id: req.nextUrl.searchParams.get("id") || "" }, select: { clave: true, estado: true, desde: true, timelapse: { select: { nombre: true } } } });
    if (!v?.clave || v.estado !== "LISTO") return NextResponse.json({ ok: false, error: "Ese video no existe o todavía no está armado." }, { status: 404 });
    const rango = req.headers.get("range") || undefined;
    try {
        const r = await (await getS3Client()).send(new GetObjectCommand({ Bucket: BUCKET, Key: v.clave, Range: rango && /^bytes=\d*-\d*$/.test(rango) ? rango : undefined }));
        const h = new Headers({ "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" });
        if (r.ContentLength != null) h.set("Content-Length", String(r.ContentLength));
        if (r.ContentRange) h.set("Content-Range", r.ContentRange);
        if (req.nextUrl.searchParams.get("descargar")) {
            const nombre = `${v.timelapse.nombre}-${v.desde.toISOString().slice(0, 10)}`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(0, 80);
            h.set("Content-Disposition", `attachment; filename="timelapse-${nombre}.mp4"`);
        }
        return new NextResponse(r.Body!.transformToWebStream(), { status: r.ContentRange ? 206 : 200, headers: h });
    } catch (e) {
        console.error("[timelapse] video", (e as Error)?.message || e);
        return NextResponse.json({ ok: false, error: "No se pudo leer el video del almacén." }, { status: 502 });
    }
}
