/**
 * POST /api/infraestructura/importar?aplicar=0|1 — cuerpo: el .xlsx de relevamiento (14/12).
 *
 * Con aplicar=0 sólo dice qué haría (nada se guarda). Con aplicar=1 vuelve a leer el archivo,
 * vuelve a planificar contra la base de AHORA (lo que alguien cambió entre la vista previa y el
 * aplicar cuenta) y aplica las filas sin problemas en una sola transacción.
 */
import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import { accesoInfra, puede, MENSAJE_SIN_PERMISO } from "@/lib/infraestructura-acceso";
import { leerFilas, planPlanilla } from "@/lib/infraestructura-planilla";
import { auditar } from "@/lib/centrales/sesion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: NextRequest) {
    const a = await accesoInfra();
    if (!a) return NextResponse.json({ ok: false, error: "Sin sesión." }, { status: 401 });
    if (!puede(a, "red") || !puede(a, "editar")) return NextResponse.json({ ok: false, error: MENSAJE_SIN_PERMISO.red }, { status: 403 });
    const aplicar = req.nextUrl.searchParams.get("aplicar") === "1";

    const buf = Buffer.from(await req.arrayBuffer());
    if (!buf.length) return NextResponse.json({ ok: false, error: "No llegó ningún archivo." }, { status: 400 });
    if (buf.length > MAX_BYTES) return NextResponse.json({ ok: false, error: "La planilla pesa más de 5 MB: no parece la de relevamiento." }, { status: 413 });

    const filasCrudas: unknown[][] = [];
    try {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buf as unknown as ArrayBuffer);
        const ws = wb.getWorksheet("Puntos") || wb.worksheets[0];
        if (!ws) return NextResponse.json({ ok: false, error: "La planilla no tiene hojas." }, { status: 400 });
        ws.eachRow({ includeEmpty: true }, (row, n) => {
            const v = Array.isArray(row.values) ? (row.values as unknown[]).slice(1) : [];
            filasCrudas[n - 1] = v;
        });
    } catch {
        return NextResponse.json({ ok: false, error: "No se pudo leer el archivo: tiene que ser un .xlsx." }, { status: 400 });
    }
    for (let i = 0; i < filasCrudas.length; i++) if (!filasCrudas[i]) filasCrudas[i] = [];
    const filas = leerFilas(filasCrudas);
    if (!filas) return NextResponse.json({ ok: false, error: "No encontré la fila de encabezados (con «#» y «Etapa»)." }, { status: 400 });

    try {
        const [puntos, camaras, equipos, administraciones] = await Promise.all([
            prisma.puntoInstalacion.findMany({ select: { id: true, n: true, administracionId: true } }),
            prisma.camaraInstalada.findMany({ select: { id: true, numero: true, puntoId: true, deviceId: true } }),
            prisma.device.findMany({ select: { id: true, name: true } }),
            prisma.administracion.findMany({ select: { id: true, sigla: true, nombre: true } }),
        ]);
        const plan = planPlanilla(filas, { puntos, camaras, equipos, administraciones });
        if (!aplicar) return NextResponse.json({ ok: true, aplicado: false, ...plan });

        const acciones = plan.filas.flatMap((f) => f.acciones);
        await prisma.$transaction(async (tx) => {
            // Primero las etapas: las cámaras nuevas ya vienen con su administración resuelta.
            for (const x of acciones) if (x.tipo === "adminPunto") await tx.puntoInstalacion.update({ where: { id: x.puntoId }, data: { administracionId: x.administracionId } });
            const orden = new Map<string, number>();
            for (const c of camaras) orden.set(c.puntoId, (orden.get(c.puntoId) || 0) + 1);
            for (const x of acciones) {
                if (x.tipo === "crearCamara") {
                    const o = orden.get(x.puntoId) || 0; orden.set(x.puntoId, o + 1);
                    await tx.camaraInstalada.create({ data: { numero: x.numero, puntoId: x.puntoId, deviceId: x.deviceId, administracionId: x.administracionId, orden: o } });
                } else if (x.tipo === "enlazar") {
                    await tx.camaraInstalada.update({ where: { id: x.camaraId }, data: { deviceId: x.deviceId } });
                }
            }
        });
        await auditar({ name: a.quien }, "Importó la planilla de cámaras", "Infraestructura", true,
            `${plan.resumen.aCrear} cámaras nuevas, ${plan.resumen.aCambiar} cambios, ${plan.resumen.conProblemas} filas con problemas`).catch(() => { });
        return NextResponse.json({ ok: true, aplicado: true, ...plan });
    } catch {
        // Si algo chocó dentro de la transacción (otro cambió la base en el medio), no quedó nada a medias.
        return NextResponse.json({ ok: false, error: "No se pudo aplicar: no se guardó nada. Volvé a pedir la vista previa." }, { status: 409 });
    }
}
