import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { listarAlarmas } from "@/lib/alarmas";
import { clientesDeLaBandeja, guardarCliente, borrarCliente } from "@/lib/bandeja";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" } as const;

/**
 * Los clientes del centro de eventos (lib/bandeja).
 *  GET    → los clientes cargados (con qué equipos tienen y cómo vienen sus eventos de 24 h), los
 *           grupos de equipos sin cliente y lo que se le puede asignar a un cliente.
 *  POST   { ...cliente } → alta (sin id) o cambio (con id).
 *  DELETE ?id= → quitar el cliente. Sus equipos y sus eventos no se tocan: quedan sin cliente.
 */
export async function GET() {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse("Los clientes no son una vista de pantalla.");
    try {
        const [{ clientes, clienteDe, guardados, asignables }, alarmas] = await Promise.all([clientesDeLaBandeja(), listarAlarmas(24).catch(() => [])]);
        const hoy = new Map<string, { pendientes: number; total: number; ultimo: string | null }>();
        for (const a of alarmas) {
            if (a.fuente !== "intrusion" && a.fuente !== "vision") continue;
            const c = (a.deviceId && clienteDe[a.deviceId]) || "sin";
            const x = hoy.get(c) || { pendientes: 0, total: 0, ultimo: null };
            x.total++; if (a.estado === "pendiente") x.pendientes++; if (!x.ultimo || a.ts > x.ultimo) x.ultimo = a.ts;
            hoy.set(c, x);
        }
        const actividad = Object.fromEntries(hoy.entries());
        // Cómo está cada cliente ahora (armado, silenciado) y si quien mira puede cambiarlo: la columna «Armado» de la tabla (11/12).
        const { estadoDeSitios } = await import("@/lib/sitios-intrusion");
        const { getSession } = await import("@/app/actions/auth");
        const { permisosDeSesion, tieneAlguno } = await import("@/lib/permisos");
        const sitios = await estadoDeSitios().catch(() => null);
        const puedeArmar = tieneAlguno(permisosDeSesion((await getSession().catch(() => null)) as any), "intrusion.armar");
        return NextResponse.json({ clientes, guardados, asignables, actividad, sitios: sitios?.sitios || [], silencioTodo: sitios?.silencioTodo || null, puedeArmar }, { headers: SIN_CACHE });
    } catch (e: any) {
        console.error("[clientes]", e?.message || e);
        return NextResponse.json({ error: "No se pudieron leer los clientes." }, { status: 500, headers: SIN_CACHE });
    }
}

async function puedeEscribir() {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return { no: unauthorizedResponse() };
    if (auth.pantalla) return { no: forbiddenResponse() };
    if (auth.role === "OPERATOR") return { no: forbiddenResponse("Tu usuario no puede cambiar los clientes.") };
    return { no: null };
}

export async function POST(req: NextRequest) {
    const { no } = await puedeEscribir(); if (no) return no;
    const b = await req.json().catch(() => ({}));
    try {
        const r = await guardarCliente(b);
        if (!r.ok) return NextResponse.json({ error: r.motivo }, { status: 400 });
        return NextResponse.json({ ok: true, cliente: r.cliente });
    } catch (e: any) { console.error("[clientes] guardar", e?.message || e); return NextResponse.json({ error: "No se pudo guardar el cliente." }, { status: 500 }); }
}

export async function DELETE(req: NextRequest) {
    const { no } = await puedeEscribir(); if (no) return no;
    const id = req.nextUrl.searchParams.get("id") || "";
    if (!/^cl_[\w-]{4,40}$/.test(id)) return NextResponse.json({ error: "Falta el cliente." }, { status: 400 });
    try {
        if (!(await borrarCliente(id))) return NextResponse.json({ error: "No existe ese cliente." }, { status: 404 });
        return NextResponse.json({ ok: true });
    } catch (e: any) { console.error("[clientes] borrar", e?.message || e); return NextResponse.json({ error: "No se pudo quitar el cliente." }, { status: 500 }); }
}
