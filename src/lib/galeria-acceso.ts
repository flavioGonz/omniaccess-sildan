/**
 * Quién puede con la galería, del lado del servidor (9/12). El middleware ya frena a quien cambia
 * algo sin el permiso (lib/permisos-api); esto lo vuelve a preguntar en la ruta —la regla del
 * proyecto es que una ruta no confíe en que alguien la cuidó antes— y además cubre LEER, que el
 * middleware deja pasar con cualquier sesión: las fotos de cómo está instalada una garita no son
 * para cualquiera que tenga usuario.
 */
import { NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";
import { PUEDE_GALERIA } from "@/lib/galeria";

export async function sesionGaleria(que: keyof typeof PUEDE_GALERIA): Promise<{ quien: string; s: unknown; no: null } | { no: NextResponse }> {
    const s = await getSession();
    if (!s) return { no: NextResponse.json({ ok: false, error: "Sin sesión." }, { status: 401 }) };
    const permisos = permisosDeSesion(s as Parameters<typeof permisosDeSesion>[0]);
    if (!PUEDE_GALERIA[que].some((c) => permisos.includes(c))) {
        return { no: NextResponse.json({ ok: false, error: que === "ver" ? "No tenés permiso para ver la galería." : "No tenés permiso para cambiar la galería." }, { status: 403 }) };
    }
    return { quien: String((s as { name?: unknown; sub?: unknown }).name || (s as { sub?: unknown }).sub || "panel"), s, no: null };
}
