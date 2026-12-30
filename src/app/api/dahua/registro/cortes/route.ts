import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse, forbiddenResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * El historial de cortes de un equipo que llama al centro (29/12).
 *  GET ?deviceId=…&dias=30 → { equipo, desde, medidoDesde, resumen, cortes: [{ id, inicio, fin, segundos, causa, rotulo, general, ipAntes, ipDespues }] }
 * `medidoDesde`: cuándo se empezó a anotar; antes de eso no se sabe, y la pantalla lo dice.
 * El permiso es el de la ruta madre (permisos-api: /api/dahua/registro → dispositivos.editar).
 */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    if (auth.pantalla) return forbiddenResponse();
    const deviceId = String(req.nextUrl.searchParams.get("deviceId") || "");
    const dias = Math.min(90, Math.max(1, Number(req.nextUrl.searchParams.get("dias")) || 30));
    if (!deviceId) return NextResponse.json({ error: "Falta el equipo" }, { status: 400 });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const C = require("../../../../../../lib-cortes.js");
    const ahora = Date.now(), pedido = ahora - dias * 864e5;
    const [equipo, marca] = await Promise.all([
        prisma.device.findUnique({ where: { id: deviceId }, select: { id: true, name: true } }),
        prisma.setting.findUnique({ where: { key: "CORTES_DESDE" } }).catch(() => null),
    ]);
    if (!equipo) return NextResponse.json({ error: "Ese equipo no existe" }, { status: 404 });
    const medidoDesde = marca ? new Date(marca.value).getTime() : null;
    const desde = Math.max(pedido, medidoDesde ?? ahora);
    // Para saber cuáles fueron generales hacen falta los de todos los equipos en la misma ventana.
    const todos = await prisma.corteConexion.findMany({ where: { OR: [{ fin: null }, { fin: { gte: new Date(pedido) } }] }, orderBy: { inicio: "desc" }, take: 5000 });
    const generales: Set<string> = C.generales(todos);
    const suyos = todos.filter((c) => c.deviceId === deviceId);
    return NextResponse.json({
        equipo: { id: equipo.id, nombre: equipo.name }, desde: new Date(desde).toISOString(), medidoDesde: medidoDesde ? new Date(medidoDesde).toISOString() : null,
        resumen: medidoDesde ? C.resumen(suyos, desde, ahora) : null,
        cortes: suyos.slice(0, 300).map((c) => ({ id: c.id, inicio: c.inicio.toISOString(), fin: c.fin ? c.fin.toISOString() : null, segundos: c.segundos, causa: c.causa, rotulo: C.CAUSAS[c.causa] || C.CAUSAS.desconocida, general: generales.has(c.id) && c.causa !== "reinicio-centro" && c.causa !== "ip-centro", ipAntes: c.ipAntes, ipDespues: c.ipDespues, via: c.via })),
    }, { headers: { "Cache-Control": "no-store" } });
}
