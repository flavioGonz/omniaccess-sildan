/**
 * Un ítem de la galería (9/12).
 *
 *  PATCH  /api/galeria/<id>   { nota }   → le cambia la nota
 *  DELETE /api/galeria/<id>              → lo borra (la fila y sus archivos). No tiene vuelta.
 */
import { NextRequest, NextResponse } from "next/server";
import { anotarItem, borrarItem, nombreDelPunto } from "@/lib/galeria-servidor";
import { sesionGaleria } from "@/lib/galeria-acceso";
import { auditar } from "@/lib/centrales/sesion";
import { esClase } from "@/lib/galeria";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const esId = (x: string) => /^[a-z0-9]{10,40}$/.test(x);

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!esId(id)) return NextResponse.json({ ok: false, error: "No existe." }, { status: 404 });
    const a = await sesionGaleria("cambiar", { itemId: id });
    if (a.no) return a.no;
    const cuerpo = await req.json().catch(() => null);
    if (!cuerpo || typeof cuerpo.nota !== "string") return NextResponse.json({ ok: false, error: "Falta la nota." }, { status: 400 });
    const item = await anotarItem(id, cuerpo.nota);
    return item ? NextResponse.json({ ok: true, item }) : NextResponse.json({ ok: false, error: "No existe." }, { status: 404 });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!esId(id)) return NextResponse.json({ ok: false, error: "No existe." }, { status: 404 });
    const a = await sesionGaleria("cambiar", { itemId: id });
    if (a.no) return a.no;
    try {
        const era = await borrarItem(id);
        if (!era) return NextResponse.json({ ok: false, error: "No existe." }, { status: 404 });
        const nombre = esClase(era.clase) ? await nombreDelPunto(era.clase, era.punto) : null;
        await auditar(a.s, "Borró un archivo de la galería", nombre || era.punto, true, `${era.nombre} · ${era.clase}`);
        return NextResponse.json({ ok: true });
    } catch {
        return NextResponse.json({ ok: false, error: "No se pudo borrar." }, { status: 500 });
    }
}
