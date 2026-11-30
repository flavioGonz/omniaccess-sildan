/**
 * POST /api/equipo-web/abrir { deviceId } — abrir la web de un equipo dentro de OmniAccess (30/11,
 * lib/web-equipo-reglas.ts). Mira la sesión y el permiso, deja el pase (una cookie firmada con el
 * equipo) y contesta por qué página entra su web. Queda en la auditoría quién abrió la web de cuál.
 *
 * DELETE — cerrar: borra el pase.
 *
 * La clave del equipo no viaja nunca: el ingreso lo completa el intermediario en el servidor.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import { permisosDeSesion } from "@/lib/permisos";
import { esSoloLectura } from "@/lib/solo-lectura";
import { entradaDeLaWeb, levantarPausa, pausaDeIngreso } from "@/lib/web-equipo";
import { COOKIE_WEB_EQUIPO } from "@/lib/web-equipo-reglas";
import { SEGUNDOS_DEL_PASE, emitirPase } from "@/lib/web-equipo-pase";

export const dynamic = "force-dynamic";
const PERMISO = "dispositivos.editar";
const no = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
    const s = (await getSession()) as { name?: string; sub?: string } | null;
    if (!s) return no(401, "Hace falta una sesión del panel.");
    if (!permisosDeSesion(s as never).includes(PERMISO)) return no(403, "Hace falta el permiso Editar dispositivos.");
    const b = await req.json().catch(() => ({}));
    const d = await prisma.device.findUnique({ where: { id: String(b?.deviceId || "") }, select: { id: true, name: true, ip: true, httpPort: true, brand: true, username: true, password: true } });
    if (!d) return no(404, "El equipo no existe.");
    if (d.brand !== "HIKVISION") return no(400, "Por ahora la web embebida es para equipos Hikvision.");
    if (!d.ip) return no(400, "El equipo no tiene dirección cargada.");
    if (!d.password) return no(400, "El equipo no tiene la clave cargada en su ficha: OmniAccess no puede ingresar por vos.");
    // Reintentar después de un rechazo lo decide una persona: es este botón.
    if (b?.reintentar === true) levantarPausa(d.id);
    const pausa = pausaDeIngreso(d.id);
    const pase = await emitirPase(d.id, String(s.sub || s.name || ""));
    if (!pase) return no(500, "El servidor no tiene con qué firmar el pase.");
    const entrada = await entradaDeLaWeb(d);
    await prisma.accionSistema.create({ data: { quien: String(s.name || s.sub || "panel"), accion: "equipos.web", objetivo: d.name, ok: true, detalle: `abrió la web del equipo dentro de OmniAccess${esSoloLectura(d.ip) ? " (sólo lectura)" : ""}` } }).catch(() => { });
    const res = NextResponse.json({
        ok: true, nombre: d.name, entrada, soloLectura: esSoloLectura(d.ip),
        pausa: pausa ? { minutos: Math.ceil((pausa.hasta - Date.now()) / 60_000), motivo: pausa.motivo } : null,
    }, { headers: { "Cache-Control": "no-store" } });
    const https = (req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "")) === "https";
    res.cookies.set(COOKIE_WEB_EQUIPO, pase, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: SEGUNDOS_DEL_PASE });
    return res;
}

export async function DELETE() {
    const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    res.cookies.set(COOKIE_WEB_EQUIPO, "", { path: "/", expires: new Date(0) });
    return res;
}
