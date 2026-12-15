import { NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { getChannelMap } from "@/lib/nvr-resolve";
import { ultimosEventos } from "@/lib/silencio";
import { tieneAnalitica, type Leido } from "@/lib/censo-equipo";
import type { DatoEstado } from "@/lib/estado-equipo";

export const dynamic = "force-dynamic";

/** Las cámaras con video: son las que debería grabar un NVR. */
const CAMARAS = new Set(["LPR_CAMERA", "LPR_INTERIOR", "CAMERA"]);

/**
 * GET /api/devices/estado — lo que hace falta para el filtro «Estado» de Dispositivos (lib/estado-equipo):
 * por equipo, cómo quedó su clave en el último censo, si tiene analítica, P2P y tarjeta, si manda
 * eventos y si lo graba algún NVR. Sólo lee lo guardado: no le pregunta nada a ningún equipo.
 * Sin claves ni direcciones.
 */
export async function GET() {
    const a = await verifyApiAuth();
    if (!a.authenticated) return unauthorizedResponse();
    const [equipos, mapa, ultimos] = await Promise.all([
        prisma.device.findMany({ select: { id: true, ip: true, deviceType: true, claveEstado: true, claveVista: true, censo: true } }),
        getChannelMap().catch(() => ({} as Record<string, unknown>)),
        ultimosEventos().catch(() => new Map<string, unknown>()),
    ]);
    const out: Record<string, DatoEstado> = {};
    let censados = 0, ultimoCenso: Date | null = null;
    for (const d of equipos) {
        const leido = (d.censo as Leido | null) ?? null;
        if (d.claveVista) { censados++; if (!ultimoCenso || d.claveVista > ultimoCenso) ultimoCenso = d.claveVista; }
        out[d.id] = {
            clave: d.claveEstado, analitica: tieneAnalitica(leido?.analiticas), p2p: leido?.p2p ?? null, tarjeta: leido?.tarjeta ?? null,
            avisa: ultimos.has(d.id),
            sinNvr: CAMARAS.has(String(d.deviceType)) && !!d.ip && !(mapa as Record<string, unknown>)[d.ip],
        };
    }
    return NextResponse.json({ ok: true, equipos: out, censados, ultimoCenso: ultimoCenso?.toISOString() || null }, { headers: { "Cache-Control": "no-store" } });
}
