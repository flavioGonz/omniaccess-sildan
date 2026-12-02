import fs from "fs";
import { NextRequest, NextResponse } from "next/server";
import { verifyApiAuth, unauthorizedResponse } from "@/lib/api-auth";
import { archivoDeEscucha } from "@/lib/disuasion";

export const dynamic = "force-dynamic";

/** GET ?id= — un mensaje de disuasión para escucharlo en el panel, tal como va a sonar (8 kHz). */
export async function GET(req: NextRequest) {
    const auth = await verifyApiAuth();
    if (!auth.authenticated) return unauthorizedResponse();
    const f = archivoDeEscucha(req.nextUrl.searchParams.get("id") || "");
    if (!f) return new NextResponse(null, { status: 404 });
    return new NextResponse(fs.readFileSync(f), { headers: { "content-type": "audio/mpeg", "cache-control": "private, max-age=300" } });
}
