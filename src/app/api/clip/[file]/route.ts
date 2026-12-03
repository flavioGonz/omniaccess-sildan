import { NextRequest } from "next/server";
import fs from "fs";
import path from "path";
import { DIR_CLIPS } from "@/lib/clip-instante";
import { prisma } from "@/lib/prisma";
import { traerDelAlmacen } from "@/lib/clips-grabados";

export const dynamic = "force-dynamic";

// Sirve clips de alerta generados en runtime (Next NO sirve public/ creado en runtime).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ file: string }> }) {
    const { file } = await params;
    const safe = path.basename(file || "");
    if (!/^[A-Za-z0-9._-]+\.mp4$/.test(safe)) return new Response("bad name", { status: 400 });
    // Mismo directorio en el que escribe lib/clip-instante (antes un /opt/OmniAccess fijo).
    const fp = path.join(DIR_CLIPS, safe);
    const servir = () => {
        const buf = fs.readFileSync(fp);
        return new Response(buf, { status: 200, headers: { "Content-Type": "video/mp4", "Content-Length": String(buf.length), "Cache-Control": "no-store" } });
    };
    try { return servir(); } catch { /* ya no está en la carpeta: se busca en el almacén */ }
    /*
     * La carpeta de clips se limpia a los minutos, pero un clip GRABADO queda guardado en el almacén
     * (3/12: la bandeja de clips seguía apuntando acá y daba 404 a los diez minutos de grabarlo). Si
     * es uno de ésos, se lo baja de nuevo y se sirve.
     */
    try {
        const f = await prisma.clipGrabado.findFirst({ where: { nombre: safe, estado: "listo" }, select: { guardado: true } });
        if (f?.guardado && (await traerDelAlmacen(f.guardado, safe)).ok) return servir();
    } catch { /* cae al 404 */ }
    return new Response("not found", { status: 404 });
}
