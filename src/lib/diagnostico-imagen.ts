import fs from "fs/promises";
import path from "path";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { ensureAlert, resolveAlert } from "@/lib/device-health";
import { hora as horaDe } from "@/lib/fechas";

/**
 * Diagnóstico de imagen de las cámaras (21/10, Nico: «detectar imagen borrosa, tapada, girada o
 * desenfocada, y convertirlo en alerta de salud»).
 *
 * El diagnóstico es propio, sobre un cuadro de cada cámara, para cualquier marca y sin tocar nada en
 * el equipo (en San Nicolás, además, el lab no puede escribir). Cada cámara se mira cada ~15 min (unas
 * pocas por vuelta de la salud, en ronda). Del cuadro, en chico y en grises, salen tres juicios, cada
 * uno contra lo NORMAL PARA ESA CÁMARA:
 *  · TAPADA / SIN IMAGEN: casi sin variación (desvío < DESVIO_TAPADA): lente tapado, cámara negra o
 *    cuadro gris de error;
 *  · BORROSA / DESENFOCADA: la nitidez (varianza del laplaciano) cae por debajo de NITIDEZ_FRACCION
 *    de la habitual de esa cámara y franja. También la da la lluvia o la niebla: es aviso, no crítica;
 *  · MOVIDA / GIRADA: ver «Cómo se decide que se movió».
 *
 * Cómo se aprende lo habitual, y POR QUÉ POR FRANJA HORARIA (5/12, Nico, con capturas de San Nicolás:
 * «la misma escena que cambia de color por la luz, la marca como movimiento; deben ser infalibles»).
 * El criterio anterior guardaba una referencia «de día» y otra «de noche», partidas por el color del
 * cuadro (el infrarrojo da color ~0). Falló: muchas cámaras de perímetro se iluminan de noche con
 * REFLECTOR BLANCO, que mantiene el color alto → esos cuadros caían en «día», la referencia de día se
 * congelaba sobre un cuadro nocturno o de amanecer, y después ningún cuadro de día real calzaba
 * (medido el 5/12: 17 de ~126 cámaras en falso, con el parecido en 0,02–0,47 contra habituales de
 * 0,90–0,97, y una con racha 1600 porque una vez en «movida» dejaba de reaprender).
 *
 * La luz del sol es periódica: a las 9 de la mañana la escena se parece todos los días, y el reflector
 * a las 5 también. Así que lo habitual se aprende por FRANJA de FRANJA_HORAS horas (NFRANJAS en el
 * día), con la hora local del equipo. Cada franja tiene su propia imagen de referencia y su propio
 * parecido habitual. Un cuadro se juzga contra la referencia de SU franja y las dos vecinas (para
 * tolerar el borde y las transiciones). El amanecer, el mediodía con sombras y la noche con reflector
 * son cada uno su referencia, y dejan de chocar entre sí.
 *
 * Cómo se decide que se movió. La geometría manda sobre la apariencia:
 *  · CORRIDA: hay un corrimiento (hasta ±RANGO) que recupera un parecido ALTO (la misma escena, movida
 *    unos píxeles). Se busca sobre las orientaciones de los bordes (no su intensidad: una sombra cambia
 *    el contraste de un borde mucho más que su dirección).
 *  · DISTINTA (girada o apuntando a otro lado): no calza con NINGUNA franja candidata ni con ningún
 *    corrimiento, y el parecido cae por debajo de RDISTINTA de lo habitual de esa franja. Entre
 *    RDISTINTA y RSANO no se alerta (zona de duda: una nube, un cambio de luz nuevo).
 *  · Se ABSTIENE cuando el cuadro está quemado por reflejo/sol (mucho saturado) o cuando la franja no
 *    está aprendida todavía: es mejor no juzgar que avisar en falso.
 *  · Persistencia: una cámara movida queda movida; una luz rara es pasajera. Hace falta VECES_MOVIDA
 *    cuadros seguidos para alertar.
 * La referencia de cada franja se va mezclando con los cuadros sanos que calzan sin correr: acompaña la
 * luz y las estaciones, y un golpe sigue saltando. El aprendizaje NO se congela por estar en «movida»
 * (se aprende la franja cuando el cuadro es sano para su franja), así una referencia mala no se cronifica.
 */
const DIR = path.join(process.cwd(), "data", "diagnostico-imagen");
const GO2RTC = process.env.GO2RTC_API || "http://127.0.0.1:1984";

