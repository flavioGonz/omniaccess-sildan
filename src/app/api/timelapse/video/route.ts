import { NextRequest, NextResponse } from "next/server";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { BUCKET } from "@/lib/timelapse";
import { limpiarOpcionesVideo, enFranjaVideo } from "@/lib/timelapse-video";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;
/** Cuántos pedidos puede haber esperando a la vez: el servidor arma de a uno y con prioridad baja. */
const COLA_MAX = 6;

/**
 * Los VIDEOS de un timelapse (13/12/2026, openspec timelapse, etapa 1).
 *  GET    ?timelapse=<id>                         → sus videos, del más nuevo al más viejo, con su avance.
 *  POST   { timelapse, camara, desde, hasta (AAAA-MM-DD, inclusive), opciones } → pide el video de esos días de ESA
 *         cámara con lo elegido en el editor (título, duración, franja, formato, encuadre…). Lo arma timelapse-worker.
 *  DELETE ?id=<video>                             → borra el video (el archivo y la fila). Las fotos no se tocan.
 * Ver pide «Timelapse»; pedir y borrar, «Editar timelapses».
 */
export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const timelapseId = req.nextUrl.searchParams.get("timelapse") || "";
    const videos = await prisma.timelapseVideo.findMany({ where: { timelapseId }, orderBy: { createdAt: "desc" }, take: 60,
        select: { id: true, deviceId: true, desde: true, hasta: true, estado: true, avance: true, bytes: true, fotos: true, segundos: true, motivo: true, pedidoPor: true, createdAt: true, opciones: true, ancho: true, alto: true } });
    return NextResponse.json({ ok: true, videos }, { headers: SIN_CACHE });
}

export async function POST(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "armar videos de timelapse"); if (no) return no;
    const b = await req.json().catch(() => ({}));
    const t = await prisma.timelapse.findUnique({ where: { id: String(b?.timelapse || "") } });
    if (!t) return NextResponse.json({ ok: false, error: "Ese timelapse no existe." }, { status: 404 });
    // Varias cámaras (mosaico o recorrido): las elegidas que sean de este timelapse; la primera es «la» del pedido.
    const varias = limpiarOpcionesVideo(b?.opciones).camaras.filter((c) => t.camaras.includes(c));
    const camara = varias[0] || String(b?.camara || "");
    if (!t.camaras.includes(camara)) return NextResponse.json({ ok: false, error: "Esa cámara no es de este timelapse." }, { status: 400 });
    const esDia = /^\d{4}-\d{2}-\d{2}$/;
    const d1 = String(b?.desde || b?.dia || ""), d2 = String(b?.hasta || d1);
    if (!esDia.test(d1) || !esDia.test(d2) || d2 < d1) return NextResponse.json({ ok: false, error: "Falta el rango de días (desde y hasta)." }, { status: 400 });
    // Los días del sitio (Montevideo, UTC−3 todo el año) en instantes, igual que el detalle.
    const desde = new Date(`${d1}T00:00:00-03:00`), hasta = new Date(new Date(`${d2}T00:00:00-03:00`).getTime() + 86_400_000);
    if (Number.isNaN(desde.getTime()) || Number.isNaN(hasta.getTime())) return NextResponse.json({ ok: false, error: "Ese día no existe." }, { status: 400 });
    if (hasta.getTime() - desde.getTime() > 400 * 86_400_000) return NextResponse.json({ ok: false, error: "Un video abarca hasta 400 días." }, { status: 400 });
    const opciones = { ...limpiarOpcionesVideo(b?.opciones), camaras: varias.length > 1 ? varias : [] };
    const [instantes, enCola] = await Promise.all([
        prisma.timelapseFoto.findMany({ where: { timelapseId: t.id, deviceId: { in: varias.length > 1 ? varias : [camara] }, estado: "OK", excluida: false, instante: { gte: desde, lt: hasta } }, select: { instante: true } }),
        prisma.timelapseVideo.count({ where: { estado: { in: ["COLA", "ARMANDO"] } } }),
    ]);
    const fotos = instantes.filter((f) => enFranjaVideo(f.instante.getTime(), opciones)).length;
    if (fotos < 2) return NextResponse.json({ ok: false, error: fotos ? "Con ese rango queda una sola foto: hacen falta al menos dos." : "Con ese rango y esa franja no queda ninguna foto." }, { status: 400 });
    if (enCola >= COLA_MAX) return NextResponse.json({ ok: false, error: `Ya hay ${enCola} videos esperando: el servidor los arma de a uno. Probá cuando termine alguno.` }, { status: 429 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s: any = await getSession().catch(() => null);
    const video = await prisma.timelapseVideo.create({ data: { timelapseId: t.id, deviceId: camara, desde, hasta, opciones, pedidoPor: s?.name || s?.userId || null } });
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
