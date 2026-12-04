/**
 * /api/monitor/camaras/motivo?stream=lpr_…  — por qué no abre el vivo de una cámara (4/12).
 *
 *  GET → { motivo }   «clave» | «sin-flujo» | «ocupada» | «sin-conexion» | «otro» | null (abre bien)
 *        con «sin-conexion» va además `ip`: la dirección del equipo al que no se llega
 *        &sabido=1 → sólo lo que ya se averiguó: no prueba nada. Sin dato, { motivo: null, sabido: false }.
 *        &forzar=1 → prueba de nuevo aunque haya algo guardado (el botón «Probar de nuevo»).
 *
 * Lo usa el visor (monitor/camaras/piezas: Vivo) para dejar de insistir cuando la cámara rechaza la
 * clave guardada: ver lib/vivo-motivo. Es sólo lectura; lo más que hace es abrir el video una vez.
 * Contesta la categoría y nada más: ni la dirección del video ni lo que dijo la cámara.
 */
import { NextRequest, NextResponse } from "next/server";
import { autorizarMonitor } from "@/lib/monitor/servidor";
import { NOMBRE_STREAM } from "@/lib/vivo-motivo";
import { motivoDeStream, ipDeStream } from "@/lib/vivo-motivo-servidor";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
    // Lo mismo que la pared de cámaras: una sesión del panel o un enlace de pantalla que la cubra.
    const p = await autorizarMonitor("/api/monitor/camaras/motivo");
    if (p.error) return p.error;
    const q = req.nextUrl.searchParams;
    const stream = q.get("stream") || "";
    if (!NOMBRE_STREAM.test(stream)) return NextResponse.json({ error: "Falta el stream." }, { status: 400 });
    const modo = q.get("forzar") ? "forzar" : q.get("sabido") ? "sabido" : "probar";
    const motivo = await motivoDeStream(stream, modo).catch(() => undefined);
    // Sin conexión: se dice a qué dirección no se llega. A una pantalla de pared (enlace) no: no es para mostrar ahí.
    const ip = motivo === "sin-conexion" && !p.auth.pantalla ? await ipDeStream(stream) : null;
    return NextResponse.json({ motivo: motivo ?? null, sabido: motivo !== undefined, ...(ip ? { ip } : {}) }, { headers: SIN_CACHE });
}
