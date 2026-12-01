import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { listarAlarmas, RANGOS_ALARMAS_H } from "@/lib/alarmas";
import { clientesDeLaBandeja, guardarFicha, limpiarFicha, SIN_CLIENTE } from "@/lib/bandeja";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/bandeja?h=24 → los eventos de las cámaras (analíticas de línea y zona, OmniVision y
 * centrales) con el cliente de cada uno, y la lista de clientes con su ficha (lib/bandeja).
 * Se atienden por /api/alarmas, como en Gestión de alarmas: la misma decisión y la misma bitácora.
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

/** POST { cliente, ficha } — guardar la ficha de un cliente. No lo hace un operador de sólo lectura. */
export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse();
    if (auth.role === "OPERATOR") return forbiddenResponse("Tu usuario no puede editar la ficha de un cliente.");
    const b = await req.json().catch(() => ({}));
    if (typeof b?.cliente !== "string" || !/^(area|nvr):[\w-]{1,64}$/.test(b.cliente)) return NextResponse.json({ error: "Falta el cliente." }, { status: 400 });
    const { clientes } = await clientesDeLaBandeja();
    if (!clientes.some((c) => c.id === b.cliente)) return NextResponse.json({ error: "No existe ese cliente." }, { status: 404 });
    try { await guardarFicha(b.cliente, limpiarFicha(b.ficha)); }
    catch (e: any) { console.error("[bandeja] ficha", e?.message || e); return NextResponse.json({ error: "No se pudo guardar la ficha." }, { status: 500 }); }
    return NextResponse.json({ ok: true });
}
