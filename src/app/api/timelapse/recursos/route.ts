import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";

export const dynamic = "force-dynamic";
const AUDIO_MAX = 40 * 1024 * 1024, LOGO_MAX = 8 * 1024 * 1024;
const AUDIOS: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac" };

/**
 * Lo que se sube para los videos de timelapse (13/12/2026, Mauricio: «audio acoplado editable… subir fotos PNG y WebP
 * transparentes como logos»). Son de la instalación: sirven para cualquier timelapse.
 *  GET                         → los audios y los logos subidos.
 *  POST (multipart: archivo)   → sube uno. El tipo sale del archivo: PNG o WebP es un logo; mp3, m4a, wav, ogg… un audio.
 *  DELETE ?id=                 → lo borra. Un video ya armado no cambia; uno que se arme después va sin él.
 * Ver pide «Timelapse»; subir y borrar, «Editar timelapses».
 */
export async function GET() {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const recursos = await prisma.timelapseRecurso.findMany({ orderBy: { createdAt: "desc" }, take: 200, select: { id: true, tipo: true, nombre: true, bytes: true, createdAt: true } });
    return NextResponse.json({ ok: true, recursos }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "subir audios y logos"); if (no) return no;
    const f = await req.formData().catch(() => null);
    const a = f?.get("archivo");
    if (!a || typeof a === "string") return NextResponse.json({ ok: false, error: "Falta el archivo." }, { status: 400 });
    const nombre = String(a.name || "archivo").replace(/[\\/\r\n]+/g, " ").trim().slice(0, 80) || "archivo";
    const ext = (nombre.split(".").pop() || "").toLowerCase();
    const buf = Buffer.from(await a.arrayBuffer());
    let tipo: "AUDIO" | "LOGO", mime: string, cuerpo: Buffer = buf, extFinal = ext;
    if (ext === "png" || ext === "webp") {
        if (buf.length > LOGO_MAX) return NextResponse.json({ ok: false, error: "El logo pesa más de 8 MB." }, { status: 413 });
        // Se abre de verdad: un archivo con otra extensión cambiada no pasa. Se guarda como PNG, que es lo que usa el armado.
        try {
            const sharp = (await import("sharp")).default;
            const m = await sharp(buf).metadata();
            if (!m.width || !m.height) throw new Error("sin medidas");
            cuerpo = await sharp(buf).resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).png().toBuffer();
        } catch { return NextResponse.json({ ok: false, error: "Ese archivo no es una imagen PNG o WebP que se pueda abrir." }, { status: 400 }); }
        tipo = "LOGO"; mime = "image/png"; extFinal = "png";
    } else if (AUDIOS[ext]) {
        if (buf.length > AUDIO_MAX) return NextResponse.json({ ok: false, error: "El audio pesa más de 40 MB." }, { status: 413 });
        if (buf.length < 1000) return NextResponse.json({ ok: false, error: "Ese audio está vacío." }, { status: 400 });
        tipo = "AUDIO"; mime = AUDIOS[ext];
    } else return NextResponse.json({ ok: false, error: "Se aceptan logos PNG o WebP y audios mp3, m4a, aac, wav, ogg o flac." }, { status: 400 });
    const clave = `recursos/${tipo.toLowerCase()}/${randomUUID()}.${extFinal}`;
    try { await (await getS3Client()).send(new PutObjectCommand({ Bucket: BUCKET, Key: clave, Body: cuerpo, ContentType: mime })); }
    catch (e) { console.error("[timelapse] subir recurso", (e as Error)?.message || e); return NextResponse.json({ ok: false, error: "No se pudo guardar en el almacén." }, { status: 502 }); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s: any = await getSession().catch(() => null);
    const r = await prisma.timelapseRecurso.create({ data: { tipo, nombre, clave, mime, bytes: cuerpo.length, creadoPor: s?.name || s?.userId || null }, select: { id: true, tipo: true, nombre: true, bytes: true, createdAt: true } });
    return NextResponse.json({ ok: true, recurso: r });
}

export async function DELETE(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "borrar audios y logos"); if (no) return no;
    const r = await prisma.timelapseRecurso.findUnique({ where: { id: req.nextUrl.searchParams.get("id") || "" } });
    if (!r) return NextResponse.json({ ok: false, error: "Ese archivo no existe." }, { status: 404 });
    try { await (await getS3Client()).send(new DeleteObjectCommand({ Bucket: BUCKET, Key: r.clave })); }
    catch (e) { console.error("[timelapse] borrar recurso", (e as Error)?.message || e); return NextResponse.json({ ok: false, error: "No se pudo borrar del almacén: no se borró." }, { status: 502 }); }
    await prisma.timelapseRecurso.delete({ where: { id: r.id } });
    return NextResponse.json({ ok: true });
}
