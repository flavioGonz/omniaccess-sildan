import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";

export const dynamic = "force-dynamic";

/**
 * POST { clienteId } → «lo vi»: el operador abrió un evento del cliente que el reparto le asignó (colas de
 * operadores, etapa 3). Sin esto, pasado el plazo, el cliente se le ofrece a otro. Sólo vale para lo propio.
 */
export async function POST(req: NextRequest) {
    const s = (await getSession().catch(() => null)) as { name?: string; sub?: string } | null;
    const yo = s?.name || s?.sub;
    if (!yo) return NextResponse.json({ error: "Hace falta una sesión del panel." }, { status: 401 });
    const b = await req.json().catch(() => ({}));
    const clienteId = String(b?.clienteId || "");
    if (!/^cl_[\w-]{4,40}$/.test(clienteId)) return NextResponse.json({ error: "Falta el cliente." }, { status: 400 });
    try {
        const { acusarCliente } = await import("@/lib/casos-cliente");
        return NextResponse.json({ ok: true, anotado: await acusarCliente(clienteId, yo) });
    } catch (e) { console.error("[operador/acuse]", e instanceof Error ? e.message : e); return NextResponse.json({ error: "No se pudo anotar." }, { status: 500 }); }
}
