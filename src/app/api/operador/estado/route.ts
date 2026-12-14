import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { estadoPedido, limpiarMotivo } from "@/lib/operadores-reglas";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

/**
 * El estado del operador que está en el panel (colas de operadores, etapa 2).
 *  GET  → el latido: «sigo acá». Lo manda el panel cada 30 s desde cualquier pantalla. Devuelve su estado.
 *  POST { estado: DISPONIBLE | PAUSA | FUERA, motivo? } → cambiarlo. «Fuera» es sólo de administradores.
 * Es de quien atiende intrusión; una pantalla de pared (sin sesión) no es un operador.
 */
async function quien() {
    const s = (await getSession().catch(() => null)) as { name?: string; sub?: string; role?: string } | null;
    if (!s) return { error: NextResponse.json({ error: "Hace falta una sesión del panel." }, { status: 401, headers: SIN_CACHE }) };
    if (!tieneAlguno(permisosDeSesion(s as never), ["intrusion"])) return { error: NextResponse.json({ error: "Tu usuario no atiende intrusión." }, { status: 403, headers: SIN_CACHE }) };
    const yo = s.name || s.sub || null;
    if (!yo) return { error: NextResponse.json({ error: "La sesión no dice quién sos." }, { status: 401, headers: SIN_CACHE }) };
    return { yo, esAdmin: s.role === "ADMIN" };
}

export async function GET() {
    const q = await quien(); if (q.error) return q.error;
    try {
        const { latir } = await import("@/lib/operadores");
        return NextResponse.json({ yo: q.yo, ...(await latir(q.yo, q.esAdmin)) }, { headers: SIN_CACHE });
    } catch (e) { console.error("[operador/estado] latido:", e instanceof Error ? e.message : e); return NextResponse.json({ error: "No se pudo anotar el latido." }, { status: 500, headers: SIN_CACHE }); }
}

export async function POST(req: NextRequest) {
    const q = await quien(); if (q.error) return q.error;
    const b = await req.json().catch(() => ({}));
    const estado = estadoPedido(b?.estado, q.esAdmin);
    if (!estado) return NextResponse.json({ error: "Ese estado no se puede pedir." }, { status: 400, headers: SIN_CACHE });
    try {
        const { ponerEstado } = await import("@/lib/operadores");
        const r = await ponerEstado(q.yo, estado, limpiarMotivo(b?.motivo));
        return NextResponse.json({ ok: true, estado, ...r }, { headers: SIN_CACHE });
    } catch (e) { console.error("[operador/estado] cambio:", e instanceof Error ? e.message : e); return NextResponse.json({ error: "No se pudo cambiar tu estado." }, { status: 500, headers: SIN_CACHE }); }
}
