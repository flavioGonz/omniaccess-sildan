import fs from "fs";
import { prisma } from "@/lib/prisma";
import { sendWahaText, sendWahaImage, enviarVideoWaha } from "@/lib/whatsapp";
import { bytesDeImagen } from "@/lib/imagen-bytes";
import { clipDeInstante } from "@/lib/clip-instante";
import { leerAjuste, guardarAjuste } from "@/lib/ajustes-db";
import { gestionarAlarma } from "@/lib/alarmas";
import { estadoArmado, armarAMano } from "@/lib/armado";
import { disuadir } from "@/lib/disuasion";
import { CLAVES_PERMISOS, PERMISOS_OPERADOR, VERSION_PERMISOS, normalizarPermisos, permisoPorClave, tieneAlguno } from "@/lib/permisos";
import { getWhatsAppConfig } from "@/lib/whatsapp";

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

/*
 * EPISODIOS, no detecciones sueltas (1/12, Mauricio: «le pido clip 1, clip 2… y siempre entrega el
 * mismo»). Una persona que cruza dispara la misma cámara varias veces en segundos: eran renglones
 * distintos de la lista, pero el video de cada uno era el mismo tramo. Las detecciones seguidas de
 * una cámara (menos de CORTE_S entre una y otra) son UN episodio: un renglón, una foto, un clip que
 * lo cubre de punta a punta.
 */
const CORTE_S = 90;
const HORAS_ATRAS = 72;
type Episodio = { clave: string; dets: Det[]; desde: Date; hasta: Date; camara: string; deviceId: string | null; sinAtender: number };

async function episodios(donde: any = {}): Promise<{ eps: Episodio[]; n: Map<string, { name: string; tipo: string }> }> {
    // Lo que pasó con el sitio desarmado no es un evento a atender: se deja afuera salvo que se pida.
    const sinDesarmado = donde && donde.__conDesarmado ? {} : { NOT: { ackKind: "desarmado" } };
    if (donde && donde.__conDesarmado) { donde = { ...donde }; delete donde.__conDesarmado; }
    const dets = (await prisma.detection.findMany({ where: { timestamp: { gte: new Date(Date.now() - HORAS_ATRAS * 3_600_000) }, ...sinDesarmado, ...donde }, orderBy: { timestamp: "desc" }, take: 1500, select: CAMPOS })) as Det[];
    const n = await nombres(dets.map((d) => d.deviceId));
    const eps: Episodio[] = []; const abierto = new Map<string, Episodio>();
    for (const d of dets) {                                   // del más nuevo al más viejo
        const camara = camaraDe(d, n); const k = `${d.deviceId || ""}|${camara}`;
        const e = abierto.get(k);
        if (e && e.desde.getTime() - d.timestamp.getTime() <= CORTE_S * 1000) { e.dets.push(d); e.desde = d.timestamp; if (!d.acknowledged) e.sinAtender++; continue; }
        const nuevo: Episodio = { clave: d.id, dets: [d], desde: d.timestamp, hasta: d.timestamp, camara, deviceId: d.deviceId, sinAtender: d.acknowledged ? 0 : 1 };
        abierto.set(k, nuevo); eps.push(nuevo);
    }
    return { eps, n };
}
const tiposDe = (e: Episodio) => [...new Set(e.dets.map((d) => d.type))];
const clasesDe = (e: Episodio) => [...new Set(e.dets.map((d) => (d.label || "").trim()).filter(Boolean))].slice(0, 3);
const duracion = (e: Episodio) => Math.round((e.hasta.getTime() - e.desde.getTime()) / 1000);
function renglon(e: Episodio, i: number): string {
    const hoy = dia(new Date()); const t = tiposDe(e);
    const cuanto = e.dets.length > 1 ? ` · ×${e.dets.length}${duracion(e) >= 5 ? ` en ${duracion(e) < 90 ? duracion(e) + " s" : Math.round(duracion(e) / 60) + " min"}` : ""}` : "";
    return `*${i + 1}.* ${dia(e.desde) === hoy ? "" : dia(e.desde) + " "}${hora(e.desde)} · ${ICONO[t[0]] || "📹"} ${t.map((x) => NOMBRE[x] || "Evento").join(" + ")} · ${e.camara}${clasesDe(e).length ? ` · ${clasesDe(e).join(", ")}` : ""}${cuanto}${e.sinAtender ? " ⏳" : ""}`;
}
function leyendaEp(e: Episodio): string {
    const t = tiposDe(e); const reglas = [...new Set(e.dets.map((d) => detalle(d).regla).filter(Boolean))].slice(0, 3);
    return [`${ICONO[t[0]] || "📹"} *${t.map((x) => NOMBRE[x] || "Evento").join(" + ")}*`, `📍 ${e.camara}`,
        `🕒 ${dia(e.desde)} ${hora(e.desde)}${duracion(e) >= 5 ? ` → ${hora(e.hasta)}` : ""}`,
        e.dets.length > 1 ? `🔁 ${e.dets.length} detecciones` : "", reglas.length ? `📐 ${reglas.join(", ")}` : "", clasesDe(e).length ? `🔎 ${clasesDe(e).join(", ")}` : "",
        e.sinAtender ? "⏳ Sin atender" : "✅ Atendido"].filter(Boolean).join("\n");
}

