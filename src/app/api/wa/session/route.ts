import { NextResponse } from "next/server";
import { getWhatsAppConfig, esOpenWA } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// Eventos que WAHA le avisa a OmniAccess. "message" alimenta el chatbot y las invitaciones;
// "session.status" deja ver en el panel cuándo se vinculó o se cayó la sesión.
const EVENTOS_WEBHOOK = ["message", "session.status"];

export async function POST(req: Request) {
    const action = new URL(req.url).searchParams.get("action") || "restart";
    try {
        const cfg = await getWhatsAppConfig();
        const s = encodeURIComponent(cfg.session);
        const headers = { "X-Api-Key": cfg.apiKey, "Content-Type": "application/json" };
        const hit = (path: string, body?: any) =>
            fetch(`${cfg.url}${path}`, { method: "POST", headers, body: body ? JSON.stringify(body) : undefined });

        /*
         * OpenWA (1/12, SST): la sesión se nombra por su id, se crea con el nombre solo y se arranca
         * aparte; no tiene «restart» (es parar y arrancar), y el aviso de mensajes entrantes se le
         * registra después. Si el ajuste trae un id que ya no existe, se crea una nueva y se guarda su id.
         */
        if (esOpenWA(cfg.url)) {
            const sesion = await fetch(`${cfg.url}/api/sessions/${s}`, { headers: { "X-Api-Key": cfg.apiKey }, cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
            let id = sesion ? cfg.session : "";
            if (!id) {
                const r = await hit(`/api/sessions`, { name: "omniaccess" }); const j: any = await r.json().catch(() => null);
                id = j?.id || j?.data?.id || "";
                if (!id) return NextResponse.json({ ok: false, error: j?.message || "OpenWA no creó la sesión" });
                const { prisma } = await import("@/lib/prisma");
                await prisma.setting.upsert({ where: { key: "OPENWA_SESSION" }, update: { value: id }, create: { key: "OPENWA_SESSION", value: id } });
                if (cfg.webhookUrl && /^https:\/\//.test(cfg.webhookUrl)) await hit(`/api/sessions/${id}/webhooks`, { url: cfg.webhookUrl, events: ["message.received"] }).catch(() => { });
                await hit(`/api/sessions/${id}/start`).catch(() => { });
                return NextResponse.json({ ok: true, created: true, webhook: cfg.webhookUrl || null });
            }
            if (action === "logout") { await hit(`/api/sessions/${id}/logout`).catch(() => { }); await new Promise((r) => setTimeout(r, 800)); }
            await hit(`/api/sessions/${id}/stop`).catch(() => { });
            await new Promise((r) => setTimeout(r, 600));
            await hit(`/api/sessions/${id}/start`).catch(() => { });
            return NextResponse.json({ ok: true, created: false });
        }

        // La sesión puede no existir: WAHA la pierde si se recrea el contenedor, y "restart"
        // sobre una sesión inexistente da 404 y el panel se queda sin QR para siempre.
        // Entonces primero se mira; si no está, se crea con el webhook y arrancada.
        const existe = await fetch(`${cfg.url}/api/sessions/${s}`, { headers: { "X-Api-Key": cfg.apiKey }, cache: "no-store" })
            .then(r => r.ok).catch(() => false);

        if (!existe) {
            const config = cfg.webhookUrl ? { webhooks: [{ url: cfg.webhookUrl, events: EVENTOS_WEBHOOK }] } : {};
            const r = await hit(`/api/sessions`, { name: cfg.session, start: true, config });
            return NextResponse.json({ ok: r.ok, created: true, webhook: cfg.webhookUrl || null });
        }

        if (action === "logout") {
            await hit(`/api/sessions/${s}/logout`).catch(() => { });
            await new Promise(r => setTimeout(r, 800));
        }
        await hit(`/api/sessions/${s}/restart`).catch(() => { });
        return NextResponse.json({ ok: true, created: false });
    } catch { return NextResponse.json({ ok: false }); }
}
