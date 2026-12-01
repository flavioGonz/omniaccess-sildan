import fs from "fs";
import { prisma } from "@/lib/prisma";
import { sendWahaText, sendWahaImage, enviarVideoWaha } from "@/lib/whatsapp";
import { bytesDeImagen } from "@/lib/imagen-bytes";
import { clipDeInstante } from "@/lib/clip-instante";
import { leerAjuste } from "@/lib/ajustes-db";

/**
 * El bot de WhatsApp de un centro de eventos de intrusión (1/12, SST).
 *
 * El bot que venía contestaba sobre matrículas, accesos y filas: en esta instancia no hay nada de
 * eso. Acá se pregunta por los eventos de intrusión y se piden su foto y su clip. El clip sale
 * SIEMPRE por `clipDeInstante(para: "envio")`, que le pone el logo y la apertura de OmniAccess.
 *
 * Se elige con el ajuste CHATBOT_MODO («intrusion», que es lo que vale si falta; «lpr» deja el de
 * antes). Quién puede escribirle lo sigue decidiendo la lista blanca del webhook, antes de llegar acá.
 */
const NOMBRE: Record<string, string> = { CENTRAL: "Alarma de central", LINECROSS: "Cruce de línea", INTRUSION: "Intrusión", REGION_ENTER: "Entra a zona", REGION_EXIT: "Sale de zona", MOTION: "Movimiento", OTHER: "Evento de cámara" };
const ICONO: Record<string, string> = { CENTRAL: "🚨", LINECROSS: "〰️", INTRUSION: "🚷", REGION_ENTER: "➡️", REGION_EXIT: "⬅️", MOTION: "👣", OTHER: "📹" };
const ZONA = "America/Montevideo";
const hora = (d: Date) => d.toLocaleTimeString("es-UY", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const dia = (d: Date) => d.toLocaleDateString("es-UY", { timeZone: ZONA, day: "2-digit", month: "2-digit" });
const inicioDeHoy = () => { const a = new Date(Date.now() - 3 * 3_600_000); return new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()) + 3 * 3_600_000); };

export async function modoBot(): Promise<"intrusion" | "lpr"> {
    const v = ((await leerAjuste("CHATBOT_MODO").catch(() => null))?.value || "").toLowerCase();
    return v === "lpr" ? "lpr" : "intrusion";
}

type Det = { id: string; deviceId: string | null; type: string; label: string | null; snapshotPath: string | null; details: string | null; timestamp: Date; acknowledged: boolean };
const CAMPOS = { id: true, deviceId: true, type: true, label: true, snapshotPath: true, details: true, timestamp: true, acknowledged: true } as const;

async function nombres(ids: (string | null)[]): Promise<Map<string, { name: string; tipo: string }>> {
    const u = [...new Set(ids.filter(Boolean) as string[])];
    const ds = u.length ? await prisma.device.findMany({ where: { id: { in: u } }, select: { id: true, name: true, deviceType: true } }).catch(() => []) : [];
    return new Map(ds.map((d: any) => [d.id, { name: d.name, tipo: String(d.deviceType || "") }]));
}
const detalle = (d: Det): any => { try { return d.details ? JSON.parse(d.details) : {}; } catch { return {}; } };
function camaraDe(d: Det, n: Map<string, { name: string; tipo: string }>): string {
    const dev = d.deviceId ? n.get(d.deviceId) : null; const j = detalle(d);
    if (dev && dev.tipo !== "NVR") return dev.name;
    return j.canal ? `${dev?.name || j.nvr || "Grabador"} · canal ${j.canal}` : dev?.name || "Cámara";
}
function leyenda(d: Det, n: Map<string, { name: string; tipo: string }>): string {
    const j = detalle(d);
    return [`${ICONO[d.type] || "📹"} *${NOMBRE[d.type] || "Evento"}*`, `📍 ${camaraDe(d, n)}`, `🕒 ${dia(d.timestamp)} ${hora(d.timestamp)}`,
        j.regla ? `📐 Regla: ${j.regla}` : "", d.label ? `🔎 ${d.label}` : "", d.acknowledged ? "✅ Atendido" : "⏳ Sin atender"].filter(Boolean).join("\n");
}