/** La última lista que se le mostró a ese chat, para que «foto 2» y «clip 2» sepan de cuál se habla. */
async function guardarLista(chat: string, eps: Episodio[]) {
    const data = JSON.stringify({ t: Date.now(), claves: eps.map((e) => e.clave) });
    await prisma.whatsAppSession.upsert({ where: { phoneNumber: chat }, update: { step: "INTRUSION_LISTA", data }, create: { phoneNumber: chat, step: "INTRUSION_LISTA", data } }).catch(() => { });
}
async function listaDe(chat: string): Promise<string[]> {
    try {
        const s = await prisma.whatsAppSession.findUnique({ where: { phoneNumber: chat } });
        const j = s?.step === "INTRUSION_LISTA" ? JSON.parse(s.data || "{}") : null;
        // Una lista de hace horas ya no es «la que tengo adelante»: se cuenta desde lo más reciente.
        return j && Array.isArray(j.claves) && Date.now() - Number(j.t || 0) < 3 * 3_600_000 ? j.claves : [];
    } catch { return []; }
}

const sinTildes = (x: string) => x.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/**
 * De qué episodios habla el pedido: por número («clip 2», «clip 1 y 3»), por hora («foto 18:07»)
 * o por cámara («clip salida», «eventos portón»). Sin nada, el más reciente.
 */
async function elegir(chat: string, resto: string): Promise<{ eps: Episodio[]; todos: Episodio[] }> {
    const { eps: todos } = await episodios();
    const horaPedida = /\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b/.exec(resto);
    const numeros = [...resto.replace(/\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b/g, " ").matchAll(/\b(\d{1,2})\b/g)].map((m) => parseInt(m[1], 10)).filter((x) => x >= 1 && x <= 50);
    const palabras = sinTildes(resto).replace(/[\d:.]+/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !/^(del|las|los|una|uno|para|por|con|que|evento|eventos|ultimo|ultima|ultimos|camara|canal|video|foto|clip|hoy|ayer)$/.test(w));
    let base = todos;
    if (palabras.length) { const f = todos.filter((e) => palabras.every((w) => sinTildes(e.camara).includes(w))); if (f.length) base = f; else return { eps: [], todos }; }
    if (horaPedida) {
        const objetivo = parseInt(horaPedida[1], 10) * 60 + parseInt(horaPedida[2], 10);
        const min = (d: Date) => { const [h, m] = d.toLocaleTimeString("es-UY", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number); return h * 60 + m; };
        // El más cercano a esa hora, entre los que la tocan con dos minutos de margen (el más nuevo primero).
        const cerca = base.filter((e) => min(e.desde) - 2 <= objetivo && objetivo <= min(e.hasta) + 2);
        return { eps: cerca.slice(0, 1), todos };
    }
    if (numeros.length) {
        // Con una búsqueda por cámara el número cuenta dentro de lo filtrado; si no, es el de la lista mostrada.
        const claves = palabras.length ? [] : await listaDe(chat);
        const porClave = new Map(todos.map((e) => [e.clave, e]));
        const eps = [...new Set(numeros)].slice(0, 3).map((x) => (claves.length ? porClave.get(claves[x - 1]) : base[x - 1])).filter(Boolean) as Episodio[];
        return { eps, todos };
    }
    return { eps: base.slice(0, 1), todos };
}

