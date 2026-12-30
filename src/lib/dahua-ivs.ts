/**
 * IVS (líneas/zonas) de NVR Dahua vía configManager (VideoAnalyseRule).
 * Coords Dahua: 0–8192, ORIGEN ARRIBA-IZQUIERDA. Se exponen en la MISMA convención que
 * el driver Hik (0–1000, origen ABAJO-IZQUIERDA) para que el calibrador del cliente
 * funcione igual sin lógica por marca.
 *
 *   API (0–1000, abajo-izq)  ↔  Dahua (0–8192, arriba-izq)
 *   x_d = x_api/1000*8192          x_api = x_d/8192*1000
 *   y_d = (1000 - y_api)/1000*8192 y_api = 1000 - y_d/8192*1000
 */
import { authenticatedRequest } from "@/lib/digest-auth";

export interface DahuaConn {
    ip: string; user: string; pass: string;
    /** El id del grabador en OmniAccess: con él se llega a las reglas de la CÁMARA por el canal de registro (P2P). */
    nvrId?: string | null;
}
export type Pt = { x: number; y: number };

const dev = (c: DahuaConn) => ({ ip: c.ip, username: c.user, password: c.pass, authType: "DIGEST" });
const D = 8192;
const toApi = (xd: number, yd: number): Pt => ({ x: Math.round((xd / D) * 1000), y: Math.round(1000 - (yd / D) * 1000) });
const toDahua = (p: Pt) => ({ x: Math.max(0, Math.min(D, Math.round((p.x / 1000) * D))), y: Math.max(0, Math.min(D, Math.round(((1000 - p.y) / 1000) * D))) });

// Cache breve del getConfig por NVR+nombre: al dibujar la grilla se consultan muchos canales
// de la misma NVR; así se hace UNA lectura de VideoAnalyseRule por NVR en vez de una por canal.
const _cfgCache = new Map<string, { txt: string; ts: number }>();
async function get(c: DahuaConn, name: string): Promise<string> {
    const key = `${c.ip}:${name}`;
    const hit = _cfgCache.get(key);
    if (hit && Date.now() - hit.ts < 20000) return hit.txt;
    const txt = await authenticatedRequest("GET", `/cgi-bin/configManager.cgi?action=getConfig&name=${name.replace(/\[/g, "%5B").replace(/\]/g, "%5D")}`, dev(c), { responseType: "text", timeout: 9000 });
    _cfgCache.set(key, { txt, ts: Date.now() });
    return txt;
}
async function setCfg(c: DahuaConn, query: string): Promise<string> {
    _cfgCache.delete(`${c.ip}:VideoAnalyseRule`);
    const enc = query.replace(/\[/g, "%5B").replace(/\]/g, "%5D"); // Dahua exige corchetes URL-encodeados
    return authenticatedRequest("GET", `/cgi-bin/configManager.cgi?action=setConfig&${enc}`, dev(c), { responseType: "text", timeout: 9000 });
}

/** Una tabla de configuración del equipo, en texto y sin la memoria de 20 s (lib/dahua-termica: se lee justo antes y después de guardar). */
export async function configDahuaFresca(c: DahuaConn, name: string): Promise<string> { _cfgCache.delete(`${c.ip}:${name}`); return get(c, name); }
/** setConfig con los renglones dados («Tabla[n].Campo=valor»). Devuelve si el equipo contestó OK. */
export async function ponerConfigDahua(c: DahuaConn, renglones: string[]): Promise<boolean> { return /^\s*OK/i.test(String(await setCfg(c, renglones.join("&")))); }
/** Un pedido suelto al equipo (capacidades y demás), en texto. */
export async function pedirDahua(c: DahuaConn, ruta: string): Promise<string> { return String(await authenticatedRequest("GET", ruta, dev(c), { responseType: "text", timeout: 9000 })); }

