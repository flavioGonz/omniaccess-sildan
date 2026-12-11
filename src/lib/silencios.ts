import { prisma } from "@/lib/prisma";
import { leerClientes } from "@/lib/bandeja";
// La lógica vive en un archivo que también carga el proceso de eventos: una sola versión.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const base = require("../../lib-silencios.js");

export type Alcance = "todo" | "cliente" | "area" | "grabador" | "camara";
export type Silencio = { alcance: Alcance; id: string; nombre: string; desde: number; hasta: number | null; por: string | null };
/** Algo que se puede silenciar, con el texto que lo ubica («Cliente · Área»). */
export type Silenciable = { alcance: Alcance; id: string; nombre: string; donde: string };

const ANCHO: Alcance[] = ["todo", "cliente", "area", "grabador", "camara"];
export const ROTULO: Record<Alcance, string> = { todo: "Todo", cliente: "Cliente", area: "Área", grabador: "Grabador", camara: "Cámara" };
export const leerSilencios = (): Promise<Silencio[]> => base.leer(prisma, true);
export const silenciar = (s: { alcance: Alcance; id: string; nombre: string; hasta: number | null; por: string | null }): Promise<Silencio> => base.poner(prisma, s);
export const reactivar = (alcance: Alcance, id: string): Promise<number> => base.quitar(prisma, alcance, id);

/**
 * Lo que alcanza a UN equipo, para la ficha de la detección (11/12, Mauricio: «la ventana modal
 * también debe tener la parte de silenciar las alertas»): el silencio que hoy lo calla (el suyo, el
 * de su grabador, su área, su cliente o «todo») y lo que se puede silenciar desde ahí, de lo más
 * fino a lo más ancho. Un canal de grabador se llama `nvrch-<grabador>-<canal>`: de ahí sale su grabador.
 */
export async function silencioDeEquipo(equipo: string): Promise<{ vigente: Silencio | null; opciones: Silenciable[] }> {
    const nvrId = /^nvrch-(.+)-\d+$/.exec(equipo)?.[1] || null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const L = require("../../lib-clientes.js");
    const [cat, cliente] = await Promise.all([silenciables(), L.clienteDe(prisma, equipo, nvrId).catch(() => null)]);
    await base.leer(prisma, true);   // la cuenta de abajo usa la lista recién leída, no la de hace 5 s
    const vigente: Silencio | null = await base.deEvento(prisma, { deviceId: equipo, nvrId });
    const opciones = [
        cat.find((c) => c.alcance === "camara" && c.id === equipo),
        cat.find((c) => c.alcance === "grabador" && (c.id === nvrId || c.id === equipo)),
        cliente && cat.find((c) => c.alcance === "cliente" && c.id === cliente.id),
    ].filter(Boolean) as Silenciable[];
    return { vigente, opciones };
}

export const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Todo lo que se puede silenciar: los clientes cargados, las áreas, los grabadores y las cámaras. */
export async function silenciables(): Promise<Silenciable[]> {
    const [clientes, areasCrudo, equipos] = await Promise.all([
        leerClientes().catch(() => [] as any[]),
        prisma.setting.findUnique({ where: { key: "DEVICE_AREAS" } }).catch(() => null),
        prisma.device.findMany({ where: { deviceType: { in: ["NVR", "CAMERA"] as any } }, select: { id: true, name: true, deviceType: true }, orderBy: { name: "asc" } }),
    ]);
    let areas: { id: string; nombre: string; padre: string | null }[] = [], equipoArea: Record<string, string> = {};
    try { const j = JSON.parse(areasCrudo?.value || "{}"); areas = Array.isArray(j.areas) ? j.areas : []; equipoArea = j.equipos && typeof j.equipos === "object" ? j.equipos : {}; } catch { }
    const nombreArea = Object.fromEntries(areas.map((a) => [a.id, String(a.nombre || "").trim()]));
    const padre = Object.fromEntries(areas.map((a) => [a.id, a.padre || null]));
    const clienteDeArea = (a: string | null | undefined) => { for (let x = a, n = 0; x && n < 25; x = padre[x], n++) { const c = clientes.find((k: any) => (k.areas || []).includes(x)); if (c) return c.nombre as string; } return ""; };
    const clienteDeEquipo = (id: string) => (clientes.find((c: any) => (c.grabadores || []).includes(id))?.nombre as string) || clienteDeArea(equipoArea[id]);
    return [
        { alcance: "todo", id: "todo", nombre: "Todos los avisos de intrusión", donde: "todos los clientes" },
        ...clientes.map((c: any): Silenciable => ({ alcance: "cliente", id: c.id, nombre: c.nombre, donde: "cliente" })),
        ...areas.map((a): Silenciable => ({ alcance: "area", id: a.id, nombre: a.padre && nombreArea[a.padre] ? `${nombreArea[a.padre]} › ${nombreArea[a.id]}` : nombreArea[a.id], donde: clienteDeArea(a.id) })),
        ...equipos.map((d): Silenciable => ({ alcance: d.deviceType === "NVR" ? "grabador" : "camara", id: d.id, nombre: d.name, donde: [clienteDeEquipo(d.id), nombreArea[equipoArea[d.id]]].filter(Boolean).join(" · ") })),
    ];
}