const AYUDA = (grupo: boolean) => [
    "🛡️ *OmniAccess · Intrusión*", "",
    "• *eventos* — los últimos (o *eventos 10*, *eventos portón*)",
    "• *foto 2* — la foto del evento 2 de la lista",
    "• *clip 2* — el video del evento 2 (*clip 1 y 3* manda los dos)",
    "• *clip 18:07* o *clip portón* — por hora o por cámara",
    "• *disuadir* — hace sonar el altavoz de esa cámara (respondiendo a un aviso, o *disuadir 2*)",
    "• *armar* / *desarmar* / *estado* — el sitio; desarmado guarda pero no avisa",
    "• *pendientes* — lo que está sin atender",
    "• *falsa* / *real* / *atendido* — cierra lo último sin atender; o respondé a un aviso, o *falsa 2*, *real 18:07*",
    "• *hoy* — resumen del día",
    "", "Sin más datos, *foto* y *clip* traen lo más reciente.",
    grupo ? "En el grupo, arrobame para que te conteste." : "",
].filter(Boolean).join("\n").replace("Intrusión*\n•", "Intrusión*\n\n•").replace("día\nSin", "día\n\nSin");

async function listar(chat: string, donde: any, titulo: string, cuantos: number, resto = ""): Promise<string> {
    let { eps } = await episodios(donde);
    const palabras = sinTildes(resto).replace(/[\d:.]+/g, " ").split(/\s+/).filter((w) => w.length >= 3);
    if (palabras.length) eps = eps.filter((e) => palabras.every((w) => sinTildes(e.camara).includes(w)));
    eps = eps.slice(0, cuantos);
    if (!eps.length) return `${titulo}\n\nNo hay eventos${palabras.length ? " de esa cámara" : ""}.`;
    await guardarLista(chat, eps);
    return `${titulo}\n\n${eps.map(renglon).join("\n")}\n\nPedí *foto N* o *clip N*.`;
}

async function mandarFoto(chat: string, e: Episodio) {
    // La primera detección con foto: es la del momento en que empezó.
    const conFoto = [...e.dets].reverse().find((d) => d.snapshotPath) || null;
    const bytes = conFoto ? await bytesDeImagen(conFoto.snapshotPath) : null;
    if (!bytes) { await sendWahaText(chat, `${leyendaEp(e)}\n\n_Ese evento no tiene foto guardada. Probá con *clip*._`); return; }
    const r = await sendWahaImage(chat, { base64: bytes.toString("base64") }, leyendaEp(e));
    if (!r.success) await sendWahaText(chat, `${leyendaEp(e)}\n\n_No se pudo mandar la foto: ${r.error}_`);
}

