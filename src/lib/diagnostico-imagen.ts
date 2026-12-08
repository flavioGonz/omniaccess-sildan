import fs from "fs/promises";
import path from "path";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { ensureAlert, resolveAlert } from "@/lib/device-health";
import { hora as horaDe } from "@/lib/fechas";
import { cuadroGo2rtc } from "@/lib/go2rtc-cuadros";
import {
    RW, RH, FRANJA_HORAS, NFRANJAS, APRENDER_MIN, RSANO, PISO_ESCENA, MADURA_FRANJAS,
    gradiente, coincidencia, calceG, veredictoEscena, esAmbiente, modoRaro,
    type Calce, type Cand, type MotivoAbstencion,
} from "@/lib/diagnostico-escena";

// El veredicto vive en lib/diagnostico-escena (sólo números, con sus pruebas). Se vuelve a exportar
// desde acá porque es por donde lo conocía el resto.
export { veredictoEscena, calce, type Cand } from "@/lib/diagnostico-escena";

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
 *
 * 8/12 (Nico: «debe ser inteligente; hay alertas por luces puntuales y por día/noche»). Medido en el
 * lab y contado entero en lib/diagnostico-escena. Lo que cambió acá:
 *  · el cuadro se compara con TODAS las franjas aprendidas, no sólo la de la hora y sus vecinas;
 *  · «girada» sólo se dice cuando la cámara ya conoce su día; una hora nueva se aprende, no se juzga;
 *  · abstenerse no es estar sano: no cierra una alerta abierta ni corta una racha;
 *  · «girada» pide una hora seguida (VECES_DISTINTA); «corrida» sigue en tres cuadros;
 *  · si muchas cámaras «se giran» a la vez es el ambiente (niebla, corte de luz), y no se avisa una por una;
 *  · con una «movida» abierta no se aprende nada nuevo: lo aprendido es el encuadre aceptado. Si el
 *    encuadre nuevo es el que vale, se acepta a mano (aceptarEncuadre) y la cámara aprende de cero.
 */
const DIR = path.join(process.cwd(), "data", "diagnostico-imagen");

const CADA_MS = 15 * 60_000;
const POR_VUELTA = 4;
const DESVIO_TAPADA = 6;
const NITIDEZ_FRACCION = 0.35;
const VECES = 2;
/** «Movida» pide más persistencia: es permanente, no urge, y así una luz pasajera no alerta. */
const VECES_MOVIDA = 3;
/**
 * «Girada» (no se parece a nada conocido) pide más que «corrida»: cuatro cuadros seguidos, una hora.
 * Un corrimiento es geometría y no dio falsos; un «no se parece» puede ser una luz que dura un rato.
 */
const VECES_DISTINTA = 4;
/** Cuánto para atrás se mira para saber si es el ambiente (lib/diagnostico-escena: esAmbiente). */
const AMBIENTE_MS = 60 * 60_000;
/** Cuánto pesa cada cuadro sano en la referencia y en el parecido habitual una vez aprendidos. */
const MEZCLA = 0.15;
/** Reflejo/sol quemando el cuadro: con más de este % de píxeles saturados no se juzga la escena. */
const SAT_MAX = 55;

export type Problema = "tapada" | "borrosa" | "movida";
export type Medida = { media: number; desvio: number; nitidez: number; color: number; saturado: number; momento: "dia" | "noche"; franja: number; escena: number | null };
/**
 * Lo habitual de una cámara para una franja horaria. `ref` es la imagen de referencia en grises
 * (RW×RH) y `habitual` cuánto se parecen a ella sus cuadros sanos. `nr` es cuántos cuadros la formaron.
 */
type Base = {
    nitidez: number; n: number; ref?: number[]; nr?: number; habitual?: number;
    /** Qué parte de los cuadros sanos de esta franja eran infrarrojo (0..1). Lo aprendido antes del 8/12 no lo trae. */
    ir?: number;
};
type Estado = {
    id: string; ultima: number; franjas: Record<string, Base>;
    /** `clase`: de una racha de «movida», si viene siendo corrida o girada. */
    racha: { problema: Problema | null; veces: number; clase?: "corrida" | "distinta" };
    medida?: Medida; problema: Problema | null;
    /** Por qué no se opinó del encuadre la última vez (si no se opinó). Para la ficha de la cámara. */
    nota?: MotivoAbstencion;
};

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
    const b = await cuadroGo2rtc(`lpr_${id}`, { timeoutMs: 12000 });
    return b && b.length > 2000 ? b : null;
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

