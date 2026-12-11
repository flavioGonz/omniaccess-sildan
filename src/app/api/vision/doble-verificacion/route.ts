import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";
import { permisosDeSesion } from "@/lib/permisos";
import { guardarAjuste, leerAjuste } from "@/lib/ajustes-db";
import { leerInterruptores } from "@/lib/vision";
import { CLAVE_ANALITICAS } from "@/lib/vision-catalogo";

export const dynamic = "force-dynamic";

/**
 * La doble verificación de intrusión, entera, en un solo lugar (SST, 11/12, Mauricio: «debe ser
 * fácilmente activable»). Hasta acá prenderla pedía saber tres cosas en tres pantallas: la
 * analítica «verif-intrusion» (OmniVision › Analíticas), el modo de cada cámara (su ficha) y la
 * opción «confirmada» de cada regla de aviso (Notificaciones).
 *
 *  GET  → cómo está: si hay motor y con qué corre (placa o CPU), si está prendida, cuánto tarda,
 *         cuántas miró en las últimas 24 h y qué vio, y cuántas reglas de aviso esperan la confirmación.
 *  PUT  { activa } → prende o apaga la verificación (omni-vision mira la foto de cada evento).
 *  PUT  { retener } → todas las reglas de aviso de intrusión pasan a «confirmada» (el aviso espera
 *         hasta 15 s el veredicto y no sale si no hay persona ni vehículo) o vuelven a «avisar».
 *         Si omni-vision no contesta a tiempo, el aviso sale igual (lib/doble-verificacion).
 *
 * Leer: quien ve OmniVision o los ajustes. Cambiar: el permiso Configurar OmniVision.
 */
const VISION = (process.env.OMNI_VISION_URL || "http://127.0.0.1:8010").replace(/\/$/, "");
const TIPOS = ["LINECROSS", "INTRUSION", "REGION_ENTER"];

async function estado() {
    let motor: { instalado: boolean; proveedor: string | null; placa: boolean | null } = { instalado: false, proveedor: null, placa: null };
    try {
        const j = await (await fetch(`${VISION}/salud`, { signal: AbortSignal.timeout(2500), cache: "no-store" })).json();
        const prov = j?.tareas?.segmentar?.proveedor || j?.proveedor || null;
        motor = { instalado: !!j?.ok, proveedor: prov, placa: prov ? /CUDA|Tensorrt/i.test(String(prov)) : null };
    } catch { /* sin motor: se dice */ }
    const desde = new Date(Date.now() - 24 * 3600_000);
    const [inter, crudo, total, miradas, lentas, reglas, confirmadas, retenidos] = await Promise.all([
        leerInterruptores(),
        leerAjuste("VISION_REGISTRO_ESTADO"),
        // Los que llegaron con el sitio desarmado no cuentan: sin placa no se miran (vision-analisis.js).
        prisma.detection.count({ where: { timestamp: { gte: desde }, type: { in: TIPOS }, OR: [{ ackKind: null }, { ackKind: { not: "desarmado" } }] } }),
        prisma.detection.count({ where: { timestamp: { gte: desde }, type: { in: TIPOS }, verifEstado: "OK" } }),
        prisma.detection.findMany({ where: { timestamp: { gte: desde }, type: { in: TIPOS }, verifEstado: "OK", verifMs: { not: null } }, orderBy: { timestamp: "desc" }, take: 200, select: { verifMs: true, verifAt: true, timestamp: true } }),
        prisma.notificationRule.count({ where: { modulo: "INTRUSION", enabled: true } }),
        prisma.notificationRule.count({ where: { modulo: "INTRUSION", enabled: true, verificacion: "confirmada" } }),
        prisma.detection.count({ where: { timestamp: { gte: desde }, verifAviso: "RETENIDO" } }),
    ]);
    let trabajador: { visto: string | null; vivo: boolean; errores: number; ultimoError: string | null } = { visto: null, vivo: false, errores: 0, ultimoError: null };
    try {
        const e = JSON.parse(crudo?.value || "null");
        if (e?.t) trabajador = { visto: e.t, vivo: Date.now() - new Date(e.t).getTime() < 3 * 60_000, errores: e.analisis?.errores || 0, ultimoError: e.analisis?.ultimoError || null };
    } catch { }
    const mediana = (v: number[]) => { if (!v.length) return null; const o = [...v].sort((a, b) => a - b); return o[Math.floor(o.length / 2)]; };
    return {
        motor, trabajador,
        activa: inter.analiticas["verif-intrusion"] !== false,
        /** Anda de verdad: prendida, con motor y con quien le lleve las fotos. */
        andando: inter.analiticas["verif-intrusion"] !== false && motor.instalado && trabajador.vivo,
        ultimas24h: {
            eventos: total, miradas,
            /** Lo que tarda omni-vision en mirar un evento (captura + cuadro propio). */
            msMirar: mediana(lentas.map((d) => d.verifMs as number)),
            /** Del evento al veredicto: lo que espera un aviso «confirmada» (tope 15 s). */
            msHastaVeredicto: mediana(lentas.filter((d) => d.verifAt).map((d) => (d.verifAt as Date).getTime() - d.timestamp.getTime())),
            avisosRetenidos: retenidos,
        },
        reglas: { total: reglas, confirmadas, retener: reglas > 0 && confirmadas === reglas },
    };
}

async function quien() {
    const s: any = await getSession();
    if (!s) return { s: null, permisos: [] as string[] };
    return { s, permisos: permisosDeSesion(s) };
}

export async function GET() {
    const { s, permisos } = await quien();
    if (!s) return NextResponse.json({ error: "Sin sesión" }, { status: 401 });
    if (!permisos.some((p) => p === "vision" || p === "vision.config" || p === "ajustes")) return NextResponse.json({ error: "Sin permiso para ver esto." }, { status: 403 });
    return NextResponse.json({ ...(await estado()), puedeCambiar: permisos.includes("vision.config") }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: NextRequest) {
    const { s, permisos } = await quien();
    if (!s) return NextResponse.json({ error: "Sin sesión" }, { status: 401 });
    if (!permisos.includes("vision.config")) return NextResponse.json({ error: "Hace falta el permiso Configurar OmniVision para cambiar esto." }, { status: 403 });
    const b = await req.json().catch(() => null);
    if (typeof b?.activa !== "boolean" && typeof b?.retener !== "boolean") return NextResponse.json({ error: "Pedido inválido" }, { status: 400 });
    if (typeof b.activa === "boolean") {
        const actual = await leerInterruptores();
        actual.analiticas["verif-intrusion"] = b.activa;
        await guardarAjuste(CLAVE_ANALITICAS, JSON.stringify(actual.analiticas));
        // Apagada no puede haber avisos esperándola: vuelven a salir al instante.
        if (!b.activa) await prisma.notificationRule.updateMany({ where: { modulo: "INTRUSION", verificacion: "confirmada" }, data: { verificacion: "avisar" } });
    }
    if (typeof b.retener === "boolean") {
        await prisma.notificationRule.updateMany({ where: { modulo: "INTRUSION" }, data: { verificacion: b.retener ? "confirmada" : "avisar" } });
    }
    return NextResponse.json({ ...(await estado()), puedeCambiar: true });
}
