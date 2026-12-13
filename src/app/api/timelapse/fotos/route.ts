import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";

export const dynamic = "force-dynamic";
const TOPE = 6000;

/**
 * GET /api/timelapse/fotos?timelapse=<id>&camara=<id>&desde=AAAA-MM-DD&hasta=AAAA-MM-DD — las fotos de una cámara
 * entre dos días del sitio (los dos inclusive), en orden: lo que necesita el editor de video (13/12/2026) para
 * mostrar la tira, previsualizar y dejar sacar las que no sirven. Los huecos no van: acá sólo hay imágenes.
 */
export async function GET(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const q = req.nextUrl.searchParams, dia = /^\d{4}-\d{2}-\d{2}$/;
    const d1 = q.get("desde") || "", d2 = q.get("hasta") || d1;
    if (!dia.test(d1) || !dia.test(d2) || d2 < d1) return NextResponse.json({ ok: false, error: "Falta el rango de días (desde y hasta)." }, { status: 400 });
    // El día del sitio (Montevideo, UTC−3 todo el año) en instantes.
    const desde = new Date(`${d1}T00:00:00-03:00`), hasta = new Date(new Date(`${d2}T00:00:00-03:00`).getTime() + 86_400_000);
    const where = { timelapseId: q.get("timelapse") || "", deviceId: q.get("camara") || "", estado: "OK", instante: { gte: desde, lt: hasta } };
    const [fotos, total, extremos] = await Promise.all([
        prisma.timelapseFoto.findMany({ where, orderBy: { instante: "asc" }, take: TOPE, select: { id: true, instante: true, excluida: true, ancho: true, alto: true } }),
        prisma.timelapseFoto.count({ where }),
        prisma.timelapseFoto.aggregate({ where: { timelapseId: where.timelapseId, deviceId: where.deviceId, estado: "OK" }, _min: { instante: true }, _max: { instante: true } }),
    ]);
    return NextResponse.json({ ok: true, fotos, total, recortado: total > fotos.length, primera: extremos._min.instante, ultima: extremos._max.instante }, { headers: { "Cache-Control": "no-store" } });
}