/** Parsea el bloque de reglas de un canal (0-based) y extrae línea/zona. */
function parseChannel(txt: string, chIdx: number) {
    const rules: Record<number, { type?: string; dir?: string; enable?: boolean; name?: string; region: Record<number, Pt>; line: Record<number, Pt> }> = {};
    const re = new RegExp(`VideoAnalyseRule\\[${chIdx}\\]\\[(\\d+)\\]\\.(Type|Enable|Name|Config\\.Direction|Config\\.DetectRegion\\[(\\d+)\\]\\[(\\d)\\]|Config\\.DetectLine\\[(\\d+)\\]\\[(\\d)\\])=([^\\r\\n]*)`, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(txt))) {
        const r = parseInt(m[1], 10);
        rules[r] ||= { region: {}, line: {} };
        const field = m[2];
        const val = (m[7] || "").trim();
        if (field === "Type") rules[r].type = val;
        else if (field === "Enable") rules[r].enable = val === "true";
        else if (field === "Name") rules[r].name = val;
        else if (field === "Config.Direction") rules[r].dir = val;
        else if (field.startsWith("Config.DetectRegion")) {
            const k = parseInt(m[3], 10), axis = m[4];
            rules[r].region[k] ||= { x: 0, y: 0 };
            if (axis === "0") rules[r].region[k].x = parseInt(val, 10) || 0; else rules[r].region[k].y = parseInt(val, 10) || 0;
        } else if (field.startsWith("Config.DetectLine")) {
            const k = parseInt(m[5], 10), axis = m[6];
            rules[r].line[k] ||= { x: 0, y: 0 };
            if (axis === "0") rules[r].line[k].x = parseInt(val, 10) || 0; else rules[r].line[k].y = parseInt(val, 10) || 0;
        }
    }
    return rules;
}

function findRule(rules: ReturnType<typeof parseChannel>, type: string): number | null {
    for (const r of Object.keys(rules)) { if (rules[+r].type === type) return +r; }
    return null;
}
function ptsFrom(obj: Record<number, Pt>): Pt[] {
    return Object.keys(obj).map(Number).sort((a, b) => a - b).map((k) => obj[k]);
}
function cleanPts(pts: Pt[]): Pt[] {
    const out: Pt[] = [];
    for (const p of pts) { const l = out[out.length - 1]; if (!l || l.x !== p.x || l.y !== p.y) out.push(p); }
    if (out.length > 1) { const a = out[0], b = out[out.length - 1]; if (a.x === b.x && a.y === b.y) out.pop(); }
    return out;
}

const dahuaDirToUi = (v?: string): "both" | "ab" | "ba" => (v === "LeftToRight" ? "ab" : v === "RightToLeft" ? "ba" : "both");
const uiDirToDahua = (v?: string): string => (v === "ab" ? "LeftToRight" : v === "ba" ? "RightToLeft" : "Both");

/*
 * Las reglas de la CÁMARA (1/12). En un grabador con cámaras inteligentes, la línea y la zona que
 * de verdad disparan están en la cámara y el grabador las guarda en `RemoteVideoAnalyseRule`; en
 * `VideoAnalyseRule` están las del propio grabador, que suelen ser una zona de pantalla entera
 * apagada. El calibrador leía sólo estas últimas: mostraba una zona que no era y no dejaba tocar la
 * que sí. `RemoteVideoAnalyseRule` se lee y se escribe por el canal de registro. Se trabaja con la
 * primera regla prendida de cada tipo.
 */
type ReglaRemota = { Type?: string; Enable?: boolean; Config?: { DetectLine?: number[][]; DetectRegion?: number[][]; Direction?: string } };
/*
 * 11/12 (Mauricio: «no puedo editar la intrusión cuando es por P2P, cámaras»). Una cámara SUELTA
 * adoptada por P2P (lib/camara-p2p) no es un canal de grabador: sus reglas están en SU
 * `VideoAnalyseRule[canal]`, y `RemoteVideoAnalyseRule` ahí no existe (medido: el equipo contesta
 * error). Como tampoco tiene dirección («p2p:…»), el camino por HTTP de más abajo no llega nunca: el
 * calibrador decía «la cámara no tiene analítica» con la línea y la zona dibujadas en ella. Para un
 * equipo sin dirección se lee y se escribe esa tabla por el canal de registro, con la misma forma.
 */
