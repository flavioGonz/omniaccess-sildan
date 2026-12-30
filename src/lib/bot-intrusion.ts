import fs from "fs";
import { prisma } from "@/lib/prisma";
import { sendWahaText, sendWahaImage, enviarVideoWaha } from "@/lib/whatsapp";
import { bytesDeImagen } from "@/lib/imagen-bytes";
import { clipDeInstante } from "@/lib/clip-instante";
import { leerAjuste, guardarAjuste } from "@/lib/ajustes-db";
import { gestionarAlarma } from "@/lib/alarmas";
import { estadoArmado, armarAMano, armadoEsPropio, leerArmado, guardarArmado, type EstadoArmado } from "@/lib/armado";
import { leerClientes } from "@/lib/bandeja";
import { leerSilencios, silenciar, reactivar, silenciables, buscarSilenciable, hastaCuando, ROTULO, type Silencio } from "@/lib/silencios";
import { disuadir } from "@/lib/disuasion";
import { CLAVES_PERMISOS, PERMISOS_OPERADOR, VERSION_PERMISOS, normalizarPermisos, permisoPorClave, tieneAlguno } from "@/lib/permisos";
import { getWhatsAppConfig } from "@/lib/whatsapp";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const WA = require("../../lib-wa-encuestas.js") as {
    enviarEncuesta: (p: any, chat: string, titulo: string, opciones: string[], ctx: any, o?: any) => Promise<{ ok: boolean; id?: string; error?: string }>;
    encuestaDe: (p: any, id: string, chat: string, titulo?: string) => Promise<any>;
    tomar: (p: any, enc: any, opcion: string, esperaMs?: number) => Promise<boolean>;
    reaccionar: (p: any, chat: string, msg: string, emoji: string) => Promise<void>;
    accionesDeEvento: (p: any, chat: string, o: { det: string; camId?: string | null; camara?: string; hora?: string; conFoto?: boolean; cita?: string }) => Promise<{ ok: boolean }>;
    OPC: Record<"foto" | "clip" | "disuadir" | "atendido" | "falsa" | "real", string>;
};
export const reaccionar = (chat: string, msg: string, emoji: string) => WA.reaccionar(prisma, chat, msg, emoji);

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
const NOMBRE: Record<string, string> = { CENTRAL: "Alarma de central", LINECROSS: "Cruce de línea", INTRUSION: "Intrusión", REGION_ENTER: "Entra a zona", REGION_EXIT: "Sale de zona", MOTION: "Movimiento", FUEGO: "Fuego", CALOR: "Alarma de calor", OTHER: "Evento de cámara" };
const ICONO: Record<string, string> = { CENTRAL: "🚨", LINECROSS: "〰️", INTRUSION: "🚷", REGION_ENTER: "➡️", REGION_EXIT: "⬅️", MOTION: "👣", FUEGO: "🔥", CALOR: "🌡️", OTHER: "📹" };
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
/** `donde`: «Cliente · Área» del equipo; `cliente`: sólo el nombre del cliente (para los renglones). */
type Episodio = { clave: string; dets: Det[]; desde: Date; hasta: Date; camara: string; deviceId: string | null; sinAtender: number; donde?: string; cliente?: string | null };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const CL = require("../../lib-clientes.js") as { ubicacion: (p: any, o: { deviceId?: string | null; nvrId?: string | null; nvrNombre?: string | null }) => Promise<{ cliente: { id: string; nombre: string } | null; area: string | null; texto: string }> };
/** A cada episodio, de qué cliente y área es (una consulta por equipo distinto). */
async function ubicar(eps: Episodio[]) {
    const hechas = new Map<string, Promise<{ cliente: { nombre: string } | null; texto: string }>>();
    await Promise.all(eps.map(async (e) => {
        const j = detalle(e.dets[0]);
        const k = `${e.deviceId || ""}|${j.nvrId || j.nvr || ""}`;
        if (!hechas.has(k)) hechas.set(k, CL.ubicacion(prisma, { deviceId: e.deviceId, nvrId: j.nvrId || null, nvrNombre: j.nvr || null }).catch(() => ({ cliente: null, area: null, texto: "" })));
        const u = await hechas.get(k)!;
        e.donde = u.texto; e.cliente = u.cliente?.nombre || null;
    }));
}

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
    await ubicar(eps);
    return { eps, n };
}
const tiposDe = (e: Episodio) => [...new Set(e.dets.map((d) => d.type))];
const clasesDe = (e: Episodio) => [...new Set(e.dets.map((d) => (d.label || "").trim()).filter(Boolean))].slice(0, 3);
const duracion = (e: Episodio) => Math.round((e.hasta.getTime() - e.desde.getTime()) / 1000);
/** Un evento de la lista, en dos renglones: cuándo y qué; y de quién y dónde. */
function renglon(e: Episodio, i: number): string {
    const hoy = dia(new Date()); const t = tiposDe(e);
    const cuanto = e.dets.length > 1 ? ` ×${e.dets.length}${duracion(e) >= 5 ? ` en ${duracion(e) < 90 ? duracion(e) + " s" : Math.round(duracion(e) / 60) + " min"}` : ""}` : "";
    const quien = clasesDe(e).length ? ` · ${clasesDe(e).join(", ")}` : "";
    return `*${i + 1}.* ${dia(e.desde) === hoy ? "" : dia(e.desde) + " "}${hora(e.desde).slice(0, 5)} · ${ICONO[t[0]] || "📹"} ${t.map((x) => NOMBRE[x] || "Evento").join(" + ")}${cuanto}${e.sinAtender ? " ⏳" : " ✅"}\n      ${e.cliente ? `🏢 ${e.cliente} · ` : ""}📍 ${e.camara}${quien}`;
}
function leyendaEp(e: Episodio): string {
    const t = tiposDe(e); const reglas = [...new Set(e.dets.map((d) => detalle(d).regla).filter(Boolean))].slice(0, 3);
    return [`${ICONO[t[0]] || "📹"} *${t.map((x) => NOMBRE[x] || "Evento").join(" + ")}*`, e.donde ? `🏢 *${e.donde}*` : "", `📍 ${e.camara}`,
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

/*
 * La ayuda (3/12, Mauricio: «mejorá la ayuda, formato premium»). Una tarjeta corta, en dos bloques
 * (consultar / actuar), y debajo la botonera: casi nadie tiene que escribir un comando.
 */
const AYUDA = (grupo: boolean) => [
    "🛡️ *OmniAccess · Centro de eventos*",
    "_Tocá una opción de la encuesta de abajo, o escribime._",
    "",
    "*📋 Consultar*",
    "› *eventos* — los últimos  _(eventos 10 · eventos portón)_",
    "› *pendientes* — lo que falta atender",
    "› *hoy* — resumen del día",
    "› *foto 2* · *clip 2* — del evento 2 de la lista",
    "› *clip 18:07* · *clip portón* — por hora o por cámara",
    "",
    "*⚡ Actuar*  _(respondiendo a un aviso, o con su número)_",
    "› *disuadir* — suena el altavoz de esa cámara",
    "› *falsa* · *real* · *atendido* — cierra el evento",
    "› *armar* · *desarmar* · *estado* — el sitio",
    "› *silenciar portón 2 h* · *reactivar portón* · *silencios* — los avisos de una cámara, un área, un grabador, un cliente o *todo*",
    "",
    grupo ? "> En el grupo arrobame para escribirme. Los botones no necesitan arroba." : "> Cada aviso trae sus botones: tocá y listo.",
].join("\n");

const MENU = { eventos: "📋 Últimos eventos", pendientes: "⏳ Sin atender", hoy: "📊 Resumen de hoy", estado: "🛡️ Estado del sitio", armar: "🔒 Armar el sitio", desarmar: "🔓 Desarmar el sitio" } as const;
async function menu(chat: string, grupo: boolean) {
    await sendWahaText(chat, AYUDA(grupo));
    // Armado si lo está el general o cualquier cliente con horario propio: es lo que decide qué botón se ofrece.
    const e = await estadoArmado().catch(() => ({ armado: true } as any));
    for (const c of await leerClientes().catch(() => [] as any[])) if (!e.armado && await armadoEsPropio(c.id).catch(() => false) && (await estadoArmado(c.id).catch(() => ({ armado: false } as any))).armado) e.armado = true;
    await WA.enviarEncuesta(prisma, chat, `🛡️ ¿Qué necesitás?\nSitio ${e.armado ? "armado" : "desarmado"}`, [MENU.eventos, MENU.pendientes, MENU.hoy, MENU.estado, e.armado ? MENU.desarmar : MENU.armar], { tipo: "menu" });
}

/** Debajo de una lista: un botón por evento, para no tener que escribir «foto 3». */
async function selector(chat: string, eps: Episodio[]) {
    if (eps.length < 2) { if (eps[0]) await botonera(chat, eps[0], true); return; }
    const hoy = dia(new Date());
    const ops = eps.slice(0, 10).map((e, i) => `${i + 1} · ${dia(e.desde) === hoy ? "" : dia(e.desde) + " "}${hora(e.desde).slice(0, 5)} · ${e.cliente ? e.cliente + " · " : ""}${e.camara}`.slice(0, 80));
    await WA.enviarEncuesta(prisma, chat, "👆 ¿Cuál querés ver?", ops, { tipo: "lista", dets: eps.slice(0, 10).map((e) => e.clave) });
}
/** La botonera de un evento. */
async function botonera(chat: string, e: Episodio, conFoto: boolean) {
    await WA.accionesDeEvento(prisma, chat, { det: e.clave, camId: e.deviceId, camara: e.camara, hora: hora(e.desde).slice(0, 5), conFoto, donde: e.donde || "" } as any);
}

/** Lo último listado en cada chat, para ponerle el selector debajo. */
const ultimaLista = new Map<string, Episodio[]>();
async function listar(chat: string, donde: any, titulo: string, cuantos: number, resto = ""): Promise<string> {
    let { eps } = await episodios(donde);
    const palabras = sinTildes(resto).replace(/[\d:.]+/g, " ").split(/\s+/).filter((w) => w.length >= 3);
    if (palabras.length) eps = eps.filter((e) => palabras.every((w) => sinTildes(e.camara).includes(w)));
    eps = eps.slice(0, cuantos);
    if (!eps.length) return `${titulo}\n\n_No hay eventos${palabras.length ? " de esa cámara" : ""}._ 👌`;
    await guardarLista(chat, eps);
    ultimaLista.set(chat, eps);
    return `${titulo}\n\n${eps.map(renglon).join("\n")}`;
}

async function mandarFoto(chat: string, e: Episodio, conBotones = true) {
    // La primera detección con foto: es la del momento en que empezó.
    const conFoto = [...e.dets].reverse().find((d) => d.snapshotPath) || null;
    const bytes = conFoto ? await bytesDeImagen(conFoto.snapshotPath) : null;
    if (!bytes) { await sendWahaText(chat, `${leyendaEp(e)}\n\n_Ese evento no tiene foto guardada. Probá con *clip*._`); return; }
    const r = await sendWahaImage(chat, { base64: bytes.toString("base64") }, leyendaEp(e));
    if (!r.success) await sendWahaText(chat, `${leyendaEp(e)}\n\n_No se pudo mandar la foto: ${r.error}_`);
    if (conBotones) await botonera(chat, e, false);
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

/** Cierra los episodios (todas sus detecciones) y lo cuenta en el chat. */
async function cerrar(chat: string, eps: Episodio[], resultado: "real" | "falsa" | null, nota: string | null, q: Quien): Promise<string> {
    const por = q.rotulo;
    const hechos: string[] = [];
    for (const e of eps) {
        // Si ya estaba atendido, corregirlo también vale («era falsa» después de confirmarla).
        const cuales = e.sinAtender ? e.dets.filter((d) => !d.acknowledged) : e.dets;
        let n = 0;
        for (const d of cuales) if (await gestionarAlarma(`d:${d.id}`, { atender: true, resultado, nota: n === 0 ? nota : null }, por).catch(() => false)) n++;
        if (n) hechos.push(`${e.cliente ? e.cliente + " · " : ""}${e.camara} · ${hora(e.desde)}${n > 1 ? ` (${n} detecciones)` : ""}`);
    }
    if (!hechos.length) { await sendWahaText(chat, "No pude cerrar ese evento (una alarma de central se trata desde su ficha)."); return "cierre: no se pudo"; }
    const que = resultado === "falsa" ? "❎ *Falsa alarma*" : resultado === "real" ? "🚨 *Confirmada real*" : "✅ *Atendido*";
    await sendWahaText(chat, `${que}\n${hechos.map((h) => `📍 ${h}`).join("\n")}${nota ? `\n📝 ${nota}` : ""}\n👤 ${por.replace("WhatsApp · ", "")}`);
    return `cierre ${resultado || "atendido"} (${hechos.length})`;
}
/** Hace sonar el mensaje de siempre por el altavoz que cubre la cámara del episodio. */
async function sonar(chat: string, e: Episodio, q: Quien): Promise<string> {
    const r = await disuadir({ camaraId: e.deviceId, clave: `d:${e.dets[e.dets.length - 1].id}`, por: q.rotulo });
    await sendWahaText(chat, r.ok ? `📢 *Sonó «${r.mensaje}»* en ${r.sonaron.join(", ")}${e.donde ? `\n🏢 ${e.donde}` : ""}\n📍 ${e.camara} · ${hora(e.desde)}\n👤 ${q.rotulo.replace("WhatsApp · ", "")}` : `📢 No sonó: ${r.error || "sin motivo"}.`);
    return r.ok ? "disuadió" : "disuadir: no sonó";
}
/** El episodio que contiene esa detección (también si pasó con el sitio desarmado). */
async function episodioDe(det: string): Promise<{ e: Episodio | null; n: Map<string, { name: string; tipo: string }> }> {
    for (const donde of [{}, { __conDesarmado: true }]) {
        const { eps, n } = await episodios(donde);
        const e = eps.find((x) => x.dets.some((d) => d.id === det));
        if (e) return { e, n };
    }
    return { e: null, n: new Map() };
}

/**
 * Un toque en una opción de una encuesta del bot (evento `poll.vote` de OpenWA). Sólo cuenta en una
 * encuesta que mandó el bot, en el mismo chat. Lo que cambia algo pide el mismo permiso que por texto.
 * Devuelve qué hizo, para el historial; null si el voto no era para el bot.
 */
export async function atenderVoto(chat: string, votante: string, opcion: string, idEncuesta: string, titulo: string): Promise<string | null> {
    const enc = await WA.encuestaDe(prisma, idEncuesta, chat, titulo);
    if (!enc || enc.chat !== chat || !enc.opciones?.includes(opcion)) return null;
    const grupo = chat.endsWith("@g.us");
    // El mismo voto dos veces seguidas (o dos personas a la vez) es la misma decisión.
    if (!(await WA.tomar(prisma, enc, opcion, enc.ctx?.tipo === "lista" ? 20_000 : 60_000))) return "voto repetido";
    const ctx: Contexto = { autor: votante, nombre: "" };

    if (enc.ctx?.tipo === "menu") {
        const comando = Object.entries(MENU).find(([, v]) => v === opcion)?.[0];
        if (!comando) return null;
        return atenderIntrusion(chat, comando === "hoy" ? "hoy" : comando, ctx).then((x) => `botón: ${x}`);
    }
    if (enc.ctx?.tipo === "lista") {
        const i = parseInt(opcion, 10) - 1; const det = enc.ctx.dets?.[i];
        if (!det) return null;
        const { e } = await episodioDe(det);
        if (!e) { await sendWahaText(chat, "Ese evento ya no está en los últimos tres días."); return "botón: evento viejo"; }
        await mandarFoto(chat, e, true);
        return "botón: foto";
    }
    if (enc.ctx?.tipo === "evento") {
        const { e, n } = await episodioDe(enc.ctx.det);
        if (!e) { await sendWahaText(chat, "Ese evento ya no está en los últimos tres días."); return "botón: evento viejo"; }
        const O = WA.OPC;
        if (opcion === O.foto) { await mandarFoto(chat, e, false); return "botón: foto"; }
        if (opcion === O.clip) { await sendWahaText(chat, `🎬 Preparando el clip de ${e.camara} (${hora(e.desde)})…`); mandarClip(chat, e, n); return "botón: clip"; }
        const q = await quienEs(votante, "", chat);
        if (opcion === O.disuadir) {
            if (!tieneAlguno(q.permisos, "intrusion.disuadir")) { await sendWahaText(chat, sinPermiso(q, "intrusion.disuadir")); return "botón disuadir: sin permiso"; }
            return sonar(chat, e, q).then((x) => `botón: ${x}`);
        }
        const resultado = opcion === O.falsa ? "falsa" : opcion === O.real ? "real" : opcion === O.atendido ? null : undefined;
        if (resultado === undefined) return null;
        if (!tieneAlguno(q.permisos, ["intrusion.atender", "alarmas.atender"])) { await sendWahaText(chat, sinPermiso(q, "intrusion.atender")); return "botón cierre: sin permiso"; }
        return cerrar(chat, [e], resultado, null, q).then((x) => `botón: ${x}`);
    }
    void grupo;
    return null;
}

export type Contexto = { autor?: string; nombre?: string; citado?: string };

export async function atenderIntrusion(chat: string, texto: string, ctx: Contexto = {}): Promise<string | null> {
    const grupo = chat.endsWith("@g.us");
    const t = sinTildes(texto).replace(/@\d{5,}/g, " ").replace(/[¿?¡!,;]+/g, " ").replace(/\s+/g, " ").trim();
    const cantidad = (def: number, max: number) => { const m = /\b(\d{1,2})\b/.exec(t); return Math.min(max, Math.max(1, m ? parseInt(m[1], 10) : def)); };

    if (!t || /^(menu|ayuda|help|hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches|comandos|opciones|botones)\b/.test(t)) { await menu(chat, grupo); return "ayuda"; }

    /*
     * Silenciar avisos por nivel (11/12, Mauricio: «necesito saber cómo desactivar en WhatsApp, en cada
     * dispositivo, sitio, cliente, área; simple»). Una sola palabra y el nombre de lo que sea:
     *   silenciar farming · silenciar cámara portón 2 h · silenciar área plaza hasta mañana · silenciar todo 30 min
     *   reactivar farming · reactivar todo · silencios
     * Silenciado no es desarmado: el evento se sigue viendo en el monitor; lo que no llega es el aviso.
     */
    const sil = /^(silencios|silenciados|silenciadas|que esta silenciado|silenciar|silencia|silencio|callar|mutear|no avisar(?: de)?|pausar avisos(?: de)?|reactivar|reanudar|desilenciar|volver a avisar(?: de)?)\b/.exec(t);
    if (sil) {
        const cuando = (h: number | null) => (h ? `hasta ${new Date(h).toLocaleString("es-UY", { timeZone: ZONA, weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "hasta que lo reactiven");
        const renglon = (x: Silencio) => `🔕 *${x.nombre}* _(${ROTULO[x.alcance].toLowerCase()})_ · ${cuando(x.hasta)}${x.por ? ` · ${x.por}` : ""}`;
        const vigentes = await leerSilencios();
        if (/^(silencios|silenciad|que esta)/.test(sil[1])) {
            await sendWahaText(chat, vigentes.length ? `*Avisos silenciados*\n${vigentes.map(renglon).join("\n")}\n\nPara volver a recibirlos: *reactivar <nombre>* o *reactivar todo*.` : "🔔 No hay nada silenciado: todos los avisos están llegando.\nPara silenciar: *silenciar <cámara, área, grabador o cliente>* y, si querés, por cuánto (*2 h*, *30 min*, *hasta mañana*).");
            return "silencios";
        }
        const quita = /^(reactivar|reanudar|desilenciar|volver)/.test(sil[1]);
        const q = await quienEs(ctx.autor || "", ctx.nombre || "", chat);
        if (!tieneAlguno(q.permisos, "intrusion.armar")) { await sendWahaText(chat, sinPermiso(q, "intrusion.armar")); return "silenciar: sin permiso"; }
        const { hasta, resto } = hastaCuando(t.slice(sil[0].length));
        const dicho = resto.replace(/^(los |las )?(avisos|alertas|notificaciones)?\s*(de |del |de la |a |al )?/, "").trim();
        if (quita && /^(todo|todos|todas)?$/.test(dicho)) {
            if (!vigentes.length) { await sendWahaText(chat, "🔔 No había nada silenciado."); return "reactivar: nada"; }
            if (!dicho && vigentes.length > 1) { await sendWahaText(chat, `Hay ${vigentes.length} cosas silenciadas:\n${vigentes.map(renglon).join("\n")}\n\nDecime cuál (*reactivar <nombre>*) o *reactivar todo*.`); return "reactivar: cuál"; }
            for (const x of vigentes) await reactivar(x.alcance, x.id);
            await sendWahaText(chat, `🔔 Avisos reactivados: ${vigentes.map((x) => `*${x.nombre}*`).join(", ")}.`);
            return "reactivar todo";
        }
        if (!dicho) { await sendWahaText(chat, "¿Qué silencio? Escribí *silenciar* y el nombre de una cámara, un área, un grabador o un cliente — o *silenciar todo*. Podés agregar por cuánto: *2 h*, *30 min*, *hasta mañana*."); return "silenciar: falta qué"; }
        // Al reactivar se busca primero entre lo que está silenciado: es lo que la persona tiene en la cabeza.
        const catalogo = await silenciables();
        let cand = quita ? buscarSilenciable(vigentes.map((x) => ({ alcance: x.alcance, id: x.id, nombre: x.nombre, donde: "" })), dicho) : [];
        if (!cand.length) cand = buscarSilenciable(catalogo, dicho);
        if (!cand.length) { await sendWahaText(chat, `No encontré nada que se llame «${dicho}». Probá con el nombre de la cámara, el área, el grabador o el cliente tal como figura en el panel.`); return "silenciar: no encontrado"; }
        if (cand.length > 1) {
            const muestra = cand.slice(0, 8).map((c) => `› *${ROTULO[c.alcance].toLowerCase()} ${c.nombre}*${c.donde && c.alcance !== "cliente" ? ` _(${c.donde})_` : ""}`).join("\n");
            await sendWahaText(chat, `Hay ${cand.length} que coinciden con «${dicho}»:\n${muestra}${cand.length > 8 ? `\n… y ${cand.length - 8} más` : ""}\n\nEscribilo completo, con el tipo adelante: *${quita ? "reactivar" : "silenciar"} ${ROTULO[cand[0].alcance].toLowerCase()} ${cand[0].nombre}*.`);
            return "silenciar: varios";
        }
        const c = cand[0];
        if (quita) {
            const n = await reactivar(c.alcance, c.id);
            await sendWahaText(chat, n ? `🔔 *${c.nombre}* vuelve a avisar.` : `*${c.nombre}* no estaba silenciado${vigentes.length ? `. Lo que sí está:\n${vigentes.map(renglon).join("\n")}` : "."}`);
            return `reactivar ${c.alcance}`;
        }
        const x = await silenciar({ alcance: c.alcance, id: c.id, nombre: c.nombre, hasta, por: q.rotulo });
        await sendWahaText(chat, `${renglon(x)}\nLos eventos se siguen viendo en el monitor; lo que no llega es el aviso.\nPara volver: *reactivar ${c.alcance === "todo" ? "todo" : c.nombre}*.`);
        return `silenciar ${c.alcance}`;
    }

    // Armar y desarmar el sitio desde el grupo, como una central: vale hasta el próximo cambio del horario.
    const arma = /^(armar|armado|activar|desarmar|desarmado|desactivar|estado( del sitio)?|como esta)\b/.exec(t);
    if (arma) {
        /*
         * 10/12: «desarmar» por WhatsApp contestaba «Sitio desarmado» y los eventos seguían avisando. Cambiaba sólo el
         * horario GENERAL, y los clientes con horario propio no lo miran. Ahora la orden vale para todos los sitios
         * —el general y cada cliente con horario propio— salvo que se nombre uno («desarmar farming»), y la
         * respuesta dice cómo quedó cada uno.
         */
        const clientesTodos = await leerClientes().catch(() => [] as any[]);
        const propios: { id: string; nombre: string }[] = [];
        for (const c of clientesTodos) if (await armadoEsPropio(c.id).catch(() => false)) propios.push({ id: c.id, nombre: c.nombre });
        const sinTildes = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
        const resto = sinTildes(t.slice(arma[0].length).replace(/^\s*(el|la|del|de|a|al)?\s*(sitio|cliente)?\s*/, ""));
        const nombrado = resto.length >= 3 ? clientesTodos.find((c: any) => sinTildes(c.nombre).includes(resto) || resto.includes(sinTildes(c.nombre))) : null;
        const renglon = (nombre: string, e: EstadoArmado) => `${e.armado ? "🛡️" : "🟡"} *${nombre}*: ${e.armado ? "armado" : "desarmado"} · ${e.motivo}${e.hasta ? ` hasta ${new Date(e.hasta).toLocaleString("es-UY", { timeZone: ZONA, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}` : ""}`;
        const generalEs = propios.length ? (propios.length === clientesTodos.length ? "General" : "Los demás sitios") : "Sitio";
        if (/^(estado|como)/.test(arma[1]) && propios.length) {
            const lineas = [renglon(generalEs, await estadoArmado())];
            for (const c of propios) lineas.push(renglon(c.nombre, await estadoArmado(c.id)));
            const pend = await prisma.detection.count({ where: { acknowledged: false } });
            await sendWahaText(chat, `${lineas.join("\n")}\n⏳ Sin atender: ${pend} detecciones`);
            return "estado";
        }
        if (!/^(estado|como)/.test(arma[1]) && (propios.length || nombrado)) {
            const quiere = /^(armar|armado|activar)/.test(arma[1]) ? "armado" : "desarmado";
            const q = await quienEs(ctx.autor || "", ctx.nombre || "", chat);
            if (!tieneAlguno(q.permisos, "intrusion.armar")) { await sendWahaText(chat, sinPermiso(q, "intrusion.armar")); return `sitio ${quiere}: sin permiso`; }
            const lineas: string[] = [];
            const esPropio = nombrado ? propios.some((c) => c.id === nombrado.id) : false;
            if (nombrado && esPropio) lineas.push(renglon(nombrado.nombre, (await armarAMano(quiere, q.rotulo, nombrado.id)).estado));
            else if (nombrado) {
                /*
                 * 12/12, Mauricio: el bot «debe ser más inteligente y poder armar o no un cliente entero». Nombrar a un
                 * cliente que seguía al general armaba o desarmaba el GENERAL —y con él a todos los que lo siguen—.
                 * Ahora ese cliente pasa a manejarse aparte (arranca con una copia del horario general, igual que el
                 * botón de la tabla de Clientes) y se lo arma o desarma sólo a él.
                 */
                const g = await leerArmado();
                await guardarArmado({ activo: g.activo, desarmado: g.desarmado, fechas: g.fechas || [], manual: null }, nombrado.id);
                lineas.push(renglon(`${nombrado.nombre} (desde ahora se maneja aparte del resto)`, (await armarAMano(quiere, q.rotulo, nombrado.id)).estado));
            }
            else {
                lineas.push(renglon(generalEs, (await armarAMano(quiere, q.rotulo)).estado));
                for (const c of propios) lineas.push(renglon(c.nombre, (await armarAMano(quiere, q.rotulo, c.id)).estado));
            }
            await sendWahaText(chat, `${lineas.join("\n")}\n${quiere === "armado" ? "Los eventos vuelven a avisar." : "Los eventos se guardan pero no avisan."}${!nombrado && propios.length ? "\nPara uno solo: «" + (quiere === "armado" ? "armar" : "desarmar") + " " + propios[0].nombre.toLowerCase() + "»." : ""}\n👤 ${q.rotulo.replace("WhatsApp · ", "")}`);
            return `sitio ${quiere}${nombrado ? ` (${nombrado.nombre})` : " (todos)"}`;
        }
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
    if (lista) { ultimaLista.delete(chat); await sendWahaText(chat, await listar(chat, {}, "🛡️ *Últimos eventos*", cantidad(6, 15), lista[lista.length - 1])); await selector(chat, ultimaLista.get(chat) || []); return "eventos"; }

    if (/^(pendientes?|sin atender|abiertos?)\b/.test(t)) {
        const total = await prisma.detection.count({ where: { acknowledged: false } });
        ultimaLista.delete(chat);
        await sendWahaText(chat, await listar(chat, { acknowledged: false }, `⏳ *Sin atender · ${total} detecci${total === 1 ? "ón" : "ones"}*`, cantidad(8, 15))); await selector(chat, ultimaLista.get(chat) || []); return "pendientes";
    }
    if (/^(hoy|resumen|estado|reporte)\b/.test(t)) {
        const { eps } = await episodios({ timestamp: { gte: inicioDeHoy() } });
        if (!eps.length) { await sendWahaText(chat, "📊 *Hoy*\n\nSin eventos de intrusión en lo que va del día."); return "hoy"; }
        const porCam = new Map<string, number>(); const porTipo = new Map<string, number>(); const porCli = new Map<string, number>(); let dets = 0, sin = 0;
        for (const e of eps) { porCam.set(e.camara, (porCam.get(e.camara) || 0) + 1); porCli.set(e.cliente || "Sin cliente", (porCli.get(e.cliente || "Sin cliente") || 0) + 1); for (const x of tiposDe(e)) porTipo.set(x, (porTipo.get(x) || 0) + 1); dets += e.dets.length; if (e.sinAtender) sin++; }
        const orden = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
        await sendWahaText(chat, [`📊 *Hoy · ${eps.length} evento${eps.length === 1 ? "" : "s"}* (${dets} detecciones)`, `⏳ Sin atender: ${sin}`, `🕒 Último: ${hora(eps[0].hasta)} · ${eps[0].camara}`, "",
            ...(porCli.size > 1 || !porCli.has("Sin cliente") ? ["*Por cliente*", ...orden(porCli).map(([k, v]) => `🏢 ${k}: ${v}`), ""] : []), "*Por tipo*", ...orden(porTipo).map(([k, v]) => `${ICONO[k] || "📹"} ${NOMBRE[k] || k}: ${v}`), "", "*Por cámara*", ...orden(porCam).slice(0, 12).map(([k, v]) => `• ${k}: ${v}`)].join("\n"));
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
        return cerrar(chat, eps, resultado, nota, q);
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
        return sonar(chat, e, q);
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
        for (const e of eps) await mandarFoto(chat, e, eps.length === 1);
        return `foto (${eps.length})`;
    }
    await sendWahaText(chat, `🤔 No entendí *${texto.replace(/@\d{5,}/g, "").trim().slice(0, 40)}*. Te dejo el menú 👇`);
    await menu(chat, grupo);
    return "ayuda (no reconocido)";
}
