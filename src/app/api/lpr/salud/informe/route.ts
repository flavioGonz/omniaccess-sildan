import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { leerMarca } from "@/lib/informes/marca";
import { informeMensual, diaDelBarrio } from "@/lib/salud-lectura-servidor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/lpr/salud/informe?mes=2026-11 — el informe mensual de lectura de matrículas, en PDF, para
 * la administración (30/11). Sin `mes`, el mes en curso. Lo arma lib/informes/salud-pdf con lo que
 * la vuelta de cada hora dejó guardado; no vuelve a contar eventos.
 */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated || auth.pantalla) return unauthorizedResponse();
    const mes = req.nextUrl.searchParams.get("mes") || diaDelBarrio().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes) || mes > diaDelBarrio().slice(0, 7)) return NextResponse.json({ error: "Ese mes no se puede informar." }, { status: 400 });
    const [inf, marca] = await Promise.all([informeMensual(mes), leerMarca()]);
    if (!inf.actual.camaras.some((c) => c.total.capturas > 0)) return NextResponse.json({ error: "No hay lecturas guardadas de ese mes." }, { status: 404 });
    const { saludPdf } = await import("@/lib/informes/salud-pdf");
    const quien = String(auth.name || "panel");
    const buf = await saludPdf(inf, marca, quien);
    const nombre = `lectura-de-matriculas-${mes}.pdf`;
    await prisma.accionSistema.create({ data: { quien, accion: "lpr.salud.informe", objetivo: nombre, ok: true, detalle: `${inf.actual.camaras.length} lectoras · ${inf.avisos.length} avisos` } }).catch(() => { });
    return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${nombre}"`, "Cache-Control": "no-store" } });
}
