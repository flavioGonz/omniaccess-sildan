import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion, tieneAlguno } from "@/lib/permisos";
import { prisma } from "@/lib/prisma";
import { getVisualTrackLinks } from "@/app/actions/detections";
import { resolveForCamera } from "@/lib/nvr-resolve";

export const dynamic = "force-dynamic";

/*
 * El ENTORNO de un evento de intrusión (3/12): las cámaras vecinas (visual track) de la que disparó,
 * con su foto de ese instante. La foto la guarda el servicio de eventos al llegar el evento
 * (lib-intrusion-capture, `capturarEntorno`), con un nombre que acá se calcula igual.
 *
 *   GET ?det=<id>            → { vecinas: [{ id, nombre, foto, respaldo }] }
 *   GET ?det=<id>&cam=<id>   → la imagen sacada de la GRABACIÓN de la vecina en ese instante: el
 *                              respaldo para los eventos de antes de este cambio, o si el vivo no
 *                              llegó a tiempo. Tarda unos segundos; la pantalla lo pide sólo si falta.
 *
 * Permiso: ver intrusión o alarmas (lo mismo que hace falta para ver el evento).
 */
const REGISTRO = `http://127.0.0.1:${process.env.DAHUA_REGISTRO_CONTROL || 8557}`;
const ID = /^[\w-]{1,100}$/;

/** La misma clave que arma lib-intrusion-capture: por fecha del sitio (UTC-3). */
function clave(detId: string, vecinaId: string, cuando: Date) {
    const t = new Date(cuando.getTime() - 3 * 3600 * 1000);
    const dos = (n: number) => String(n).padStart(2, "0");
    return `${t.getUTCFullYear()}/${dos(t.getUTCMonth() + 1)}/${dos(t.getUTCDate())}/${detId}-e-${vecinaId}.jpg`;
}

export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (!auth.pantalla) {
        const perms = permisosDeSesion((await getSession().catch(() => null)) as any);
        if (!tieneAlguno(perms, ["intrusion", "intrusion.ver", "alarmas", "alarmas.ver"])) return NextResponse.json({ error: "Hace falta el permiso de ver intrusión." }, { status: 403 });
    }
    // La bandeja nombra sus eventos con el origen adelante («d:<id>» es una detección): acá sólo valen ésas.
    // Con el prefijo, la ruta contestaba 400 y el entorno no aparecía nunca (3/12).
    const crudo = req.nextUrl.searchParams.get("det") || "", cam = req.nextUrl.searchParams.get("cam");
    if (/^[a-z]+:/.test(crudo) && !crudo.startsWith("d:")) return NextResponse.json({ vecinas: [] });
    const detId = crudo.replace(/^d:/, "");
    if (!ID.test(detId) || (cam && !ID.test(cam))) return NextResponse.json({ error: "Pedido inválido" }, { status: 400 });
    const det = await prisma.detection.findUnique({ where: { id: detId }, select: { id: true, deviceId: true, timestamp: true } }).catch(() => null);
    if (!det?.deviceId) return NextResponse.json({ vecinas: [] });
    const enlaces = await getVisualTrackLinks(det.deviceId);
    const ids = [...new Set(enlaces.map((l) => l.to).filter((x) => ID.test(x) && x !== det.deviceId))].slice(0, 6);

    if (cam) {
        if (!ids.includes(cam)) return new NextResponse("No es una cámara vecina de este evento", { status: 404 });
        const r = await resolveForCamera(cam).catch(() => null);
        if (!r) return new NextResponse("Sin grabador", { status: 404 });
        try {
            const f = await fetch(`${REGISTRO}/foto`, { method: "POST", body: JSON.stringify({ deviceId: (r.nvr as any).id, canal: r.ch, instanteMs: det.timestamp.getTime() }), signal: AbortSignal.timeout(45_000) });
            if (!f.ok) return new NextResponse("Sin imagen de ese instante", { status: 404 });
            const buf = Buffer.from(await f.arrayBuffer());
            if (buf.length < 1000 || buf[0] !== 0xff || buf[1] !== 0xd8) return new NextResponse("Sin imagen", { status: 404 });
            return new Response(buf as any, { status: 200, headers: { "Content-Type": "image/jpeg", "Content-Length": String(buf.length), "Cache-Control": "private, max-age=86400" } });
        } catch { return new NextResponse("Sin imagen", { status: 404 }); }
    }

    if (!ids.length) return NextResponse.json({ vecinas: [] });
    const [equipos, b] = await Promise.all([
        prisma.device.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
        prisma.setting.findUnique({ where: { key: "S3_BUCKET_INTRUSION" } }).catch(() => null),
    ]);
    const bucket = b?.value || process.env.S3_BUCKET_INTRUSION || "intrusion";
    const nombre = new Map(equipos.map((e) => [e.id, e.name]));
    return NextResponse.json({
        vecinas: ids.filter((id) => nombre.has(id)).map((id) => ({
            id, nombre: nombre.get(id),
            foto: `/api/files/${bucket}/${clave(det.id, id, det.timestamp)}`,
            respaldo: `/api/intrusion/entorno?det=${det.id}&cam=${id}`,
        })),
    });
}
