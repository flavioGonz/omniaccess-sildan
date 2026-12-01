import { NextRequest, NextResponse } from "next/server";
import { exigirTokenInterno } from "@/lib/token-interno";
import { prisma } from "@/lib/prisma";
import { relecturaParaAvisar } from "@/lib/lista-negra-relectura";
import { avisarListaNegraALaVista } from "@/lib/lista-negra-vista";

export const dynamic = "force-dynamic";

/**
 * POST { accessEventId } — OmniVision releyó la foto de un evento y la chapa que dio está en la
 * lista negra (lib/lista-negra-relectura). La llama vision-worker (vision-relectura.js) con el
 * token interno, no una persona.
 *
 * Sólo llega el id: la chapa, la cámara y la foto se leen acá de lo guardado, así nadie con el
 * token puede hacer sonar la guardia con una chapa inventada. El aviso es el mismo de una chapa de
 * la lista negra «a la vista» (AvisoGuardia), con su misma regla de no repetirse.
 */
export async function POST(req: NextRequest) {
    const no = await exigirTokenInterno(req); if (no) return no;
    const { accessEventId } = await req.json().catch(() => ({}));
    if (typeof accessEventId !== "string" || !accessEventId) return NextResponse.json({ error: "Falta el evento" }, { status: 400 });
    const r = await prisma.relectura.findUnique({ where: { accessEventId }, select: { estado: true, plate: true } });
    const e = r ? await prisma.accessEvent.findUnique({ where: { id: accessEventId }, select: { plateDetected: true, snapshotPath: true, deviceId: true, device: { select: { name: true } } } }) : null;
    if (!r || !e) return NextResponse.json({ error: "No existe esa relectura" }, { status: 404 });
    const plate = relecturaParaAvisar(r, e.plateDetected);
    if (!plate) return NextResponse.json({ ok: true, avisa: false });
    // `avisa` dice si la chapa está en la lista (y entonces se pidió el aviso), no si se creó uno
    // nuevo: con uno sin atender de la misma chapa no se repite.
    // La lista guarda las chapas como se cargaron (con guión o espacios): se comparan limpias.
    const negras = await prisma.plateWatch.findMany({ where: { active: true, category: "BLACKLISTED" }, select: { plate: true } });
    const enLista = negras.some((f) => f.plate.toUpperCase().replace(/[^A-Z0-9]/g, "") === plate);
    if (enLista) await avisarListaNegraALaVista({ plate, camara: e.device?.name || null, foto: e.snapshotPath || null, deviceId: e.deviceId });
    return NextResponse.json({ ok: true, avisa: enLista });
}
