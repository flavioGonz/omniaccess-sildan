/**
 * GET /api/lpr/read-rate?days=7 — cuánto está leyendo el sistema, y dónde no.
 *
 * ## Por qué son DOS mediciones y no una
 *
 * La pantalla mostraba un solo número y decía "tasa de lectura", pero medía únicamente
 * las cámaras de barrera. Las de seguimiento no aparecían — y no porque estuvieran
 * filtradas: para ellas **no existía el denominador**.
 *
 * En la barrera la cámara Hikvision dispara siempre y escribe `NO_LEIDA` cuando no
 * reconoce. El evento queda igual, así que "cuántas veces miró" se puede contar desde la
 * misma tabla que "cuántas veces leyó".
 *
 * En seguimiento no pasa nada de eso. Una ráfaga que no da ninguna matrícula no escribe
 * ninguna fila: el intento no deja rastro. Contar avistamientos daría un numerador suelto
 * — "Calle 21 leyó 40 chapas" no dice si leyó el 90% o el 9%.
 *
 * Por eso el denominador del seguimiento es la RÁFAGA, que la pasarela cuenta por cámara
 * y por minuto en TrackingCamaraMuestra. Son dos cosas distintas medidas contra dos
 * denominadores distintos, y por eso van en dos bloques separados en vez de sumarse en un
 * promedio único: un promedio entre ellas no significaría nada.
 *
 * ## El descarte que no es un fallo
 *
 * `fueraDeLinea` cuenta lecturas BUENAS que se tiraron porque cayeron afuera de la zona o
 * de la línea del calibrador. No son un fallo del lector: son una decisión del operador.
 * Meterlas en el denominador hundiría la tasa de una cámara bien calibrada, que es
 * exactamente al revés de lo que el panel tiene que decir. Se informan aparte.
 *
 * (1/12: ese contador quedó en cero desde que una lectura fuera de la zona abre una estadía
 * tentativa en vez de tirarse — 0 en 34.217 filas de 30 días. La idea sigue, con otra forma:)
 *
 * ## La ráfaga que no tenía nada que leer (1/12)
 *
 * La ráfaga se abre cuando la cámara avisa, haya o no una matrícula. Medido el 30/11: de 128
 * ráfagas por aviso, 40 no tenían ninguna chapa a la vista y 26 sólo releyeron un auto
 * estacionado. Contarlas como falla daba 27 %; contando sólo las que tenían una chapa nueva para
 * leer da 56 %. Desde el 1/12 el seguimiento guarda en qué terminó cada ráfaga
 * (lib-rafaga-resultado) y el denominador es útiles + fallidas (lib/tasa-lectura,
 * `intentosDeRafagas`). Las vacías y las releídas se informan aparte, y las filas anteriores, que
 * no tienen ese dato, se siguen contando como antes.
 */
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import { guardarReinicio, medirTasas, reinicioGuardado } from "@/lib/tasa-lectura-servidor";
import { quitarReinicio, reiniciar } from "@/lib/tasa-lectura";

export const dynamic = "force-dynamic";

/*
 * 26/11 (Nico): «cambiar lo de seguimiento por las cámaras LPR interiores, las que ve OmniVision y las
 * ANPR también; más pro, exportable, con sugerencias y horas de fallos». La medición vive ahora en
 * lib/tasa-lectura-servidor (la usa también el Excel): dos grupos —Accesos e Interiores—, cada cámara
 * con su tasa por hora, sus horas peores, día contra noche y las correcciones sugeridas.
 */
export async function GET(req: NextRequest) {
    const days = Math.min(90, Math.max(1, parseInt(req.nextUrl.searchParams.get("days") || "7", 10)));
    // `todo=1`: contar también lo anterior al reinicio (30/11). No lo quita: es sólo para mirar.
    const todo = req.nextUrl.searchParams.get("todo") === "1";
    try {
        return NextResponse.json({ ok: true, ...(await medirTasas(days, { todo })) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
        return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "No se pudo medir la tasa." }, { status: 500 });
    }
}

/**
 * POST { accion: "reiniciar" | "quitar", deviceId? } — empezar a medir desde ahora, o volver a contar
 * lo anterior (30/11, Nico: «debe permitir resetear, para evaluar sobre los nuevos datos qué tan bien
 * leen las cámaras»). Sin `deviceId` es para todas las cámaras; con él, para esa sola.
 *
 * No borra nada: guarda un instante (lib/tasa-lectura) y la medición cuenta desde ahí. Lo anterior
 * sigue en la base, se puede mirar con `?todo=1` y vuelve a contar al quitar el reinicio.
 */
export async function POST(req: NextRequest) {
    const s = (await getSession()) as { name?: string; sub?: string } | null;
    if (!s) return NextResponse.json({ ok: false, error: "Hace falta una sesión del panel." }, { status: 401 });
    const { permisosDeSesion } = await import("@/lib/permisos");
    if (!permisosDeSesion(s as never).includes("dispositivos.editar")) return NextResponse.json({ ok: false, error: "Hace falta el permiso Editar dispositivos." }, { status: 403 });
    const b = await req.json().catch(() => ({}));
    const accion = b?.accion === "quitar" ? "quitar" : b?.accion === "reiniciar" ? "reiniciar" : null;
    if (!accion) return NextResponse.json({ ok: false, error: "No se entendió qué hacer." }, { status: 400 });
    let equipo: { id: string; name: string } | null = null;
    if (b?.deviceId) {
        equipo = await prisma.device.findUnique({ where: { id: String(b.deviceId) }, select: { id: true, name: true } });
        if (!equipo) return NextResponse.json({ ok: false, error: "El equipo no existe." }, { status: 404 });
    }
    try {
        const antes = await reinicioGuardado();
        const ahora = new Date();
        const despues = accion === "reiniciar" ? reiniciar(antes, ahora, equipo?.id) : quitarReinicio(antes, equipo?.id);
        await guardarReinicio(despues);
        await prisma.accionSistema.create({ data: {
            quien: String(s.name || s.sub || "panel"), accion: accion === "reiniciar" ? "lpr.tasa.reinicio" : "lpr.tasa.reinicio-quitar", objetivo: equipo?.name || "todas las cámaras", ok: true,
            detalle: accion === "reiniciar" ? "la tasa de lectura se mide desde este momento; lo anterior no se borra" : "la tasa de lectura vuelve a contar lo anterior",
        } }).catch(() => { });
        return NextResponse.json({ ok: true, reinicio: despues }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
        return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "No se pudo guardar." }, { status: 500 });
    }
}
