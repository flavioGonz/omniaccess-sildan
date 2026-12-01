/**
 * Con qué pasarela de WhatsApp se habla, y cómo (1/12, SST).
 *
 * El código de despachos y del chatbot habla el dialecto de WAHA: POST /api/sendText, /api/sendImage,
 * /api/sendVideo con { session, chatId, text | file:{ mimetype, filename, data|url }, caption }.
 * SST usa OpenWA, que es otra pasarela: POST /api/sessions/<sesión>/messages/send-text|send-image|
 * send-video con { chatId, text | base64|url, mimetype, filename, caption }. Con OpenWA, «Enviar
 * prueba» contestaba 404 «Cannot POST /api/sendText».
 *
 * Acá se traduce el pedido cuando la pasarela es OpenWA; con WAHA pasa tal cual. Se reconoce OpenWA
 * por su puerto (2785) o por WHATSAPP_MOTOR=openwa en el entorno.
 */
const esOpenwa = (baseUrl) => /^openwa$/i.test(process.env.WHATSAPP_MOTOR || "") || /:2785(\/|$)/.test(String(baseUrl || ""));

const RUTAS = { "/api/sendText": "send-text", "/api/sendImage": "send-image", "/api/sendVideo": "send-video", "/api/sendFile": "send-document" };

/** El pedido en dialecto WAHA, pasado al de OpenWA. Devuelve null si esa ruta no tiene traducción. */
async function aOpenwa(ruta, cuerpo) {
    const destino = RUTAS[ruta]; if (!destino) return null;
    const nueva = `/api/sessions/${encodeURIComponent(cuerpo.session || "default")}/messages/${destino}`;
    if (destino === "send-text") return { ruta: nueva, cuerpo: { chatId: cuerpo.chatId, text: cuerpo.text } };
    const f = cuerpo.file || {};
    let base64 = f.data || null;
    // OpenWA no va a buscar archivos a direcciones internas (se protege de eso): el archivo se trae acá y va en el cuerpo.
    if (!base64 && f.url) {
        const r = await fetch(f.url, { signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error(`no se pudo leer el archivo a mandar (${r.status})`);
        base64 = Buffer.from(await r.arrayBuffer()).toString("base64");
    }
    return { ruta: nueva, cuerpo: { chatId: cuerpo.chatId, base64: String(base64 || "").replace(/^data:[^,]*,/, ""), mimetype: f.mimetype, filename: f.filename, caption: cuerpo.caption || undefined } };
}

/** Manda por la pasarela que sea. Devuelve { ok, status, body }. */
async function postWhatsApp(baseUrl, apiKey, ruta, cuerpo, tiempoMs = 30000) {
    try {
        let r = ruta, c = cuerpo;
        if (esOpenwa(baseUrl)) { const t = await aOpenwa(ruta, cuerpo); if (t) { r = t.ruta; c = t.cuerpo; } }
        const resp = await fetch(`${String(baseUrl).replace(/\/+$/, "")}${r}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Api-Key": apiKey || "" }, body: JSON.stringify(c), signal: AbortSignal.timeout(tiempoMs) });
        const body = await resp.text();
        return { ok: resp.ok, status: resp.status, body };
    } catch (e) { return { ok: false, body: e && e.name === "TimeoutError" ? "timeout" : (e && e.message) || String(e) }; }
}

module.exports = { esOpenwa, aOpenwa, postWhatsApp };
