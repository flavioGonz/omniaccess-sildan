import { NextResponse } from "next/server";
import { getWhatsAppConfig, esOpenWA } from "@/lib/whatsapp";
import { rechazoPorPermiso } from "@/lib/permiso-servidor";

export const dynamic = "force-dynamic";

/**
 * Las conversaciones del WhatsApp vinculado, para ELEGIR a quién mandar (1/12, SST).
 *
 * El destinatario de un grupo es un identificador (…@g.us) que nadie tiene a mano: no es el nombre
 * ni el enlace de invitación. Acá se lee el historial de chats de la pasarela —grupos y personas,
 * lo más reciente primero— para tomarlo de una lista. No se guarda nada: se lee cada vez.
 */
export async function GET() {
    // Las conversaciones del teléfono son de quien configura los avisos, no de cualquier sesión.
    const no = await rechazoPorPermiso("notificaciones", "conversaciones de WhatsApp"); if (no) return no;
    try {
        const cfg = await getWhatsAppConfig();
        if (!cfg.url) return NextResponse.json({ ok: false, error: "Falta la URL de la pasarela de WhatsApp" });
        const ruta = esOpenWA(cfg.url) ? `/api/sessions/${encodeURIComponent(cfg.session)}/chats` : `/api/${encodeURIComponent(cfg.session)}/chats?limit=200`;
        const r = await fetch(`${cfg.url}${ruta}`, { headers: { "X-Api-Key": cfg.apiKey }, cache: "no-store", signal: AbortSignal.timeout(15000) });
        if (!r.ok) {
            const j: any = await r.json().catch(() => null);
            return NextResponse.json({ ok: false, error: r.status === 401 ? "API key incorrecta" : j?.message || `La pasarela contestó ${r.status}` });
        }
        const crudo: any = await r.json().catch(() => []);
        const lista: any[] = Array.isArray(crudo) ? crudo : Array.isArray(crudo?.data) ? crudo.data : [];
        const idDe = (c: any) => String(typeof c?.id === "string" ? c.id : c?.id?._serialized || "");
        const chats = lista
            .map((c) => {
                const id = idDe(c);
                const grupo = c?.isGroup === true || id.endsWith("@g.us");
                const ultimo = typeof c?.lastMessage === "string" ? c.lastMessage : c?.lastMessage?.body || "";
                return { id, grupo, nombre: String(c?.name || c?.pushName || "").trim() || id.split("@")[0], ultimo: String(ultimo).replace(/\s+/g, " ").slice(0, 90), cuando: Number(c?.timestamp || c?.conversationTimestamp || 0) || 0 };
            })
            // Sólo grupos y personas: estados, canales y difusiones no reciben avisos.
            .filter((c) => c.id.endsWith("@g.us") || c.id.endsWith("@c.us"))
            .sort((a, b) => b.cuando - a.cuando)
            .slice(0, 300);
        return NextResponse.json({ ok: true, chats });
    } catch (e: any) {
        return NextResponse.json({ ok: false, error: e?.name === "TimeoutError" ? "La pasarela no contestó a tiempo" : e?.message || "error" });
    }
}