/** Un cuadro infrarrojo casi no tiene color. */
const esIr = (m: { color: number }) => m.color < 4;

type Juicio = { veredicto: "sano" | "abstener" | Problema; cand: Cand | null; corrida: boolean; motivo?: MotivoAbstencion; propio: Calce | null };
/**
 * Juzga un cuadro contra todo lo que la cámara aprendió. `propio` es el calce contra la franja de
 * esta hora (para aprender), cuando esa franja ya existe.
 */
function juzgar(e: Estado, m: Omit<Medida, "escena">, gris: number[]): Juicio {
    const fActual = e.franjas[String(m.franja)];
    if (m.desvio < DESVIO_TAPADA) return { veredicto: "tapada", cand: null, corrida: false, propio: null };
    if (franjaLista(fActual) && fActual.n >= APRENDER_MIN && m.nitidez < fActual.nitidez * NITIDEZ_FRACCION) return { veredicto: "borrosa", cand: null, corrida: false, propio: null };
    const B = gradiente(gris);
    const aspectos = Object.entries(e.franjas).flatMap(([k, b]) => franjaLista(b) ? [{ franja: Number(k), b, A: gradiente(b.ref) }] : []);
    // Sin correr, contra todos: es barato y alcanza para decir «sano».
    const cands: Cand[] = aspectos.map((a) => { const cero = coincidencia(a.A, B, 0, 0); return { cero, mejor: cero, dx: 0, dy: 0, habitual: a.b.habitual, nr: a.b.nr || 0, franja: a.franja, buscado: false }; });
    // El corrimiento (425 posiciones por aspecto) se busca en la franja de la hora, sus vecinas y los
    // dos aspectos que más se parecen. En los demás, sólo si hace falta para decir «girada».
    const buscar = (i: number) => { if (!cands[i].buscado) cands[i] = { ...cands[i], ...calceG(aspectos[i].A, B), buscado: true }; };
    const cerca = new Set(vecinas(m.franja));
    cands.forEach((c, i) => { if (cerca.has(c.franja as number)) buscar(i); });
    cands.map((_, i) => i).sort((i, j) => cands[j].cero - cands[i].cero).slice(0, 2).forEach(buscar);
    const ctx = { flare: m.saturado > SAT_MAX, franjaAprendida: franjaLista(fActual), aprendidas: aspectos.length, modoRaro: modoRaro(fActual?.ir, esIr(m)) };
    let v = veredictoEscena(cands, ctx);
    if (v.tipo === "abstener" && v.motivo === "sin-buscar") { cands.forEach((_, i) => buscar(i)); v = veredictoEscena(cands, ctx); }
    const cand = v.best || cands[0] || null;
    const mio = cands.find((c) => c.franja === m.franja && c.buscado);
    // Una franja que se está formando todavía no es un aspecto, pero sí hay contra qué medir el cuadro
    // que entra: de ahí sale su parecido habitual (antes arrancaba en 1, que es compararse consigo mismo).
    const propio = mio ? { cero: mio.cero, mejor: mio.mejor, dx: mio.dx, dy: mio.dy } : fActual?.ref ? calceG(gradiente(fActual.ref), B) : null;
    if (v.tipo === "corrida") return { veredicto: "movida", cand, corrida: true, propio };
    if (v.tipo === "distinta") return { veredicto: "movida", cand, corrida: false, propio };
    return { veredicto: v.tipo, cand, corrida: false, motivo: v.motivo, propio };
}

/**
 * Aprende la franja de esta hora con un cuadro que no tiene problema.
 *  · Mientras la franja se está formando (menos de APRENDER_MIN cuadros), el cuadro entra.
 *  · Después sólo se mezcla el que calza con ESTA franja sin correrse y es la misma escena (≥ PISO_ESCENA):
 *    así la referencia acompaña la luz y las estaciones, y un cuadro de otro aspecto (la noche en una
 *    franja de atardecer) no la ensucia: ese cuadro ya tiene su aspecto en otra franja.
 *  · Lo habitual sólo se actualiza con cuadros sanos para esta franja: uno dudoso no lo baja.
 */
