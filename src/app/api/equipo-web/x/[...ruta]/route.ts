/**
 * /api/equipo-web/x/<camino> — el intermediario de la web de un equipo (30/11, lib/web-equipo.ts).
 *
 * No se llama con este camino: el middleware reescribe acá los caminos de la web del equipo
 * (/doc, /ISAPI, /SDK, /PSIA) cuando el navegador trae el pase. En cada pedido se miran la sesión
 * del panel, su permiso y el pase, que dice a qué equipo se le habla.
 */
import { NextRequest } from "next/server";
import { Readable } from "node:stream";
import { getSession } from "@/app/actions/auth";
import { accesoWebDe, copiarALaFichaSiSePidio } from "@/lib/web-equipo-acceso";
import { permisosDeSesion } from "@/lib/permisos";
import { pedirAlEquipo } from "@/lib/web-equipo";
import { COOKIE_WEB_EQUIPO } from "@/lib/web-equipo-reglas";
import { leerPase } from "@/lib/web-equipo-pase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const PREFIJO = "/api/equipo-web/x";
const texto = (status: number, t: string) => new Response(t, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

async function manejar(req: NextRequest): Promise<Response> {
    const s = await getSession();
    if (!s) return texto(401, "Hace falta una sesión del panel.");
    if (!permisosDeSesion(s as never).includes("dispositivos.editar")) return texto(403, "Hace falta el permiso Editar dispositivos.");
    const pase = await leerPase(req.cookies.get(COOKIE_WEB_EQUIPO)?.value);
    if (!pase) return texto(401, "La web del equipo se cerró o venció. Volvé a abrirla desde Dispositivos.");
    // Con los datos de acceso web del equipo (puerto, usuario y clave propios; de la ficha lo que falte).
    const acceso = await accesoWebDe(pase.equipoId);
    if (!acceso) return texto(404, "El equipo ya no existe.");
    const d = acceso.equipo;
    const camino = req.nextUrl.pathname.startsWith(PREFIJO) ? req.nextUrl.pathname.slice(PREFIJO.length) || "/" : req.nextUrl.pathname;
    const encabezados: Record<string, string> = {};
    req.headers.forEach((v, k) => { encabezados[k] = v; });
    const conCuerpo = !["GET", "HEAD"].includes(req.method);
    const r = await pedirAlEquipo(d, { metodo: req.method, ruta: camino + req.nextUrl.search, encabezados, cuerpo: conCuerpo ? Buffer.from(await req.arrayBuffer()) : null }, { manual: pase.manual });
    // El equipo aceptó: si se había pedido, estos datos pasan a la ficha (ya se sabe que son buenos).
    if (r.ingreso === "aceptado") await copiarALaFichaSiSePidio(d.id);
    const h = new Headers();
    for (const [k, v] of r.encabezados) { try { h.append(k, v); } catch { /* un encabezado que el equipo mandó mal formado no rompe la respuesta */ } }
    const sinCuerpo = req.method === "HEAD" || r.status === 204 || r.status === 304;
    const cuerpo = sinCuerpo ? null : Buffer.isBuffer(r.cuerpo) ? new Uint8Array(r.cuerpo) : (Readable.toWeb(r.cuerpo as Readable) as unknown as ReadableStream);
    if (sinCuerpo && !Buffer.isBuffer(r.cuerpo)) (r.cuerpo as Readable).resume();
    return new Response(cuerpo, { status: r.status, headers: h });
}

export const GET = manejar, POST = manejar, PUT = manejar, DELETE = manejar, PATCH = manejar, HEAD = manejar;