/** La última lista que se le mostró a ese chat, para que «foto 2» y «clip 2» sepan de cuál se habla. */
async function guardarLista(chat: string, ids: string[]) {
    await prisma.whatsAppSession.upsert({ where: { phoneNumber: chat }, update: { step: "INTRUSION_LISTA", data: JSON.stringify(ids) }, create: { phoneNumber: chat, step: "INTRUSION_LISTA", data: JSON.stringify(ids) } }).catch(() => { });
}
async function eventoN(chat: string, n: number): Promise<Det | null> {
    let ids: string[] = [];
    try { const s = await prisma.whatsAppSession.findUnique({ where: { phoneNumber: chat } }); if (s?.step === "INTRUSION_LISTA") ids = JSON.parse(s.data || "[]"); } catch { }
    // Sin lista (o más vieja que el pedido), el número se cuenta desde el evento más reciente.
    if (ids[n - 1]) return (await prisma.detection.findUnique({ where: { id: ids[n - 1] }, select: CAMPOS })) as Det | null;
    const r = await prisma.detection.findMany({ orderBy: { timestamp: "desc" }, skip: n - 1, take: 1, select: CAMPOS });
    return (r[0] as Det) || null;
}

const AYUDA = (grupo: boolean) => [
    "🛡️ *OmniAccess · Intrusión*", "",
    "• *eventos* — los últimos eventos (o *eventos 10*)",
    "• *foto 2* — la foto del evento 2 de la lista",
    "• *clip 2* — el video del evento 2",
    "• *pendientes* — lo que está sin atender",
    "• *hoy* — resumen del día por cámara",
    "", "Sin número, *foto* y *clip* traen el evento más reciente.",
    grupo ? "" : "Escribí *ayuda* para ver esto de nuevo.",
].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim();

async function listar(chat: string, donde: any, titulo: string, cuantos: number): Promise<string> {
    const evs = (await prisma.detection.findMany({ where: donde, orderBy: { timestamp: "desc" }, take: cuantos, select: CAMPOS })) as Det[];
    if (!evs.length) return `${titulo}\n\nNo hay eventos.`;
    const n = await nombres(evs.map((e) => e.deviceId));
    await guardarLista(chat, evs.map((e) => e.id));
    const hoy = dia(new Date());
    const filas = evs.map((e, i) => `*${i + 1}.* ${dia(e.timestamp) === hoy ? "" : dia(e.timestamp) + " "}${hora(e.timestamp)} · ${ICONO[e.type] || "📹"} ${NOMBRE[e.type] || "Evento"} · ${camaraDe(e, n)}${e.acknowledged ? "" : " ⏳"}`);
    return `${titulo}\n\n${filas.join("\n")}\n\nPedí *foto N* o *clip N*.`;
}

async function mandarFoto(chat: string, d: Det) {
    const n = await nombres([d.deviceId]);
    const bytes = await bytesDeImagen(d.snapshotPath);
    if (!bytes) { await sendWahaText(chat, `${leyenda(d, n)}\n\n_Ese evento no tiene foto guardada. Probá con *clip*._`); return; }
    const r = await sendWahaImage(chat, { base64: bytes.toString("base64") }, leyenda(d, n));
    if (!r.success) await sendWahaText(chat, `${leyenda(d, n)}\n\n_No se pudo mandar la foto: ${r.error}_`);
}

async function mandarClip(chat: string, d: Det) {
    const n = await nombres([d.deviceId]);
    try {
        const dev = d.deviceId ? n.get(d.deviceId) : null; const j = detalle(d);
        if (!d.deviceId) { await sendWahaText(chat, "Ese evento no quedó asociado a una cámara: no hay de dónde cortar el video."); return; }
        // Un canal sin cámara dada de alta queda a nombre del grabador: se corta por grabador y canal.
        const porCanal = dev?.tipo === "NVR" && Number(j.canal) > 0 ? { nvrId: d.deviceId, ch: Number(j.canal) } : {};
        const clip = await clipDeInstante({ deviceId: d.deviceId, instante: d.timestamp.getTime(), para: "envio", ...porCanal });
        if (!clip.ok) { await sendWahaText(chat, `No pude traer el video de ese evento: ${clip.motivo}.`); return; }
        const r = await enviarVideoWaha({ telefono: chat, urlRelativa: clip.url, base64: async () => { try { return fs.readFileSync(clip.archivo).toString("base64"); } catch { return null; } }, leyenda: leyenda(d, n) });
        if (!r.ok) await sendWahaText(chat, `El clip se armó pero WhatsApp no lo aceptó: ${r.error}`);
    } catch (e: any) {
        await sendWahaText(chat, `No pude traer el video de ese evento: ${e?.message || "error"}.`).catch(() => { });
    }
}

