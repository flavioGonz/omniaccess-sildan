/**
 * POST /api/devices/fotos { ids, forzar? } → { fotos: { id: cuándo | null }, pendientes, sinFoto }
 *
 * Lo que pregunta la grilla de Dispositivos: de cuándo es la foto guardada de cada equipo. Con esa
 * fecha arma la dirección de la imagen (/api/devices/fotos/<id>?v=<cuándo>), que el navegador
 * guarda para siempre: una foto que no cambió no vuelve a viajar. De paso el servidor renueva por
 * detrás las que faltan o vencieron (lib/fotos-equipos). Es una lectura; va por POST porque la
 * lista de equipos no entra en una dirección.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { fotosDeEquipos } from "@/lib/fotos-equipos";
import { limpiarIds } from "@/lib/fotos-equipos-reglas";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
    if (!(await getSession().catch(() => null))) return NextResponse.json({ ok: false, error: "Hace falta una sesión del panel." }, { status: 401, headers: SIN_CACHE });
    const b = await req.json().catch(() => ({}));
    try {
        const r = await fotosDeEquipos(limpiarIds(b?.ids), b?.forzar === true);
        return NextResponse.json({ ok: true, ...r }, { headers: SIN_CACHE });
    } catch (e) {
        console.error("[fotos-equipos]", (e as Error)?.message || e);
        return NextResponse.json({ ok: false, error: "No se pudieron leer las fotos." }, { status: 500, headers: SIN_CACHE });
    }
}
