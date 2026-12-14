import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { estadoPedido } from "@/lib/operadores-reglas";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

/**
 * El tablero de supervisor (colas de operadores, etapa 4). Sólo administradores.
 *  GET  → equipo, cola y tiempos de hoy.
 *  POST { accion: "reasignar", clienteId, a } → pasarle un cliente a un operador.
 *  POST { accion: "estado", operador, estado } → poner a un operador en pausa, disponible o sin recibir (por ejemplo al que se fue sin pausarse).
 * Todo queda en la bitácora o en el log con el nombre de quien lo hizo.
 */
async function admin() {
    const s = (await getSession().catch(() => null)) as { name?: string; sub?: string; role?: string } | null;
    if (!s) return { error: NextResponse.json({ error: "Hace falta una sesión del panel." }, { status: 401, headers: SIN_CACHE }) };
    if (s.role !== "ADMIN") return { error: NextResponse.json({ error: "El tablero es de los administradores." }, { status: 403, headers: SIN_CACHE }) };
    return { yo: s.name || s.sub || "administrador" };
}

export async function GET() {
    const q = await admin(); if (q.error) return q.error;
    try {
        const { tableroDeOperadores } = await import("@/lib/tablero-operadores");
        return NextResponse.json(await tableroDeOperadores(), { headers: SIN_CACHE });
    } catch (e) { console.error("[operador/tablero]", e instanceof Error ? e.message : e); return NextResponse.json({ error: "No se pudo armar el tablero." }, { status: 500, headers: SIN_CACHE }); }
}

export async function POST(req: NextRequest) {
    const q = await admin(); if (q.error) return q.error;
    const b = await req.json().catch(() => ({}));
    try {
        if (b?.accion === "reasignar") {
            const clienteId = String(b.clienteId || ""), a = String(b.a || "").slice(0, 80);
            if (!/^cl_[\w-]{4,40}$/.test(clienteId) || !a) return NextResponse.json({ error: "Falta el cliente o el operador." }, { status: 400, headers: SIN_CACHE });
            const { reasignarCliente } = await import("@/lib/tablero-operadores");
            const r = await reasignarCliente(clienteId, a, q.yo);
            return r.ok ? NextResponse.json(r, { headers: SIN_CACHE }) : NextResponse.json({ error: r.motivo }, { status: 400, headers: SIN_CACHE });
        }
        if (b?.accion === "estado") {
            const operador = String(b.operador || "").slice(0, 80), estado = estadoPedido(b.estado, true);
            if (!operador || !estado) return NextResponse.json({ error: "Falta el operador o el estado." }, { status: 400, headers: SIN_CACHE });
            const { ponerEstado } = await import("@/lib/operadores");
            const r = await ponerEstado(operador, estado, estado === "PAUSA" ? `puesto por ${q.yo}` : null);
            console.log(`[operador/tablero] ${q.yo} puso a ${operador} en ${estado}`);
            return NextResponse.json({ ok: true, ...r }, { headers: SIN_CACHE });
        }
        return NextResponse.json({ error: "Acción desconocida." }, { status: 400, headers: SIN_CACHE });
    } catch (e) { console.error("[operador/tablero] acción:", e instanceof Error ? e.message : e); return NextResponse.json({ error: "No se pudo hacer." }, { status: 500, headers: SIN_CACHE }); }
}