/** Los clips salen de a uno: cortar varios a la vez del mismo grabador los hace más lentos a todos. */
let cola: Promise<void> = Promise.resolve();
function mandarClip(chat: string, e: Episodio, n: Map<string, { name: string; tipo: string }>) {
    cola = cola.then(async () => {
        try {
            const primero = e.dets[e.dets.length - 1];
            if (!e.deviceId) { await sendWahaText(chat, "Ese evento no quedó asociado a una cámara: no hay de dónde cortar el video."); return; }
            const dev = n.get(e.deviceId); const j = detalle(primero);
            // Un canal sin cámara dada de alta queda a nombre del grabador: se corta por grabador y canal.
            const porCanal = dev?.tipo === "NVR" && Number(j.canal) > 0 ? { nvrId: e.deviceId, ch: Number(j.canal) } : {};
            // El clip cubre el episodio entero: desde un poco antes de la primera detección hasta un poco después de la última.
            const clip = await clipDeInstante({ deviceId: e.deviceId, instante: e.desde.getTime(), antes: 5, despues: Math.min(55, duracion(e) + 8), para: "envio", ...porCanal });
            if (!clip.ok) { await sendWahaText(chat, `No pude traer el video de ${e.camara} (${hora(e.desde)}): ${clip.motivo}.`); return; }
            const r = await enviarVideoWaha({ telefono: chat, urlRelativa: clip.url, base64: async () => { try { return fs.readFileSync(clip.archivo).toString("base64"); } catch { return null; } }, leyenda: leyendaEp(e) });
            if (!r.ok) await sendWahaText(chat, `El clip de ${e.camara} se armó pero WhatsApp no lo aceptó: ${r.error}`);
        } catch (err: any) {
            await sendWahaText(chat, `No pude traer el video de ${e.camara}: ${err?.message || "error"}.`).catch(() => { });
        }
    });
}

/*
 * En un grupo sólo se contesta si lo ARROBAN (1/12, Mauricio). El teléfono vinculado tiene dos
 * identidades en WhatsApp: su número y un «lid» que es el que hoy viaja en las menciones de los
 * grupos. El número lo dice la sesión; el lid se aprende una vez, del identificador de un mensaje
 * que el propio bot mandó a un grupo, y se guarda en el ajuste CHATBOT_IDS_PROPIOS.
 */
