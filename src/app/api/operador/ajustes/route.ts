import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/app/actions/auth";

export const dynamic = "force-dynamic";

/**
 * Los dos interruptores de las colas de operadores (etapa 3), que vienen apagados:
 *  · `reparto`: lo que no tiene dueño se asigna solo al operador disponible con menos carga;
 *  · `escalar`: lo que tiene alguien en la imagen y espera sin dueño se avisa en pantalla (cada 2 min) y por Telegram (cada 10).
 * POST { reparto?: boolean, escalar?: boolean } → sólo un administrador. Queda en la auditoría del log.
 */
export async function POST(req: NextRequest) {
    const s = (await getSession().catch(() => null)) as { name?: string; sub?: string; role?: string } | null;
    if (!s) return NextResponse.json({ error: "Hace falta una sesión del panel." }, { status: 401 });
    if (s.role !== "ADMIN") return NextResponse.json({ error: "Sólo un administrador cambia cómo se reparten los eventos." }, { status: 403 });
    const b = await req.json().catch(() => ({}));
    const poner = async (key: string, value: string) => prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
    try {
        if (typeof b?.reparto === "boolean") await poner("CASOS_REPARTO", b.reparto ? "auto" : "manual");
        if (typeof b?.escalar === "boolean") await poner("CASOS_ESCALAR", b.escalar ? "true" : "false");
        console.log(`[operador/ajustes] ${s.name || s.sub}: ${JSON.stringify({ reparto: b?.reparto, escalar: b?.escalar })}`);
        const { avisarPorSocket } = await import("@/lib/avisar");
        if (typeof b?.reparto === "boolean") avisarPorSocket("colas_ajustes", { por: s.name || s.sub, texto: `${s.name || s.sub} ${b.reparto ? "prendió" : "apagó"} el reparto automático` });
        return NextResponse.json({ ok: true });
    } catch (e) { console.error("[operador/ajustes]", e instanceof Error ? e.message : e); return NextResponse.json({ error: "No se pudo guardar." }, { status: 500 }); }
}