const CADA_MS = 15 * 60_000;
const POR_VUELTA = 4;
const DESVIO_TAPADA = 6;
const NITIDEZ_FRACCION = 0.35;
const APRENDER_MIN = 3;
const VECES = 2;
/** «Movida» pide más persistencia: es permanente, no urge, y así una luz pasajera no alerta. */
const VECES_MOVIDA = 3;
/** Tamaño de la imagen con la que se busca el corrimiento. */
const RW = 128, RH = 72;
/** Hasta dónde se busca: ±12 px de 128 y ±8 de 72, ≈ ±10 % del cuadro. */
const RANGO_X = 12, RANGO_Y = 8;
/** Un calce a 1 px es ruido de la compresión; desde 2 px (≈ 1,6 % del ancho) es un corrimiento. */
const DESPLAZA_MIN = 2;
/** Lo que tiene que ganar el calce corrido sobre el calce sin correr. */
const GANANCIA_MIN = 0.08;
/** Cuánto pesa cada cuadro sano en la referencia y en el parecido habitual una vez aprendidos. */
const MEZCLA = 0.15;
/** Franjas horarias del día en que se parte lo habitual (2 h cada una → 12). */
const FRANJA_HORAS = 2;
const NFRANJAS = Math.round(24 / FRANJA_HORAS);
/** Sano: el parecido llega al menos a esta fracción de lo habitual de su franja. */
const RSANO = 0.65;
/** Distinta: el parecido cae por debajo de esta fracción de lo habitual. Entre medio no se alerta. */
const RDISTINTA = 0.45;
/** Reflejo/sol quemando el cuadro: con más de este % de píxeles saturados no se juzga la escena. */
const SAT_MAX = 55;

export type Problema = "tapada" | "borrosa" | "movida";
export type Medida = { media: number; desvio: number; nitidez: number; color: number; saturado: number; momento: "dia" | "noche"; franja: number; escena: number | null };
/**
 * Lo habitual de una cámara para una franja horaria. `ref` es la imagen de referencia en grises
 * (RW×RH) y `habitual` cuánto se parecen a ella sus cuadros sanos. `nr` es cuántos cuadros la formaron.
 */
type Base = { nitidez: number; n: number; ref?: number[]; nr?: number; habitual?: number };
/** El calce con una referencia: sin correr (`cero`) y el mejor corriendo (`mejor`, en dx/dy). */
type Calce = { cero: number; mejor: number; dx: number; dy: number };
type Estado = { id: string; ultima: number; franjas: Record<string, Base>; racha: { problema: Problema | null; veces: number }; medida?: Medida; problema: Problema | null };

const archivo = (id: string) => path.join(DIR, `${id.replace(/[^\w-]/g, "_")}.json`);
/**
 * El último cuadro SANO de cada cámara y franja: es «lo habitual» que se muestra al lado del cuadro de
 * ahora en el aviso de Telegram (29/10, Nico: «debe comparar la imagen»). Se pisa con cada cuadro que
 * coincide con la referencia de esa franja, así no queda una foto vieja.
 */
const archivoRef = (id: string, franja: number) => path.join(DIR, `${id.replace(/[^\w-]/g, "_")}-f${franja}.jpg`);

/** La franja horaria (0..NFRANJAS-1) de una fecha, en hora local del servidor. */
export const franjaDe = (d = new Date()) => Math.floor(d.getHours() / FRANJA_HORAS) % NFRANJAS;
/** La franja y sus dos vecinas (el día es circular: la 0 linda con la última). */
const vecinas = (f: number) => [f, (f + NFRANJAS - 1) % NFRANJAS, (f + 1) % NFRANJAS];
const rotuloFranja = (f: number) => `${String(f * FRANJA_HORAS).padStart(2, "0")}–${String(((f + 1) * FRANJA_HORAS) % 24).padStart(2, "0")} h`;

async function leer(id: string): Promise<Estado> {
    try {
        const e = JSON.parse(await fs.readFile(archivo(id), "utf8"));
        // Formato viejo (base día/noche): se descarta y se reaprende por franja. Lo abierto se cierra
        // sin avisar más abajo (eran los falsos por luz).
        if (!e.franjas || typeof e.franjas !== "object") e.franjas = {};
        if ("base" in e) delete e.base;
        return e;
    } catch { return { id, ultima: 0, franjas: {}, racha: { problema: null, veces: 0 }, problema: null }; }
}
async function guardar(e: Estado) { await fs.mkdir(DIR, { recursive: true }); await fs.writeFile(archivo(e.id), JSON.stringify(e)); }