/*
 * 15/12: la tabla de reglas de la cámara, por donde se llegue al grabador. Por el canal de registro si el
 * grabador llama al centro; si no, y tiene dirección, por HTTP (lib/dahua-tabla cuenta qué pasaba sin esto).
 * `leidasPorHttp` recuerda cómo estaba cada tabla leída por HTTP: al guardar se manda sólo lo que cambió.
 */
const leidasPorHttp = new WeakMap<object, string>();
async function leerTabla(c: DahuaConn, nombre: string): Promise<any | null> {
    if (c.nvrId) {
        const { tablaPorRegistro } = await import("@/lib/registro-video");
        const t = await tablaPorRegistro(c.nvrId, nombre);
        if (Array.isArray(t)) return t;
    }
    if (String(c.ip || "").startsWith("p2p:")) return null;
    const { aTabla } = await import("@/lib/dahua-tabla");
    const t = aTabla(await get(c, nombre).catch(() => ""), nombre);
    if (Array.isArray(t)) leidasPorHttp.set(t, JSON.stringify(t));
    return Array.isArray(t) ? t : null;
}
async function guardarTabla(c: DahuaConn, nombre: string, tabla: any): Promise<boolean> {
    const antes = tabla && typeof tabla === "object" ? leidasPorHttp.get(tabla) : undefined;
    if (antes === undefined) {
        const { guardarTablaPorRegistro } = await import("@/lib/registro-video");
        return guardarTablaPorRegistro(c.nvrId!, nombre, tabla);
    }
    const { renglonesDeCambio } = await import("@/lib/dahua-tabla");
    const renglones = renglonesDeCambio(nombre, JSON.parse(antes), tabla);
    if (!renglones.length) return true;
    _cfgCache.delete(`${c.ip}:${nombre}`);
    const r = await setCfg(c, renglones.join("&"));
    return /^\s*OK/i.test(String(r));
}
async function remotas(c: DahuaConn, chIdx: number): Promise<{ nombre: string; tabla: any; reglas: ReglaRemota[]; linea: number; zona: number } | null> {
    const nombres = [`RemoteVideoAnalyseRule[${chIdx}]`, ...(String(c.ip || "").startsWith("p2p:") ? [`VideoAnalyseRule[${chIdx}]`] : [])];
    for (const nombre of nombres) {
        const tabla = await leerTabla(c, nombre);
        if (!Array.isArray(tabla)) continue;
        const reglas: ReglaRemota[] = Array.isArray(tabla[0]) ? tabla[0] : tabla;
        const de = (tipo: string) => { const prendida = reglas.findIndex((r) => r?.Type === tipo && r.Enable !== false); return prendida >= 0 ? prendida : reglas.findIndex((r) => r?.Type === tipo); };
        const linea = de("CrossLineDetection"), zona = de("CrossRegionDetection");
        if (linea >= 0 || zona >= 0) return { nombre, tabla, reglas, linea, zona };
    }
    return null;
}
const aPares = (v: unknown): Pt[] => (Array.isArray(v) ? v.filter((q) => Array.isArray(q) && q.length >= 2).map((q: any) => toApi(+q[0], +q[1])) : []);

export async function readDahuaIvs(c: DahuaConn, channel: number): Promise<{ support: { line: boolean; field: boolean }; line: Pt[]; field: Pt[]; lineDir: "both" | "ab" | "ba" }> {
    const chIdx = channel - 1;
    const rem = await remotas(c, chIdx).catch(() => null);
    if (rem) {
        const l = rem.linea >= 0 && rem.reglas[rem.linea].Enable !== false ? rem.reglas[rem.linea] : null, z = rem.zona >= 0 && rem.reglas[rem.zona].Enable !== false ? rem.reglas[rem.zona] : null;
        return { support: { line: rem.linea >= 0, field: rem.zona >= 0 }, line: l ? cleanPts(aPares(l.Config?.DetectLine)) : [], field: z ? cleanPts(aPares(z.Config?.DetectRegion)) : [], lineDir: dahuaDirToUi(l?.Config?.Direction) };
    }
    let txt = "";
    try { txt = await get(c, "VideoAnalyseRule"); } catch { return { support: { line: false, field: false }, line: [], field: [], lineDir: "both" }; }
    const rules = parseChannel(txt, chIdx);
    const rLine = findRule(rules, "CrossLineDetection");
    const rField = findRule(rules, "CrossRegionDetection");
    const line = rLine != null ? cleanPts(ptsFrom(rules[rLine].line).map((p) => toApi(p.x, p.y))) : [];
    const field = rField != null ? cleanPts(ptsFrom(rules[rField].region).map((p) => toApi(p.x, p.y))) : [];
    return { support: { line: rLine != null, field: rField != null }, line, field, lineDir: dahuaDirToUi(rLine != null ? rules[rLine].dir : undefined) };
}

