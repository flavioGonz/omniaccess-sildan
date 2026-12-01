import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { listarAlarmas, RANGOS_ALARMAS_H } from "@/lib/alarmas";
import { clientesDeLaBandeja, SIN_CLIENTE } from "@/lib/bandeja";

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
        const eventos = alarmas
            .filter((a) => a.fuente === "intrusion" || a.fuente === "vision")
            .map((a) => ({ ...a, cliente: (a.deviceId && clienteDe[a.deviceId]) || SIN_CLIENTE }));
        return NextResponse.json({ horas: h, eventos, clientes, ahora: new Date().toISOString() }, { headers: SIN_CACHE });
    } catch (e: any) {
        console.error("[bandeja]", e?.message || e);
        return NextResponse.json({ error: "No se pudieron leer los eventos." }, { status: 500, headers: SIN_CACHE });
    }
}