async function cuadro(id: string): Promise<Buffer | null> {
    const r = await fetch(`${GO2RTC}/api/frame.jpeg?src=${encodeURIComponent(`lpr_${id}`)}`, { cache: "no-store", signal: AbortSignal.timeout(12000) }).catch(() => null);
    if (!r?.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 2000 ? b : null;
}

type Gradiente = { gx: Float32Array; gy: Float32Array; m: Float32Array };
function gradiente(g: ArrayLike<number>): Gradiente {
    const gx = new Float32Array(RW * RH), gy = new Float32Array(RW * RH), m = new Float32Array(RW * RH);
    for (let y = 1; y < RH - 1; y++) for (let x = 1; x < RW - 1; x++) {
        const p = (dx: number, dy: number) => g[(y + dy) * RW + x + dx];
        const a = -p(-1, -1) - 2 * p(-1, 0) - p(-1, 1) + p(1, -1) + 2 * p(1, 0) + p(1, 1);
        const b = -p(-1, -1) - 2 * p(0, -1) - p(1, -1) + p(-1, 1) + 2 * p(0, 1) + p(1, 1);
        const i = y * RW + x; gx[i] = a; gy[i] = b; m[i] = Math.hypot(a, b);
    }
    return { gx, gy, m };
}
/**
 * Cuánto coinciden las orientaciones de los bordes de A y de B corrida (dx, dy), en la zona común:
 * coseno del ángulo entre gradientes, al cuadrado con su signo, pesado por el borde más débil de
 * los dos. 1 = mismos bordes en el mismo lugar; ~0 = nada que ver.
 */
function coincidencia(A: Gradiente, B: Gradiente, dx: number, dy: number): number {
    let num = 0, den = 0;
    for (let y = 2; y < RH - 2; y++) {
        const yb = y + dy; if (yb < 2 || yb >= RH - 2) continue;
        for (let x = 2; x < RW - 2; x++) {
            const xb = x + dx; if (xb < 2 || xb >= RW - 2) continue;
            const i = y * RW + x, j = yb * RW + xb, ma = A.m[i], mb = B.m[j];
            if (ma < 1 || mb < 1) continue;
            const c = (A.gx[i] * B.gx[j] + A.gy[i] * B.gy[j]) / (ma * mb);
            const w = Math.min(ma, mb); num += w * c * Math.abs(c); den += w;
        }
    }
    return den ? num / den : 0;
}
export function calce(ref: ArrayLike<number>, ahora: ArrayLike<number>): Calce {
    const A = gradiente(ref), B = gradiente(ahora);
    let mejor = -Infinity, mdx = 0, mdy = 0;
    for (let dy = -RANGO_Y; dy <= RANGO_Y; dy++) for (let dx = -RANGO_X; dx <= RANGO_X; dx++) {
        const v = coincidencia(A, B, dx, dy);
        if (v > mejor) { mejor = v; mdx = dx; mdy = dy; }
    }
    return { cero: coincidencia(A, B, 0, 0), mejor, dx: mdx, dy: mdy };
}

export async function medir(jpeg: Buffer): Promise<{ medida: Omit<Medida, "escena">; gris: number[] }> {
    // Color: diferencia media entre canales (una cámara en infrarrojo da casi cero).
    const rgb = await sharp(jpeg).resize(160, 90, { fit: "fill" }).removeAlpha().raw().toBuffer();
    let color = 0;
    for (let i = 0; i < rgb.length; i += 3) color += Math.abs(rgb[i] - rgb[i + 1]) + Math.abs(rgb[i + 1] - rgb[i + 2]);
    color /= rgb.length / 3;
    const W = 320, H = 180;
    const g = new Uint8Array(await sharp(jpeg).resize(W, H, { fit: "fill" }).grayscale().raw().toBuffer());
    let s = 0, s2 = 0, sat = 0;
    for (const v of g) { s += v; s2 += v * v; if (v >= 245) sat++; }
    const media = s / g.length, desvio = Math.sqrt(Math.max(0, s2 / g.length - media * media));
    const saturado = Math.round((sat * 100) / g.length);
    // Nitidez: varianza del laplaciano (4 vecinos).
    let ls = 0, ls2 = 0, n = 0;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - W] - g[i + W];
        ls += l; ls2 += l * l; n++;
    }
    const nitidez = ls2 / n - (ls / n) ** 2;
    // Un desenfoque mínimo antes de los bordes: que el ruido de la compresión no cuente como borde.
    const gris = Array.from(await sharp(jpeg).resize(RW, RH, { fit: "fill" }).grayscale().blur(0.6).raw().toBuffer());
    return { medida: { media: Math.round(media), desvio: Math.round(desvio * 10) / 10, nitidez: Math.round(nitidez), color: Math.round(color * 10) / 10, saturado, momento: color < 4 ? "noche" : "dia", franja: franjaDe() }, gris };
}

