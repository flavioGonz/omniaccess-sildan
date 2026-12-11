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
    const txt = await authenticatedRequest("GET", `/cgi-bin/configManager.cgi?action=getConfig&name=${name}`, dev(c), { responseType: "text", timeout: 9000 });
    _cfgCache.set(key, { txt, ts: Date.now() });
    return txt;
}
async function setCfg(c: DahuaConn, query: string): Promise<string> {
    _cfgCache.delete(`${c.ip}:VideoAnalyseRule`);
    const enc = query.replace(/\[/g, "%5B").replace(/\]/g, "%5D"); // Dahua exige corchetes URL-encodeados
    return authenticatedRequest("GET", `/cgi-bin/configManager.cgi?action=setConfig&${enc}`, dev(c), { responseType: "text", timeout: 9000 });
}

/** Parsea el bloque de reglas de un canal (0-based) y extrae línea/zona. */
function parseChannel(txt: string, chIdx: number) {
    const rules: Record<number, { type?: string; dir?: string; region: Record<number, Pt>; line: Record<number, Pt> }> = {};
    const re = new RegExp(`VideoAnalyseRule\\[${chIdx}\\]\\[(\\d+)\\]\\.(Type|Config\\.Direction|Config\\.DetectRegion\\[(\\d+)\\]\\[(\\d)\\]|Config\\.DetectLine\\[(\\d+)\\]\\[(\\d)\\])=([^\\r\\n]*)`, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(txt))) {
        const r = parseInt(m[1], 10);
        rules[r] ||= { region: {}, line: {} };
        const field = m[2];
        const val = (m[7] || "").trim();
        if (field === "Type") rules[r].type = val;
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
async function remotas(c: DahuaConn, chIdx: number): Promise<{ nombre: string; tabla: any; reglas: ReglaRemota[]; linea: number; zona: number } | null> {
    if (!c.nvrId) return null;
    const { tablaPorRegistro } = await import("@/lib/registro-video");
    const nombres = [`RemoteVideoAnalyseRule[${chIdx}]`, ...(String(c.ip || "").startsWith("p2p:") ? [`VideoAnalyseRule[${chIdx}]`] : [])];
    for (const nombre of nombres) {
        const tabla = await tablaPorRegistro(c.nvrId, nombre);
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
        const { guardarTablaPorRegistro } = await import("@/lib/registro-video");
        if (!(await guardarTablaPorRegistro(c.nvrId!, rem.nombre, rem.tabla))) throw new Error("El equipo no aceptó la zona nueva.");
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
        const { guardarTablaPorRegistro } = await import("@/lib/registro-video");
        if (!(await guardarTablaPorRegistro(c.nvrId!, rem.nombre, rem.tabla))) throw new Error("El equipo no aceptó la línea nueva.");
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
