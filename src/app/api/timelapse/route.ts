import { NextRequest, NextResponse } from "next/server";
import { DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { exigirFuncion } from "@/lib/funcion-servidor";
import { getS3Client } from "@/lib/s3";
import { clientesDeLaBandeja } from "@/lib/bandeja";
import { BUCKET, TOPE_GB_DEFECTO, limpiarTimelapse, proximoInstante } from "@/lib/timelapse";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

/**
 * Los timelapses (12/12, openspec timelapse, etapa 1).
 *  GET    → la lista, cada uno con cuántas fotos y huecos lleva, cuánto ocupa, su última foto y cuándo saca
 *           la próxima; las cámaras que se pueden elegir; y cómo está el proceso que saca las fotos.
 *  POST   { ...timelapse } → alta (sin id) o cambio (con id). { id, activo } → pausar o reanudar.
 *  DELETE ?id= → borrarlo CON sus fotos (del almacén y de la base). No se puede deshacer.
 */
export async function GET() {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso(["timelapse", "timelapse.editar"], "timelapse"); if (no) return no;
    const [lista, cuentas, equipos, estadoFila, topeFila, { clienteDe, guardados }] = await Promise.all([
        prisma.timelapse.findMany({ orderBy: { createdAt: "desc" } }),
        prisma.timelapseFoto.groupBy({ by: ["timelapseId", "estado"], _count: true, _sum: { bytes: true }, _max: { instante: true } }),
        prisma.device.findMany({ where: { deviceType: { in: ["CAMERA", "LPR_CAMERA", "LPR_INTERIOR", "QUEUE_COUNTER"] as any } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
        prisma.setting.findUnique({ where: { key: "TIMELAPSE_ESTADO" } }).catch(() => null),
        prisma.setting.findUnique({ where: { key: "TIMELAPSE_TOPE_GB" } }).catch(() => null),
        clientesDeLaBandeja().catch(() => ({ clienteDe: {} as Record<string, string>, guardados: [] as { id: string; nombre: string }[] })),
    ]);
    const nombreCliente = Object.fromEntries(guardados.map((c) => [c.id, c.nombre]));
    const ultimas = await Promise.all(lista.map((t) => prisma.timelapseFoto.findFirst({ where: { timelapseId: t.id, estado: "OK" }, orderBy: { instante: "desc" }, select: { id: true, instante: true, deviceId: true } })));
    let estado: any = null; try { estado = JSON.parse(estadoFila?.value || "null"); } catch { estado = null; }
    const s: any = await getSession().catch(() => null);
    return NextResponse.json({
        ok: true,
        lista: lista.map((t, i) => {
            const de = cuentas.filter((c) => c.timelapseId === t.id), bien = de.find((c) => c.estado === "OK"), falta = de.find((c) => c.estado === "FALTA");
            return { ...t, fotos: bien?._count || 0, huecos: falta?._count || 0, bytes: bien?._sum.bytes || 0, ultima: ultimas[i] ? { id: ultimas[i]!.id, instante: ultimas[i]!.instante, deviceId: ultimas[i]!.deviceId } : null, proxima: proximoInstante(t) };
        }),
        camaras: equipos.map((e) => ({ id: e.id, nombre: e.name, cliente: nombreCliente[clienteDe[e.id]] || null })),
        // Lo que dice el proceso: si no escribió su estado en el último minuto, no está corriendo, y eso se muestra.
        proceso: { vivo: !!estado?.t && Date.now() - Date.parse(estado.t) < 75_000, frenado: estado?.frenado || null, ultimoError: estado?.ultimoError || null, usadoBytes: Number(estado?.usadoBytes) || 0, topeGb: Number(topeFila?.value) || TOPE_GB_DEFECTO },
        puede: { editar: tieneAlguno(permisosDeSesion(s), "timelapse.editar") },
    }, { headers: SIN_CACHE });
}

export async function POST(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "editar timelapses"); if (no) return no;
    const b: any = await req.json().catch(() => ({}));
    const id = typeof b?.id === "string" ? b.id : null;
    const previo = id ? await prisma.timelapse.findUnique({ where: { id } }) : null;
    if (id && !previo) return NextResponse.json({ ok: false, error: "Ese timelapse no existe." }, { status: 404 });
    // Sólo pausar o reanudar.
    if (previo && typeof b.activo === "boolean" && b.nombre === undefined) {
        return NextResponse.json({ ok: true, timelapse: await prisma.timelapse.update({ where: { id: previo.id }, data: { activo: b.activo } }) });
    }
    const r = limpiarTimelapse(b);
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 400 });
    // Las cámaras tienen que existir: un id cualquiera dejaría un timelapse sacando huecos para siempre.
    const existen = new Set((await prisma.device.findMany({ where: { id: { in: r.datos.camaras } }, select: { id: true } })).map((d) => d.id));
    const camaras = r.datos.camaras.filter((c) => existen.has(c));
    if (!camaras.length) return NextResponse.json({ ok: false, error: "Ninguna de esas cámaras existe." }, { status: 400 });
    const s: any = await getSession().catch(() => null);
    const datos = { ...r.datos, camaras };
    const timelapse = previo ? await prisma.timelapse.update({ where: { id: previo.id }, data: datos }) : await prisma.timelapse.create({ data: { ...datos, creadoPor: s?.name || s?.userId || null } });
    return NextResponse.json({ ok: true, timelapse });
}

export async function DELETE(req: NextRequest) {
    const off = await exigirFuncion("FUNC_TIMELAPSE"); if (off) return off;
    const no = await rechazoPorPermiso("timelapse.editar", "borrar timelapses"); if (no) return no;
    const id = req.nextUrl.searchParams.get("id") || "";
    const t = await prisma.timelapse.findUnique({ where: { id } });
    if (!t) return NextResponse.json({ ok: false, error: "Ese timelapse no existe." }, { status: 404 });
    // Primero las fotos del almacén (todo lo que cuelga de su carpeta), después las filas: si el almacén
    // falla no queda un timelapse borrado con sus fotos huérfanas ocupando disco.
    let archivos = 0;
    try {
        const s3 = await getS3Client();
        for (let token: string | undefined, vueltas = 0; vueltas < 500; vueltas++) {
            const l = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `${t.id}/`, ContinuationToken: token }));
            const objs = (l.Contents || []).map((o) => ({ Key: o.Key! }));
            if (objs.length) { await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: objs, Quiet: true } })); archivos += objs.length; }
            if (!l.IsTruncated) break; token = l.NextContinuationToken;
        }
    } catch (e: any) {
        // Sin cubo todavía (nunca sacó una foto) no hay nada que borrar ahí.
        if (!/NoSuchBucket/i.test(String(e?.name || e?.message))) { console.error("[timelapse] borrar fotos", e?.message || e); return NextResponse.json({ ok: false, error: "No se pudieron borrar sus fotos del almacén: el timelapse no se borró." }, { status: 502 }); }
    }
    await prisma.timelapse.delete({ where: { id: t.id } });
    return NextResponse.json({ ok: true, archivos });
}