/** Una franja aprendida: tiene imagen y suficientes cuadros. */
const franjaLista = (b?: Base): b is Base & { ref: number[]; habitual: number } => !!b?.ref && (b.nr || 0) >= APRENDER_MIN && b.habitual != null;
const algunaFranja = (e: Estado) => Object.values(e.franjas).some(franjaLista);

/** Un candidato para juzgar: el calce contra la referencia de una franja, con su parecido habitual. */
export type Cand = { cero: number; mejor: number; dx: number; dy: number; habitual: number; nr: number };
/**
 * El veredicto de escena, sólo con números (sin imágenes ni archivos): para poder probarlo. `cands`
 * son los calces contra la franja actual y las vecinas; `flare` si el cuadro está quemado.
 */
export function veredictoEscena(cands: Cand[], flare: boolean): { tipo: "sano" | "corrida" | "distinta" | "abstener"; best?: Cand } {
    const listas = cands.filter((c) => c.nr >= APRENDER_MIN && c.habitual > 0);
    if (!listas.length) return { tipo: "abstener" };
    let best = listas[0];
    for (const c of listas) if (c.cero > best.cero) best = c;
    if (best.cero >= best.habitual * RSANO) return { tipo: "sano", best };
    // Corrida: algún candidato recupera un parecido alto desplazándose.
    let corr: Cand | undefined;
    for (const c of listas) {
        const mv = Math.max(Math.abs(c.dx), Math.abs(c.dy));
        if (mv >= DESPLAZA_MIN && c.mejor - c.cero >= GANANCIA_MIN && c.mejor >= c.habitual * RSANO && (!corr || c.mejor > corr.mejor)) corr = c;
    }
    if (flare) return { tipo: "abstener", best };
    if (corr) return { tipo: "corrida", best: corr };
    if (best.cero < best.habitual * RDISTINTA) return { tipo: "distinta", best };
    return { tipo: "abstener", best };   // zona de duda: no se alerta
}

function juzgar(e: Estado, m: Omit<Medida, "escena">, gris: number[]): { problema: Problema | null; cand: Cand | null; corrida: boolean } {
    const fActual = e.franjas[String(m.franja)];
    if (m.desvio < DESVIO_TAPADA) return { problema: "tapada", cand: null, corrida: false };
    if (franjaLista(fActual) && fActual.n >= APRENDER_MIN && m.nitidez < fActual.nitidez * NITIDEZ_FRACCION) return { problema: "borrosa", cand: null, corrida: false };
    const cands: Cand[] = [];
    for (const f of vecinas(m.franja)) {
        const b = e.franjas[String(f)];
        if (!franjaLista(b)) continue;
        const c = calce(b.ref, gris);
        cands.push({ ...c, habitual: b.habitual, nr: b.nr || 0 });
    }
    const v = veredictoEscena(cands, m.saturado > SAT_MAX);
    const cand = v.best || cands[0] || null;
    if (v.tipo === "corrida") return { problema: "movida", cand: cand, corrida: true };
    if (v.tipo === "distinta") return { problema: "movida", cand: cand, corrida: false };
    return { problema: null, cand: cand, corrida: false };
}

