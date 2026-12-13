import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";

export const dynamic = "force-dynamic";

/**
 * GET /api/timelapse/foto?id=<foto>[&w=<ancho>] — la foto, con sesión y permiso. Una foto no cambia: se puede
 * guardar en el navegador. Con `w` sale achicada (la tira del editor muestra cientos: a tamaño completo serían megas).
 * POST { id, excluida } — sacar una foto de los videos, o devolverla. La foto no se borra. Pide «Editar timelapses».
 */
export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const f = await prisma.timelapseFoto.findUnique({ where: { id: req.nextUrl.searchParams.get("id") || "" }, select: { clave: true } });
    if (!f?.clave) return NextResponse.json({ ok: false, error: "Esa foto no existe." }, { status: 404 });
    try {
        const r = await (await getS3Client()).send(new GetObjectCommand({ Bucket: BUCKET, Key: f.clave }));
        const cuerpo = Buffer.from(await r.Body!.transformToByteArray());
        const w = Math.round(Number(req.nextUrl.searchParams.get("w")) || 0);
        if (w >= 80 && w <= 1920) {
            const sharp = (await import("sharp")).default;
            const chica = await sharp(cuerpo).resize({ width: w, withoutEnlargement: true }).jpeg({ quality: w <= 320 ? 70 : 82 }).toBuffer();
            return new NextResponse(new Uint8Array(chica), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400, immutable" } });
        }
        return new NextResponse(cuerpo, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400, immutable" } });
    } catch (e: any) {
        console.error("[timelapse] foto", e?.message || e);
        return NextResponse.json({ ok: false, error: "No se pudo leer la foto del almacén." }, { status: 502 });
    }
}

export async function POST(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "editar timelapses"); if (no) return no;
    const b = await req.json().catch(() => ({}));
    if (typeof b?.id !== "string" || typeof b?.excluida !== "boolean") return NextResponse.json({ ok: false, error: "Falta la foto o qué hacer con ella." }, { status: 400 });
    const r = await prisma.timelapseFoto.updateMany({ where: { id: b.id, estado: "OK" }, data: { excluida: b.excluida } });
    if (!r.count) return NextResponse.json({ ok: false, error: "Esa foto no existe." }, { status: 404 });
    return NextResponse.json({ ok: true, excluida: b.excluida });
}