let propiosEnMemoria: { ids: string[]; t: number } | null = null;
async function idsPropios(grupo: string): Promise<string[]> {
    if (propiosEnMemoria && Date.now() - propiosEnMemoria.t < 600_000) return propiosEnMemoria.ids;
    const ids = new Set<string>(String((await leerAjuste("CHATBOT_IDS_PROPIOS").catch(() => null))?.value || "").split(",").map((x) => x.replace(/\D/g, "")).filter((x) => x.length >= 7));
    try {
        const cfg = await getWhatsAppConfig(); const h = { "X-Api-Key": cfg.apiKey }; const base = `${cfg.url}/api/sessions/${encodeURIComponent(cfg.session)}`;
        const antes = ids.size;
        const s: any = await fetch(base, { headers: h, signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const tel = String(s?.phone || s?.data?.phone || "").replace(/\D/g, ""); if (tel.length >= 7) ids.add(tel);
        if (ids.size < 2) {
            const r = await fetch(`${base}/messages?chatId=${encodeURIComponent(grupo)}&limit=20`, { headers: h, signal: AbortSignal.timeout(20000) }).catch(() => null);
            const t = r && r.ok ? await r.text() : "";
            const m = /"waMessageId":"true_[^"]*?_(\d{7,})@lid"/.exec(t); if (m) ids.add(m[1]);
        }
        if (ids.size !== antes) await guardarAjuste("CHATBOT_IDS_PROPIOS", [...ids].join(",")).catch(() => { });
    } catch { }
    propiosEnMemoria = { ids: [...ids], t: ids.size >= 2 ? Date.now() : Date.now() - 540_000 };
    return propiosEnMemoria.ids;
}
export async function loArroban(grupo: string, texto: string, mencionados: unknown): Promise<boolean> {
    const propios = await idsPropios(grupo);
    const dichos = [...(Array.isArray(mencionados) ? mencionados.map((m) => String(typeof m === "string" ? m : (m as any)?._serialized || (m as any)?.id || "")) : []), ...[...texto.matchAll(/@(\d{7,})/g)].map((m) => m[1])]
        .map((x) => x.split("@")[0].replace(/\D/g, "")).filter(Boolean);
    return dichos.some((d) => propios.some((p) => p === d || (p.length >= 8 && d.length >= 8 && p.slice(-8) === d.slice(-8))));
}

/**
 * Atiende un mensaje. Devuelve qué hizo, para el historial del webhook; null = no era para el bot.
 * En un grupo, quien llama ya comprobó que lo arrobaron.
 */
/*
 * QUIÉN escribe, y qué le deja hacer su rol (2/12, Mauricio: «tenemos usuarios con roles y permisos;
 * todas las integraciones deben contemplar esto»). Consultar (eventos, foto, clip, estado) lo puede
 * cualquiera del chat autorizado. Lo que CAMBIA algo —cerrar un evento, armar o desarmar— lo hace
 * un usuario del panel, con el mismo permiso que le pediría la pantalla.
 *
 * En los grupos WhatsApp ya no manda el número de quien escribe sino un «lid»; la pasarela sabe a
 * qué teléfono corresponde. Con el teléfono se busca al usuario del panel que lo tiene cargado.
 */
const telPorLid = new Map<string, { tel: string; t: number }>();
async function telefonoDe(autor: string): Promise<string> {
    if (!autor) return "";
    if (!autor.endsWith("@lid")) return autor.split("@")[0].replace(/\D/g, "");
    const c = telPorLid.get(autor); if (c && Date.now() - c.t < 6 * 3_600_000) return c.tel;
    let tel = "";
    try {
        const cfg = await getWhatsAppConfig();
        const r = await fetch(`${cfg.url}/api/sessions/${encodeURIComponent(cfg.session)}/contacts/${encodeURIComponent(autor)}/phone`, { headers: { "X-Api-Key": cfg.apiKey }, signal: AbortSignal.timeout(6000) });
        if (r.ok) tel = String(((await r.json()) as any)?.phone || "").replace(/\D/g, "");
    } catch { }
    if (tel) telPorLid.set(autor, { tel, t: Date.now() });
    return tel;
}
type Quien = { rotulo: string; permisos: string[]; conocido: boolean };
/**
 * Grupos de WhatsApp cuyos integrantes OPERAN (3/12, Mauricio: «el grupo al que ya pertenece debés
 * agregarlo a los permitidos»). Ajuste WHATSAPP_GRUPOS_OPERADORES: la lista de grupos. Quien escribe
 * desde uno de esos grupos puede atender, armar/desarmar y disuadir aunque su número no esté en
 * ningún usuario; lo que haga queda anotado con su nombre de WhatsApp. No da nada de configuración.
 */
const PERMISOS_DE_GRUPO = ["intrusion.atender", "alarmas.atender", "intrusion.armar", "intrusion.disuadir"];
async function grupoOpera(chat: string): Promise<boolean> {
    if (!chat || !chat.endsWith("@g.us")) return false;
    try { const l = JSON.parse((await leerAjuste("WHATSAPP_GRUPOS_OPERADORES").catch(() => null))?.value || "[]"); return Array.isArray(l) && l.includes(chat); } catch { return false; }
}
async function quienEs(autor: string, nombreWa: string, chat = ""): Promise<Quien> {
    const d = await telefonoDe(autor);
    let nombre = ""; let permisos: string[] = [];
    if (d.length >= 8) {
        // Sólo cuentas con acceso al panel: un residente con ese teléfono no opera el centro de eventos.
        const us = await prisma.user.findMany({ where: { phone: { not: null }, OR: [{ role: "ADMIN" }, { role: "OPERATOR" }, { appRoleId: { not: null } }] }, select: { name: true, role: true, phone: true, appRole: { select: { permisos: true } } } }).catch(() => []);
        const u = us.find((x: any) => String(x.phone || "").replace(/\D/g, "").slice(-8) === d.slice(-8));
        if (u) {
            nombre = u.name || "";
            const version = (await leerAjuste("PERMISOS_VERSION").catch(() => null))?.value;
            permisos = (u as any).appRole ? normalizarPermisos((u as any).appRole.permisos, { deAntes: version !== String(VERSION_PERMISOS) }) : u.role === "ADMIN" ? CLAVES_PERMISOS : PERMISOS_OPERADOR;
        }
    }
    // Sin usuario del panel con ese número: valen los permisos del grupo, si el grupo opera.
    if (!nombre && (await grupoOpera(chat))) permisos = PERMISOS_DE_GRUPO;
    return { rotulo: `WhatsApp · ${(nombre || nombreWa || (d ? "+" + d : "alguien del grupo")).slice(0, 60)}`, permisos, conocido: !!nombre };
}
const sinPermiso = (q: Quien, clave: string) => q.conocido
    ? `🔒 Tu rol en el panel no incluye «${permisoPorClave(clave)?.rotulo || clave}».`
    : `🔒 Eso lo hace un usuario del panel con el permiso «${permisoPorClave(clave)?.rotulo || clave}». Tu número de WhatsApp no figura en ningún usuario: cargalo en tu ficha de usuario y probá de nuevo.`;

/** El episodio del que habla un mensaje citado (un aviso o una respuesta del bot): por cámara y hora. */
function episodioCitado(citado: string, todos: Episodio[]): Episodio | null {
    const c = sinTildes(citado); const h = /\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/.exec(citado);
    if (!h) return null;
    const objetivo = parseInt(h[1], 10) * 3600 + parseInt(h[2], 10) * 60 + parseInt(h[3] || "0", 10);
    const seg = (d: Date) => { const [a, b, s] = d.toLocaleTimeString("es-UY", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).split(":").map(Number); return a * 3600 + b * 60 + s; };
    const margen = h[3] ? 20 : 90;
    const enHora = todos.filter((e) => seg(e.desde) - margen <= objetivo && objetivo <= seg(e.hasta) + margen);
    return enHora.find((e) => c.includes(sinTildes(e.camara))) || (enHora.length === 1 ? enHora[0] : null);
}

export type Contexto = { autor?: string; nombre?: string; citado?: string };

export async function atenderIntrusion(chat: string, texto: string, ctx: Contexto = {}): Promise<string | null> {
    const grupo = chat.endsWith("@g.us");
    const t = sinTildes(texto).replace(/@\d{5,}/g, " ").replace(/[¿?¡!,;]+/g, " ").replace(/\s+/g, " ").trim();
    const cantidad = (def: number, max: number) => { const m = /\b(\d{1,2})\b/.exec(t); return Math.min(max, Math.max(1, m ? parseInt(m[1], 10) : def)); };

    if (!t || /^(menu|ayuda|help|hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches|comandos)\b/.test(t)) { await sendWahaText(chat, AYUDA(grupo)); return "ayuda"; }

    // Armar y desarmar el sitio desde el grupo, como una central: vale hasta el próximo cambio del horario.
    const arma = /^(armar|armado|activar|desarmar|desarmado|desactivar|estado( del sitio)?|como esta)\b/.exec(t);
    if (arma) {
        const cuandoCambia = (ms: number | null) => (ms ? ` hasta ${new Date(ms).toLocaleString("es-UY", { timeZone: ZONA, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}` : "");
        if (/^(estado|como)/.test(arma[1])) {
            const e = await estadoArmado();
            const pend = await prisma.detection.count({ where: { acknowledged: false } });
            await sendWahaText(chat, `${e.armado ? "🛡️ *Armado*" : "🟡 *Desarmado*"} · ${e.motivo}${cuandoCambia(e.hasta)}\n⏳ Sin atender: ${pend} detecciones`);
            return "estado";
        }
        const quiere = /^(armar|armado|activar)/.test(arma[1]) ? "armado" : "desarmado";
        const q = await quienEs(ctx.autor || "", ctx.nombre || "", chat);
        if (!tieneAlguno(q.permisos, "intrusion.armar")) { await sendWahaText(chat, sinPermiso(q, "intrusion.armar")); return `sitio ${quiere}: sin permiso`; }
        const por = q.rotulo;
        const r = await armarAMano(quiere, por);
        await sendWahaText(chat, `${r.estado.armado ? "🛡️ *Sitio armado*" : "🟡 *Sitio desarmado*"}${cuandoCambia(r.estado.hasta)}\n${r.estado.armado ? "Los eventos vuelven a avisar." : "Los eventos se guardan pero no avisan."}\n👤 ${por.replace("WhatsApp · ", "")}`);
        return `sitio ${quiere}`;
    }

    const lista = /^(eventos?|ultimos?( eventos?)?|ultimo evento|lista|intrusiones|alarmas|que paso|novedades)\b(.*)$/.exec(t);
    if (lista) { await sendWahaText(chat, await listar(chat, {}, "🛡️ *Últimos eventos*", cantidad(6, 15), lista[lista.length - 1])); return "eventos"; }

    if (/^(pendientes?|sin atender|abiertos?)\b/.test(t)) {
        const total = await prisma.detection.count({ where: { acknowledged: false } });
        await sendWahaText(chat, await listar(chat, { acknowledged: false }, `⏳ *Sin atender: ${total} detecciones*`, cantidad(8, 15))); return "pendientes";
    }
    if (/^(hoy|resumen|estado|reporte)\b/.test(t)) {
        const { eps } = await episodios({ timestamp: { gte: inicioDeHoy() } });
        if (!eps.length) { await sendWahaText(chat, "📊 *Hoy*\n\nSin eventos de intrusión en lo que va del día."); return "hoy"; }
        const porCam = new Map<string, number>(); const porTipo = new Map<string, number>(); let dets = 0, sin = 0;
        for (const e of eps) { porCam.set(e.camara, (porCam.get(e.camara) || 0) + 1); for (const x of tiposDe(e)) porTipo.set(x, (porTipo.get(x) || 0) + 1); dets += e.dets.length; if (e.sinAtender) sin++; }
        const orden = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
        await sendWahaText(chat, [`📊 *Hoy · ${eps.length} evento${eps.length === 1 ? "" : "s"}* (${dets} detecciones)`, `⏳ Sin atender: ${sin}`, `🕒 Último: ${hora(eps[0].hasta)} · ${eps[0].camara}`, "",
            "*Por tipo*", ...orden(porTipo).map(([k, v]) => `${ICONO[k] || "📹"} ${NOMBRE[k] || k}: ${v}`), "", "*Por cámara*", ...orden(porCam).slice(0, 12).map(([k, v]) => `• ${k}: ${v}`)].join("\n"));
        return "hoy";
    }
    /*
     * Atender desde WhatsApp (1/12): «falsa», «real» o «atendido», sobre el aviso que se cita, un
     * número de la lista, una hora o una cámara; sin nada, lo último sin atender. Cierra TODAS las
     * detecciones del episodio y queda en la bitácora con quién lo dijo, igual que desde el panel.
     */
    const cierra = /^(falsas?( alarmas?)?|es falsa|era falsa|real(es)?|es real|confirmad[oa]|atendid[oa]s?|atender|visto|ok)\b(.*)$/.exec(t);
    if (cierra) {
        const q = await quienEs(ctx.autor || "", ctx.nombre || "", chat);
        if (!tieneAlguno(q.permisos, ["intrusion.atender", "alarmas.atender"])) { await sendWahaText(chat, sinPermiso(q, "intrusion.atender")); return "cierre: sin permiso"; }
        const resultado: "real" | "falsa" | null = /^(falsa|es falsa|era falsa)/.test(cierra[1]) ? "falsa" : /^(real|es real|confirmad)/.test(cierra[1]) ? "real" : null;
        const resto = (cierra[cierra.length - 1] || "").trim();
        // Lo que sigue a dos puntos o a «nota» es el comentario del operador, no un filtro.
        const corte = /(?:^|\s)(?:nota|porque|:)\s*(.+)$/.exec(resto);
        const nota = corte ? corte[1].trim().slice(0, 300) : null;
        const filtro = corte ? resto.slice(0, corte.index) : resto;
        const { eps: todos } = await episodios();
        let eps: Episodio[] = [];
        const citado = ctx.citado ? episodioCitado(ctx.citado, todos) : null;
        if (citado) eps = [citado];
        else if (filtro.trim()) eps = (await elegir(chat, filtro)).eps;
        else eps = todos.filter((e) => e.sinAtender).slice(0, 1);
        if (!eps.length) { await sendWahaText(chat, ctx.citado || filtro.trim() ? "No encontré ese evento. Escribí *pendientes* para ver la lista." : "No hay nada sin atender. 👌"); return "cierre: sin evento"; }
        const por = q.rotulo;
        const hechos: string[] = [];
        for (const e of eps) {
            // Si ya estaba atendido, corregirlo también vale («era falsa» después de confirmarla).
            const cuales = e.sinAtender ? e.dets.filter((d) => !d.acknowledged) : e.dets;
            let n = 0;
            for (const d of cuales) if (await gestionarAlarma(`d:${d.id}`, { atender: true, resultado, nota: n === 0 ? nota : null }, por).catch(() => false)) n++;
            if (n) hechos.push(`${e.camara} · ${hora(e.desde)}${n > 1 ? ` (${n} detecciones)` : ""}`);
        }
        if (!hechos.length) { await sendWahaText(chat, "No pude cerrar ese evento (una alarma de central se trata desde su ficha)."); return "cierre: no se pudo"; }
        const que = resultado === "falsa" ? "❎ *Falsa alarma*" : resultado === "real" ? "🚨 *Confirmada real*" : "✅ *Atendido*";
        await sendWahaText(chat, `${que}\n${hechos.map((h) => `📍 ${h}`).join("\n")}${nota ? `\n📝 ${nota}` : ""}\n👤 ${por.replace("WhatsApp · ", "")}`);
        return `cierre ${resultado || "atendido"} (${hechos.length})`;
    }

    // Disuadir: hacer sonar el mensaje de siempre por el altavoz que cubre la cámara del evento.
    const disuade = /^(disuadir|disuasion|altavoz|sirena|sonar|hablar)\b(.*)$/.exec(t);
    if (disuade) {
        const q = await quienEs(ctx.autor || "", ctx.nombre || "", chat);
        if (!tieneAlguno(q.permisos, "intrusion.disuadir")) { await sendWahaText(chat, sinPermiso(q, "intrusion.disuadir")); return "disuadir: sin permiso"; }
        const { eps: todos } = await episodios();
        const citado = ctx.citado ? episodioCitado(ctx.citado, todos) : null;
        const e = citado || (await elegir(chat, disuade[2] || "")).eps[0];
        if (!e || !e.deviceId) { await sendWahaText(chat, "No encontré ese evento. Escribí *eventos* para ver la lista."); return "disuadir: sin evento"; }
        const r = await disuadir({ camaraId: e.deviceId, clave: `d:${e.dets[e.dets.length - 1].id}`, por: q.rotulo });
        await sendWahaText(chat, r.ok ? `📢 *Sonó «${r.mensaje}»* en ${r.sonaron.join(", ")}\n📍 ${e.camara} · ${hora(e.desde)}\n👤 ${q.rotulo.replace("WhatsApp · ", "")}` : `No sonó: ${r.error || "sin motivo"}.`);
        return r.ok ? "disuadió" : "disuadir: no sonó";
    }

    const pide = /^(fotos?|imagen|captura|evento|clips?|videos?|grabacion)\b(.*)$/.exec(t);
    if (pide) {
        const { eps } = await elegir(chat, pide[2] || "");
        if (!eps.length) { await sendWahaText(chat, "No encontré ese evento. Escribí *eventos* para ver la lista."); return "sin evento"; }
        if (/^(clips?|videos?|grabacion)$/.test(pide[1])) {
            const n = await nombres(eps.map((e) => e.deviceId));
            await sendWahaText(chat, eps.length === 1 ? `🎬 Preparando el clip de ${eps[0].camara} (${hora(eps[0].desde)})… puede tardar hasta un minuto.` : `🎬 Preparando ${eps.length} clips: ${eps.map((e) => `${e.camara} ${hora(e.desde)}`).join(" · ")}. Salen de a uno.`);
            // El corte tarda más de lo que espera quien avisó del mensaje: se sigue por detrás.
            for (const e of eps) mandarClip(chat, e, n);
            return `clip pedido (${eps.length})`;
        }
        for (const e of eps) await mandarFoto(chat, e);
        return `foto (${eps.length})`;
    }
    await sendWahaText(chat, `No entendí ese mensaje.\n\n${AYUDA(grupo)}`);
    return "ayuda (no reconocido)";
}