/** Aprende la franja actual con un cuadro sano. Sólo mezcla un cuadro que calza SIN CORRER (misma luz). */
function aprender(e: Estado, m: Omit<Medida, "escena">, gris: number[], cCur: Calce | null) {
    const key = String(m.franja);
    const base: Base = e.franjas[key] || { nitidez: m.nitidez, n: 0 };
    const k = Math.max(0.1, 1 / (base.n + 1));
    base.nitidez = base.n ? base.nitidez * (1 - k) + m.nitidez * k : m.nitidez;
    base.n++;
    const aprendiendo = (base.nr || 0) < APRENDER_MIN;
    if (!base.ref) { base.ref = gris; base.nr = 1; base.habitual = cCur ? cCur.cero : 1; }
    else if (aprendiendo || (cCur && cCur.dx === 0 && cCur.dy === 0)) {
        const kr = aprendiendo ? 1 / ((base.nr || 0) + 1) : MEZCLA;
        base.ref = base.ref.map((v, i) => Math.round(v * (1 - kr) + gris[i] * kr));
        base.nr = (base.nr || 0) + 1;
        if (cCur) base.habitual = base.habitual == null ? cCur.cero : base.habitual * (1 - MEZCLA) + cCur.cero * MEZCLA;
    }
    e.franjas[key] = base;
}

const TEXTO: Record<Problema, string> = {
    tapada: "Imagen tapada o sin imagen: el cuadro casi no tiene variación (lente tapado, cámara negra o cuadro de error).",
    borrosa: "Imagen borrosa o desenfocada: tiene mucha menos nitidez que lo habitual en esta cámara (foco, lente sucio, lluvia o niebla).",
    movida: "Cámara movida o girada: el encuadre no es el habitual.",
};
const ROTULO: Record<Problema, string> = { tapada: "Tapada", borrosa: "Borrosa", movida: "Movida" };

/** Para el texto sobre la foto: el SVG no acepta &, < ni > sueltos. */
const xml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * La foto del aviso: el encuadre habitual de esta franja a la izquierda y el cuadro de ahora a la
 * derecha, cada uno con su rótulo. El de ahora lleva un borde en el color del estado (rojo el problema,
 * verde la vuelta a lo normal). Sin referencia de esta franja todavía, va sólo el de ahora.
 */
export async function comparacion(id: string, franja: number, ahora: Buffer, estado: string, ok: boolean): Promise<Buffer | null> {
    const W = 640, H = 360, BANDA = 34, BORDE = 6;
    const ref = await fs.readFile(archivoRef(id, franja)).catch(() => null);
    const color = ok ? "#10b981" : "#e11d48";
    const panel = async (img: Buffer, rotulo: string, marcado: boolean) => {
        const foto = await sharp(img).resize(W, H, { fit: "cover" }).jpeg().toBuffer();
        const svg = Buffer.from(`<svg width="${W}" height="${H + BANDA}" xmlns="http://www.w3.org/2000/svg">
            <rect width="100%" height="${BANDA}" fill="#0b1220"/>
            ${marcado ? `<rect x="0" y="0" width="${BORDE}" height="${BANDA}" fill="${color}"/>` : ""}
            <text x="${marcado ? 16 : 12}" y="23" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="bold" fill="#ffffff">${xml(rotulo)}</text>
            ${marcado ? `<rect x="${BORDE / 2}" y="${BANDA + BORDE / 2}" width="${W - BORDE}" height="${H - BORDE}" fill="none" stroke="${color}" stroke-width="${BORDE}"/>` : ""}
        </svg>`);
        return sharp({ create: { width: W, height: H + BANDA, channels: 3, background: "#0b1220" } })
            .composite([{ input: foto, top: BANDA, left: 0 }, { input: svg, top: 0, left: 0 }]).png().toBuffer();
    };
    const hora = horaDe(new Date());
    const derecha = await panel(ahora, `Ahora · ${hora} · ${estado}`, true);
    if (!ref) return sharp(derecha).jpeg({ quality: 82 }).toBuffer();
    const izquierda = await panel(ref, `Habitual · ${rotuloFranja(franja)}`, false);
    const SEP = 4;
    return sharp({ create: { width: W * 2 + SEP, height: H + BANDA, channels: 3, background: "#0b1220" } })
        .composite([{ input: izquierda, top: 0, left: 0 }, { input: derecha, top: 0, left: W + SEP }]).jpeg({ quality: 82 }).toBuffer();
}

/** «la imagen se corrió un 6 % hacia la izquierda y arriba»: hacia dónde se fue lo que se ve. */
function corrimiento(c: Cand): string {
    const lados = [c.dx < 0 ? "la izquierda" : c.dx > 0 ? "la derecha" : "", c.dy < 0 ? "arriba" : c.dy > 0 ? "abajo" : ""].filter(Boolean);
    const pct = Math.round(Math.max(Math.abs(c.dx) / RW, Math.abs(c.dy) / RH) * 100);
    return ` La imagen se corrió un ${pct} % hacia ${lados.join(" y ")}.`;
}

