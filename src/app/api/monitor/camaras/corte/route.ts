export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { autorizarMonitor } from "@/lib/monitor/servidor";

/**
 * POST /api/monitor/camaras/corte — un vivo se cortó y se está reconectando: de qué canal y por qué.
 *
 * Los cortes quedaban anotados sólo en la pestaña de quien miraba (`window.__vivoCortes`). El 30/11
 * Nico dijo «las analíticas en vivo se trancan» y no había de dónde leer por qué: hubo que medir la
 * red y los flujos desde el servidor para llegar a que el video de esas cámaras llega de a ráfagas.
 * Con esto el motivo queda en el registro del servidor (`[vivo] corte …`), y la próxima vez se lee.
 *
 * No guarda nada en la base y no devuelve nada. Lo que llega del navegador se acota: el nombre del
 * stream con la forma de siempre y el motivo entre los que el vivo sabe decir. A lo sumo
 * TOPE_POR_MINUTO renglones por minuto: un vivo que se reconecta en bucle no llena el registro.
 */
const NOMBRE_STREAM = /^(lpr|face)_[\w-]{1,100}$/;
const MOTIVO = /^[\wáéíóúñü .:,()-]{1,80}$/i;
const TOPE_POR_MINUTO = 40;
let ventana = { desde: 0, n: 0, callados: 0 };

export async function POST(req: NextRequest) {
    const p = await autorizarMonitor("/api/monitor/camaras/siluetas");
    if (p.error) return p.error;
    try {
        const b = await req.json();
        const stream = String(b?.stream || ""), motivo = String(b?.motivo || "");
        if (NOMBRE_STREAM.test(stream) && MOTIVO.test(motivo)) {
            const ahora = Date.now();
            if (ahora - ventana.desde > 60_000) {
                if (ventana.callados) console.log(`[vivo] corte: ${ventana.callados} más en ese minuto, sin anotar`);
                ventana = { desde: ahora, n: 0, callados: 0 };
            }
            if (ventana.n++ < TOPE_POR_MINUTO) console.log(`[vivo] corte ${stream}: ${motivo}`); else ventana.callados++;
        }
    } catch { /* un aviso mal formado no es un error de nadie */ }
    return new Response(null, { status: 204 });
}
