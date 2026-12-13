import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";

export const dynamic = "force-dynamic";

/** GET /api/timelapse/recursos/archivo?id= — el audio o el logo subido, con sesión y permiso (para escucharlo y verlo en el editor). */
export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const r = await prisma.timelapseRecurso.findUnique({ where: { id: req.nextUrl.searchParams.get("id") || "" }, select: { clave: true, mime: true } });
    if (!r) return NextResponse.json({ ok: false, error: "Ese archivo no existe." }, { status: 404 });
    const rango = req.headers.get("range") || undefined;
    try {
        const o = await (await getS3Client()).send(new GetObjectCommand({ Bucket: BUCKET, Key: r.clave, Range: rango && /^bytes=\d*-\d*$/.test(rango) ? rango : undefined }));
        const h = new Headers({ "Content-Type": r.mime, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=86400, immutable" });
        if (o.ContentLength != null) h.set("Content-Length", String(o.ContentLength));
        if (o.ContentRange) h.set("Content-Range", o.ContentRange);
        return new NextResponse(o.Body!.transformToWebStream(), { status: o.ContentRange ? 206 : 200, headers: h });
    } catch (e) {
        console.error("[timelapse] recurso", (e as Error)?.message || e);
        return NextResponse.json({ ok: false, error: "No se pudo leer del almacén." }, { status: 502 });
    }
}
