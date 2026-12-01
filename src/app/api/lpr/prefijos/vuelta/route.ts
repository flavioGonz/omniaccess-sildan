import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { vueltaDePrefijos } from "@/lib/prefijos-servidor";

export const dynamic = "force-dynamic";

/**
 * GET /api/lpr/prefijos/vuelta — una pasada de los prefijos observados y de la corrección en sombra
 * (lib/prefijos-servidor). La llama el proceso de despachos cada pocos minutos, con
 * `x-tracking-token` (el token interno de siempre). No cambia ningún evento. No es una ruta para
 * personas.
 */
export async function GET(req: NextRequest) {
    let token = process.env.TRACKING_TOKEN || "";
    if (!token) { try { token = (await prisma.setting.findUnique({ where: { key: "TRACKING_TOKEN" } }))?.value || ""; } catch { /* sin base */ } }
    if (!token || req.headers.get("x-tracking-token") !== token) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    return NextResponse.json(await vueltaDePrefijos(), { headers: { "Cache-Control": "no-store" } });
}
