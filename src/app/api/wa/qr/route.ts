import { NextResponse } from "next/server";
import { getWhatsAppConfig, esOpenWA } from "@/lib/whatsapp";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";

export const dynamic = "force-dynamic";

export async function GET() {
    // El QR vincula un teléfono a la instancia: es de quien configura los avisos.
    const no = await rechazoPorPermiso("notificaciones", "QR de WhatsApp"); if (no) return no;
    try {
        const cfg = await getWhatsAppConfig();
        // OpenWA entrega el QR como JSON con la imagen adentro; WAHA, la imagen directa.
        if (esOpenWA(cfg.url)) {
            const r = await fetch(`${cfg.url}/api/sessions/${encodeURIComponent(cfg.session)}/qr`, { headers: { "X-Api-Key": cfg.apiKey }, cache: "no-store" });
            if (!r.ok) return new NextResponse(null, { status: 204 });
            const j: any = await r.json().catch(() => null);
            const dato = String(j?.qrCode || j?.data?.qrCode || j?.qr || "");
            const m = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(dato);
            if (!m) return new NextResponse(null, { status: 204 });
            return new NextResponse(Buffer.from(m[2], "base64"), { headers: { "content-type": m[1], "cache-control": "no-store, max-age=0" } });
        }
        const r = await fetch(`${cfg.url}/api/${encodeURIComponent(cfg.session)}/auth/qr?format=image`, { headers: { "X-Api-Key": cfg.apiKey }, cache: "no-store" });
        if (!r.ok) return new NextResponse(null, { status: 204 });
        const buf = Buffer.from(await r.arrayBuffer());
        return new NextResponse(buf, { headers: { "content-type": "image/png", "cache-control": "no-store, max-age=0" } });
    } catch { return new NextResponse(null, { status: 204 }); }
}
