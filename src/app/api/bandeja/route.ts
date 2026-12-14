import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { listarAlarmas, RANGOS_ALARMAS_H } from "@/lib/alarmas";
import { clientesDeLaBandeja, SIN_CLIENTE } from "@/lib/bandeja";
import { prisma } from "@/lib/prisma";
import { getChannelMap } from "@/lib/nvr-resolve";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/bandeja?h=24 → los eventos de las cámaras (analíticas de línea y zona, OmniVision y
 * centrales) con el cliente de cada uno, y los clientes (lib/bandeja). Se atienden por
 * /api/alarmas, como en Gestión de alarmas: la misma decisión y la misma bitácora. Los clientes
 * se cargan por /api/clientes.
 */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("La bandeja de eventos no es una vista de pantalla.");
    const pedido = Number(req.nextUrl.searchParams.get("h"));
    const h = (RANGOS_ALARMAS_H as readonly number[]).includes(pedido) ? pedido : 24;
    try {
        const [alarmas, { clientes, clienteDe }] = await Promise.all([listarAlarmas(h), clientesDeLaBandeja()]);
        const propios = alarmas.filter((a) => a.fuente === "intrusion" || a.fuente === "vision");
        // Lo que la analítica del equipo vio en cada evento (zona, línea, recuadro): viene en los detalles de la detección.
        const ids = propios.filter((a) => a.id.startsWith("d:")).map((a) => a.id.slice(2));
        const dibujos = new Map<string, any>();
        for (let i = 0; i < ids.length; i += 500) {
            const filas = await prisma.detection.findMany({ where: { id: { in: ids.slice(i, i + 500) }, details: { contains: "dibujo" } }, select: { id: true, details: true, label: true } }).catch(() => []);
            for (const f of filas) { try { const j = JSON.parse(f.details || "{}"); // El recuadro del objeto es del instante exacto del evento: sólo calza sobre la foto que mandó el
                // propio grabador. Sobre una foto tomada un segundo después quedaba corrido (1/12), así que ahí no va.
                if (j?.dibujo) dibujos.set(f.id, { ...j.dibujo, caja: j.fotoNativa ? j.dibujo.caja || null : null, cajaEvento: j.dibujo.caja || null, regla: j.regla || null, clase: f.label === "human" || f.label === "vehicle" ? f.label : null }); } catch { /* detalle ilegible */ } }
        }
        const eventos = propios.map((a) => ({ ...a, cliente: (a.deviceId && clienteDe[a.deviceId]) || SIN_CLIENTE, dibujo: a.id.startsWith("d:") ? dibujos.get(a.id.slice(2)) || null : null }));
        // Por dónde llega el video de cada cámara: directo (OmniAccess va al sitio) o sólo P2P (el grabador llama y no hay a dónde ir).
        const [equipos, canales, registro] = await Promise.all([
            prisma.device.findMany({ select: { id: true, ip: true, deviceType: true } }).catch(() => []),
            getChannelMap().catch(() => ({} as Record<string, { nvrId: string | null; ch: number }>)),
            prisma.setting.findUnique({ where: { key: "DAHUA_REGISTRO" } }).catch(() => null),
        ]);
        let conId: Record<string, string> = {}, videoP2P = false; try { const j = registro ? JSON.parse(registro.value) : null; conId = (j?.activo && j?.equipos) || {}; videoP2P = j?.activo === true && j?.video === true; } catch { conId = {}; }
        const ipDe = new Map(equipos.map((e) => [e.id, String(e.ip || "")]));
        const vias: Record<string, { via: "directo" | "p2p"; respaldoP2P: boolean }> = {};
        for (const e of equipos) {
            const nvrId = e.deviceType === "NVR" ? e.id : (canales[e.ip]?.nvrId || null);
            const soloP2P = String(e.ip || "").startsWith("p2p:") || (!!nvrId && (ipDe.get(nvrId) || "").startsWith("p2p:"));
            const porP2P = soloP2P || (videoP2P && !!nvrId && !!conId[nvrId]);
            vias[e.id] = { via: porP2P ? "p2p" : "directo", respaldoP2P: !porP2P && !!nvrId && !!conId[nvrId] };
        }
        // Quién tiene cada evento pendiente (colas de operadores, 14/12): la bandeja lo muestra y no deja decidir sobre lo ajeno.
        const { operadoresDe } = await import("@/lib/gestion-alarma");
        const duenos = await operadoresDe(eventos.filter((e: any) => e.estado === "pendiente").map((e: any) => e.id)).catch(() => ({} as Record<string, { operador: string | null }>));
        const { getSession } = await import("@/app/actions/auth");
        const sesion: any = await getSession().catch(() => null);
        return NextResponse.json({ horas: h, eventos: eventos.map((e: any) => ({ ...e, dueno: duenos[e.id]?.operador || null })), clientes, vias, ahora: new Date().toISOString(), yo: sesion?.name || sesion?.sub || null, esAdmin: sesion?.role === "ADMIN" }, { headers: SIN_CACHE });
    } catch (e: any) {
        console.error("[bandeja]", e?.message || e);
        return NextResponse.json({ error: "No se pudieron leer los eventos." }, { status: 500, headers: SIN_CACHE });
    }
}