/** Diagnostica una cámara ahora (usa y actualiza lo aprendido). */
export async function diagnosticar(d: { id: string; name: string }): Promise<Estado | null> {
    const jpeg = await cuadro(d.id);
    const e = await leer(d.id);
    e.ultima = Date.now();
    if (!jpeg) { await guardar(e); return null; } // sin cuadro: eso lo dice la salud (offline), no la imagen
    const { medida, gris } = await medir(jpeg);
    // Mientras ninguna franja esté aprendida (incluye el formato viejo recién migrado), una «movida»
    // abierta se cierra sin avisar: eran los falsos por luz, y un «normalizado» por cada una llenaría Telegram.
    if (e.problema === "movida" && !algunaFranja(e)) {
        await resolveAlert(d.id, d.name, "imagen", { silencioso: true });
        e.problema = null; e.racha = { problema: null, veces: 0 };
    }
    const { problema, cand, corrida } = juzgar(e, medida, gris);
    // El calce contra la franja ACTUAL (para aprender: sólo lo que calza sin correr en su propia franja).
    const fAct = e.franjas[String(medida.franja)];
    const cCur = franjaLista(fAct) ? calce(fAct.ref, gris) : null;
    e.medida = { ...medida, escena: cand == null ? null : Math.round(cand.cero * 100) / 100 };
    if (!problema) {
        aprender(e, medida, gris, cCur);
        // Sólo un cuadro que calza sin correr (o mientras se aprende la franja) pasa a ser «lo habitual» de la foto.
        if (cCur == null || (cCur.dx === 0 && cCur.dy === 0)) await fs.writeFile(archivoRef(d.id, medida.franja), jpeg).catch(() => null);
    }
    const veces = problema === "movida" ? VECES_MOVIDA : VECES;
    e.racha = e.racha.problema === problema ? { problema, veces: e.racha.veces + 1 } : { problema, veces: 1 };
    if (e.racha.veces >= veces) {
        const foto = (titulo: string, ok: boolean) => () => comparacion(d.id, medida.franja, jpeg, titulo, ok);
        if (problema && e.problema !== problema) {
            const detalle = problema !== "movida" || !cand ? ""
                : corrida ? corrimiento(cand)
                : ` Se parece un ${Math.max(0, Math.round(cand.cero * 100))} % a su encuadre habitual${cand.habitual != null ? `; lo normal en esta cámara es ${Math.round(cand.habitual * 100)} %` : ""}.`;
            await ensureAlert(d.id, d.name, "imagen", "warning", TEXTO[problema] + detalle, { clave: problema, foto: foto(ROTULO[problema], false) });
            e.problema = problema;
        }
        if (!problema && e.problema) { await resolveAlert(d.id, d.name, "imagen", { foto: foto("Normal", true) }); e.problema = null; }
    }
    await guardar(e);
    return e;
}

/** Una vuelta: las cámaras que hace más de CADA_MS no se miran, de a POR_VUELTA. La llama la salud. */
export async function vueltaDiagnostico(): Promise<number> {
    const { equiposApagados } = await import("@/lib/apagado");
    const apagados = await equiposApagados();
    const equipos = (await prisma.device.findMany({ where: { deviceType: { in: ["LPR_CAMERA", "LPR_INTERIOR", "CAMERA", "QUEUE_COUNTER"] as any } }, select: { id: true, name: true } }))
        .filter((d) => !apagados.has(d.id));
    const estados = await Promise.all(equipos.map(async (d) => ({ d, ultima: (await leer(d.id)).ultima })));
    const toca = estados.filter((x) => Date.now() - x.ultima > CADA_MS).sort((a, b) => a.ultima - b.ultima).slice(0, POR_VUELTA);
    for (const x of toca) await diagnosticar(x.d).catch((e) => console.error("[diagnostico-imagen]", x.d.name, e?.message));
    return toca.length;
}

export async function estadoImagen(id: string): Promise<{ problema: Problema | null; medida: Medida | null; ultima: number | null; aprendido: boolean }> {
    const e = await leer(id);
    return { problema: e.problema, medida: e.medida || null, ultima: e.ultima || null, aprendido: algunaFranja(e) };
}
