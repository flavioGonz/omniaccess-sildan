import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/**
 * Cómo se pide el vivo en esta instalación (lib/vivo-rtc): hoy, si está prendido WebRTC (ajuste
 * `VIVO_WEBRTC` = "true"). Lo lee cada página una vez. Con sesión o enlace de pantalla; no dice nada
 * más que eso.
 */
export async function GET() {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const f = await prisma.setting.findUnique({ where: { key: "VIVO_WEBRTC" } }).catch(() => null);
    return NextResponse.json({ webrtc: f?.value === "true" }, { headers: { "Cache-Control": "no-store" } });
}