/** Escribe la zona (CrossRegionDetection) del canal. */
export async function writeDahuaField(c: DahuaConn, channel: number, points: Pt[]): Promise<void> {
    const chIdx = channel - 1;
    const rem = await remotas(c, chIdx).catch(() => null);
    if (rem && rem.zona >= 0) {
        const r = rem.reglas[rem.zona]; r.Config = { ...(r.Config || {}), DetectRegion: points.map(toDahua).map((p) => [Math.min(8191, p.x), Math.min(8191, p.y)]) };
        if (!(await guardarTabla(c, rem.nombre, rem.tabla))) throw new Error("El equipo no aceptó la zona nueva.");
        return;
    }
    const txt = await get(c, "VideoAnalyseRule");
    const rules = parseChannel(txt, chIdx);
    let r = findRule(rules, "CrossRegionDetection");
    if (r == null) r = 0; // sin regla: usar índice 0 (el primer barrio ya trae una por canal)
    const oldN = rules[r] ? Object.keys(rules[r].region).length : 0;
    const dpts = points.map(toDahua);
    const targetN = Math.max(dpts.length, oldN); // Dahua no borra índices: padeamos con el último punto
    const parts: string[] = [];
    for (let k = 0; k < targetN; k++) {
        const pt = dpts[Math.min(k, dpts.length - 1)];
        parts.push(`VideoAnalyseRule[${chIdx}][${r}].Config.DetectRegion[${k}][0]=${pt.x}`);
        parts.push(`VideoAnalyseRule[${chIdx}][${r}].Config.DetectRegion[${k}][1]=${pt.y}`);
    }
    await setCfg(c, parts.join("&"));
}

/** Escribe la línea (CrossLineDetection) del canal (2 puntos). */
export async function writeDahuaLine(c: DahuaConn, channel: number, points: Pt[], direction?: string): Promise<void> {
    const chIdx = channel - 1;
    const rem = await remotas(c, chIdx).catch(() => null);
    if (rem && rem.linea >= 0) {
        const r = rem.reglas[rem.linea];
        r.Config = { ...(r.Config || {}), DetectLine: points.map(toDahua).map((p) => [Math.min(8191, p.x), Math.min(8191, p.y)]), ...(direction ? { Direction: uiDirToDahua(direction) } : {}) };
        if (!(await guardarTabla(c, rem.nombre, rem.tabla))) throw new Error("El equipo no aceptó la línea nueva.");
        return;
    }
    const txt = await get(c, "VideoAnalyseRule");
    const rules = parseChannel(txt, chIdx);
    const r = findRule(rules, "CrossLineDetection");
    if (r == null) throw new Error("El canal no tiene una regla de cruce de línea configurada en el NVR.");
    const dpts = points.map(toDahua);
    const parts: string[] = [];
    dpts.forEach((p, k) => {
        parts.push(`VideoAnalyseRule[${chIdx}][${r}].Config.DetectLine[${k}][0]=${p.x}`);
        parts.push(`VideoAnalyseRule[${chIdx}][${r}].Config.DetectLine[${k}][1]=${p.y}`);
    });
    if (direction) parts.push(`VideoAnalyseRule[${chIdx}][${r}].Config.Direction=${uiDirToDahua(direction)}`);
    await setCfg(c, parts.join("&"));
}


