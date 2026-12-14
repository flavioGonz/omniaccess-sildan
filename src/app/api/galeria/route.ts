/**
 * La galería de las garitas y las cámaras del mapa (9/12).
 *
 *  GET    /api/galeria                      → cuántos ítems tiene cada punto (para el menú del mapa)
 *  GET    /api/galeria?clase=&punto=        → los ítems de un punto, del más nuevo al más viejo
 *  DELETE /api/galeria?clase=&punto=        → todo el material de un punto (al borrar la garita)
 *
 * Subir: /api/galeria/subir. Un ítem: /api/galeria/[id] y /api/galeria/[id]/archivo.
 */
import { NextRequest, NextResponse } from "next/server";
import { esClase, esPuntoId } from "@/lib/galeria";
import { borrarGaleriaDelPunto, itemsDelPunto, nombreDelPunto, resumenGaleria } from "@/lib/galeria-servidor";
import { sesionGaleria } from "@/lib/galeria-acceso";
import { auditar } from "@/lib/centrales/sesion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
    const clase = req.nextUrl.searchParams.get("clase"), punto = req.nextUrl.searchParams.get("punto");
    const a = await sesionGaleria("ver", { clase });
    if (a.no) return a.no;
    try {
        if (!clase && !punto) return NextResponse.json({ ok: true, resumen: await resumenGaleria() });
        if (!esClase(clase) || !esPuntoId(punto)) return NextResponse.json({ ok: false, error: "Falta decir de qué punto." }, { status: 400 });
        return NextResponse.json({ ok: true, items: await itemsDelPunto(clase, punto) });
    } catch {
        return NextResponse.json({ ok: false, error: "No se pudo leer la galería." }, { status: 500 });
    }
}

export async function DELETE(req: NextRequest) {
    const clase = req.nextUrl.searchParams.get("clase"), punto = req.nextUrl.searchParams.get("punto");
    const a = await sesionGaleria("cambiar", { clase });
    if (a.no) return a.no;
    if (!esClase(clase) || !esPuntoId(punto)) return NextResponse.json({ ok: false, error: "Falta decir de qué punto." }, { status: 400 });
    try {
        const nombre = await nombreDelPunto(clase, punto);
        const n = await borrarGaleriaDelPunto(clase, punto);
        if (n) await auditar(a.s, "Borró la galería de un punto del mapa", nombre || punto, true, `${n} ${n === 1 ? "archivo" : "archivos"} · ${clase}`);
        return NextResponse.json({ ok: true, borrados: n });
    } catch {
        return NextResponse.json({ ok: false, error: "No se pudo borrar la galería." }, { status: 500 });
    }
}