/**
 * Atiende un mensaje. Devuelve qué hizo, para el historial del webhook; null = no era para el bot
 * (en un grupo no se contesta a lo que no es un comando: ahí la gente también conversa).
 */
export async function atenderIntrusion(chat: string, texto: string): Promise<string | null> {
    const grupo = chat.endsWith("@g.us");
    const t = texto.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[¿?¡!.]+/g, " ").replace(/\s+/g, " ").trim();
    const num = (def: number, max: number) => { const m = /\b(\d{1,3})\b/.exec(t); return Math.min(max, Math.max(1, m ? parseInt(m[1], 10) : def)); };

    if (/^(menu|ayuda|help|hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches|comandos)\b/.test(t)) { await sendWahaText(chat, AYUDA(grupo)); return "ayuda"; }

    if (/^(eventos?|ultimos?( eventos?)?|ultimo evento|lista|intrusiones|alarmas)\b/.test(t)) {
        await sendWahaText(chat, await listar(chat, {}, "🛡️ *Últimos eventos*", num(5, 15))); return "eventos";
    }
    if (/^(pendientes?|sin atender|abiertos?)\b/.test(t)) {
        const total = await prisma.detection.count({ where: { acknowledged: false } });
        await sendWahaText(chat, await listar(chat, { acknowledged: false }, `⏳ *Sin atender: ${total}*`, num(8, 15))); return "pendientes";
    }
    if (/^(hoy|resumen|estado|reporte)\b/.test(t)) {
        const desde = inicioDeHoy();
        const evs = await prisma.detection.findMany({ where: { timestamp: { gte: desde } }, select: { deviceId: true, type: true, acknowledged: true, details: true, id: true, label: true, snapshotPath: true, timestamp: true }, orderBy: { timestamp: "desc" }, take: 5000 }) as Det[];
        if (!evs.length) { await sendWahaText(chat, "📊 *Hoy*\n\nSin eventos de intrusión en lo que va del día."); return "hoy"; }
        const n = await nombres(evs.map((e) => e.deviceId));
        const porCam = new Map<string, number>(); const porTipo = new Map<string, number>();
        for (const e of evs) { const c = camaraDe(e, n); porCam.set(c, (porCam.get(c) || 0) + 1); porTipo.set(e.type, (porTipo.get(e.type) || 0) + 1); }
        const orden = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
        const sin = evs.filter((e) => !e.acknowledged).length;
        await sendWahaText(chat, [`📊 *Hoy · ${evs.length} evento${evs.length === 1 ? "" : "s"}*`, `⏳ Sin atender: ${sin}`, `🕒 Último: ${hora(evs[0].timestamp)} · ${camaraDe(evs[0], n)}`, "",
            "*Por tipo*", ...orden(porTipo).map(([k, v]) => `${ICONO[k] || "📹"} ${NOMBRE[k] || k}: ${v}`), "", "*Por cámara*", ...orden(porCam).slice(0, 12).map(([k, v]) => `• ${k}: ${v}`)].join("\n"));
        return "hoy";
    }
    const pide = /^(foto|imagen|captura|evento|clip|video|grabacion)\b/.exec(t);
    if (pide) {
        const d = await eventoN(chat, num(1, 200));
        if (!d) { await sendWahaText(chat, "No encontré ese evento. Escribí *eventos* para ver la lista."); return "sin evento"; }
        if (/^(clip|video|grabacion)$/.test(pide[1])) {
            await sendWahaText(chat, "🎬 Preparando el clip… puede tardar hasta un minuto.");
            // El corte tarda más de lo que espera quien avisó del mensaje: se sigue por detrás.
            void mandarClip(chat, d);
            return "clip pedido";
        }
        await mandarFoto(chat, d); return "foto";
    }
    if (grupo) return null;
    await sendWahaText(chat, `No entendí ese mensaje.\n\n${AYUDA(false)}`);
    return "ayuda (no reconocido)";
}
