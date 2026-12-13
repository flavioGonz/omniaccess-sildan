import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { fechaDelSitio } from "@/lib/timelapse";
import { limpiarHitos } from "@/lib/timelapse-video";

export const dynamic = "force-dynamic";

/**
 * GET /api/timelapse/<id>?dia=AAAA-MM-DD — un timelapse por dentro: de cada cámara, cuántas fotos y huecos
 * lleva y el último motivo de un hueco; y las fotos y los huecos de UN día (el de hoy si no se dice), en orden.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const { id } = await ctx.params;
    const t = await prisma.timelapse.findUnique({ where: { id } });
    if (!t) return NextResponse.json({ ok: false, error: "Ese timelapse no existe." }, { status: 404 });
    const pedido = req.nextUrl.searchParams.get("dia") || "";
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(pedido) ? pedido : fechaDelSitio(Date.now());
    // El día del sitio (Montevideo, UTC−3 todo el año) en instantes.
    const desde = new Date(`${dia}T00:00:00-03:00`), hasta = new Date(desde.getTime() + 86_400_000);
    const [cuentas, equipos, delDia, faltas, primera] = await Promise.all([
        prisma.timelapseFoto.groupBy({ by: ["deviceId", "estado"], where: { timelapseId: t.id }, _count: true, _sum: { bytes: true } }),
        prisma.device.findMany({ where: { id: { in: t.camaras } }, select: { id: true, name: true } }),
        prisma.timelapseFoto.findMany({ where: { timelapseId: t.id, instante: { gte: desde, lt: hasta } }, orderBy: { instante: "asc" }, select: { id: true, deviceId: true, instante: true, estado: true, motivo: true, bytes: true }, take: 4000 }),
        prisma.timelapseFoto.findMany({ where: { timelapseId: t.id, estado: "FALTA" }, orderBy: { instante: "desc" }, distinct: ["deviceId"], select: { deviceId: true, motivo: true, instante: true } }),
        prisma.timelapseFoto.findFirst({ where: { timelapseId: t.id }, orderBy: { instante: "asc" }, select: { instante: true } }),
    ]);
    const nombre = Object.fromEntries(equipos.map((e) => [e.id, e.name]));
    return NextResponse.json({
        ok: true, timelapse: t, dia, primerDia: primera ? fechaDelSitio(primera.instante.getTime()) : null,
        camaras: t.camaras.map((c) => {
            const de = cuentas.filter((x) => x.deviceId === c), f = faltas.find((x) => x.deviceId === c);
            return { id: c, nombre: nombre[c] || null, fotos: de.find((x) => x.estado === "OK")?._count || 0, huecos: de.find((x) => x.estado === "FALTA")?._count || 0, bytes: de.find((x) => x.estado === "OK")?._sum.bytes || 0, ultimoHueco: f ? { motivo: f.motivo, instante: f.instante } : null };
        }),
        fotos: delDia,
    }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * PUT /api/timelapse/<id> { inicio: AAAA-MM-DD | null, hitos: [{ id, fecha, nombre }] } — el inicio del proyecto y sus
 * hitos (13/12/2026, Mauricio: «agregarle datos de semana, días, hitos me parece estupendo»). Los videos cuentan
 * «Semana · Día» desde el inicio y rotulan cada hito cuando el tiempo llega a su día. Pide «Editar timelapses».
 */
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "editar timelapses"); if (no) return no;
    const { id } = await ctx.params;
    const b = await req.json().catch(() => ({}));
    const esDia = (x: unknown) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`));
    const data: { inicio?: string | null; hitos?: { id: string; fecha: string; nombre: string }[] } = {};
    if ("inicio" in (b || {})) { if (b.inicio !== null && !esDia(b.inicio)) return NextResponse.json({ ok: false, error: "El inicio tiene que ser una fecha." }, { status: 400 }); data.inicio = b.inicio; }
    if ("hitos" in (b || {})) data.hitos = limpiarHitos(b.hitos).filter((h) => esDia(h.fecha));
    const t = await prisma.timelapse.update({ where: { id }, data, select: { inicio: true, hitos: true } }).catch(() => null);
    if (!t) return NextResponse.json({ ok: false, error: "Ese timelapse no existe." }, { status: 404 });
    return NextResponse.json({ ok: true, inicio: t.inicio, hitos: t.hitos || [] });
}