/* ─────────────────────────────────────────────────────────────────────────────────────────────
 * TODAS las líneas y zonas (11/12, Mauricio: «puede tener varias líneas y zonas y debés leerlas
 * todas; directo, P2P también»). Lo de arriba trabaja con la primera de cada tipo, que es lo que
 * había; un equipo Dahua guarda una lista de reglas por canal, y varias pueden ser cruce de línea o
 * zona. Acá cada una sale con su lugar en esa lista (`id` = índice + 1), y se escribe por ese lugar.
 *
 * Por dónde: el canal de registro (P2P) si el equipo está ahí —las reglas de la cámara detrás de un
 * grabador (`RemoteVideoAnalyseRule`) o las propias de un equipo sin dirección—, y si no por HTTP
 * (`VideoAnalyseRule` del equipo). Una cámara Dahua suelta con dirección es «su propio grabador»,
 * canal 1 (ver conexionDahua).
 * ───────────────────────────────────────────────────────────────────────────────────────────── */
export type ReglaDahua = { id: number; tipo: "linea" | "zona"; nombre: string; enabled: boolean; points: Pt[]; direction: "both" | "ab" | "ba" };
const TIPO_DE: Record<string, "linea" | "zona"> = { CrossLineDetection: "linea", CrossRegionDetection: "zona" };

/** La lista de reglas del canal por el registro: la de la cámara detrás del grabador, o la propia de un equipo sin dirección. */
async function tablaDeReglas(c: DahuaConn, chIdx: number): Promise<{ nombre: string; tabla: any; reglas: ReglaRemota[] } | null> {
    const sinDireccion = String(c.ip || "").startsWith("p2p:");
    let propia: { nombre: string; tabla: any; reglas: ReglaRemota[] } | null = null;
    for (const nombre of [`RemoteVideoAnalyseRule[${chIdx}]`, ...(sinDireccion ? [`VideoAnalyseRule[${chIdx}]`] : [])]) {
        const tabla = await leerTabla(c, nombre);
        if (!Array.isArray(tabla)) continue;
        const reglas: ReglaRemota[] = Array.isArray(tabla[0]) ? tabla[0] : tabla;
        if (reglas.some((r) => r?.Type && TIPO_DE[r.Type])) return { nombre, tabla, reglas };
        propia ||= { nombre, tabla, reglas };
    }
    return sinDireccion ? propia : null;
}

export async function leerReglasDahua(c: DahuaConn, channel: number): Promise<{ lineas: ReglaDahua[]; zonas: ReglaDahua[]; via: "registro" | "http" }> {
    const chIdx = channel - 1;
    const armar = (lista: { i: number; tipo: "linea" | "zona"; nombre: string; enabled: boolean; points: Pt[]; dir?: string }[], via: "registro" | "http") => {
        const todas = lista.map((r): ReglaDahua => ({ id: r.i + 1, tipo: r.tipo, nombre: r.nombre, enabled: r.enabled && r.points.length >= (r.tipo === "linea" ? 2 : 3), points: r.points, direction: dahuaDirToUi(r.dir) }));
        return { lineas: todas.filter((r) => r.tipo === "linea"), zonas: todas.filter((r) => r.tipo === "zona"), via };
    };
    const t = await tablaDeReglas(c, chIdx).catch(() => null);
    if (t) {
        return armar(t.reglas.flatMap((r, i) => {
            const tipo = r?.Type ? TIPO_DE[r.Type] : undefined; if (!tipo) return [];
            return [{ i, tipo, nombre: String((r as { Name?: string }).Name || ""), enabled: r.Enable !== false, points: cleanPts(aPares(tipo === "linea" ? r.Config?.DetectLine : r.Config?.DetectRegion)), dir: r.Config?.Direction }];
        }), "registro");
    }
    if (String(c.ip || "").startsWith("p2p:")) throw new Error("El equipo no contestó por P2P: no se pudieron leer sus reglas.");
    const rules = parseChannel(await get(c, "VideoAnalyseRule"), chIdx);
    return armar(Object.keys(rules).map(Number).sort((a, b) => a - b).flatMap((i) => {
        const r = rules[i]; const tipo = r.type ? TIPO_DE[r.type] : undefined; if (!tipo) return [];
        return [{ i, tipo, nombre: r.name || "", enabled: r.enable !== false, points: cleanPts(ptsFrom(tipo === "linea" ? r.line : r.region).map((p) => toApi(p.x, p.y))), dir: r.dir }];
    }), "http");
}

