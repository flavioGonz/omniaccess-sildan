/**
 * /api/equipo-web/abrir — abrir la web de un equipo dentro de OmniAccess (30/11, lib/web-equipo-reglas.ts).
 *
 *  POST { deviceId, manual?, reintentar?, estado? } — mira la sesión y el permiso, deja el pase (una
 *        cookie firmada con el equipo) y contesta por qué página entra su web y con qué datos de
 *        acceso (sin la clave). Queda en la auditoría quién abrió la web de cuál.
 *  PUT  { deviceId, puerto?, usuario?, clave?, aFicha?, olvidar? } — los datos de acceso web del
 *        equipo (Nico: «debo poder indicar el puerto y debe recordar todos los datos de acceso web»).
 *        Se guardan en el servidor; la clave no vuelve. Queda en la auditoría, sin la clave.
 *  DELETE — cerrar: borra el pase.
 *
 * La clave del equipo no viaja nunca al navegador: el ingreso lo completa el intermediario.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import { permisosDeSesion } from "@/lib/permisos";
import { esSoloLectura } from "@/lib/solo-lectura";
import { frenado } from "@/lib/equipo-rechazo";
import { hostHttp } from "@/lib/host-http";
import { entradaOFalla, levantarPausa, pausaDeIngreso } from "@/lib/web-equipo";
import { COOKIE_WEB_EQUIPO, leerCambio } from "@/lib/web-equipo-reglas";
import { SEGUNDOS_DEL_PASE, emitirPase } from "@/lib/web-equipo-pase";
import { accesoWebDe, guardarAccesoWeb, olvidarAccesoWeb } from "@/lib/web-equipo-acceso";

export const dynamic = "force-dynamic";
const PERMISO = "dispositivos.editar";
const SIN_CACHE = { "Cache-Control": "no-store" };
const no = (status: number, error: string, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: SIN_CACHE });

type Sesion = { name?: string; sub?: string };
async function quienPuede(): Promise<{ s: Sesion } | { r: NextResponse }> {
    const s = (await getSession()) as Sesion | null;
    if (!s) return { r: no(401, "Hace falta una sesión del panel.") };
    if (!permisosDeSesion(s as never).includes(PERMISO)) return { r: no(403, "Hace falta el permiso Editar dispositivos.") };
    return { s };
}

export async function POST(req: NextRequest) {
    const q = await quienPuede();
    if ("r" in q) return q.r;
    const s = q.s;
    const b = await req.json().catch(() => ({}));
    const acceso = await accesoWebDe(String(b?.deviceId || ""));
    if (!acceso) return no(404, "El equipo no existe o no tiene dirección cargada.");
    if (String(acceso.equipo?.ip || "").startsWith("p2p:")) return no(400, "Este equipo entra por P2P: no tiene una dirección a la que abrirle la web. Se configura desde su ficha y desde el calibrador.");
    if (acceso.marca !== "HIKVISION") return no(400, "Por ahora la web embebida es para equipos Hikvision.");
    const d = acceso.equipo;
    // A mano: la clave la escribe la persona en la web del propio equipo; el intermediario no toca el ingreso.
    const manual = b?.manual === true;
    // Sin clave guardada no se puede ingresar solo, pero sí cargarla acá mismo: se contesta con los datos para el formulario.
    if (!manual && !d.password) return no(400, "Este equipo no tiene clave guardada. Cargala acá y OmniAccess la recuerda.", { faltaClave: true, acceso: acceso.datos, nombre: d.name });
    // Reintentar después de un rechazo lo decide una persona: es este botón.
    if (b?.reintentar === true) levantarPausa(d.id);
    const pausa = manual ? null : pausaDeIngreso(d.id);
    // Sólo preguntar por qué rechazó (lo pide la pantalla cuando el equipo dice que no): sin pase nuevo ni auditoría.
    if (b?.estado === true) return NextResponse.json({ ok: true, rechaza: pausa ? `El equipo ${pausa.motivo}.` : null, acceso: acceso.datos }, { headers: SIN_CACHE });
    /* Lo que OmniAccess ya sabe sin gastar un intento: si este equipo le viene rechazando la clave en
       sus consultas de siempre (lib/equipo-rechazo), y el acceso web usa esos mismos datos de la
       ficha, el ingreso por la web va a fallar igual. Se dice antes de cargar nada. Con datos de
       acceso web propios ese freno no dice nada: es de otra credencial. */
    const conLaFicha = !acceso.datos.propio.clave && !acceso.datos.propio.usuario && !acceso.datos.propio.puerto;
    const rechaza = manual || b?.reintentar === true ? null : (pausa ? `El equipo ${pausa.motivo}.` : conLaFicha ? frenado(await hostHttp(d.ip, d.httpPort)) : null);
    /* Antes del pase: ¿contesta alguien ahí? Con el puerto a elección, un puerto equivocado es lo
       primero que puede pasar, y se dice con todas las letras (y con el formulario para corregirlo)
       en vez de dejar a la persona mirando un marco vacío. No gasta ningún intento de ingreso. */
    const { entrada, falla } = await entradaOFalla(d);
    if (falla) return no(502, `No hay respuesta de la web del equipo en ${d.ip}:${d.httpPort || 80}: ${falla}. Revisá el puerto.`, { sinRespuesta: true, acceso: acceso.datos, nombre: d.name });
    const pase = await emitirPase(d.id, String(s.sub || s.name || ""), manual);
    if (!pase) return no(500, "El servidor no tiene con qué firmar el pase.");
    await prisma.accionSistema.create({ data: { quien: String(s.name || s.sub || "panel"), accion: "equipos.web", objetivo: d.name, ok: true, detalle: `abrió la web del equipo dentro de OmniAccess${manual ? ", con ingreso a mano" : ""}${esSoloLectura(d.ip) ? " (sólo lectura)" : ""}` } }).catch(() => { });
    const res = NextResponse.json({
        ok: true, nombre: d.name, entrada, soloLectura: esSoloLectura(d.ip), manual, acceso: acceso.datos,
        pausa: pausa ? { minutos: Math.ceil((pausa.hasta - Date.now()) / 60_000), motivo: pausa.motivo } : null,
        rechaza,
    }, { headers: SIN_CACHE });
    const https = (req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "")) === "https";
    res.cookies.set(COOKIE_WEB_EQUIPO, pase, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: SEGUNDOS_DEL_PASE });
    return res;
}

