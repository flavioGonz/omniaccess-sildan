import { NextRequest, NextResponse } from "next/server";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;
/** Cuántos pedidos puede haber esperando a la vez: el servidor arma de a uno y con prioridad baja. */
const COLA_MAX = 6;

/**
 * Los VIDEOS de un timelapse (13/12/2026, openspec timelapse, etapa 1).
 *  GET    ?timelapse=<id>                         → sus videos, del más nuevo al más viejo, con su avance.
 *  POST   { timelapse, camara, dia: AAAA-MM-DD }  → pide el video de ESE día de ESA cámara. Lo arma timelapse-worker.
 *  DELETE ?id=<video>                             → borra el video (el archivo y la fila). Las fotos no se tocan.
 * Ver pide «Timelapse»; pedir y borrar, «Editar timelapses».
 */
export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const timelapseId = req.nextUrl.searchParams.get("timelapse") || "";
    const videos = await prisma.timelapseVideo.findMany({ where: { timelapseId }, orderBy: { createdAt: "desc" }, take: 60,
        select: { id: true, deviceId: true, desde: true, hasta: true, estado: true, avance: true, bytes: true, fotos: true, segundos: true, motivo: true, pedidoPor: true, createdAt: true } });
    return NextResponse.json({ ok: true, videos }, { headers: SIN_CACHE });
}

export async function POST(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "armar videos de timelapse"); if (no) return no;
    const b = await req.json().catch(() => ({}));
    const t = await prisma.timelapse.findUnique({ where: { id: String(b?.timelapse || "") } });
    if (!t) return NextResponse.json({ ok: false, error: "Ese timelapse no existe." }, { status: 404 });
    const camara = String(b?.camara || "");
    if (!t.camaras.includes(camara)) return NextResponse.json({ ok: false, error: "Esa cámara no es de este timelapse." }, { status: 400 });
    const dia = String(b?.dia || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return NextResponse.json({ ok: false, error: "Falta el día (AAAA-MM-DD)." }, { status: 400 });
    // El día del sitio (Montevideo, UTC−3 todo el año) en instantes, igual que el detalle.
    const desde = new Date(`${dia}T00:00:00-03:00`);
    if (Number.isNaN(desde.getTime())) return NextResponse.json({ ok: false, error: "Ese día no existe." }, { status: 400 });
    const hasta = new Date(desde.getTime() + 86_400_000);
    const [fotos, igual, enCola] = await Promise.all([
        prisma.timelapseFoto.count({ where: { timelapseId: t.id, deviceId: camara, estado: "OK", instante: { gte: desde, lt: hasta } } }),
        prisma.timelapseVideo.findFirst({ where: { timelapseId: t.id, deviceId: camara, desde, hasta, estado: { in: ["COLA", "ARMANDO"] } }, select: { id: true } }),
        prisma.timelapseVideo.count({ where: { estado: { in: ["COLA", "ARMANDO"] } } }),
    ]);
    if (fotos < 2) return NextResponse.json({ ok: false, error: fotos ? "Ese día esta cámara tiene una sola foto: hacen falta al menos dos." : "Ese día esta cámara no tiene fotos." }, { status: 400 });
    if (igual) return NextResponse.json({ ok: false, error: "Ese video ya está pedido y todavía se está armando." }, { status: 409 });
    if (enCola >= COLA_MAX) return NextResponse.json({ ok: false, error: `Ya hay ${enCola} videos esperando: el servidor los arma de a uno. Probá cuando termine alguno.` }, { status: 429 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s: any = await getSession().catch(() => null);
    const video = await prisma.timelapseVideo.create({ data: { timelapseId: t.id, deviceId: camara, desde, hasta, pedidoPor: s?.name || s?.userId || null } });
    return NextResponse.json({ ok: true, video: { id: video.id }, fotos, antes: enCola });
}

export async function DELETE(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "borrar videos de timelapse"); if (no) return no;
    const v = await prisma.timelapseVideo.findUnique({ where: { id: req.nextUrl.searchParams.get("id") || "" } });
    if (!v) return NextResponse.json({ ok: false, error: "Ese video no existe." }, { status: 404 });
    if (v.estado === "ARMANDO") return NextResponse.json({ ok: false, error: "Se está armando ahora: se puede borrar cuando termine." }, { status: 409 });
    if (v.clave) {
        try { await (await getS3Client()).send(new DeleteObjectCommand({ Bucket: BUCKET, Key: v.clave })); }
        catch (e) { console.error("[timelapse] borrar video", (e as Error)?.message || e); return NextResponse.json({ ok: false, error: "No se pudo borrar el archivo del almacén: el video no se borró." }, { status: 502 }); }
    }
    await prisma.timelapseVideo.delete({ where: { id: v.id } });
    return NextResponse.json({ ok: true });
}
