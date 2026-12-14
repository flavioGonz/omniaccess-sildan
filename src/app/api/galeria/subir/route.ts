/**
 * POST /api/galeria/subir — una PARTE de una foto o de un video (9/12).
 *
 *   ?subida=<id que inventa el navegador>&parte=<0…>&clase=&punto=&bytes=<total>&nombre=
 *   cuerpo: los bytes de esa parte, crudos (application/octet-stream)
 *
 * Contesta cuánto va recibido y, en la última, el ítem ya creado. Por qué en partes y por qué el
 * tipo sale del archivo y no de lo que diga el navegador: lib/galeria.
 */
import { NextRequest, NextResponse } from "next/server";
import { esClase, esPuntoId, esSubidaId, PARTE_BYTES } from "@/lib/galeria";
import { ErrorGaleria, nombreDelPunto, recibirParte } from "@/lib/galeria-servidor";
import { sesionGaleria } from "@/lib/galeria-acceso";
import { auditar } from "@/lib/centrales/sesion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    const q = req.nextUrl.searchParams;
    const a = await sesionGaleria("cambiar", { clase: q.get("clase") });
    if (a.no) return a.no;
    const subida = q.get("subida"), clase = q.get("clase"), punto = q.get("punto");
    const parte = Number(q.get("parte")), bytes = Number(q.get("bytes"));
    if (!esSubidaId(subida) || !esClase(clase) || !esPuntoId(punto) || !Number.isInteger(parte) || parte < 0) {
        return NextResponse.json({ ok: false, error: "Pedido incompleto." }, { status: 400 });
    }
    // El tamaño se mira ANTES de leer: nadie le hace cargar al servidor un cuerpo de un giga en memoria.
    const declarado = Number(req.headers.get("content-length"));
    if (Number.isFinite(declarado) && declarado > PARTE_BYTES) return NextResponse.json({ ok: false, error: "La parte es más grande de lo que se acepta." }, { status: 413 });
    try {
        const datos = Buffer.from(await req.arrayBuffer());
        if (datos.length > PARTE_BYTES) return NextResponse.json({ ok: false, error: "La parte es más grande de lo que se acepta." }, { status: 413 });
        const r = await recibirParte({ subida, parte, datos, quien: a.quien, clase, punto, bytes, nombre: q.get("nombre") || "" });
        if (r.item) await auditar(a.s, r.item.tipo === "foto" ? "Subió una foto a la galería" : "Subió un video a la galería", (await nombreDelPunto(clase, punto)) || punto, true, `${r.item.nombre} · ${clase}`);
        return NextResponse.json({ ok: true, ...r });
    } catch (e) {
        if (e instanceof ErrorGaleria) return NextResponse.json({ ok: false, error: e.message }, { status: e.estado });
        return NextResponse.json({ ok: false, error: "No se pudo guardar." }, { status: 500 });
    }
}