/**
 * Lo que alguien nombró («farming», «cámara portón», «área plaza»): exacto gana; si no, lo que empieza
 * así; si no, lo que lo contiene. Con el alcance dicho adelante se busca sólo ahí. → los candidatos (0, 1 o varios).
 */
export function buscarSilenciable(lista: Silenciable[], dicho: string): Silenciable[] {
    let q = sinTildes(dicho);
    if (!q) return [];
    if (/^(todo|todos|todas|todo el sistema|todos los avisos)$/.test(q)) return lista.filter((s) => s.alcance === "todo");
    let solo: Alcance | null = null;
    const m = /^(?:el |la |los |las )?(cliente|sitio|area|zona|grabador|nvr|dvr|camara|dispositivo|equipo)\s+(.+)$/.exec(q);
    if (m) { solo = ({ cliente: "cliente", sitio: null, area: "area", zona: "area", grabador: "grabador", nvr: "grabador", dvr: "grabador", camara: "camara", dispositivo: null, equipo: null } as Record<string, Alcance | null>)[m[1]]; q = m[2]; }
    const donde = lista.filter((s) => s.alcance !== "todo" && (!solo || s.alcance === solo));
    const n = (s: Silenciable) => sinTildes(s.nombre);
    for (const prueba of [(s: Silenciable) => n(s) === q, (s: Silenciable) => n(s).startsWith(q), (s: Silenciable) => n(s).includes(q)]) {
        const r = donde.filter(prueba);
        // Un cliente y su único grabador suelen llamarse igual («Farming»): mismo nombre → el más ancho, que es lo que se quiso decir.
        if (r.length > 1 && r.every((x) => n(x) === n(r[0]))) return [[...r].sort((x, y) => ANCHO.indexOf(x.alcance) - ANCHO.indexOf(y.alcance))[0]];
        if (r.length) return r;
    }
    return [];
}

/** «2 h», «30 min», «hasta mañana», «hoy» → ms de cuándo vence; null = hasta que se reactive. */
export function hastaCuando(dicho: string, ahora = Date.now()): { hasta: number | null; resto: string } {
    let t = sinTildes(dicho);
    const quitar = (re: RegExp) => { t = t.replace(re, " ").replace(/\s+/g, " ").trim(); };
    const m = /\b(?:por |x )?(\d{1,3})\s*(h|hs|hora|horas|m|min|mins|minuto|minutos|d|dia|dias)\b/.exec(t);
    if (m) {
        const n = parseInt(m[1], 10), u = m[2][0];
        quitar(new RegExp(m[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
        return { hasta: ahora + n * (u === "h" ? 3_600_000 : u === "d" ? 86_400_000 : 60_000), resto: t };
    }
    if (/\b(hasta )?manana\b/.test(t) || /\b(por )?hoy\b/.test(t)) {
        // Mañana a las 8:00 de Montevideo (UTC-3, sin horario de verano).
        const local = new Date(ahora - 3 * 3_600_000);
        const hasta = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1, 8 + 3, 0, 0);
        quitar(/\b(hasta )?manana\b|\b(por )?hoy\b/g);
        return { hasta, resto: t };
    }
    return { hasta: null, resto: t };
}
