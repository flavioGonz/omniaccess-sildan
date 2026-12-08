import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { CANAL_NVR } from "@/lib/vision-camaras";
import { registrarCanalNvr } from "@/lib/go2rtc-sync";
import { primerCuadro } from "@/lib/go2rtc-cuadros";

export const dynamic = "force-dynamic";

const TIEMPO_CUADRO_MS = 8000;

/**
 * GET /api/vision/cuadro?camara=<id> — el cuadro de este momento, del MISMO stream que mira
 * vision-worker (el substream de go2rtc). Lo usa el editor de reglas para dibujar la línea o
 * la zona: dibujarla sobre otra fuente (el snapshot ISAPI, con otro encuadre o proporción)
 * la dejaría corrida respecto de lo que analiza el worker.
 */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("No es una vista de pantalla.");
    const id = req.nextUrl.searchParams.get("camara") || "";
    // Un canal de NVR en OmniVision (nvrch-<nvr>-<ch>): su stream se registra si falta, como lo hace el worker.
    const canal = CANAL_NVR.exec(id);
    if (canal) { if (!(await registrarCanalNvr(canal[1], Number(canal[2])))) return NextResponse.json({ error: "No existe ese NVR" }, { status: 404 }); }
    else if (!(await prisma.device.findUnique({ where: { id }, select: { id: true } }))) return NextResponse.json({ error: "No existe esa cámara" }, { status: 404 });
    const b = await primerCuadro([`lpr_${id}`, `lpr_${id}_hd`], { timeoutMs: TIEMPO_CUADRO_MS, forzar: true });
    if (b) return new Response(new Uint8Array(b), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "go2rtc no entregó un cuadro de esa cámara" }, { status: 502 });
}
