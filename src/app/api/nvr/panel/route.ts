export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";
import { getNvrChannels } from "@/app/actions/nvr";
import { capacidadNvr, saludNvr } from "@/lib/salud-nvr";

/**
 * GET /api/nvr/panel?nvr=<id> — lo que dibuja la cabecera del NVR en su ficha: un puerto por
 * canal (con cámara o vacío, conectado o no, y si esa cámara es un equipo de OmniAccess) y la
 * salud del grabador con sus discos.
 */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const id = req.nextUrl.searchParams.get("nvr") || "";
    const nvr = await prisma.device.findUnique({ where: { id } });
    if (!nvr || String(nvr.deviceType) !== "NVR") return NextResponse.json({ ok: false, error: "NVR no encontrado" }, { status: 404 });

    /*
     * Un grabador Hikvision que entra por ISUP (7/12): no tiene dirección a la que ir a preguntarle. Sus canales
     * los da el servicio de ISUP (los leyó por el túnel) y los discos se le piden por ahí mismo.
     */
    if (String(nvr.brand).toUpperCase() === "HIKVISION" && String(nvr.ip || "").startsWith("p2p:")) {
        const { estadoIsup, ISUP } = await import("@/lib/hik-isup");
        const v = ((await estadoIsup())?.equipos || []).find((e: any) => e.deviceId === nvr.id);
        const lista: { ch: number; nombre: string; enLinea?: boolean }[] = v?.canales || [];
        const propias = await prisma.device.findMany({ where: { ip: { startsWith: `${nvr.ip}#` } }, select: { id: true, name: true, deviceType: true, ip: true } });
        const porIp = new Map(propias.map((e) => [e.ip, e]));
        let discos: any[] | null = null; const t0 = Date.now(); let latenciaMs: number | null = null;
        if (v?.conectado) {
            try {
                const r = await fetch(`${ISUP}/isapi`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ deviceId: nvr.id, pedido: "GET /ISAPI/ContentMgmt/Storage" }), signal: AbortSignal.timeout(8000) });
                const x = String((await r.json())?.texto || ""); if (r.ok) latenciaMs = Date.now() - t0;
                const et = (b: string, e: string) => (new RegExp(`<${e}[^>]*>([^<]*)</${e}>`).exec(b)?.[1] || "").trim();
                discos = (x.match(/<hdd[\s>][\s\S]*?<\/hdd>/g) || []).map((b) => { const cap = Number(et(b, "capacity")) || 0, libre = Number(et(b, "freeSpace")) || 0; return { nombre: et(b, "hddName") || `Disco ${et(b, "id")}`, estado: et(b, "status") || "", capacidadGB: cap ? Math.round(cap / 1024) : null, usadoPct: cap ? Math.round(((cap - libre) / cap) * 100) : null, modelo: et(b, "hddType") || null }; });
            } catch { discos = null; }
        }
        const max = lista.reduce((m, c) => Math.max(m, c.ch), 0);
        return NextResponse.json({
            ok: true, error: v?.conectado ? null : "El grabador no está conectado por ISUP en este momento",
            capacidad: capacidadNvr(nvr.deviceModel || v?.modelo || null, max),
            canales: lista.map((c) => { const ip = `${nvr.ip}#${c.ch}`; const e = porIp.get(ip); return { ch: c.ch, nombre: c.nombre || null, ip: null, modelo: null, online: c.enLinea ?? null, sensorDe: null, equipo: e ? { id: e.id, nombre: e.name, tipo: String(e.deviceType) } : null }; }),
            salud: { alcanzable: !!v?.conectado, latenciaMs, uptimeSec: null, memoriaPct: null, discos },
        });
    }

    const [canalesR, salud] = await Promise.all([
        getNvrChannels({ ip: nvr.ip, username: nvr.username || undefined, password: nvr.password || undefined, authType: nvr.authType || undefined }).catch((e: any) => ({ ok: false, error: e?.message, channels: [] as any[] })),
        saludNvr(nvr as any),
    ]);
    const canales: any[] = (canalesR as any).channels || [];
    const ips = canales.map((c) => c.ip).filter(Boolean);
    const equipos = ips.length ? await prisma.device.findMany({ where: { ip: { in: ips }, deviceType: { not: "NVR" as any } }, select: { id: true, name: true, deviceType: true, ip: true } }) : [];
    const porIp = new Map(equipos.map((e) => [e.ip, e]));
    const max = canales.reduce((m, c) => Math.max(m, Number(c.channel) || 0), 0);
    return NextResponse.json({
        ok: true,
        error: (canalesR as any).ok ? null : (canalesR as any).error || "No se pudieron leer los canales",
        capacidad: capacidadNvr(nvr.deviceModel, max),
        canales: canales.map((c) => {
            const e = c.ip ? porIp.get(c.ip) : null;
            return { ch: Number(c.channel), nombre: c.name || null, ip: c.ip || null, modelo: c.model || null, online: c.online ?? null, sensorDe: c.sensorDe ?? null,
                equipo: e ? { id: e.id, nombre: e.name, tipo: String(e.deviceType) } : null };
        }),
        salud,
    });
}