/** Escribe la geometría (y el sentido, en una línea) de UNA regla, por su lugar en la lista del canal. No crea ni borra reglas. */
export async function escribirReglaDahua(c: DahuaConn, channel: number, tipo: "linea" | "zona", id: number, points: Pt[], direction?: string): Promise<void> {
    const chIdx = channel - 1, i = id - 1;
    const tipoDahua = tipo === "linea" ? "CrossLineDetection" : "CrossRegionDetection", campo = tipo === "linea" ? "DetectLine" : "DetectRegion";
    if (points.length < (tipo === "linea" ? 2 : 3)) throw new Error(tipo === "linea" ? "Una línea necesita al menos dos puntos." : "Una zona necesita al menos tres puntos.");
    const dpts = points.map(toDahua).map((p) => ({ x: Math.min(8191, p.x), y: Math.min(8191, p.y) }));
    const t = await tablaDeReglas(c, chIdx).catch(() => null);
    if (t) {
        const r = t.reglas[i];
        if (!r || r.Type !== tipoDahua) throw new Error(`El equipo ya no tiene esa ${tipo} en ese lugar: volvé a leerlo.`);
        r.Config = { ...(r.Config || {}), [campo]: dpts.map((p) => [p.x, p.y]), ...(tipo === "linea" && direction ? { Direction: uiDirToDahua(direction) } : {}) };
        if (!(await guardarTabla(c, t.nombre, t.tabla))) throw new Error(`El equipo no aceptó la ${tipo} nueva.`);
        return;
    }
    if (String(c.ip || "").startsWith("p2p:")) throw new Error("El equipo no contestó por P2P: no se guardó nada.");
    const rules = parseChannel(await get(c, "VideoAnalyseRule"), chIdx);
    const r = rules[i];
    if (!r || r.type !== tipoDahua) throw new Error(`El equipo ya no tiene esa ${tipo} en ese lugar: volvé a leerlo.`);
    // Por HTTP el equipo no borra puntos que sobran: se rellena con el último hasta la cantidad que tenía.
    const antes = Object.keys(tipo === "linea" ? r.line : r.region).length, n = Math.max(dpts.length, antes);
    const partes: string[] = [];
    for (let k = 0; k < n; k++) { const p = dpts[Math.min(k, dpts.length - 1)]; partes.push(`VideoAnalyseRule[${chIdx}][${i}].Config.${campo}[${k}][0]=${p.x}`, `VideoAnalyseRule[${chIdx}][${i}].Config.${campo}[${k}][1]=${p.y}`); }
    if (tipo === "linea" && direction) partes.push(`VideoAnalyseRule[${chIdx}][${i}].Config.Direction=${uiDirToDahua(direction)}`);
    await setCfg(c, partes.join("&"));
}

/**
 * Con qué se le habla a un equipo Dahua por su id: el grabador y el canal si es una cámara detrás de
 * uno (o una suelta por P2P, que es «su propio grabador»), o ella misma, canal 1, si es una cámara
 * Dahua con dirección propia que no cuelga de ningún grabador. null si no es Dahua.
 */
export async function conexionDahua(deviceId: string): Promise<{ conn: DahuaConn; ch: number } | null> {
    const { resolveForCamera } = await import("@/lib/nvr-resolve");
    const { prisma } = await import("@/lib/prisma");
    const cam = await resolveForCamera(deviceId);
    if (cam) return String((cam.nvr as { brand?: string }).brand).toUpperCase() === "DAHUA" ? { conn: { ip: cam.nvr.ip, user: cam.nvr.user, pass: cam.nvr.pass, nvrId: cam.nvr.nvrId }, ch: cam.ch } : null;
    const d = await prisma.device.findUnique({ where: { id: deviceId }, select: { ip: true, username: true, password: true, brand: true, deviceType: true } });
    if (!d?.ip || String(d.brand).toUpperCase() !== "DAHUA" || String(d.deviceType) !== "CAMERA") return null;
    return { conn: { ip: d.ip, user: d.username || "admin", pass: d.password || "", nvrId: String(d.ip).startsWith("p2p:") ? deviceId : null }, ch: 1 };
}
