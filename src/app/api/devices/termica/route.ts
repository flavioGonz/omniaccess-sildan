import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { leerTermica, guardarTermica } from "@/lib/dahua-termica";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

/**
 * /api/devices/termica?deviceId=… — las funciones térmicas de una cámara (pestaña «Térmica» del calibrador, 30/12).
 *  GET  → { esTermico, canal, fuego, puntoCaliente, calor, limites }   (null en lo que el canal no tiene)
 *  POST → { fuego?, puntoCaliente?, calor? } con sólo lo que cambia → { estado, escritos, diferencias }
 * El permiso es el de toda /api/devices (dispositivos.editar, lib/permisos-api). Guardar le escribe a la cámara
 * del cliente: sólo pasa cuando alguien aprieta Guardar, y queda en el registro del servidor.
 */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse();
    const id = String(req.nextUrl.searchParams.get("deviceId") || "");
    if (!id) return NextResponse.json({ error: "Falta el equipo" }, { status: 400 });
    try { return NextResponse.json(await leerTermica(id), { headers: SIN_CACHE }); }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer el equipo" }, { status: 502, headers: SIN_CACHE }); }
}

export async function POST(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse();
    const id = String(req.nextUrl.searchParams.get("deviceId") || "");
    if (!id) return NextResponse.json({ error: "Falta el equipo" }, { status: 400 });
    try {
        const b = await req.json().catch(() => ({}));
        const r = await guardarTermica(id, { fuego: b?.fuego, puntoCaliente: b?.puntoCaliente, calor: b?.calor });
        // Queda en el registro del servidor quién le escribió a la cámara y cuánto: no hay bitácora de equipos para esto todavía.
        if (r.escritos) console.log(`[termica] ${id}: ${r.escritos} cambio(s) escritos en el canal ${r.estado.canal}${r.diferencias.length ? ` · no quedó: ${r.diferencias.join(" ")}` : ""}`);
        return NextResponse.json(r, { headers: SIN_CACHE });
    } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo guardar" }, { status: 502, headers: SIN_CACHE }); }
}
