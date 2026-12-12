import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";

export const dynamic = "force-dynamic";

/** GET /api/timelapse/foto?id=<foto> — la foto, con sesión y permiso. Una foto no cambia: se puede guardar en el navegador. */
export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const f = await prisma.timelapseFoto.findUnique({ where: { id: req.nextUrl.searchParams.get("id") || "" }, select: { clave: true } });
    if (!f?.clave) return NextResponse.json({ ok: false, error: "Esa foto no existe." }, { status: 404 });
    try {
        const r = await (await getS3Client()).send(new GetObjectCommand({ Bucket: BUCKET, Key: f.clave }));
        const cuerpo = Buffer.from(await r.Body!.transformToByteArray());
        return new NextResponse(cuerpo, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400, immutable" } });
    } catch (e: any) {
        console.error("[timelapse] foto", e?.message || e);
        return NextResponse.json({ ok: false, error: "No se pudo leer la foto del almacén." }, { status: 502 });
    }
}