export async function PUT(req: NextRequest) {
    const q = await quienPuede();
    if ("r" in q) return q.r;
    const b = await req.json().catch(() => ({}));
    const id = String(b?.deviceId || "");
    const antes = await accesoWebDe(id);
    if (!antes) return no(404, "El equipo no existe.");
    try {
        if (b?.olvidar === true) await olvidarAccesoWeb(id);
        else await guardarAccesoWeb(id, leerCambio(b));
    } catch (e) { return no(400, (e as Error)?.message || "No se pudo guardar."); }
    // Datos nuevos: el rechazo anterior era de los viejos.
    levantarPausa(id);
    const ahora = await accesoWebDe(id);
    const d = ahora!.datos;
    await prisma.accionSistema.create({ data: {
        quien: String(q.s.name || q.s.sub || "panel"), accion: "equipos.web.acceso", objetivo: antes.equipo.name, ok: true,
        // Qué cambió, nunca la clave.
        detalle: b?.olvidar === true ? "volvió a los datos de la ficha" : `puerto ${d.puerto} · usuario ${d.propio.usuario ? "propio" : "el de la ficha"} · clave ${typeof b?.clave === "string" && b.clave ? "cambiada" : "sin cambios"}${d.aFicha ? " · se copian a la ficha cuando el equipo los acepte" : ""}`,
    } }).catch(() => { });
    return NextResponse.json({ ok: true, acceso: d }, { headers: SIN_CACHE });
}

export async function DELETE() {
    const res = NextResponse.json({ ok: true }, { headers: SIN_CACHE });
    res.cookies.set(COOKIE_WEB_EQUIPO, "", { path: "/", expires: new Date(0) });
    return res;
}
