/**
 * /api/devices/flujo-video?deviceId=…  (2/12, el módulo «Video» del calibrador)
 *  GET → los dos flujos de la cámara (principal y secundario): lo que tienen puesto y lo que aceptan.
 *  PUT → { flujo: "principal" | "secundario", cambios: {codec, ancho, alto, fps, modo, kbps, gop, smart} }
 *        Escribe en la cámara y contesta lo que QUEDÓ. Queda en la auditoría quién cambió qué.
 *
 * Sólo Hikvision por ahora (ISAPI). Cambiar algo pide «dispositivos.editar» (lib/permisos-api).
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import { esSoloLectura } from "@/lib/solo-lectura";
import { FLUJOS, resumenFlujo, type Cambios, type FlujoId } from "@/lib/flujo-video";
import { escribirFlujo, leerFlujosDeCamara } from "@/lib/flujo-video-camara";
import { respondeWeb } from "@/lib/equipo-responde";

export const dynamic = "force-dynamic";

async function equipoDe(req: NextRequest) {
    const id = req.nextUrl.searchParams.get("deviceId");
    if (!id) return { error: NextResponse.json({ ok: false, error: "Falta el equipo." }, { status: 400 }) };
    const d = await prisma.device.findUnique({ where: { id }, select: { id: true, name: true, ip: true, httpPort: true, username: true, password: true, authType: true, brand: true } });
    if (!d) return { error: NextResponse.json({ ok: false, error: "Ese equipo no existe." }, { status: 404 }) };
    if (d.brand !== "HIKVISION") return { error: NextResponse.json({ ok: false, error: "Por ahora el video se calibra desde acá sólo en cámaras Hikvision." }, { status: 400 }) };
    return { d };
}

export async function GET(req: NextRequest) {
    const { d, error } = await equipoDe(req); if (error) return error;
    // Si la web de la cámara no contesta se sabe en 4 s, no en 8 (lib/equipo-responde).
    const vive = await respondeWeb(d.ip, d.httpPort);
    if (!vive.ok) return NextResponse.json({ ok: false, error: vive.motivo, sinRespuesta: true }, { status: 502 });
    const flujos = await leerFlujosDeCamara(d);
    // Si ninguno contestó, es la cámara (red o clave) y no «no hay flujos»: se dice con su motivo.
    if (flujos.every((f) => !f.actual)) return NextResponse.json({ ok: false, error: flujos[0]?.error || "La cámara no contestó." }, { status: 502 });
    return NextResponse.json({ ok: true, flujos, soloLectura: esSoloLectura(d.ip) });
}

const NUMEROS = ["ancho", "alto", "fps", "kbps", "gop"] as const;
/** Sólo los campos conocidos y con su tipo: lo demás del cuerpo se descarta. */
function limpiar(c: unknown): Cambios {
    const o = (c && typeof c === "object" ? c : {}) as Record<string, unknown>, out: Cambios = {};
    if (typeof o.codec === "string" && /^[\w.+-]{1,20}$/.test(o.codec)) out.codec = o.codec;
    if (typeof o.modo === "string" && /^[A-Za-z]{1,12}$/.test(o.modo)) out.modo = o.modo;
    for (const k of NUMEROS) if (typeof o[k] === "number" && Number.isFinite(o[k]) && (o[k] as number) > 0) out[k] = o[k] as number;
    if (typeof o.smart === "boolean") out.smart = o.smart;
    return out;
}

export async function PUT(req: NextRequest) {
    const { d, error } = await equipoDe(req); if (error) return error;
    const cuerpo = await req.json().catch(() => ({}));
    const flujo = FLUJOS.find((f) => f.id === cuerpo?.flujo)?.id as FlujoId | undefined;
    const cambios = limpiar(cuerpo?.cambios);
    if (!flujo || !Object.keys(cambios).length) return NextResponse.json({ ok: false, error: "Falta el flujo o qué cambiarle." }, { status: 400 });
    if (esSoloLectura(d.ip)) return NextResponse.json({ ok: false, error: "Esta cámara es de sólo lectura para este servidor: desde acá no se le cambia la configuración." }, { status: 403 });
    const vive = await respondeWeb(d.ip, d.httpPort);
    if (!vive.ok) return NextResponse.json({ ok: false, error: vive.motivo, sinRespuesta: true }, { status: 502 });
    const r = await escribirFlujo(d, flujo, cambios);
    const s = await getSession().catch(() => null) as { name?: string; sub?: string } | null;
    await prisma.accionSistema.create({
        data: {
            quien: String(s?.name || s?.sub || "panel"), accion: "equipos.flujo-video", objetivo: d.name, ok: r.ok && !r.noQuedo.length,
            detalle: `${flujo}: ${resumenFlujo(r.antes)} → ${r.ok ? resumenFlujo(r.actual) : `no se cambió (${r.errores.join(" ")})`}${r.noQuedo.length ? ` · no quedó: ${r.noQuedo.join(", ")}` : ""}`.slice(0, 900),
        },
    }).catch(() => null);
    // 400 si lo pedido no es algo que la cámara ofrezca (no se le escribió); 502 si falló ella.
    if (!r.ok) return NextResponse.json({ ok: false, error: r.errores.join(" "), actual: r.actual }, { status: r.invalido ? 400 : 502 });
    return NextResponse.json({ ok: true, actual: r.actual, noQuedo: r.noQuedo });
}