function aprender(e: Estado, m: Omit<Medida, "escena">, gris: number[], cCur: Calce | null): boolean {
    const key = String(m.franja);
    const base: Base = e.franjas[key] || { nitidez: m.nitidez, n: 0 };
    const k = Math.max(0.1, 1 / (base.n + 1));
    base.nitidez = base.n ? base.nitidez * (1 - k) + m.nitidez * k : m.nitidez;
    base.n++;
    base.ir = base.ir == null ? (esIr(m) ? 1 : 0) : base.ir * (1 - MEZCLA) + (esIr(m) ? 1 : 0) * MEZCLA;
    const aprendiendo = (base.nr || 0) < APRENDER_MIN;
    let entro = false;
    if (!base.ref) { base.ref = gris; base.nr = 1; base.habitual = 1; entro = true; } // el primero: todavía no hay con qué compararlo
    else if (aprendiendo || (cCur && cCur.dx === 0 && cCur.dy === 0 && cCur.cero >= PISO_ESCENA)) {
        const antes = base.nr || 0; // cuadros que ya formaban la referencia
        const kr = aprendiendo ? 1 / (antes + 1) : MEZCLA;
        base.ref = base.ref.map((v, i) => Math.round(v * (1 - kr) + gris[i] * kr));
        base.nr = antes + 1;
        if (cCur) {
            // Formándose: el promedio de lo que se parecieron los cuadros entre sí. Ya formada: se mueve de a poco, y sólo con cuadros sanos.
            if (aprendiendo) base.habitual = antes <= 1 || base.habitual == null ? cCur.cero : (base.habitual * (antes - 1) + cCur.cero) / antes;
            else if (base.habitual == null || cCur.cero >= base.habitual * RSANO) base.habitual = base.habitual == null ? cCur.cero : base.habitual * (1 - MEZCLA) + cCur.cero * MEZCLA;
        }
        entro = true;
    }
    e.franjas[key] = base;
    return entro;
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

/** Cuántas cámaras vienen «girándose» a la vez (para esAmbiente). Lo arma la vuelta; sin él no se mira. */
export type Ambiente = { distintas: number; juzgadas: number };

/** Diagnostica una cámara ahora (usa y actualiza lo aprendido). */
export async function diagnosticar(d: { id: string; name: string }, ambiente?: Ambiente): Promise<Estado | null> {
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
    const j = juzgar(e, medida, gris);
    const { cand, corrida, propio } = j;
    e.medida = { ...medida, escena: cand == null ? null : Math.round(cand.cero * 100) / 100 };
    e.nota = j.veredicto === "abstener" ? j.motivo : undefined;
    const fotoSana = () => fs.writeFile(archivoRef(d.id, medida.franja), jpeg).catch(() => null);

    if (j.veredicto === "abstener") {
        // No hay con qué opinar del encuadre. NO es «sano»: la racha y la alerta quedan como estaban.
        // Se aprende igual (una hora nueva se aprende mirándola), salvo con el cuadro quemado o con una
        // «movida» abierta: ahí lo aprendido es el encuadre aceptado y no se le suma el que está en duda.
        if (j.motivo !== "reflejo" && e.problema !== "movida" && e.racha.problema !== "movida") {
            const nueva = !franjaLista(e.franjas[String(medida.franja)]);
            if (aprender(e, medida, gris, propio) && nueva) await fotoSana();
        }
        await guardar(e);
        return e;
    }

    const problema: Problema | null = j.veredicto === "sano" ? null : j.veredicto;
    if (!problema) {
        // Sólo un cuadro que calza con su franja sin correr (o mientras se la aprende) pasa a ser «lo habitual» de la foto.
        if (aprender(e, medida, gris, propio)) await fotoSana();
    }
    const clase = problema === "movida" ? (corrida ? "corrida" as const : "distinta" as const) : undefined;
    const veces = problema === "movida" ? (corrida ? VECES_MOVIDA : VECES_DISTINTA) : VECES;
    e.racha = e.racha.problema === problema ? { problema, veces: e.racha.veces + 1, clase } : { problema, veces: 1, clase };
    if (e.racha.veces >= veces) {
        const foto = (titulo: string, ok: boolean) => () => comparacion(d.id, medida.franja, jpeg, titulo, ok);
        if (problema && e.problema !== problema) {
            // Muchas cámaras «giradas» a la vez no son muchas cámaras giradas: es lo que tienen delante.
            if (clase === "distinta" && ambiente && esAmbiente(ambiente.distintas + 1, ambiente.juzgadas)) {
                console.warn(`[diagnostico-imagen] ${d.name}: no se parece a su encuadre, igual que otras ${ambiente.distintas} de ${ambiente.juzgadas} cámaras en la última hora: es el ambiente, no se avisa`);
            } else {
                const detalle = problema !== "movida" || !cand ? ""
                    : corrida ? corrimiento(cand)
                    : ` Se parece un ${Math.max(0, Math.round(Math.max(cand.cero, cand.mejor) * 100))} % a su encuadre habitual${cand.habitual != null ? `; lo normal en esta cámara es ${Math.round(cand.habitual * 100)} %` : ""}.`;
                await ensureAlert(d.id, d.name, "imagen", "warning", TEXTO[problema] + detalle, { clave: problema, foto: foto(ROTULO[problema], false) });
                e.problema = problema;
            }
        }
        if (!problema && e.problema) { await resolveAlert(d.id, d.name, "imagen", { foto: foto("Normal", true) }); e.problema = null; }
    }
    await guardar(e);
    return e;
}

/**
 * Aceptar el encuadre de ahora como el bueno (8/12): la cámara se reubicó a propósito, o quedó
 * corrida y así se la deja. Se olvida lo aprendido y se aprende de cero; la alerta de «movida» se
 * cierra sin avisar. Mientras aprende (un día) no opina de «girada».
 */
export async function aceptarEncuadre(d: { id: string; name: string }): Promise<void> {
    const e = await leer(d.id);
    e.franjas = {}; e.racha = { problema: null, veces: 0 }; e.nota = undefined; e.ultima = 0;
    if (e.problema === "movida") { await resolveAlert(d.id, d.name, "imagen", { silencioso: true }); e.problema = null; }
    await guardar(e);
    for (let f = 0; f < NFRANJAS; f++) await fs.unlink(archivoRef(d.id, f)).catch(() => null);
}

/** Una vuelta: las cámaras que hace más de CADA_MS no se miran, de a POR_VUELTA. La llama la salud. */
export async function vueltaDiagnostico(): Promise<number> {
    const { equiposApagados } = await import("@/lib/apagado");
    const apagados = await equiposApagados();
    const equipos = (await prisma.device.findMany({ where: { deviceType: { in: ["LPR_CAMERA", "LPR_INTERIOR", "CAMERA", "QUEUE_COUNTER"] as any } }, select: { id: true, name: true } }))
        .filter((d) => !apagados.has(d.id));
    const estados = await Promise.all(equipos.map(async (d) => { const e = await leer(d.id); return { d, ultima: e.ultima, racha: e.racha }; }));
    const toca = estados.filter((x) => Date.now() - x.ultima > CADA_MS).sort((a, b) => a.ultima - b.ultima).slice(0, POR_VUELTA);
    for (const x of toca) {
        // Las demás cámaras miradas en la última hora, y cuántas vienen «girándose».
        const otras = estados.filter((o) => o.d.id !== x.d.id && Date.now() - o.ultima < AMBIENTE_MS);
        const ambiente = { juzgadas: otras.length + 1, distintas: otras.filter((o) => o.racha?.problema === "movida" && o.racha.clase === "distinta").length };
        await diagnosticar(x.d, ambiente).catch((e) => console.error("[diagnostico-imagen]", x.d.name, e?.message));
    }
    return toca.length;
}

/** Lo que muestra la ficha de la cámara. `aprendidas` de `franjas`: cuánto del día conoce; `maduro`: ya opina de «girada». */
export async function estadoImagen(id: string): Promise<{ problema: Problema | null; medida: Medida | null; ultima: number | null; aprendido: boolean; aprendidas: number; franjas: number; maduro: boolean; nota: MotivoAbstencion | null }> {
    const e = await leer(id);
    const aprendidas = Object.values(e.franjas).filter(franjaLista).length;
    return { problema: e.problema, medida: e.medida || null, ultima: e.ultima || null, aprendido: aprendidas > 0, aprendidas, franjas: NFRANJAS, maduro: aprendidas >= MADURA_FRANJAS, nota: e.nota ?? null };
}
