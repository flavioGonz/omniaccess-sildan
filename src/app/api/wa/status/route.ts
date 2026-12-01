import { NextResponse } from "next/server";
import { getWhatsAppConfig, esOpenWA, estadoComun } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const cfg = await getWhatsAppConfig();
        const r = await fetch(`${cfg.url}/api/sessions/${encodeURIComponent(cfg.session)}`, { headers: { "X-Api-Key": cfg.apiKey }, cache: "no-store" });
        if (!r.ok) return NextResponse.json({ ok: false, status: r.status === 401 ? "BADKEY" : "ERROR" });
        const crudo = await r.json();
        const d = crudo?.data && !crudo.status ? crudo.data : crudo;
        // OpenWA dice el teléfono en `phone` y el nombre en `pushName`; WAHA, en `me`.
        const me = d.me ? { id: (d.me.id || "").replace(/@c\.us$/, ""), pushName: d.me.pushName || null } : d.phone ? { id: String(d.phone), pushName: d.pushName || null } : null;
        return NextResponse.json({ ok: true, status: estadoComun(d.status), me, engine: d?.engine?.engine || (esOpenWA(cfg.url) ? "OpenWA" : null) });
    } catch { return NextResponse.json({ ok: false, status: "UNREACHABLE" }); }
}
