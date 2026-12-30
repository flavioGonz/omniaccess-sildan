export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { autorizarMonitor, SIN_CACHE } from "@/lib/monitor/servidor";
import { prisma } from "@/lib/prisma";
import { camarasCaidas, type Caido } from "@/lib/grabadores-caidos-reglas";

/**
 * GET /api/monitor/camaras/caidos → { caidos: { <camId>: { grabador, desde } } }
 * Las cámaras que hoy no pueden dar video porque su grabador no está llamando al centro (el porqué en
 * lib/grabadores-caidos-reglas). La piden todos los cuadros de video a la vez, cada 20 s: se guarda 8 s.
 * Mismo alcance que la grilla de cámaras: quien puede verlas puede saber por qué no se ven.
 */
let guardado: { al: number; caidos: Record<string, Caido> } | null = null;

export async function GET() {
    const p = await autorizarMonitor("/api/monitor/camaras");
    if (p.error) return p.error;
    if (guardado && Date.now() - guardado.al < 8000) return NextResponse.json({ caidos: guardado.caidos }, { headers: SIN_CACHE });
    try {
        const abiertos = await prisma.corteConexion.findMany({ where: { fin: null }, select: { deviceId: true, inicio: true } });
        let caidos: Record<string, Caido> = {};
        if (abiertos.length) {
            const [equipos, camaras, mapa] = await Promise.all([
                prisma.device.findMany({ where: { id: { in: abiertos.map((c) => c.deviceId) } }, select: { id: true, name: true } }),
                prisma.device.findMany({ select: { id: true, ip: true } }),
                prisma.setting.findUnique({ where: { key: "NVR_CHANNEL_MAP" } }),
            ]);
            let m = {}; try { m = JSON.parse(mapa?.value || "{}"); } catch { /* sin mapa: sólo los equipos sueltos */ }
            caidos = camarasCaidas(abiertos, new Map(equipos.map((e) => [e.id, e.name])), camaras, m);
        }
        guardado = { al: Date.now(), caidos };
        return NextResponse.json({ caidos }, { headers: SIN_CACHE });
    } catch (e) {
        // Sin este dato el video se comporta como antes (reintenta): no es para tirar la grilla, pero se dice.
        console.error("[caidos]", e instanceof Error ? e.message : e);
        return NextResponse.json({ error: "No se pudo saber qué grabadores están afuera" }, { status: 500, headers: SIN_CACHE });
    }
}
