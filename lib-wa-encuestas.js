/**
 * «Botones» en WhatsApp (3/12, Mauricio: «con botones de acción como tiene Telegram, hacelo más amigo»).
 *
 * WhatsApp no deja mandar botones ni listas fuera de la API oficial de Meta: los que mandaba
 * whatsapp-web.js dejaron de verse en 2023. Lo que SÍ funciona en cualquier cuenta, grupo o
 * teléfono es la ENCUESTA: un toque en una opción, y OpenWA avisa el voto (evento `poll.vote`, con
 * el texto de la opción elegida y quién votó). Cada encuesta que manda el bot se guarda con lo que
 * significa (qué menú, qué evento) para que el voto se convierta en la acción.
 *
 * Lo usan el bot (src/lib/bot-intrusion.ts) y el aviso de cada evento (dispatch-worker.js).
 * Se guarda en WhatsAppSession con la clave `poll:<id del mensaje>` (dura 3 días).
 */
"use strict";

const VIGENCIA_MS = 3 * 86_400_000;

async function config(prisma) {
    const filas = await prisma.setting.findMany({ where: { key: { in: ["OPENWA_URL", "WAHA_URL", "OPENWA_API_KEY", "WAHA_API_KEY", "OPENWA_SESSION"] } } }).catch(() => []);
    const v = (k) => (filas.find((f) => f.key === k) || {}).value || "";
    return { url: (v("OPENWA_URL") || v("WAHA_URL") || process.env.OPENWA_URL || "").replace(/\/+$/, ""), key: v("OPENWA_API_KEY") || v("WAHA_API_KEY") || process.env.OPENWA_API_KEY || "", sesion: v("OPENWA_SESSION") || process.env.OPENWA_SESSION || "omniaccess" };
}
async function llamar(prisma, ruta, cuerpo, ms = 15000) {
    const c = await config(prisma); if (!c.url) return { ok: false, error: "sin OpenWA" };
    try {
        const r = await fetch(`${c.url}/api/sessions/${encodeURIComponent(c.sesion)}/messages/${ruta}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Api-Key": c.key }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(ms) });
        const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { }
        return r.ok ? { ok: true, j } : { ok: false, error: `${r.status} ${t.slice(0, 160)}` };
    } catch (e) { return { ok: false, error: e && e.message }; }
}

/**
 * El id del mensaje sin el envoltorio: whatsapp-web.js lo da como `true_<chat>_<ID>_<autor>` y en
 * el voto puede venir así o solo el ID. Se guarda y se busca por el ID pelado.
 */
function idPelado(s) {
    const t = String(s || "");
    const m = /^(?:true|false)_[^_]+_([^_]+)/.exec(t);
    return (m ? m[1] : t).slice(0, 80);
}
const idDeRespuesta = (j) => String((j && (j.waMessageId || j.messageId || (j.data && (j.data.waMessageId || j.data.messageId || j.data.id)) || j.id)) || "");

/**
 * Manda una encuesta de una sola respuesta. `opciones`: hasta 12 textos (cortos: se ven enteros
 * hasta ~40 letras). `contexto`: lo que el voto necesita para actuar. → { ok, id }
 */
async function enviarEncuesta(prisma, chat, titulo, opciones, contexto, { cita } = {}) {
    const ops = [...new Set(opciones.map((o) => String(o).slice(0, 90)).filter(Boolean))].slice(0, 12);
    if (ops.length < 2) return { ok: false, error: "una encuesta necesita al menos dos opciones" };
    const r = await llamar(prisma, "send-poll", { chatId: chat, name: String(titulo).slice(0, 250), options: ops, allowMultipleAnswers: false, ...(cita ? { quotedMessageId: cita } : {}) });
    if (!r.ok) return r;
    const id = idPelado(idDeRespuesta(r.j));
    const data = JSON.stringify({ chat, titulo, opciones: ops, ctx: contexto || {}, t: Date.now(), hechos: {} });
    // Por id y, de respaldo, por chat + título (por si el voto trae el id en otra forma).
    const claves = [...(id ? [`poll:${id}`] : []), `poll:${chat}|${String(titulo).slice(0, 120)}`];
    for (const k of claves) await prisma.whatsAppSession.upsert({ where: { phoneNumber: k }, update: { step: "POLL", data }, create: { phoneNumber: k, step: "POLL", data } }).catch(() => { });
    limpiarDeVezEnCuando(prisma);
    return { ok: true, id };
}

/** La encuesta de un voto. → { clave, chat, titulo, opciones, ctx, hechos } o null */
async function encuestaDe(prisma, idVoto, chat, titulo) {
    const claves = [`poll:${idPelado(idVoto)}`, ...(titulo ? [`poll:${chat}|${String(titulo).slice(0, 120)}`] : [])];
    for (const k of claves) {
        const s = await prisma.whatsAppSession.findUnique({ where: { phoneNumber: k } }).catch(() => null);
        if (!s || s.step !== "POLL") continue;
        try { const d = JSON.parse(s.data || "{}"); if (Date.now() - Number(d.t || 0) < VIGENCIA_MS) return { clave: k, ...d }; } catch { }
    }
    return null;
}

/**
 * Que una opción no se ejecute dos veces seguidas: en un grupo votan varios, y dos votos a
 * «Disuadir» en el mismo minuto son la misma decisión. → true si corresponde hacerla ahora.
 */
async function tomar(prisma, enc, opcion, esperaMs = 60_000) {
    const hechos = enc.hechos || {};
    if (hechos[opcion] && Date.now() - hechos[opcion] < esperaMs) return false;
    hechos[opcion] = Date.now();
    const data = JSON.stringify({ chat: enc.chat, titulo: enc.titulo, opciones: enc.opciones, ctx: enc.ctx, t: enc.t, hechos });
    await prisma.whatsAppSession.update({ where: { phoneNumber: enc.clave }, data: { data } }).catch(() => { });
    return true;
}

/** Una reacción sobre un mensaje (👀 al recibir, ✅ al terminar). Si falla no pasa nada. */
async function reaccionar(prisma, chat, mensaje, emoji) {
    if (!chat || !mensaje) return;
    await llamar(prisma, "react", { chatId: chat, messageId: String(mensaje), emoji }, 6000).catch(() => { });
}

let ultimaLimpieza = 0;
function limpiarDeVezEnCuando(prisma) {
    if (Date.now() - ultimaLimpieza < 6 * 3_600_000) return;
    ultimaLimpieza = Date.now();
    prisma.whatsAppSession.deleteMany({ where: { step: "POLL", updatedAt: { lt: new Date(Date.now() - VIGENCIA_MS) } } }).catch(() => { });
}

/** Las opciones de un evento: las mismas en el aviso y en el bot. */
const OPC = {
    foto: "📸 Ver foto",
    clip: "🎬 Ver clip",
    disuadir: "📢 Disuadir por altavoz",
    atendido: "✅ Atendido",
    falsa: "❎ Falsa alarma",
    real: "🚨 Es real",
};
/** ¿Algún altavoz cubre esa cámara? (ajuste DISUASION) */
async function tieneAltavoz(prisma, camId) {
    try {
        const f = await prisma.setting.findUnique({ where: { key: "DISUASION" } });
        const c = f && f.value ? JSON.parse(f.value) : null;
        const cubren = Object.entries((c && c.altavoces) || {}).filter(([, cob]) => cob && (cob.todas || (camId && (cob.camaras || []).includes(camId)))).map(([id]) => id);
        if (!cubren.length) return false;
        return (await prisma.device.count({ where: { id: { in: cubren }, deviceType: "SPEAKER" } })) > 0;
    } catch { return false; }
}
/**
 * La botonera de un evento. `det`: el id de cualquier detección del evento (el voto busca el
 * episodio que la contiene). `conFoto`: ofrecer «Ver foto» (en el aviso ya va la foto: no).
 */
async function accionesDeEvento(prisma, chat, { det, camId, camara, hora, conFoto = true, cita, donde = "" }) {
    const ops = [...(conFoto ? [OPC.foto] : []), OPC.clip, ...((await tieneAltavoz(prisma, camId)) ? [OPC.disuadir] : []), OPC.atendido, OPC.falsa, OPC.real];
    return enviarEncuesta(prisma, chat, `⚡ ${camara || "Evento"}${hora ? ` · ${hora}` : ""}${donde ? `\n🏢 ${donde}` : ""}\nTocá lo que hacemos:`, ops, { tipo: "evento", det, camId: camId || null }, { cita });
}

module.exports = { enviarEncuesta, encuestaDe, tomar, reaccionar, idPelado, OPC, tieneAltavoz, accionesDeEvento };
